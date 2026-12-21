// The bracket palette (session 28). Two things are under test here and they
// are deliberately different kinds of test:
//
//  1. `paletteTrigger` / `paletteInsert` — the pure half, compiled out of the
//     emitted script with `new Function` and called directly. This is the
//     behaviour half the house rule asks for: a markup assertion would pass
//     whether or not the palette ever fires on the right bracket form.
//  2. The panel's presence on all three composers, which is what the
//     carry-over was actually about — the picker existed and only one page
//     could reach it.
//
// The `![[` / `[[` pairing these functions implement is the client-side twin
// of DIRECTIVE_LINE and LINK_INLINE in transclusion.ts, so the cases below
// mirror that file's: own-line vs inline, and the `!` that separates them.
import { describe, expect, it } from "vitest";
import { apiJson, createAndPublish, login } from "./helpers.ts";
import { paletteTrigger as trigger, paletteInsert as insert, paletteInsertMany as insertMany, type Trigger } from "../src/palette.ts";

/** `|` marks the caret, which is how these cases are easiest to read. */
function at(withCaret: string, allowTransclude = true): Trigger {
  const caret = withCaret.indexOf("|");
  expect(caret, "the case must mark a caret").toBeGreaterThanOrEqual(0);
  return trigger(withCaret.replace("|", ""), caret, allowTransclude);
}

describe("paletteTrigger — a reference already written is edited, not picked (session 76)", () => {
  /** The caret at the first `^`, since `|` is the label separator here. */
  const caretAt = (marked: string, allowTransclude = true) =>
    trigger(marked.replace("^", ""), marked.indexOf("^"), allowTransclude);

  it("stays shut inside a closed link, quote or source", () => {
    expect(caretAt("see [[abc^def]] here")).toBeNull();
    expect(caretAt("see [[^abc]]")).toBeNull();
    expect(caretAt("![[abc^]]")).toBeNull();
    expect(caretAt("[TK]summarise ![[x^yz]] in brief[/TK]")).toBeNull();
  });

  it("stays shut in a label, closed or still being written", () => {
    expect(caretAt("see [[abc | some lab^el]] here")).toBeNull();
    expect(caretAt("![[abc | a no^te]]")).toBeNull();
    expect(caretAt("see [[abc | still typing^")).toBeNull();
    expect(caretAt("see [[abc |^")).toBeNull();
  });

  it("still opens for brackets being typed, even with a finished reference later on the line", () => {
    expect(caretAt("see [[^ and also [[abc]]")).toMatchObject({ form: "link", query: "", start: 4 });
    expect(caretAt("see [[ab^ and [[abc | label]]")).toMatchObject({ form: "link", query: "ab" });
    // A `]]` on the next line closes nothing on this one.
    expect(caretAt("see [[ab^\nnext]]")).toMatchObject({ form: "link", query: "ab" });
    expect(caretAt("![[q^")).toMatchObject({ form: "transclude", query: "q" });
  });
});

