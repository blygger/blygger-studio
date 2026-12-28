// D1 access for the subscribe side (migration 0004) — the importer-side
// counterpart to ../model.ts, which owns the publish side's items/versions.

import { queueImportedChange } from "../background-model.ts";
import { settleImportedBackground, type HeldVersion } from "../background.ts";
import { syncImportedMentions } from "./mention-index.ts";
import type { Surface } from "../surface.ts";
import type { SyndicationEntry } from "../syndication.ts";
import type { HopperItemRow, HopperRow, ImportedItemRow, MergedInto, SignalRow, SubscriptionRow } from "../types.ts";
import { OWN_SUBSCRIPTION } from "../own-subscription.ts";
import { newId, nowIso, toIsoUtc } from "../util.ts";
import type { LocalState, TransitionEffect } from "./transition.ts";

const FLAG_LOG_CAP = 20;

export async function createSubscription(
  db: D1Database,
  row: { kind: "blyg" | "rss"; origin: string; feedUrl: string; title: string; titleAuto?: boolean; surface?: Surface | null; hopperFeed?: string },
): Promise<SubscriptionRow> {
  const id = newId();
  const created = nowIso();
  await db
    .prepare(
      "INSERT INTO subscriptions (id, kind, origin, feed_url, title, status, fail_count, in_blogroll, flags, created, title_auto, surface, hopper_feed) VALUES (?, ?, ?, ?, ?, 'active', 0, 0, '[]', ?, ?, ?, ?)",
    )
    .bind(id, row.kind, row.origin, row.feedUrl, row.title, created, row.titleAuto === false ? 0 : 1, row.surface ? JSON.stringify(row.surface) : null, row.hopperFeed ?? null)
    .run();
  return (await getSubscription(db, id))!;
}

/**
 * The subscription to one hopper: identity is the pair
 * (identity origin, hopper feed's resolved absolute URL), unique by
 * migration 0038 (spec 0.4 §16.12 rule 5). A plain L0
 * subscription already polling that feed URL is the same source too.
 */
export async function findHopperSubscription(db: D1Database, origin: string, hopperFeed: string): Promise<SubscriptionRow | null> {
  return db
    .prepare("SELECT * FROM subscriptions WHERE (origin = ? AND hopper_feed = ?) OR (hopper_feed IS NULL AND feed_url = ?) LIMIT 1")
    .bind(origin, hopperFeed, hopperFeed)
    .first<SubscriptionRow>();
}

/**
 * An existing subscription to the same source: same origin, or the same feed
 * reached another way. A hopper subscription to the same origin is a list at
 * it, not the blyg (§12.2), so it never blocks one.
 */
export async function findSubscription(db: D1Database, origin: string, feedUrl: string): Promise<SubscriptionRow | null> {
  return db
    .prepare("SELECT * FROM subscriptions WHERE hopper_feed IS NULL AND (origin = ? OR feed_url = ? OR origin = ?) LIMIT 1")
    .bind(origin, feedUrl, feedUrl)
    .first<SubscriptionRow>();
}

/**
 * Record where a subscription's surface lives, re-read from its manifest
 * (§6.1). The feed URL moves with it: the manifest's `feed` is authoritative.
 */
export async function updateSurface(db: D1Database, id: string, surface: Surface | null, feedUrl: string): Promise<void> {
  await db
    .prepare("UPDATE subscriptions SET surface = ?, feed_url = ? WHERE id = ?")
    .bind(surface ? JSON.stringify(surface) : null, feedUrl, id)
    .run();
}

export async function getSubscription(db: D1Database, id: string): Promise<SubscriptionRow | null> {
  return db.prepare("SELECT * FROM subscriptions WHERE id = ?").bind(id).first<SubscriptionRow>();
}

export async function listSubscriptions(db: D1Database): Promise<SubscriptionRow[]> {
  return (await db.prepare("SELECT * FROM subscriptions ORDER BY created ASC").all<SubscriptionRow>()).results;
}

/**
 * Subscriptions flagged for the public blogroll (§2.2), active only. Never a
 * hopper subscription: the blogroll lists blygs and feeds one follows, and a
 * hopper is a list at a blyg, not a second outline for it (§16.12 rule 5).
 */
