// TK (instructed generation) authoring grammar — tk-core-plan.md §2, decision #20
// (grammar respelled to balanced tokens §9, session 16). Studio-private: this
// grammar never reaches the wire. Publish strips every scope to its bare
// output (see stripToOutput); the wire never sees "[TK]".

import { renderMarkdown } from "./markdown.ts";
import { ID, directiveInline, directiveOwnLine } from "./grammar.ts";
import { codeRanges, inRanges } from "./code-ranges.ts";

/** `![[id]]` or `![[id | label]]` anywhere in a scope: a source ref in an instruction (id in group 1). */
const SOURCE_REF = directiveInline();

export interface TkScope {
  /** Index of the opening "[TK]" token in the source string. */
  start: number;
  /** Index just after the closing "[/TK]" token. */
  end: number;
  instruction: string;
  /** Text between "[=]" and "[/TK]"; null when the scope has not been generated yet. */
  output: string | null;
  /** Deduplicated `![[id]]` refs found anywhere in the scope (instruction or output), first-occurrence order. */
  sourceIds: string[];
  /** Index in the source string right after "[=]", i.e. where `output` begins; null when the scope has no "[=]" yet. */
  outputStart: number | null;
  /**
   * True when the scope occupies a paragraph by itself (preceded and
   * followed only by a blank line or a document edge) — renders as a
   * `<div class="blyg-tk-gen">`. False renders as an inline `<span>`.
   */
  block: boolean;
  /**
   * Set for an `impyrt` scope (decision #37, spec §5.7 rule 7): text generated
   * elsewhere and pasted in, disclosed like any generated span. Its provenance
   * is in the grammar — `sources: []`, and `model` only when the author wrote
   * one — so it never needs the positional provenance cache and survives any
   * edit that reorders scopes. Never regenerated. `named` is what the author
   * or client named in the instruction slot (decision #125): items and pages,
   * each once, in order. The server resolves them; the grammar records names only.
   */
  imported?: { model?: string; named: ImpyrtName[] };
}

/** A source an impyrt scope names: one of the blyg's items, or a web page. */
export type ImpyrtName = { id: string } | { url: string };

/**
 * `[TK]impyrt=<pasted text>[/TK]`, or `[TK]impyrt <model>=<pasted text>[/TK]`
 * when the author knows what produced it, and either may name what the text
 * drew on before the `=` (decision #125): `[TK]impyrt <model> ![[id]] [a
 * page](https://…)=<pasted text>[/TK]`. A source is read whole, so an `=` in
 * its label or address is part of it, and the first `=` after the last one ends
 * the slot; the pasted text may contain `=` freely. The model is the one word
 * before the first source, and a source in its place is a source. A word that
 * is neither leaves an ordinary scope, never generated. `[TK]impyrt…[=]…[/TK]`
 * means the same, since "impyrt" is not an instruction anyone would hand a model.
 */
const NAMED_ITEM = `!\\[\\[${ID}(?:[ \\t]*\\|(?:(?!\\]\\])[^\\n])*)?\\]\\]`;
const NAMED_PAGE = `\\[[^\\]\\n]*\\]\\(https?:\\/\\/[^\\s)]+\\)`;
const NAMED = `(?:${NAMED_ITEM}|${NAMED_PAGE})`;
const IMPYRT_HEAD = (model: string) => `impyrt(?:[ \\t]+(?!${NAMED})(${model}))?((?:[ \\t]+${NAMED})*)`;
const IMPYRT_INLINE = new RegExp(`^\\s*${IMPYRT_HEAD("[^\\s=]+")}[ \\t]*=`, "i");
const IMPYRT_INSTRUCTION = new RegExp(`^${IMPYRT_HEAD("\\S+")}$`, "i");
const NAME = new RegExp(`!\\[\\[(${ID})(?:[ \\t]*\\|(?:(?!\\]\\])[^\\n])*)?\\]\\]|\\[[^\\]\\n]*\\]\\((https?:\\/\\/[^\\s)]+)\\)`, "g");

