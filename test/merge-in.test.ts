// Merge-in (spec 0.4 §16.17, decision #127) through the real routes: the
// working copy receives the pinned text and a pending merge, the next publish
// records `merged_from` and clears it, discard drops it, a withdrawal may say
// `merged_into` only when the absorbing version names the item, and a page or
// reader shows the pointer only when both statements agree.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { relationTo, upsertAndVerify } from "./fork-helpers.ts";
import { apiJson, createAndPublish, getPublic, login } from "./helpers.ts";
import { remoteReferences } from "../src/mentions/send.ts";
import type { VersionRow } from "../src/types.ts";

const OURS = "https://example.com/blyg/";
const THEIRS = "https://friend.example/blyg/";

async function itemJson(id: string): Promise<any> {
  return (await getPublic(`/blyg/items/${id}.json`)).json<any>();
}

async function publishAndPin(cookie: string, md: string): Promise<string> {
  const id = await createAndPublish(cookie, md);
  expect((await apiJson(cookie, "PUT", `/blyg/api/items/${id}/versions/1/pin`)).status).toBe(200);
  return id;
}

async function revision(cookie: string, id: string): Promise<number> {
  return (await apiJson(cookie, "GET", `/blyg/api/items/${id}`)).json.revision as number;
}

async function merge(cookie: string, target: string, source: { origin: string; id: string; version: number }) {
  return apiJson(cookie, "POST", `/blyg/api/items/${target}/merge`, { source, expectedRevision: await revision(cookie, target) });
}

