// The API hands readers a post's opening as written (0.80.0): `excerptHtml`
// beside the plain `excerpt` on search hits, formatting kept.
import { expect, it } from "vitest";
import { apiJson, login } from "./helpers.ts";

it("search hits carry the opening as HTML, formatting kept, beside the plain excerpt", async () => {
  const cookie = await login();
  const word = `zebrafinch${Date.now()}`;
  const created = await apiJson(cookie, "POST", "/blyg/api/items", { contentMd: `Specs are for ~~insects~~ *really* ${word}.` });
  expect((await apiJson(cookie, "POST", `/blyg/api/items/${created.json.id}/publish`, {})).status).toBe(200);
  const res = await apiJson(cookie, "GET", `/blyg/api/search?q=${word}`);
  expect(res.status).toBe(200);
  const hit = res.json.items.find((h: { id: string }) => h.id === created.json.id);
  expect(hit.excerpt).toBe(`Specs are for ~~insects~~ really ${word}.`);
  expect(hit.excerptHtml).toMatch(/<(s|del)>insects<\/(s|del)>/);
  expect(hit.excerptHtml).toContain("<em>really</em>");
});
