/** PR mutation planning and receipts. --diff-base in the pinned runner only
 * annotates results; this planner sends explicit --only IDs to execution. */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { baselineSources as formattingSources } from './formatting-baseline-plan.ts';

type Runtime = 'worker' | 'studio' | 'formatting';
type Site = { id: string; source: string; line: number; function: string; owners: string[] };
export type Shard = { id: string; runtime: Runtime; sources: string[]; files: string[]; mutants: Site[] };
export type Plan = { schema: 1; head: string; base: string; run: { id: string; attempt: string }; selection: 'line' | 'function'; shards: Shard[]; warnings: string[]; unexecuted: Site[] };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const load = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const save = (file: string, value: unknown) => { mkdirSync(resolve(file, '..'), { recursive: true }); writeFileSync(file, JSON.stringify(value, null, 2) + '\n'); };
const runIdentity = () => ({ id: process.env.GITHUB_RUN_ID ?? 'local', attempt: process.env.GITHUB_RUN_ATTEMPT ?? '1' });
function requireCurrentPlan(planned: Plan) {
  if (planned.schema !== 1 || planned.head !== git('rev-parse', 'HEAD') || JSON.stringify(planned.run) !== JSON.stringify(runIdentity())) throw new Error('PR plan does not match this checkout/run attempt');
}

export function changedLines(diff: string): Map<string, { lines: Set<number>; deletionOnly: boolean }> {
  const changed = new Map<string, { lines: Set<number>; deletionOnly: boolean }>();
  let file: string | undefined;
  let previous: string | undefined;
  for (const line of diff.split('\n')) {
    if (line.startsWith('--- ')) previous = line.startsWith('--- a/') ? line.slice(6) : undefined;
    if (line.startsWith('+++ ')) {
      file = line.startsWith('+++ b/') ? line.slice(6) : line === '+++ /dev/null' ? previous : undefined;
      if (file) changed.set(file, changed.get(file) ?? { lines: new Set(), deletionOnly: false });
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk && file) {
      const change = changed.get(file)!;
      if (Number(hunk[2] ?? 1) === 0) change.deletionOnly = true;
      for (let i = 0; i < Number(hunk[2] ?? 1); i++) change.lines.add(Number(hunk[1]) + i);
    }
  }
  return changed;
}

export function shardSites(sites: Site[], runtime: Runtime, files: string[], size = 25): Shard[] {
  const count = Math.ceil(sites.length / size);
  return Array.from({ length: count }, (_, index) => {
    const mutants = sites.filter((_site, at) => at % count === index);
    return { id: `${runtime}-${index + 1}`, runtime, sources: [...new Set(mutants.map(site => site.source))].sort(),
      files: files.filter(file => mutants.some(site => site.owners.includes(file))), mutants };
  });
}

export function supportsSource(runtime: Runtime, source: string) {
  // A call-tree owner is not evidence that its browser bundle receives a
  // Node operator switch. Only the formatting bridge's supplied sources do.
  return runtime !== 'formatting' || formattingSources.includes(source);
}

