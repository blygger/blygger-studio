import { expect, test } from 'vitest';
import { groupBaselinePartitions, requireRawUnits } from '../scripts/formatting-baseline-plan.ts';

const file = 'test-ui/editor-mixed.oracle.test.ts';
const absolute = '/repo/' + file;
const selected = 'mixed > fixed seed 42: indent';
const other = 'mixed > fixed seed 42: outdent';
const key = (name: string) => absolute + ' > ' + name;
const roster = { [file]: [selected, other] };

function evidence() {
  const units = [1, 2].map(pass => ({
    file: absolute, pass,
    result: {
      tests: [
        { key: key(selected), state: 'passed', message: '' },
        { key: key(other), state: 'skipped', message: '' },
      ],
      rows: [[key(selected), { value: 'intact' }]],
    },
  }));
  const report = {
    oracleFiles: [file],
    baselinePasses: units.map(() => ({
      baseline: [{ file, passed: 1, skipped: 1 }],
      capture: [{ key: file + ' > ' + selected, value: 'intact' }],
    })),
  };
  return { units, report };
}

test('runner groups assign every partition once and queue the shortest partitions behind other work', () => {
  const ids = ['mixed', 'newline-history', 'receivers', 'session', 'draft', 'valid-input'];
  const groups = groupBaselinePartitions(ids.map(id => ({ id, files: [`test-ui/editor-${id}.oracle.test.ts`] })));
  expect(groups).toHaveLength(2);
  expect(groups.flatMap(group => Object.values(group).filter(Boolean)).sort()).toEqual([...ids].sort());
  expect(groups.flatMap(group => [group.followup, group.companionFollowup]).filter(Boolean).sort()).toEqual(['draft', 'valid-input']);
});

test('a shard retains the full roster and captures its assigned test in both passes', () => {
  const { report, units } = evidence();
  expect(() => requireRawUnits(report, units, units, [selected], roster)).not.toThrow();
});

test('a shard cannot omit unassigned tasks from the raw roster', () => {
  const { report, units } = evidence();
  units[1]!.result.tests.pop();
  expect(() => requireRawUnits(report, units, units, [selected], roster)).toThrow(/raw test roster differs/i);
});

test('a shard cannot substitute an unassigned test for an assigned test', () => {
  const { report, units } = evidence();
  units[1]!.result.tests.reverse();
  units[1]!.result.tests[0]!.state = 'passed';
  units[1]!.result.tests[1]!.state = 'skipped';
  expect(() => requireRawUnits(report, units, units, [selected], roster)).toThrow(/verdict differs from its shard assignment/i);
});

