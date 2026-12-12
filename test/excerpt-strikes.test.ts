// Struck text in excerpts (0.80.0): flattening "Specs are for ~~insects~~
// agents" to plain text said the opposite of what was written, in the
// digest's conversations and in Blyglet's timeline (Jenna, 2026-12-12).
import { describe, expect, it } from "vitest";
import { excerptFromHtml, plainTextFromHtml, renderMarkdown } from "../src/markdown.ts";

describe("struck text in excerpts", () => {
  const html = renderMarkdown("Specs are for ~~insects~~ agents Jenna.");
  it("stays visible as ~~…~~", () => {
    expect(html).toMatch(/<(s|del)>insects<\/(s|del)>/);
    expect(excerptFromHtml(html, 200)).toBe("Specs are for ~~insects~~ agents Jenna.");
  });
  it.each([
    ["<p>a <del>b <em>c</em></del> d</p>", "a ~~b c~~ d"],
    ["<p>a <strike>b</strike> d</p>", "a ~~b~~ d"],
    ["<p>a <s> </s>d</p>", "a d"],
  ])("%j becomes %j", (input, out) => expect(excerptFromHtml(input, 200)).toBe(out));
  it("counts the marks in the length, and leaves plain text for comparisons unchanged", () => {
    expect(excerptFromHtml(html, 20)).toBe("Specs are for ~~inse…");
    expect(plainTextFromHtml(html)).toBe("Specs are for insects agents Jenna.");
  });
});
