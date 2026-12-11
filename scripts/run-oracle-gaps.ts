/** Run real oracle baselines and mutations, and make open gaps fail CI. */
import { applyOracleClassifications } from './apply-oracle-classifications.ts';
import { requireFormattingCheckPurpose } from './formatting-baseline-evidence.ts';
import { prepareFormattingBaselineRunner } from './formatting-baseline-runner.ts';
import { resolvedMutation } from './oracle-gaps/resolved-outcomes.ts';
import { spawn } from 'node:child_process';
import { globSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
// The PR lane reports gaps while enforcement is settled; ordinary invocations
// retain their blocking gate. Baseline/integrity failures always fail.
const reportGaps = args.includes('--report-gaps');
if (reportGaps) args.splice(args.indexOf('--report-gaps'), 1);
const baselineOnly = args.includes('--baseline-only');
if (!baselineOnly) applyOracleClassifications();
function take(name: string) {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`);
  args.splice(index, 2); return value;
}
const runtime = take('--runtime') ?? 'worker';
const runtimes = {
  worker: { config: 'vitest.worker-oracles.config.ts', prefix: 'WORKER_ORACLE', source: 'src/oauth-storage.ts,src/mention-groups.ts' },
  studio: { config: 'vitest.oracles.config.ts', prefix: 'STUDIO_ORACLE', source: 'sdk/conditional-reads.ts,src/ui/cursor-query.ts,src/ui/read-batch.ts,src/conditional-operation.ts,sdk/index.ts,src/ui/data.ts,src/ui/read-recovery.ts,src/cursor-page.ts,scripts/oracle-gaps/allowed-observations.mjs,scripts/oracle-gaps/allowed-evidence.mjs,scripts/ci-time-budget.ts' },
  browser: { config: 'vitest.browser-oracles.config.ts', prefix: 'BROWSER_ORACLE', source: 'src/ui/authoring.tsx,src/ui/draft.ts,src/ui/paced-write.ts,src/ui/search.tsx' },
};
if (!(runtime in runtimes)) throw new Error(`Unknown oracle runtime: ${runtime}`);
const selected = runtimes[runtime as keyof typeof runtimes];
if (runtime === 'browser' && !baselineOnly) throw new Error('Use the dedicated browser commands for rebuilt authored controls');
const requestedSource = take('--source');
const studioShard = take('--studio-shard');
let source = requestedSource ?? selected.source;
let studioMutants = 'test-oracles/mutants';
const config = take('--config') ?? selected.config;
const files = take('--files');
const baselineShard = take('--baseline-shard');
const contexts = take('--contexts') ?? '2';
const seed = take('--seed') ?? process.env[`${selected.prefix}_SEED`] ?? '20261001';
const requestedOutput = take('--out');
if (requestedOutput) mkdirSync(requestedOutput, { recursive: true });
const output = realpathSync(requestedOutput ?? mkdtempSync(join(tmpdir(), `blygger-${runtime}-gaps-`)));
if (baselineOnly && (studioShard !== undefined || requestedSource !== undefined ||
    files !== undefined || config !== selected.config || process.env.BLYG_ORACLE_FILES !== undefined)) {
  throw new Error('The baseline runs the complete runtime roster or a declared Worker shard');
}
let baselineFiles: string[] | undefined;
if (baselineOnly) {
  switch (runtime) {
    case 'studio':
      baselineFiles = ['test-ui/polling-cache.oracle.test.ts', 'test-ui/cancellation-work.oracle.test.ts', ...globSync('test-oracles/**/*.test.ts')];
      break;
    case 'worker':
      baselineFiles = globSync('test/*.oracle.test.ts');
      break;
    case 'browser':
      baselineFiles = globSync('test-browser/*.oracle.test.ts').filter(file => file !== 'test-browser/publish.oracle.test.ts');
      break;
  }
}
if (baselineShard !== undefined) {
  if (!baselineFiles || runtime !== 'worker' || !/^[123]$/.test(baselineShard))
    throw new Error('--baseline-shard requires a Worker baseline and a shard of 1, 2, or 3');
  // Distribute the larger files first. Each partition receives whole files
  // so its two runs preserve the same in-file order and fixture boundaries.
  const ranked = baselineFiles.map(file => ({ file, bytes: statSync(file).size }))
    .sort((left, right) => right.bytes - left.bytes || left.file.localeCompare(right.file));
  baselineFiles = ranked.filter((_, index) => index % 3 === Number(baselineShard) - 1).map(entry => entry.file);
}
if (studioShard !== undefined) {
  if (runtime !== 'studio' || requestedSource !== undefined || args.includes('--mutants') || !['1', '2'].includes(studioShard)) {
    throw new Error('--studio-shard requires the complete Studio source roster and a shard of 1 or 2');
  }
  const allSources = selected.source.split(',');
  // The pagination sources and their controls ran on a separate CPU allocation
  // in the matched Studio run. The second shard takes the rest of the roster.
  const pagination = new Set(['sdk/index.ts', 'src/ui/cursor-query.ts', 'src/ui/read-recovery.ts', 'src/cursor-page.ts']);
  if ([...pagination].some(file => !allSources.includes(file))) throw new Error('Studio pagination source roster changed');
  const assigned = new Set(allSources.filter(file => pagination.has(file) === (studioShard === '1')));
  source = [...assigned].join(',');
  const loader = pathToFileURL(resolve('node_modules/@tanstack/oracles/oracle-gaps/authored.mjs'));
  const { loadAuthored } = await import(loader.href) as { loadAuthored(directory: string): Array<{ id: string; source: string }> };
  const controls = loadAuthored(resolve(studioMutants));
  // Studio can judge authored controls whose sources have no operator campaign.
  const selectedControls = controls.filter(control => pagination.has(control.source) === (studioShard === '1'));
  studioMutants = join(output, 'authored-controls');
  mkdirSync(studioMutants);
  writeFileSync(join(studioMutants, 'shard.json'), JSON.stringify(selectedControls));
}
const runner = baselineOnly ? await prepareFormattingBaselineRunner() : resolve('node_modules/@tanstack/oracles');
const child = spawn(process.execPath, [join(runner, 'oracle-gaps/index.mjs'),
  '--package', '.', '--source', source, '--config', config,
  '--env-prefix', selected.prefix, '--seed', seed, '--contexts', contexts, '--out', output,
  ...(runtime !== 'studio' ? [] : baselineOnly ? ['--pool', 'forks'] : ['--pool', 'forks', '--mutants', studioMutants]), ...args], {
  stdio: 'inherit', env: { ...process.env, ...(baselineFiles ? { BLYG_ORACLE_FILES: baselineFiles.join(',') } : files ? { BLYG_ORACLE_FILES: files } : {}),
    WRANGLER_LOG_PATH: join(output, 'wrangler.log') },
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => child.kill(signal));
child.on('error', error => { console.error(error); process.exitCode = 1; });
child.on('exit', (code, signal) => {
  if (code !== 0 || signal) { process.exitCode = code || 1; return; }
  try {
    const result = JSON.parse(readFileSync(join(output, 'results.json'), 'utf8'));
    if (baselineFiles) {
      requireFormattingCheckPurpose(result, true, baselineFiles);
      if (result.provisional || result.nondeterministic.length) throw new Error('The oracle baseline failed or changed between passes');
      return;
    }
    const report = result as {
      provisional: boolean; baseline: { file: string; ordinary: boolean; failed: number }[]; nondeterministic: string[];
      results: Record<string,unknown>[];
    };
    const gaps = report.results.filter(result => !resolvedMutation(result));
    const oracleFiles = report.baseline.filter(file => !file.ordinary).map(file => resolve(file.file));
    const unstable = report.nondeterministic.filter(test => oracleFiles.some(file => test.startsWith(file + ' > ')));
    const failed = report.baseline.filter(file => file.failed).length;
    if (report.provisional || failed || unstable.length || (!reportGaps && gaps.length)) {
      console.error(`Oracle gate failed: ${failed} failing baseline files, ${unstable.length} unstable oracle tests, ${gaps.length} open gaps; report ${join(output, 'summary.md')}`);
      for (const test of unstable) console.error('Unstable oracle test: ' + test);
      process.exitCode = 1;
    }
  } catch (error) { console.error('Oracle run produced no usable report', error); process.exitCode = 1; }
});
