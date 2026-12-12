/** These protocol checks run the installed CLI against an existing oracle.
 * Counts come from the runner's evidence, so a cached passing result is not
 * mistaken for a newly executed baseline. */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { prepareFormattingBaselineRunner } from '../scripts/formatting-baseline-runner.ts';
const exec = promisify(execFile);

it('executes both baseline passes on repeated identical invocations', async () => {
  const out = await mkdtemp(join(tmpdir(), 'oracle-freshness-'));
  try {
    const runner = await prepareFormattingBaselineRunner();
    for (let attempt = 0; attempt < 2; attempt++) {
      await exec(process.execPath, [join(runner, 'oracle-gaps/index.mjs'), '--package', resolve('.'), '--source', 'src/ui/discard-offer.ts', '--config', 'vitest.oracles.config.ts', '--env-prefix', 'STUDIO_ORACLE', '--seed', '121109', '--baseline-only', '--contexts', '1', '--out', out], {
        env: { ...process.env, BLYG_ORACLE_FILES: 'test-oracles/discard-offer.oracle.test.ts' }, timeout: 60000, maxBuffer: 1024 * 1024,
      });
      const report = JSON.parse(await readFile(join(out, 'results.json'), 'utf8'));
      const { requireFormattingCheckPurpose } = await import('../scripts/formatting-baseline-evidence.ts');
      expect(() => requireFormattingCheckPurpose(report, true, ['test-oracles/discard-offer.oracle.test.ts'])).not.toThrow();
      expect(() => requireFormattingCheckPurpose({ ...report, evidence: { ...report.evidence, reused: 1 } }, true, ['test-oracles/discard-offer.oracle.test.ts'])).toThrow('fresh');
      expect(() => requireFormattingCheckPurpose({ ...report, evidence: { ...report.evidence, computed: 0 } }, true, ['test-oracles/discard-offer.oracle.test.ts'])).toThrow('fresh');
      expect(report.evidence.reused).toBe(0);
      expect(report.evidence.computed).toBe(2);
      expect(report.baselinePasses.map((pass: { baseline: Array<{ passed: number }> }) => pass.baseline[0].passed)).toEqual([56, 56]);
    }
  } finally { await rm(out, { recursive: true, force: true }); }
}, 120000);

it.each([undefined, false, true])('requires explicit no-store for fresh browser hosts: %s', async noStore => {
  const { requireColdFormattingCheck } = await import('../scripts/formatting-oracle-topology.ts');
  const check = () => requireColdFormattingCheck({ out: '/tmp/formatting-fresh-check', noStore });
  if (noStore) expect(check).not.toThrow();
  else expect(check).toThrow('--no-store');
});

it.each([['--gaps-of', '/missing/prior/report'], ['--audit-reuse', '1'], ['--daemon']] as string[][])('refuses mutation or reusable controls in a baseline-only invocation: %s', async (...control) => {
  const { pathToFileURL } = await import('node:url');
  const runner = await prepareFormattingBaselineRunner();
  const { parseArgs } = await import(pathToFileURL(join(runner, 'oracle-gaps/args.mjs')).href);
  expect(() => parseArgs(['--package', resolve('.'), '--source', 'src/ui/discard-offer.ts', '--baseline-only', ...control])).toThrow(/baseline-only/);
});

it('cleans the derived build session after a supervised child closes', async () => {
  const ts = await import('typescript');
  const runner = await prepareFormattingBaselineRunner();
  const text = await readFile(join(runner, 'oracle-gaps/index.mjs'), 'utf8');
  const module = ts.createSourceFile('index.mjs', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  let finish: import('typescript').Expression | undefined;
  const visit = (node: import('typescript').Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(module) === 'finish') finish = node.initializer;
    ts.forEachChild(node, visit);
  };
  visit(module);
  expect(finish).toBeDefined();
  const closed: Array<() => void> = [], timers: Array<() => void> = [], cleaned: unknown[][] = [], exits: number[] = [];
  const child = { pid: 1234, once: (_event: string, callback: () => void) => closed.push(callback) };
  const stream = { write: (_text: string, callback: () => void) => callback() };
  const start = new Function('child', 'join', 'removeSession', 'setTimeout', 'process', `
    let finishing = false;
    const pkg = '/fixture', closed = false, stopped = 'SIGTERM', written = false, ended = undefined, outOfMemory = false, streamLog = '';
    const signalTree = () => {}, appendLog = () => {}, constants = { signals: { SIGTERM: 15 } };
    return (${finish!.getText(module)});
  `)(child, join, (...args: unknown[]) => cleaned.push(args), (callback: () => void) => { timers.push(callback); return { unref() {} }; }, { stdout: stream, stderr: stream, exit: (code: number) => exits.push(code) });
  start();
  expect(cleaned).toEqual([]);
  expect(closed).toHaveLength(1);
  closed[0]();
  timers[0]();
  expect(cleaned).toEqual([['/fixture/build', 1234]]);
  expect(exits).toEqual([143]);
});
