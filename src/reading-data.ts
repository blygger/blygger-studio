import { tupleRead, type IdentityTuple } from './d1-tuples.ts';
import { readSyndication } from "./syndication.ts";
import { withoutComments } from "./comments.ts";
import { renderMarkdown } from "./markdown.ts";
import { parseScopes, previewStrip } from "./tk.ts";
import { hiddenItemSql } from "./private-access.ts";
import { authoredItemKindSql, authoredVersionKind } from './version-state.ts';
import { cursorPage, type CursorQuery } from "./cursor-page.ts";
import { quotesTarget, resolveInResponseTo, stubTarget } from "./in-response-to.ts";
import type { ReaderOrder } from "./feeds/reader-order.ts";
import { ensureReaderOrder } from "./feeds/reader-order-cache.ts";
import { buildReadingFeed, type OwnEntryInput, type ImportedEntryInput } from "./importer/reading.ts";
import { sourceTitleAndUrl } from "./importer/util.ts";
import { sanitizeHtml } from "./importer/sanitize.ts";
import type { ImportedItemRow } from "./types.ts";
import { OWN_SUBSCRIPTION } from "./own-subscription.ts";
import { linkLabel } from "./link-label.ts";
import { ownTargetAcknowledges } from "./merge.ts";
import { heldTargetAcknowledges, parseMergedInto } from "./merge-refs.ts";
import { BACKGROUND_RULES, entryBackground, importedBackgroundSql, ownBackgroundSql, type BackgroundRule, type EntryBackground } from "./background.ts";

export type Identity = { source: 'own' | 'imported'; id: string; sub: string; at: number | string | null };
/** Foreign dates are normalized before storage. Prefixes extend UTC lexical
 * ordering across JS's signed six-digit years, which SQLite cannot parse. */
function dateOrderSql(column: string) {
  return `CASE WHEN length(${column}) = 23 AND substr(${column}, 1, 1) = '-'
    THEN '0' || printf('%06d', 999999 + CAST(substr(${column}, 1, 7) AS INTEGER)) || substr(${column}, 8)
    WHEN length(${column}) = 23 AND substr(${column}, 1, 1) = '+' THEN '2' || substr(${column}, 2)
    ELSE '1' || strftime('%Y-%m-%dT%H:%M:%SZ', ${column}) END`;
}
/** Background (src/background.ts) is the owner's choice, then the blyg's, then the enabled rules. */
/**
 * A pace-layered position as an `at` key (src/feeds/reader-order.ts): the
 * lowest position sorts highest (positions are sparse integer keys within
 * 0–999,999,999, src/feeds/reader-order-cache.ts), and an entry newer than the stored order
 * (none can be, once ensureReaderOrder has run, but a row may land between)
 * sorts above every position.
 */
/**
 * An imported row whose subscription still exists. The projection and the
 * pace-layered order both join subscriptions, so a row without one (left by an
 * old unsubscribe) was selected and then dropped: under pace-layered, with no
 * position, it sorted first, and venkateshrao's 431 such rows made the first
 * eight Reading pages empty (session 79).
 */
