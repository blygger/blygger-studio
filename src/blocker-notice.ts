// The standard notice (blygger-spec docs/quote-refresh-plan.md §9.3 (b)): a
// blocked quote is replaced in the working copy by one fixed line per class,
// disclosed as generated text, and the thread republishes. The quoted words are
// dropped: keeping them would be the first place a withdrawal failed to roll
// to null (#26, §10.2).

import { attachedQuote } from "./directives.ts";
import { codeRanges, inRanges, lineOffsets } from "./code-ranges.ts";
import { DIRECTIVE_LINE } from "./grammar.ts";
import { parseComments, type CommentRange } from "./comments.ts";
import { parseScopes } from "./tk.ts";
import type { BlockerClass } from "./blockers.ts";

/** Where the quote came from, as the notice names it. */
export interface NoticeSource { name: string; url?: string; date?: string }

/** The notice's words for one blocked quote. */
export function noticeText(cls: BlockerClass, source: NoticeSource): string {
  const from = source.url ? `[${source.name}](${source.url})` : source.name;
  const on = source.date ? ` on ${source.date}` : "";
  switch (cls) {
    case "source-withdrawn": return `A quotation from ${from} stood here; the source was withdrawn${on}.`;
    case "source-gone": return `A quotation from ${from} stood here; the source is no longer available.`;
    case "passage-removed": return `A quotation from ${from} stood here; the quoted passage was later removed from its source.`;
    case "ambiguous-source": return `A quotation from ${from} stood here; its source can no longer be told apart from another.`;
  }
}

/** One notice, for the `occurrence`-th quote of `id` (0-based, in document order) in the published version. */
export interface PlacedNotice { id: string; occurrence: number; text: string }

/** An own-line directive a publish resolves: where it and its attached passage sit, and whether it is generated text. */
interface ActiveDirective { id: string; start: number; end: number; generated: boolean }

/**
 * The working copy as publish reads it, with comments to self removed
 * (model.ts publish), and where each of its characters sits in the working
 * copy: `at[j]` is the offset of character j, `at[text.length]` the end.
 * Removal only deletes (the comment and whitespace beside it), so the text is a
 * subsequence of the working copy outside comments and the earliest match
 * finds it. Null when the comments would refuse a publish anyway.
 */
function asPublished(md: string): { text: string; at: number[]; ranges: CommentRange[] } | null {
  const { text, ranges, errors } = parseComments(md);
  if (errors.length) return null;
  const inComment = (i: number) => ranges.some((c) => i >= c.start && i < c.end);
  const at: number[] = [];
  let j = 0;
  // By UTF-16 index, as every offset here is.
  for (const i of Array.from({ length: md.length }, (_, k) => k)) {
    if (j < text.length && !inComment(i) && md[i] === text[j]) { at.push(i); j++; }
  }
  if (j !== text.length) return null;
  at.push(md.length);
  return { text, at, ranges };
}

/**
 * The own-line directives a publish resolves, in document order, each with the
 * span its attached passage ends, as offsets into the working copy. They are
 * found in the text publish reads: comments to self are gone first, so a note
 * between a directive and its passage, or on either's line, does not hide the
 * passage (found in independent review of #228). Inert: code (§10.1, #54) and a
 * TK scope's instruction. A directive in a scope's output is a real quote
 * (decision #60) and is reported as generated. A span is widened over a
 * comment that ends its last line, so the note is kept beside the notice.
 */
