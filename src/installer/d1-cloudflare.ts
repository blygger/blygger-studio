// `D1Http` over Cloudflare's API: `POST /accounts/{account}/d1/database/{id}/query`.
//
// The endpoint answers a request it ran with `success` and one result per
// statement, and a request D1 rejected with `success: false` and the SQL error
// (code 7500 on 2026-12-13). Anything else (a network failure, a 5xx, an
// authentication error) means the engine cannot know what happened, so it
// throws: the caller must treat the request as possibly applied.

import type { D1Http, D1HttpAnswer } from "./d1-http.ts";

const API = "https://api.cloudflare.com/client/v4";

interface QueryResponse {
  success: boolean;
  errors?: { code: number; message: string }[];
  result?: { results?: Record<string, unknown>[] }[];
}

export function cloudflareD1(account: string, database: string, token: string, fetcher: typeof fetch = fetch): D1Http {
  const url = `${API}/accounts/${account}/d1/database/${database}/query`;
  return {
    async query(sql: string): Promise<D1HttpAnswer> {
      const response = await fetcher(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ sql }) });
      const body = (await response.json().catch(() => null)) as QueryResponse | null;
      if (body?.success) return { ok: true, results: (body.result ?? []).map((r) => r.results ?? []) };
      const sqlError = response.status === 400 && body?.errors?.find((e) => e.code === 7500);
      if (sqlError) return { ok: false, error: sqlError.message };
      throw new Error(`D1 query failed with HTTP ${response.status}: ${body?.errors?.map((e) => `${e.code} ${e.message}`).join("; ") ?? "no JSON body"}`);
    },
  };
}
