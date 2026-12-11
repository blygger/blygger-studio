import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { aggregate, changedLines, shardSites, supportsSource, verifyReport, type Plan } from '../scripts/pr-oracle-gaps.ts';
import { advisoryTarget } from '../scripts/pr-oracle-run.ts';

it('keeps only new-side changed lines, including deletion-only hunks and new files', () => {
  const diff = '+++ b/src/a.ts\n@@ -3,4 +3,2 @@\n+x\n+y\n@@ -10 +8,0 @@\n+++ b/src/new.ts\n@@ -0,0 +1 @@\n+x\n--- a/src/deleted.ts\n+++ /dev/null\n@@ -1 +0,0 @@';
  expect([...changedLines(diff)].map(([file, change]) => [file, [...change.lines], change.deletionOnly])).toEqual([['src/a.ts', [3, 4], true], ['src/new.ts', [1], false], ['src/deleted.ts', [], true]]);
});
for (const [before, after] of [['-3,2 +2,0', '-8 +6'], ['-1,2 +0,0', '-8 +6']]) it('retains deletion-only hunks beside additions: ' + before, () => {
  const change = changedLines(`+++ b/src/a.ts\n@@ ${before} @@\n@@ ${after} @@`).get('src/a.ts');
  expect(change).toEqual({ lines: new Set([6]), deletionOnly: true });
});
const sites = Array.from({ length: 51 }, (_, index) => ({ id: `a.ts:M${index + 1}`, source: 'src/a.ts', line: index + 1, function: 'run', owners: ['test/a.oracle.test.ts'] }));
const shards = shardSites(sites, 'worker', ['test/a.oracle.test.ts']);
it('assigns every selected mutant once without dropping an oversized tail', () => {
  expect(shards.map(shard => shard.mutants.length)).toEqual([17, 17, 17]);
  expect(shards.flatMap(shard => shard.mutants).sort((a, b) => a.line - b.line)).toEqual(sites);
});
it('requires a browser source bridge as well as static ownership', () => {
  expect(supportsSource('formatting', 'src/ui/authoring.tsx')).toBe(true);
  expect(supportsSource('formatting', 'src/ui/sheets.tsx')).toBe(true);
  expect(supportsSource('formatting', 'src/ui/search.tsx')).toBe(false);
  expect(supportsSource('formatting', 'src/comments.ts')).toBe(false);
  expect(supportsSource('studio', 'src/comments.ts')).toBe(true);
});
const shard = shardSites(sites.slice(0, 1), 'worker', ['test/a.oracle.test.ts'])[0]!;
const report = () => ({ provisional: false, baseline: [{ file: 'test/a.oracle.test.ts', ordinary: false, passed: 5, failed: 0, skipped: 0 }], nondeterministic: [] as string[], results: [{ id: 'a.ts:M1', outcome: 'killed' }] });
it('separates completed gaps from failed execution', () => {
  const result = report(); result.results[0]!.outcome = 'not-observed';
  expect(verifyReport(shard, result)).toEqual(result.results);
  result.results[0]!.outcome = 'timeout';
  expect(() => verifyReport(shard, result)).toThrow('incomplete');
});
for (const flaw of ['missing', 'extra', 'duplicate', 'blocked', 'empty baseline', 'missing owner', 'skipped', 'unstable', 'provisional'] as const) it('rejects ' + flaw + ' execution evidence', () => {
  const result = report();
  if (flaw === 'missing') result.results = [];
  if (flaw === 'extra') result.results.push({ id: 'a.ts:M2', outcome: 'killed' });
  if (flaw === 'duplicate') result.results.push(result.results[0]!);
  if (flaw === 'blocked') result.results[0]!.outcome = 'blocked';
  if (flaw === 'empty baseline') result.baseline = [];
  if (flaw === 'missing owner') result.baseline[0]!.file = 'test/other.oracle.test.ts';
  if (flaw === 'skipped') result.baseline[0]!.skipped = 1;
  if (flaw === 'unstable') result.nondeterministic = ['a'];
  if (flaw === 'provisional') result.provisional = true;
  expect(() => verifyReport(shard, result)).toThrow();
});
const planned: Plan = { schema: 1, head: 'head', base: 'base', run: { id: 'local', attempt: '1' }, selection: 'line', shards: [shard], warnings: ['src/b.ts: no oracle owns changed code'], unexecuted: [] };
const receipt = () => ({ plan: createHash('sha256').update(JSON.stringify(planned)).digest('hex'), shard: shard.id, gaps: [], report: report() });
it('reports missing ownership alongside complete shard results', () => {
  expect(aggregate(planned, [receipt()])).toContain('no oracle owns');
});
it('allows an explicitly empty plan, without claiming mutations ran', () => {
  expect(aggregate({ ...planned, shards: [] }, [])).toContain('0 complete');
});
it('blocks owned sites without execution transport instead of claiming an empty campaign passed', () => {
  expect(() => aggregate({ ...planned, shards: [], unexecuted: [sites[0]!] }, [])).toThrow('no supported execution transport');
});
for (const flaw of ['missing', 'duplicate', 'extra', 'stale', 'incomplete report']) it('rejects ' + flaw + ' aggregate evidence', () => {
  const receipts = [receipt()];
  if (flaw === 'missing') receipts.pop();
  if (flaw === 'duplicate') receipts.push(receipt());
  if (flaw === 'extra') receipts.push({ ...receipt(), shard: 'extra' });
  if (flaw === 'stale') receipts[0]!.plan = 'old';
  if (flaw === 'incomplete report') receipts[0]!.report.results = [];
  expect(() => aggregate(planned, receipts)).toThrow();
});

