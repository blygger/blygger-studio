// The editorial queue (blygger-spec docs/quote-refresh-plan.md §9.4): one
// backlog of work for the owner or an agent delegate, with two kinds of entry.
// A flag is a quote the daemon re-baked whose meaning may have changed (§4,
// §8.1); a blocked entry is a thread that cannot be republished until it is
// edited (§9.2). Studio-private: nothing here reaches the wire. A blocked
// entry closes inside the thread's next publish or withdrawal (model.ts).

import { threadFreshness, BLOCKING, type QuoteFreshness } from "./freshness.ts";
import { blockerClass, type BlockerClass } from "./blockers.ts";
import { noticeText, rewriteWithNotices, type NoticeSource, type PlacedNotice } from "./blocker-notice.ts";
import { getTkProvenance } from "./model.ts";
import type { ItemRow } from "./types.ts";
import type { RefreshOutcome } from "./quote-refresh.ts";

export interface BlockingQuote { id: string; origin?: string; class: BlockerClass }
export interface QueueEntry {
  id: string;
  kind: "flag" | "blocked";
  thread: string;
  runId: string | null;
  created: string;
  /** A flag's quote: its text as baked before the refresh and after, and the judgement. */
  quote?: { id: string; origin?: string; oldText: string; newText: string; label: string };
  /** A blocked thread's quotes in the way, when it was marked. */
  blockers?: BlockingQuote[];
}

type Row = { id: string; kind: "flag" | "blocked"; thread_id: string; run_id: string | null; created: string; quote_id: string | null; quote_origin: string | null; old_text: string | null; new_text: string | null; label: string | null; blockers_json: string | null };

/** The open entries, newest first. */
export async function listEditorialQueue(db: D1Database): Promise<QueueEntry[]> {
  const rows = await db.prepare("SELECT * FROM editorial_queue WHERE status = 'open' ORDER BY created DESC, rowid DESC").all<Row>();
  return rows.results.map((r) => ({
    id: r.id, kind: r.kind, thread: r.thread_id, runId: r.run_id, created: r.created,
    ...(r.kind === "flag" ? { quote: { id: r.quote_id!, ...(r.quote_origin ? { origin: r.quote_origin } : {}), oldText: r.old_text ?? "", newText: r.new_text ?? "", label: r.label ?? "not-judged" } } : {}),
    ...(r.kind === "blocked" ? { blockers: JSON.parse(r.blockers_json ?? "[]") as BlockingQuote[] } : {}),
  }));
}

/** Dismiss one open entry; false when there is no open entry by that id. */
export async function dismissEntry(db: D1Database, id: string, now: string): Promise<boolean> {
  const res = await db.prepare("UPDATE editorial_queue SET status = 'dismissed', resolved = ? WHERE id = ? AND status = 'open'").bind(now, id).run();
  return res.meta.changes > 0;
}

/** A thread's blocking quotes as they stand now, each with its class. */
export async function blockingQuotes(db: D1Database, item: ItemRow): Promise<BlockingQuote[]> {
  const report = await threadFreshness(db, item);
  return report.quotes.filter((q) => BLOCKING.has(q.status)).map((q: QuoteFreshness) => ({ id: q.id, ...(q.origin ? { origin: q.origin } : {}), class: blockerClass(q) }));
}

/** Put a blocked thread on the queue (§9.3 (c)); a thread already waiting keeps its one open entry. */
export async function markBlocked(db: D1Database, threadId: string, runId: string | null, quotes: BlockingQuote[], now: string): Promise<void> {
  await db.prepare(
    `INSERT INTO editorial_queue (id, kind, thread_id, run_id, blockers_json, created)
     SELECT ?, 'blocked', ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM editorial_queue WHERE kind = 'blocked' AND status = 'open' AND thread_id = ?)`,
  ).bind(crypto.randomUUID(), threadId, runId, JSON.stringify(quotes), now, threadId).run();
}

/**
 * A flag for one quote a run re-baked (§8.1), with its text as baked before and
 * after. Both texts exist: a refreshable quote was baked, and re-baked, into
 * the thread's published HTML.
 */
export async function addFlag(db: D1Database, flag: { thread: string; runId: string; quote: string; origin?: string; oldText: string; newText: string; at: string }): Promise<void> {
  await db.prepare(
    `INSERT INTO editorial_queue (id, kind, thread_id, run_id, quote_id, quote_origin, old_text, new_text, label, created)
     VALUES (?, 'flag', ?, ?, ?, ?, ?, ?, 'not-judged', ?)`,
  ).bind(crypto.randomUUID(), flag.thread, flag.runId, flag.quote, flag.origin ?? "", flag.oldText, flag.newText, flag.at).run();
}

/**
 * Saves `contentMd` (with its positional TK provenance) as the thread's working
 * copy, only if the thread is still at `item.revision`, and publishes it with a
 * generated note; a failed publish puts the working copy back.
 */
export type RepublishEdited = (item: ItemRow, contentMd: string, provenance: string | null, note: string) => Promise<RefreshOutcome>;