describe("merging into the working copy", () => {
  it("appends the pinned text at the bottom and holds the merge until publish", async () => {
    const cookie = await login();
    const source = await publishAndPin(cookie, "words to absorb");
    const target = await createAndPublish(cookie, "the target's own text");

    const res = await merge(cookie, target, { origin: OURS, id: source, version: 1 });
    expect(res.status).toBe(200);
    expect(res.json.contentMd).toBe("the target's own text\n\nwords to absorb\n");
    expect(res.json.dirty).toBe(true);
    expect(res.json.mergePending).toEqual([{ origin: OURS, id: source, version: 1 }]);
    // A later read says the same: the item read path once dropped the column (found by the merge oracle).
    expect((await apiJson(cookie, "GET", `/blyg/api/items/${target}`)).json.mergePending).toEqual([{ origin: OURS, id: source, version: 1 }]);
    // Nothing is published by the merge itself.
    expect((await itemJson(target)).version).toBe(1);

    expect((await apiJson(cookie, "POST", `/blyg/api/items/${target}/publish`, {})).status).toBe(200);
    const doc = await itemJson(target);
    expect(doc.content_md).toContain("words to absorb");
    expect(doc.changelog.find((e: any) => e.version === 2).merged_from).toEqual([{ origin: OURS, id: source, version: 1 }]);
    expect(doc.changelog.find((e: any) => e.version === 1).merged_from).toBeUndefined();
    expect(doc.forked_from).toBeUndefined();
    expect((await apiJson(cookie, "GET", `/blyg/api/items/${target}`)).json.mergePending).toEqual([]);
    expect((await apiJson(cookie, "GET", `/blyg/api/items/${target}/versions/2`)).json.mergedFrom).toEqual([{ origin: OURS, id: source, version: 1 }]);

    // A later publish leaves the earlier entry as it was.
    const edit = await apiJson(cookie, "PATCH", `/blyg/api/items/${target}`, { contentMd: "rewritten", expectedRevision: await revision(cookie, target) });
    expect(edit.status).toBe(200);
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${target}/publish`, {})).status).toBe(200);
    const later = await itemJson(target);
    expect(later.changelog.find((e: any) => e.version === 2).merged_from).toEqual([{ origin: OURS, id: source, version: 1 }]);
    expect(later.changelog.find((e: any) => e.version === 3).merged_from).toBeUndefined();
  });

  it("refuses an unpinned version, an item into itself, and a withdrawn target", async () => {
    const cookie = await login();
    const unpinned = await createAndPublish(cookie, "never pinned");
    const target = await createAndPublish(cookie, "target");
    const refused = await merge(cookie, target, { origin: OURS, id: unpinned, version: 1 });
    expect(refused.status).toBe(400);
    expect(refused.json.message).toContain("not pinned");

    const self = await publishAndPin(cookie, "self");
    expect((await merge(cookie, self, { origin: OURS, id: self, version: 1 })).status).toBe(400);

    const source = await publishAndPin(cookie, "source");
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${target}/withdraw`, { expectedRevision: await revision(cookie, target) })).status).toBe(200);
    expect((await merge(cookie, target, { origin: OURS, id: source, version: 1 })).status).toBe(409);
  });

  it("drops the pending merge when the working copy is discarded", async () => {
    const cookie = await login();
    const source = await publishAndPin(cookie, "absorbed then discarded");
    const target = await createAndPublish(cookie, "target");
    expect((await merge(cookie, target, { origin: OURS, id: source, version: 1 })).status).toBe(200);
    const discard = await apiJson(cookie, "POST", `/blyg/api/items/${target}/restore`, { version: 1, expectedRevision: await revision(cookie, target) });
    expect(discard.status).toBe(200);
    const after = await apiJson(cookie, "GET", `/blyg/api/items/${target}`);
    expect(after.json.mergePending).toEqual([]);
    expect(after.json.contentMd).toBe("target");
    // A publish now (restoring v1 leaves it dirty-free, so republish the same words) names nothing.
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${target}/publish`, {})).status).toBe(200);
    expect((await itemJson(target)).changelog.every((e: any) => e.merged_from === undefined)).toBe(true);
  });

  it("merges the same source once per version, keeping the latest version named", async () => {
    const cookie = await login();
    const source = await publishAndPin(cookie, "first words");
    const target = await createAndPublish(cookie, "target");
    expect((await merge(cookie, target, { origin: OURS, id: source, version: 1 })).status).toBe(200);
    const again = await merge(cookie, target, { origin: OURS, id: source, version: 1 });
    expect(again.json.mergePending).toEqual([{ origin: OURS, id: source, version: 1 }]);
  });
});

describe("withdrawing the source with merged_into", () => {
  async function merged(cookie: string) {
    const source = await publishAndPin(cookie, "the absorbed words");
    const target = await createAndPublish(cookie, "the absorbing item");
    expect((await merge(cookie, target, { origin: OURS, id: source, version: 1 })).status).toBe(200);
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${target}/publish`, {})).status).toBe(200);
    return { source, target };
  }

  it("writes the pointer on the endcap when the named version names the item, and the page shows it", async () => {
    const cookie = await login();
    const { source, target } = await merged(cookie);
    const res = await apiJson(cookie, "POST", `/blyg/api/items/${source}/withdraw`, { expectedRevision: await revision(cookie, source), mergedInto: { origin: OURS, id: target, version: 2 } });
    expect(res.status).toBe(200);
    const doc = await itemJson(source);
    expect(doc.kind).toBe("withdrawn");
    expect(doc.merged_into).toEqual({ origin: OURS, id: target, version: 2 });
    const endcap = (await apiJson(cookie, "GET", `/blyg/api/items/${source}`)).json.version as number;
    expect((await apiJson(cookie, "GET", `/blyg/api/items/${source}/versions/${endcap}`)).json.mergedInto).toEqual({ origin: OURS, id: target, version: 2 });
    const page = await (await getPublic(`/blyg/f/${source}/`)).text();
    expect(page).toContain("Merged into");
    expect(page).toContain(`${OURS}f/${target}/`);
    // The pinned version stays served: the merge pinned it for good.
    expect((await getPublic(`/blyg/items/${source}/v1.json`)).status).toBe(200);
  });

  it("refuses a pointer the named version does not acknowledge", async () => {
    const cookie = await login();
    const { source } = await merged(cookie);
    const stranger = await createAndPublish(cookie, "never merged anything");
    const wrong = await apiJson(cookie, "POST", `/blyg/api/items/${source}/withdraw`, { expectedRevision: await revision(cookie, source), mergedInto: { origin: OURS, id: stranger, version: 1 } });
    expect(wrong.status).toBe(400);
    expect((await itemJson(source)).kind).not.toBe("withdrawn");
  });

  it("shows nothing once the absorbing item is itself withdrawn, and drops the pointer on republish", async () => {
    const cookie = await login();
    const { source, target } = await merged(cookie);
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${source}/withdraw`, { expectedRevision: await revision(cookie, source), mergedInto: { origin: OURS, id: target, version: 2 } })).status).toBe(200);
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${target}/withdraw`, { expectedRevision: await revision(cookie, target) })).status).toBe(200);
    expect(await (await getPublic(`/blyg/f/${source}/`)).text()).not.toContain("Merged into");

    expect((await apiJson(cookie, "POST", `/blyg/api/items/${source}/publish`, {})).status).toBe(200);
    expect((await itemJson(source)).merged_into).toBeUndefined();
  });
});