export async function listBlogrollSubscriptions(db: D1Database): Promise<SubscriptionRow[]> {
  return (
    await db
      .prepare("SELECT * FROM subscriptions WHERE in_blogroll = 1 AND status != 'paused' AND hopper_feed IS NULL ORDER BY title ASC")
      .all<SubscriptionRow>()
  ).results;
}

/**
 * The statements that remove a subscription and everything keyed by it:
 * imports, hopper memberships, signals and read state — local data only,
 * nothing was ever re-emitted publicly (§4.1). Unsubscribing first copies the
 * owner's marks to the trash (trash.ts) in the same batch.
 */
export function subscriptionCascade(db: D1Database, id: string): D1PreparedStatement[] {
  return [
    db.prepare("DELETE FROM hopper_items WHERE subscription_id = ?").bind(id),
    db.prepare("DELETE FROM signals WHERE subscription_id = ?").bind(id),
    db.prepare("DELETE FROM imported_mentions WHERE subscription_id = ?").bind(id),
    db.prepare("DELETE FROM imported_items WHERE subscription_id = ?").bind(id),
    db.prepare("DELETE FROM read_state WHERE subscription_id = ?").bind(id),
    db.prepare("DELETE FROM subscriptions WHERE id = ?").bind(id),
  ];
}

/** Deletes a subscription outright, without the trash: the orphan sweep's cascade. */
export async function deleteSubscription(db: D1Database, id: string): Promise<void> {
  await db.batch(subscriptionCascade(db, id));
}

/**
 * The orphan sweep (ROADMAP row 147, studio#171): imported rows whose
 * subscription no longer exists. Unsubscribing cascades (above), but older
 * builds left rows behind (venkateshrao held 431 from three 2026-09-28
 * subscriptions), and the reading queries can only skip them. Each orphaned id
 * gets the same cascade an unsubscribe runs, a few ids per daily tick. The
 * owner's own items in hoppers use OWN_SUBSCRIPTION, which has no row by
 * design, so it is never an orphan.
 */
export async function sweepOrphanedImports(db: D1Database, limit = 25): Promise<string[]> {
  const gone = (table: string) => `SELECT subscription_id AS id FROM ${table} t WHERE t.subscription_id <> ? AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.id = t.subscription_id)`;
  const tables = ["imported_items", "hopper_items", "signals", "imported_mentions"];
  const ids = (
    await db
      .prepare(`${tables.map(gone).join(" UNION ")} LIMIT ?`)
      .bind(...tables.map(() => OWN_SUBSCRIPTION), limit)
      .all<{ id: string }>()
  ).results.map((row) => row.id);
  for (const id of ids) await deleteSubscription(db, id);
  return ids;
}

export async function setSubscriptionStatus(db: D1Database, id: string, status: "active" | "paused" | "degraded"): Promise<void> {
  await db.prepare("UPDATE subscriptions SET status = ? WHERE id = ?").bind(status, id).run();
}

export async function setBlogrollFlag(db: D1Database, id: string, inBlogroll: boolean): Promise<void> {
  await db.prepare("UPDATE subscriptions SET in_blogroll = ? WHERE id = ?").bind(inBlogroll ? 1 : 0, id).run();
}

/**
 * The source's current name, from its manifest or feed: applied only while the
 * subscription follows its source (title_auto = 1), never over the owner's own.
 */
export async function refreshSourceTitle(db: D1Database, id: string, title: string | undefined): Promise<void> {
  const name = title?.trim().slice(0, 200);
  if (!name) return;
  await db.prepare("UPDATE subscriptions SET title = ? WHERE id = ? AND title_auto = 1 AND title <> ?").bind(name, id, name).run();
}

/** A successful poll (including 304): resets failure state, un-degrades. */
export async function recordPollSuccess(
  db: D1Database,
  id: string,
  patch: { etag?: string | null; lastModified?: string | null; newestGuid?: string | null },
): Promise<void> {
  await db
    .prepare(
      "UPDATE subscriptions SET last_poll_at = ?, etag = ?, last_modified = ?, newest_guid = COALESCE(?, newest_guid), fail_count = 0, status = CASE WHEN status = 'degraded' THEN 'active' ELSE status END WHERE id = ?",
    )
    .bind(nowIso(), patch.etag ?? null, patch.lastModified ?? null, patch.newestGuid ?? null, id)
    .run();
}

