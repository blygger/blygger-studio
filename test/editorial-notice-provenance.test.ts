// The standard notice and TK provenance (tk-records.ts, realigned by content):
// a notice written in the author's text is a new scope with no record, so the
// positional array takes a null at its index and every generated scope keeps
// its own entry. And a
// working copy whose quotes of a blocked source do not line up with the
// published version is refused, never guessed at.
import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { applyNotices, type RepublishEdited } from "../src/editorial-queue.ts";
import type { ItemRow } from "../src/types.ts";
import { apiJson, login } from "./helpers.ts";

const GEN = { sources: [], model: "oracle-model", at: "2026-12-11T00:00:00Z" };

async function setup(cookie: string, body: (source: string) => string) {
  const ok = async (method: string, path: string, b?: unknown) => {
    const res = await apiJson(cookie, method, `/blyg/api${path}`, b);
    expect(res.status, `${method} ${path}: ${JSON.stringify(res.json)}`).toBeLessThan(300);
    return res.json;
  };
  const source = (await ok("POST", "/items", { contentMd: "A source to quote." })).id as string;
  await ok("POST", `/items/${source}/publish`, {});
  const thread = (await ok("POST", "/items", { kind: "thread", contentMd: body(source) })).id as string;
  await ok("POST", `/items/${thread}/publish`, {});
  await ok("POST", `/items/${source}/withdraw`, {});
  return { source, thread };
}
const row = async (id: string) => (await env.DB.prepare("SELECT * FROM items WHERE id = ?").bind(id).first<ItemRow>())!;
/** A republish that records what it was given and publishes nothing. */
function capture() {
  const seen: { md: string; provenance: string | null }[] = [];
  const republish: RepublishEdited = async (_item, md, stored) => { seen.push({ md, provenance: stored?.provenance ?? null }); return { ok: true, version: 99 }; };
  return { seen, republish };
}

it("puts a null in the provenance at each notice scope's index, before and after generated scopes", async () => {
  const cookie = await login();
  const { thread } = await setup(cookie, (s) => `[TK]Say a first line[=]Generated first.[/TK]\n\n![[${s}]]\n\n[TK]Say a last line[=]Generated last.[/TK]\n\nMy words.`);
  await env.DB.prepare("UPDATE items SET tk_provenance_json = ? WHERE id = ?").bind(JSON.stringify([GEN, { ...GEN, model: "second" }]), thread).run();
  const { seen, republish } = capture();
  const [result] = await applyNotices(env.DB, [await row(thread)], "https://studio.example/blyg/", republish);
  expect(result).toEqual({ thread, ok: true, version: 99 });
  expect(JSON.parse(seen[0].provenance!)).toEqual([GEN, null, { ...GEN, model: "second" }]);
  expect(seen[0].md).toMatch(/^\[TK\]Say a first line\[=\]Generated first\.\[\/TK\]\n\n\[TK\]impyrt=A quotation from .* stood here; the source was withdrawn/);
});

it("leaves an item with no provenance without any", async () => {
  const cookie = await login();
  const { thread } = await setup(cookie, (s) => `![[${s}]]\n\nMy words.`);
  const { seen, republish } = capture();
  await applyNotices(env.DB, [await row(thread)], "https://studio.example/blyg/", republish);
  expect(seen[0].provenance).toBeNull();
});

it("refuses a working copy whose quotes of the blocked source do not line up with the published version", async () => {
  const cookie = await login();
  const { source, thread } = await setup(cookie, (s) => `![[${s}]]\n\nMy words.`);
  // Clean (the published words, as far as the flag says) but quoting the source twice.
  await env.DB.prepare("UPDATE items SET content_md = ?, dirty = 0 WHERE id = ?").bind(`![[${source}]]\n\n![[${source}]]\n\nMy words.`, thread).run();
  const { seen, republish } = capture();
  const [result] = await applyNotices(env.DB, [await row(thread)], "https://studio.example/blyg/", republish);
  expect(result.ok).toBe(false);
  expect(result.ok === false && result.error).toMatch(/edit it by hand/);
  expect(seen).toHaveLength(0);
});
