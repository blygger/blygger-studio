/** This oracle owns how the installer finds its target: `findTarget` names the
 * one Worker and database in a Cloudflare account that hold the proof token
 * the Studio wrote into its own database, checked on its answer and on every
 * database and Worker in the account. It owns `src/installer/target.ts`.
 *
 * ```ts
 * findTarget(account, proof) // → { script, databaseId }: the one Worker whose serving version binds a database holding the proof
 * findTarget(account, proof) // → refused: no Worker, or several, hold it; or the proof is not a well-formed token
 * ```
 *
 * Why not take the script name from the browser, or match the Studio's
 * address against routes? The browser's word is not evidence, and a Worker
 * cannot read its own name or database id. A route can be shared, shadowed or
 * path-mounted. The token, written by the Studio into its own database at its
 * signed-in owner's request, can only be found where that Studio stores data.
 *
 * Two parts carry it. The proof: a one-time token in `installer_proof`. The
 * serving versions: a Worker counts through every version that serves
 * traffic, so a canary half of a gradual deployment counts too. The token
 * arrives from a browser, so it is accepted only in a strict token form; a
 * quote in it must never reach SQL.
 *
 * Decision by Venkatesh Rao (GitHub vgururao), 2026-12-13: blygger-spec
 * docs/web-install-update-plan.md §7.1 U6 (target fidelity), with the database
 * proof put to him on 2026-12-14 as the way to establish the target for
 * installations the engine did not create. One target: findTarget names a
 * Worker and database exactly when exactly one Worker's serving versions bind
 * a database holding the proof, and refuses otherwise, saying why. Reads
 * only: no database or Worker in the account changes.
 *
 * How the oracle knows: the model computes the holders from the plan's
 * account (which Worker binds which database, which databases hold the
 * token). The driver builds that account on FakeWorkers and FakeD1, calls
 * findTarget, and reads every database's contents and every Worker's versions
 * before and after.
 *
 * Limits: Workers bind one database binding each per version; accounts hold up
 * to four Workers and four databases.
 */
import fc from 'fast-check';
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { findTarget, type AccountApi } from '../src/installer/target.ts';
import { FakeD1 } from './fake-d1-http.ts';
import { FakeWorkers } from './fake-workers-api.ts';

type Script = { db: number | null; canary: number | null };
type Db = { table: boolean; holds: boolean; other: boolean };
type Proof = 'valid' | 'quote' | 'empty' | 'too long' | 'spaces';
type History = { scripts: Script[]; dbs: Db[]; proof: Proof };

const dbIndex = fc.option(fc.integer({ min: 0, max: 3 }), { nil: null });
const history: fc.Arbitrary<History> = fc.record({
  scripts: fc.array(fc.record({ db: dbIndex, canary: fc.option(fc.integer({ min: 0, max: 3 }), { nil: null, freq: 4 }) }), { minLength: 1, maxLength: 4 }),
  dbs: fc.array(fc.record({ table: fc.boolean(), holds: fc.boolean(), other: fc.boolean() }), { minLength: 4, maxLength: 4 }),
  proof: fc.constantFrom<Proof>('valid', 'valid', 'valid', 'quote', 'empty', 'too long', 'spaces'),
});

const TOKEN = 'proof_7f3k9q2m4x8v1c6b0n5z';
const OTHER = 'proof_aaaaaaaaaaaaaaaaaaaaaaaa';
// Malformed proofs. The quoted one would match every proof table if it reached SQL as text.
const PROOFS: Record<Proof, string> = { valid: TOKEN, quote: "x' OR '1'='1", empty: '', 'too long': `proof_${'a'.repeat(200)}`, spaces: 'proof 7f3k9q2m4x8v1c6b0n5z' };

