// Which generation record belongs to which TK scope (studio#226). A record is
// written by /generate for one scope; the author then edits the text freely, so
// a record is found again by what its scope says, never by where it stands. This
// file is the one place that decides it: every write of a working copy goes
// through `realign` or `withGenerated`, which keep the positional column aligned
// for every reader.

import { parseScopes, type TkScope } from "./tk.ts";
import type { ItemRow, ScopeProvenance } from "./types.ts";

/** A scope as it stood, and the record of its generation; `p` null for words the author wrote. */
interface RecordedScope { i: string; o: string | null; p: ScopeProvenance | null }

interface Records {
  /** Every scope of the last working copy that could be read, in order. */
  scopes: RecordedScope[];
  /** Records whose scope is not in that copy: cut, or hidden by half-typed grammar. Newest last. */
  kept: RecordedScope[];
}

/** Scopes cut and not yet pasted back are few; the oldest go first. */
const MAX_KEPT = 50;

/** Alike enough to be one text under edit: the share of the longer that a common start and end cover. */
const SIMILAR = 0.5;

type Held = Pick<ItemRow, "content_md" | "tk_provenance_json" | "tk_records_json">;

const shown = (scope: TkScope): RecordedScope => ({ i: scope.instruction, o: scope.output?.trim() ?? null, p: null });
const worded = (o: string | null): o is string => o !== null && o !== "";

/** Each scope's record, in scope order: the column every write keeps aligned to the text. */
export function storedPositions(item: Pick<ItemRow, "tk_provenance_json">): (ScopeProvenance | null)[] {
  if (!item.tk_provenance_json) return [];
  try {
    const parsed = JSON.parse(item.tk_provenance_json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function storedRecords(item: Held): Records | null {
  // Only realign and withGenerated write this column. One that cannot be read
  // falls back to the positions, so it never blocks a save.
  if (item.tk_records_json) {
    try {
      const parsed = JSON.parse(item.tk_records_json) as Records;
      if (Array.isArray(parsed?.scopes) && Array.isArray(parsed?.kept)) return parsed;
    } catch { /* read by position below */ }
  }
  // A copy from before migration 0073, or one just restored: its records stand by position.
  const positions = storedPositions(item);
  if (!positions.some(Boolean)) return null;
  const { scopes, errors } = parseScopes(item.content_md);
  if (errors.length) return null;
  return { scopes: scopes.map((s, n) => ({ ...shown(s), p: s.imported ? null : positions[n] ?? null })), kept: [] };
}

/** How much of the longer text a common start and end cover, 0 to 1. */
function likeness(a: string, b: string): number {
  const longer = Math.max(a.length, b.length), shorter = Math.min(a.length, b.length);
  if (!shorter) return 0;
  // Counted over a fixed range, never a loop on a condition: no single change can make it endless.
  const run = (match: (k: number) => boolean) => Array.from({ length: shorter + 1 }, (_, k) => k).find((k) => k === shorter || !match(k))!;
  const head = run((k) => a[k] === b[k]);
  const tail = run((k) => k < shorter - head && a[a.length - 1 - k] === b[b.length - 1 - k]);
  return (head + tail) / longer;
}

/**
 * Give each scope of `text` the record of the scope it was, or none. Null when
 * the grammar cannot be read: a half-typed scope says nothing about the others,
 * so nothing moves until it can. In order:
 *
 * 1. the same instruction and output as a generated scope: it, or a copy of it;
 * 2. the same output as a record kept aside (pasted back, or undone);
 * 3. the best pair left, each record to one scope: the same instruction and output
 *    first, then the same output, the same instruction, or an output alike. Scopes
 *    the author wrote compete here, so they keep their own lack of a record.
 *
 * A scope none of these finds has no record. A scope with no output has none either:
 * the words the record is about are gone.
 */
function assign(records: Records, text: string): Records | null {
  const { scopes, errors } = parseScopes(text);
  if (errors.length) return null;
  const now = scopes.map(shown), was = records.scopes, kept = [...records.kept];
  const from: (RecordedScope | undefined)[] = now.map(() => undefined);
  const used = new Set<RecordedScope>();
  const open = (n: number) => !scopes[n].imported && !from[n];
  const same = (a: RecordedScope, b: RecordedScope) => a.i === b.i && a.o === b.o;

  now.forEach((scope, n) => {
    if (!open(n) || !worded(scope.o)) return;
    const copied = was.find((w) => w.p && same(w, scope));
    if (copied) { from[n] = copied; used.add(copied); return; }
    const at = kept.map((k) => k.o).lastIndexOf(scope.o);
    if (at !== -1) from[n] = kept.splice(at, 1)[0];
  });
  const pairs = now.flatMap((scope, n) => open(n) ? was.filter((w) => !used.has(w)).map((w) => {
    const alike = likeness(scope.o ?? "", w.o ?? "");
    const output = worded(scope.o) && scope.o === w.o, instruction = scope.i !== "" && scope.i === w.i;
    return { n, w, score: (output ? 4 : 0) + (instruction ? 2 : 0) + alike, ok: output || instruction || alike >= SIMILAR };
  }) : []).filter((pair) => pair.ok).sort((a, b) => b.score - a.score);
  for (const { n, w } of pairs) {
    if (from[n] || used.has(w)) continue;
    from[n] = w;
    used.add(w);
  }

  const next = now.map((scope, n) => ({ ...scope, p: worded(scope.o) ? from[n]?.p ?? null : null }));
  // A record no scope carries waits for its words to come back.
  for (const w of was) if (w.p && !next.some((s, n) => from[n] === w && s.p)) kept.push(w);
  return { scopes: next, kept: kept.slice(-MAX_KEPT) };
}

/** The two columns a working copy stores its records in, aligned to its text. */
export interface StoredRecords { provenance: string | null; records: string | null }

function store(records: Records): StoredRecords {
  const recorded = records.kept.length > 0 || records.scopes.some((s) => s.p);
  return {
    provenance: recorded ? JSON.stringify(records.scopes.map((s) => s.p)) : null,
    records: recorded ? JSON.stringify(records) : null,
  };
}

/** The records to store when `text` replaces the working copy of `item`; null when nothing changes. */
export function realign(item: Held, text: string): StoredRecords | null {
  const records = storedRecords(item);
  // No records, but a positional column of empty slots (a restored version
  // whose scopes carried none): the slots belong to the old text, so a save
  // that can be read clears them. One that can't be read moves nothing.
  if (!records) {
    const empty = !!item.tk_provenance_json && item.tk_provenance_json !== "[]" && !storedPositions(item).some(Boolean);
    if (!empty || parseScopes(text).errors.length) return null;
    return { provenance: null, records: null };
  }
  const next = assign(records, text);
  return next ? store(next) : { provenance: item.tk_provenance_json, records: JSON.stringify(records) };
}

/** The records after scope `n` of the working copy is generated as `output`. */
export function withGenerated(item: Held, n: number, output: string, p: ScopeProvenance): StoredRecords {
  const held = storedRecords(item) ?? { scopes: [], kept: [] };
  const records = assign(held, item.content_md)!;
  records.scopes[n] = { i: records.scopes[n].i, o: output.trim(), p };
  return store(records);
}
