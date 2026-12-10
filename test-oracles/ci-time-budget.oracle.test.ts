/** This oracle owns Check's queue-free time and the budget step's verdict:
 * what `measure(workflowGraph(file, load), target, jobs)` returns for a
 * workflow and the jobs API's list for one run attempt, when it refuses, and
 * the exit code and log of `run`, the CLI the workflow calls. It owns
 * `scripts/ci-time-budget.ts#workflowGraph`, `#measure` and `#run`.
 *
 * ```ts
 * measure(graph, 'gate', jobs).criticalMs // → the longest needs chain of run times, queues left out
 * measure(graph, 'gate', jobs).path       // → one such chain, with each step's run and queue time
 * measure(graph, 'gate', jobs) // → throws, naming both, when a measured job and another job match one run job's name
 * measure(graph, 'gate', jobs) // → throws, naming k0, when no run job matches measured job k0
 * workflowGraph('w.yml', load) // → throws, naming k0 and k1, when k0 needs k1 and k1 needs k0
 * run({ args: ['w.yml', 'gate', '22', 'jobs.json'], … }) // → 1 and one ::error:: line when over 22 minutes, else 0
 * run({ args: ['w.yml', 'nojob', '22', 'jobs.json'], … }) // → 1 and ::error:: with the refusal's message
 * ```
 *
 * Why does a job that waited 20 minutes for a runner not count, when the job
 * it waited beside ran 10? `c` needs `a` (ran 10 min) and `b` (queued 20, ran
 * 2). In the run, `c` started at minute 22. Without queues it starts at
 * minute 10, after `a`, so the measure is 10 + c, not 2 + c: the chain is
 * picked by run time, not by which need finished last.
 *
 * Three parts make the answer. The expansion: a reusable-workflow call is
 * replaced by its jobs; the called workflow's first jobs wait for the call's
 * needs, and a job that needs the call waits for all of the call's jobs. The
 * attribution: GitHub names each run job after its workflow job, so a run
 * job's time belongs to the measured job whose name it matches. The weight:
 * a measured job weighs its slowest run job's run time (completed_at −
 * started_at, zero when GitHub's times run backwards, as they do for skipped
 * jobs); a skipped job weighs nothing and is no step, and a skipped
 * call, listed once under its own name, excuses every job inside it.
 *
 * The laws: for every acyclic workflow and every list of completed run jobs,
 * `criticalMs` is the largest total weight of a needs chain that ends at one
 * of the target's needs (critical path, issue #229's option 2). `path` is the
 * steps of one such chain, in needs order (reported path). A run job belongs
 * to the measured job whose GitHub name it matches: its `name` with each
 * `${{ … }}` matching any text, or its key; a matrix job without an
 * expression adds its values in parentheses; a called workflow's jobs are
 * prefixed `caller / `. Jobs the target does not need are ignored, and a run
 * job that a measured job and any other workflow job match is refused
 * (attribution). A measured job
 * that no run job matches, unless it is inside a skipped call, is refused
 * (no silent lane): it would otherwise weigh nothing, and the budget could
 * never fail for it. A `needs` cycle is
 * refused with an error that names the cycle (cycle). Valid input returns; an
 * undefined need, a target the workflow does not define, a reusable workflow
 * that is not local, and a measured run job that is unfinished, or that ran
 * without a valid timestamp, are refused with an error naming them (valid
 * input). The target's own run job is unfinished while it measures, and is
 * ignored. When several refusals apply, any one is accepted if its
 * error names that refusal's jobs.
 *
 * The budget step's laws: `run` returns 1 and prints one `::error::` line,
 * stating the critical time and the budget, exactly when `criticalMs` is more
 * than the budget of m minutes, m × 60,000 ms, so a Check at exactly the
 * budget passes; a missing argument or a budget that is not a positive finite
 * number returns 2 with the usage line (budget verdict). A refusal, or a
 * workflow loader or job reader that fails with whatever it throws, returns 1
 * with `::error::` and the message, never a stack trace (refusal annotation). The log is a heading, one line
 * per path step with its run time, the word `queued`, its queue time and its
 * job, the critical time against the budget, and with a run start the
 * wall-clock time since it (0m 00s for a start later than now); each
 * duration is whole minutes and two-digit whole seconds, rounded down
 * (report).
 *
 * The model expands the history's workflow itself, matches names with its own
 * glob reading of GitHub's rule, and enumerates every chain by brute force;
 * it never imports the script. The histories generate up to six jobs, an
 * optional call nested one level deeper, matrix instances, skipped, failed
 * and unfinished jobs, queues, the three naming forms with regex characters,
 * jobs outside the target's closure, and optional cycles, undefined needs,
 * missing lanes, unknown targets, remote calls and broken timestamps; the
 * budget step adds budgets on both sides of the critical time, exactly at
 * it, and invalid, plus valid and unreadable run starts, and loaders and
 * readers that throw an Error or a string. Each edge has a
 * constructed history. The driver records the result or the error's text, or
 * `run`'s exit code and lines, and each law's check judges only its own part.
 *
 * Limits: the workflow comes as parsed objects (the CLI's `yq` step and its
 * `process` wiring are not owned), names follow the three generated forms,
 * and a reusable workflow never calls itself.
 */
import fc from 'fast-check';
import { differs, oracleProperty, pass, violation, type Observation } from '@tanstack/oracles';
import { USAGE, measure, run, workflowGraph, type RunJob } from '../scripts/ci-time-budget.ts';

type Outcome = 'success' | 'failure' | 'unfinished';
type Broken = 'none' | 'started' | 'completed' | 'created';
type Instance = { ready: number; queued: number; ran: number; outcome: Outcome; broken: Broken };
type Naming = 'key' | 'literal' | 'expr';
type Job = { needs: number[]; back: number | null; ghost: boolean; missing: boolean; naming: Naming; stem: number; matrix: boolean; skipped: boolean; instances: Instance[] };
type History = { main: Job[]; inner: Job[]; deep: Job[]; call: number | null; deepCall: number | null; gate: number[]; target: boolean; remote: boolean };

// Name stems; four of them carry regex metacharacters.
const STEMS = ['lint', 'e2e', 'a.b', 'x+[y]', '(z)*', 'm|n'];
const rare = (weight: number) => fc.oneof({ weight, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) });
const instance = fc.record({
  // A little below zero: GitHub's times can run backwards (a job that ends before it starts).
  ready: fc.nat(7200), queued: fc.integer({ min: -60, max: 1800 }), ran: fc.integer({ min: -60, max: 1800 }),
  outcome: fc.oneof({ weight: 16, arbitrary: fc.constant<Outcome>('success') }, { weight: 3, arbitrary: fc.constant<Outcome>('failure') }, { weight: 1, arbitrary: fc.constant<Outcome>('unfinished') }),
  broken: fc.oneof({ weight: 57, arbitrary: fc.constant<Broken>('none') }, ...(['started', 'completed', 'created'] as const).map(b => ({ weight: 1, arbitrary: fc.constant<Broken>(b) }))),
});
const job = fc.record({
  needs: fc.array(fc.nat(5), { maxLength: 3 }),
  back: fc.oneof({ weight: 19, arbitrary: fc.constant(null) }, { weight: 1, arbitrary: fc.nat(5) }),
  ghost: rare(29), missing: rare(29), skipped: rare(9),
  naming: fc.constantFrom<Naming>('key', 'literal', 'expr'), stem: fc.nat(5), matrix: fc.boolean(),
  instances: fc.array(instance, { minLength: 1, maxLength: 3 }),
});
const arbitrary = fc.record({
  main: fc.array(job, { minLength: 1, maxLength: 6 }), inner: fc.array(job, { maxLength: 4 }), deep: fc.array(job, { maxLength: 3 }),
  call: fc.option(fc.nat(5), { nil: null }), deepCall: fc.option(fc.nat(3), { nil: null }), gate: fc.array(fc.nat(5), { minLength: 1, maxLength: 3 }),
  target: rare(29), remote: rare(9),
});

