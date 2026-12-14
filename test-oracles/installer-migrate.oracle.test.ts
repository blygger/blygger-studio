/** This oracle owns the installer's migration step: `applyMigrations` brings an
 * installation's D1 up to a release's migration list over Cloudflare's HTTP
 * query endpoint, checked on the database after every run and on each run's
 * outcome. It owns `src/installer/migrate.ts`.
 *
 * ```ts
 * applyMigrations(db, release, { job: 'A', now, lockMs }) // → done: ledger = release's list, each migration's effect once
 * applyMigrations(db, release, …) // → failed at the broken migration: ledger stops before it, its effect absent
 * applyMigrations(db, release, …) // → refused when the ledger names a migration out of order or not in the release
 * applyMigrations(db, release, { job: 'B', … }) // → locked: nothing changes while another job holds an unexpired lock
 * applyMigrations(db, release, { job: 'A', … }) // → after A died at any request, the same result as one clean run
 * ```
 *
 * Why can a migration that D1 applied be applied a second time? The engine
 * talks to D1 across the network, and a request can reach the database while
 * its answer is lost. A runner that treats "no answer" as "not applied" and
 * resends `ALTER TABLE items ADD COLUMN c` fails forever on a column that
 * exists; one that inserts rows inserts them twice.
 *
 * Three parts make the step safe. The ledger is Wrangler's `d1_migrations`
 * table: the names applied, in order, shared with `wrangler d1 migrations`, so
 * the engine and Wrangler can take turns. The request is the unit of
 * atomicity: D1 runs one request as one transaction (measured on real D1,
 * blygger-spec `docs/web-install-update-plan.md` §2 row 6), so a migration sent
 * with its own ledger row lands whole or not at all. The lock is held by one
 * job at a time; a retry of a job carries the same job id and takes its own
 * lock back, and another job may take a lock only once it has expired: a lock
 * is live before its end and free from its end on.
 *
 * Decision by Venkatesh Rao (GitHub vgururao), 2026-12-13, adopting the plan's
 * laws U1, U2, U4 and U5 (§7.1): rows kept, the ledger matches the effects,
 * retries converge, one job at a time. Rows kept: every row the installation
 * held before a job is present after every run, crashed runs included. The
 * ledger: after every run the ledger is a prefix of the release's list, and a
 * migration's effect is present exactly when its name is in the ledger; a
 * ledger that is not such a prefix at the start (a gap, a name the release
 * does not list) is refused and left alone, as is everything while another
 * job's lock is live. Retries: however many times job A dies, at whichever
 * request, before or after the database applied it, one clean run of A ends in
 * the state and outcome a single clean run would have, and so does a later
 * job. One at a time: two jobs started together never apply a migration twice,
 * and between them apply exactly what the ledger gained.
 *
 * How the oracle knows: the model predicts the final ledger, the effects and
 * the outcomes from the plan alone (the release, the starting ledger, the
 * lock), never from how the runner orders its requests. The driver seeds the
 * starting ledger as Wrangler would have written it, plays the crashed runs on
 * transports that die at a chosen request with the request applied or not,
 * then the clean run (alone, or beside a rival job whose requests are delayed
 * by chosen turns), then a probe run by a third job, which can only succeed if
 * the lock was released. It reads the ledger, every migration's effect and the
 * user rows from SQLite after every run.
 *
 * Limits: the fake is checked against real D1 only through the measured
 * behaviours above; the live contract suite keeps it honest. Lock expiry is
 * exercised on a fixed clock: a live lock, one ending now, one long past.
 * A migration file edited after it was applied cannot be detected, because
 * `d1_migrations` keeps names, not hashes.
 */
import fc from 'fast-check';
import { differs, oracleProperty, pass, violation, type Observation } from '@tanstack/oracles';
import { acquireLock, applyMigrations, type MigrateOutcome, type MigrationFile } from '../src/installer/migrate.ts';
import { FakeD1, Unreachable } from './fake-d1-http.ts';

const NOW = 1_000_000_000;
const LOCK_MS = 600_000;
type Kind = 'table' | 'column' | 'commented';
type Ledger = 'valid' | 'foreign' | 'gap';
type Lock = 'none' | 'held' | 'expired' | 'expiring now';
type Crash = { request: number; applied: boolean };
type History = { kinds: Kind[]; applied: number; broken: number | null; ledger: Ledger; lock: Lock; rows: number; crashes: Crash[]; rival: number[] | null };
type Plan = History & { names: string[]; files: MigrationFile[]; startLedger: string[] };