// ── The model ──────────────────────────────────────────────────────────────
type Expected = { ok: boolean; script?: string; databaseId?: string; names: string[]; tags: string[] };
function model(h: History): Expected {
  const holds = (d: number) => h.dbs[d].table && h.dbs[d].holds;
  const holders = h.scripts.flatMap((s, i) => [...new Set([s.db, s.canary].filter((d): d is number => d !== null))].filter(holds).map((d) => ({ script: `s${i}`, db: `db-${d}` })));
  const tags = [
    h.proof !== 'valid' ? 'malformed proof' : holders.length === 0 ? 'no holder' : holders.length > 1 ? 'several holders' : 'one holder',
    ...(h.scripts.some((s) => s.canary !== null) ? ['canary'] : []),
    ...(holders.some((p) => h.scripts[Number(p.script.slice(1))].db !== Number(p.db.slice(3))) ? ['held by canary'] : []),
    ...(h.dbs.some((d) => d.table && d.other) ? ['other tokens'] : []),
  ];
  if (h.proof !== 'valid') return { ok: false, names: [], tags };
  if (holders.length === 1) return { ok: true, script: holders[0].script, databaseId: holders[0].db, names: [], tags };
  // A refusal for several holders names them, so the owner can see the clash.
  return { ok: false, names: holders.length > 1 ? [...new Set(holders.map((p) => p.script))] : [], tags };
}