export async function plan(baseRef: string, selection: 'line' | 'function' = 'line'): Promise<Plan> {
  const root = process.cwd(), base = git('merge-base', baseRef, 'HEAD');
  const changes = changedLines(git('-c', 'core.quotePath=false', 'diff', '--no-ext-diff', '--unified=0', '--no-renames', base, 'HEAD', '--', 'src/'));
  const sources = [...changes.keys()].filter(file => /\.[cm]?tsx?$/.test(file) && existsSync(file)).sort();
  const warnings: string[] = [];
  const result: Plan = { schema: 1, head: git('rev-parse', 'HEAD'), base, run: runIdentity(), selection, shards: [], warnings, unexecuted: [] };
  for (const source of changes.keys()) if (/\.[cm]?tsx?$/.test(source) && !existsSync(source)) warnings.push(`${source}: deleted source has no current operator sites; removed behavior needs review`);
  if (!sources.length) return result;
  const { analyze } = await import(pathToFileURL(resolve('node_modules/@tanstack/oracles/oracle-gaps/analysis.mjs')).href);
  const files = git('ls-files', 'test', 'test-ui', 'test-browser', 'test-oracles').split('\n').filter(file => file.endsWith('.oracle.test.ts'));
  let analysis;
  try { analysis = analyze(ts, root, sources, files.map(file => resolve(file))); }
  catch (error) {
    // An entirely unowned change is a visible ownership warning. Every other
    // refusal (including invalid declarations) must fail planning.
    if (!(error instanceof Error) || !error.message.startsWith('no file owns any selected source:')) throw error;
    warnings.push(...sources.map(source => `${source}: no oracle owns changed production code`));
    return result;
  }
  const selectedSources = sources.filter(source => {
    if (analysis.owned.ownsAny(source)) return true;
    warnings.push(`${source}: no oracle owns changed production code`); return false;
  });
  const sites: Site[] = [];
  for (const source of selectedSources) {
    const syntax = ts.createSourceFile(source, readFileSync(source, 'utf8'), ts.ScriptTarget.Latest, true);
    const { lines, deletionOnly } = changes.get(source)!;
    if (deletionOnly) warnings.push(`${source}: deletion-only hunk has no added-line sites; changed-function review remains necessary`);
    const functions = new Set<string>();
    if (selection === 'function') for (const line of lines) {
      const start = syntax.getPositionOfLineAndCharacter(line - 1, 0), end = syntax.text.indexOf('\n', start);
      // Column zero may precede an arrow initializer or a nested function.
      // Include every unit intersecting the changed line, not just its prefix.
      for (let at = start; at < (end < 0 ? syntax.text.length : end); at++) {
        if (!/\s/.test(syntax.text[at]!)) functions.add(analysis.owned.at(source, at).name);
      }
    }
    let missing = 0;
    for (const line of lines) {
      const start = syntax.getPositionOfLineAndCharacter(line - 1, 0);
      const text = syntax.text.slice(start, syntax.text.indexOf('\n', start) < 0 ? undefined : syntax.text.indexOf('\n', start));
      if (text.trim() && !analysis.owned.at(source, start + text.search(/\S/)).owners.size) missing++;
    }
    if (missing) warnings.push(`${source}: ${missing} changed nonblank line(s) have no declared owner (including module/import lines)`);
    const selected = analysis.mutants.filter((mutant: any) => mutant.source === source && !mutant.probeGuard && (selection === 'line' ? lines.has(mutant.line) : functions.has(mutant.function)));
    for (const mutant of selected) {
      const owners = [...analysis.owned.at(source, mutant.position).owners] as string[];
      if (!owners.length) { warnings.push(`${mutant.id} (${source}:${mutant.line}): mutant has no owner`); continue; }
      sites.push({ id: mutant.id, source, line: mutant.line, function: mutant.function, owners: owners.map(file => relative(root, file)).sort() });
    }
    if (!selected.length) warnings.push(`${source}: no operator mutant sites selected on ${selection === 'line' ? 'changed lines' : 'changed functions'}`);
  }
  const runtimeFiles = (runtime: Runtime) => files.filter(file => runtime === 'worker' ? file.startsWith('test/')
    : runtime === 'formatting' ? /^test-ui\/editor-/.test(file) : file.startsWith('test-oracles/') || file.startsWith('test-ui/') && !/^test-ui\/editor-/.test(file));
  for (const runtime of ['worker', 'studio', 'formatting'] as const) {
    const owners = runtimeFiles(runtime);
    result.shards.push(...shardSites(sites.filter(site => supportsSource(runtime, site.source) && site.owners.some(file => owners.includes(file))), runtime, owners));
  }
  result.unexecuted = sites.filter(site => !result.shards.some(shard => shard.mutants.some(mutant => mutant.id === site.id)));
  return result;
}

type Report = { provisional: boolean; baseline: { file: string; ordinary: boolean; passed: number; failed: number; skipped: number }[]; nondeterministic: string[]; results: { id: string; outcome: string; class?: string }[] };
export function verifyReport(shard: Shard, report: Report) {
  if (!report || report.provisional !== false || !Array.isArray(report.baseline) || !Array.isArray(report.nondeterministic) || report.nondeterministic.length || !Array.isArray(report.results)) throw new Error('Missing, provisional or unstable PR mutation report');
  const baselines = report.baseline.filter(row => !row.ordinary);
  if (!baselines.length || baselines.some(row => row.ordinary !== false || !Number.isSafeInteger(row.passed) || row.passed <= 0 || row.failed !== 0 || row.skipped !== 0)) throw new Error('PR mutation baseline did not complete');
  if (JSON.stringify(baselines.map(row => row.file).sort()) !== JSON.stringify([...shard.files].sort())) throw new Error('PR mutation baseline owners differ from the plan');
  for (const file of shard.files) if (!baselines.some(row => row.file === file)) throw new Error('Missing owner baseline: ' + file);
  const expected = shard.mutants.map(mutant => mutant.id).sort(), actual = report.results.map(mutant => mutant.id).sort();
  if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error('PR mutation results differ from the complete planned mutant IDs');
  const incomplete = report.results.filter(row => !['killed', 'survived', 'not-observed', 'unreached', 'extra-work', 'branch-never-taken', 'not-infected', 'not-distinguished', 'not-judged', 'dead-code', 'outside-annotation', 'random-only-kill', 'agreement-only-kill', 'unregistered-kill', 'crashed'].includes(row.outcome));
  if (incomplete.length) throw new Error('PR mutation execution incomplete: ' + incomplete.map(row => `${row.id}: ${row.outcome}`).join(', '));
  return report.results.filter(row => row.outcome !== 'killed');
}