const history: fc.Arbitrary<History> = fc.record({
  kinds: fc.array(fc.constantFrom<Kind>('table', 'column', 'commented'), { minLength: 1, maxLength: 4 }),
  applied: fc.nat({ max: 4 }),
  broken: fc.option(fc.nat({ max: 3 }), { nil: null }),
  ledger: fc.constantFrom<Ledger>('valid', 'foreign', 'gap'),
  lock: fc.constantFrom<Lock>('none', 'held', 'expired', 'expiring now'),
  rows: fc.integer({ min: 1, max: 3 }),
  crashes: fc.array(fc.record({ request: fc.nat({ max: 9 }), applied: fc.boolean() }), { maxLength: 3 }),
  rival: fc.option(fc.array(fc.nat({ max: 6 }), { maxLength: 10 }), { nil: null }),
});

// Legality: at most as many applied as listed; the broken migration is one not
// yet applied; a gap leaves out the second name and keeps a later one, so it
// needs three applied.
function resolve(h: History): Plan {
  const n = h.kinds.length;
  const applied = Math.min(h.applied, n);
  const broken = h.broken === null || applied >= n ? null : applied + (h.broken % (n - applied));
  const ledger: Ledger = h.ledger === 'gap' && applied < 3 ? 'foreign' : h.ledger;
  const names = h.kinds.map((_, i) => `000${i + 1}_m${i}.sql`);
  const files = h.kinds.map((kind, i) => ({
    name: names[i],
    sql: i === broken ? `CREATE TABLE m${i} (v INTEGER);\nINSERT INTO nosuch VALUES (1);`
      : kind === 'table' ? `CREATE TABLE m${i} (v INTEGER);\nINSERT INTO m${i} VALUES (${i});`
      // As migration files are written: comments, and a last statement with no semicolon.
      : kind === 'commented' ? `-- migration ${i}\nCREATE TABLE m${i} (v INTEGER); /* ; */\nINSERT INTO m${i} VALUES (${i}) -- no semicolon`
      : `ALTER TABLE items ADD COLUMN c${i} INTEGER DEFAULT ${i};`,
  }));
  const prefix = names.slice(0, applied);
  const startLedger = ledger === 'valid' ? prefix : ledger === 'gap' ? prefix.filter((_, i) => i !== 1) : [...prefix, '9999_foreign.sql'];
  return { ...h, applied, broken, ledger, names, files, startLedger };
}

// ── The model: the plan alone decides every expectation ────────────────────
type Effect = number | boolean | null;
type Snapshot = { ledger: string[]; effects: Effect[]; rows: [number, string][] };
type Shape = { status: MigrateOutcome['status']; holder?: string; migration?: string; error?: boolean; applied?: string[] };
type Expected = { names: string[]; frozen: boolean; start: Snapshot; final: Snapshot; finalShape: Shape; probeShape: Shape; effectsOf: (ledger: readonly string[]) => Effect[] };

function model(plan: Plan): Expected {
  // A table migration leaves one row in its table; a column migration adds a column.
  const effectsOf = (ledger: readonly string[]) => plan.names.map((name, i) =>
    plan.kinds[i] === 'column' && i !== plan.broken ? ledger.includes(name) : ledger.includes(name) ? 1 : null);
  const rows = Array.from({ length: plan.rows }, (_, i): [number, string] => [i + 1, `row ${i + 1}`]);
  const held = plan.lock === 'held';
  const frozen = held || plan.ledger !== 'valid';
  const finalLedger = frozen ? plan.startLedger : plan.names.slice(0, plan.broken ?? plan.names.length);
  const finalShape: Shape = held ? { status: 'locked', holder: 'other' }
    : plan.ledger !== 'valid' ? { status: 'refused' }
    : plan.broken !== null ? { status: 'failed', migration: plan.names[plan.broken], error: true }
    : { status: 'done' };
  return {
    names: plan.names, frozen, effectsOf, finalShape,
    probeShape: finalShape.status === 'done' ? { status: 'done', applied: [] } : finalShape,
    start: { ledger: plan.startLedger, effects: effectsOf(plan.startLedger), rows },
    final: { ledger: finalLedger, effects: effectsOf(finalLedger), rows },
  };
}