const HELD = "EXISTS (SELECT 1 FROM subscriptions held WHERE held.id = ii.subscription_id)";
const paceAtSql = (alias: string) => `CASE WHEN ${alias}.position IS NULL THEN '4' ELSE '3' || printf('%09d', 999999999 - ${alias}.position) END`;
function identitySql(kind: 'thread' | 'fragment' | undefined, background: boolean, rules: readonly BackgroundRule[], hopper?: string, mentioning?: string[], shelf = false, order: ReaderOrder = 'newest', raw = false) {
  if (shelf) return shelfIdentitySql(hopper);
  if (raw) return rawIdentitySql(kind);
  // A hopper keeps the order things were added to it.
  const pace = order === 'pace-layered' && !hopper;
  const enabled = JSON.stringify(rules);
  const binds = [...(hopper ? [hopper] : []), enabled, ...(kind ? [kind] : []), ...(hopper ? [hopper] : []), enabled, ...(kind ? [kind] : []), ...(mentioning ? [JSON.stringify(mentioning)] : [])];
  const updated = dateOrderSql('ii.updated'), observed = dateOrderSql('ii.observed_at');
  // A hopper lists the owner's own members too, private ones included (Aneesh, studio#175), and
  // drafts, marked: the hopper lens is a hopper view (Venkat, studio#178 V9). Other lenses stay draft-free.
  const sql = `SELECT 'own' AS source, i.id, '' AS sub, ${hopper ? 'oh.added_at' : pace ? paceAtSql('ro') : dateOrderSql('i.updated')} AS at
    FROM items i ${hopper ? "JOIN hopper_items oh ON oh.subscription_id = '~own' AND oh.remote_id = i.id AND oh.hopper_id = ?" : ''}
    LEFT JOIN versions p ON i.kind = 'withdrawn' AND p.item_id = i.id AND p.version = i.version - 1
    ${pace ? "LEFT JOIN reading_order ro ON ro.source = 'own' AND ro.sub = '' AND ro.id = i.id" : ''}
    WHERE i.status IN ('public','withdrawn','private'${hopper ? ",'draft'" : ''}) AND (${ownBackgroundSql()}) = ${background ? 1 : 0}${mentioning ? ' AND 0' : ''}${kind ? ` AND ${authoredItemKindSql('p')} = ?` : ''}
    UNION ALL SELECT 'imported', ii.remote_id, ii.subscription_id,
      ${hopper ? 'hi.added_at' : pace ? paceAtSql('ro') : `CASE WHEN ${updated} < ${observed} THEN ${updated} ELSE ${observed} END`}
    FROM imported_items ii ${hopper ? 'JOIN hopper_items hi ON hi.subscription_id = ii.subscription_id AND hi.remote_id = ii.remote_id AND hi.hopper_id = ?' : ''}
    ${pace ? "LEFT JOIN reading_order ro ON ro.source = 'imported' AND ro.sub = ii.subscription_id AND ro.id = ii.remote_id" : ''}
    WHERE ${HELD} AND (${importedBackgroundSql()}) = ${background ? 1 : 0}${kind ? ' AND ii.kind = ?' : ''}${mentioning ? ` AND EXISTS (SELECT 1 FROM imported_mentions m
      WHERE m.subscription_id = ii.subscription_id AND m.remote_id = ii.remote_id AND m.target IN (SELECT value FROM json_each(?)))` : ''}`;
  return { sql, binds };
}
/**
 * The Raw tab: what came in, unaltered. Imported entries only, newest first,
 * with no Background rule, placement or fold applied, withdrawn ones included.
 */
function rawIdentitySql(kind: 'thread' | 'fragment' | undefined) {
  const updated = dateOrderSql('ii.updated'), observed = dateOrderSql('ii.observed_at');
  const sql = `SELECT 'imported' AS source, ii.remote_id AS id, ii.subscription_id AS sub, CASE WHEN ${updated} < ${observed} THEN ${updated} ELSE ${observed} END AS at
    FROM imported_items ii WHERE ${HELD}${kind ? ' AND ii.kind = ?' : ''}`;
  return { sql, binds: kind ? [kind] : [] };
}
/**
 * The Shelf lens (ROADMAP row 115): the shelved entries (src/shelf.ts) in the
 * owner's order, whatever their Background placement, since shelving one is an
 * explicit choice. The shelf's own resolve rule applies: a published own item,
 * an imported one current or with a retained pin. Own drafts are shelved too but
 * are not reading entries; the Write list's shelf shows them. "at" is the
 * negated position, so the page's newest-first order is the shelf's order.
 */
