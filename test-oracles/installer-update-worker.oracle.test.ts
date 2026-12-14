/** This oracle owns the installer's code update: `updateWorker` puts a
 * release's code in front of an installation's existing settings through
 * Cloudflare's Versions and Deployments API, checked on what the serving
 * Worker's `env` holds after each update. It owns `src/installer/update-worker.ts`.
 *
 * ```ts
 * updateWorker(api, release, { job, health }) // → updated: env = the serving version's settings, plus the release's new variables
 * updateWorker(api, brokenRelease, …) // → rolled-back: the pre-job version serves again, env unchanged
 * updateWorker(api, release, …) // → refused, nothing uploaded: traffic split, a newer version the engine did not make, or a binding the installation lacks
 * ```
 *
 * Why is "keep every binding" not enough? Cloudflare's `keep_bindings` copies
 * from the newest uploaded version, not from the one serving (measured on
 * 2026-12-13). After an operator's `wrangler versions upload`, or after this
 * engine rolled a bad release back, the newest version is not the serving one,
 * and an update that keeps bindings would quietly hand the installation that
 * version's variables, or lose its bucket.
 *
 * Three parts carry the rule. The serving version is the source of truth: its
 * readable settings (variables, MOUNT, the database, the bucket) are sent back
 * explicitly, and a release's default never replaces a value the installation
 * has. Secrets cannot be read, so they are kept, which is only safe when the
 * newest version carries the serving version's secrets: it is the serving
 * version, or this engine's own upload from a job based on it. The health
 * check decides: the new version serves only if the installation then reports
 * the release; otherwise the pre-job version is deployed again.
 *
 * Decision by Venkatesh Rao (GitHub vgururao), 2026-12-13: blygger-spec
 * docs/web-install-update-plan.md §7.1 U3 made exact, U7, and the refusal
 * law. Settings preserved: after an update the serving version has every
 * setting the pre-job serving version had, values identical, secrets
 * included, plus the release's new variables, on the release's compatibility
 * date and flags. Rollback: after a failed health
 * check the pre-job version serves and env is unchanged. Refusal: an update
 * refuses, uploading nothing, while traffic is split between versions, while a
 * version newer than the serving one exists that this engine did not make from
 * it, or when the release needs a database, bucket or secret the installation
 * lacks; a refusal names the stray version or the missing binding.
 *
 * How the oracle knows: the model replays the history on name→value maps (the
 * operator's Wrangler commands as Wrangler does them, from the newest version)
 * and predicts each update's outcome and env from the rule alone. The driver
 * plays the same history on FakeWorkers and reads env, the serving versions
 * and the version count around every update.
 *
 * Limits: FakeWorkers reproduces Cloudflare in the measured behaviours only.
 * Cron schedules and script-level settings (cache options, placement) are not
 * observed. Concurrent jobs are not exercised here; the migration lock
 * (installer-migrate) serialises a job's steps.
 */
import fc from 'fast-check';
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { updateWorker, type UpdateWorkerOutcome, type WorkerRelease } from '../src/installer/update-worker.ts';
import { FakeWorkers } from './fake-workers-api.ts';

type Release = { newVars: number; newNeed: null | 'secret_text' | 'd1'; healthy: boolean };
type Op = { kind: 'secret put' } | { kind: 'versions upload' } | { kind: 'rollback by wrangler' } | { kind: 'gradual' } | { kind: 'split existing' } | { kind: 'update'; release: Release };
type History = { operatorVars: number; ops: Op[]; final: Release };
type Env = Record<string, string>;

const release: fc.Arbitrary<Release> = fc.record({
  newVars: fc.nat({ max: 2 }),
  newNeed: fc.constantFrom<Release['newNeed']>(null, null, 'secret_text', 'd1'),
  healthy: fc.boolean(),
});
const op: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ kind: fc.constant('secret put' as const) }),
  fc.record({ kind: fc.constant('versions upload' as const) }),
  fc.record({ kind: fc.constant('rollback by wrangler' as const) }),
  fc.record({ kind: fc.constant('gradual' as const) }),
  fc.record({ kind: fc.constant('split existing' as const) }),
  fc.record({ kind: fc.constant('update' as const), release }),
);
const history: fc.Arbitrary<History> = fc.record({ operatorVars: fc.nat({ max: 2 }), ops: fc.array(op, { maxLength: 4 }), final: release });