// ── The driver ─────────────────────────────────────────────────────────────
const WRANGLER_LEDGER = 'CREATE TABLE IF NOT EXISTS d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);';

function snapshot(fake: FakeD1, plan: Plan): Snapshot {
  const tables = new Set(fake.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => String(r.name)));
  const columns = new Set(fake.sqlite.prepare('PRAGMA table_info(items)').all().map((r) => String(r.name)));
  const ledger = tables.has('d1_migrations') ? fake.sqlite.prepare('SELECT name FROM d1_migrations ORDER BY id').all().map((r) => String(r.name)) : [];
  const effects = plan.kinds.map((kind, i): Effect => kind === 'column' && i !== plan.broken ? columns.has(`c${i}`)
    : tables.has(`m${i}`) ? Number(fake.sqlite.prepare(`SELECT count(*) AS n FROM m${i}`).get()?.n) : null);
  const rows = fake.sqlite.prepare('SELECT id, body FROM items ORDER BY id').all().map((r): [number, string] => [Number(r.id), String(r.body)]);
  return { ledger, effects, rows };
}

const outcome = (result: MigrateOutcome) => ({ ...result });
const failure = (error: unknown) => ({ thrown: (error as Error)?.name ?? String(error), message: String((error as Error)?.message ?? error) });

async function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const fake = new FakeD1();
  try {
    fake.sqlite.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, body TEXT NOT NULL)');
    for (let i = 1; i <= plan.rows; i++) fake.sqlite.prepare('INSERT INTO items VALUES (?, ?)').run(i, `row ${i}`);
    // The starting ledger as Wrangler writes it: each migration's SQL, then its name.
    if (plan.startLedger.length) fake.sqlite.exec(WRANGLER_LEDGER);
    for (const name of plan.startLedger) {
      const file = plan.files.find((f) => f.name === name);
      if (file) fake.sqlite.exec(file.sql);
      fake.sqlite.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(name);
    }
    observe('start', snapshot(fake, plan));
    // Another job took the lock and vanished: just now, exactly one lock length
    // ago (its lock ends now, and a lock is live only before its end), or two.
    const ago = { none: 0, held: 0, 'expiring now': LOCK_MS, expired: 2 * LOCK_MS }[plan.lock];
    if (plan.lock !== 'none') await acquireLock(fake.transport(), { job: 'other', now: NOW - ago, lockMs: LOCK_MS });
    const job = (id: string) => ({ job: id, now: NOW, lockMs: LOCK_MS });
    for (const dieAt of plan.crashes) {
      try {
        observe('run', { result: outcome(await applyMigrations(fake.transport({ dieAt }), plan.files, job('A'))), after: snapshot(fake, plan) });
      } catch (error) {
        observe('run', { crashed: failure(error), after: snapshot(fake, plan) });
      }
    }
    observe('before final', snapshot(fake, plan));
    const settle = (run: Promise<MigrateOutcome>) => run.then((result) => ({ result: outcome(result) }), (error: unknown) => ({ crashed: failure(error) }));
    if (plan.rival) {
      const [a, b] = await Promise.all([settle(applyMigrations(fake.transport(), plan.files, job('A'))), settle(applyMigrations(fake.transport({ yields: plan.rival }), plan.files, job('B')))]);
      observe('final', { a, b, after: snapshot(fake, plan) });
    } else {
      observe('final', { a: await settle(applyMigrations(fake.transport(), plan.files, job('A'))), after: snapshot(fake, plan) });
    }
    observe('probe', { c: await settle(applyMigrations(fake.transport(), plan.files, job('C'))), after: snapshot(fake, plan) });
  } finally {
    fake.close();
  }
}

// ── Reading the trace ──────────────────────────────────────────────────────
type Settled = { result?: MigrateOutcome; crashed?: { thrown: string; message: string } };
const values = (trace: readonly Observation[], checkpoint: string) => trace.filter((o) => o.checkpoint === checkpoint).map((o) => o.value as Record<string, unknown>);
const afterEach = (trace: readonly Observation[]) => trace.filter((o) => o.checkpoint !== 'start' && o.checkpoint !== 'before final').map((o) => ({ checkpoint: o.checkpoint, after: (o.value as { after: Snapshot }).after }))
  .concat(values(trace, 'start').map((v) => ({ checkpoint: 'start', after: v as unknown as Snapshot })));