// ── The driver ─────────────────────────────────────────────────────────────
async function driver(h: History, observe: (checkpoint: string, value: unknown) => void) {
  const dbs = h.dbs.map((d) => {
    const fake = new FakeD1();
    if (d.table) {
      fake.sqlite.exec('CREATE TABLE installer_proof (token TEXT PRIMARY KEY, created INTEGER NOT NULL)');
      if (d.holds) fake.sqlite.prepare('INSERT INTO installer_proof VALUES (?, 1)').run(TOKEN);
      if (d.other) fake.sqlite.prepare('INSERT INTO installer_proof VALUES (?, 2)').run(OTHER);
    }
    return fake;
  });
  try {
    const d1Binding = (d: number | null) => (d === null ? [] : [{ type: 'd1', name: 'DB', id: `db-${d}` }]);
    const workers = h.scripts.map((s) => {
      const fake = new FakeWorkers();
      fake.seed([...d1Binding(s.db), { type: 'plain_text', name: 'MOUNT', text: '' }], [{ name: 'index.js', content: '// release r0', type: 'application/javascript+module' }], { date: '2026-11-01', flags: [] });
      if (s.canary !== null) fake.splitWith([...d1Binding(s.canary), { type: 'plain_text', name: 'MOUNT', text: '' }]);
      return fake;
    });
    const world = () => ({
      dbs: dbs.map((d) => (d.sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'installer_proof'").get()?.n ? d.sqlite.prepare('SELECT token, created FROM installer_proof ORDER BY token').all().map((r) => [r.token, r.created]) : null)),
      workers: workers.map((w) => ({ versions: w.versions.length, active: w.active.map((a) => `${a.version_id}@${a.percentage}`) })),
    });
    const account: AccountApi = {
      scriptNames: async () => workers.map((_, i) => `s${i}`),
      workers: (script) => workers[Number(script.slice(1))].api(),
      d1: (id) => dbs[Number(id.slice(3))].transport(),
    };
    const before = world();
    const result = await findTarget(account, PROOFS[h.proof]).then((r) => ({ ...r }), (e: unknown) => ({ thrown: String((e as Error)?.message ?? e) }));
    observe('target', { result, before, after: world() });
  } finally {
    for (const d of dbs) d.close();
  }
}

// ── The checks ─────────────────────────────────────────────────────────────
const ONE = 'one target';
const READS = 'reads only';
type Seen = { result: Record<string, unknown>; before: unknown; after: unknown };
const seen = (trace: readonly Observation[]) => trace.find((o) => o.checkpoint === 'target')!.value as Seen;
function checkOne(_h: History, trace: readonly Observation[], expected: Expected) {
  const { result } = seen(trace);
  const reason = String(result.reason ?? '');
  const actual = result.ok === true ? { ok: true, script: result.script, databaseId: result.databaseId }
    : { ok: result.ok ?? `threw: ${String(result.thrown)}`, explained: reason.length > 0, names: expected.names.filter((n) => reason.includes(n)) };
  const owed = expected.ok ? { ok: true, script: expected.script, databaseId: expected.databaseId } : { ok: false, explained: true, names: expected.names };
  return differs('target', ONE, actual, owed) ?? pass;
}
const checkReads = (_h: History, trace: readonly Observation[]) => {
  const { before, after } = seen(trace);
  return differs('target', READS, after, before, 'findTarget changed a database or a Worker') ?? pass;
};

const none: Script = { db: null, canary: null };
const empty: Db = { table: false, holds: false, other: false };
const holding: Db = { table: true, holds: true, other: true };
const constructed = [
  { name: 'one holder', enters: ['one holder', 'other tokens'], build: (): History => ({ scripts: [{ db: 0, canary: null }, { db: 1, canary: null }, none], dbs: [holding, { table: true, holds: false, other: true }, empty, empty], proof: 'valid' }) },
  { name: 'no holder', enters: ['no holder'], build: (): History => ({ scripts: [{ db: 1, canary: null }], dbs: [holding, { table: true, holds: false, other: false }, empty, empty], proof: 'valid' }) },
  { name: 'shared database', enters: ['several holders'], build: (): History => ({ scripts: [{ db: 0, canary: null }, { db: 0, canary: null }], dbs: [holding, empty, empty, empty], proof: 'valid' }) },
  { name: 'held through a canary', enters: ['one holder', 'canary', 'held by canary'], build: (): History => ({ scripts: [{ db: 1, canary: 0 }], dbs: [holding, empty, empty, empty], proof: 'valid' }) },
  ...(['quote', 'empty', 'too long', 'spaces'] as Proof[]).map((proof) => ({ name: `malformed: ${proof}`, enters: ['malformed proof', 'other tokens'], build: (): History => ({ scripts: [{ db: 0, canary: null }], dbs: [holding, empty, empty, empty], proof }) })),
];
const histories = { arbitrary: history, runs: 60, fixedSeeds: [20261214], constructed, states: ['one holder', 'no holder', 'several holders', 'malformed proof', 'canary', 'held by canary', 'other tokens'] };
const reached = (_h: History, _t: readonly Observation[], expected: Expected) => expected.tags;
const authority = 'Decision by Venkatesh Rao (GitHub vgururao), 2026-12-13: blygger-spec docs/web-install-update-plan.md §7.1 U6, with the database proof put to him on 2026-12-14 for installations the engine did not create.';
const limits = 'Accounts of up to four Workers and four databases; one database binding per version.';
const corrupt = (change: (s: Seen) => Seen) => (trace: readonly Observation[]) => trace.map((o) => (o.checkpoint === 'target' ? { ...o, value: change(o.value as Seen) } : o));

oracleProperty({
  id: 'installer-target-one', owns: ['src/installer/target.ts'], histories, model, reached, driver, check: checkOne,
  law: { statement: "For every account and proof, findTarget names a Worker and database exactly when the proof is a well-formed token and exactly one Worker's serving versions bind a database holding it, and names that pair; otherwise it refuses and says why, naming the Workers when several hold it.", authority, limits },
  calibrations: [
    { name: 'a shared database picked', law: ONE, history: { constructed: 'shared database' }, corrupt: corrupt((s) => ({ ...s, result: { ok: true, script: 's0', databaseId: 'db-0' } })) },
    { name: 'an injected proof matched', law: ONE, history: { constructed: 'malformed: quote' }, corrupt: corrupt((s) => ({ ...s, result: { ok: true, script: 's0', databaseId: 'db-0' } })) },
  ],
});

oracleProperty({
  id: 'installer-target-reads', owns: ['src/installer/target.ts'], histories, model, reached, driver, check: checkReads,
  law: { statement: 'For every account and proof, findTarget changes no database and no Worker in the account.', authority, limits },
  calibrations: [{ name: 'proof consumed', law: READS, history: { constructed: 'one holder' }, corrupt: corrupt((s) => ({ ...s, after: { ...(s.after as object), dbs: [] } })) }],
});