/** What the notice names for one blocked quote: the source as this blyg knows it, and when it went. */
async function noticeSource(db: D1Database, q: BlockingQuote, ourOrigin: string): Promise<NoticeSource> {
  const day = (iso: string | null | undefined) => iso ? iso.slice(0, 10) : undefined;
  if (!q.origin) {
    // A quoted own item was published, and published items are only ever withdrawn, never
    // deleted (#8), so the row is there. Its page follows the kind it was published as.
    const own = (await db.prepare(
      `SELECT i.kind, v.published_at, (SELECT kind FROM versions WHERE item_id = i.id AND kind <> 'withdrawn' ORDER BY version DESC LIMIT 1) AS authored
       FROM items i JOIN versions v ON v.item_id = i.id AND v.version = i.version WHERE i.id = ?`,
    ).bind(q.id).first<{ kind: string; published_at: string; authored: string | null }>())!;
    const page = own.authored === "thread" ? "t" : "f";
    return { name: "an earlier post here", url: `${ourOrigin}${page}/${q.id}/`, ...(own.kind === "withdrawn" ? { date: day(own.published_at) } : {}) };
  }
  const held = await db.prepare(
    `SELECT s.title, ii.page, ii.state, ii.observed_at FROM imported_items ii JOIN subscriptions s ON s.id = ii.subscription_id
     WHERE ii.remote_id = ? AND s.origin = ? AND s.hopper_feed IS NULL AND ii.l0 IS NOT 1 LIMIT 1`,
  ).bind(q.id, q.origin).first<{ title: string | null; page: string | null; state: string; observed_at: string }>();
  const url = held?.page ? new URL(held.page, q.origin).toString() : undefined;
  return { name: held?.title || new URL(q.origin).host, ...(url ? { url } : {}), ...(held?.state === "tombstone" ? { date: day(held.observed_at) } : {}) };
}

export type ActionResult = { thread: string; ok: true; version?: number } | { thread: string; ok: false; error: string };

/**
 * §9.3 (b) for each thread: replace each blocked quote with its class's
 * notice and republish. Each blocked quote is an occurrence in the published
 * `transclusions[]`, and only that occurrence is replaced: a thread may quote
 * another passage of the same source that still resolves. Refused for a thread
 * with unpublished edits (the working copy is not the published words),
 * nothing blocked, or quotes of a blocked source that the working copy does
 * not line up with.
 */
export async function applyNotices(db: D1Database, items: ItemRow[], ourOrigin: string, republish: RepublishEdited): Promise<ActionResult[]> {
  const out: ActionResult[] = [];
  for (const item of items) {
    const report = await threadFreshness(db, item);
    if (!report.quotes.some((q) => BLOCKING.has(q.status))) { out.push({ thread: item.id, ok: false, error: "nothing in this thread is blocked" }); continue; }
    if (report.dirty) { out.push({ thread: item.id, ok: false, error: "this thread has unpublished edits; publish or discard them first" }); continue; }
    const notices: PlacedNotice[] = [];
    for (const [k, q] of report.quotes.entries()) {
      if (!BLOCKING.has(q.status)) continue;
      const quote: BlockingQuote = { id: q.id, ...(q.origin ? { origin: q.origin } : {}), class: blockerClass(q) };
      const occurrence = report.quotes.slice(0, k).filter((p) => p.id === q.id).length;
      notices.push({ id: q.id, occurrence, text: noticeText(quote.class, await noticeSource(db, quote, ourOrigin)) });
    }
    const rewrite = rewriteWithNotices(item.content_md, notices, report.quotes.map((q) => q.id));
    if (!rewrite) { out.push({ thread: item.id, ok: false, error: "this thread's working copy quotes a blocked source in a way its published version does not; edit it by hand" }); continue; }
    const result = await republish(item, rewrite.text, withNullsAt(item, rewrite.inserted), `Quotes replaced by notices: ${notices.length}`);
    out.push(result.ok ? { thread: item.id, ok: true, version: result.version } : { thread: item.id, ok: false, error: result.error });
  }
  return out;
}

/** The item's positional TK provenance with a null at each new scope's index (a notice is pasted text, not a generation). */
function withNullsAt(item: ItemRow, inserted: readonly number[]): string | null {
  if (!item.tk_provenance_json) return item.tk_provenance_json;
  const provenance = getTkProvenance(item);
  for (const at of inserted) if (at <= provenance.length) provenance.splice(at, 0, null);
  return JSON.stringify(provenance);
}

/** §9.3 (c) for each thread: put it on the editing backlog. Refused for a thread with nothing blocked. */
export async function markForEditing(db: D1Database, items: ItemRow[], now: string): Promise<ActionResult[]> {
  const out: ActionResult[] = [];
  for (const item of items) {
    const quotes = await blockingQuotes(db, item);
    if (!quotes.length) { out.push({ thread: item.id, ok: false, error: "nothing in this thread is blocked" }); continue; }
    await markBlocked(db, item.id, null, quotes, now);
    out.push({ thread: item.id, ok: true });
  }
  return out;
}