const shape = (s: Settled, withApplied = false): Shape | Settled['crashed'] => {
  if (!s.result) return s.crashed;
  const r = s.result;
  return r.status === 'locked' ? { status: r.status, holder: r.holder }
    : r.status === 'failed' ? { status: r.status, migration: r.migration, error: typeof r.error === 'string' && r.error.length > 0 }
    : r.status === 'done' && withApplied ? { status: r.status, applied: r.applied } : { status: r.status };
};
const gained = (before: Snapshot, after: Snapshot) => after.ledger.filter((name) => !before.ledger.includes(name));
const applied = (s: Settled) => (s.result && 'applied' in s.result ? s.result.applied : []);

const ROWS = 'rows kept';
const LEDGER = 'the ledger matches the effects';
const RETRY = 'retries converge';
const ONE = 'one job at a time';

function checkRows(_plan: Plan, trace: readonly Observation[], expected: Expected) {
  for (const { checkpoint, after } of afterEach(trace)) {
    const verdict = differs(checkpoint, ROWS, after.rows, expected.start.rows, 'a row the installation held before the job changed or disappeared');
    if (verdict) return verdict;
  }
  return pass;
}

function checkLedger(_plan: Plan, trace: readonly Observation[], expected: Expected) {
  for (const { checkpoint, after } of afterEach(trace)) {
    const owed = expected.frozen ? expected.start : { ...after, ledger: expected.names.slice(0, after.ledger.length), effects: expected.effectsOf(after.ledger) };
    const verdict = differs(checkpoint, LEDGER, { ledger: after.ledger, effects: after.effects }, { ledger: owed.ledger, effects: owed.effects },
      expected.frozen ? 'a refused or locked-out job changed the database' : 'the ledger is not a prefix of the release, or an effect disagrees with it');
    if (verdict) return verdict;
  }
  // A run that returns reports exactly the migrations the ledger gained in it.
  const runs = trace.filter((o) => o.checkpoint === 'run' || o.checkpoint === 'probe' || (o.checkpoint === 'final' && !(o.value as { b?: unknown }).b));
  let before = values(trace, 'start')[0] as unknown as Snapshot;
  for (const o of trace) {
    const v = o.value as { after?: Snapshot; result?: MigrateOutcome; a?: Settled; c?: Settled };
    if (runs.includes(o)) {
      const settled: Settled = v.a ?? v.c ?? v;
      if (settled.result) {
        const verdict = differs(o.checkpoint, LEDGER, applied(settled), gained(before, v.after!), 'the run reported different migrations from those the ledger gained');
        if (verdict) return verdict;
      }
    }
    if (v.after) before = v.after;
  }
  return pass;
}

function checkRetry(plan: Plan, trace: readonly Observation[], expected: Expected) {
  for (const o of trace.filter((t) => t.checkpoint === 'run')) {
    const v = o.value as Settled;
    if (v.crashed && v.crashed.thrown !== Unreachable.name) return violation('run', `a run failed with ${v.crashed.thrown}: ${v.crashed.message}`, RETRY);
  }
  const final = values(trace, 'final')[0] as { a: Settled; after: Snapshot };
  const probe = values(trace, 'probe')[0] as { c: Settled; after: Snapshot };
  return differs('final', RETRY, final.after, expected.final, 'the clean run did not end where one clean run from the start ends')
    ?? (plan.rival ? undefined : differs('final', RETRY, shape(final.a), expected.finalShape, 'the clean run reported a different outcome'))
    ?? differs('probe', RETRY, { outcome: shape(probe.c, true), after: probe.after }, { outcome: expected.probeShape, after: expected.final }, 'a later job did not find the work finished and the lock free')
    ?? pass;
}

function checkOne(plan: Plan, trace: readonly Observation[], expected: Expected) {
  if (!plan.rival) return pass;
  const before = values(trace, 'before final')[0] as unknown as Snapshot;
  const final = values(trace, 'final')[0] as { a: Settled; b: Settled; after: Snapshot };
  for (const [who, other, s] of [['A', 'B', final.a], ['B', 'A', final.b]] as const) {
    const seen = shape(s);
    // Either job may find the other holding the lock, unless a third job's live lock holds both off.
    const allowed = [expected.finalShape, ...(plan.lock === 'held' ? [] : [{ status: 'locked', holder: other }])];
    if (!allowed.some((a) => differs('final', ONE, seen, a) === undefined)) return violation('final', `job ${who} reported ${JSON.stringify(seen)}; allowed ${JSON.stringify(allowed)}`, ONE, { actual: seen, expected: allowed });
  }
  const both = [...applied(final.a), ...applied(final.b)].sort();
  return differs('final', ONE, both, gained(before, final.after).sort(), 'two jobs applied a migration twice, or applied other than what the ledger gained')
    ?? differs('final', ONE, final.after, expected.final, 'two jobs together did not end where one clean run ends')
    ?? pass;
}

