// Which of Check's slow jobs a change needs (ROADMAP row 55, session 45).
//
// The mutation suites take most of a Check run (auth-security alone ~13 min),
// and their failures in CI have all been PRs moving the exact code a mutant
// targets. So each suite runs when a PR touches a file it mutates, a test it
// runs, or the suite's own script. The targets are read from the suites' own
// `file:` and `test:` fields, never listed here, so a new mutant widens the
// trigger by itself. e2e runs for any change outside the docs.
//
// The backstop for indirect breakage (a shared helper no suite names): pushes
// to main and manual runs get every job, and Release requires that green run.
//
// Usage: node scripts/ci-scope.ts <event> [base-ref]
// Writes e2e, Worker auth and the other mutation suites to $GITHUB_OUTPUT (or stdout).
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Each Worker auth-security matrix job runs two disjoint control shards.
const suites = {
  oracle: "scripts/verify-oracle-mutations.ts",
  "polling-cache": "scripts/verify-polling-cache-mutations.ts",
  "auth-security-worker": "scripts/verify-auth-security-mutations.ts",
  "auth-security-browser": "scripts/verify-auth-security-mutations.ts",
} as const;
// Shared by every suite: a change here can break any of them.
const everything = [
  /^test\/(?:oracle-storage|oracle-property-registry|configure-oracles|oracle-cleanup)\.ts$/,
  /^scripts\/(?:oracles-cloudflare|oracle-mutation-control|oracle-replay-receipt|run-oracle-gaps)\.ts$/, /^test-browser\//,
  /^package(-lock)?\.json$/, /^\.github\/(?:workflows|actions)\//, /^scripts\/(?:ci-scope\.ts|check-linux-shards\.py)$/,
  /^vitest(?:\.[\w-]+)?\.config\.ts$/, /^tsconfig.*\.json$/, /^wrangler\.jsonc$/, /^migrations\//,
];
const docsOnly = [/\.md$/, /^docs\//, /^LICENSE$/, /^\.github\/ISSUE_TEMPLATE\//];

export function targets(script: string): Set<string> {
  // Auth-security also mutates through the auth-oracle script it imports.
  const sources = [script, ...(script.includes("auth-security") ? ["scripts/verify-auth-oracle-mutations.ts", "scripts/verify-auth-security-race.ts"] : [])];
  const found = new Set<string>(sources);
  for (const s of sources) {
    for (const m of readFileSync(s, "utf8").matchAll(/\b(?:file|test):\s*(['"])((?:src|test|test-ui|e2e)\/[^'"]+)\1/g)) found.add(m[2]);
  }
  return found;
}

export function scope(changed: string[] | "all") {
  const names = Object.keys(suites) as (keyof typeof suites)[];
  if (changed === "all") return { e2e: true, mutations: names };
  const shared = changed.some((f) => everything.some((r) => r.test(f)));
  return {
    e2e: changed.some((f) => !docsOnly.some((r) => r.test(f))),
    mutations: names.filter((n) => shared || changed.some((f) => targets(suites[n]).has(f))),
  };
}

// pathToFileURL encodes the path as import.meta.url does, so a checkout under a path with a space still runs.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [event, base] = process.argv.slice(2);
  const changed = event === "pull_request" && base
    ? execFileSync("git", ["diff", "--name-only", `origin/${base}...HEAD`], { encoding: "utf8" }).split("\n").filter(Boolean)
    : "all";
  const result = scope(changed);
  const workerAuth = result.mutations.includes("auth-security-worker");
  const mutations = result.mutations.filter(suite => suite !== "auth-security-worker");
  const otherMutations = mutations.filter(suite => suite !== "oracle");
  const out = `e2e=${result.e2e}\nworker-auth=${workerAuth}\nmutations=${JSON.stringify(mutations)}\nother-mutations=${JSON.stringify(otherMutations)}\n`;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, out);
  process.stdout.write((changed === "all" ? "all jobs (not a pull request)\n" : `${changed.length} changed file(s)\n`) + out);
}
