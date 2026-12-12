// Whose words a publish discloses as generated, after the scopes around them
// move (studio#226). The law is test/tk-provenance.oracle.test.ts's; these are
// the reported cases, and the writers the oracle does not drive.
import { SELF, env } from "cloudflare:test";
import { beforeEach, expect, it } from "vitest";
import type { ProviderFetchLike } from "../src/ai/provider.ts";
import { apiJson, BASE, login } from "./helpers.ts";
import { putSettings, createDraft, getItem, publish, restoreVersion, saveWorkingCopy } from "../src/model.ts";
import { runGenerateScope } from "../src/tk-generate.ts";
import { realign, storedPositions } from "../src/tk-records.ts";

beforeEach(() => putSettings(env.DB, { ai_model: "claude-opus-5" }));
const says = (text: string): ProviderFetchLike => async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ model: "claude-opus-5", content: [{ type: "text", text }] }) });
const gen = async (id: string, n: number, text: string) => { const r = await runGenerateScope({ ...env, AI_PROVIDER_KEY: "k" }, (await getItem(env.DB, id))!, n, says(text)); expect(r.ok).toBe(true); };
const G = "[TK]a haiku[=]MODELTEXT[/TK]", H = "[TK]opening[=]By hand.[/TK]";
async function run(start: string, steps: ((id: string, save: (md: string) => Promise<void>) => Promise<void>)) {
  const cookie = await login();
  const item = await createDraft(env.DB, start);
  const save = async (contentMd: string) => { const r = await apiJson(cookie, "PATCH", `/blyg/api/items/${item.id}`, { contentMd }); expect(r.status).toBe(200); };
  await steps(item.id, save);
  const p = await apiJson(cookie, "POST", `/blyg/api/items/${item.id}/publish`, {});
  const row = await env.DB.prepare("SELECT content_html, generated_json FROM versions WHERE item_id = ?").bind(item.id).first<{content_html:string;generated_json:string|null}>();
  const inside = [...(row?.content_html ?? "").matchAll(/blyg-tk-gen">(.*?)<\/(?:div|span)>/gs)].map(m => m[1].replace(/<[^>]+>/g, "").trim());
  return { status: p.status, disclosed: inside, n: row?.generated_json ? JSON.parse(row.generated_json).length : 0 };
}
const T = "[TK]a haiku[/TK]";
it.each<[string, string[], string, Parameters<typeof run>[1]]>([
  ["control: unedited", ["MODELTEXT"], T, async (id) => { await gen(id, 0, "MODELTEXT"); }],
  ["control: output hand-edited", ["MODELTEXT tweaked"], T, async (id, s) => { await gen(id, 0, "MODELTEXT"); await s(G.replace("MODELTEXT", "MODELTEXT tweaked")); }],
  ["hand scope inserted before", ["MODELTEXT"], T, async (id, s) => { await gen(id, 0, "MODELTEXT"); await s(`${H}\n\n${G}`); }],
  ["hand scope before is deleted", ["MODELTEXT"], `${H}\n\n${T}`, async (id, s) => { await gen(id, 1, "MODELTEXT"); await s(G); }],
  ["generated scope deleted, hand scope stays", [], `${T}\n\n${H}`, async (id, s) => { await gen(id, 0, "MODELTEXT"); await s(H); }],
  ["inserted before, then generated too", ["SECOND", "MODELTEXT"], T, async (id, s) => { await gen(id, 0, "MODELTEXT"); await s(`[TK]opening[/TK]\n\n${G}`); await gen(id, 0, "SECOND"); }],
  ["impyrt inserted before", ["pasted", "MODELTEXT"], T, async (id, s) => { await gen(id, 0, "MODELTEXT"); await s(`[TK]impyrt=pasted[/TK]\n\n${G}`); }],
  ["swap order", ["MODELTEXT"], `${T}\n\n${H}`, async (id, s) => { await gen(id, 0, "MODELTEXT"); await s(`${H}\n\n${G}`); }],
  ["typed before, autosaved part-way", ["MODELTEXT"], T, async (id, s) => { await gen(id, 0, "MODELTEXT"); await s(`[TK]ope\n\n${G}`); await s(`${H}\n\n${G}`); }],
  ["cut, autosave, paste back", ["MODELTEXT"], `${T}\n\n${H}`, async (id, s) => { await gen(id, 0, "MODELTEXT"); await s(H); await s(`${H}\n\n${G}`); }],
  ["undo after malformed autosave", ["MODELTEXT"], T, async (id, s) => { await gen(id, 0, "MODELTEXT"); await s(`[TK]x\n\n${G}`); await s(G); }],
])("%s", async (_n, want, start, steps) => { const got = await run(start, steps); expect(got).toMatchObject({ status: 200, disclosed: want, n: want.length }); });

const model = (p: { model?: string } | null | undefined) => p?.model ?? null;

it("a delegated draft client, which cannot see private items, moves the record too", async () => {
  const cookie = await login();
  const item = await createDraft(env.DB, T);
  await gen(item.id, 0, "MODELTEXT");
  const mint = await apiJson(cookie, "POST", "/blyg/api/authorizations", { name: "drafter", scope: ["owner:read", "owner:draft"], resource: "api" });
  const token = mint.json.accessToken;
  const at = async () => (await getItem(env.DB, item.id))!;
  for (const contentMd of [`[TK]ope\n\n${G}`, `${H}\n\n${G}`]) {
    const sent = await SELF.fetch(`${BASE}/blyg/api/items/${item.id}`, { method: "PATCH", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ contentMd, expectedRevision: (await at()).revision }) });
    expect(sent.status).toBe(200);
  }
  expect(storedPositions(await at()).map(model)).toEqual([null, "claude-opus-5"]);
});