/**
 * The impyrt scope `inside` is, if it is one: `inside` is everything between `[TK]` and
 * `[/TK]`, and `instruction` the trimmed text before `[=]` when the scope has one.
 * `outputAt` is where the inline spelling's pasted text starts in `inside`; null for `[=]`.
 */
function readImpyrt(inside: string, instruction: string | null): { imported: NonNullable<TkScope["imported"]>; outputAt: number | null } | null {
  const head = instruction === null ? IMPYRT_INLINE.exec(inside) : IMPYRT_INSTRUCTION.exec(instruction);
  if (!head) return null;
  return {
    imported: { ...(head[1] ? { model: head[1] } : {}), named: namedSources(head[2]) },
    outputAt: instruction === null ? head[0].length : null,
  };
}

/** The sources a slot names, each once, in the order of its first naming. */
function namedSources(slot: string): ImpyrtName[] {
  const named: ImpyrtName[] = [];
  for (const [, id, url] of slot.matchAll(NAME)) {
    if (!named.some((n) => ("id" in n ? n.id === id : n.url === url))) named.push(id ? { id } : { url });
  }
  return named;
}

export interface TkParseError {
  at: number;
  reason: string;
}

function extractSourceIds(scopeText: string): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const m of scopeText.matchAll(SOURCE_REF)) {
    if (!seen.has(m[1])) {
      seen.add(m[1]);
      ids.push(m[1]);
    }
  }
  return ids;
}

const OWN_LINE_DIRECTIVE = directiveOwnLine();

/**
 * Ids that sit on their own line in a scope's generated output without being
 * named by its instruction (decision #60). At publish such a line is an
 * ordinary transclusion directive — it bakes a quote and notifies the quoted
 * origin — which is right when the author put it there and a surprise when a
 * model echoed it, so publish warns rather than refuses.
 */
export function unrequestedOutputDirectives(contentMd: string): string[] {
  const { scopes } = parseScopes(contentMd);
  const found: string[] = [];
  for (const s of scopes) {
    if (s.imported || s.output === null) continue;
    for (const m of s.output.matchAll(OWN_LINE_DIRECTIVE)) {
      if (!s.sourceIds.includes(m[1]) && !found.includes(m[1])) found.push(m[1]);
    }
  }
  return found;
}

// Document edges count as blank lines even with stray whitespace or one newline
// between the scope and the edge (roadmap row 2): editors commonly end a post with "\n".
const BLANK_BEFORE = /(^\s*|\n[ \t]*\n)[ \t]*$/;
const BLANK_AFTER = /^[ \t]*(\n[ \t]*\n|\s*$)/;

function isBlockPosition(contentMd: string, start: number, end: number): boolean {
  return BLANK_BEFORE.test(contentMd.slice(0, start)) && BLANK_AFTER.test(contentMd.slice(end));
}

/**
 * TK scopes do not nest (studio#184). A whole item marked as generated is a
 * different construct (a document-level pass, on the Fable agenda); here the way
 * out is to disclose the text around the inner scope, which the editor offers.
 */
export const NESTED_SCOPE_REASON = "nested TK scopes are not supported: mark the text around the inner scope instead";

/**
 * Linear token scan for `[TK]<instruction>[=]<output>[/TK]` — no bracket
 * balancing, matching tk-core-plan.md §2.1: the scanner only looks for the
 * three literal tokens, so `![[id]]` refs are safe to write inside an
 * instruction or output. No nesting: a second "[TK]" found before the
 * enclosing scope's "[/TK]" is a parse error and the outer scope is skipped
 * (scanning resumes after its close) rather than partially recovered.
 */