// ── Histories ──────────────────────────────────────────────────────────────
const base: History = { kinds: ['table', 'column', 'table'], applied: 0, broken: null, ledger: 'valid', lock: 'none', rows: 2, crashes: [], rival: null };
const constructed = [
  { name: 'fresh install', enters: ['fresh'], build: () => base },
  { name: 'pre-applied by wrangler', enters: ['pre-applied'], build: () => ({ ...base, applied: 2 }) },
  { name: 'column migration', enters: ['column'], build: () => ({ ...base, kinds: ['column', 'column'] as Kind[] }) },
  { name: 'commented migration', enters: ['commented'], build: () => ({ ...base, kinds: ['commented', 'table'] as Kind[] }) },
  { name: 'foreign ledger', enters: ['refused'], build: () => ({ ...base, applied: 1, ledger: 'foreign' as Ledger }) },
  { name: 'gap ledger', enters: ['refused', 'gap'], build: () => ({ ...base, applied: 3, ledger: 'gap' as Ledger }) },
  { name: 'held lock', enters: ['locked'], build: () => ({ ...base, lock: 'held' as Lock, crashes: [{ request: 3, applied: true }] }) },
  { name: 'expired lock', enters: ['expired'], build: () => ({ ...base, lock: 'expired' as Lock }) },
  { name: 'lock expiring now', enters: ['expired'], build: () => ({ ...base, lock: 'expiring now' as Lock }) },
  { name: 'broken migration', enters: ['broken'], build: () => ({ ...base, applied: 1, broken: 0 }) },
  ...[1, 2, 3, 4].flatMap((request) => [true, false].map((applied) => ({
    name: `crash at request ${request}${applied ? ' after it applied' : ' before it applied'}`, enters: [applied ? 'crash applied' : 'crash lost'],
    build: () => ({ ...base, crashes: [{ request, applied }] }),
  }))),
  { name: 'two crashes then broken', enters: ['crash applied', 'broken'], build: () => ({ ...base, kinds: ['table', 'column', 'table', 'column'] as Kind[], broken: 3, crashes: [{ request: 2, applied: true }, { request: 3, applied: true }] }) },
  ...[[], [0, 3, 3], [5, 0, 0, 0, 0, 0], [0, 0, 6, 6, 6]].map((yields, i) => ({ name: `rival ${i}`, enters: ['rival'], build: () => ({ ...base, rival: yields }) })),
  { name: 'rival after a crash', enters: ['rival', 'crash applied'], build: () => ({ ...base, crashes: [{ request: 2, applied: true }], rival: [0, 2, 4] }) },
];
const reached = (plan: Plan) => [
  ...(plan.applied === 0 && plan.ledger === 'valid' && plan.lock === 'none' ? ['fresh'] : []),
  ...(plan.applied > 0 && plan.ledger === 'valid' ? ['pre-applied'] : []),
  ...(plan.kinds.includes('column') ? ['column'] : []),
  ...(plan.kinds.some((kind, i) => kind === 'commented' && i !== plan.broken) ? ['commented'] : []),
  ...(plan.ledger !== 'valid' && plan.lock !== 'held' ? ['refused'] : []),
  ...(plan.ledger === 'gap' ? ['gap'] : []),
  ...(plan.lock === 'held' ? ['locked'] : []),
  ...((plan.lock === 'expired' || plan.lock === 'expiring now') && plan.ledger === 'valid' ? ['expired'] : []),
  ...(plan.broken !== null && plan.ledger === 'valid' && plan.lock !== 'held' ? ['broken'] : []),
  ...(plan.crashes.some((c) => c.applied) ? ['crash applied'] : []),
  ...(plan.crashes.some((c) => !c.applied) ? ['crash lost'] : []),
  ...(plan.rival ? ['rival'] : []),
];
const histories = { arbitrary: history, runs: 40, fixedSeeds: [20261213], states: ['fresh', 'pre-applied', 'column', 'commented', 'refused', 'gap', 'locked', 'expired', 'broken', 'crash applied', 'crash lost', 'rival'], constructed };
const authority = 'Decision by Venkatesh Rao (GitHub vgururao), 2026-12-13: blygger-spec docs/web-install-update-plan.md §7.1, laws U1, U2, U4 and U5, adopted when the build started.';
const limits = 'Against FakeD1, which reproduces real D1 only in the behaviours measured on 2026-12-13 (one request is one transaction; requests are served one at a time). A fixed clock: expiry is checked at a live lock, one ending exactly now, and one two lock lengths old. An applied migration whose file later changed is not detected: d1_migrations keeps names only.';
const corruptLast = (checkpoint: string, change: (value: Record<string, unknown>) => Record<string, unknown>) => (trace: readonly Observation[]) => {
  const i = trace.map((o) => o.checkpoint).lastIndexOf(checkpoint);
  return i < 0 ? undefined : trace.map((o, j) => (j === i ? { ...o, value: change(o.value as Record<string, unknown>) } : o));
};