it("no resource carries the stored records", async () => {
  const cookie = await login();
  const item = await createDraft(env.DB, T);
  await gen(item.id, 0, "MODELTEXT");
  const saved = await apiJson(cookie, "PATCH", `/blyg/api/items/${item.id}`, { contentMd: `${H}\n\n${G}` });
  expect(saved.json.provenance).toMatchObject([null, { model: "claude-opus-5" }]);
  expect(JSON.stringify(saved.json)).not.toContain("tk_records");
});

it("discarding changes gives back the published scopes with their records", async () => {
  const item = await createDraft(env.DB, `${H}\n\n${T}`);
  await gen(item.id, 1, "MODELTEXT");
  await publish(env.DB, (await getItem(env.DB, item.id))!, null, "https://example.com/blyg/");
  const cookie = await login();
  await apiJson(cookie, "PATCH", `/blyg/api/items/${item.id}`, { contentMd: "Gone." });
  await restoreVersion(env.DB, (await getItem(env.DB, item.id))!, 1);
  const back = (await getItem(env.DB, item.id))!;
  expect(back.content_md).toBe(`${H}\n\n${G}`);
  expect(storedPositions(back).map(model)).toEqual([null, "claude-opus-5"]);
  // The discarded copy's records go with it; the restored scopes' records stand by position.
  expect(back.tk_records_json).toBeNull();
});

it("a caller who cannot see a private working copy replaces its records with it", async () => {
  const cookie = await login();
  const item = await createDraft(env.DB, T);
  await gen(item.id, 0, "MODELTEXT");
  await publish(env.DB, (await getItem(env.DB, item.id))!, null, "https://example.com/blyg/");
  // The published thread's working copy then draws on a private item: hidden from this caller.
  await env.DB.prepare("UPDATE items SET private_taint = 1, dirty = 1, revision = revision + 1 WHERE id = ?").bind(item.id).run();
  const mint = await apiJson(cookie, "POST", "/blyg/api/authorizations", { name: "drafter", scope: ["owner:read", "owner:draft"], resource: "api" });
  const revision = (await getItem(env.DB, item.id))!.revision;
  const sent = await SELF.fetch(`${BASE}/blyg/api/items/${item.id}`, { method: "PATCH", headers: { Authorization: `Bearer ${mint.json.accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ contentMd: `${H}\n\n${G}`, expectedRevision: revision }) });
  expect(sent.status).toBe(200);
  const now = (await getItem(env.DB, item.id))!;
  expect(now.private_taint).toBe(0);
  expect(now.tk_provenance_json).toBeNull();
  expect(now.tk_records_json).toBeNull();
});

it("the agentic thread's writer moves the record with its scope", async () => {
  const item = await createDraft(env.DB, T);
  await gen(item.id, 0, "MODELTEXT");
  await saveWorkingCopy(env.DB, item.id, `${H}\n\n${G}`);
  expect(storedPositions((await getItem(env.DB, item.id))!).map(model)).toEqual([null, "claude-opus-5"]);
});

it("imported text never takes a record, and never leaves one behind", () => {
  // A scope pasted in with a generated scope's words is still imported.
  expect(after(held(G, [M]), "[TK]impyrt=MODELTEXT[/TK]")).not.toContain("m");
  // A positional entry on an imported scope, from before the records were kept, is not a record:
  // when that scope's words come back as an ordinary scope, nothing is waiting for them.
  expect(after(held("[TK]impyrt=pasted[/TK]", [M]), `${H}\n\n[TK]impyrt=pasted[/TK]`, "[TK]rewrite[=]pasted[/TK]")).not.toContain("m");
});

it("unreadable stored records are read by position instead of failing every save", () => {
  expect(after(held(G, [M], "{not json"), `${H}\n\n${G}`)).toEqual([null, "m"]);
});

const M = { sources: [], model: "m" };
const held = (content_md: string, p: unknown[], records: string | null = null) => ({ content_md, tk_provenance_json: JSON.stringify(p), tk_records_json: records });
const after = (item: ReturnType<typeof held>, ...texts: string[]) => {
  for (const text of texts) {
    const next = realign(item, text);
    item = { content_md: text, tk_provenance_json: next ? next.provenance : item.tk_provenance_json, tk_records_json: next ? next.records : item.tk_records_json } as typeof item;
  }
  return storedPositions(item as never).map(model);
};

it("a draft from before the records were kept is read by position, then follows its scope", () => {
  expect(after(held(G, [M]))).toEqual(["m"]);
  expect(after(held(G, [M]), `${H}\n\n${G}`)).toEqual([null, "m"]);
});

it("a scope in a code fence, for a save, keeps its record", () => {
  expect(after(held(G, [M]), `\`\`\`\n${G}`, G)).toEqual(["m"]);
});

it("an emptied scope has no record, and gets it back with its words", () => {
  expect(after(held(G, [M]), "[TK]a haiku[=][/TK]")).toEqual([null]);
  expect(after(held(G, [M]), "[TK]a haiku[=][/TK]", "[TK]a haiku[=]Typed by hand instead.[/TK]")).toEqual([null]);
  expect(after(held(G, [M]), "[TK]a haiku[/TK]", G)).toEqual(["m"]);
});

it("a scope replaced whole is another scope; one lightly edited is the same", () => {
  expect(after(held(G, [M]), "[TK]other[=]Nothing alike.[/TK]")).toEqual([null]);
  expect(after(held(G, [M]), "[TK]other[=]MODELTEXTS[/TK]")).toEqual(["m"]);
});

it("nothing is stored for a draft no model has written in", () => {
  expect(realign({ content_md: H, tk_provenance_json: null, tk_records_json: null }, `${H}\n\n${H}`)).toBeNull();
});