// --- Plan: the workflow files the driver loads, the run jobs GitHub would list, and the jobs the model reads.
// `callers` are the name templates (`name`, or the key) of the calls above the job, outermost first.
type ModelJob = { id: string; file: number; needs: string[]; calls: number | null; name?: string; matrix: boolean; callers: string[] };
type Plan = { files: Record<string, { jobs: Record<string, object> }>; runs: RunJob[]; jobs: ModelJob[]; gate: string[]; target: string; remote: string | null };
const FILES = ['w.yml', 'inner.yml', 'deep.yml'];
const LETTERS = ['k', 'i', 'd'];
const at = (s: number) => new Date(Date.UTC(2026, 11, 9) + s * 1000).toISOString();
const REMOTE = 'octo/repo/.github/workflows/inner.yml@v1';

function resolve(h: History): Plan {
  const lists = [h.main, h.inner, h.deep];
  const callAt = [h.call !== null && h.inner.length ? h.call % h.main.length : -1, -1, -1];
  callAt[1] = callAt[0] >= 0 && h.deepCall !== null && h.deep.length ? h.deepCall % h.inner.length : -1;
  const used = [true, callAt[0] >= 0, callAt[1] >= 0];
  const files: Plan['files'] = {}, runs: RunJob[] = [], jobs: ModelJob[] = [];
  const gate = [...new Set(h.gate.map(n => `k${n % h.main.length}`))];
  // A call's name may carry an expression of its own (`${{ inputs.mode }}`, here evaluated to "fast").
  const template = (f: number, i: number) => {
    const j = lists[f][i];
    return j.naming === 'key' ? `${LETTERS[f]}${i}` : j.naming === 'expr' ? `${STEMS[j.stem]} (\${{ inputs.mode }})` : STEMS[j.stem];
  };
  const shownCall = (f: number, i: number) => template(f, i).replace('${{ inputs.mode }}', 'fast');
  const callers = [[], used[1] ? [template(0, callAt[0])] : [], used[2] ? [template(0, callAt[0]), template(1, callAt[1])] : []];
  const prefixes = ['', used[1] ? `${shownCall(0, callAt[0])} / ` : '', ''];
  prefixes[2] = used[2] ? `${prefixes[1]}${shownCall(1, callAt[1])} / ` : '';
  // GitHub lists a skipped call once, under the call's own name, and none of the jobs inside it.
  const inSkipped = [false, used[1] && h.main[callAt[0]].skipped, false];
  inSkipped[2] = used[2] && (inSkipped[1] || h.inner[callAt[1]].skipped);
  for (const f of [0, 1, 2]) {
    if (!used[f]) continue;
    const specs: Record<string, object> = {};
    lists[f].forEach((j, i) => {
      const id = `${LETTERS[f]}${i}`, calls = callAt[f] === i ? f + 1 : null;
      const needs = [...new Set([
        ...(i > 0 ? j.needs.map(n => `${LETTERS[f]}${n % i}`) : []),
        ...(j.back !== null && i < lists[f].length - 1 ? [`${LETTERS[f]}${i + 1 + j.back % (lists[f].length - i - 1)}`] : []),
        ...(j.ghost ? ['ghost'] : []),
      ])];
      const name = j.naming === 'key' ? undefined : calls !== null ? template(f, i) : j.naming === 'expr' ? `${STEMS[j.stem]} (\${{ matrix.v }})` : STEMS[j.stem];
      const matrix = calls === null && j.matrix;
      const values = j.instances.map((_, n) => `v${n}`);
      const uses = calls === null ? undefined : calls === 1 && h.remote ? REMOTE : `./${FILES[calls]}`;
      specs[id] = { ...(needs.length ? { needs } : {}), ...(name === undefined ? {} : { name }), ...(uses === undefined ? {} : { uses }), ...(matrix ? { strategy: { matrix: { v: values } } } : {}) };
      jobs.push({ id, file: f, needs, calls, name, matrix, callers: callers[f] });
      if (inSkipped[f]) return;
      if (calls !== null) {
        if (j.skipped) runs.push({ name: prefixes[f] + shownCall(f, i), status: 'completed', conclusion: 'skipped', created_at: at(j.instances[0].ready), started_at: at(j.instances[0].ready + 1), completed_at: at(j.instances[0].ready) });
        return;
      }
      if (j.missing) return;
      const base = name ?? id;
      if (j.skipped) {
        // GitHub lists a skipped job once, with its name unevaluated and a start after its end.
        const t = j.instances[0].ready;
        runs.push({ name: prefixes[f] + base, status: 'completed', conclusion: 'skipped', created_at: at(t), started_at: at(t + 1), completed_at: at(t) });
        return;
      }
      (matrix ? j.instances : j.instances.slice(0, 1)).forEach((run, n) => {
        const value = matrix ? values[n] : '';
        const shown = j.naming === 'expr' ? `${STEMS[j.stem]} (${value})` : matrix ? `${base} (${value})` : base;
        const done = run.outcome !== 'unfinished';
        runs.push({
          name: prefixes[f] + shown, status: done ? 'completed' : 'in_progress', conclusion: done ? run.outcome : null,
          created_at: run.broken === 'created' ? 'not a time' : at(run.ready),
          started_at: run.broken === 'started' ? null : at(run.ready + run.queued),
          completed_at: done && run.broken !== 'completed' ? at(run.ready + run.queued + run.ran) : null,
        });
      });
    });
    if (f === 0) specs.gate = { needs: gate };
    files[FILES[f]] = { jobs: specs };
  }
  // The budget job is still running while it measures.
  runs.push({ name: 'gate', status: 'in_progress', conclusion: null, created_at: at(0), started_at: at(1), completed_at: null });
  return { files, runs, jobs, gate, target: h.target ? 'nojob' : 'gate', remote: used[1] && h.remote ? REMOTE : null };
}

// --- Model.
type Step = { job: string; ranMs: number; queuedMs: number };
type Cause = 'ghost' | 'target' | 'remote' | 'unfinished' | 'stamp' | 'cycle' | 'ambiguous' | 'missing';
type Refusal = { law: string; cause: Cause; names: string[] };
type Expected = { refusals: Refusal[]; criticalMs: number; chains: Step[][][]; measured: string[] };
const LAW = { critical: 'critical path', path: 'reported path', attribution: 'attribution', lane: 'no silent lane', valid: 'valid input', cycle: 'cycle' };

/** GitHub's naming rule, read as a glob: each `${{ … }}` matches any text, a
 * matrix job without an expression may add its (nonempty) values in
 * parentheses, and each call above the job adds its own name and " / ". */
