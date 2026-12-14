// Putting a release's code in front of an installation's existing settings
// (blygger-spec `docs/web-install-update-plan.md` §5.2 and §5.5). Owned by
// `test-oracles/installer-update-worker.oracle.test.ts`.
//
// The serving version is the source of truth. Its readable bindings (variables,
// MOUNT, the database, the bucket) are sent back explicitly, so a release's
// defaults never replace a value the installation has. Secrets cannot be read,
// so they are kept; Cloudflare keeps them from the newest *uploaded* version,
// which is only safe when that version carries the serving version's secrets:
// it is the serving version, or this engine's own upload from a job based on
// it (a failed update it rolled back). Anything else is refused before a write.

import type { WorkerModule, WorkersApi } from "./workers-api.ts";

/** What a release brings to an update: its code, runtime settings and the bindings its code needs. */
export interface WorkerRelease {
  version: string;
  mainModule: string;
  compatibilityDate: string;
  compatibilityFlags: string[];
  modules: WorkerModule[];
  /** Plain variables the code reads, with the value a new installation gets. */
  vars: Record<string, string>;
  /** Other bindings the code needs, by name and type (`d1`, `r2_bucket`, `secret_text`). */
  needs: { name: string; type: string }[];
}

export type UpdateWorkerOutcome =
  | { status: "updated"; version: string }
  | { status: "rolled-back"; failed: string; restored: string }
  | { status: "refused"; reason: string };

export interface UpdateWorkerOptions {
  job: string;
  /** Asks the installation which release it is serving. Resolves `ok: false` when it cannot answer; never rejects. */
  health: () => Promise<{ ok: boolean; version: string | null }>;
}

const SECRET_TYPES = ["secret_text", "secret_key"];
const MARK = "blygger-installer";

/** The base version recorded in a version this engine uploaded, or null for any other version. */
function engineBase(message: string | null) {
  return message?.startsWith(`${MARK} `) ? (/ base=(\S+)/.exec(message)?.[1] ?? null) : null;
}

const refused = (reason: string): UpdateWorkerOutcome => ({ status: "refused", reason });

export async function updateWorker(api: WorkersApi, release: WorkerRelease, { job, health }: UpdateWorkerOptions): Promise<UpdateWorkerOutcome> {
  const serving = await api.activeDeployment();
  if (serving.length !== 1) return refused("traffic is split between versions: finish or undo the gradual deployment, then update");
  const base = serving[0].version_id;
  const latest = await api.latestVersionId();
  if (latest !== base && engineBase((await api.version(latest)).message) !== base) {
    return refused(`version ${latest} was uploaded after the serving version ${base} and never deployed: deploy it or roll it back with Wrangler, then update`);
  }
  const current = await api.version(base);
  const have = new Set(current.bindings.map((b) => b.name));
  const missing = release.needs.filter((need) => !have.has(need.name));
  if (missing.length) return refused(`this release needs ${missing.map((m) => `${m.type} ${m.name}`).join(", ")}, which the installation does not have`);
  const id = await api.uploadVersion({
    main_module: release.mainModule,
    compatibility_date: release.compatibilityDate,
    compatibility_flags: release.compatibilityFlags,
    bindings: [
      ...current.bindings.filter((b) => !SECRET_TYPES.includes(b.type)),
      ...Object.entries(release.vars).filter(([name]) => !have.has(name)).map(([name, text]) => ({ type: "plain_text", name, text })),
    ],
    keep_bindings: SECRET_TYPES,
    annotations: { "workers/message": `${MARK} job=${job} base=${base} release=${release.version}` },
  }, release.modules);
  await api.deploy(id);
  const report = await health();
  if (report.ok && report.version === release.version) return { status: "updated", version: id };
  await api.deploy(base);
  return { status: "rolled-back", failed: id, restored: base };
}
