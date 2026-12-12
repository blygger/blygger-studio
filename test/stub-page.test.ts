// "In response to" links a page, not an item document (0.80.0; src/stub-page.ts).
// A stub published for a target this node does not import froze its citation
// link as the target's item document, so public pages linked readers to JSON
// (seen on blyg.jdbb.net and caseyjr.org/blyg, 2026-12-12).
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { FetchLike } from "../src/importer/http.ts";
import { learnRemotePage } from "../src/stub-page.ts";
import { apiJson, getPublic, login } from "./helpers.ts";

const THEIRS = "https://friend.example/blyg/";

function net(map: Record<string, string>): FetchLike {
  return async (url) => {
    const body = map[url];
    const status = body === undefined ? 404 : 200;
    return { ok: status === 200, status, url, headers: new Headers(), text: async () => body ?? "" };
  };
}
const doc = (id: string, over: Record<string, unknown> = {}) => JSON.stringify({ blyg: "0.4", id, kind: "thread", version: 1, origin: THEIRS, page: `t/${id}/`, ...over });
const learned = async (id: string) =>
  (await env.DB.prepare("SELECT page FROM remote_pages WHERE origin = ? AND id = ?").bind(THEIRS, id).first<{ page: string }>())?.page ?? null;

describe("learning a remote item's page", () => {
  it("keeps the page its own item document names, made absolute", async () => {
    await learnRemotePage(env.DB, net({ [`${THEIRS}items/aaaa.json`]: doc("aaaa") }), THEIRS, "aaaa");
    expect(await learned("aaaa")).toBe(`${THEIRS}t/aaaa/`);
  });

  it.each([
    ["a document for another id", doc("other")],
    ["a document claiming another origin", doc("bbbb", { origin: "https://impostor.example/" })],
    ["a script page", doc("bbbb", { page: "javascript:alert(1)" })],
    ["no page", doc("bbbb", { page: undefined })],
    ["not JSON", "<html>"],
  ])("keeps nothing from %s", async (_, body) => {
    await learnRemotePage(env.DB, net({ [`${THEIRS}items/bbbb.json`]: body }), THEIRS, "bbbb");
    expect(await learned("bbbb")).toBeNull();
  });

  it("keeps nothing when the origin does not answer", async () => {
    await learnRemotePage(env.DB, net({}), THEIRS, "cccc");
    expect(await learned("cccc")).toBeNull();
  });
});

async function publishStubOf(cookie: string, id: string) {
  const created = await apiJson(cookie, "POST", "/blyg/api/items", { kind: "thread", contentMd: "My reply.", stubOf: { origin: THEIRS, id, version: 1 } });
  expect(created.status).toBe(201);
  const thread = created.json.id as string;
  expect((await apiJson(cookie, "POST", `/blyg/api/items/${thread}/publish`, {})).status).toBe(200);
  return thread;
}
const remember = (id: string, page: string) =>
  env.DB.prepare("INSERT OR REPLACE INTO remote_pages (origin, id, page, fetched_at) VALUES (?, ?, ?, '2026-12-12T00:00:00Z')").bind(THEIRS, id, page).run();

describe("the citation a stub publishes", () => {
  it("freezes the learned page when the node does not import the target", async () => {
    const cookie = await login();
    await remember("dddd", "https://friend.example/posts/dddd/");
    const thread = await publishStubOf(cookie, "dddd");
    const item = await (await getPublic(`/blyg/items/${thread}.json`)).json<any>();
    expect(item.stub_of.cited.url).toBe("https://friend.example/posts/dddd/");
    const page = await (await getPublic(`/blyg/t/${thread}/`)).text();
    expect(page).toContain('href="https://friend.example/posts/dddd/"');
    expect(page).not.toContain("items/dddd.json");
  });

  it("falls back to the item document with nothing known, and our page shows the page once it is learned, the wire unchanged", async () => {
    const cookie = await login();
    const thread = await publishStubOf(cookie, "eeee");
    const before = await (await getPublic(`/blyg/items/${thread}.json`)).json<any>();
    expect(before.stub_of.cited.url).toBe(`${THEIRS}items/eeee.json`);
    expect(await (await getPublic(`/blyg/t/${thread}/`)).text()).toContain(`href="${THEIRS}items/eeee.json"`);

    await remember("eeee", `${THEIRS}t/eeee/`);
    const page = await (await getPublic(`/blyg/t/${thread}/?fresh=1`)).text();
    expect(page).toContain(`href="${THEIRS}t/eeee/"`);
    expect(page).not.toContain(`href="${THEIRS}items/eeee.json"`);
    // The published citation was frozen when the reference was made (§5.9).
    const after = await (await getPublic(`/blyg/items/${thread}.json`)).json<any>();
    expect(after.stub_of.cited.url).toBe(`${THEIRS}items/eeee.json`);
  });
});
