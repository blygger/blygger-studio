// Excerpts as HTML (0.80.0; src/excerpt-html.ts): the poster's own words with
// their formatting, clipped with every open element closed.
import { describe, expect, it } from "vitest";
import { clipHtml, excerptHtml, headingHtml } from "../src/excerpt-html.ts";
import { renderMarkdown } from "../src/markdown.ts";

const QUOTED = '<blockquote class="blyg-transclusion" data-blyg-id="x" data-blyg-version="1" data-blyg-origin="https://other.example/"><p>Their words.</p></blockquote>';

describe("clipHtml", () => {
  it("returns text under budget unchanged", () => {
    const html = renderMarkdown("Specs are for ~~insects~~ agents, 10^6^ of them, *really*.");
    expect(clipHtml(html, 500)).toBe(html);
  });
  it("cuts at a word boundary and closes what is open", () => {
    expect(clipHtml("<p>one <em>two three four</em> five</p>", 10)).toBe("<p>one <em>two…</em></p>");
  });
  it("stops before the next block once over budget", () => {
    expect(clipHtml("<p>alpha beta</p><p>gamma</p>", 10)).toBe("<p>alpha beta</p>");
  });
  it("never cuts inside an entity", () => {
    expect(clipHtml("<p>ab &amp;&amp;&amp; cd</p>", 4)).toBe("<p>ab…</p>");
  });
  it("keeps a formula whole, then stops", () => {
    const html = renderMarkdown("Energy $E=mc^2$ and a great deal more text after it.");
    const out = clipHtml(html, 8);
    expect(out).toContain("</math>");
    expect(out).not.toContain("great deal");
    expect((out.match(/<math\b/g) ?? []).length).toBe((out.match(/<\/math>/g) ?? []).length);
  });
  it("keeps images, which cost no text", () => {
    expect(clipHtml('<p><img src="https://example.com/a.jpg" alt="a"> caption</p>', 100)).toBe('<p><img src="https://example.com/a.jpg" alt="a"> caption</p>');
  });
});

describe("excerptHtml", () => {
  it("is the poster's own words, not a block quoted from another item", () => {
    expect(excerptHtml(`${QUOTED}<p>My <em>own</em> reply.</p>`, 200)).toBe("<p>My <em>own</em> reply.</p>");
  });
  it("keeps the quote when the post is nothing but one", () => {
    expect(excerptHtml(QUOTED, 200)).toContain("Their words.");
  });
  it("keeps an image-only post", () => {
    expect(excerptHtml('<p><img src="https://example.com/a.jpg" alt="a bike"></p>', 200)).toContain("<img");
  });
  it("can leave out the leading heading, and gives it separately", () => {
    const html = renderMarkdown("# A *styled* title\n\nBody text.");
    expect(excerptHtml(html, 200, { dropHeading: true })).toBe("<p>Body text.</p>");
    expect(headingHtml(html)).toBe("A <em>styled</em> title");
  });
});