const checkRun = () => ({ name: 'Check', event: 'pull_request', conclusion: 'success', head_sha: 'a'.repeat(40), head_branch: 'repair', head_repository: { full_name: 'contributor/studio' } });
const openPull = () => ({ number: 216, state: 'open', merge_commit_sha: 'c'.repeat(40), head: { sha: 'a'.repeat(40), ref: 'repair', repo: { full_name: 'contributor/studio' } }, base: { sha: 'b'.repeat(40), ref: 'main', repo: { full_name: 'blygger/blygger-studio' } } });
it('resolves a fork PR with an exact checked head when the run payload names no PRs', () => {
  const run = { ...checkRun(), pull_requests: [] };
  expect(advisoryTarget(run, 'blygger/blygger-studio', [openPull()])).toEqual({ head: 'a'.repeat(40), base: 'b'.repeat(40), merge: 'c'.repeat(40), pr: 216 });
});
for (const reason of ['failed Check', 'cancelled Check', 'other workflow', 'main push', 'closed PR', 'superseded head', 'other branch', 'other fork', 'other base', 'other repository'] as const) it('does not start an optional campaign for ' + reason, () => {
  const run = checkRun(), pull = openPull();
  if (reason === 'failed Check') run.conclusion = 'failure';
  if (reason === 'cancelled Check') run.conclusion = 'cancelled';
  if (reason === 'other workflow') run.name = 'Release';
  if (reason === 'main push') run.event = 'push';
  if (reason === 'closed PR') pull.state = 'closed';
  if (reason === 'superseded head') pull.head.sha = 'c'.repeat(40);
  if (reason === 'other branch') pull.head.ref = 'other';
  if (reason === 'other fork') pull.head.repo.full_name = 'other/studio';
  if (reason === 'other base') pull.base.ref = 'release';
  if (reason === 'other repository') pull.base.repo.full_name = 'other/studio';
  expect(advisoryTarget(run, 'blygger/blygger-studio', [pull])).toBeUndefined();
});
it('refuses an ambiguous completed run rather than selecting an unrelated PR', () => {
  expect(() => advisoryTarget(checkRun(), 'blygger/blygger-studio', [openPull(), { ...openPull(), number: 217 }])).toThrow('more than one');
});
for (const field of ['head', 'base', 'number', 'merge'] as const) it('rejects invalid advisory ' + field + ' metadata', () => {
  const run = checkRun(), pull = openPull();
  if (field === 'head') run.head_sha = 'not-a-commit';
  if (field === 'base') pull.base.sha = 'not-a-commit';
  if (field === 'number') pull.number = 0;
  if (field === 'merge') pull.merge_commit_sha = '';
  expect(() => advisoryTarget(run, 'blygger/blygger-studio', [pull])).toThrow('valid');
});
it('refuses an unavailable merge rather than silently testing the raw head', () => {
  expect(() => advisoryTarget(checkRun(), 'blygger/blygger-studio', [{ ...openPull(), merge_commit_sha: null }])).toThrow('merge commit');
});
