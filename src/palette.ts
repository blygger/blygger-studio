import { labelText } from "./grammar.ts";

export type Trigger = { form: "transclude" | "link" | "source"; query: string; start: number } | null;

/**
 * Whether the caret sits in an open `[TK]` scope's instruction: after its
 * `[TK]`, before any `[=]` or `[/TK]`. Sources come from the instruction only
 * (decision #60), and an impyrt scope declares none.
 */
function inTkInstruction(text: string, caret: number): boolean {
  var before = text.slice(0, caret);
  var open = before.lastIndexOf("[TK]");
  if (open < 0) return false;
  var tail = before.slice(open + 4);
  return tail.indexOf("[=]") < 0 && tail.indexOf("[/TK]") < 0 && !/^\s*impyrt\b/.test(tail);
}
/**
 * Whether the brackets the caret is in are already written: being edited, not typed.
 * They are when a `]]` closes them later on the line, before any new `[[`, or when the
 * caret is past the label's `|` (#70), where the author is writing words, not choosing
 * an item. Clicking into a finished `[[id | label]]` used to reopen the picker and,
 * on a touch screen, take the keyboard (Venkat, session 76).
 */
function written(text: string, caret: number, query: string): boolean {
  if (query.indexOf("|") >= 0) return true;
  var lineEnd = text.indexOf("\n", caret);
  var rest = text.slice(caret, lineEnd < 0 ? text.length : lineEnd);
  var close = rest.indexOf("]]");
  var reopen = rest.indexOf("[[");
  return close >= 0 && (reopen < 0 || close < reopen);
}

export function paletteTrigger(text: string, caret: number, allowTransclude: boolean): Trigger {
  var found = bracketAt(text, caret, allowTransclude);
  return found && written(text, caret, found.query) ? null : found;
}

function bracketAt(text: string, caret: number, allowTransclude: boolean): Trigger {
  var lineStart = text.lastIndexOf("\n", caret - 1) + 1;
  var prefix = text.slice(lineStart, caret);
  var i = 0;
  while (i < prefix.length && (prefix.charAt(i) === " " || prefix.charAt(i) === "\t")) i++;
  // Own-line `![[` — the directive. Checked first: it is the narrower form,
  // and its own `[[` would otherwise be rejected by the `!` guard below. Not
  // inside a scope's instruction, where even an own-line `![[` is a source.
  if (allowTransclude && prefix.slice(i, i + 3) === "![[" && prefix.indexOf("]", i + 3) < 0 && !inTkInstruction(text, caret)) {
    return { form: "transclude", query: prefix.slice(i + 3), start: lineStart };
  }
  var open = prefix.lastIndexOf("[[");
  if (open < 0) return null;
  // A closed `[[id]]` is finished, not being typed.
  if (prefix.indexOf("]", open + 2) >= 0) return null;
  // The `(?<!!)` lookbehind of LINK_INLINE: this is the directive's brackets,
  // or an inline `![[` TK source ref, neither of which takes a link insertion.
  // Inside a scope's instruction it is a source ref (any item a directive may
  // name, since #44), inserted in place; anywhere else, nothing.
  if (open > 0 && prefix.charAt(open - 1) === "!") {
    if (!inTkInstruction(text, caret)) return null;
    return { form: "source", query: prefix.slice(open + 2), start: lineStart + open - 1 };
  }
  return { form: "link", query: prefix.slice(open + 2), start: lineStart + open };
}

/**
 * The picked id spliced in, with the caret left after the closing brackets.
 * With a label (decision #70) every form is written long, `[[id | label]]`:
 * on a link it is the anchor text readers get, on a quote or a source a note
 * that keeps the source readable for the author. The picker passes the text
 * the link would have shown anyway, so nothing changes until it is edited.
 */
export function paletteInsert(text: string, caret: number, trigger: NonNullable<Trigger>, id: string, label?: string) {
  return paletteInsertMany(text, caret, trigger, [{ id: id, label: label }]);
}

/**
 * Several picked items, in the order picked, each on its own line: the first
 * where the brackets were typed, the rest on new lines after it. Quotes are
 * also a blank line apart, so each stays its own block and the next line
 * written can't run into one. A source sits inside a [TK] instruction, which
 * is prose, so sources stay on the line, a space apart.
 */
export function paletteInsertMany(text: string, caret: number, trigger: NonNullable<Trigger>, picks: { id: string; label?: string }[]) {
  var before = text.slice(0, trigger.start);
  var after = text.slice(caret);
  var open = trigger.form === "link" ? "[[" : "![[";
  var gap = trigger.form === "source" ? " " : trigger.form === "transclude" ? "\n\n" : "\n";
  var insertion = picks
    .map(function (pick) {
      var l = pick.label === undefined ? "" : labelText(pick.label);
      return open + pick.id + (l ? " | " + l : "") + "]]";
    })
    .join(gap);
  return { text: before + insertion + after, caret: (before + insertion).length };
}
