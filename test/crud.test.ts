// Task 4 + task 12 acceptance: draft→publish v1, edit→publish v2, withdraw
// endcaps (permanent 200, one feed entry, reversible), pins survive
// withdrawal, draft-delete hard-removes, published-delete rejected.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { apiJson, createAndPublish, getPublic, login } from "./helpers.ts";

describe("item lifecycle (§3.1)", () => {
  it("drafts are invisible on every public surface", async () => {
    const cookie = await login();
    const { status, json } = await apiJson(cookie, "POST", "/blyg/api/items", { contentMd: "secret draft" });
    expect(status).toBe(201);
    const id = json.id;

    expect((await getPublic(`/blyg/items/${id}.json`)).status).toBe(404);
    expect((await getPublic(`/blyg/f/${id}/`)).status).toBe(404);
    const index = await (await getPublic("/blyg/items/index.json")).json<any>();
    expect(index.items.find((i: any) => i.id === id)).toBeUndefined();
    expect(await (await getPublic("/blyg/feed.xml")).text()).not.toContain(id);
  });

  it("publishes v1 with correct item JSON (§2.3)", async () => {
    const cookie = await login();
    const id = await createAndPublish(cookie, "hello *world*");
    const res = await getPublic(`/blyg/items/${id}.json`);
    expect(res.status).toBe(200);
    const item = await res.json<any>();
    expect(item.blyg).toBe("0.4");
    expect(item.id).toBe(id);
    expect(item.kind).toBe("fragment");
    expect(item.version).toBe(1);
    expect(item.content_md).toBe("hello *world*");
    expect(item.content_html).toContain("<em>world</em>");
    expect(item.content_hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(item.origin).toBe("https://example.com/blyg/");
    expect(item.changelog).toEqual([{ version: 1, at: item.updated, note: null }]);
  });

  it("edit → publish bumps to v2 with note in changelog", async () => {
    const cookie = await login();
    const id = await createAndPublish(cookie, "first take");
    await apiJson(cookie, "PATCH", `/blyg/api/items/${id}`, { contentMd: "second take" });

    // Working copy is not public until published.
    let item = await (await getPublic(`/blyg/items/${id}.json`)).json<any>();
    expect(item.content_md).toBe("first take");

    const pub = await apiJson(cookie, "POST", `/blyg/api/items/${id}/publish`, { note: "typo" });
    expect(pub.json.version).toBe(2);
    item = await (await getPublic(`/blyg/items/${id}.json`)).json<any>();
    expect(item.version).toBe(2);
    expect(item.content_md).toBe("second take");
    expect(item.changelog.length).toBe(2);
    expect(item.changelog[1].note).toBe("typo");
  });

  it("an item is dated from its first publish, not from its draft (studio#247)", async () => {
    const cookie = await login();
    const started = "2026-01-02T03:04:05.000Z";
    const draft = async (text: string) => {
      const { json } = await apiJson(cookie, "POST", "/blyg/api/items", { contentMd: text });
      await env.DB.prepare("UPDATE items SET created = ? WHERE id = ?").bind(started, json.id).run();
      return json.id as string;
    };
    const created = async (id: string) => (await env.DB.prepare("SELECT created FROM items WHERE id = ?").bind(id).first<{ created: string }>())!.created;

    // Public: v1 takes the publish time and v2 keeps it.
    const id = await draft("drafted days ago");
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${id}/publish`, { visibility: "public" })).json.version).toBe(1);
    let item = await (await getPublic(`/blyg/items/${id}.json`)).json<any>();
    expect(item.created).not.toBe(started);
    expect(item.created).toBe(item.changelog[0].at);
    await apiJson(cookie, "PATCH", `/blyg/api/items/${id}`, { contentMd: "drafted days ago, revised" });
    await apiJson(cookie, "POST", `/blyg/api/items/${id}/publish`, { note: "revised" });
    item = await (await getPublic(`/blyg/items/${id}.json`)).json<any>();
    expect(item.version).toBe(2);
    expect(item.created).toBe(item.changelog[0].at);

    // Private: the first private version dates it, a second keeps that date,
    // and going public dates it again from its first public appearance.
    const notebook = await draft("a notebook entry");
    await apiJson(cookie, "POST", `/blyg/api/items/${notebook}/publish`, { visibility: "private" });
    const firstPrivate = await created(notebook);
    expect(firstPrivate).not.toBe(started);
    await env.DB.prepare("UPDATE items SET created = ? WHERE id = ?").bind("2026-01-03T00:00:00.000Z", notebook).run();
    await apiJson(cookie, "PATCH", `/blyg/api/items/${notebook}`, { contentMd: "a notebook entry, again" });
    await apiJson(cookie, "POST", `/blyg/api/items/${notebook}/publish`, { visibility: "private" });
    expect(await created(notebook)).toBe("2026-01-03T00:00:00.000Z");
    await apiJson(cookie, "POST", `/blyg/api/items/${notebook}/publish`, { visibility: "public" });
    item = await (await getPublic(`/blyg/items/${notebook}.json`)).json<any>();
    expect(item.created).toBe(item.changelog[0].at);
  });

  it("feed carries per-version GUIDs for both publish events", async () => {
    const cookie = await login();
    const id = await createAndPublish(cookie, "v1 content");
    await apiJson(cookie, "PATCH", `/blyg/api/items/${id}`, { contentMd: "v2 content" });
    await apiJson(cookie, "POST", `/blyg/api/items/${id}/publish`, {});
    const xml = await (await getPublic("/blyg/feed.xml")).text();
    expect(xml).toContain(`blyg:${id}:v1`);
    expect(xml).toContain(`blyg:${id}:v2`);
  });

  it("withdraw publishes a permanent endcap: 200 forever, one feed entry (§2.3)", async () => {
    const cookie = await login();
    const id = await createAndPublish(cookie, "now you see me");
    const wd = await apiJson(cookie, "POST", `/blyg/api/items/${id}/withdraw`, { note: "second thoughts" });
    expect(wd.status).toBe(200);
    expect(wd.json.version).toBe(2);

    const res = await getPublic(`/blyg/items/${id}.json`);
    expect(res.status).toBe(200);
    const item = await res.json<any>();
    expect(item.kind).toBe("withdrawn");
    expect(item.version).toBe(2);
    expect(item.content_md).toBe("");
    expect(item.content_html).toBe("");
    expect(item.media).toEqual([]);
    expect(item.changelog.length).toBe(2);
    expect(item.changelog[1].note).toBe("second thoughts");

    const page = await getPublic(`/blyg/f/${id}/`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("withdrawn");

    const index = await (await getPublic("/blyg/items/index.json")).json<any>();
    expect(index.items.find((i: any) => i.id === id).kind).toBe("withdrawn");

    const xml = await (await getPublic("/blyg/feed.xml")).text();
    expect(xml).toContain(`blyg:${id}:v2`);
    expect(xml).toContain("<title>withdrawn</title>");
    // Only the withdrawal event remains in the feed for a withdrawn item.
    expect(xml).not.toContain(`blyg:${id}:v1`);

    // Cannot re-withdraw.
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${id}/withdraw`, {})).status).toBe(409);
  });

  it("withdrawal is reversible: working copy survives, republish restores (§3.1)", async () => {
    const cookie = await login();
    const id = await createAndPublish(cookie, "phoenix v1");
    await apiJson(cookie, "POST", `/blyg/api/items/${id}/withdraw`, {});

    // Working copy retained and editable after withdrawal.
    expect((await apiJson(cookie, "PATCH", `/blyg/api/items/${id}`, { contentMd: "phoenix v3" })).status).toBe(200);
    const pub = await apiJson(cookie, "POST", `/blyg/api/items/${id}/publish`, { note: "returned" });
    expect(pub.json.version).toBe(3);

    const item = await (await getPublic(`/blyg/items/${id}.json`)).json<any>();
    expect(item.kind).toBe("fragment");
    expect(item.content_md).toBe("phoenix v3");
    expect(item.changelog.length).toBe(3);
    const xml = await (await getPublic("/blyg/feed.xml")).text();
    expect(xml).toContain(`blyg:${id}:v3`);
  });

  it("pinned versions are served at items/{id}/v{n}.json and survive withdrawal (§2.8)", async () => {
    const cookie = await login();
    const id = await createAndPublish(cookie, "citable *claim*");
    await apiJson(cookie, "PATCH", `/blyg/api/items/${id}`, { contentMd: "revised claim" });
    await apiJson(cookie, "POST", `/blyg/api/items/${id}/publish`, {});

    // Unpinned versions are withheld.
    expect((await getPublic(`/blyg/items/${id}/v1.json`)).status).toBe(404);

    const pin = await apiJson(cookie, "PUT", `/blyg/api/items/${id}/versions/${1}/pin`);
    expect(pin.status).toBe(200);
    // Idempotent re-pin.
    expect((await apiJson(cookie, "PUT", `/blyg/api/items/${id}/versions/${1}/pin`)).json.already).toBe(true);

    const res = await getPublic(`/blyg/items/${id}/v1.json`);
    expect(res.status).toBe(200);
    const v1 = await res.json<any>();
    expect(v1.version).toBe(1);
    expect(v1.pinned).toBe(true);
    expect(v1.content_md).toBe("citable *claim*");
    expect(v1.content_html).toContain("<em>claim</em>");
    expect(v1.content_hash).toMatch(/^sha256:[0-9a-f]{64}$/);

    // Changelog advertises the pin; v2 stays unpinned.
    const item = await (await getPublic(`/blyg/items/${id}.json`)).json<any>();
    expect(item.changelog[0].pinned).toBe(true);
    expect(item.changelog[1].pinned).toBeUndefined();
    expect((await getPublic(`/blyg/items/${id}/v2.json`)).status).toBe(404);

    // The pin survives withdrawal of the live stream.
    await apiJson(cookie, "POST", `/blyg/api/items/${id}/withdraw`, {});
    expect((await getPublic(`/blyg/items/${id}/v1.json`)).status).toBe(200);

    // Endcap versions cannot be pinned.
    expect((await apiJson(cookie, "PUT", `/blyg/api/items/${id}/versions/${3}/pin`)).status).toBe(409);
  });

  it("discarding a never-published draft hard-removes it; published delete is rejected", async () => {
    const cookie = await login();
    const { json } = await apiJson(cookie, "POST", "/blyg/api/items", { contentMd: "scratch" });
    const del = await apiJson(cookie, "DELETE", `/blyg/api/items/${json.id}`);
    expect(del.json.outcome).toBe("discarded");
    expect((await apiJson(cookie, "PATCH", `/blyg/api/items/${json.id}`, { contentMd: "x" })).status).toBe(404);

    const id = await createAndPublish(cookie, "not deletable");
    expect((await apiJson(cookie, "DELETE", `/blyg/api/items/${id}`)).status).toBe(409);
  });

  it("enforces the 1,000-char fragment cap at publish (§2.7)", async () => {
    const cookie = await login();
    const { json } = await apiJson(cookie, "POST", "/blyg/api/items", { contentMd: "x".repeat(1001) });
    const pub = await apiJson(cookie, "POST", `/blyg/api/items/${json.id}/publish`, {});
    expect(pub.status).toBe(400);
    // Exactly at the cap is fine.
    await apiJson(cookie, "PATCH", `/blyg/api/items/${json.id}`, { contentMd: "x".repeat(1000) });
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${json.id}/publish`, {})).status).toBe(200);
  });
});