/**
 * A failed poll (network/HTTP error): exponential backoff is the scheduler's
 * job (computed from fail_count + last_poll_at, §3.2) — this just advances
 * the counter and, past DEGRADE_THRESHOLD, marks the subscription degraded.
 * Never touches imported_items.
 */
export const DEGRADE_THRESHOLD = 5;

export async function recordPollFailure(db: D1Database, id: string): Promise<number> {
  const row = await db.prepare("UPDATE subscriptions SET last_poll_at = ?, fail_count = fail_count + 1 WHERE id = ? RETURNING fail_count")
    .bind(nowIso(), id)
    .first<{ fail_count: number }>();
  const failCount = row?.fail_count ?? 1;
  if (failCount >= DEGRADE_THRESHOLD) await setSubscriptionStatus(db, id, "degraded");
  return failCount;
}

export async function recordIndexSync(db: D1Database, id: string): Promise<void> {
  await db.prepare("UPDATE subscriptions SET last_index_sync_at = ? WHERE id = ?").bind(nowIso(), id).run();
}

export interface FlagEntry {
  type: string;
  at: string;
  detail?: string;
}

/** Append a discrepancy-log entry (subs UI, §4.2), deduping immediate repeats and capping log length. */
export async function appendFlag(db: D1Database, id: string, type: string, detail?: string): Promise<void> {
  const sub = await getSubscription(db, id);
  if (!sub) return;
  let flags: FlagEntry[];
  try {
    flags = JSON.parse(sub.flags);
    if (!Array.isArray(flags)) flags = [];
  } catch {
    flags = [];
  }
  const last = flags[flags.length - 1];
  if (last && last.type === type && last.detail === detail) return;
  flags.push({ type, at: nowIso(), detail });
  if (flags.length > FLAG_LOG_CAP) flags = flags.slice(flags.length - FLAG_LOG_CAP);
  await db.prepare("UPDATE subscriptions SET flags = ? WHERE id = ?").bind(JSON.stringify(flags), id).run();
}

export async function getImportedItem(db: D1Database, subscriptionId: string, remoteId: string): Promise<ImportedItemRow | null> {
  return db
    .prepare("SELECT * FROM imported_items WHERE subscription_id = ? AND remote_id = ?")
    .bind(subscriptionId, remoteId)
    .first<ImportedItemRow>();
}

export async function listImportedItems(db: D1Database, subscriptionId: string): Promise<ImportedItemRow[]> {
  return (
    await db
      .prepare("SELECT * FROM imported_items WHERE subscription_id = ? ORDER BY observed_at DESC")
      .bind(subscriptionId)
      .all<ImportedItemRow>()
  ).results;
}

/** Every import across every subscription — the merged reading feed's raw material (§3.6). */
export async function listAllImportedItems(db: D1Database): Promise<ImportedItemRow[]> {
  return (await db.prepare("SELECT * FROM imported_items ORDER BY observed_at DESC").all<ImportedItemRow>()).results;
}

/** Local reconciliation state for one remote item, as the pure transition() function expects it. */
export function toLocalState(row: ImportedItemRow | null): LocalState {
  if (!row) return { status: "absent" };
  return row.state === "tombstone" ? { status: "tombstone", version: row.version } : { status: "current", version: row.version };
}

/**
 * Apply a transition() effect to imported_items. `retainPinnedVersion`
 * (task 10, §3.4) overrides a plain rollup-null's content wipe when the
 * withdrawn version is confirmed pinned on the origin — the caller does
 * that pin check itself (a separate fetch) before calling this.
 */
/** Lineage members are stored verbatim (studio#12): readers render them, nothing here interprets them. */
const lineage = (v: Record<string, unknown> | undefined) => (v ? JSON.stringify(v) : null);
/** `generated` likewise (migration 0027): disclosure the reading view and the imports API pass on as published. */
const generatedJson = (v: unknown[] | undefined) => (v?.length ? JSON.stringify(v) : null);
/** `links` likewise (migration 0048, §10.3a): what Background folds a placeholder by. */
const linksJson = (v: unknown[] | undefined) => (v?.length ? JSON.stringify(v) : null);

