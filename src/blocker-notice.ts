// The standard notice (blygger-spec docs/quote-refresh-plan.md §9.3 (b)): a
// blocked quote is replaced in the working copy by one fixed line per class,
// disclosed as generated text, and the thread republishes. The quoted words are
// dropped: keeping them would be the first place a withdrawal failed to roll
// to null (#26, §10.2).

import { attachedQuote } from "./directives.ts";
import { codeRanges, inRanges, lineOffsets } from "./code-ranges.ts";
import { DIRECTIVE_LINE } from "./grammar.ts";
import { parseComments } from "./comments.ts";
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
 * The own-line directives of `md` that a publish resolves, in document order,
 * each with the span its attached passage ends. Inert: code (§10.1, #54),
 * comments to self (publish removes them first), and a TK scope's
 * instruction. A directive in a scope's output is a real quote (decision #60)
 * and is reported as generated.
 */
function activeDirectives(md: string): ActiveDirective[] {
  const comments = parseComments(md).ranges;
  const { scopes } = parseScopes(md);
  const out: ActiveDirective[] = [];
  // The body outside every scope, and each scope's output as its own text, so a
  // passage never runs past `[/TK]`.
  const regions: { text: string; offset: number; generated: boolean; skip: (at: number) => boolean }[] = [
    { text: md, offset: 0, generated: false, skip: (at) => scopes.some((s) => at >= s.start && at < s.end) },
    ...scopes.filter((s) => s.output !== null && s.outputStart !== null).map((s) => ({ text: s.output!, offset: s.outputStart!, generated: true, skip: () => false })),
  ];
  for (const region of regions) {
    const lines = region.text.split("\n");
    const inert = codeRanges(region.text);
    const starts = lineOffsets(lines);
    for (let i = 0; i < lines.length; i++) {
      const at = region.offset + starts[i];
      if (inRanges(inert, starts[i]) || region.skip(at) || comments.some((c) => at >= c.start && at < c.end)) continue;
      const m = DIRECTIVE_LINE.exec(lines[i]);
      if (!m) continue;
      let next = attachedQuote(lines, i).next;
      // A passage stops at a scope or a comment that follows it.
      while (next > i + 1 && (region.skip(region.offset + starts[next - 1]) || comments.some((c) => region.offset + starts[next - 1] >= c.start && region.offset + starts[next - 1] < c.end))) next--;
      const last = next - 1;
      out.push({ id: m[1], start: at, end: region.offset + starts[last] + lines[last].length, generated: region.generated });
      i = last;
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * The working copy with each placed notice's directive and its attached
 * partial selection replaced by the notice: as a generated span in the
 * author's text, as plain words inside generated text (a scope cannot nest).
 * Every other byte is kept. `published` is the published version's quoted ids
 * in order (`transclusions[]`); a notice's directive is the matching
 * occurrence of its id here. Null when the working copy's quotes of a noticed
 * id do not line up with the published ones, so the blocked one cannot be told
 * apart: the thread is left for the author to edit.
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
  const edits: { start: number; end: number; text: string; scope: boolean }[] = [];
  for (const notice of notices) {
    const mine = active.filter((d) => d.id === notice.id);
    if (mine.length !== published.filter((id) => id === notice.id).length) return null;
    const d = mine[notice.occurrence];
    if (!d) return null;
    edits.push({ start: d.start, end: d.end, text: d.generated ? notice.text : `[TK]impyrt=${notice.text}[/TK]`, scope: !d.generated });
  }
  const { scopes } = parseScopes(contentMd);
  const inserted = edits.filter((e) => e.scope).map((e) => e.start).sort((a, b) => a - b)
    .map((start, k) => scopes.filter((s) => s.start < start).length + k);
  let text = contentMd;
  for (const e of edits.sort((a, b) => b.start - a.start)) text = text.slice(0, e.start) + e.text + text.slice(e.end);
  return { text, inserted };
}