function shelfIdentitySql(hopper?: string) {
  // Inside a hopper, the shelved entries it holds; own items are left out there, as under every lens.
  const sql = `SELECT 'own' AS source, i.id, '' AS sub, -s.position AS at
    FROM shelf s JOIN items i ON s.subscription_id = '${OWN_SUBSCRIPTION}' AND i.id = s.remote_id
    WHERE i.status = 'public'${hopper ? ' AND 0' : ''}
    UNION ALL SELECT 'imported', ii.remote_id, ii.subscription_id, -s.position
    FROM shelf s JOIN imported_items ii ON ii.subscription_id = s.subscription_id AND ii.remote_id = s.remote_id
    ${hopper ? 'JOIN hopper_items hi ON hi.subscription_id = ii.subscription_id AND hi.remote_id = ii.remote_id AND hi.hopper_id = ?' : ''}
    WHERE (ii.state = 'current' OR ii.pinned_version_retained IS NOT NULL)`;
  return { sql, binds: hopper ? [hopper] : [] };
}
/** Hidden own items leave every reading list for an access without owner:private (private-access.ts). */
function withoutPrivate<T extends { sql: string }>(identities: T, hide: boolean): T {
  return hide ? { ...identities, sql: `SELECT * FROM (${identities.sql}) WHERE NOT (source = 'own' AND id IN (SELECT id FROM items i WHERE ${hiddenItemSql("i")}))` } : identities;
}
/** The `private` pseudo-source (Venkat, 2026-11-23): the owner's private items only, the reader view of a notebook. */
const PRIVATE_SQL = " WHERE source = 'own' AND id IN (SELECT id FROM items WHERE status = 'private')";
/** Counts are a named summary. Page construction never materializes the full identity set. */
export async function readingSummary(db: D1Database, source: string | undefined, kind?: 'thread' | 'fragment', background = false, hopper?: string, mentioning?: string[], rules: readonly BackgroundRule[] = BACKGROUND_RULES, shelf = false, raw = false, hidePrivate = false) {
  const { sql, binds } = withoutPrivate(identitySql(kind, background, rules, hopper, mentioning, shelf, 'newest', raw), hidePrivate);
  // One scan: own rows are grouped by whether their item is private, for the `private` source's count.
  const [counts, subs] = await Promise.all([
    db.prepare(`SELECT source, sub, (source = 'own' AND id IN (SELECT id FROM items WHERE status = 'private')) AS kept, COUNT(*) AS total FROM (${sql}) GROUP BY source, sub, kept`).bind(...binds).all<{ source: string; sub: string; kept: number; total: number }>(),
    db.prepare('SELECT id FROM subscriptions').all<{ id: string }>(),
  ]);
  const result = { all: 0, own: 0, private: 0, subscriptions: Object.fromEntries(subs.results.map(row => [row.id, 0])) };
  for (const row of counts.results) {
    result.all += row.total;
    if (row.kept) result.private += row.total;
    if (row.source === 'own') result.own += row.total;
    else result.subscriptions[row.sub] = row.total;
  }
  const selected = source === 'own' || source === 'private' || subs.results.some(row => row.id === source) ? source! : 'all';
  return { counts: result, selected };
}
/** Select one bounded keyset of identities before loading or sanitizing bodies. */
export async function readingData(db: D1Database, query: CursorQuery, source: string | undefined, kind?: 'thread' | 'fragment', background = false, hopper?: string, mentioning?: string[], rules: readonly BackgroundRule[] = BACKGROUND_RULES, shelf = false, order: ReaderOrder = 'newest', raw = false, hidePrivate = false) {
  const selected = source ?? 'all';
  if (raw) order = 'newest';
  const identities = withoutPrivate(identitySql(kind, background, rules, hopper, mentioning, shelf, order, raw), hidePrivate);
  return cursorPage(db, { ...query, limit: query.limit ?? 25 }, {
    name: 'reading', filters: [selected, kind ?? null, background, hopper ?? null, mentioning?.join(' ') ?? null, rules.join(' '), shelf, order, raw, hidePrivate], domains: ['reading', 'subscriptions', ...(hopper ? ['hoppers' as const] : []), ...(shelf ? ['shelf' as const] : [])],
    sql: `SELECT * FROM (${identities.sql})${selected === 'all' ? '' : selected === 'own' ? " WHERE source = 'own'" : selected === 'private' ? PRIVATE_SQL : ' WHERE sub = ? OR NOT EXISTS (SELECT 1 FROM subscriptions WHERE id = ?)'}`,
    binds: [...identities.binds, ...(selected !== 'all' && selected !== 'own' && selected !== 'private' ? [selected, selected] : [])],
    order: [{ column: 'at', direction: 'desc' }, { column: 'source', direction: 'asc' }, { column: 'sub', direction: 'asc' }, { column: 'id', direction: 'asc' }],
    prepare: order === 'pace-layered' && !hopper && !shelf ? () => ensureReaderOrder(db) : undefined,
    // Raw shows no fold: with no rules, no thread lists its parts.
    project: (selectedRows: Identity[]) => hopper && !shelf && !raw ? hopperEntries(db, selectedRows, rules) : readingEntries(db, selectedRows, raw ? [] : rules),
  });
}
/** A draft's working copy as the editor previews it: no comments to self, an ungenerated [TK] scope as a placeholder. */
function draftHtml(md: string): string {
  const text = withoutComments(md);
  return renderMarkdown(previewStrip(text, parseScopes(text).scopes).text);
}
/**
 * The hopper lens's entries: its draft members on a path of their own (studio#178 V9), the
 * rest through readingEntries. readingEntries, which the Agentic edition shares, never
 * renders a working copy, so no other lens can show one.
 */