export function parseScopes(contentMd: string): { scopes: TkScope[]; errors: TkParseError[] } {
  const scopes: TkScope[] = [];
  const errors: TkParseError[] = [];
  // A `[TK]` written inside code is an example of the grammar, not a scope
  // (studio#3), the same exemption the bracket grammar has (§10.1, #54).
  // Every token is looked for outside code, not only the opening one: a
  // `[TK]` or `[/TK]` quoted in code inside a scope is text, not a nested
  // scope or an early close (found publishing a changelog that quoted `[TK]`
  // inside an impyrt scope, session 45).
  const code = contentMd.includes("[TK]") ? codeRanges(contentMd) : [];
  const find = (token: string, from: number) => {
    let at = contentMd.indexOf(token, from);
    while (at !== -1 && inRanges(code, at)) at = contentMd.indexOf(token, at + token.length);
    return at;
  };
  let i = 0;
  while (true) {
    const tkIdx = find("[TK]", i);
    if (tkIdx === -1) break;
    const closeIdx = find("[/TK]", tkIdx + 4);
    if (closeIdx === -1) {
      errors.push({ at: tkIdx, reason: "unterminated scope (missing [/TK])" });
      break;
    }
    const nestedIdx = find("[TK]", tkIdx + 4);
    if (nestedIdx !== -1 && nestedIdx < closeIdx) {
      errors.push({ at: nestedIdx, reason: NESTED_SCOPE_REASON });
      i = closeIdx + 5;
      continue;
    }
    const eqIdx = find("[=]", tkIdx + 4);
    const hasEq = eqIdx !== -1 && eqIdx < closeIdx;
    const instrEnd = hasEq ? eqIdx : closeIdx;
    let instruction = contentMd.slice(tkIdx + 4, instrEnd).trim();
    let output = hasEq ? contentMd.slice(eqIdx + 3, closeIdx) : null;
    let outputStart = hasEq ? eqIdx + 3 : null;
    const impyrt = readImpyrt(contentMd.slice(tkIdx + 4, closeIdx), hasEq ? instruction : null);
    const imported = impyrt?.imported;
    if (impyrt) {
      instruction = "impyrt";
      if (impyrt.outputAt !== null) {
        outputStart = tkIdx + 4 + impyrt.outputAt;
        output = contentMd.slice(outputStart, closeIdx);
      }
    }
    const end = closeIdx + 5;
    scopes.push({
      start: tkIdx,
      end,
      instruction,
      output,
      // Sources are what the generator was fed: the instruction's directives
      // only (decision #60). A directive in the *output* is content — on its own
      // line it becomes a real quote at publish — and is a source only if the
      // instruction also names it.
      sourceIds: imported ? [] : extractSourceIds(contentMd.slice(tkIdx + 4, instrEnd)),
      outputStart,
      block: isBlockPosition(contentMd, tkIdx, end),
      ...(imported ? { imported } : {}),
    });
    i = end;
  }
  return { scopes, errors };
}

/**
 * Wrap a selection as `[TK]impyrt=…[/TK]` (decision #37): text generated by
 * another tool and pasted in, disclosed as generated with no sources declared.
 * No model is filled in — the author may add one as `[TK]impyrt <model>=…`,
 * but the studio must not invent it.
 */
export function markImported(text: string, start: number, end: number) {
  return `${text.slice(0, start)}[TK]impyrt=${text.slice(start, end)}[/TK]${text.slice(end)}`;
}

/** The scopes a selection touches, whole: one it cuts into counts. */
export function scopesWithin(text: string, start: number, end: number): TkScope[] {
  return parseScopes(text).scopes.filter((s) => s.start < end && s.end > start);
}

/**
 * `markImported` for a selection that holds scopes (studio#184): each stretch of
 * the selection outside them is wrapped on its own, and the scopes stay as they
 * are. Whitespace between them stays outside any wrapper. Offered, never applied
 * unasked: the editor asks first.
 */
export function markImportedAround(text: string, start: number, end: number): string {
  const inside = scopesWithin(text, start, end);
  // A selection that starts inside a scope starts at that scope: it is kept whole.
  const from = Math.min(start, inside[0]?.start ?? start);
  let out = "", at = from;
  const wrap = (from: number, to: number) => {
    const part = text.slice(from, to), lead = part.length - part.trimStart().length, body = part.trim();
    return body ? `${part.slice(0, lead)}[TK]impyrt=${body}[/TK]${part.slice(lead + body.length)}` : part;
  };
  for (const scope of inside) {
    if (scope.start > at) out += wrap(at, scope.start);
    out += text.slice(scope.start, scope.end);
    at = scope.end;
  }
  if (end > at) out += wrap(at, end);
  return text.slice(0, from) + out + text.slice(Math.max(end, at));
}

