// How long Check takes when every job gets a runner at once (issue #229).
//
// The run's wall-clock time also counts the time jobs wait for a runner, so
// Checks that start together all fail the budget with every test green. This
// measures the longest chain of job run times through the workflow's `needs`
// graph instead: each job starts as soon as its needs finish and runs for as
// long as it did. Runner queues drop out; a slow job still counts in full.
//
// The graph is read from the workflow files, reusable workflows included, so
// a new job or a new `needs` edge changes the measure by itself. Run jobs are
// matched to workflow jobs by the names GitHub gives them. What it measures,
// and what it refuses rather than guess, are the laws of
// test-oracles/ci-time-budget.oracle.test.ts.
//
// Limit: a step that polls another job's status (the formatting workflow's
// waits for its planner) is part of its job's run time, including any time
// the polled job spent queued.
//
// Usage: see USAGE. jobs.json is the `jobs` array of the run attempt's jobs API.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export interface RunJob {
  name: string;
  status: string;
  conclusion: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
}

export interface WorkflowFile { jobs?: Record<string, WorkflowJobSpec> }
interface WorkflowJobSpec {
  name?: string;
  needs?: string | string[];
  uses?: string;
  strategy?: { matrix?: unknown };
}

interface JobNode {
  key: string;
  needs: string[];
  /** Matches the names of this job's run jobs; absent for a reusable-workflow call, which runs nothing itself. */
  pattern?: RegExp;
  /** For a reusable-workflow call: matches its own name, which GitHub lists once, skipped, when the call is skipped. */
  call?: RegExp;
}

export type LoadWorkflow = (path: string) => WorkflowFile;

const list = (needs: string | string[] | undefined) => (needs === undefined ? [] : typeof needs === "string" ? [needs] : needs);
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function namePattern(display: string, matrix: boolean): string {
  // An expression can evaluate to empty text, so it matches any text, none included.
  const body = display.split(/\$\{\{.*?\}\}/s).map(escape).join(".*");
  return matrix && !display.includes("${{") ? `${body}(?: \\(.+\\))?` : body;
}

/** Every job of a workflow, with each reusable-workflow call expanded into its jobs. */
export function workflowGraph(path: string, load: LoadWorkflow): Map<string, JobNode> {
  const nodes = new Map<string, JobNode>();
  // `prefix.pattern` matches the names of the calls above, so an expression in a call's name matches any text too.
  // Returns the keys it added, so a call can wait for every job inside it.
  const add = (file: string, prefix: { key: string; pattern: string; needs: string[] } | null): string[] => {
    const added: string[] = [];
    for (const [id, spec] of Object.entries(load(file).jobs ?? {})) {
      const key = prefix ? `${prefix.key}/${id}` : id;
      const ownNeeds = list(spec.needs).map(n => (prefix ? `${prefix.key}/${n}` : n));
      const needs = prefix && ownNeeds.length === 0 ? prefix.needs : ownNeeds;
      const pattern = `${prefix ? prefix.pattern + " / " : ""}${namePattern(spec.name ?? id, spec.strategy?.matrix !== undefined)}`;
      if (spec.uses !== undefined) {
        if (!spec.uses.startsWith("./")) throw new Error(`${key}: only local reusable workflows can be measured (${spec.uses})`);
        const inner = add(spec.uses.slice(2), { key, pattern, needs });
        nodes.set(key, { key, needs: inner, call: new RegExp(`^${pattern}$`, "s") });
        added.push(...inner, key);
        continue;
      }
      nodes.set(key, { key, needs, pattern: new RegExp(`^${pattern}$`, "s") });
      added.push(key);
    }
    return added;
  };
  add(path, null);
  for (const node of nodes.values()) {
    for (const need of node.needs) if (!nodes.has(need)) throw new Error(`${node.key} needs ${need}, which the workflow does not define`);
  }
  // GitHub refuses a cyclic workflow before it runs; a local run gets the cycle named.
  const settled = new Set<string>();
  const settle = (key: string, stack: string[]) => {
    if (settled.has(key)) return;
    const at = stack.indexOf(key);
    if (at >= 0) throw new Error(`needs cycle: ${[...stack.slice(at), key].join(" → ")}`);
    for (const need of nodes.get(key)!.needs) settle(need, [...stack, key]);
    settled.add(key);
  };
  for (const key of nodes.keys()) settle(key, []);
  return nodes;
}

interface Step { job: string; ranMs: number; queuedMs: number }
interface Measure { criticalMs: number; path: Step[] }

const time = (iso: string | null, what: string) => {
  const ms = Date.parse(iso ?? "");
  if (!Number.isFinite(ms)) throw new Error(`${what}: no valid timestamp`);
  return ms;
};

