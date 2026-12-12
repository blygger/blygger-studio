// Stale Refs (ROADMAP row 184): Refresh All and a row's refresh are the
// daemon's own run (src/quote-refresh.ts), given every thread with no per-run
// limit, or one thread. The run's laws are the refresh-run oracle's; this file
// checks the route's options reach it.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { apiJson, login } from "./helpers.ts";

async function publish(cookie: string, contentMd: string, kind?: "thread") {
  const created = await apiJson(cookie, "POST", "/blyg/api/items", { contentMd, ...(kind ? { kind } : {}) });
  expect(created.status).toBe(201);
  const id = created.json.id as string;
  expect((await apiJson(cookie, "POST", `/blyg/api/items/${id}/publish`, {})).status).toBe(200);
  return id;
}
/** A source fragment and `n` threads quoting it, then a new version of the source: every thread is stale. */
async function staleThreads(cookie: string, n: number) {
  const source = await publish(cookie, `Source words ${crypto.randomUUID()}`);
  const threads: string[] = [];
  for (let i = 0; i < n; i++) threads.push(await publish(cookie, `![[${source}]]\n\nCommentary ${i}.`, "thread"));
  expect((await apiJson(cookie, "PATCH", `/blyg/api/items/${source}`, { contentMd: `Source words, revised ${crypto.randomUUID()}` })).status).toBe(200);
  expect((await apiJson(cookie, "POST", `/blyg/api/items/${source}/publish`, {})).status).toBe(200);
  return threads;
}
const version = async (cookie: string, id: string) => (await apiJson(cookie, "GET", `/blyg/api/items/${id}`)).json.version as number;
const run = async (cookie: string, body?: unknown) => {
  const res = await apiJson(cookie, "POST", "/blyg/api/quote-refresh/run", body);
  expect(res.status).toBe(200);
  return res.json as { id: string; threads: number; quotes: number; skipped: { thread: string; reason: string }[]; deferred: string[]; largestGapMs: number | null };
};

describe("Stale Refs: the run's options", () => {
  it("a row's refresh republishes that thread alone, whatever the per-run limit", async () => {
    const cookie = await login();
    expect((await apiJson(cookie, "PATCH", "/blyg/api/settings", { quoteRefreshLimit: 10 })).status).toBe(200);
    const [a, b] = await staleThreads(cookie, 2);
    const r = await run(cookie, { threads: [b] });
    expect(r).toMatchObject({ threads: 1, quotes: 1 });
    expect(await version(cookie, b)).toBe(2);
    expect(await version(cookie, a)).toBe(1);
  });

  it("a row's refresh of a thread with unpublished edits republishes nothing and says why", async () => {
    const cookie = await login();
    const [a] = await staleThreads(cookie, 1);
    expect((await apiJson(cookie, "PATCH", `/blyg/api/items/${a}`, { contentMd: "Half-written." })).status).toBe(200);
    const r = await run(cookie, { threads: [a] });
    expect(r.threads).toBe(0);
    expect(r.skipped).toEqual([{ thread: a, reason: "unpublished edits" }]);
    expect(await version(cookie, a)).toBe(1);
  });

  it("Refresh All takes every eligible thread past the per-run limit; Run now keeps the limit", async () => {
    const cookie = await login();
    expect((await apiJson(cookie, "PATCH", "/blyg/api/settings", { quoteRefreshLimit: 10 })).status).toBe(200);
    // Clear whatever earlier tests left stale, so the counts below are this test's own.
    await run(cookie, { all: true });
    const threads = await staleThreads(cookie, 12);
    const limited = await run(cookie);
    expect(limited.threads).toBe(10);
    const rest = await run(cookie, { all: true });
    expect(rest.threads).toBe(2);
    for (const id of threads) expect(await version(cookie, id)).toBe(2);
  });

  it("records the run's largest gap between publishes, from the versions' own times, and none for a single publish", async () => {
    // A guided target, not a law (RFC-9 tier 2): the run records it and nothing asserts a bound.
    const cookie = await login();
    await run(cookie, { all: true });
    const [a, b, c] = await staleThreads(cookie, 3);
    expect((await run(cookie, { threads: [a] })).largestGapMs).toBeNull();
    const r = await run(cookie, { threads: [b, c] });
    expect(r.threads).toBe(2);
    const at = async (id: string) => Date.parse((await env.DB.prepare("SELECT published_at FROM versions WHERE item_id = ? AND version = 2").bind(id).first<{ published_at: string }>())!.published_at);
    expect(r.largestGapMs).toBe(Math.abs((await at(c)) - (await at(b))));
    const listed = (await apiJson(cookie, "GET", "/blyg/api/quote-refresh/runs")).json.runs as { id: string; largestGapMs: number | null }[];
    expect(listed.find((x) => x.id === r.id)?.largestGapMs).toBe(r.largestGapMs);
  });

  it("refuses more than 50 threads in one request", async () => {
    const cookie = await login();
    const res = await apiJson(cookie, "POST", "/blyg/api/quote-refresh/run", { threads: Array.from({ length: 51 }, (_, i) => `t${i}`) });
    expect(res.status).toBe(400);
  });
});