oracleProperty({
  id: 'installer-migrate-rows', owns: ['src/installer/migrate.ts'], histories, resolve, model, reached, driver, check: checkRows,
  law: { statement: 'For every job, every row the installation held before it is present and unchanged after every run, crashed runs included.', authority, limits },
  calibrations: [{ name: 'a row lost', law: ROWS, history: { constructed: 'column migration' }, corrupt: corruptLast('final', (v) => ({ ...v, after: { ...(v.after as Snapshot), rows: (v.after as Snapshot).rows.slice(1) } })) }],
});

oracleProperty({
  id: 'installer-migrate-ledger', owns: ['src/installer/migrate.ts'], histories, resolve, model, reached, driver, check: checkLedger,
  law: { statement: "For every run, the ledger is a prefix of the release's migration list and a migration's effect is present exactly once when its name is in the ledger and absent otherwise; a run that returns reports exactly the names the ledger gained; a ledger that is not such a prefix at the start, or another job's live lock, leaves the database unchanged.", authority, limits },
  calibrations: [
    { name: 'ledger ahead of its effect', law: LEDGER, history: { constructed: 'crash at request 3 after it applied' }, corrupt: corruptLast('run', (v) => ({ ...v, after: { ...(v.after as Snapshot), ledger: base.kinds.map((_, i) => `000${i + 1}_m${i}.sql`) } })) },
    { name: 'a migration applied twice', law: LEDGER, history: { constructed: 'fresh install' }, corrupt: corruptLast('final', (v) => ({ ...v, after: { ...(v.after as Snapshot), effects: [2, true, 1] } })) },
  ],
});

oracleProperty({
  id: 'installer-migrate-retry', owns: ['src/installer/migrate.ts'], histories, resolve, model, reached, driver, check: checkRetry,
  law: { statement: 'For every sequence of runs of one job that die at any request, applied or not, one clean run of that job ends in the state and outcome of a single clean run from the start, and a later job then finds nothing to do and the lock free.', authority, limits },
  calibrations: [
    { name: 'retry stuck behind its own lock', law: RETRY, history: { constructed: 'crash at request 2 after it applied' }, corrupt: corruptLast('final', (v) => ({ ...v, a: { result: { status: 'locked', holder: 'A' } } })) },
    { name: 'lock left behind', law: RETRY, history: { constructed: 'expired lock' }, corrupt: corruptLast('probe', (v) => ({ ...v, c: { result: { status: 'locked', holder: 'A' } } })) },
  ],
});

oracleProperty({
  id: 'installer-migrate-one-job', owns: ['src/installer/migrate.ts'], histories, resolve, model, reached, driver, check: checkOne,
  law: { statement: 'For every two jobs started together, neither applies a migration the other applied, together they apply exactly what the ledger gained, each reports the clean outcome or that the other holds the lock, and they end where one clean run ends.', authority, limits },
  calibrations: [{ name: 'both applied the first migration', law: ONE, history: { constructed: 'rival 1' }, corrupt: corruptLast('final', (v) => ({ ...v, b: { result: { status: 'done', applied: ['0001_m0.sql'] } }, a: { result: { status: 'done', applied: ['0001_m0.sql', '0002_m1.sql', '0003_m2.sql'] } } })) }],
});
