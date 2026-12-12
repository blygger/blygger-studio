// Excerpts as HTML (0.80.0). Studio views showed a post's opening words as
// plain text, flattening its formatting: struck text read as unstruck, 10^6
// as 106, formulas twice, images not at all, and a thread's quoted block as the
// poster's own words. Plain text is needed only where the destination is plain
// text (feed and page titles, meta descriptions, the wire's frozen captions);
// a studio view is HTML. These helpers give the poster's own words as HTML,
// clipped to a budget of visible text with every open tag closed, for views
// to render and clamp with CSS.
//
// Pure string work, shared by the Worker and the browser. Input is HTML the
// studio already renders (its own renderer's output, or imported and peeked
// HTML that went through the sanitizer); nothing here makes markup safe.
import { stripTransclusionQuotes } from "./preview.ts";

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
/** Elements never cut part-way: half a formula, table or code block misreads. */
const WHOLE = new Set(["math", "table", "pre", "svg"]);
const TOKEN = /<!--[\s\S]*?-->|<\/?([a-zA-Z][\w:-]*)\b[^>]*?(\/?)>|[^<]+|</g;

/**
 * `html` clipped after about `chars` characters of visible text, at a word
 * boundary, with "…" and every open element closed. Whole elements (formulas,
 * tables, code blocks) are kept or left out entire. Text under budget comes
 * back unchanged.
 */
export function clipHtml(html: string, chars: number): string {
  let out = "";
  let seen = 0;
  const open: string[] = [];
  let wholeDepth = -1; // index in `open` of the outermost WHOLE element, or -1
  let overBudget = false;
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(html); m; m = TOKEN.exec(html)) {
    const token = m[0];
    const name = m[1]?.toLowerCase();
    if (token.startsWith("<!--")) continue;
    if (name) {
      if (token.startsWith("</")) {
        const at = open.lastIndexOf(name);
        if (at < 0) continue;
        out += open.slice(at + 1).reverse().map((n) => `</${n}>`).join("") + token;
        open.length = at;
        if (wholeDepth >= open.length) {
          wholeDepth = -1;
          if (overBudget) break;
        }
        continue;
      }
      // Spent: open nothing new (an element begun now would hold only "…").
      if ((overBudget || seen >= chars) && wholeDepth < 0) break;
      out += token;
      if (!VOID.has(name) && m[2] !== "/") {
        if (WHOLE.has(name) && wholeDepth < 0) wholeDepth = open.length;
        open.push(name);
      }
      continue;
    }
    // Text: count what a reader sees, whitespace collapsed, entities as one.
    const visible = token.replace(/&[#\w]+;/g, "x").replace(/\s+/g, " ");
    if (wholeDepth >= 0 || seen + visible.length <= chars) {
      out += token;
      seen += visible.length;
      if (seen > chars && wholeDepth >= 0) overBudget = true;
      continue;
    }
    // Cut inside this run, at a word boundary, never inside an entity.
    const room = Math.max(0, chars - seen);
    let cut = token.slice(0, room + 1);
    const space = cut.search(/\s\S*$/);
    cut = space > 0 ? cut.slice(0, space) : cut.slice(0, room);
    cut = cut.replace(/&[#\w]*$/, "");
    out += `${cut.trimEnd()}…`;
    overBudget = true;
    break;
  }
  return out + open.slice().reverse().map((n) => `</${n}>`).join("");
}

const LEADING_HEADING = /^\s*<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>/i;

/**
 * The poster's own words as HTML, clipped: blocks quoted from other items
 * removed (they are someone else's words), the leading heading too when a view
 * shows it as the title. A post that is only a quote keeps its quote.
 */
export function excerptHtml(html: string, chars: number, opts: { dropHeading?: boolean } = {}): string {
  const own = stripTransclusionQuotes(html).trim();
  const source = own.replace(/<[^>]+>/g, "").trim() || /<img\b/i.test(own) ? own : html;
  const body = opts.dropHeading ? source.replace(LEADING_HEADING, "") : source;
  return clipHtml(body.trim(), chars);
}

/** The leading heading's inner HTML, or "" when the post has none. */
export function headingHtml(html: string): string {
  const m = /^\s*<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(html);
  return m ? m[1].trim() : "";
}

/**
 * `html` flowed into one line of inline HTML, for a slot inside a link or a
 * button: block wrappers become spaces and links are unwrapped (an interactive
 * element cannot hold another). Formatting, formulas and images stay.
 */
export function inlineHtml(html: string): string {
  return html
    .replace(/<\/?(p|div|li|ul|ol|blockquote|h[1-6]|pre|table|thead|tbody|tr|td|th|figure|figcaption|hr|br)\b[^>]*>/gi, " ")
    .replace(/<a\b[^>]*>|<\/a\s*>/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}