type Token = { lit: string } | { any: true } | { values: true };
function tokens(j: ModelJob): Token[] {
  const levels = [...j.callers.map(base => ({ base, matrix: false })), { base: j.name ?? j.id, matrix: j.matrix }];
  return levels.flatMap(({ base, matrix }, n): Token[] => {
    const parts = base.split(/\$\{\{.*?\}\}/s);
    const glob = parts.flatMap((part, k): Token[] => (k === 0 ? [{ lit: part }] : [{ any: true }, { lit: part }]));
    return [...(n > 0 ? [{ lit: ' / ' }] : []), ...glob, ...(matrix && parts.length === 1 ? [{ values: true } as const] : [])];
  });
}
function matches(ts: Token[], text: string, i = 0, at = 0): boolean {
  if (i === ts.length) return at === text.length;
  const t = ts[i];
  if ('lit' in t) return text.startsWith(t.lit, at) && matches(ts, text, i + 1, at + t.lit.length);
  if ('any' in t) {
    for (let end = at; end <= text.length; end++) if (matches(ts, text, i + 1, end)) return true;
    return false;
  }
  if (matches(ts, text, i + 1, at)) return true;
  if (!text.startsWith(' (', at)) return false;
  for (let close = text.indexOf(')', at + 3); close >= 0; close = text.indexOf(')', close + 1)) if (matches(ts, text, i + 1, close + 1)) return true;
  return false;
}
const named = (j: ModelJob, text: string) => matches(tokens(j), text);

function model(plan: Plan): Expected {
  const byId = new Map(plan.jobs.map(j => [j.id, j]));
  // The expansion: first jobs of a called file wait for the call's needs; the call waits for all its jobs.
  const callerOf = (file: number) => plan.jobs.find(j => j.calls === file);
  const needsOf = (j: ModelJob): string[] => {
    if (j.calls !== null) return plan.jobs.filter(k => k.file === j.calls).map(k => k.id);
    const caller = callerOf(j.file);
    return j.needs.length === 0 && caller ? needsOf({ ...caller, calls: null }) : j.needs;
  };
  const refusals: Refusal[] = [];
  for (const j of plan.jobs) if (j.needs.includes('ghost')) refusals.push({ law: LAW.valid, cause: 'ghost', names: ['ghost'] });
  if (plan.remote) refusals.push({ law: LAW.valid, cause: 'remote', names: [plan.remote] });
  if (!byId.has(plan.target) && plan.target !== 'gate') refusals.push({ law: LAW.valid, cause: 'target', names: [plan.target] });
  // Every simple cycle is one applicable refusal.
  const walk = (id: string, stack: string[]) => {
    for (const next of needsOf(byId.get(id)!).filter(n => byId.has(n))) {
      const back = stack.indexOf(next);
      if (back >= 0) refusals.push({ law: LAW.cycle, cause: 'cycle', names: stack.slice(back) });
      else walk(next, [...stack, next]);
    }
  };
  for (const j of plan.jobs) walk(j.id, [j.id]);
  const measured = new Set<string>();
  const reach = (id: string) => {
    if (measured.has(id) || !byId.has(id)) return;
    measured.add(id);
    needsOf(byId.get(id)!).forEach(reach);
  };
  if (plan.target === 'gate') plan.gate.forEach(reach);
  const lanes = [...measured].map(id => byId.get(id)!).filter(j => j.calls === null);
  // A call was skipped when a skipped run job carries its own name; every job inside it is then excused.
  const skippedCall = (c: ModelJob) => plan.runs.some(r => r.conclusion === 'skipped' && named({ ...c, matrix: false }, r.name));
  const insideSkippedCall = (j: ModelJob): boolean => {
    const call = plan.jobs.find(c => c.calls === j.file);
    return call !== undefined && (skippedCall(call) || insideSkippedCall(call));
  };
  const owned = new Map(lanes.map(j => [j.id, plan.runs.filter(r => named(j, r.name))]));
  // Every workflow job that runs itself (not a call), the target included, can claim a run job.
  const runners = [...plan.jobs.filter(j => j.calls === null), { id: 'gate', file: 0, needs: plan.gate, calls: null, matrix: false, callers: [] }];
  for (const run of plan.runs) {
    const claims = runners.filter(j => named(j, run.name)).map(j => j.id);
    if (claims.length > 1 && claims.some(id => measured.has(id))) refusals.push({ law: LAW.attribution, cause: 'ambiguous', names: claims });
  }
  for (const j of lanes) {
    const runs = owned.get(j.id)!;
    if (runs.length === 0 && !insideSkippedCall(j)) refusals.push({ law: LAW.lane, cause: 'missing', names: [j.id] });
    for (const run of runs) {
      if (run.status !== 'completed') refusals.push({ law: LAW.valid, cause: 'unfinished', names: [run.name] });
      else if (run.conclusion !== 'skipped' && [run.created_at, run.started_at, run.completed_at].some(t => t === null || Number.isNaN(Date.parse(t)))) {
        refusals.push({ law: LAW.valid, cause: 'stamp', names: [run.name] });
      }
    }
  }
  if (refusals.length) return { refusals, criticalMs: 0, chains: [], measured: [...measured] };

  // The weight, and the steps a job may contribute: its slowest run jobs that ran.
  const ms = (iso: string | null) => Date.parse(iso!);
  const options = new Map<string, { weight: number; steps: Step[] }>();
  for (const id of measured) {
    const ran = (owned.get(id) ?? []).filter(r => r.conclusion !== 'skipped')
      // A run or queue time below zero counts as zero.
      .map(r => ({ job: r.name, ranMs: Math.max(0, ms(r.completed_at) - ms(r.started_at!)), queuedMs: Math.max(0, ms(r.started_at) - ms(r.created_at)) }));
    const weight = Math.max(0, ...ran.map(s => s.ranMs));
    options.set(id, { weight, steps: ran.filter(s => s.ranMs === weight) });
  }
  // Every needs chain ending at one of the gate's needs, starting anywhere.
  const chains: string[][] = [];
  const extend = (chain: string[]) => {
    chains.push(chain);
    for (const need of needsOf(byId.get(chain[0])!)) if (byId.has(need)) extend([need, ...chain]);
  };
  plan.gate.forEach(id => extend([id]));
  const total = (chain: string[]) => chain.reduce((sum, id) => sum + options.get(id)!.weight, 0);
  const criticalMs = Math.max(...chains.map(total));
  const slots = chains.filter(c => total(c) === criticalMs)
    .map(c => c.map(id => options.get(id)!.steps).filter(steps => steps.length > 0));
  const unique = [...new Map(slots.map(s => [JSON.stringify(s), s])).values()];
  return { refusals, criticalMs, chains: unique, measured: [...measured] };
}

// --- Driver: the real entry points, with the error text recorded as an observation.
function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void) {
  try {
    const graph = workflowGraph('w.yml', path => {
      const file = plan.files[path];
      if (!file) throw new Error(`no workflow ${path}`);
      return structuredClone(file);
    });
    const { criticalMs, path } = measure(graph, plan.target, structuredClone(plan.runs));
    observe('measure', { criticalMs, path: path.map(s => ({ job: s.job, ranMs: s.ranMs, queuedMs: s.queuedMs })) });
  } catch (error) {
    observe('measure', { refused: error instanceof Error ? `${error.name}: ${error.message}` : String(error) });
  }
}

// --- Checks: one per law, each judging only its own domain.
type Seen = { criticalMs?: number; path?: Step[]; refused?: string };
const seen = (trace: ReadonlyArray<Observation>) => trace[0]?.value as Seen | undefined;
const one = (trace: ReadonlyArray<Observation>, law: string) => differs('measure', law, trace.map(o => o.checkpoint), ['measure']);
/** A refusal law holds when production refuses and its error names every job of some applicable refusal. */
function refuses(law: string, trace: ReadonlyArray<Observation>, expected: Expected) {
  if (!expected.refusals.some(r => r.law === law)) return one(trace, law) ?? pass;
  const message = seen(trace)?.refused;
  const named = message !== undefined && expected.refusals.some(r => r.names.every(n => message.includes(n)));
  return one(trace, law) ?? (named ? pass : violation('measure', 'not refused with an error naming an applicable refusal', law,
    { actual: seen(trace), expected: expected.refusals }));
}
const valid = (expected: Expected) => expected.refusals.length === 0;

