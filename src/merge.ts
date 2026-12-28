// Merge-in (spec 0.4 §16.17, decision #127). A merge copies the words of a
// pinned version into another item and says so twice, each statement an
// ordinary citation and neither of them lineage:
//
//   - `merged_from` on the absorbing version's changelog entry names the
//     pinned versions it took words from. It is written with the version and
//     never changed after, so it sits in `versions.merged_from_json`.
//   - `merged_into` on the absorbed item's withdrawal endcap names the version
//     that took them. It exists only on an endcap, so it sits on the endcap's
//     version row and goes when the item is republished.
//
// Readers show "merged into …" only when both agree. Nothing transfers:
// signals, hopper memberships and stubs stay where they were.
//
// The studio's act runs in two steps, because the author edits the merged
// text before it goes out. `mergeIntoWorkingCopy` appends the source to the
// target's working copy and records the merge as pending; the next public
// publish moves the pending list into the new version (model.ts `publish`),
// and discarding or restoring the working copy drops it. A merge can never be
// recorded on a version that did not carry the text from the working copy
// that received it.

import { resolveForkSource } from "./fork.ts";
import { flattenFork } from "./fork-flatten.ts";
import type { FetchLike } from "./importer/http.ts";
import { ItemRevisionConflict } from "./item-revision.ts";
import { namesItem, parseMergedFrom } from "./merge-refs.ts";
import type { ItemRow, MergedFrom, MergedInto } from "./types.ts";

export type MergeResult = { ok: true; item: ItemRow } | { ok: false; status: "invalid-input" | "conflict"; reason: string };

/**
 * Append a pinned version to the end of `target`'s working copy and record it
 * as a pending merge. The source is copied as a fork copies it (§5.6 rule 6,
 * #57): baked quotes flattened, generated spans re-wrapped as impyrt so the
 * disclosure survives. Merging the same item again replaces its pending entry,
 * since one version cites each source once.
 */
export async function mergeIntoWorkingCopy(
  db: D1Database,
  target: ItemRow,
  source: MergedFrom,
  ourOrigin: string,
  ourTitle: string,
  fetchFn: FetchLike,
  now: string,
  link: (origin: string, id: string) => Promise<string>,
  replacesHidden: boolean,
): Promise<MergeResult> {
  if (target.status === "withdrawn") return { ok: false, status: "conflict", reason: "a withdrawn item cannot absorb another: republish it first" };
  if (source.origin === ourOrigin && source.id === target.id) return { ok: false, status: "invalid-input", reason: "an item cannot be merged into itself" };
  const resolved = await resolveForkSource(db, source, ourOrigin, ourTitle, fetchFn, now);
  if (!resolved.ok) return { ok: false, status: "invalid-input", reason: resolved.reason.replace("can be forked", "can be merged") };
  const flat = await flattenFork(resolved.source, { origin: source.origin, link });
  const body = target.content_md.trimEnd();
  const contentMd = `${body}${body ? "\n\n" : ""}${flat.contentMd.trim()}\n`;
  const entry: MergedFrom = source.origin === ourOrigin
    ? { origin: source.origin, id: source.id, version: source.version }
    : { origin: source.origin, id: source.id, version: source.version, cited: resolved.source.cite };
  const pending = [...parseMergedFrom(target.merge_pending_json).filter((m) => !(m.origin === entry.origin && m.id === entry.id)), entry];
  const updated = await db
    // A caller who could not see a hidden working copy merged into the public version it sees, so
    // the copy it replaces takes its mark and provenance with it, as a text edit's does (Venkat,
    // session 86). `target` is then that caller's masked row, so its pending list was already none.
    .prepare(`UPDATE items SET content_md = ?, merge_pending_json = ?, dirty = 1, updated = ?, revision = revision + 1${replacesHidden ? ", private_taint = 0, tk_provenance_json = NULL, tk_records_json = NULL" : ""} WHERE id = ? AND revision = ? RETURNING *`)
    .bind(contentMd, JSON.stringify(pending), now, target.id, target.revision)
    .first<ItemRow>();
  if (!updated) throw new ItemRevisionConflict(target.id, target.revision);
  return { ok: true, item: updated };
}

/**
 * The §16.17 rule 2 check before a withdrawal says where the item went: the
 * named version is one of ours, it exists, and its changelog entry's
 * `merged_from` names this item. Null when the pointer may be written, else
 * the reason it may not. Naming the item itself needs no check of its own:
 * no version of an item names that item, since a self-merge is refused. Only
 * our own items for now: a version at another
 * origin would need its document fetched, and the studio offers the pointer
 * only after its own publish.
 */
export async function refuseMergedInto(db: D1Database, item: ItemRow, into: MergedInto, ourOrigin: string): Promise<string | null> {
  if (into.origin !== ourOrigin) return "merged into must name an item on this blyg";
  const row = await db
    .prepare("SELECT v.merged_from_json AS merged_from_json, v.kind AS kind FROM versions v WHERE v.item_id = ? AND v.version = ?")
    .bind(into.id, into.version)
    .first<{ merged_from_json: string | null; kind: string | null }>();
  if (!row) return `no v${into.version} of ${into.id} on this blyg`;
  if (!namesItem(parseMergedFrom(row.merged_from_json), ourOrigin, item.id)) return `v${into.version} of ${into.id} does not say it merged in this item`;
  return null;
}

/**
 * §16.17 rule 3 when the absorbing item is ours: it is published (not
 * withdrawn) and some entry of its changelog names the absorbed item, at
 * whatever origin that item lives. One hop, never a chain.
 */
export async function ownTargetAcknowledges(db: D1Database, targetId: string, sourceOrigin: string, sourceId: string): Promise<boolean> {
  const rows = await db
    .prepare("SELECT v.merged_from_json AS merged_from_json FROM versions v JOIN items i ON i.id = v.item_id WHERE v.item_id = ? AND i.status = 'public' AND v.merged_from_json IS NOT NULL")
    .bind(targetId)
    .all<{ merged_from_json: string }>();
  return rows.results.some((r) => namesItem(parseMergedFrom(r.merged_from_json), sourceOrigin, sourceId));
}
