// The standard notice (blygger-spec docs/quote-refresh-plan.md §9.3 (b)): a
// blocked quote is replaced in the working copy by one fixed line per class,
// disclosed as generated text, and the thread republishes. The quoted words are
// dropped: keeping them would be the first place a withdrawal failed to roll
// to null (#26, §10.2).

import { attachedQuote } from "./directives.ts";
import { codeRanges, inRanges, lineOffsets } from "./code-ranges.ts";
import { DIRECTIVE_LINE } from "./grammar.ts";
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

/**
 * The working copy with each own-line directive whose id is in `notices`
 * (outside code, §10.1) replaced by that notice as a generated span, and the
 * partial selection attached to it removed. Every other line is kept as it was.
 */
export function withNotices(contentMd: string, notices: ReadonlyMap<string, string>): string {
  const lines = contentMd.split("\n");
  const inert = codeRanges(contentMd);
  const starts = lineOffsets(lines);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = inRanges(inert, starts[i]) ? null : DIRECTIVE_LINE.exec(lines[i]);
    const notice = m ? notices.get(m[1]) : undefined;
    if (notice === undefined) { out.push(lines[i]); continue; }
    out.push(`[TK]impyrt=${notice}[/TK]`);
    i = attachedQuote(lines, i).next - 1;
  }
  return out.join("\n");
}
