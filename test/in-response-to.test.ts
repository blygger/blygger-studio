// "In response to" in Reading (ROADMAP row 183). A stub (§10.6) may quote
// nothing of what it answers; Reading entries now carry the target, labelled
// from this node's own copy when it holds one.
//
// What matters: a held target is labelled and names where it reads here (its
// subscription, or "~own"); an unheld one keeps its origin and id with no
// label; a cited web page keeps its url; an entry that is not a stub carries
// nothing; a blyg's own copy wins over a hopper's.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { applyEffect, createSubscription } from "../src/importer/store.ts";
import { transition } from "../src/importer/transition.ts";
import { describeTarget, quotesTarget, stubTarget } from "../src/in-response-to.ts";
import { newId } from "../src/util.ts";
import { itemDocBody } from "./importer/fixtures.ts";
import { apiJson, createAndPublish, login } from "./helpers.ts";

const db = () => env.DB;
type Entry = { key: string; inResponseTo?: { origin: string | null; id: string | null; version: number | null; url: string | null; label: string | null; sub: string | null; quoted: boolean; excerpt: string | null; excerptHtml?: string | null } };

async function subscribe(origin: string, title: string) {
  return (await createSubscription(db(), { kind: "blyg", origin, feedUrl: `${origin}feed.xml`, title })).id;
}
async function arrive(sub: string, origin: string, opts: { id: string; md: string; html?: string; kind?: "fragment" | "thread"; stubOf?: Record<string, unknown>; quotes?: Record<string, unknown>[] }) {
  const now = new Date().toISOString();
  const doc = JSON.parse(await itemDocBody({ id: opts.id, kind: opts.kind ?? "fragment", version: 1, content_md: opts.md, ...(opts.html ? { content_html: opts.html } : {}), created: now, updated: now, origin }));
  if (opts.stubOf) doc.stub_of = opts.stubOf;
  if (opts.quotes) doc.transclusions = opts.quotes;
  const tr = transition({ local: { status: "absent" }, doc });
  await applyEffect(db(), sub, opts.id, tr.effect, now);
}
async function entry(cookie: string, key: string): Promise<Entry> {
  const res = await apiJson(cookie, "GET", "/blyg/api/reading?limit=50&raw=true");
  expect(res.status).toBe(200);
  const found = (res.json.items as Entry[]).find((e) => e.key === key);
  expect(found, `reading lists ${key}`).toBeDefined();
  return found!;
}
const key = (sub: string, id: string) => `imported:${JSON.stringify([sub, id])}`;

describe("stubTarget", () => {
  it("reads an item reference or a cited page, and nothing else", () => {
    expect(stubTarget(JSON.stringify({ origin: "https://a.example/", id: "x", version: 3, cited: { source: "a" } }))).toEqual({ origin: "https://a.example/", id: "x", version: 3, url: null });
    expect(stubTarget({ id: "x", version: 1 })).toEqual({ origin: null, id: "x", version: 1, url: null });
    expect(stubTarget({ url: "https://page.example/p" })).toEqual({ origin: null, id: null, version: null, url: "https://page.example/p" });
    expect(stubTarget(null)).toBeNull();
    expect(stubTarget("not json")).toBeNull();
    expect(stubTarget([])).toBeNull();
    expect(stubTarget({ origin: "https://a.example/" })).toBeNull();
  });

  it("a reply quotes its target by transcluding it, or by any blockquote of its own", () => {
    const t = { origin: "https://a.example/", id: "x", version: 1, url: null };
    expect(quotesTarget(t, JSON.stringify([{ id: "x", version: 1 }]), "<p>hm</p>")).toBe(true);
    expect(quotesTarget(t, [{ id: "y", version: 1 }], "<p>hm</p>")).toBe(false);
    expect(quotesTarget(t, null, "<blockquote><p>said</p></blockquote><p>hm</p>")).toBe(true);
    expect(quotesTarget(t, "not json", "<p>yes :)</p>")).toBe(false);
  });

  it("an unquoted reply gets the target's opening text, its heading kept for the link", () => {
    expect(describeTarget("<h1>Title</h1>\n<p>Body text.</p>", "thread", false)).toEqual({ label: "Title", excerpt: "Body text.", excerptHtml: "<p>Body text.</p>" });
    expect(describeTarget("<p>Only words here.</p>", "fragment", false)).toEqual({ label: "a fragment", excerpt: "Only words here.", excerptHtml: "<p>Only words here.</p>" });
    const long = describeTarget(`<p>${"word ".repeat(80)}</p>`, "thread", false);
    expect(long.excerpt!.length).toBeLessThanOrEqual(201);
    expect(long.excerpt!.endsWith("…")).toBe(true);
    expect(describeTarget("<h1>Title</h1>\n<p>Body.</p>", "thread", true)).toEqual({ label: "Title", excerpt: null, excerptHtml: null });
    expect(describeTarget("<p>Only words here.</p>", "fragment", true)).toEqual({ label: "“Only words here.”", excerpt: null, excerptHtml: null });
  });
});

