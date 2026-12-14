// Finding which Worker and database in a Cloudflare account are the
// installation being updated (blygger-spec `docs/web-install-update-plan.md`
// §5.2 step 3, law U6). Owned by `test-oracles/installer-target.oracle.test.ts`.
//
// Nothing inside a Worker knows its own script name or database id, and a
// browser's word for them is not evidence. So the Studio, asked by its signed-in
// owner, writes a one-time token into its own database (`installer_proof`), and
// the engine looks for it: the target is the one Worker whose serving version
// binds a database that holds the token. Only reads; nothing is written here.

import type { D1Http } from "./d1-http.ts";
import type { WorkersApi } from "./workers-api.ts";

export interface AccountApi {
  scriptNames(): Promise<string[]>;
  workers(script: string): WorkersApi;
  d1(databaseId: string): D1Http;
}

export type TargetResult =
  | { ok: true; script: string; databaseId: string }
  | { ok: false; reason: string };

/** A proof arrives from a browser: only this form is ever put into SQL. */
const TOKEN = /^[A-Za-z0-9_-]{16,128}$/;

/** The databases a Worker's serving versions bind, a canary half included. */
async function servedDatabases(workers: WorkersApi) {
  const ids = new Set<string>();
  for (const { version_id } of await workers.activeDeployment()) {
    for (const b of (await workers.version(version_id)).bindings) if (b.type === "d1") ids.add(String(b.id));
  }
  return ids;
}

export async function findTarget(account: AccountApi, proof: string): Promise<TargetResult> {
  if (!TOKEN.test(proof)) return { ok: false, reason: "the proof is not a token this engine accepts" };
  const holders: { script: string; databaseId: string }[] = [];
  for (const script of await account.scriptNames()) {
    for (const databaseId of await servedDatabases(account.workers(script))) {
      const answer = await account.d1(databaseId).query(`SELECT 1 AS held FROM installer_proof WHERE token = '${proof}'`);
      if (answer.ok && answer.results[0].length) holders.push({ script, databaseId });
    }
  }
  if (holders.length === 1) return { ok: true, ...holders[0] };
  return {
    ok: false,
    reason: holders.length ? `more than one Worker uses a database holding the proof: ${holders.map((h) => h.script).join(", ")}` : "no Worker in this account serves a database holding the proof",
  };
}