// ── The installation and the releases ─────────────────────────────────────
const seedEnv = (operatorVars: number): Env => ({
  DB: 'd1:db-1', MEDIA: 'r2_bucket:media-1', MOUNT: 'plain_text:/blyg',
  OWNER_PASSWORD: 'secret_text:pw-0', COOKIE_SECRET: 'secret_text:ck-0',
  ...Object.fromEntries(Array.from({ length: operatorVars }, (_, i) => [`OP${i}`, `plain_text:op-${i}`])),
});
// The installation was deployed on an older runtime; every release moves it to this one.
const SEED_RUNTIME = { date: '2026-07-01', flags: [] as string[] };
const RELEASE_RUNTIME = { date: '2026-11-01', flags: ['nodejs_compat'] };
// A release's own defaults: MOUNT's would be wrong for this installation.
const releaseVars = (r: Release): Record<string, string> => ({ MOUNT: '', ...Object.fromEntries(Array.from({ length: r.newVars }, (_, i) => [`NEW${i}`, `new-${i}`])) });
function workerRelease(r: Release, n: number): WorkerRelease {
  return {
    version: `r${n}`, mainModule: 'index.js', compatibilityDate: RELEASE_RUNTIME.date, compatibilityFlags: RELEASE_RUNTIME.flags,
    modules: [{ name: 'index.js', content: `// release r${n}${r.healthy ? '' : ' BROKEN'}`, type: 'application/javascript+module' }],
    vars: releaseVars(r),
    needs: [{ name: 'DB', type: 'd1' }, { name: 'MEDIA', type: 'r2_bucket' }, { name: 'OWNER_PASSWORD', type: 'secret_text' }, { name: 'COOKIE_SECRET', type: 'secret_text' }, ...(r.newNeed ? [{ name: 'NEEDED', type: r.newNeed }] : [])],
  };
}

// ── The model: the rule replayed on name→value maps ────────────────────────
type Owed = { status: UpdateWorkerOutcome['status']; env: Env; runtime: typeof SEED_RUNTIME; mentions: string[] };
type Expected = { updates: Owed[]; tags: string[] };
function model(h: History): Expected {
  const versions: { env: Env; base?: number; runtime: typeof SEED_RUNTIME }[] = [{ env: seedEnv(h.operatorVars), runtime: SEED_RUNTIME }];
  let active = [0];
  const latest = () => versions.length - 1;
  const updates: Expected['updates'] = [];
  const tags = new Set<string>();
  // Wrangler's commands carry the newest version's runtime; the engine's carry the release's.
  const push = (env: Env, base?: number) => versions.push({ env, base, runtime: base === undefined ? versions[latest()].runtime : RELEASE_RUNTIME }) - 1;
  [...h.ops, { kind: 'update' as const, release: h.final }].forEach((o, i) => {
    // The operator's commands build on the newest version, as Wrangler does.
    if (o.kind === 'secret put') { active = [push({ ...versions[latest()].env, OWNER_PASSWORD: `secret_text:pw-${i + 1}` })]; tags.add('secret put'); }
    else if (o.kind === 'versions upload') { push({ ...versions[latest()].env, STAGED: `plain_text:staged-${i}` }); tags.add('staged version'); }
    else if (o.kind === 'rollback by wrangler') { active = [0]; tags.add('wrangler rollback'); }
    else if (o.kind === 'gradual') { active = [active[0], push({ ...versions[latest()].env, STAGED: `plain_text:canary-${i}` })]; }
    else if (o.kind === 'split existing') { if (versions.length > 1) { active = [latest(), latest() - 1]; tags.add('split existing'); } }
    else {
      const serving = versions[active[0]].env;
      const runtime = versions[active[0]].runtime;
      const refuse = (tag: string, mentions: string[]) => { updates.push({ status: 'refused', env: serving, runtime, mentions }); tags.add(tag); };
      const ownUpload = versions[latest()].base === active[0];
      if (ownUpload && latest() !== active[0]) tags.add('after engine rollback');
      // A refusal names what blocks the update: the stray version, or the missing binding.
      if (active.length > 1) return refuse('refused: split', []);
      if (latest() !== active[0] && !ownUpload) return refuse('refused: newer version', [`version-${latest() + 1}`]);
      if (o.release.newNeed) return refuse('refused: new need', ['NEEDED']);
      const next: Env = { ...serving };
      for (const [name, value] of Object.entries(releaseVars(o.release))) if (!(name in next)) { next[name] = `plain_text:${value}`; tags.add('new variable'); }
      const id = push(next, active[0]);
      if (o.release.healthy) { active = [id]; updates.push({ status: 'updated', env: next, runtime: RELEASE_RUNTIME, mentions: [] }); tags.add('updated'); }
      else { updates.push({ status: 'rolled-back', env: serving, runtime, mentions: [] }); tags.add('rolled back'); }
    }
  });
  return { updates, tags: [...tags] };
}