async function run(planPath: string, shardId: string, destination: string) {
  const planned: Plan = load(planPath), shard = planned.shards.find(shard => shard.id === shardId);
  requireCurrentPlan(planned);
  if (!shard) throw new Error('PR shard does not exist in the plan');
  // The capture bridge accepts output only below the OS temporary directory.
  const out = mkdtempSync(join(tmpdir(), 'blygger-pr-gaps-'));
  mkdirSync(destination, { recursive: true });
  save(join(destination, 'execution.json'), { plan: digest(planned), shard: shard.id, status: 'started' });
  const args = shard.runtime === 'formatting' ? ['scripts/formatting-oracles.ts'] : ['scripts/run-oracle-gaps.ts', '--runtime', shard.runtime, '--report-gaps', '--contexts', shard.runtime === 'studio' ? '4' : '2', '--files', shard.files.join(',')];
  args.push('--source', shard.sources.join(','), '--only', shard.mutants.map(mutant => mutant.id).join(','), '--out', out);
  const child = spawn(process.execPath, ['--import', 'tsx', ...args], { stdio: 'inherit' });
  const forward = () => child.kill('SIGTERM'); process.once('SIGTERM', forward); process.once('SIGINT', forward);
  const code = await new Promise<number>((done, reject) => { child.once('error', reject); child.once('exit', code => done(code ?? 1)); });
  process.off('SIGTERM', forward); process.off('SIGINT', forward);
  save(join(destination, 'execution.json'), { plan: digest(planned), shard: shard.id, status: 'exited', code });
  for (const name of ['results.json', 'summary.md', 'test-output.log', 'stream.log']) if (existsSync(join(out, name))) copyFileSync(join(out, name), join(destination, name));
  const report = load(join(out, 'results.json')) as Report;
  const gaps = verifyReport(shard, report);
  // Only an explicit report-gaps mode may downgrade survivor enforcement.
  // A nonzero runner exit (including cleanup failures) always fails integrity.
  if (code !== 0) throw new Error('PR oracle runner exited nonzero: ' + code);
  save(join(destination, 'receipt.json'), { plan: digest(planned), shard: shard.id, gaps, report });
}

export function aggregate(planned: Plan, receipts: Array<{ plan: string; shard: string; gaps: unknown[]; report: Report }>) {
  if (planned.unexecuted.length) throw new Error('Owned PR mutations have no supported execution transport: ' + planned.unexecuted.map(site => `${site.id} (${site.source}:${site.line})`).join(', '));
  if (receipts.some(receipt => receipt.plan !== digest(planned)) || new Set(receipts.map(receipt => receipt.shard)).size !== receipts.length || JSON.stringify(receipts.map(receipt => receipt.shard).sort()) !== JSON.stringify(planned.shards.map(shard => shard.id).sort())) throw new Error('PR mutation aggregate has missing, duplicate, extra or stale shards');
  for (const receipt of receipts) verifyReport(planned.shards.find(shard => shard.id === receipt.shard)!, receipt.report);
  const killed = new Set(receipts.flatMap(receipt => receipt.report.results.filter(row => row.outcome === 'killed').map(row => row.id)));
  const gaps = receipts.flatMap(receipt => receipt.report.results.filter(row => row.outcome !== 'killed' && !killed.has(row.id)).map(row => `- ${receipt.shard}: ${row.id}: ${row.class ?? row.outcome}\n`));
  return `## PR oracle gaps\n\nSelection: ${planned.selection}; ${planned.shards.length} complete runtime shard(s); ${killed.size} distinct mutant(s) killed.\n\n` + planned.warnings.map(warning => `- Warning: ${warning}\n`).join('') + gaps.join('') + '\nSurvivors and missing ownership warn by the initial enforcement policy. Missing or incomplete planned execution fails, including owned browser-only sites without operator transport.\n';
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? '')).href) {
  const args = process.argv.slice(2), [command, first, second, third] = args;
  if (command === 'plan' && first && second && args.length <= 4 && (third === undefined || ['line', 'function'].includes(third))) {
    const planned = await plan(first, third === 'function' ? 'function' : 'line'); save(second, planned);
    const matrix = planned.shards.map(shard => ({ id: shard.id, runtime: shard.runtime }));
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `matrix=${JSON.stringify(matrix)}\n`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      `## PR mutation plan\n\n${planned.selection} selection; ${planned.shards.length} runtime shards.\n\n` +
      planned.warnings.map(warning => `- Warning: ${warning}\n`).join('') +
      planned.unexecuted.map(site => `- Incomplete execution (blocks): ${site.id}, ${site.source}:${site.line}; no supported operator transport.\n`).join(''));
    console.log(JSON.stringify(planned, null, 2));
  } else if (command === 'run' && first && second && third && args.length === 4) await run(first, second, third);
  else if (command === 'aggregate' && first && second && args.length === 3) {
    const planned: Plan = load(first); requireCurrentPlan(planned);
    const receipts = readdirSync(second, { recursive: true }).filter(file => String(file).endsWith('receipt.json')).map(file => load(join(second, String(file))));
    const summary = aggregate(planned, receipts); console.log(summary);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  } else throw new Error('Usage: pr-oracle-gaps.ts plan <base> <plan.json> [line|function] | run <plan.json> <shard> <out> | aggregate <plan.json> <receipts>');
}