async function hopperEntries(db: D1Database, selectedRows: Identity[], rules: readonly BackgroundRule[]) {
  const ownIds = selectedRows.filter((r) => r.source === "own").map((r) => r.id);
  const drafts = ownIds.length ? (await db.prepare(`SELECT i.id, i.kind, i.updated, i.content_md FROM items i
    WHERE i.status = 'draft' AND i.id IN (${ownIds.map(() => "?").join(",")})`).bind(...ownIds)
    .all<{ id: string; kind: string; updated: string; content_md: string }>()).results : [];
  const drafted = new Map(await Promise.all(drafts.map(async (d) => {
    const input: OwnEntryInput = { id: d.id, kind: d.kind === 'thread' ? 'thread' : 'fragment', withdrawn: false, updated: d.updated, contentHtml: await sanitizeHtml(draftHtml(d.content_md)), draft: true };
    // A draft has no Background state: reasons are set at publish, and only a published item can be placed.
    const background: EntryBackground = { reasons: [], placement: null, blyg: false };
    return [`own:${d.id}` as string, { ...buildReadingFeed([input], [])[0], key: `own:${d.id}`, background }] as const;
  })));
  // readingEntries keeps the page's order and lists a draft with no body; its own entry replaces that one.
  return (await readingEntries(db, selectedRows, rules)).map((e) => drafted.get(e.key) ?? e);
}
/** Reading entries for the given identities, in their order; one that is no longer held is left out. */
export async function readingEntries(db: D1Database, selectedRows: Identity[], rules: readonly BackgroundRule[]): Promise<ReadingEntryOut[]> {
  const ownIds = selectedRows.filter((r) => r.source === "own").map((r) => r.id);
  const importedIds = selectedRows.filter((r) => r.source === "imported");
  // Keep stored identities as separate scalars within D1's value and
  // parameter limits. Read chunks share one native batch.
  const selectIdentities = <T>(sql: string, columns: string[], rows: readonly IdentityTuple[]) =>
    tupleRead<T>(db, rows, values => `${sql} WHERE (${columns.join(',')}) IN ${values}`);
  const [ownBodies, importedBodies, placementRows] = await Promise.all([
    // A private item has no public version; its latest private version stands in (Venkat, 2026-11-22).
    selectIdentities<{ id: string; kind: string; status: string; updated: string; bg_reasons: string | null; bg_detail: string | null; content_html: string | null; previous_transclusions: string | null; previous_kind: 'fragment' | 'thread' | 'withdrawn' | null; stub_of: string | null; stub_transclusions: string | null }>(`SELECT i.id, i.kind, i.status, i.updated, i.bg_reasons, i.bg_detail, COALESCE(v.content_html, kept.content_html) AS content_html, v.stub_of, v.transclusions AS stub_transclusions, previous.transclusions AS previous_transclusions, previous.kind AS previous_kind
      FROM items i LEFT JOIN versions v ON v.item_id = i.id AND v.version = i.version
      LEFT JOIN private_versions kept ON i.status = 'private' AND kept.item_id = i.id AND kept.version = (SELECT MAX(version) FROM private_versions WHERE item_id = i.id)
      LEFT JOIN versions previous ON previous.item_id = i.id AND previous.version = i.version - 1`, ['i.id'], ownIds.map(id => [id])),
    // read_state is the owner's own (migration 0026); null means unread.
    importedIds.length ? selectIdentities<ImportedItemRow & { read_version: number | null; subscription_title: string; origin: string; sub_background: number; bg_reasons: string | null; bg_detail: string | null }>(
      `SELECT i.*, rs.read_version, s.title AS subscription_title, s.origin, s.background AS sub_background FROM imported_items i JOIN subscriptions s ON s.id = i.subscription_id
      LEFT JOIN read_state rs ON rs.subscription_id = i.subscription_id AND rs.remote_id = i.remote_id`, ['i.subscription_id', 'i.remote_id'], importedIds.map(r => [r.sub, r.id])) : { results: [] },
    selectIdentities<{ source: string; sub: string; id: string; placement: string }>('SELECT source, sub, id, placement FROM reading_placement',
      ['source', 'sub', 'id'], selectedRows.map(r => [r.source, r.sub, r.id])),
  ]);
  const placements = new Map(placementRows.results.map((r) => [JSON.stringify([r.source, r.sub, r.id]), r.placement]));
  const placementOf = (source: string, sub: string, id: string) => placements.get(JSON.stringify([source, sub, id])) ?? null;
  const ownById = new Map(ownBodies.results.map((r) => [r.id, r]));
  const importedById = new Map(importedBodies.results.map((r) => [JSON.stringify([r.subscription_id, r.remote_id]), r]));
  const entries = await Promise.all(selectedRows.map(async (identity) => {
    if (identity.source === "own") {
      const item = ownById.get(identity.id);
      if (!item) return null;
      const withdrawn = item.kind === "withdrawn";
      const kind = withdrawn ? authoredVersionKind({ kind: item.previous_kind, transclusions: item.previous_transclusions }, Boolean(item.previous_transclusions)) : item.kind === 'thread' ? 'thread' : 'fragment';
      const input: OwnEntryInput = { id: item.id, kind, withdrawn, updated: item.updated, contentHtml: withdrawn ? "" : await sanitizeHtml(item.content_html ?? ""), ...(item.status === 'private' ? { private: true as const } : {}) };
      const background = entryBackground({ withdrawn, reasons: item.bg_reasons, detail: item.bg_detail, placement: placementOf('own', '', item.id), blyg: false }, rules);
      return { ...buildReadingFeed([input], [])[0], key: `own:${item.id}`, background };
    }
    const row = importedById.get(JSON.stringify([identity.sub, identity.id]));
    if (!row) return null;
    const input: ImportedEntryInput = { subscriptionId: row.subscription_id, subscriptionTitle: row.subscription_title || row.origin || row.subscription_id, remoteId: row.remote_id, sourceUrl: sourceTitleAndUrl(row, row.origin).url, kind: row.kind, withdrawn: row.state === "tombstone", l0: row.l0 === 1, updated: row.updated, observedAt: row.observed_at, contentHtml: await sanitizeHtml(row.content_html), pinnedVersionRetained: row.pinned_version_retained, version: row.version, readVersion: row.read_version ?? null, ...syndicationOf(row) };
    const background = entryBackground({ withdrawn: row.state === "tombstone", reasons: row.bg_reasons, detail: row.bg_detail, placement: placementOf('imported', row.subscription_id, row.remote_id), blyg: row.sub_background === 1 }, rules);
    return { ...buildReadingFeed([], [input])[0], key: `imported:${JSON.stringify([row.subscription_id, row.remote_id])}`, background };
  }));
  // What a stub answers (row 183): a withdrawn entry shows no body, so no target either.
  const targets = entries.map((e) => {
    if (!e || e.withdrawn) return null;
    const own = e.source === "own" ? ownById.get(e.own!.id) : undefined;
    const held = e.source === "imported" ? importedById.get(JSON.stringify([e.imported!.subscriptionId, e.imported!.remoteId])) : undefined;
    const target = stubTarget(own ? own.stub_of : held?.stub_of_json ?? null);
    return target && { ...target, quoted: quotesTarget(target, own ? own.stub_transclusions : held?.transclusions_json ?? null, e.contentHtml) };
  });
  const answered = await resolveInResponseTo(db, targets);
  const shown = entries.map((e, i) => (e && answered[i] ? { ...e, inResponseTo: answered[i]! } : e)).filter((e) => e !== null);
  // Where a withdrawn entry's words went (spec 0.4 §16.17 rule 3): only when
  // the absorbing item, ours or held, agrees in its own changelog. One hop.
  const placed: ReadingEntryOut[] = shown;
  await Promise.all(shown.map(async (e, i) => {
    if (!e.withdrawn) return;
    const held = e.source === "imported" ? importedById.get(JSON.stringify([e.imported!.subscriptionId, e.imported!.remoteId])) : undefined;
    const into = e.source === "own" ? await ownMergedInto(db, e.own!.id) : held ? await heldMergedInto(db, held) : null;
    if (into) placed[i] = { ...e, mergedInto: into };
  }));
  if (!rules.includes("burst")) return shown;
  // A thread's burst, listed on the thread (plan §2, "+N parts"); the parts themselves sit in Background.
  // buildReadingFeed always supplies the payload matching its source tag.
  const ownThreads = shown.filter((e) => e.source === "own" && e.kind === "thread").map((e) => e.own!.id);
  const importedThreads = shown.filter((e) => e.source === "imported" && e.kind === "thread").map((e): [string, string] => [e.imported!.subscriptionId, e.imported!.remoteId]);
  const isBurst = (column: string) => `EXISTS (SELECT 1 FROM json_each(COALESCE(${column}, '[]')) WHERE value = 'burst')`;
  const [ownParts, importedParts] = await Promise.all([
    tupleRead<{ id: string; kind: string; thread: string; content_html: string | null }>(db, ownThreads.map(id => [id]), values => `SELECT i.id, i.kind, json_extract(i.bg_detail, '$.thread') AS thread, v.content_html FROM items i
      LEFT JOIN versions v ON v.item_id = i.id AND v.version = i.version
      WHERE i.status = 'public' AND ${isBurst("i.bg_reasons")} AND json_extract(i.bg_detail, '$.thread') IN ${values}
      ORDER BY i.created`),
    tupleRead<{ subscription_id: string; remote_id: string; kind: string; thread: string; content_html: string }>(db, importedThreads, values => `SELECT subscription_id, remote_id, kind, json_extract(bg_detail, '$.thread') AS thread, content_html FROM imported_items
      WHERE state = 'current' AND ${isBurst("bg_reasons")}
        AND (subscription_id, json_extract(bg_detail, '$.thread')) IN ${values}
      ORDER BY created`),
  ]);
  return shown.map((e) => {
    const parts = e.source === "own"
      ? ownParts.results.filter((p) => p.thread === e.own!.id).map((p) => ({ sub: OWN_SUBSCRIPTION, id: p.id, label: linkLabel(p.content_html ?? "", p.kind) }))
      : importedParts.results.filter((p) => p.subscription_id === e.imported!.subscriptionId && p.thread === e.imported!.remoteId).map((p) => ({ sub: p.subscription_id, id: p.remote_id, label: linkLabel(p.content_html, p.kind) }));
    return parts.length ? { ...e, parts } : e;
  });
}