describe("Reading entries say what a stub answers", () => {
  it("labels a target held under another subscription, and names that subscription", async () => {
    const cookie = await login();
    const florian = "https://florian.example/";
    const mike = "https://mike.example/blyg/";
    const fSub = await subscribe(florian, "Florian");
    const mSub = await subscribe(mike, "Mike");
    const target = newId(), reply = newId();
    await arrive(fSub, florian, { id: target, md: "# Team editorial life\n\nThe long post.", html: "<h1>Team editorial life</h1>\n<p>The long post.</p>\n" });
    await arrive(mSub, mike, { id: reply, kind: "thread", md: "This is clarifying.", stubOf: { origin: florian, id: target, version: 1, cited: { source: "florian.example", url: `${florian}items/${target}.json`, retrieved: new Date().toISOString() } } });
    const e = await entry(cookie, key(mSub, reply));
    expect(e.inResponseTo).toEqual({ origin: florian, id: target, version: 1, url: null, label: "Team editorial life", sub: fSub, quoted: false, excerpt: "The long post.", excerptHtml: "<p>The long post.</p>" });
    // The target itself answers nothing.
    expect((await entry(cookie, key(fSub, target))).inResponseTo).toBeUndefined();
  });

  it("keeps an unheld target's origin and id, with no label", async () => {
    const cookie = await login();
    const jdbb = "https://jdbb.example/";
    const sub = await subscribe(jdbb, "jdbb");
    const reply = newId(), elsewhere = newId();
    await arrive(sub, jdbb, { id: reply, kind: "thread", md: "yes :) stuck in TF review", stubOf: { origin: "https://unheld.example/", id: elsewhere, version: 2 } });
    expect((await entry(cookie, key(sub, reply))).inResponseTo).toEqual({ origin: "https://unheld.example/", id: elsewhere, version: 2, url: null, label: null, sub: null, quoted: false, excerpt: null, excerptHtml: null });
  });

  it("labels the owner's own public item as ~own", async () => {
    const cookie = await login();
    const mine = await createAndPublish(cookie, "A post of mine that someone answers");
    const other = "https://answers.example/";
    const sub = await subscribe(other, "Answers");
    const reply = newId();
    await arrive(sub, other, { id: reply, kind: "thread", md: "Agreed.", stubOf: { origin: "https://owner-node.example/blyg/", id: mine, version: 1 } });
    const e = await entry(cookie, key(sub, reply));
    expect(e.inResponseTo?.sub).toBe("~own");
    expect(e.inResponseTo?.label).toBe("a fragment");
    expect(e.inResponseTo?.excerpt).toBe("A post of mine that someone answers");
  });

  it("a reply that quotes its target keeps just the link", async () => {
    const cookie = await login();
    const a = "https://quoted.example/";
    const sub = await subscribe(a, "Quoted");
    const target = newId(), reply = newId();
    await arrive(sub, a, { id: target, md: "The original words, at some length." });
    await arrive(sub, a, { id: reply, kind: "thread", md: "Quite.", stubOf: { origin: a, id: target, version: 1 }, quotes: [{ id: target, version: 1, origin: a }] });
    const e = await entry(cookie, key(sub, reply));
    expect(e.inResponseTo).toMatchObject({ quoted: true, excerpt: null, sub, label: "“The original words, at some length.”" });
  });

  it("keeps a cited web page's url", async () => {
    const cookie = await login();
    const origin = "https://pages.example/";
    const sub = await subscribe(origin, "Pages");
    const reply = newId();
    await arrive(sub, origin, { id: reply, kind: "thread", md: "On this page.", stubOf: { url: "https://web.example/article", cited: { source: "web.example", url: "https://web.example/article", retrieved: new Date().toISOString() } } });
    expect((await entry(cookie, key(sub, reply))).inResponseTo).toEqual({ origin: null, id: null, version: null, url: "https://web.example/article", label: null, sub: null, quoted: false, excerpt: null, excerptHtml: null });
  });

  it("an entry that is not a stub carries nothing", async () => {
    const cookie = await login();
    const origin = "https://plain.example/";
    const sub = await subscribe(origin, "Plain");
    const id = newId();
    await arrive(sub, origin, { id, md: "via Kottke" });
    expect((await entry(cookie, key(sub, id))).inResponseTo).toBeUndefined();
  });
});