describe("the merge mention (§16.17 rule 4)", () => {
  it("derives merge after fork and verifies only a pinned version", async () => {
    const cookie = await login();
    const ours = await publishAndPin(cookie, "ours, absorbed elsewhere");
    const unpinned = await createAndPublish(cookie, "ours, unpinned");
    // The source URL is the item document itself, which §15.4 accepts in one fetch.
    const docUrl = `${THEIRS}items/absorber.json`;
    const doc = (version: number, id = ours) => JSON.stringify({ blyg: "0.4", id: "absorber", kind: "thread", origin: THEIRS, version: 3, content_md: "x", content_html: "<p>x</p>", changelog: [{ version: 3, at: "2026-12-28T00:00:00Z", note: null, merged_from: [{ origin: OURS, id, version }] }] });
    expect(relationTo(JSON.parse(doc(1)), OURS, ours)).toBe("merge");
    const verified = await upsertAndVerify(env.DB, docUrl, `${OURS}f/${ours}/`, ours, OURS, { [docUrl]: doc(1) });
    expect(verified).toMatchObject({ status: "verified", relation: "merge" });
    const failed = await upsertAndVerify(env.DB, docUrl, `${OURS}f/${unpinned}/`, unpinned, OURS, { [docUrl]: doc(1, unpinned) });
    expect(failed.status).toBe("failed");
    expect(failed.reason).toContain("not pinned");
    // A merge is a notice: never one of the page's responses.
    expect(await (await getPublic(`/blyg/f/${ours}/`)).text()).not.toContain("absorber");
  });

  it("sends a remote merge as a reference from every later version", async () => {
    const cookie = await login();
    const target = await createAndPublish(cookie, "absorbs a friend's words");
    const item = await env.DB.prepare("SELECT revision FROM items WHERE id = ?").bind(target).first<{ revision: number }>();
    await env.DB.prepare("UPDATE items SET merge_pending_json = ?, dirty = 1, content_md = content_md || '\n\nfriend words', revision = revision + 1 WHERE id = ? AND revision = ?")
      .bind(JSON.stringify([{ origin: THEIRS, id: "their-item", version: 2 }]), target, item!.revision).run();
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${target}/publish`, {})).status).toBe(200);
    const edit = await apiJson(cookie, "PATCH", `/blyg/api/items/${target}`, { contentMd: "later", expectedRevision: await revision(cookie, target) });
    expect(edit.status).toBe(200);
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${target}/publish`, {})).status).toBe(200);
    const row = await env.DB.prepare("SELECT * FROM versions WHERE item_id = ? AND version = 3").bind(target).first<VersionRow>();
    const refs = await remoteReferences(env.DB, target, row!, OURS, async (url) => ({ ok: false, status: 404, url, headers: new Headers(), text: async () => "" }));
    expect(refs.map((r) => r.targetVersion)).toContain(2);
  });
});
