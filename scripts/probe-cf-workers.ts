// The live half of the update oracle: the real `updateWorker` through the real
// Versions API against a throwaway Worker, database and bucket, all deleted at
// the end. Run by hand before an engine release (blygger-spec
// `docs/web-install-update-plan.md` §7.3):
//
//   CF_PROBE_ACCOUNT=<account id> CF_PROBE_TOKEN=<token> node --import tsx scripts/probe-cf-workers.ts
//
// The token needs Workers Scripts, D1 and R2 write; `npx wrangler auth token`
// prints one after `wrangler login`.

import { updateWorker, type WorkerRelease } from "../src/installer/update-worker.ts";
import { cloudflareWorkers } from "../src/installer/workers-cloudflare.ts";

const account = process.env.CF_PROBE_ACCOUNT;
const token = process.env.CF_PROBE_TOKEN;
if (!account || !token) throw new Error("set CF_PROBE_ACCOUNT and CF_PROBE_TOKEN");
const api = `https://api.cloudflare.com/client/v4/accounts/${account}`;
const auth = { authorization: `Bearer ${token}` };
const json = { ...auth, "content-type": "application/json" };
const name = `blyg-update-probe-${Date.now().toString(36)}`;

let failures = 0;
const check = (label: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail === "" ? "" : `: ${JSON.stringify(detail)}`}`);
};
const cf = async <T>(path: string, init: RequestInit = {}) => {
  const body = (await (await fetch(`${api}${path}`, { ...init, headers: init.body instanceof FormData ? auth : json })).json()) as { success: boolean; result: T; errors: unknown };
  if (!body.success) throw new Error(`${path}: ${JSON.stringify(body.errors)}`);
  return body.result;
};

// The Worker reports its release and fingerprints of what env holds.
const code = (release: string, broken = false) => `export default { async fetch(req, env) {
  const h = async (s) => s === undefined ? null : [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].slice(0, 4).join(".");
  return Response.json({ release: ${JSON.stringify(release)}, mount: env.MOUNT ?? null, op: env.OP ?? null, added: env.NEW0 ?? null,
    pw: await h(env.OWNER_PASSWORD), ck: await h(env.COOKIE_SECRET), db: typeof env.DB?.prepare, media: typeof env.MEDIA?.put }, { status: ${broken ? 500 : 200} });
} };`;
const release = (version: string, broken = false): WorkerRelease => ({
  version, mainModule: "index.js", compatibilityDate: "2026-11-01", compatibilityFlags: ["nodejs_compat"],
  modules: [{ name: "index.js", content: code(version, broken), type: "application/javascript+module" }],
  vars: { MOUNT: "", NEW0: "new-0" },
  needs: [{ name: "DB", type: "d1" }, { name: "MEDIA", type: "r2_bucket" }, { name: "OWNER_PASSWORD", type: "secret_text" }, { name: "COOKIE_SECRET", type: "secret_text" }],
});

const db = await cf<{ uuid: string }>("/d1/database", { method: "POST", body: JSON.stringify({ name }) });
await cf("/r2/buckets", { method: "POST", body: JSON.stringify({ name }) });
try {
  // The installation as Wrangler deployed it: older runtime, operator variable, two secrets.
  const seed = new FormData();
  seed.set("metadata", new Blob([JSON.stringify({ main_module: "index.js", compatibility_date: "2026-07-01", bindings: [
    { type: "d1", name: "DB", id: db.uuid }, { type: "r2_bucket", name: "MEDIA", bucket_name: name },
    { type: "plain_text", name: "MOUNT", text: "/blyg" }, { type: "plain_text", name: "OP", text: "operator" },
    { type: "secret_text", name: "OWNER_PASSWORD", text: crypto.randomUUID() }, { type: "secret_text", name: "COOKIE_SECRET", text: crypto.randomUUID() },
  ] })], { type: "application/json" }));
  seed.set("index.js", new Blob([code("r0")], { type: "application/javascript+module" }), "index.js");
  await cf(`/workers/scripts/${name}`, { method: "PUT", body: seed });
  await cf(`/workers/scripts/${name}/subdomain`, { method: "POST", body: JSON.stringify({ enabled: true }) });
  const { subdomain } = await cf<{ subdomain: string }>("/workers/subdomain");
  const url = `https://${name}.${subdomain}.workers.dev/`;

  const read = async (): Promise<Record<string, unknown>> => {
    const response = await fetch(`${url}?${Math.random()}`);
    return { status: response.status, ...((await response.json().catch(() => ({}))) as Record<string, unknown>) };
  };
  // Health waits out propagation: up to 90 s for the answer to change from what served before.
  let serving = "r0";
  for (let i = 0; i < 30 && (await read()).release !== "r0"; i++) await new Promise((r) => setTimeout(r, 3000));
  const before = await read();
  const health = async () => {
    let seen = await read();
    for (let i = 0; i < 30 && seen.release === serving; i++) { await new Promise((r) => setTimeout(r, 3000)); seen = await read(); }
    return { ok: seen.status === 200, version: typeof seen.release === "string" ? seen.release : null };
  };
  const workers = cloudflareWorkers(account, name, token);
  const same = (a: Record<string, unknown>, b: Record<string, unknown>) => ["mount", "op", "pw", "ck", "db", "media"].every((k) => a[k] === b[k]);

  const first = await updateWorker(workers, release("r1"), { job: "probe-1", health });
  const after = await read();
  serving = "r1";
  check("an update keeps every setting and adds the release's new variable", first.status === "updated" && same(before, after) && after.added === "new-0", { first, before, after });
  const settings = await cf<{ compatibility_date: string; compatibility_flags: string[] }>(`/workers/scripts/${name}/settings`);
  check("and runs on the release's compatibility settings", settings.compatibility_date === "2026-11-01" && settings.compatibility_flags.includes("nodejs_compat"), settings);

  const staged = new FormData();
  staged.set("metadata", new Blob([JSON.stringify({ main_module: "index.js", compatibility_date: "2026-11-01", keep_bindings: ["secret_text", "plain_text", "d1", "r2_bucket"], bindings: [] })], { type: "application/json" }));
  staged.set("index.js", new Blob([code("staged")], { type: "application/javascript+module" }), "index.js");
  await cf(`/workers/scripts/${name}/versions`, { method: "POST", body: staged });
  const refused = await updateWorker(workers, release("r2"), { job: "probe-2", health });
  check("an undeployed newer version is refused and named", refused.status === "refused" && /version \S+ was uploaded/.test(refused.reason), refused);

  // The operator's remedy: deploy the newest version.
  const latest = await workers.latestVersionId();
  await workers.deploy(latest);
  serving = "staged";
  await health();
  const broken = await updateWorker(workers, release("r3", true), { job: "probe-3", health });
  // The rollback propagates like any deploy: wait for the broken release to stop answering.
  serving = "r3";
  await health();
  const afterBroken = await read();
  check("a release failing its health check is rolled back, settings intact", broken.status === "rolled-back" && broken.restored === latest && afterBroken.release === "staged" && same(before, afterBroken), { broken, afterBroken });

  serving = "staged";
  const recovered = await updateWorker(workers, release("r4"), { job: "probe-4", health });
  const afterRecovered = await read();
  check("the next update proceeds over the engine's own rolled-back version", recovered.status === "updated" && afterRecovered.release === "r4" && same(before, afterRecovered), { recovered, afterRecovered });
} finally {
  for (const [what, path] of [["worker", `/workers/scripts/${name}?force=true`], ["database", `/d1/database/${db.uuid}`], ["bucket", `/r2/buckets/${name}`]]) {
    const status = (await fetch(`${api}${path}`, { method: "DELETE", headers: auth })).status;
    console.log(`${status < 300 ? "deleted" : status === 404 ? "never created:" : "COULD NOT DELETE"} ${what} ${name}`);
  }
}
process.exitCode = failures ? 1 : 0;