/** The absorbing item as a reader names it: where it is, at which version, and its label. */
type MergedIntoEntry = { origin: string; id: string; version: number; sub: string; label: string };

/** One Reading entry as readingEntries returns it. */
type ReadingEntryOut = ReturnType<typeof buildReadingFeed>[number] & {
  key: string;
  background: EntryBackground;
  inResponseTo?: NonNullable<Awaited<ReturnType<typeof resolveInResponseTo>>[number]>;
  mergedInto?: MergedIntoEntry;
  parts?: { sub: string; id: string; label: string }[];
};

async function ownMergedInto(db: D1Database, id: string): Promise<MergedIntoEntry | null> {
  const endcap = await db.prepare("SELECT v.merged_into_json AS merged_into_json FROM versions v JOIN items i ON i.id = v.item_id AND i.version = v.version WHERE i.id = ?").bind(id).first<{ merged_into_json: string | null }>();
  const into = parseMergedInto(endcap?.merged_into_json);
  if (!into || !(await ownTargetAcknowledges(db, into.id, into.origin, id))) return null;
  const target = await db.prepare("SELECT v.content_html AS content_html, i.kind AS kind FROM items i JOIN versions v ON v.item_id = i.id AND v.version = i.version WHERE i.id = ?").bind(into.id).first<{ content_html: string; kind: string }>();
  return target ? { ...into, sub: OWN_SUBSCRIPTION, label: linkLabel(target.content_html, target.kind) } : null;
}