function activeDirectives(md: string): ActiveDirective[] | null {
  const read = asPublished(md);
  if (!read) return null;
  const { text, at, ranges } = read;
  const { scopes } = parseScopes(text);
  const found: ActiveDirective[] = [];
  // The body outside every scope, and each scope's output as its own text, so a
  // passage never runs past `[/TK]`.
  const regions: { text: string; offset: number; generated: boolean; skip: (at: number) => boolean }[] = [
    { text, offset: 0, generated: false, skip: (p) => scopes.some((s) => p >= s.start && p < s.end) },
    ...scopes.filter((s) => s.output !== null && s.outputStart !== null).map((s) => ({ text: s.output!, offset: s.outputStart!, generated: true, skip: () => false })),
  ];
  for (const region of regions) {
    const lines = region.text.split("\n");
    const inert = codeRanges(region.text);
    const starts = lineOffsets(lines);
    const outside = (j: number) => region.skip(region.offset + starts[j]);
    // Loops run over fixed ranges, so no index arithmetic can run away.
    let resume = 0;
    for (const [i, line] of lines.entries()) {
      if (i < resume) continue;
      if (inRanges(inert, starts[i]) || outside(i)) continue;
      const m = DIRECTIVE_LINE.exec(line);
      if (!m) continue;
      const next = attachedQuote(lines, i).next;
      // A passage stops at a scope that follows it: its last line is the last one outside every scope.
      const last = Array.from({ length: next - i - 1 }, (_, k) => next - 1 - k).find((j) => !outside(j)) ?? i;
      found.push({ id: m[1], start: region.offset + starts[i], end: region.offset + starts[last] + lines[last].length, generated: region.generated });
      resume = last + 1;
    }
  }
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  return found.sort((a, b) => a.start - b.start).map((d) => {
    // Back to the working copy. `end` is exclusive, so map its last character.
    const end = d.end > d.start ? at[d.end - 1] + 1 : at[d.start];
    const widened = sorted.reduce((e, c) => (c.start >= e && /^[ \t]*$/.test(md.slice(e, c.start)) ? c.end : e), end);
    return { ...d, start: at[d.start], end: widened };
  });
}

/** The comments to self inside a replaced span, kept after the notice: on a line of their own, or after a space when they followed text. */
function keptComments(md: string, start: number, end: number): string {
  return (parseComments(md).ranges)
    .filter((c) => c.start >= start && c.end <= end)
    .map((c) => (md.slice(md.lastIndexOf("\n", c.start - 1) + 1, c.start).trim() ? " " : "\n") + md.slice(c.start, c.end))
    .join("");
}

/**
 * The working copy with each placed notice's directive and its attached
 * partial selection replaced by the notice: as a generated span in the
 * author's text, as plain words inside generated text (a scope cannot nest).
 * Every other byte is kept. `published` is the published version's quoted ids
 * in order (`transclusions[]`); a notice's directive is the matching
 * occurrence of its id here. Null when the working copy's quotes of a noticed
 * id do not line up with the published ones, so the blocked one cannot be told
 * apart, or when its comments to self would refuse a publish: the thread is
 * left for the author to edit.
 */
export function withNotices(contentMd: string, notices: readonly PlacedNotice[], published: readonly string[]): string | null {
  return rewriteWithNotices(contentMd, notices, published)?.text ?? null;
}

/**
 * `withNotices`, with where its new scopes sit: `inserted` holds each new
 * notice scope's index among the result's scopes, ascending, so positional TK
 * provenance (model.ts getTkProvenance) can take a null there.
 */
export function rewriteWithNotices(contentMd: string, notices: readonly PlacedNotice[], published: readonly string[]): { text: string; inserted: number[] } | null {
  const active = activeDirectives(contentMd);
  if (!active) return null;
  const edits: { start: number; end: number; text: string; scope: boolean }[] = [];
  for (const notice of notices) {
    const mine = active.filter((d) => d.id === notice.id);
    if (mine.length !== published.filter((id) => id === notice.id).length) return null;
    const d = mine[notice.occurrence];
    if (!d) return null;
    const words = d.generated ? notice.text : `[TK]impyrt=${notice.text}[/TK]`;
    edits.push({ start: d.start, end: d.end, text: words + keptComments(contentMd, d.start, d.end), scope: !d.generated });
  }
  const { scopes } = parseScopes(contentMd);
  const inserted = edits.filter((e) => e.scope).map((e) => e.start).sort((a, b) => a - b)
    .map((start, k) => scopes.filter((s) => s.start < start).length + k);
  let text = contentMd;
  for (const e of edits.sort((a, b) => b.start - a.start)) text = text.slice(0, e.start) + e.text + text.slice(e.end);
  return { text, inserted };
}
