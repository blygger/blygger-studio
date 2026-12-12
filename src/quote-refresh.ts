// Quote refresh, the housekeeping daemon (blygger-spec docs/quote-refresh-plan.md
// §3.2, §9; decision #121): each run re-bakes the stale quotes of up to N public
// threads, oldest live version first, as ordinary republishes with a generated
// note, and leaves every thread it cannot republish to the owner.
//
// Database-only: the importer keeps imports current on its own schedule, so a
// run re-bakes what is held and never probes an origin (a quote whose origin is
// ahead of our import is refreshed by the run after the next poll).

import type { ItemRow } from "./types.ts";
import { BLOCKING, REBAKED, staleCandidates, threadFreshness } from "./freshness.ts";
import { bakedQuoteList } from "./background.ts";
import type { PlannedQuote } from "./model.ts";
import { blockerClass } from "./blockers.ts";
import { addFlag, markBlocked } from "./editorial-queue.ts";

/** Threads republished per run (plan §8.3). */
export const REFRESH_LIMITS = [10, 25, 50, 100, 250] as const;
export type RefreshLimit = (typeof REFRESH_LIMITS)[number];
/**
 * Mentions one run may re-send to one origin (plan §3.4). Receivers limit a
 * source host to 60 an hour (#28); an hourly run at this cap stays well under.
 */
export const MENTION_CAP_PER_ORIGIN = 20;

export type RefreshTrigger = "schedule" | "manual";

/**
 * What republishing one thread did: the version it published, or why it did
 * not; `changed` when the publish resolved other quote versions than planned.
 */
export type RefreshOutcome = { ok: true; version: number } | { ok: false; error: string; changed?: true };
/**
 * Republishes `item` with `note` as a generated note: the manual refresh's own
 * path. With `expect`, the publish bakes exactly those quote versions or
 * nothing.
 */
export type Republish = (item: ItemRow, note: string, expect?: readonly PlannedQuote[]) => Promise<RefreshOutcome>;

/** How many times a run re-plans a thread whose quotes moved under it before recording an error. */
const REPLANS = 2;

export interface SkippedThread {
  thread: string;
  reason: "unpublished edits" | "blocked";
  /** For a blocked thread: the quotes in the way. */
  quotes?: { id: string; origin?: string; class: string }[];
}

export interface RefreshRun {
  id: string;
  trigger: RefreshTrigger;
  started: string;
  finished: string;
  /** Threads republished, and the quotes they re-baked. */
  threads: number;
  quotes: number;
  flags: number;
  skipped: SkippedThread[];
  /** Threads held back by the per-origin mention cap, for the next run. */
  deferred: string[];
  errors: { thread: string; error: string }[];
  /**
   * Largest gap in ms between consecutive publishes of the run (their versions'
   * `published_at`), null with fewer than two. Recorded, never asserted: the
   * train bound is a guided target (RFC-9 tier 2, first-refusal-plan §8.2).
   */
  largestGapMs: number | null;
}

export interface RunOptions {
  trigger: RefreshTrigger;
  limit: number;
  mentionCap: number;
  now: () => Date;
  /** Only these threads (a Stale Refs row's refresh); every candidate when absent. */
  threads?: readonly string[];
}

/**
 * The candidates in run order: oldest live version first, by when it was
 * published, creation order breaking a tie (plan §9.1).
 */
async function inRunOrder(db: D1Database, items: ItemRow[]): Promise<ItemRow[]> {
  if (!items.length) return [];
  const rows = await db.prepare(
    `SELECT i.id FROM items i JOIN versions v ON v.item_id = i.id AND v.version = i.version
     WHERE i.id IN (SELECT value FROM json_each(?)) ORDER BY v.published_at, i.rowid`,
  ).bind(JSON.stringify(items.map((i) => i.id))).all<{ id: string }>();
  const byId = new Map(items.map((i) => [i.id, i]));
  return rows.results.map((r) => byId.get(r.id)!);
}

/**
 * One run: every stale or blocked public thread in order. A blocked thread and
 * a stale thread with unpublished edits are skipped and recorded, and a
 * blocked one is put on the editorial queue (plan §9.3 (c), the daemon's
 * default). An eligible thread is republished while fewer than `limit` have
 * been, unless it would re-send more than `mentionCap` mentions to an origin
 * this run: then it waits, and so does every later thread for that origin.
 * Each quote it re-bakes leaves a flag with its text before and after (§8.1).
 *
 * One plan per publication: the versions each quote would bake, read once.
 * The cap counts the plan's distinct targets per origin (one mention each,
 * §15.2), the publish bakes exactly the plan or nothing (an import that
 * advanced in between re-plans the thread), and the counts and flags are the
 * plan's re-baked quotes, so the record is what happened (§9.6 law 4).
 */
