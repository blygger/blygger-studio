// The archive lists every public item, so its reads must not grow with the
// blyg. It used to await one versions lookup per item, one after another
// (plus one per withdrawn item for its authored kind); a blyg with a few
// thousand items ran out of wall time and answered 524.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { getSettings } from "../src/model.ts";
import { archivePage } from "../src/pages.ts";
import { measureD1 } from "../test-oracles/d1-work.ts";
import { apiJson, createAndPublish, login } from "./helpers.ts";

const ORIGIN = "https://example.com/blyg/";

async function render() {
  const meter = measureD1(env.DB);
  const settings = await getSettings(env.DB);
  meter.reset();
  const html = await archivePage(meter.db, settings, "/blyg", ORIGIN);
  return { html, calls: meter.totals.calls };
}

async function publishThread(cookie: string, contentMd: string): Promise<string> {
  const created = await apiJson(cookie, "POST", "/blyg/api/items", { contentMd, kind: "thread" });
  const id = created.json.id as string;
  const pub = await apiJson(cookie, "POST", `/blyg/api/items/${id}/publish`, {});
  if (pub.status !== 200) throw new Error(`publish failed: ${pub.status}`);
  return id;
}

describe("archive page reads", () => {
  it("makes the same number of D1 calls for 3 items as for 15", async () => {
    const cookie = await login();
    const first = await createAndPublish(cookie, "first archived");
    const thread = await publishThread(cookie, "an archived thread");
    await apiJson(cookie, "POST", `/blyg/api/items/${thread}/withdraw`, {});
    await createAndPublish(cookie, "# A titled post\n\nwhat follows the title");
    const small = await render();

    for (let i = 0; i < 12; i++) {
      const id = i % 3 ? await createAndPublish(cookie, `filler ${i}`) : await publishThread(cookie, `filler thread ${i}`);
      if (i % 4 === 0) await apiJson(cookie, "POST", `/blyg/api/items/${id}/withdraw`, {});
    }
    const large = await render();

    expect(large.calls).toBe(small.calls);
    const list = /<ul class="archive">([\s\S]*?)<\/ul>/.exec(large.html)![1];
    expect(list.match(/<li[ >]/g)?.length).toBe(15);
    // Rows still say what they said before the batching.
    expect(large.html).toContain(`href="/blyg/f/${first}/">first archived</a>`);
    expect(large.html).toContain(`<a href="/blyg/t/${thread}/">withdrawn</a>`);
    expect(large.html).toMatch(/>A titled post<\/a> <span class="row-sub">what follows the title<\/span>/);
    expect(large.html).toContain('<span class="kind-chip">thread</span>');
  });

  it("an unpublished draft is not listed", async () => {
    const cookie = await login();
    await apiJson(cookie, "POST", "/blyg/api/items", { contentMd: "never published" });
    const { html } = await render();
    expect(html).not.toContain("never published");
  });
});
