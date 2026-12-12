// Session 96: superscript, subscript, highlight and task lists beyond
// CommonMark. Each survives the sanitizer that thread pages, the reader and
// preview run, since a construct the sanitizer drops vanishes from threads.
import { describe, expect, it } from "vitest";
import { sanitizeHtml } from "../src/importer/sanitize.ts";
import { plainTextFromHtml, renderMarkdown } from "../src/markdown.ts";

it("links bare domains in prose", () => {
  expect(renderMarkdown("See example.org.")).toBe('<p>See <a href="http://example.org">example.org</a>.</p>\n');
});

it.each([
  "https://example.org:8080/archive",
  "https://reader@example.org:8080/archive",
  "ftp://anonymous@ftp.example.org/pub/file.txt",
])("links the full destination of %s", (url) => {
  expect(renderMarkdown(url)).toBe(`<p><a href="${url}">${url}</a></p>\n`);
});

describe("superscript, subscript and highlight", () => {
  it("renders each form", () => {
    expect(renderMarkdown("x^2^ and H~2~O")).toBe("<p>x<sup>2</sup> and H<sub>2</sub>O</p>\n");
    expect(renderMarkdown("a ==bright== idea")).toBe("<p>a <mark>bright</mark> idea</p>\n");
  });

  it("leaves prose tildes, carets and equals signs alone", () => {
    expect(renderMarkdown("~5 or ~10 minutes")).toBe("<p>~5 or ~10 minutes</p>\n");
    expect(renderMarkdown("a == b == c")).toBe("<p>a == b == c</p>\n");
    expect(renderMarkdown("2^10 is 1024")).toBe("<p>2^10 is 1024</p>\n");
  });

  it("keeps strikethrough and math as they were", () => {
    expect(renderMarkdown("~~gone~~")).toBe("<p><s>gone</s></p>\n");
    expect(renderMarkdown("$x^2$")).toContain('<annotation encoding="application/x-tex">x^2</annotation>');
  });

  it("survives the sanitizer", async () => {
    const html = renderMarkdown("x^2^ H~2~O ==hi==");
    expect(await sanitizeHtml(html)).toBe(html);
  });
});

describe("task lists", () => {
  it("turns a leading [ ] or [x] into a box, in bullet and numbered lists", () => {
    expect(renderMarkdown("- [ ] todo\n- [x] done\n- [X] Done\n- plain")).toBe(
      '<ul>\n<li class="task"><span class="task-box">☐</span> todo</li>\n<li class="task"><span class="task-box">☑</span> done</li>\n' +
        '<li class="task"><span class="task-box">☑</span> Done</li>\n<li>plain</li>\n</ul>\n',
    );
    expect(renderMarkdown("1. [ ] one")).toBe('<ol>\n<li class="task"><span class="task-box">☐</span> one</li>\n</ol>\n');
  });

  it("keeps formatting after the box", () => {
    expect(renderMarkdown("- [x] **bold** done")).toContain('<span class="task-box">☑</span> <strong>bold</strong> done');
  });

  it("needs the marker at the start of an item's first paragraph, followed by a space", () => {
    expect(renderMarkdown("- [ ]no space")).toBe("<ul>\n<li>[ ]no space</li>\n</ul>\n");
    expect(renderMarkdown("text [ ] not a task")).toBe("<p>text [ ] not a task</p>\n");
    expect(renderMarkdown("- item\n\n  [ ] second paragraph")).not.toContain("task-box");
  });

  it("reads as boxes in plain text and survives the sanitizer", async () => {
    const html = renderMarkdown("- [ ] todo\n- [x] done");
    expect(plainTextFromHtml(html)).toBe("☐ todo ☑ done");
    expect(await sanitizeHtml(html)).toBe(html);
  });
});

describe("author-sized images (spec 0.4 §16.10, ROADMAP row 39)", () => {
  const img = "![a](https://example.org/m.png)";

  it("bakes width and height, in pixels or percent", () => {
    expect(renderMarkdown(`${img}{width=33%}`)).toBe('<p><img src="https://example.org/m.png" alt="a" width="33%"></p>\n');
    expect(renderMarkdown(`${img}{width=300 height=200} after`)).toBe('<p><img src="https://example.org/m.png" alt="a" width="300" height="200"> after</p>\n');
    expect(renderMarkdown(`${img}{ height=120 }`)).toContain('alt="a" height="120">');
  });

  it("leaves anything but the ruled form as literal text", () => {
    for (const attrs of ["{width=33em}", "{.big}", "{width=33% class=x}", "{width=1 width=2}", "{width=0}", "{width=33%height=2}", "{}"]) {
      const html = renderMarkdown(img + attrs);
      expect(html, attrs).not.toMatch(/<img[^>]* (width|height)=/);
      expect(html, attrs).toContain(attrs);
    }
    // Only immediately after the image, and never in code or plain text.
    expect(renderMarkdown(`${img} {width=33%}`)).not.toContain('width="');
    expect(renderMarkdown("text {width=33%}")).toBe("<p>text {width=33%}</p>\n");
    expect(renderMarkdown("`![a](u){width=3}`")).toBe("<p><code>![a](u){width=3}</code></p>\n");
  });

  it("survives the sanitizer", async () => {
    const html = renderMarkdown(`${img}{width=50% height=200}`);
    expect(await sanitizeHtml(html)).toBe(html);
  });
});