/** Scopes with no output yet — publishing with any of these present is a publish error (§2.4). */
export function unresolvedScopes(scopes: TkScope[]): TkScope[] {
  return scopes.filter((s) => s.output === null);
}

export interface TkPublishIssue {
  at: number;
  reason: string;
}

/** Thrown by model.publish() when the working copy isn't publish-ready: malformed grammar or an unresolved scope. */
export class TkPublishError extends Error {
  constructor(public readonly issues: TkPublishIssue[]) {
    super("TK scopes are not publish-ready");
  }
}

export interface GeneratedSpan {
  /** Offset of the output text within the *stripped* string returned alongside this span. */
  start: number;
  end: number;
  block: boolean;
  sourceIds: string[];
}

/**
 * Strip every scope down to its bare output (`[TK]…[=]` and `[/TK]`
 * removed, output text kept in place) — the wire `content_md` transform of
 * §2.4. Every scope MUST have output; check via unresolvedScopes() first.
 * Returns the generated-text spans' offsets in the *stripped* string, for
 * HTML disclosure wrapping at render time.
 */
export function stripToOutput(contentMd: string, scopes: TkScope[]): { text: string; spans: GeneratedSpan[] } {
  let out = "";
  let last = 0;
  const spans: GeneratedSpan[] = [];
  for (const s of scopes) {
    if (s.output === null) {
      throw new Error("stripToOutput: scope has no output — call unresolvedScopes() first");
    }
    out += contentMd.slice(last, s.start);
    const spanStart = out.length;
    out += s.output;
    spans.push({ start: spanStart, end: spanStart + s.output.length, block: s.block, sourceIds: s.sourceIds });
    last = s.end;
  }
  out += contentMd.slice(last);
  return { text: out, spans };
}

/**
 * Studio-preview variant of stripToOutput — never throws. An ungenerated
 * scope substitutes a visible placeholder instead of aborting, so the studio
 * preview (task 6) can show authors what publish will reject before they hit
 * publish, matching previewTransclusions's pattern for bad `![[id]]` refs.
 */
export function previewStrip(contentMd: string, scopes: TkScope[]): { text: string; spans: GeneratedSpan[] } {
  let out = "";
  let last = 0;
  const spans: GeneratedSpan[] = [];
  for (const s of scopes) {
    out += contentMd.slice(last, s.start);
    const spanStart = out.length;
    const text = s.output !== null ? s.output : `⚠ ungenerated — ${s.instruction || "(no instruction)"}`;
    out += text;
    spans.push({ start: spanStart, end: spanStart + text.length, block: s.block, sourceIds: s.sourceIds });
    last = s.end;
  }
  out += contentMd.slice(last);
  return { text: out, spans };
}

/**
 * Working-copy edit for the /generate endpoint (§5): replace one scope's
 * output with `newOutput`, inserting "[=]" first if the scope had none yet.
 * The instruction and every other scope are untouched.
 */
export function setScopeOutput(contentMd: string, scope: TkScope, newOutput: string): string {
  const closeIdx = scope.end - 5; // start of "[/TK]"
  if (scope.outputStart !== null) {
    return contentMd.slice(0, scope.outputStart) + newOutput + contentMd.slice(closeIdx);
  }
  return contentMd.slice(0, closeIdx) + "[=]" + newOutput + contentMd.slice(closeIdx);
}

// --- Publish-time HTML disclosure (§3.2) ---
//
// Block spans are rendered independently (renderMarkdown on just that span)
// and spliced back in as a <div>, so a multi-paragraph generated block never
// gets split across the surrounding document's own markdown rendering. Inline
// spans stay inside the flowing text (sentinel-wrapped, not replaced) so
// surrounding markdown constructs — emphasis, links — still parse across the
// span boundary. Both use Unicode Private Use Area sentinels: never produced
// by normal authoring or by markdown-it's own output, so a plain string
// find/replace after rendering is safe. A scope with no recorded provenance
// (hand-authored output, never generated) gets no wrapper — see model.ts.