const fits = (path: Step[], chain: Step[][]) => path.length === chain.length && path.every((step, n) =>
  chain[n].some(o => o.job === step.job && o.ranMs === step.ranMs && o.queuedMs === step.queuedMs));

// --- Reach: each edge the laws need, read from the plan and the model.
const only = (e: Expected, cause: Cause) => e.refusals.length > 0 && e.refusals.every(r => r.cause === cause);
const ranOn = (plan: Plan, e: Expected, test: (j: ModelJob) => boolean) => valid(e) && plan.jobs.some(j => e.measured.includes(j.id) && j.calls === null && test(j));
const STATES: Record<string, (plan: Plan, e: Expected) => boolean> = {
  'call on the critical path': (p, e) => valid(e) && e.chains.some(c => c.some(slot => slot.some(s => s.job.includes(' / ')))),
  'nested call': (p, e) => valid(e) && p.jobs.some(j => j.file === 2 && e.measured.includes(j.id)),
  'matrix slowest': (p, e) => ranOn(p, e, j => j.matrix && new Set(p.runs.filter(r => named(j, r.name) && r.conclusion !== 'skipped').map(r => Date.parse(r.completed_at!) - Date.parse(r.started_at!))).size > 1),
  'skipped': (p, e) => ranOn(p, e, j => p.runs.some(r => named(j, r.name) && r.conclusion === 'skipped')),
  'run ends before it starts': (p, e) => ranOn(p, e, j => p.runs.some(r => named(j, r.name) && r.conclusion !== 'skipped' && Date.parse(r.completed_at!) < Date.parse(r.started_at!))),
  'starts before it is created': (p, e) => ranOn(p, e, j => p.runs.some(r => named(j, r.name) && r.conclusion !== 'skipped' && Date.parse(r.started_at!) < Date.parse(r.created_at))),
  'skipped call': (p, e) => valid(e) && p.jobs.some(c => c.calls !== null && e.measured.includes(c.id) && p.runs.some(r => r.conclusion === 'skipped' && named({ ...c, matrix: false }, r.name))),
  'tie': (p, e) => valid(e) && (e.chains.length > 1 || e.chains.some(c => c.some(slot => slot.length > 1))),
  'tied instances': (p, e) => valid(e) && e.chains.some(c => c.some(slot => slot.length > 1)),
  'queued': (p, e) => valid(e) && e.chains.some(c => c.some(slot => slot.some(s => s.queuedMs > 0))),
  'decoy': (p, e) => valid(e) && p.runs.some(r => r.name !== 'gate' && !p.jobs.some(j => e.measured.includes(j.id) && named(j, r.name))),
  'expression name': (p, e) => ranOn(p, e, j => j.name?.includes('${{') === true),
  'empty expression': (p, e) => ranOn(p, e, j => j.name?.includes('${{') === true && !j.matrix),
  'regex name': (p, e) => ranOn(p, e, j => /[.+[()*|]/.test(j.name ?? '')),
  'expression in a call\'s name': (p, e) => valid(e) && p.jobs.some(j => e.measured.includes(j.id) && j.callers.some(c => c.includes('${{'))),
  'zero-second step': (p, e) => valid(e) && e.chains.some(c => c.some(slot => slot.some(s => s.ranMs === 0))),
  'ambiguous': (p, e) => only(e, 'ambiguous') && e.refusals.every(r => r.names.every(id => e.measured.includes(id))),
  'measured and unmeasured overlap': (p, e) => only(e, 'ambiguous') && e.refusals.some(r => r.names.some(id => !e.measured.includes(id))),
  'missing lane': (p, e) => only(e, 'missing'),
  'unfinished': (p, e) => only(e, 'unfinished'),
  'undefined need': (p, e) => only(e, 'ghost'),
  'unknown target': (p, e) => only(e, 'target'),
  'remote workflow': (p, e) => only(e, 'remote'),
  'bad timestamp': (p, e) => only(e, 'stamp'),
  'cycle': (p, e) => only(e, 'cycle'),
};
const reached = (plan: Plan, _trace: ReadonlyArray<Observation>, e: Expected) => Object.keys(STATES).filter(s => STATES[s](plan, e));

// Constructed histories start from a generated one with every refusal removed, then force one edge.
const clean = (h: History): History => {
  const fix = (j: Job): Job => ({ ...j, back: null, ghost: false, missing: false, naming: 'key', instances: j.instances.map(i => ({ ...i, broken: 'none', outcome: i.outcome === 'unfinished' ? 'success' : i.outcome })) });
  return { ...h, main: h.main.map(fix), inner: h.inner.map(fix), deep: h.deep.map(fix), call: null, target: false, remote: false };
};
const two = (h: History): History => (h.main.length >= 2 ? h : { ...h, main: [h.main[0], h.main[0]] });
const ran = (j: Job, seconds: number, extra: Partial<Job> = {}): Job => ({ ...j, skipped: false, missing: false, ...extra, instances: [{ ...j.instances[0], ran: seconds }, ...j.instances.slice(1)] });
const first = (h: History, edit: (j: Job) => Job, gate = [0]): History => ({ ...h, main: [edit(h.main[0]), ...h.main.slice(1)], gate });
const second = (h: History, edit: (j: Job) => Job): History => ({ ...h, main: [h.main[0], edit(h.main[1]), ...h.main.slice(2)] });
const withCall = (h: History): History => ({ ...h, inner: [ran(h.inner[0] ?? h.main[0], 1800, { needs: [] }), ...h.inner.slice(1)], main: [{ ...h.main[0], skipped: false }, ...h.main.slice(1)], call: 0, deepCall: null, gate: [0] });
const BUILDS: Record<string, (h: History) => History> = {
  'call on the critical path': h => withCall(clean(h)),
  'nested call': h => { const c = withCall(clean(h)); return { ...c, deep: [ran(h.deep[0] ?? h.main[0], 900, { needs: [] }), ...c.deep.slice(1)].map(j => ({ ...j, back: null, ghost: false, missing: false, naming: 'key' as const, instances: j.instances.map(i => ({ ...i, broken: 'none' as const, outcome: 'success' as const })) })), deepCall: 0 }; },
  'matrix slowest': h => first(clean(h), j => ({ ...ran(j, 100, { matrix: true }), instances: [{ ...j.instances[0], ran: 100 }, { ...j.instances[0], ran: 900 }] })),
  'skipped': h => first(clean(h), j => ({ ...j, skipped: true })),
  'skipped call': h => { const c = withCall(clean(h)); return { ...c, main: [{ ...c.main[0], skipped: true }, ...c.main.slice(1)] }; },
  // Two instances of one matrix job with the same run time: either may be the step.
  'tied instances': h => first(clean(h), j => ({ ...ran(j, 600, { matrix: true }), instances: [{ ...j.instances[0], ran: 600 }, { ...j.instances[0], ran: 600, queued: 7 }] })),
  'tie': h => { const c = two(clean(h)); return { ...second(first(c, j => ran(j, 600, { matrix: false })), j => ran(j, 600, { matrix: false, needs: [] })), gate: [0, 1] }; },
  'queued': h => first(clean(h), j => ({ ...ran(j, 300, { matrix: false }), instances: [{ ...j.instances[0], ran: 300, queued: 900 }] })),
  // k1 is outside the gate's closure (k0 has no needs), and ran far longer than k0.
  'decoy': h => second(first(two(clean(h)), j => ran(j, 60, { matrix: false })), j => ran(j, 1800, { matrix: false })),
  'expression name': h => first(clean(h), j => ran(j, 120, { naming: 'expr', matrix: true })),
  'empty expression': h => first(clean(h), j => ran(j, 120, { naming: 'expr', matrix: false })),
  'regex name': h => first(clean(h), j => ran(j, 120, { naming: 'literal', stem: 3, matrix: true })),
  'expression in a call\'s name': h => { const c = withCall(clean(h)); return { ...c, main: [{ ...c.main[0], naming: 'expr' }, ...c.main.slice(1)] }; },
  'zero-second step': h => first(clean(h), j => ran(j, 0, { matrix: false })),
  'run ends before it starts': h => first(clean(h), j => ran(j, -30, { matrix: false })),
  'starts before it is created': h => first(clean(h), j => ({ ...ran(j, 120, { matrix: false }), instances: [{ ...j.instances[0], ran: 120, queued: -30 }] })),
  'ambiguous': h => { const c = two(clean(h)); return { ...second(first(c, j => ran(j, 60, { naming: 'expr', stem: 0, matrix: true })), j => ran(j, 60, { naming: 'expr', stem: 0, matrix: true })), gate: [0, 1] }; },
  // k1 is outside the gate's closure, and its run jobs' names fit k0's pattern.
  'measured and unmeasured overlap': h => second(first(two(clean(h)), j => ran(j, 60, { naming: 'expr', stem: 0, matrix: true })), j => ran(j, 60, { naming: 'expr', stem: 0, matrix: true })),
  'missing lane': h => first(clean(h), j => ({ ...j, missing: true })),
  'unfinished': h => first(clean(h), j => ({ ...ran(j, 60), instances: [{ ...j.instances[0], outcome: 'unfinished' }] })),
  'undefined need': h => first(clean(h), j => ({ ...j, ghost: true })),
  'unknown target': h => ({ ...clean(h), target: true }),
  'remote workflow': h => ({ ...withCall(clean(h)), remote: true }),
  'bad timestamp': h => first(clean(h), j => ({ ...ran(j, 60), instances: [{ ...j.instances[0], outcome: 'success', broken: 'completed' }] })),
  'cycle': h => { const c = two(clean(h)); return second(first(c, j => ({ ...j, back: 0 })), j => ({ ...j, needs: [0] })); },
};
const histories = {
  arbitrary, runs: 100, fixedSeeds: [20261209], states: Object.keys(STATES),
  constructed: Object.entries(BUILDS).map(([name, build]) => ({ name, enters: [name], build: (h: History): History => build(h) })),
};
const KYLE = 'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-09';
/** A calibration's wrong answer: the trace with each observed value rewritten. */
const corrupt = <T>(trace: ReadonlyArray<Observation>, value: (v: T) => T) => trace.map(o => ({ ...o, value: value(o.value as T) }));

oracleProperty({
  id: 'ci-budget-critical-path', owns: ['scripts/ci-time-budget.ts#workflowGraph', 'scripts/ci-time-budget.ts#measure'],
  law: {
    statement: 'For every acyclic workflow and every list of completed run jobs, criticalMs is the largest total, over the needs chains that end at one of the target\'s needs, of each job\'s slowest run time (completed_at − started_at, counted as zero when below zero); a skipped job weighs nothing, a reusable call is expanded into its jobs, a skipped call (listed once, under its own name) weighs nothing for every job inside it, and time spent queued never counts.',
    authority: `Issue #229, Venkatesh Rao (GitHub vgururao), 2026-12-09, option 2: "Sum the critical path of job run times, from each job's started_at to its completed_at, along the needs chain." ${KYLE}: adopted as the measure, with the reusable-call edges, the slowest matrix instance, skipped jobs and skipped calls at zero, and a time that runs backwards counted as zero.`,
    limits: 'Workflows of up to six jobs per file, one call nested one level deeper. A step that polls another job is part of its job\'s run time. A matrix instance that waits for a max-parallel slot inside the same run counts that wait as queue time, so it is left out (the formatting partitions run 15, at most 20 at once).',
  },
  histories, resolve, model, reached, driver,
  check: (_plan, trace, expected) => one(trace, LAW.critical) ?? (valid(expected) ? differs('measure', LAW.critical, seen(trace)?.criticalMs, expected.criticalMs) ?? pass : pass),
  calibrations: [{ name: 'queue counted', law: LAW.critical, history: { constructed: 'queued' },
    corrupt: trace => corrupt<Seen>(trace, v => ({ ...v, criticalMs: (v.criticalMs ?? 0) + (v.path ?? []).reduce((sum, s) => sum + s.queuedMs, 0) })) }],
});

oracleProperty({
  id: 'ci-budget-reported-path', owns: ['scripts/ci-time-budget.ts#workflowGraph', 'scripts/ci-time-budget.ts#measure'],
  law: {
    statement: 'For every acyclic workflow and every list of completed run jobs, path is the steps of one needs chain of greatest total, in needs order: one step for each job on it that ran, naming that job\'s slowest run job with its run time and its queue time (started_at − created_at), each counted as zero when below zero. Any chain of greatest total, and any slowest instance of a tie, is allowed.',
    authority: `${KYLE}: the log lists the critical path's jobs with their run and queue times, so a failure says which lane is slow.`,
    limits: 'The same bounds as the critical-path law.',
  },
  histories, resolve, model, reached, driver,
  check: (_plan, trace, expected) => {
    const bad = one(trace, LAW.path);
    if (bad || !valid(expected)) return bad ?? pass;
    const path = seen(trace)?.path;
    return path && expected.chains.some(chain => fits(path, chain)) ? pass
      : violation('measure', 'the path is not the steps of a needs chain of greatest total', LAW.path, { actual: path, expected: expected.chains });
  },
  calibrations: [{ name: 'path loses its last step', law: LAW.path, history: { constructed: 'call on the critical path' },
    corrupt: trace => corrupt<Seen>(trace, v => ({ ...v, path: (v.path ?? []).slice(0, -1) })) }],
});

oracleProperty({
  id: 'ci-budget-attribution', owns: ['scripts/ci-time-budget.ts#workflowGraph', 'scripts/ci-time-budget.ts#measure'],
  law: {
    statement: 'For every run job that a measured job matches by GitHub\'s naming rule (name with ${{ … }} matching any text, or the key; matrix values in parentheses when the name has no expression; "caller / " before a called workflow\'s jobs), when any other workflow job, measured or not, matches it too, measure refuses with an error naming every job it matches. Run jobs that only unmeasured jobs match are ignored, overlaps among them included.',
    authority: `${KYLE}: a run job's time goes to the measured job whose name it matches, and a name another job could own is refused rather than guessed; an overlap between a measured and an unmeasured job is a mistake in the CI setup, so the budget checks that none exists.`,
    limits: 'Names follow the key, literal and expression forms generated here, with regex characters in literal parts.',
  },
  histories, resolve, model, reached, driver,
  check: (_plan, trace, expected) => refuses(LAW.attribution, trace, expected),
  calibrations: [{ name: 'first owner wins', law: LAW.attribution, history: { constructed: 'ambiguous' },
    corrupt: trace => corrupt<Seen>(trace, () => ({ criticalMs: 60_000, path: [] })) }],
});

oracleProperty({
  id: 'ci-budget-no-silent-lane', owns: ['scripts/ci-time-budget.ts#workflowGraph', 'scripts/ci-time-budget.ts#measure'],
  law: {
    statement: 'For every measured workflow job that no run job matches, unless a reusable call it is inside was skipped, measure refuses with an error naming that job, instead of counting the lane as zero.',
    authority: `${KYLE}: a lane the budget cannot find must fail the check, or a renamed lane would pass the budget forever. GitHub lists skipped jobs too, so a real run always has a run job for every job, except inside a skipped reusable call, which GitHub lists once under the call's own name; a skipped call is normal and counts as zero.`,
    limits: 'A job whose run jobs are all listed but unmatched because GitHub named them in a form not generated here. That GitHub lists a skipped call once under its own name is read from its documentation; no skipped call has run in this repository.',
  },
  histories, resolve, model, reached, driver,
  check: (_plan, trace, expected) => refuses(LAW.lane, trace, expected),
  calibrations: [{ name: 'missing lane counts zero', law: LAW.lane, history: { constructed: 'missing lane' },
    corrupt: trace => corrupt<Seen>(trace, () => ({ criticalMs: 0, path: [] })) }],
});

oracleProperty({
  id: 'ci-budget-valid-input', owns: ['scripts/ci-time-budget.ts#workflowGraph', 'scripts/ci-time-budget.ts#measure'],
  law: {
    statement: 'For every acyclic workflow whose needs are all defined, measured with a target it defines, whose reusable workflows are local, with every measured job\'s run jobs completed with valid timestamps and no ambiguous or missing lane, measure returns. A need the workflow does not define, a target it does not define, a reusable workflow that is not local, and a measured run job that is unfinished, or that ran without a valid created_at, started_at or completed_at, are each refused with an error naming it. The target\'s own unfinished run job is ignored.',
    authority: `${KYLE}: measure returns for valid input, and refuses input it cannot measure rather than guessing; the unknown target, the remote reusable workflow and the broken timestamp were added to the refusals the same day, so that a job without a valid time cannot count as zero.`,
    limits: 'Undefined needs are the generated name "ghost", the unknown target is "nojob", the remote call is one owner/repo reference, and a broken timestamp is null or one unparsable string.',
  },
  histories, resolve, model, reached, driver,
  check: (_plan, trace, expected) => {
    if (!valid(expected)) return refuses(LAW.valid, trace, expected);
    const refused = seen(trace)?.refused;
    return one(trace, LAW.valid) ?? (refused === undefined ? pass : violation('measure', 'valid input was refused', LAW.valid, { actual: refused, expected: 'a result' }));
  },
  calibrations: [
    { name: 'valid input refused', law: LAW.valid, history: { constructed: 'matrix slowest' }, corrupt: trace => corrupt<Seen>(trace, () => ({ refused: 'Error: boom' })) },
    { name: 'broken timestamp counts zero', law: LAW.valid, history: { constructed: 'bad timestamp' }, corrupt: trace => corrupt<Seen>(trace, () => ({ criticalMs: 0, path: [] })) },
  ],
});

oracleProperty({
  id: 'ci-budget-cycle', owns: ['scripts/ci-time-budget.ts#workflowGraph', 'scripts/ci-time-budget.ts#measure'],
  law: {
    statement: 'For every workflow whose expanded needs contain a cycle, workflowGraph or measure refuses with an error naming every job of one cycle.',
    authority: `${KYLE}: refuse a needs cycle with an error that names the cycle. GitHub refuses cyclic workflows before running them, so only a local run meets one.`,
    limits: 'Cycles within one file; a reusable workflow that calls itself is not generated.',
  },
  histories, resolve, model, reached, driver,
  check: (_plan, trace, expected) => refuses(LAW.cycle, trace, expected),
  calibrations: [{ name: 'stack overflow', law: LAW.cycle, history: { constructed: 'cycle' },
    corrupt: trace => corrupt<Seen>(trace, () => ({ refused: 'RangeError: Maximum call stack size exceeded' })) }],
});

// --- The budget step: `run`, the CLI the workflow calls.
type BudgetKind = 'minutes' | 'exact' | 'second under' | 'second over' | 'zero' | 'negative' | 'word' | 'empty' | 'infinite' | 'missing' | 'no workflow' | 'no target';
type StartKind = 'none' | 'valid' | 'unreadable';
type Io = 'ok' | 'workflow Error' | 'workflow string' | 'jobs Error' | 'jobs string';
type CliHistory = { base: History; budget: BudgetKind; minutes: number; start: StartKind; elapsed: number; io: Io };
type CliPlan = { plan: Plan; budget: BudgetKind; args: string[]; now: number; startMs: number | null; io: Io };
// What a failing loader or reader throws; `yq` and JSON.parse throw Errors, a caller's reader may throw anything.
const IO_FAILURE: Record<Exclude<Io, 'ok'>, string> = { 'workflow Error': 'yq: cannot read w.yml', 'workflow string': 'w.yml is not YAML', 'jobs Error': 'Unexpected token in jobs.json', 'jobs string': 'jobs.json is empty' };
const cliArbitrary = fc.record({
  base: arbitrary,
  budget: fc.constantFrom<BudgetKind>('minutes', 'exact', 'second under', 'second over', 'zero', 'negative', 'word', 'empty', 'infinite', 'missing', 'no workflow', 'no target'),
  // A little below zero: a run start later than the runner's clock.
  minutes: fc.integer({ min: 1, max: 30 }), start: fc.constantFrom<StartKind>('none', 'valid', 'unreadable'), elapsed: fc.integer({ min: -60_000, max: 10_000_000 }),
  io: fc.oneof({ weight: 16, arbitrary: fc.constant<Io>('ok') }, ...(['workflow Error', 'workflow string', 'jobs Error', 'jobs string'] as const).map(io => ({ weight: 1, arbitrary: fc.constant<Io>(io) }))),
});
const BUDGETS: Record<BudgetKind, (criticalMs: number, minutes: number) => string> = {
  'minutes': (_c, m) => String(m), 'exact': c => String(c / 60_000),
  'second under': c => String((c + 1000) / 60_000), 'second over': c => String((c - 1000) / 60_000),
  'zero': () => '0', 'negative': (_c, m) => String(-m), 'word': () => 'soon', 'empty': () => '',
  'infinite': (_c, m) => (m % 2 ? '1e999' : 'Infinity'), 'missing': () => '', 'no workflow': (_c, m) => String(m), 'no target': (_c, m) => String(m),
};
function resolveCli(h: CliHistory): CliPlan {
  const plan = resolve(h.base);
  const budget = BUDGETS[h.budget](model(plan).criticalMs, h.minutes);
  const startIso = at(h.minutes * 1000);
  const start = h.start === 'valid' ? [startIso] : h.start === 'unreadable' ? ['yesterday'] : [];
  const args = h.budget === 'missing' ? ['w.yml', plan.target, String(h.minutes)]
    : [h.budget === 'no workflow' ? '' : 'w.yml', h.budget === 'no target' ? '' : plan.target, budget, 'jobs.json', ...start];
  return { plan, budget: h.budget, args, now: Date.parse(startIso) + h.elapsed, startMs: h.start === 'valid' ? Date.parse(startIso) : null, io: h.io };
}

const HEADER = 'Critical path (run time, then the runner queue it leaves out):';
/** A duration as the report promises it: whole minutes and two-digit whole seconds, rounded down. */
const dur = (ms: number) => `${Math.floor(ms / 60_000)}m ${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}s`;
type CliExpected =
  | { kind: 'usage' }
  | { kind: 'refused'; refusals: string[][] }
  | { kind: 'measured'; over: boolean; criticalMs: number; budgetMs: number; chains: Step[][][]; wall: string | null };
function cliModel(c: CliPlan): CliExpected {
  // Every one of the first four arguments is required.
  const minutes = c.args.slice(0, 4).every(Boolean) && c.args.length >= 4 ? Number(c.args[2]) : NaN;
  if (!(Number.isFinite(minutes) && minutes > 0)) return { kind: 'usage' };
  const e = model(c.plan);
  const refusals = [...e.refusals.map(r => r.names), ...(c.args[4] === 'yesterday' ? [['run start']] : []), ...(c.io === 'ok' ? [] : [[IO_FAILURE[c.io]]])];
  if (refusals.length) return { kind: 'refused', refusals };
  const budgetMs = minutes * 60_000;
  return { kind: 'measured', over: e.criticalMs > budgetMs, criticalMs: e.criticalMs, budgetMs, chains: e.chains, wall: c.startMs === null ? null : dur(Math.max(0, c.now - c.startMs)) };
}
type CliSeen = { code?: number; lines: string[]; threw?: string };
function cliDriver(c: CliPlan, observe: (checkpoint: string, value: unknown) => void) {
  const lines: string[] = [];
  try {
    const code = run({
      args: [...c.args], now: c.now, print: line => { lines.push(line); },
      load: path => {
        if (c.io === 'workflow Error') throw new Error(IO_FAILURE[c.io]);
        if (c.io === 'workflow string') throw IO_FAILURE[c.io];
        const file = c.plan.files[path];
        if (!file) throw new Error(`no workflow ${path}`);
        return structuredClone(file);
      },
      readJobs: () => {
        if (c.io === 'jobs Error') throw new Error(IO_FAILURE[c.io]);
        if (c.io === 'jobs string') throw IO_FAILURE[c.io];
        return structuredClone(c.plan.runs);
      },
    });
    observe('run', { code, lines });
  } catch (error) {
    observe('run', { lines, threw: error instanceof Error ? `${error.name}: ${error.message}` : String(error) });
  }
}
const cliSeen = (trace: ReadonlyArray<Observation>) => (trace[0]?.value ?? { lines: [] }) as CliSeen;
const errors = (v: CliSeen) => v.lines.filter(l => l.startsWith('::error::'));
const CLI = { verdict: 'budget verdict', annotation: 'refusal annotation', report: 'report' };
const oneRun = (trace: ReadonlyArray<Observation>, law: string) => differs('run', law, trace.map(o => o.checkpoint), ['run']);

// A budget of (critical ± 1 s) / 60,000 minutes is a float, a hair off a whole second.
const FLOAT_SLACK_MS = 1;
const CLI_STATES: Record<string, (c: CliPlan, e: CliExpected) => boolean> = {
  'exactly at the budget': (c, e) => e.kind === 'measured' && e.criticalMs > 0 && e.criticalMs === e.budgetMs,
  'one second over': (c, e) => e.kind === 'measured' && e.over && e.criticalMs - e.budgetMs < 1000 + FLOAT_SLACK_MS,
  'one second under': (c, e) => e.kind === 'measured' && !e.over && e.budgetMs > e.criticalMs && e.budgetMs - e.criticalMs < 1000 + FLOAT_SLACK_MS,
  'well over': (c, e) => e.kind === 'measured' && e.criticalMs - e.budgetMs > 60_000,
  'well under': (c, e) => e.kind === 'measured' && e.budgetMs - e.criticalMs > 60_000,
  'zero budget': (c, e) => e.kind === 'usage' && c.budget === 'zero',
  'negative budget': (c, e) => e.kind === 'usage' && c.budget === 'negative',
  'word budget': (c, e) => e.kind === 'usage' && (c.budget === 'word' || c.budget === 'empty'),
  'infinite budget': (c, e) => e.kind === 'usage' && c.budget === 'infinite',
  'missing argument': (c, e) => e.kind === 'usage' && c.budget === 'missing',
  'empty workflow argument': (c, e) => e.kind === 'usage' && c.budget === 'no workflow',
  'empty target argument': (c, e) => e.kind === 'usage' && c.budget === 'no target',
  'measure refused': (c, e) => e.kind === 'refused' && c.args[4] !== 'yesterday' && c.io === 'ok',
  'workflow unreadable (Error)': (c, e) => e.kind === 'refused' && c.io === 'workflow Error' && e.refusals.length === 1,
  'workflow unreadable (string)': (c, e) => e.kind === 'refused' && c.io === 'workflow string' && e.refusals.length === 1,
  'job list unreadable (Error)': (c, e) => e.kind === 'refused' && c.io === 'jobs Error' && e.refusals.length === 1,
  'job list unreadable (string)': (c, e) => e.kind === 'refused' && c.io === 'jobs string' && e.refusals.length === 1,
  'unreadable run start': (c, e) => e.kind === 'refused' && c.args[4] === 'yesterday' && e.refusals.length === 1,
  'wall-clock line': (c, e) => e.kind === 'measured' && e.wall !== null,
  'run start in the future': (c, e) => e.kind === 'measured' && c.startMs !== null && c.now < c.startMs,
  'steps in the report': (c, e) => e.kind === 'measured' && e.chains.every(chain => chain.length >= 1),
};
const cliReached = (c: CliPlan, _t: ReadonlyArray<Observation>, e: CliExpected) => Object.keys(CLI_STATES).filter(s => CLI_STATES[s](c, e));
// Each budget step edge starts from a measured history whose critical path is k0's 300 seconds.
const measured300 = (h: CliHistory): CliHistory => ({ ...h, base: BUILDS['queued'](h.base), start: 'none', io: 'ok' });
const CLI_BUILDS: Record<string, (h: CliHistory) => CliHistory> = {
  'exactly at the budget': h => ({ ...measured300(h), budget: 'exact' }),
  'one second over': h => ({ ...measured300(h), budget: 'second over' }),
  'one second under': h => ({ ...measured300(h), budget: 'second under' }),
  'well over': h => ({ ...measured300(h), budget: 'minutes', minutes: 1 }),
  'well under': h => ({ ...measured300(h), budget: 'minutes', minutes: 30 }),
  'zero budget': h => ({ ...measured300(h), budget: 'zero' }),
  'negative budget': h => ({ ...measured300(h), budget: 'negative' }),
  'word budget': h => ({ ...measured300(h), budget: 'word' }),
  'infinite budget': h => ({ ...measured300(h), budget: 'infinite' }),
  'missing argument': h => ({ ...measured300(h), budget: 'missing' }),
  'empty workflow argument': h => ({ ...measured300(h), budget: 'no workflow' }),
  'empty target argument': h => ({ ...measured300(h), budget: 'no target' }),
  'measure refused': h => ({ ...h, base: BUILDS['cycle'](h.base), budget: 'minutes', start: 'none', io: 'ok' }),
  'workflow unreadable (Error)': h => ({ ...measured300(h), budget: 'minutes', io: 'workflow Error' }),
  'workflow unreadable (string)': h => ({ ...measured300(h), budget: 'minutes', io: 'workflow string' }),
  'job list unreadable (Error)': h => ({ ...measured300(h), budget: 'minutes', io: 'jobs Error' }),
  'job list unreadable (string)': h => ({ ...measured300(h), budget: 'minutes', io: 'jobs string' }),
  'unreadable run start': h => ({ ...measured300(h), budget: 'minutes', start: 'unreadable' }),
  'wall-clock line': h => ({ ...measured300(h), budget: 'minutes', start: 'valid', elapsed: Math.abs(h.elapsed) }),
  'run start in the future': h => ({ ...measured300(h), budget: 'minutes', start: 'valid', elapsed: -5000 }),
  'steps in the report': h => ({ ...measured300(h), budget: 'minutes' }),
};
const cliHistories = {
  arbitrary: cliArbitrary, runs: 100, fixedSeeds: [20261209], states: Object.keys(CLI_STATES),
  constructed: Object.entries(CLI_BUILDS).map(([name, build]) => ({ name, enters: [name], build: (h: CliHistory): CliHistory => build(h) })),
};

oracleProperty({
  id: 'ci-budget-verdict', owns: ['scripts/ci-time-budget.ts#run'],
  law: {
    statement: 'For every measured run and every budget of m minutes, run returns 1 and prints exactly one ::error:: line, stating the critical time and then the budget as the report formats them, when criticalMs is more than m × 60,000, and returns 0 with no ::error:: line otherwise, so a Check exactly at the budget passes. A missing argument, or a budget that is not a positive finite number, returns 2 and prints only the usage line.',
    authority: `#223's budget step failed only when the elapsed time was over 22 minutes (elapsed_ms > 22 * 60 * 1000), and docs/testing.md fails Check runs "whose critical path takes more than 22 minutes". ${KYLE}: adopted, with infinite budgets refused and the ::error:: line stating both times, since the Checks page shows only the annotation.`,
    limits: 'Budgets are whole minutes, the critical time exactly or one second either side, and the invalid forms generated here.',
  },
  histories: cliHistories, resolve: resolveCli, model: cliModel, reached: cliReached, driver: cliDriver,
  check: (_c, trace, e) => {
    const bad = oneRun(trace, CLI.verdict);
    if (bad || e.kind === 'refused') return bad ?? pass;
    const v = cliSeen(trace);
    if (e.kind === 'usage') return differs('run', CLI.verdict, { code: v.code, lines: v.lines }, { code: 2, lines: [USAGE] }) ?? pass;
    const states = (line: string) => { const at = line.indexOf(dur(e.criticalMs)); return at >= 0 && line.indexOf(dur(e.budgetMs), at + dur(e.criticalMs).length) >= 0; };
    return differs('run', CLI.verdict, { code: v.code, errors: errors(v).length }, { code: e.over ? 1 : 0, errors: e.over ? 1 : 0 })
      ?? (e.over && !states(errors(v)[0]) ? violation('run', 'the ::error:: line does not state the critical time and then the budget', CLI.verdict, { actual: errors(v)[0], expected: [dur(e.criticalMs), dur(e.budgetMs)] }) : pass);
  },
  calibrations: [
    { name: 'budget never fails', law: CLI.verdict, history: { constructed: 'one second over' }, corrupt: trace => corrupt<CliSeen>(trace, v => ({ code: 0, lines: v.lines.filter(l => !l.startsWith('::error::')) })) },
    { name: 'annotation without the times', law: CLI.verdict, history: { constructed: 'one second over' }, corrupt: trace => corrupt<CliSeen>(trace, v => ({ ...v, lines: v.lines.map(l => (l.startsWith('::error::') ? '::error::over budget' : l)) })) },
    { name: 'infinite budget accepted', law: CLI.verdict, history: { constructed: 'infinite budget' }, corrupt: trace => corrupt<CliSeen>(trace, () => ({ code: 0, lines: [HEADER] })) },
  ],
});

oracleProperty({
  id: 'ci-budget-refusal-annotation', owns: ['scripts/ci-time-budget.ts#run'],
  law: {
    statement: 'For every input that workflowGraph or measure refuses, for an unreadable run start, and for a workflow loader or job reader that fails, whatever it throws, run returns 1 and prints exactly one ::error:: line, which names every job of one applicable refusal or carries the failure\'s message; it never throws.',
    authority: `${KYLE}: a refusal is annotated with ::error:: and its message, so the Checks page shows why the budget step failed instead of a stack trace; failures to read the workflow (yq) or the job list (JSON) are annotated the same way.`,
    limits: 'The refusals generated by the measure histories, the run start "yesterday", and one Error and one string from each of the loader and the reader.',
  },
  histories: cliHistories, resolve: resolveCli, model: cliModel, reached: cliReached, driver: cliDriver,
  check: (_c, trace, e) => {
    const bad = oneRun(trace, CLI.annotation);
    if (bad || e.kind !== 'refused') return bad ?? pass;
    const v = cliSeen(trace), lines = errors(v);
    const named = v.threw === undefined && v.code === 1 && lines.length === 1 && e.refusals.some(names => names.every(n => lines[0].includes(n)));
    return named ? pass : violation('run', 'a refusal was not one ::error:: line naming it, with exit code 1', CLI.annotation, { actual: v, expected: e.refusals });
  },
  calibrations: [{ name: 'stack trace', law: CLI.annotation, history: { constructed: 'measure refused' },
    corrupt: trace => corrupt<CliSeen>(trace, () => ({ lines: [], threw: 'Error: needs cycle: k0 → k1 → k0' })) }],
});

oracleProperty({
  id: 'ci-budget-report', owns: ['scripts/ci-time-budget.ts#run'],
  law: {
    statement: 'For every measured run, run prints the heading, then one line per step of a reported path with its run time, "queued", its queue time and its job, then "Check time without runner queues: <critical> (budget <budget>)", then, with a run start, "Wall-clock time so far, queues included: <now − start>" (0m 00s when the start is later than now), and nothing else but the verdict\'s ::error:: line. Each duration is whole minutes and two-digit whole seconds, rounded down.',
    authority: `docs/testing.md: "The log lists the jobs on the path with their run and queue times. It also prints the wall-clock time." ${KYLE}: adopted, with the duration format; a run start later than now shows 0m 00s.`,
    limits: 'Durations below a few hours; the padding before each step line is free.',
  },
  histories: cliHistories, resolve: resolveCli, model: cliModel, reached: cliReached, driver: cliDriver,
  check: (_c, trace, e) => {
    const bad = oneRun(trace, CLI.report);
    if (bad || e.kind !== 'measured') return bad ?? pass;
    const lines = cliSeen(trace).lines.filter(l => !l.startsWith('::error::'));
    const total = `Check time without runner queues: ${dur(e.criticalMs)} (budget ${dur(e.budgetMs)})`;
    const wall = e.wall === null ? [] : [`Wall-clock time so far, queues included: ${e.wall}`];
    const end = lines.indexOf(total);
    const steps = end < 0 ? [] : lines.slice(1, end);
    const stepFits = e.chains.some(chain => chain.length === steps.length && chain.every((slot, n) =>
      slot.some(o => new RegExp(`^\\s*${dur(o.ranMs)}\\s+queued\\s+${dur(o.queuedMs)}\\s+`).test(steps[n]) && steps[n].endsWith(`  ${o.job}`))));
    const shape = end > 0 && lines[0] === HEADER && stepFits && differs('run', CLI.report, lines.slice(end + 1), wall) === undefined;
    return shape ? pass : violation('run', 'the report is not the heading, the path steps, the critical line and the wall-clock line', CLI.report,
      { actual: lines, expected: { heading: HEADER, chains: e.chains, total, wall } });
  },
  calibrations: [
    { name: 'durations rounded up', law: CLI.report, history: { constructed: 'wall-clock line' },
      corrupt: trace => corrupt<CliSeen>(trace, v => ({ ...v, lines: v.lines.map(l => l.replace(/(\d+)m (\d\d)s/g, (_m, mm: string, ss: string) => `${mm}m ${String(Number(ss) + 1).padStart(2, '0')}s`)) })) },
    { name: 'steps dropped', law: CLI.report, history: { constructed: 'steps in the report' },
      corrupt: trace => corrupt<CliSeen>(trace, v => ({ ...v, lines: v.lines.filter(l => !/queued/.test(l)) })) },
  ],
});