/** A held item's §16.14 member (migration 0049); unchanged values write nothing. */
export async function storeImportedSyndication(db: D1Database, subscriptionId: string, remoteId: string, entries: SyndicationEntry[] | null): Promise<void> {
  const json = entries ? JSON.stringify(entries) : null;
  await db.prepare("UPDATE imported_items SET syndication_json = ? WHERE subscription_id = ? AND remote_id = ? AND syndication_json IS NOT ?")
    .bind(json, subscriptionId, remoteId, json).run();
}

export async function applyEffect(
  db: D1Database,
  subscriptionId: string,
  remoteId: string,
  effect: TransitionEffect,
  observedAt: string,
  opts: { l0?: boolean; retainPinnedVersion?: number } = {},
): Promise<void> {
  // What was held, read before the write replaces it: Background measures a version against it.
  const held = "doc" in effect && !opts.l0 && effect.type !== "import"
    ? await db.prepare("SELECT content_hash AS hash, transclusions_json AS quotes, links_json AS links, content_md AS contentMd, content_html AS contentHtml, version FROM imported_items WHERE subscription_id = ? AND remote_id = ?")
      .bind(subscriptionId, remoteId).first<HeldVersion>()
    : null;
  await writeEffect(db, subscriptionId, remoteId, effect, observedAt, opts);
  if (opts.l0) return;
  if ("doc" in effect) {
    // Studio-private bookkeeping (background-plan.md §2): never fails an import.
    await settleImportedBackground(db, subscriptionId, remoteId, effect.doc, held, observedAt).catch((e) => console.error("background reasons not settled", e));
    // 4b: a change the measured rules left open waits for the classifier, opt-in (src/background-model.ts).
    if (held?.contentMd) {
      const settled = await db.prepare("SELECT bg_reasons FROM imported_items WHERE subscription_id = ? AND remote_id = ?").bind(subscriptionId, remoteId).first<{ bg_reasons: string | null }>();
      await queueImportedChange(db, subscriptionId, remoteId, effect.doc, held, JSON.parse(settled?.bg_reasons ?? "[]") as string[], observedAt)
        .catch((e) => console.error("change not queued for the classifier", e));
    }
  }
  if ("doc" in effect) await syncImportedMentions(db, subscriptionId, remoteId, effect.doc.content_html);
  else if (effect.type === "record-tombstone" || effect.type === "rollup-null") await syncImportedMentions(db, subscriptionId, remoteId, null);
}

/** §16.17 rule 2: an endcap's pointer as stored, or NULL. */
const mergedIntoJson = (into: MergedInto | undefined): string | null => (into ? JSON.stringify(into) : null);