// These are runner integration fixtures, not additions to the product's laws.
// They exercise the pinned CLI itself with the same enumerated inputs before
// and after the scheduling patch, including state supplied by an omitted prefix.
test('derived mutation runner preserves cheap-prefix, useful-suffix and stateful-prefix verdicts', async () => {
  const { mkdtemp, mkdir, readFile, writeFile, cp, symlink, rm } = await import('node:fs/promises');
  const { resolve, join } = await import('node:path');
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { prepareFormattingBaselineRunner, prepareFormattingMutationRunner } = await import('../scripts/formatting-baseline-runner.ts');
  const run = promisify(execFile);
  const { tmpdir } = await import('node:os');
  const root = await mkdtemp(join(tmpdir(), 'formatting-runner-test-'));
  try {
    await mkdir(join(root, 'scripts'));
    await mkdir(join(root, 'src'));
    await symlink(resolve('node_modules'), join(root, 'node_modules'), 'dir');
    for (const file of ['package.json', 'package-lock.json',
      ...['baseline', 'mutation'].flatMap(mode => [`scripts/formatting-${mode}-runner.patch`, `scripts/formatting-${mode}-runner-manifest.json`]),
      'scripts/oracle-classifications.patch', 'scripts/worker-oracle-dispatch.patch', 'scripts/oracle-mutant-types.mjs',
      ...['mutant-type-worker', 'allowed-evidence', 'allowed-observations'].map(name => `scripts/oracle-gaps/${name}.mjs`),
    ]) {
      await mkdir(join(root, file, '..'), { recursive: true });
      await cp(resolve(file), join(root, file));
    }
    // Select exactly the sixteen fixture histories; framework reach logging
    // is unrelated to the scheduler branch under test. Product suites are unchanged.
    await writeFile(join(root, 'vitest.config.ts'), "import { defineConfig } from 'vitest/config'; export default defineConfig({ test: { include: ['*.oracle.test.ts'], testNamePattern: /^(cheap|late|stateful) [0-9]+$/, environment: 'node' } });\n");
    for (const name of ['cheap', 'late', 'stateful']) {
      const at = name === 'cheap' ? 1 : 14;
      await writeFile(join(root, `src/${name}.ts`), 'export function increment(value: number) { return value + 1; }\n');
      await writeFile(join(root, `${name}.oracle.test.ts`), `
import { oracleProperty, differs, pass } from '@tanstack/oracles';
import { increment } from './src/${name}.ts';
let prefixState = 0;
oracleProperty({
  id: '${name}', owns: ['src/${name}.ts#increment'],
  law: { statement: 'For every enumerated input, the fixture returns zero before the boundary and two afterward.', authority: 'Runner regression fixture for preservation of baseline and mutation verdicts.', limits: 'Sixteen enumerated inputs; only the stateful fixture needs its prefix.' },
  histories: { enumerated: Array.from({ length: 16 }, (_, i) => i), states: [] },
  resolve: h => h, model: h => h < ${at} ? 0 : 2,
  driver: (h, observe) => { if (h === 0) prefixState = 1; observe('result', h < ${at} ? 0 : increment(${name === 'stateful' ? 'prefixState' : '1'})); },
  check: (_h, trace, expected) => differs('result', 'fixture value', trace[0]?.value, expected) ?? pass,
  calibrations: [{ name: 'wrong result', law: 'fixture value', history: { enumerated: 15 }, corrupt: trace => trace.map(row => ({ ...row, value: 99 })) }],
});\n`);
    }
    const pristine = resolve('node_modules/@tanstack/oracles');
    const installedBefore = await readFile(join(pristine, 'oracle-gaps/check.mjs'), 'utf8');
    const baseline = await prepareFormattingBaselineRunner(root);
    expect(await prepareFormattingBaselineRunner(root)).toBe(baseline);
    const derived = await prepareFormattingMutationRunner(root);
    expect(await prepareFormattingMutationRunner(root)).toBe(derived);
    const reports = [];
    for (const [label, runner] of [['before', pristine], ['after', derived]]) {
      const out = join(root, label!);
      await run(process.execPath, [join(runner!, 'oracle-gaps/index.mjs'), '--package', root, '--source', 'src/cheap.ts,src/late.ts,src/stateful.ts', '--config', 'vitest.config.ts', '--only', 'cheap.ts:M1,late.ts:M1,stateful.ts:M1', '--contexts', '1', '--seed', '42', '--out', out], { cwd: root, timeout: 60000, maxBuffer: 1024 * 1024, env: { ...process.env, ORACLE_GAPS_PROFILE: '1' } });
      const report = JSON.parse(await readFile(join(out, 'results.json'), 'utf8'));
      expect(report.provisional).toBe(false);
      expect(report.nondeterministic).toEqual([]);
      expect(report.baseline.every((row: { failed: number }) => row.failed === 0)).toBe(true);
      expect(report.results).toHaveLength(3);
      expect(report.results.every((row: { outcome: string; laws: string[] }) => row.outcome === 'killed' && row.laws.includes('fixture value'))).toBe(true);
      const profile = (await readFile(join(out, 'profile.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
      reports.push({ state: JSON.parse(await readFile(join(out, 'state.json'), 'utf8')), verdicts: report.results.map((row: { id: string; outcome: string; by: string[]; laws: string[] }) => ({ id: row.id, outcome: row.outcome, by: row.by, laws: row.laws })).sort((a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)), profile });
    }
    expect(reports[1]!.verdicts).toEqual(reports[0]!.verdicts);
    const selections = (profile: Array<{ kind: string; name?: string; selections?: number }>) => profile.find(row => row.kind === 'phase' && row.name === 'unmutated pass 2')?.selections;
    expect(selections(reports[0]!.profile)).toBe(3);
    expect(selections(reports[1]!.profile)).toBe(2);
    const mutationRuns = Object.values(reports[1]!.state.units) as Array<{ file: string; mutant: number | null; select: string[] | null }>;
    expect(mutationRuns.find(row => row.file.endsWith('/cheap.oracle.test.ts'))?.select).toBeNull();
    expect(mutationRuns.find(row => row.file.endsWith('/late.oracle.test.ts'))?.select?.length).toBeGreaterThan(0);
    expect(mutationRuns.find(row => row.file.endsWith('/stateful.oracle.test.ts'))?.select).toBeNull();
    const derivedSource = await readFile(join(derived, 'oracle-gaps/check.mjs'), 'utf8');
    await writeFile(join(derived, 'oracle-gaps/check.mjs'), derivedSource + '\n// tampered\n');
    await expect(prepareFormattingMutationRunner(root)).rejects.toThrow(/differs from its exact content manifest/);
    expect(await readFile(join(pristine, 'oracle-gaps/check.mjs'), 'utf8')).toBe(installedBefore);
    await writeFile(join(root, 'scripts/formatting-mutation-runner.patch'), 'tampered');
    await expect(prepareFormattingMutationRunner(root)).rejects.toThrow(/fingerprint differs/);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 120000);