// U+E000/E001/E002 (Private Use Area) via fromCharCode, not literal glyphs —
// avoids relying on non-ASCII source bytes surviving every tool/editor layer
// unmangled. Never produced by normal authoring or by markdown-it's output.
const BLOCK_SENTINEL = String.fromCharCode(0xe000);
const INLINE_OPEN = String.fromCharCode(0xe001);
const INLINE_CLOSE = String.fromCharCode(0xe002);
const ENCODED_INLINE = new RegExp(`${encodeURIComponent(INLINE_OPEN)}|${encodeURIComponent(INLINE_CLOSE)}`, "g");


export interface AnnotatedDocument {
  /** Ready for renderMarkdown() (fragments) or resolveTransclusions() (threads). */
  text: string;
  /** Unique per-span token -> its independently-rendered `<div class="blyg-tk-gen">` replacement. */
  blockReplacements: Map<string, string>;
  /**
   * The same tokens -> each block's markdown, so `[[id]]` inside a block can be
   * resolved over the text the author wrote rather than over its HTML, where
   * markdown has already been applied to a label (`*em*` is `<em>` by then).
   */
  blockSources: Map<string, string>;
  hasInline: boolean;
}

/**
 * Prepare stripped content_md for rendering: provenanced block spans become
 * opaque single-line placeholder tokens (alone in their own paragraph, per
 * stripToOutput's block-position guarantee); provenanced inline spans are
 * sentinel-wrapped in place; spans with no provenance are left as plain text.
 */
export function annotateGenerated(strippedMd: string, spans: GeneratedSpan[], hasProvenance: boolean[]): AnnotatedDocument {
  let out = "";
  let last = 0;
  const blockReplacements = new Map<string, string>();
  const blockSources = new Map<string, string>();
  let hasInline = false;
  spans.forEach((span, i) => {
    out += strippedMd.slice(last, span.start);
    const text = strippedMd.slice(span.start, span.end);
    if (!hasProvenance[i]) {
      out += text;
    } else if (span.block) {
      const token = `${BLOCK_SENTINEL}${i}${BLOCK_SENTINEL}`;
      blockReplacements.set(token, renderGeneratedBlock(text));
      blockSources.set(token, text);
      out += token;
    } else {
      hasInline = true;
      out += INLINE_OPEN + text + INLINE_CLOSE;
    }
    last = span.end;
  });
  out += strippedMd.slice(last);
  return { text: out, blockReplacements, blockSources, hasInline };
}

/** One generated block span rendered on its own, in its disclosure wrapper. */
export function renderGeneratedBlock(md: string): string {
  return `<div class="blyg-tk-gen">${renderMarkdown(md)}</div>`;
}

/** Splice annotateGenerated()'s placeholders/sentinels into already-rendered HTML. */
export function applyGeneratedWrappers(html: string, doc: AnnotatedDocument): string {
  let out = html;
  for (const [token, blockHtml] of doc.blockReplacements) {
    // A function replacement: a string one expands `$&`, `$'` and kin found in
    // generated text (studio#2), so the splice would not be verbatim.
    out = out.replace(`<p>${token}</p>`, () => blockHtml);
  }
  if (doc.hasInline) {
    // Inline markers can land where a <span> cannot go (studio#3): linkify takes
    // them as URL characters and percent-encodes them into an href, and an
    // image's alt text keeps them inside a tag. There the marker is dropped and
    // the generated text stays as plain text; generated[] still discloses it.
    out = out.replace(ENCODED_INLINE, "");
    out = out
      .split(/(<[^>]*>)/)
      .map((part) =>
        part.startsWith("<")
          ? part.split(INLINE_OPEN).join("").split(INLINE_CLOSE).join("")
          : part.split(INLINE_OPEN).join('<span class="blyg-tk-gen">').split(INLINE_CLOSE).join("</span>"),
      )
      .join("");
  }
  return out;
}