// ── The driver ─────────────────────────────────────────────────────────────
type Snap = { env: Env; runtime: typeof SEED_RUNTIME; active: string[]; count: number };
type Call = { outcome: Record<string, unknown>; before: Snap; after: Snap };
async function driver(h: History, observe: (checkpoint: string, value: unknown) => void) {
  const fake = new FakeWorkers();
  fake.seed(Object.entries(seedEnv(h.operatorVars)).map(([name, tv]) => {
    const [type, value] = [tv.slice(0, tv.indexOf(':')), tv.slice(tv.indexOf(':') + 1)];
    return type === 'd1' ? { type, name, id: value } : type === 'r2_bucket' ? { type, name, bucket_name: value } : { type, name, text: value };
  }), [{ name: 'index.js', content: '// release r0', type: 'application/javascript+module' }], SEED_RUNTIME);
  const snap = (): Snap => ({ env: fake.env(), runtime: fake.runtime(), active: fake.active.map((a) => a.version_id), count: fake.versions.length });
  let n = 0;
  for (const [i, o] of [...h.ops, { kind: 'update' as const, release: h.final }].entries()) {
    if (o.kind === 'secret put') fake.secretPut('OWNER_PASSWORD', `pw-${i + 1}`);
    else if (o.kind === 'versions upload') fake.versionsUpload('STAGED', `staged-${i}`);
    else if (o.kind === 'rollback by wrangler') fake.rollbackTo(0);
    else if (o.kind === 'gradual') fake.gradual('STAGED', `canary-${i}`);
    else if (o.kind === 'split existing') fake.splitExisting();
    else {
      n++;
      const before = snap();
      const outcome = await updateWorker(fake.api(), workerRelease(o.release, n), { job: `job-${n}`, health: async () => fake.health() })
        .then((r) => ({ ...r }), (e: unknown) => ({ status: 'thrown', message: String((e as Error)?.message ?? e) }));
      observe('update', { outcome, before, after: snap() } satisfies Call);
    }
  }
}

// ── The checks ─────────────────────────────────────────────────────────────
const PRESERVED = 'settings preserved';
const ROLLBACK = 'rollback restores';
const REFUSAL = 'refusal changes nothing';
const calls = (trace: readonly Observation[]) => trace.filter((o) => o.checkpoint === 'update').map((o) => o.value as Call);
function judge(status: UpdateWorkerOutcome['status'], law: string, owed: (call: Call, expected: Expected['updates'][number]) => { actual: unknown; expected: unknown }) {
  return (_h: History, trace: readonly Observation[], expected: Expected) => {
    const seen = calls(trace);
    for (const [i, owedCall] of expected.updates.entries()) {
      const call = seen[i];
      if (!call) return differs('update', law, `update ${i + 1} missing`, `update ${i + 1}`)!;
      if (owedCall.status !== status && call.outcome.status !== status) continue;
      const { actual, expected: want } = owed(call, owedCall);
      const verdict = differs('update', law, { update: i + 1, status: call.outcome.status, ...(actual as object) }, { update: i + 1, status: owedCall.status, ...(want as object) });
      if (verdict) return verdict;
    }
    return pass;
  };
}
const checkPreserved = judge('updated', PRESERVED, (call, owed) => ({ actual: { env: call.after.env, runtime: call.after.runtime }, expected: { env: owed.env, runtime: owed.runtime } }));
const checkRollback = judge('rolled-back', ROLLBACK, (call, owed) => ({ actual: { env: call.after.env, active: call.after.active }, expected: { env: owed.env, active: call.before.active } }));
const reason = (call: Call) => String(call.outcome.reason ?? '');
const checkRefusal = judge('refused', REFUSAL, (call, owed) => ({
  actual: { ...call.after, explained: reason(call).length > 0, mentions: owed.mentions.filter((m) => reason(call).includes(m)) },
  expected: { ...call.before, env: owed.env, explained: true, mentions: owed.mentions },
}));

