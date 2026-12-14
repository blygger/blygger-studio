// `WorkersApi` over Cloudflare's Versions and Deployments endpoints for one
// script. Any answer other than success throws: the engine stops, and the
// caller treats the step as possibly done.

import type { UploadMetadata, VersionInfo, WorkerBinding, WorkersApi } from "./workers-api.ts";

const API = "https://api.cloudflare.com/client/v4";

interface Envelope<T> {
  success: boolean;
  errors?: { code: number; message: string }[];
  result: T;
}

export function cloudflareWorkers(account: string, script: string, token: string, fetcher: typeof fetch = fetch): WorkersApi {
  const base = `${API}/accounts/${account}/workers/scripts/${encodeURIComponent(script)}`;
  const call = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const response = await fetcher(`${base}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
    const body = (await response.json().catch(() => null)) as Envelope<T> | null;
    if (!body?.success) throw new Error(`${init.method ?? "GET"} ${path} failed with HTTP ${response.status}: ${body?.errors?.map((e) => `${e.code} ${e.message}`).join("; ") ?? "no JSON body"}`);
    return body.result;
  };
  return {
    async activeDeployment() {
      const { deployments } = await call<{ deployments: { versions: { version_id: string; percentage: number }[] }[] }>("/deployments");
      return deployments[0]?.versions ?? [];
    },
    async latestVersionId() {
      const { items } = await call<{ items: { id: string }[] }>("/versions?per_page=1");
      if (!items[0]) throw new Error(`${script} has no versions`);
      return items[0].id;
    },
    async version(id): Promise<VersionInfo> {
      const v = await call<{ id: string; annotations?: Record<string, string>; resources?: { bindings?: WorkerBinding[] } }>(`/versions/${id}`);
      return { id: v.id, bindings: v.resources?.bindings ?? [], message: v.annotations?.["workers/message"] ?? null };
    },
    async uploadVersion(metadata: UploadMetadata, modules) {
      const form = new FormData();
      form.set("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
      for (const m of modules) form.set(m.name, new Blob([m.content], { type: m.type }), m.name);
      return (await call<{ id: string }>("/versions", { method: "POST", body: form })).id;
    },
    async deploy(id) {
      await call("/deployments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ strategy: "percentage", versions: [{ version_id: id, percentage: 100 }] }) });
    },
  };
}