async function writeEffect(
  db: D1Database,
  subscriptionId: string,
  remoteId: string,
  effect: TransitionEffect,
  observedAt: string,
  opts: { l0?: boolean; retainPinnedVersion?: number },
): Promise<void> {
  // Store foreign dates in UTC so SQL pages and Reading's display clamp agree.
  // Observation times come from our clock; adopt-stealth keeps stored dates.
  const l0 = opts.l0 ? 1 : 0;
  switch (effect.type) {
    case "import": {
      const d = effect.doc;
      await db
        .prepare(
          `INSERT INTO imported_items
           (subscription_id, remote_id, kind, state, version, created, updated, observed_at, content_md, content_html, content_hash, author_json, media_json, transclusions_json, l0, pinned_version_retained, page, stub_of_json, forked_from_json, generated_json, links_json)
           VALUES (?, ?, ?, 'current', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
        )
        .bind(
          subscriptionId, remoteId, d.kind, d.version, toIsoUtc(d.created) ?? null, toIsoUtc(d.updated) ?? null, observedAt,
          d.content_md, d.content_html, d.content_hash,
          JSON.stringify(d.author ?? null), JSON.stringify(d.media ?? []),
          d.transclusions ? JSON.stringify(d.transclusions) : null, l0,
          d.page ?? null, lineage(d.stub_of), lineage(d.forked_from), generatedJson(d.generated), linksJson(d.links),
        )
        .run();
      return;
    }
    case "record-tombstone": {
      // Authored kind is unknowable from a withdrawal endcap alone (§9 carries
      // no memory of it) when this is the first time we've ever seen the
      // item — 'fragment' is a harmless display default; content is empty
      // either way, and a later return (reimport) corrects it for real.
      await db
        .prepare(
          `INSERT INTO imported_items
           (subscription_id, remote_id, kind, state, version, created, updated, observed_at, content_md, content_html, content_hash, author_json, media_json, transclusions_json, l0, pinned_version_retained, merged_into_json)
           VALUES (?, ?, 'fragment', 'tombstone', ?, NULL, ?, ?, '', '', NULL, NULL, NULL, NULL, ?, NULL, ?)
           ON CONFLICT (subscription_id, remote_id) DO UPDATE SET
             state = 'tombstone', version = excluded.version, updated = excluded.updated, observed_at = excluded.observed_at,
             content_md = '', content_html = '', content_hash = NULL, author_json = NULL, media_json = NULL, transclusions_json = NULL,
             pinned_version_retained = NULL, stub_of_json = NULL, forked_from_json = NULL, generated_json = NULL, links_json = NULL,
             merged_into_json = excluded.merged_into_json`,
        )
        .bind(subscriptionId, remoteId, effect.version, toIsoUtc(effect.updated) ?? null, observedAt, l0, mergedIntoJson(effect.mergedInto))
        .run();
      return;
    }
    case "update": {
      const d = effect.doc;
      await db
        .prepare(
          `UPDATE imported_items SET kind = ?, version = ?, updated = ?, observed_at = ?,
           content_md = ?, content_html = ?, content_hash = ?, author_json = ?, media_json = ?, transclusions_json = ?,
           page = COALESCE(?, page), stub_of_json = ?, forked_from_json = ?, generated_json = ?, links_json = ?
           WHERE subscription_id = ? AND remote_id = ?`,
        )
        .bind(
          d.kind, d.version, toIsoUtc(d.updated) ?? null, observedAt,
          d.content_md, d.content_html, d.content_hash,
          JSON.stringify(d.author ?? null), JSON.stringify(d.media ?? []),
          d.transclusions ? JSON.stringify(d.transclusions) : null,
          d.page ?? null, lineage(d.stub_of), lineage(d.forked_from), generatedJson(d.generated), linksJson(d.links),
          subscriptionId, remoteId,
        )
        .run();
      return;
    }
    case "rollup-null": {
      if (opts.retainPinnedVersion !== undefined) {
        await db
          .prepare(
            "UPDATE imported_items SET state = 'tombstone', version = ?, updated = ?, observed_at = ?, pinned_version_retained = ?, merged_into_json = ? WHERE subscription_id = ? AND remote_id = ?",
          )
          .bind(effect.version, toIsoUtc(effect.updated) ?? null, observedAt, opts.retainPinnedVersion, mergedIntoJson(effect.mergedInto), subscriptionId, remoteId)
          .run();
        return;
      }
      await db
        .prepare(
          `UPDATE imported_items SET state = 'tombstone', version = ?, updated = ?, observed_at = ?,
           content_md = '', content_html = '', content_hash = NULL, author_json = NULL, media_json = NULL, transclusions_json = NULL, pinned_version_retained = NULL,
           stub_of_json = NULL, forked_from_json = NULL, generated_json = NULL, links_json = NULL, merged_into_json = ?
           WHERE subscription_id = ? AND remote_id = ?`,
        )
        .bind(effect.version, toIsoUtc(effect.updated) ?? null, observedAt, mergedIntoJson(effect.mergedInto), subscriptionId, remoteId)
        .run();
      return;
    }
    case "reimport": {
      const d = effect.doc;
      await db
        .prepare(
          `UPDATE imported_items SET state = 'current', kind = ?, version = ?, updated = ?, observed_at = ?,
           content_md = ?, content_html = ?, content_hash = ?, author_json = ?, media_json = ?, transclusions_json = ?, pinned_version_retained = NULL, merged_into_json = NULL,
           page = COALESCE(?, page), stub_of_json = ?, forked_from_json = ?, generated_json = ?, links_json = ?
           WHERE subscription_id = ? AND remote_id = ?`,
        )
        .bind(
          d.kind, d.version, toIsoUtc(d.updated) ?? null, observedAt,
          d.content_md, d.content_html, d.content_hash,
          JSON.stringify(d.author ?? null), JSON.stringify(d.media ?? []),
          d.transclusions ? JSON.stringify(d.transclusions) : null,
          d.page ?? null, lineage(d.stub_of), lineage(d.forked_from), generatedJson(d.generated), linksJson(d.links),
          subscriptionId, remoteId,
        )
        .run();
      return;
    }
    case "adopt-stealth": {
      const d = effect.doc;
      await db
        .prepare(
          `UPDATE imported_items SET content_md = ?, content_html = ?, content_hash = ?, author_json = ?, media_json = ?, transclusions_json = ?, observed_at = ?,
           page = COALESCE(?, page), stub_of_json = ?, forked_from_json = ?, generated_json = ?, links_json = ?
           WHERE subscription_id = ? AND remote_id = ?`,
        )
        .bind(
          d.content_md, d.content_html, d.content_hash,
          JSON.stringify(d.author ?? null), JSON.stringify(d.media ?? []),
          d.transclusions ? JSON.stringify(d.transclusions) : null,
          observedAt, d.page ?? null, lineage(d.stub_of), lineage(d.forked_from), generatedJson(d.generated), linksJson(d.links), subscriptionId, remoteId,
        )
        .run();
      return;
    }
    case "noop":
    case "ignore":
      return;
  }
}

/**
 * Drop a subscription's imported rows whose ids are not in `keep`, returning
 * how many went. Used for hopper subscriptions (§16.12 rule 6), whose feed is
 * the whole list: absence is withdrawal. An empty `keep` drops everything.
 * The reader's own hopper memberships and signals on a dropped row go with it,
 * as deleteSubscription cascades them; read state goes by trigger (0026).
 */
export async function dropImportedItemsExcept(db: D1Database, subscriptionId: string, keep: string[]): Promise<number> {
  const keepJson = JSON.stringify(keep);
  const gone = "subscription_id = ? AND remote_id NOT IN (SELECT value FROM json_each(?))";
  const [, , , res] = await db.batch([
    db.prepare(`DELETE FROM hopper_items WHERE ${gone}`).bind(subscriptionId, keepJson),
    db.prepare(`DELETE FROM signals WHERE ${gone}`).bind(subscriptionId, keepJson),
    db.prepare(`DELETE FROM imported_mentions WHERE ${gone}`).bind(subscriptionId, keepJson),
    db.prepare(`DELETE FROM imported_items WHERE ${gone}`).bind(subscriptionId, keepJson),
  ]);
  return res.meta.changes ?? 0;
}

/** Insert-or-update an L0 (legacy RSS) synthetic item (§3.5) — always kind='fragment', state='current', l0=1. */

export async function upsertL0Item(
  db: D1Database,
  subscriptionId: string,
  remoteId: string,
  row: { version: number; created: string; updated: string; observedAt: string; contentMd: string; contentHtml: string; contentHash: string; authorJson?: string | null },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO imported_items
       (subscription_id, remote_id, kind, state, version, created, updated, observed_at, content_md, content_html, content_hash, author_json, media_json, transclusions_json, l0, pinned_version_retained)
       VALUES (?, ?, 'fragment', 'current', ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1, NULL)
       ON CONFLICT (subscription_id, remote_id) DO UPDATE SET
         version = excluded.version, updated = excluded.updated, observed_at = excluded.observed_at,
         content_md = excluded.content_md, content_html = excluded.content_html, content_hash = excluded.content_hash, author_json = excluded.author_json`,
    )
    .bind(subscriptionId, remoteId, row.version, toIsoUtc(row.created) ?? null, toIsoUtc(row.updated) ?? null, row.observedAt, row.contentMd, row.contentHtml, row.contentHash, row.authorJson ?? null)
    .run();
}

/**
 * Rewrite an L0 item's `created`/`updated` in place — no version bump, no
 * `observed_at` bump. Used to heal rows stored before feed dates were
 * normalized: their content is unchanged (so the poll loop skips them and
 * they would otherwise keep their origin's raw date format forever), and a
 * date-format repair is not an edit the subscriber made or we observed.
 */
export async function repairL0ItemDates(
  db: D1Database,
  subscriptionId: string,
  remoteId: string,
  dates: { created: string | null; updated: string | null },
): Promise<void> {
  await db
    .prepare("UPDATE imported_items SET created = ?, updated = ? WHERE subscription_id = ? AND remote_id = ?")
    .bind(toIsoUtc(dates.created) ?? null, toIsoUtc(dates.updated) ?? null, subscriptionId, remoteId)
    .run();
}

// --- Hoppers (task 10 CRUD lands later; store primitives live here alongside the rest of the D1 access layer) ---

export async function createHopper(db: D1Database, name: string, slug: string | null): Promise<HopperRow> {
  const id = newId();
  const created = nowIso();
  await db.prepare("INSERT INTO hoppers (id, name, slug, public, created) VALUES (?, ?, ?, 0, ?)").bind(id, name, slug, created).run();
  return (await getHopper(db, id))!;
}

export async function getHopper(db: D1Database, id: string): Promise<HopperRow | null> {
  return db.prepare("SELECT * FROM hoppers WHERE id = ?").bind(id).first<HopperRow>();
}

export async function getHopperBySlug(db: D1Database, slug: string): Promise<HopperRow | null> {
  return db.prepare("SELECT * FROM hoppers WHERE slug = ?").bind(slug).first<HopperRow>();
}

export async function listHoppers(db: D1Database): Promise<HopperRow[]> {
  return (await db.prepare("SELECT * FROM hoppers ORDER BY created ASC").all<HopperRow>()).results;
}

/** Public hoppers with their member counts, for the Collections list on public pages. */
export async function listPublicHoppers(db: D1Database): Promise<(HopperRow & { count: number })[]> {
  return (
    await db
      .prepare(
        `SELECT h.*, COUNT(hi.remote_id) AS count FROM hoppers h LEFT JOIN hopper_items hi ON hi.hopper_id = h.id
         WHERE h.public = 1 AND h.slug IS NOT NULL GROUP BY h.id ORDER BY h.name COLLATE NOCASE`,
      )
      .all<HopperRow & { count: number }>()
  ).results;
}

export async function setHopperPublic(db: D1Database, id: string, isPublic: boolean): Promise<void> {
  // Publishing latches slug_frozen; un-publishing never clears it. Once a
  // /h/{slug}/ URL has existed, it stays the hopper's address (migration 0006).
  await db
    .prepare("UPDATE hoppers SET public = ?, slug_frozen = MAX(slug_frozen, ?) WHERE id = ?")
    .bind(isPublic ? 1 : 0, isPublic ? 1 : 0, id)
    .run();
}

/** Rename a hopper, optionally re-deriving its slug (callers must honour slug_frozen — see the API layer). */
export async function renameHopper(db: D1Database, id: string, name: string, slug: string | null): Promise<void> {
  await db.prepare("UPDATE hoppers SET name = ?, slug = ? WHERE id = ?").bind(name, slug, id).run();
}

// Interaction log (migration 0019): membership changes and thumb changes are
// logged here, at the store, so every caller logs them. See src/interactions.ts.
const LOG_HOPPER = `INSERT INTO interactions (at, kind, origin, remote_id, hopper_id, hopper_name)
  SELECT ?, ?, s.origin, ?, h.id, h.name FROM hoppers h, subscriptions s WHERE h.id = ? AND s.id = ?`;
const LOG_THUMB = `INSERT INTO interactions (at, kind, origin, remote_id) SELECT ?, ?, s.origin, ? FROM subscriptions s WHERE s.id = ?`;

export async function deleteHopper(db: D1Database, id: string): Promise<void> {
  await db.batch([
    // A deleted hopper's members leave it: logged as removals, so the history keeps the curation.
    db.prepare(`INSERT INTO interactions (at, kind, origin, remote_id, hopper_id, hopper_name)
      SELECT ?, 'hopper_remove', s.origin, hi.remote_id, h.id, h.name
      FROM hopper_items hi JOIN hoppers h ON h.id = hi.hopper_id JOIN subscriptions s ON s.id = hi.subscription_id
      WHERE hi.hopper_id = ?`).bind(nowIso(), id),
    db.prepare("DELETE FROM hopper_items WHERE hopper_id = ?").bind(id),
    db.prepare("DELETE FROM hoppers WHERE id = ?").bind(id),
  ]);
}

/**
 * The subscription id a hopper membership uses for one of the owner's own
 * items (session 47): the remote id is then the item's id. "~" is outside the
 * id alphabet, so it never names a real subscription. Such rows are not in the
 * interaction log, which records reading: LOG_HOPPER finds no subscription.
 */
export { OWN_SUBSCRIPTION } from "../own-subscription.ts";

export async function addHopperItem(db: D1Database, hopperId: string, subscriptionId: string, remoteId: string): Promise<void> {
  const at = nowIso();
  const res = await db
    .prepare("INSERT OR IGNORE INTO hopper_items (hopper_id, subscription_id, remote_id, added_at) VALUES (?, ?, ?, ?)")
    .bind(hopperId, subscriptionId, remoteId, at)
    .run();
  if (res.meta.changes) await db.prepare(LOG_HOPPER).bind(at, "hopper_add", remoteId, hopperId, subscriptionId).run();
}

export async function removeHopperItem(db: D1Database, hopperId: string, subscriptionId: string, remoteId: string): Promise<void> {
  const res = await db
    .prepare("DELETE FROM hopper_items WHERE hopper_id = ? AND subscription_id = ? AND remote_id = ?")
    .bind(hopperId, subscriptionId, remoteId)
    .run();
  if (res.meta.changes) await db.prepare(LOG_HOPPER).bind(nowIso(), "hopper_remove", remoteId, hopperId, subscriptionId).run();
}

export async function listHopperItems(db: D1Database, hopperId: string): Promise<HopperItemRow[]> {
  return (
    await db.prepare("SELECT * FROM hopper_items WHERE hopper_id = ? ORDER BY added_at DESC").bind(hopperId).all<HopperItemRow>()
  ).results;
}

/** Every hopper (id, name, slug) a given imported item belongs to. */
export async function listHoppersForItem(db: D1Database, subscriptionId: string, remoteId: string): Promise<HopperRow[]> {
  return (
    await db
      .prepare(
        `SELECT h.* FROM hoppers h
         JOIN hopper_items hi ON hi.hopper_id = h.id
         WHERE hi.subscription_id = ? AND hi.remote_id = ?`,
      )
      .bind(subscriptionId, remoteId)
      .all<HopperRow>()
  ).results;
}

export async function setSignal(db: D1Database, subscriptionId: string, remoteId: string, thumb: 1 | -1): Promise<void> {
  const before = await getSignal(db, subscriptionId, remoteId);
  const at = nowIso();
  if (before?.thumb !== thumb) await db.prepare(LOG_THUMB).bind(at, thumb === 1 ? "thumb_up" : "thumb_down", remoteId, subscriptionId).run();
  await db
    .prepare(
      "INSERT INTO signals (subscription_id, remote_id, thumb, at) VALUES (?, ?, ?, ?) ON CONFLICT(subscription_id, remote_id) DO UPDATE SET thumb = excluded.thumb, at = excluded.at",
    )
    .bind(subscriptionId, remoteId, thumb, at)
    .run();
}

export async function getSignal(db: D1Database, subscriptionId: string, remoteId: string): Promise<SignalRow | null> {
  return db
    .prepare("SELECT * FROM signals WHERE subscription_id = ? AND remote_id = ?")
    .bind(subscriptionId, remoteId)
    .first<SignalRow>();
}

export async function deleteSignal(db: D1Database, subscriptionId: string, remoteId: string): Promise<void> {
  const res = await db.prepare("DELETE FROM signals WHERE subscription_id = ? AND remote_id = ?").bind(subscriptionId, remoteId).run();
  if (res.meta.changes) await db.prepare(LOG_THUMB).bind(nowIso(), "thumb_clear", remoteId, subscriptionId).run();
}
