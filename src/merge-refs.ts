// The pure half of merge-in (spec 0.4 §16.17): reading `merged_from` and
// `merged_into` as stored or received, and the acknowledgement test against a
// held changelog, origins read as identities (§12.2). No I/O: Worker-side only.

import { normalizeOrigin } from "./stub.ts";
import type { MergedFrom, MergedInto } from "./types.ts";

/**
 * A stored or received reference with the three members a merge needs, its
 * origin normalized (§12.2: one identity however a document spells it), else
 * null.
 */
function reference(raw: unknown): MergedInto | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const origin = normalizeOrigin(r.origin);
  return origin && typeof r.id === "string" && r.id && Number.isInteger(r.version) && (r.version as number) > 0
    ? { origin, id: r.id, version: r.version as number }
    : null;
}

/** JSON text as stored, or undefined when there is none or it does not parse. */
function parsed(json: string | null | undefined): unknown {
  try { return JSON.parse(json ?? ""); } catch { return undefined; }
}

/**
 * A `merged_from` list as stored or received: its valid references, each kept
 * whole with its origin normalized. Ours carry `cited` as we wrote it (§5.9);
 * a received one's other members are never read, since verification reads the
 * reference alone.
 */
export function mergedFromList(raw: unknown): MergedFrom[] {
  return Array.isArray(raw) ? raw.flatMap((entry) => {
    const ref = reference(entry);
    return ref ? [{ ...(entry as MergedFrom), ...ref }] : [];
  }) : [];
}

export const parseMergedFrom = (json: string | null | undefined): MergedFrom[] => mergedFromList(parsed(json));

/** A received `merged_into` (§16.17 rule 2): one reference, or null. */
export const mergedIntoOf = reference;

export const parseMergedInto = (json: string | null | undefined): MergedInto | null => reference(parsed(json));

/** Whether a `merged_from` list names this item (any version), as §16.17 rule 3's acknowledgement asks. */
export function namesItem(list: readonly { origin: string; id: string }[], origin: string, id: string): boolean {
  return list.some((entry) => entry.origin === origin && entry.id === id);
}

/** §16.17 rule 3 against a held copy of the absorbing item: current, and its changelog names the absorbed item. */
export function heldTargetAcknowledges(target: { state: string; changelog_json: string | null } | null, sourceOrigin: string, sourceId: string): boolean {
  const log = target?.state === "current" ? parsed(target.changelog_json) : undefined;
  return Array.isArray(log) && log.some((entry) => namesItem(mergedFromList((entry as { merged_from?: unknown } | null)?.merged_from), sourceOrigin, sourceId));
}