async function heldMergedInto(db: D1Database, row: ImportedItemRow & { origin: string }): Promise<MergedIntoEntry | null> {
  const into = parseMergedInto(row.merged_into_json);
  if (!into) return null;
  const target = await db.prepare("SELECT ii.subscription_id AS subscription_id, ii.state AS state, ii.changelog_json AS changelog_json, ii.content_html AS content_html, ii.kind AS kind FROM imported_items ii JOIN subscriptions s ON s.id = ii.subscription_id WHERE s.origin = ? AND s.hopper_feed IS NULL AND ii.remote_id = ? LIMIT 1")
    .bind(into.origin, into.id).first<{ subscription_id: string; state: string; changelog_json: string | null; content_html: string; kind: string }>();
  return target && heldTargetAcknowledges(target, row.origin, row.remote_id) ? { ...into, sub: target.subscription_id, label: linkLabel(target.content_html, target.kind) } : null;
}

/** §16.14: a held item's copies, re-filtered on the way out (src/syndication.ts). */
function syndicationOf(row: { syndication_json?: string | null }) {
  // This helper is consumed only by object spread: absence contributes no fields.
  try {
    const entries = readSyndication(JSON.parse(String(row.syndication_json)));
    if (entries) return { syndication: entries };
  } catch { /* Malformed stored metadata has no well-formed copies. */ }
}
