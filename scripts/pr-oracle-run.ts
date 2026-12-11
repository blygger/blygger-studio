/** Select a current PR for the optional mutation run after its Check succeeds. */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

type Run = { name: string; event: string; conclusion: string; head_sha: string; head_branch: string; head_repository: { full_name: string } };
type Pull = { number: number; state: string; merge_commit_sha: string | null; head: { sha: string; ref: string; repo: { full_name: string } | null }; base: { sha: string; ref: string; repo: { full_name: string } } };
const sha = (value: string) => /^[a-f0-9]{40}$/.test(value);

export function advisoryTarget(run: Run, repository: string, pulls: Pull[]) {
  if (run.name !== 'Check' || run.event !== 'pull_request' || run.conclusion !== 'success') return;
  if (!sha(run.head_sha)) throw new Error('Completed Check has no valid head commit');
  const current = pulls.filter(pull => pull.state === 'open' && pull.head.sha === run.head_sha &&
    pull.head.ref === run.head_branch && pull.head.repo?.full_name === run.head_repository.full_name &&
    pull.base.repo.full_name === repository && pull.base.ref === 'main');
  if (current.length > 1) throw new Error('Completed Check matches more than one open PR');
  if (!current.length) return;
  const pull = current[0]!;
  if (!Number.isSafeInteger(pull.number) || pull.number <= 0 || !sha(pull.base.sha)) throw new Error('PR has an invalid number or base commit');
  if (!pull.merge_commit_sha || !sha(pull.merge_commit_sha)) throw new Error('PR has no valid merge commit');
  return { head: run.head_sha, base: pull.base.sha, merge: pull.merge_commit_sha, pr: pull.number };
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? '')).href) {
  const repository = process.env.GITHUB_REPOSITORY;
  if (!repository || !/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('Missing repository for completed Check');
  const { workflow_run: run } = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as { workflow_run: Run };
  if (!sha(run.head_sha)) throw new Error('Completed Check has no valid head commit');
  // Fork workflow_run payloads can have an empty pull_requests array. Resolve
  // the fork/branch through GitHub, then reject closed or superseded heads.
  const owner = run.head_repository.full_name.split('/')[0]!;
  const pages = JSON.parse(execFileSync('gh', ['api', '--method', 'GET', '--paginate', '--slurp', `repos/${repository}/pulls`,
    '-f', `head=${owner}:${run.head_branch}`, '-f', 'base=main', '-f', 'state=open', '-f', 'per_page=100'], { encoding: 'utf8' })) as Pull[][];
  const target = advisoryTarget(run, repository, pages.flat());
  if (target) appendFileSync(process.env.GITHUB_OUTPUT!, Object.entries(target).map(([key, value]) => `${key}=${value}\n`).join(''));
  else appendFileSync(process.env.GITHUB_STEP_SUMMARY!, 'No current open PR matches this completed Check; no mutation campaign was run.\n');
}