// ── Histories ──────────────────────────────────────────────────────────────
const good: Release = { newVars: 0, newNeed: null, healthy: true };
const constructed = [
  { name: 'clean update', enters: ['updated'], build: () => ({ operatorVars: 2, ops: [], final: good }) },
  { name: 'new variables', enters: ['updated', 'new variable'], build: () => ({ operatorVars: 1, ops: [], final: { ...good, newVars: 2 } }) },
  { name: 'broken release', enters: ['rolled back'], build: () => ({ operatorVars: 1, ops: [], final: { ...good, healthy: false } }) },
  { name: 'update after engine rollback', enters: ['after engine rollback', 'updated'], build: () => ({ operatorVars: 2, ops: [{ kind: 'update' as const, release: { ...good, newVars: 1, healthy: false } }], final: good }) },
  { name: 'staged version', enters: ['staged version', 'refused: newer version'], build: () => ({ operatorVars: 1, ops: [{ kind: 'versions upload' as const }], final: good }) },
  { name: 'split traffic', enters: ['refused: split'], build: () => ({ operatorVars: 0, ops: [{ kind: 'gradual' as const }], final: good }) },
  // Newest version serving first: only the split check stands between it and a collapsed rollout.
  { name: 'split between existing versions', enters: ['split existing', 'refused: split'], build: () => ({ operatorVars: 0, ops: [{ kind: 'secret put' as const }, { kind: 'split existing' as const }], final: good }) },
  { name: 'new secret needed', enters: ['refused: new need'], build: () => ({ operatorVars: 0, ops: [], final: { ...good, newNeed: 'secret_text' as const } }) },
  { name: 'secret put then update', enters: ['secret put', 'updated'], build: () => ({ operatorVars: 1, ops: [{ kind: 'secret put' as const }], final: good }) },
  // The engine's version was made from the secret-put version, not from the one Wrangler rolled back to.
  { name: 'wrangler rollback past an update', enters: ['wrangler rollback', 'refused: newer version'], build: () => ({ operatorVars: 1, ops: [{ kind: 'secret put' as const }, { kind: 'update' as const, release: good }, { kind: 'rollback by wrangler' as const }], final: good }) },
  { name: 'wrangler rollback to the update base', enters: ['wrangler rollback', 'updated'], build: () => ({ operatorVars: 1, ops: [{ kind: 'update' as const, release: good }, { kind: 'rollback by wrangler' as const }], final: good }) },
  { name: 'two updates', enters: ['updated'], build: () => ({ operatorVars: 2, ops: [{ kind: 'update' as const, release: { ...good, newVars: 1 } }], final: { ...good, newVars: 2 } }) },
];
const histories = {
  arbitrary: history, runs: 60, fixedSeeds: [20261213], constructed,
  states: ['updated', 'new variable', 'rolled back', 'after engine rollback', 'staged version', 'refused: newer version', 'refused: split', 'split existing', 'refused: new need', 'secret put', 'wrangler rollback'],
};
const reached = (_h: History, _trace: readonly Observation[], expected: Expected) => expected.tags;
const authority = 'Decision by Venkatesh Rao (GitHub vgururao), 2026-12-13: blygger-spec docs/web-install-update-plan.md §7.1 U3 (made exact), U7 and the refusal law, approved after the keep_bindings measurements of that day.';
const limits = 'Against FakeWorkers, which reproduces the Versions API only in the behaviours measured on 2026-12-13. Cron schedules and script-level settings (cache options, placement, tail consumers) are not observed; concurrent jobs are not exercised.';
const corruptCall = (index: number, change: (call: Call) => Call) => (trace: readonly Observation[]) => {
  const at = trace.map((o, i) => (o.checkpoint === 'update' ? i : -1)).filter((i) => i >= 0)[index];
  return at === undefined ? undefined : trace.map((o, i) => (i === at ? { ...o, value: change(o.value as Call) } : o));
};

oracleProperty({
  id: 'installer-update-preserved', owns: ['src/installer/update-worker.ts'], histories, model, reached, driver, check: checkPreserved,
  law: { statement: "For every update that succeeds, the serving version's env holds every setting the pre-job serving version held, with the same value, secrets included, plus the release's new variables, no release default replaces an existing value, and the serving version runs with the release's compatibility date and flags.", authority, limits },
  calibrations: [
    { name: 'a secret lost', law: PRESERVED, history: { constructed: 'clean update' }, corrupt: corruptCall(0, (c) => ({ ...c, after: { ...c.after, env: Object.fromEntries(Object.entries(c.after.env).filter(([k]) => k !== 'COOKIE_SECRET')) } })) },
    { name: 'MOUNT replaced by the release default', law: PRESERVED, history: { constructed: 'new variables' }, corrupt: corruptCall(0, (c) => ({ ...c, after: { ...c.after, env: { ...c.after.env, MOUNT: 'plain_text:' } } })) },
  ],
});

oracleProperty({
  id: 'installer-update-rollback', owns: ['src/installer/update-worker.ts'], histories, model, reached, driver, check: checkRollback,
  law: { statement: 'For every update whose release fails the health check, the version that served before the job serves again and env is unchanged.', authority, limits },
  calibrations: [{ name: 'broken version left serving', law: ROLLBACK, history: { constructed: 'broken release' }, corrupt: corruptCall(0, (c) => ({ ...c, after: { ...c.after, active: ['version-2'] } })) }],
});

oracleProperty({
  id: 'installer-update-refusal', owns: ['src/installer/update-worker.ts'], histories, model, reached, driver, check: checkRefusal,
  law: { statement: 'For every update attempted while traffic is split, while a version newer than the serving one exists that the engine did not make from it, or for a release needing a database, bucket or secret the installation lacks, the update refuses, uploads and deploys nothing, and says why, naming the stray version or the missing binding; and it refuses in no other case.', authority, limits },
  calibrations: [{ name: 'refused after uploading', law: REFUSAL, history: { constructed: 'staged version' }, corrupt: corruptCall(0, (c) => ({ ...c, after: { ...c.after, count: c.after.count + 1 } })) }],
});