describe("paletteTrigger — which bracket form the caret is in", () => {
  it("offers the directive for `![[` alone on its line", () => {
    expect(at("![[|")).toMatchObject({ form: "transclude", query: "", start: 0 });
    expect(at("  ![[frag|")).toMatchObject({ form: "transclude", query: "frag" });
    // The insertion replaces from the line start, not from the `!`, so the
    // leading whitespace goes with it — a directive owns its whole line.
    expect(at("  ![[|")).toMatchObject({ start: 0 });
    expect(at("first line\n![[x|")).toMatchObject({ form: "transclude", start: 11 });
  });

  it("offers the link for `[[` anywhere, mid-sentence included", () => {
    expect(at("as I said in [[|")).toMatchObject({ form: "link", query: "", start: 13 });
    expect(at("[[abc|")).toMatchObject({ form: "link", query: "abc", start: 0 });
    expect(at("line one\nand [[q|")).toMatchObject({ form: "link", start: 13 });
  });

  it("never offers a link for the directive's own brackets", () => {
    // The client-side spelling of LINK_INLINE's `(?<!!)`. Without it, an
    // own-line `![[` on a page that does not allow transclusion would fall
    // through to the link form and insert `[[id]]` inside the `!`.
    expect(at("![[|", false)).toBeNull();
    expect(at("  ![[frag|", false)).toBeNull();
  });

  it("offers nothing for an inline `![[` outside a [TK] scope", () => {
    expect(at("see ![[|")).toBeNull();
    expect(at("[TK]done[=]out[/TK] then ![[|")).toBeNull();
  });

  it("offers a source for `![[` in a [TK] scope's instruction, inline or own-line (#44, #60)", () => {
    // Any item a directive may name is a source since G8, so the picker that
    // lists them is the right one; the insertion is the `![[id]]` in place.
    expect(at("[TK]summarise ![[x|")).toMatchObject({ form: "source", query: "x", start: 14 });
    expect(at("intro\n[TK]compare ![[|")).toMatchObject({ form: "source", start: 18 });
    // Own-line inside the instruction is a source too, not a quote of the thread.
    expect(at("[TK]draw on\n![[|")).toMatchObject({ form: "source", start: 12 });
    expect(at("[TK]draw on\n![[|", false)).toMatchObject({ form: "source" });
    // In the output a directive is not a source (#60), and impyrt declares none.
    expect(at("[TK]x[=]out ![[|")).toBeNull();
    expect(at("[TK]impyrt=pasted ![[|")).toBeNull();
  });

  it("inserts a source in place", () => {
    const id = "7c9wk2n4h6q1x8v0z3m5rjy2ke";
    const text = "[TK]summarise ![[fr and more[/TK]";
    const caret = "[TK]summarise ![[fr".length;
    const t = trigger(text, caret, false)!;
    expect(insert(text, caret, t, id)).toEqual({ text: `[TK]summarise ![[${id}]] and more[/TK]`, caret: `[TK]summarise ![[${id}]]`.length });
  });

  it("closes once the brackets are closed", () => {
    expect(at("[[abcdef]]|")).toBeNull();
    expect(at("![[abcdef]]|")).toBeNull();
    // A stray `]` means the author is typing something else.
    expect(at("[[ab]|")).toBeNull();
  });

  it("takes the innermost open `[[` when there are two on a line", () => {
    expect(at("[[aaa]] and [[bb|")).toMatchObject({ form: "link", query: "bb", start: 12 });
  });

  it("finds nothing when there are no brackets", () => {
    expect(at("ordinary prose|")).toBeNull();
    expect(at("one bracket [|")).toBeNull();
  });
});

describe("paletteInsert — the insertion matches the trigger", () => {
  const id = "7c9wk2n4h6q1x8v0z3m5rjy2ke";

  it("writes a directive over the whole line", () => {
    const text = "  ![[fr";
    const t = trigger(text, text.length, true)!;
    expect(insert(text, text.length, t, id)).toEqual({
      text: `![[${id}]]`,
      caret: `![[${id}]]`.length,
    });
  });

  it("writes a link in place, leaving the rest of the line alone", () => {
    const text = "as I said in [[fr and then some";
    const caret = "as I said in [[fr".length;
    const t = trigger(text, caret, false)!;
    expect(insert(text, caret, t, id)).toEqual({
      text: `as I said in [[${id}]] and then some`,
      caret: `as I said in [[${id}]]`.length,
    });
  });

  it("writes the label after the id when given one, in every form (#70)", () => {
    const line = "  ![[fr";
    expect(insert(line, line.length, trigger(line, line.length, true)!, id, "Their title").text).toBe(`![[${id} | Their title]]`);
    const text = "as I said in [[fr and then some";
    const caret = "as I said in [[fr".length;
    expect(insert(text, caret, trigger(text, caret, false)!, id, "“an excerpt”").text).toBe(
      `as I said in [[${id} | “an excerpt”]] and then some`,
    );
  });

  it("rewrites a label the grammar cannot hold, and omits an empty one", () => {
    const text = "[[fr";
    const t = trigger(text, text.length, false)!;
    expect(insert(text, text.length, t, id, "a\nb ]] c").text).toBe(`[[${id} | a b ] ] c]]`);
    expect(insert(text, text.length, t, id, "  ").text).toBe(`[[${id}]]`);
  });

  it("keeps everything before and after a multi-line insertion", () => {
    const text = "para one\n\nsee [[q\n\npara three";
    const caret = "para one\n\nsee [[q".length;
    const t = trigger(text, caret, true)!;
    expect(insert(text, caret, t, id).text).toBe(`para one\n\nsee [[${id}]]\n\npara three`);
  });
});