/** The longest chain of job run times that ends at the target job's needs. */
export function measure(nodes: Map<string, JobNode>, target: string, jobs: RunJob[]): Measure {
  const root = nodes.get(target);
  if (!root) throw new Error(`the workflow has no job ${target}`);
  const measured = new Set<string>();
  const visit = (key: string) => {
    if (measured.has(key)) return;
    measured.add(key);
    for (const need of nodes.get(key)!.needs) visit(need);
  };
  for (const need of root.needs) visit(need);

  const runs = new Map<string, RunJob[]>([...measured].map(k => [k, []]));
  for (const job of jobs) {
    // A name another job could also own is a CI setup mistake, unless no measured job claims it.
    const claims = [...nodes.values()].filter(node => node.pattern?.test(job.name)).map(node => node.key);
    const owner = claims.find(key => measured.has(key));
    if (owner === undefined) continue;
    if (claims.length > 1) throw new Error(`run job "${job.name}" matches ${claims.join(" and ")}; give one of them a distinct name`);
    runs.get(owner)!.push(job);
  }
  // A lane with no run job would weigh nothing, and the budget could never fail for it.
  // A skipped call lists none of the jobs inside it; they weigh nothing, as skipped jobs do.
  const skipped = [...measured].filter(key => jobs.some(job => job.conclusion === "skipped" && nodes.get(key)!.call?.test(job.name)));
  for (const [key, owned] of runs) {
    if (!nodes.get(key)!.pattern || owned.length > 0 || skipped.some(call => key.startsWith(`${call}/`))) continue;
    throw new Error(`no run job matches ${key}; compare its name with the jobs API`);
  }

  type Chain = { ms: number; path: Step[] };
  const finish = new Map<string, Chain>();
  // The chain that finishes last; the first one wins a tie, so a zero-second chain still has its steps.
  const longest = (keys: string[]): Chain => {
    const chains = keys.map(done);
    return chains.reduce((best, chain) => (chain.ms > best.ms ? chain : best), chains[0] ?? { ms: 0, path: [] });
  };
  function done(key: string): Chain {
    const known = finish.get(key);
    if (known) return known;
    const ready = longest(nodes.get(key)!.needs);
    let slowest: Step | null = null;
    for (const job of runs.get(key)!) {
      if (job.status !== "completed") throw new Error(`run job "${job.name}" has not completed`);
      if (job.conclusion === "skipped") continue;
      const started = time(job.started_at, job.name);
      // A run or queue time below zero (GitHub's times can run backwards) counts as zero.
      const step: Step = {
        job: job.name,
        ranMs: Math.max(0, time(job.completed_at, job.name) - started),
        queuedMs: Math.max(0, started - time(job.created_at, job.name)),
      };
      if (!slowest || step.ranMs > slowest.ranMs) slowest = step;
    }
    const result = slowest ? { ms: ready.ms + slowest.ranMs, path: [...ready.path, slowest] } : ready;
    finish.set(key, result);
    return result;
  }
  const { ms, path } = longest(root.needs);
  return { criticalMs: ms, path };
}

const clock = (ms: number) => `${Math.floor(ms / 60000)}m ${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}s`;

function loadYaml(path: string): WorkflowFile {
  return JSON.parse(execFileSync("yq", ["-o=json", ".", path], { encoding: "utf8" })) as WorkflowFile;
}

export const USAGE = "usage: node scripts/ci-time-budget.ts <workflow.yml> <job> <minutes> <jobs.json> [<run-started-at>]";

/** What the CLI reads and writes, passed in so the verdict can be checked without files, yq or the clock. */
interface Cli {
  args: string[];
  load: LoadWorkflow;
  readJobs: (path: string) => RunJob[];
  now: number;
  print: (line: string) => void;
}

/** The budget step: prints the report and returns the exit code (0 within budget, 1 over it or refused, 2 usage). */
export function run({ args, load, readJobs, now, print }: Cli): number {
  const [workflow, target, minutes, jobsFile, runStarted] = args;
  const budget = Number(minutes);
  if (!workflow || !target || !jobsFile || !(Number.isFinite(budget) && budget > 0)) {
    print(USAGE);
    return 2;
  }
  const budgetMs = budget * 60_000;
  try {
    const { criticalMs, path } = measure(workflowGraph(workflow, load), target, readJobs(jobsFile));
    print("Critical path (run time, then the runner queue it leaves out):");
    for (const step of path) print(`  ${clock(step.ranMs).padStart(8)}  queued ${clock(step.queuedMs).padStart(8)}  ${step.job}`);
    print(`Check time without runner queues: ${clock(criticalMs)} (budget ${clock(budgetMs)})`);
    // A start later than the runner's clock shows as zero, not as a negative time.
    if (runStarted) print(`Wall-clock time so far, queues included: ${clock(Math.max(0, now - time(runStarted, "run start")))}`);
    if (criticalMs <= budgetMs) return 0;
    print(`::error::Check's critical path took ${clock(criticalMs)} of run time, over the ${clock(budgetMs)} budget`);
  } catch (error) {
    // The Checks page shows an annotation's text, so a refusal says why instead of failing bare.
    print(`::error::${error instanceof Error ? error.message : String(error)}`);
  }
  return 1;
}

// pathToFileURL encodes the path as import.meta.url does, so a checkout under a path with a space still runs.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Reusable workflows are named from the repository root, so run this from there.
  process.exitCode = run({
    args: process.argv.slice(2), load: loadYaml, readJobs: path => JSON.parse(readFileSync(path, "utf8")) as RunJob[],
    now: Date.now(), print: line => console.log(line),
  });
}
