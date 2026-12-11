import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import yaml from 'js-yaml';
import { expect, test } from 'vitest';
import { measure, workflowGraph, type LoadWorkflow, type RunJob, type WorkflowFile } from '../scripts/ci-time-budget.ts';

// The real check.yml against two real runs. The measure's laws are owned by
// test-oracles/ci-time-budget.oracle.test.ts; this file checks that they fit
// the workflow and the jobs API as they are.

// PR 227's Check (run 48225025021): attempt 1 overlapped `main` and four
// Renovate PRs and took 27m 56s of wall-clock time; attempt 2 ran alone in 15m 10s.
// These recorded runs predate the publish lane. Model it as explicitly
// skipped for historical comparisons, and test its measured cost below.
const withPublish = (jobs: RunJob[]): RunJob[] => [...jobs, { name: 'publish-oracles', status: 'completed', conclusion: 'skipped', created_at: '2026-12-09T00:00:00Z', started_at: null, completed_at: null }];
const contended = withPublish(JSON.parse(readFileSync('test-ui/fixtures/ci-time-budget/pr-227-contended.json', 'utf8')) as RunJob[]);
const rerun = withPublish(JSON.parse(readFileSync('test-ui/fixtures/ci-time-budget/pr-227-rerun.json', 'utf8')) as RunJob[]);
const fromDisk: LoadWorkflow = path => yaml.load(readFileSync(path, 'utf8')) as WorkflowFile;
const check = workflowGraph('.github/workflows/check.yml', fromDisk);
const minutes = (ms: number) => ms / 60_000;
const require = createRequire(import.meta.url);

const at = (s: number) => new Date(Date.UTC(2026, 11, 9) + s * 1000).toISOString();
/** A completed job that ran `ran` seconds without waiting. */
const job = (name: string, ran: number): RunJob => ({ name, status: 'completed', conclusion: 'success', created_at: at(0), started_at: at(0), completed_at: at(ran) });

test('a contended Check measures what the same Check measures alone', () => {
  const busy = measure(check, 'ci-time-budget', contended);
  const alone = measure(check, 'ci-time-budget', rerun);
  expect(minutes(busy.criticalMs)).toBeLessThan(22);
  expect(Math.abs(busy.criticalMs - alone.criticalMs)).toBeLessThan(2 * 60_000);
  // The measure is the run time along the path; the queues it leaves out were long.
  expect(busy.criticalMs).toBe(busy.path.reduce((sum, step) => sum + step.ranMs, 0));
  expect(minutes(busy.path.reduce((sum, step) => sum + step.queuedMs, 0))).toBeGreaterThan(10);
});

test('the real Check\'s critical path runs through the formatting baseline', () => {
  expect(measure(check, 'ci-time-budget', rerun).path.map(step => step.job)).toEqual([
    'formatting-baseline / schedule',
    'formatting-baseline / partitions (mixed-1, escape-layers, session-2, receivers-2)',
    'formatting-baseline / aggregate',
    'formatting-oracles',
  ]);
});

const slowed = (name: string) => rerun.map(j => (j.name === name ? job(name, 3600) : j));

// Calibration on the real workflow: slow any measured lane down and it becomes the critical path.
test.each(['source-check', 'release-package', 'check', 'e2e (3)', 'e2e-webkit', 'worker-tests', 'oauth-interop',
  'worker-oracle-baseline (2)', 'browser-oracles', 'publish-oracles', 'studio-oracles', 'scope', 'formatting-baseline / plan'])('slowing %s makes it the critical path', name => {
  const result = measure(check, 'ci-time-budget', slowed(name));
  expect(result.path.map(step => step.job)).toContain(name);
  expect(minutes(result.criticalMs)).toBeGreaterThanOrEqual(60);
});

test('the budget refuses missing publish evidence', () => {
  expect(() => measure(check, 'ci-time-budget', rerun.filter(j => j.name !== 'publish-oracles'))).toThrow('no run job matches publish-oracles');
});

// Jobs that only manual runs start, and the budget job itself, are not measured.
test.each(['mutations (oracle)', 'worker-oracles', 'studio-oracle-shards (1)', 'ci-time-budget'])('%s is not measured', name => {
  expect(measure(check, 'ci-time-budget', slowed(name)).criticalMs).toBe(measure(check, 'ci-time-budget', rerun).criticalMs);
});

test('the CLI exits 1 with an annotation over budget and 0 within it, run as CI runs it', () => {
  // The oracle owns run(); this checks the process wiring around it. Like the budget job's sparse
  // checkout, the directory holds only the script and the workflows (no package.json), and its
  // path has a space in it. CI runners have yq; elsewhere a stand-in reads YAML through js-yaml.
  const root = mkdtempSync(join(tmpdir(), 'ci time budget '));
  mkdirSync(join(root, 'scripts'));
  cpSync('scripts/ci-time-budget.ts', join(root, 'scripts/ci-time-budget.ts'));
  cpSync('.github/workflows', join(root, '.github/workflows'), { recursive: true });
  const bin = join(root, 'bin');
  mkdirSync(bin);
  if (spawnSync('yq', ['--version']).status !== 0) {
    writeFileSync(join(bin, 'yq'), `#!${process.execPath}\nconst yaml = require(${JSON.stringify(require.resolve('js-yaml'))});\nprocess.stdout.write(JSON.stringify(yaml.load(require('fs').readFileSync(process.argv[4], 'utf8'))));\n`);
    chmodSync(join(bin, 'yq'), 0o755);
  }
  writeFileSync(join(root, 'jobs.json'), JSON.stringify(rerun));
  const cli = (...args: string[]) => spawnSync(process.execPath, ['scripts/ci-time-budget.ts', ...args],
    { cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` } });
  const budget = (minutes: string) => cli('.github/workflows/check.yml', 'ci-time-budget', minutes, 'jobs.json');
  try {
    const over = budget('14'), within = budget('22'), usage = cli();
    expect(over.status, over.stderr).toBe(1);
    expect(over.stdout).toMatch(/^::error::Check's critical path took 15m 00s of run time, over the 14m 00s budget$/m);
    expect(within.status, within.stderr).toBe(0);
    expect(within.stdout).toContain('Check time without runner queues: 15m 00s (budget 22m 00s)');
    expect(within.stdout).not.toContain('::error::');
    expect(usage.status, usage.stderr).toBe(2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