describe("paletteInsertMany — several picks, one per line (session 102)", () => {
  const a = "7c9wk2n4h6q1x8v0z3m5rjy2ke";
  const b = "0180khm1xmrgpsqqe65v51bp4w";
  const many = (text: string, picks: { id: string; label?: string }[], caretAt = text.length) =>
    insertMany(text, caretAt, trigger(text, caretAt, true)!, picks);

  it("puts links one per line, the first where the brackets were typed", () => {
    const out = many("see [[fo", [{ id: a }, { id: b }]);
    expect(out.text).toBe(`see [[${a}]]\n[[${b}]]`);
    expect(out.caret).toBe(out.text.length);
  });

  it("puts quotes a blank line apart, so each is its own directive line", () => {
    const out = many("intro\n\n![[fo", [{ id: a, label: "One" }, { id: b }]);
    expect(out.text).toBe(`intro\n\n![[${a} | One]]\n\n![[${b}]]`);
    for (const line of out.text.split("\n").filter((l) => l.startsWith("![[")))
      expect(trigger(line, line.length, true)).toBeNull();
  });

  it("keeps sources inside a TK instruction on the line, a space apart", () => {
    const text = "[TK]compare ![[fo";
    const out = many(text, [{ id: a }, { id: b }]);
    expect(out.text).toBe(`[TK]compare ![[${a}]] ![[${b}]]`);
  });

  it("leaves the rest of the line after the caret alone", () => {
    const text = "see [[fo and more";
    const out = many(text, [{ id: a }, { id: b }], "see [[fo".length);
    expect(out.text).toBe(`see [[${a}]]\n[[${b}]] and more`);
  });

  it("is paletteInsert for one pick", () => {
    const text = "see [[fo";
    const t = trigger(text, text.length, true)!;
    expect(insertMany(text, text.length, t, [{ id: a, label: "x" }])).toEqual(insert(text, text.length, t, a, "x"));
  });
});

describe("the candidate list pages, and says so", () => {
  // Storage is shared across this file, so every case searches for its own
  // token rather than the whole blyg — otherwise the totals drift with
  // whatever the describes above happened to publish.
  const search = (cookie: string, q: string, cursor?: string) =>
    apiJson(cookie, "GET", `/blyg/api/search?q=${q}${cursor === undefined ? "" : `&cursor=${encodeURIComponent(cursor)}`}`);

  it("caps a page at20 and returns an opaque continuation", async () => {
    const cookie = await login();
    // 23 > one page, so the old silent slice would have looked identical to
    // "that is everything".
    for (let i = 0; i < 23; i++) await createAndPublish(cookie, `pagingtoken fragment number ${i}`);

    const first = await search(cookie, "pagingtoken");
    expect(first.json.items).toHaveLength(20);
    expect(first.json.page).toEqual({ limit: 20, nextCursor: expect.any(String) });
    expect(first.json).not.toHaveProperty('total');

    const second = await search(cookie, "pagingtoken", first.json.page.nextCursor);
    expect(second.json.items).toHaveLength(3);
    expect(second.json.page.nextCursor).toBeNull();

    // The two pages partition the list — no overlap, nothing dropped.
    const ids = [...first.json.items, ...second.json.items].map((r: { id: string }) => r.id);
    expect(new Set(ids).size).toBe(23);
  });

  it('ends a one-item match with a null continuation', async () => {
    const cookie = await login();
    const id = await createAndPublish(cookie, 'pastendtoken the only one');
    const result = await search(cookie, 'pastendtoken');
    expect(result.status).toBe(200); expect(result.json.items.map((row: { id: string }) => row.id)).toEqual([id]);
    expect(result.json.page.nextCursor).toBeNull();
  });

  it('rejects every old offset form, including empty and zero', async () => {
    const cookie = await login();
    for (const offset of ['abc', '-5', '', '0']) expect((await apiJson(cookie, 'GET', `/blyg/api/search?q=junkoffsettoken&offset=${offset}`)).status).toBe(400);
  });

  it("matches a word longer than D1's 50-byte LIKE cap, case-folded, with % and _ literal", async () => {
    const cookie = await login();
    const url = "https://longsearchtoken.example/some/deeply/nested/path/to_a/100%25/page";
    await createAndPublish(cookie, `See ${url} for more.`);
    await createAndPublish(cookie, "https://longsearchtoken.example/some/deeply/nested/path/toXa/100X/page");
    const res = await search(cookie, encodeURIComponent(url.toUpperCase().replace("HTTPS", "https")));
    expect(res.status).toBe(200);
    expect(res.json.items).toHaveLength(1); expect(res.json.page.nextCursor).toBeNull();
  });

  it("returns only the matching items", async () => {
    const cookie = await login();
    await createAndPublish(cookie, "alphatoken one");
    await createAndPublish(cookie, "alphatoken two");
    await createAndPublish(cookie, "betatoken three");
    const res = await search(cookie, "alphatoken");
    expect(res.json.page.nextCursor).toBeNull();
    expect(res.json.items).toHaveLength(2);
  });


});
