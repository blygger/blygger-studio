// Plain-text excerpts keep what formatting means (0.80.0). Flattening HTML to
// text said other things than the post: "Specs are for ~~insects~~ agents"
// lost its strike (Jenna, 2026-12-12), 10^6^ became 106, and a thread's quoted
// block read as the poster's own words.
import { describe, expect, it } from "vitest";
import { excerptFromHtml, plainTextFromHtml, renderMarkdown } from "../src/markdown.ts";

const ex = (md: string) => excerptFromHtml(renderMarkdown(md), 200);
const QUOTED = '<blockquote class="blyg-transclusion" data-blyg-id="x" data-blyg-version="1" data-blyg-origin="https://other.example/"><p>Their words.</p></blockquote>';

describe("plain-text excerpts", () => {
  it.each([
    ["Specs are for ~~insects~~ agents Jenna.", "Specs are for ~~insects~~ agents Jenna."],
    ["Water is H~2~O and 10^6^ cells.", "Water is H~2~O and 10^6^ cells."],
    ["Energy $E=mc^2$ here.", "Energy $E=mc^2$ here."],
    ["![a red bicycle](https://example.com/b.jpg)", "[image: a red bicycle]"],
    ["![](https://example.com/b.jpg)\n\nWords.", "[image] Words."],
    ["A *really* **big** ==marked== deal.", "A really big marked deal."],
  ])("%j reads %j", (md, out) => expect(ex(md)).toBe(out));

  it.each([
    ["<p>a <del>b <em>c</em></del> d</p>", "a ~~b c~~ d"],
    ["<p>a <strike>b</strike> d</p>", "a ~~b~~ d"],
    ["<p>a <s> </s>d</p>", "a d"],
  ])("%j becomes %j", (input, out) => expect(excerptFromHtml(input, 200)).toBe(out));

  it("is the poster's own words, not a block quoted from another item", () => {
    expect(excerptFromHtml(`${QUOTED}<p>My own reply.</p>`, 200)).toBe("My own reply.");
  });
  it("keeps the quote when the post is nothing but one", () => {
    expect(excerptFromHtml(QUOTED, 200)).toBe("Their words.");
  });
  it("counts the marks in the length, and leaves plain text for comparisons unchanged", () => {
    const html = renderMarkdown("Specs are for ~~insects~~ agents Jenna.");
    expect(excerptFromHtml(html, 20)).toBe("Specs are for ~~inse…");
    expect(plainTextFromHtml(html)).toBe("Specs are for insects agents Jenna.");
  });
});