export async function runQuoteRefresh(db: D1Database, options: RunOptions, republish: Republish): Promise<RefreshRun> {
  const run: Omit<RefreshRun, "finished"> = { id: crypto.randomUUID(), trigger: options.trigger, started: options.now().toISOString(), threads: 0, quotes: 0, flags: 0, skipped: [], deferred: [], errors: [], largestGapMs: null };
  let lastPublished: number | null = null;
  const sent = new Map<string, number>(), closed = new Set<string>();
  const only = options.threads ? new Set(options.threads) : null;
  const candidates = (await staleCandidates(db)).filter((item) => !only || only.has(item.id));
  for (const item of await inRunOrder(db, candidates)) {
    for (const attempt of Array.from({ length: REPLANS + 1 }, (_, k) => k)) {
      const report = await threadFreshness(db, item);
      const blocking = report.quotes.filter((q) => BLOCKING.has(q.status));
      if (blocking.length) {
        const quotes = blocking.map((q) => ({ id: q.id, ...(q.origin ? { origin: q.origin } : {}), class: blockerClass(q) }));
        run.skipped.push({ thread: item.id, reason: "blocked", quotes });
        await markBlocked(db, item.id, run.id, quotes, run.started);
        break;
      }
      // A candidate has a quote that would not re-bake at its baked version (staleCandidates), and with
      // nothing blocked and no origin probed, that quote is refreshable or retained: there is always one.
      const refreshed = report.quotes.filter((q) => REBAKED.has(q.status));
      if (report.dirty) { run.skipped.push({ thread: item.id, reason: "unpublished edits" }); break; }
      if (run.threads >= options.limit) break;
      const targets = new Map<string, Set<string>>();
      for (const q of refreshed) if (q.origin) targets.set(q.origin, (targets.get(q.origin) ?? new Set()).add(q.id));
      if ([...targets].some(([origin, ids]) => closed.has(origin) || (sent.get(origin) ?? 0) + ids.size > options.mentionCap)) {
        for (const origin of targets.keys()) closed.add(origin);
        run.deferred.push(item.id);
        break;
      }
      // Nothing blocks, so every quote resolves and has a held version.
      const plan = report.quotes.map((q) => ({ id: q.id, version: q.held! }));
      const outcome = await republish(item, `Quotes refreshed: ${refreshed.length}`, plan);
      if (!outcome.ok && outcome.changed && attempt < REPLANS) continue;
      if (!outcome.ok) { run.errors.push({ thread: item.id, error: outcome.error }); break; }
      for (const [origin, ids] of targets) sent.set(origin, (sent.get(origin) ?? 0) + ids.size);
      run.threads++;
      run.quotes += refreshed.length;
      const published = Date.parse((await db.prepare("SELECT published_at FROM versions WHERE item_id = ? AND version = ?").bind(item.id, outcome.version).first<{ published_at: string }>())?.published_at ?? "");
      if (Number.isFinite(published)) {
        if (lastPublished !== null) run.largestGapMs = Math.max(run.largestGapMs ?? 0, published - lastPublished);
        lastPublished = published;
      }
      // Both versions are immutable, so a later publish cannot supply either text.
      const before = bakedQuoteList(await versionHtml(db, item.id, item.version));
      const after = bakedQuoteList(await versionHtml(db, item.id, outcome.version));
      for (const [k, q] of report.quotes.entries()) {
        if (!REBAKED.has(q.status)) continue;
        const occurrence = report.quotes.slice(0, k).filter((p) => p.id === q.id).length;
        const nth = (list: { id: string; text: string }[]) => list.filter((b) => b.id === q.id)[occurrence]?.text ?? "";
        await addFlag(db, { thread: item.id, runId: run.id, quote: q.id, origin: q.origin, oldText: nth(before), newText: nth(after), at: run.started });
        run.flags++;
      }
      break;
    }
  }
  const record: RefreshRun = { ...run, finished: options.now().toISOString() };
  await db.prepare(
    `INSERT INTO quote_refresh_runs (id, trigger, started, finished, threads, quotes, flags, skipped_json, deferred_json, errors_json, largest_gap_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(record.id, record.trigger, record.started, record.finished, record.threads, record.quotes, record.flags, JSON.stringify(record.skipped), JSON.stringify(record.deferred), JSON.stringify(record.errors), record.largestGapMs).run();
  return record;
}

/** One version's published HTML, where its baked quotes are. */
async function versionHtml(db: D1Database, id: string, version: number): Promise<string> {
  return (await db.prepare("SELECT content_html FROM versions WHERE item_id = ? AND version = ?").bind(id, version).first<{ content_html: string | null }>())?.content_html ?? "";
}

/** The latest runs, newest first: what the Updates page reports (plan §5). */
export async function listRefreshRuns(db: D1Database, limit = 30): Promise<RefreshRun[]> {
  const rows = await db.prepare("SELECT * FROM quote_refresh_runs ORDER BY started DESC, rowid DESC LIMIT ?").bind(limit).all<{
    id: string; trigger: RefreshTrigger; started: string; finished: string; threads: number; quotes: number; flags: number; skipped_json: string; deferred_json: string; errors_json: string; largest_gap_ms: number | null;
  }>();
  return rows.results.map((r) => ({
    id: r.id, trigger: r.trigger, started: r.started, finished: r.finished, threads: r.threads, quotes: r.quotes, flags: r.flags,
    skipped: JSON.parse(r.skipped_json), deferred: JSON.parse(r.deferred_json), errors: JSON.parse(r.errors_json),
    largestGapMs: r.largest_gap_ms ?? null,
  }));
}
