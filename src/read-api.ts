import { tupleRead } from './d1-tuples.ts';
import { OWNER_SCOPES } from "./auth-scopes.ts";
import { hiddenItemSql, hiddenWorkingCopySql, readableWorkingCopySql, seesPrivate, visibleItemsSql } from "./private-access.ts";
import { success, created, failure, modelFailure, type OperationContext, type OperationInput } from './operation-types.ts';
import { itemResource, versionResource, mediaResource, subscriptionResource, hopperResource, importedResource, mentionResource, membershipResource, signalResource, outboundMentionResource, interactionResource, thumbResource, browseResource } from "./contract/resources.ts";
import { settingsResource } from "./settings-resource.ts";
import { fetchOnSurface, itemUrl } from "./surface.ts";
import { annotateTkPreview, scopeSummariesWithSources } from "./authoring.ts";
import { previewComments, withoutComments } from "./comments.ts";
import { parseScopes } from "./tk.ts";
import { getItem, getSettings, getSettingsMap, getVersion, listVersions } from "./model.ts";
import { getHopper, getImportedItem, listSubscriptions, getSubscription } from "./importer/store.ts";
import { sanitizeHtml } from "./importer/sanitize.ts";
import { markPlain, renderMarkdown, plainTextFromHtml } from "./markdown.ts";
import { stripTransclusionQuotes } from "./preview.ts";
import { excerptHtml } from "./excerpt-html.ts";
import { clampText } from "./preview.ts";
import { consumeHandles, withMentionCards } from "./contacts.ts";
import { ownMentionTargets } from "./mention-targets.ts";
import { injectNestedProvenance, injectProvenance, transclusionProvenance } from "./pages.ts";
import { applyInternalLinks, previewInternalLinks, previewTransclusions, resolveBlockLinks } from "./transclusion.ts";
import { parseTangles } from "./tangle.ts";
import { siteOrigin } from "./protocol.ts";
import { HELPERS } from "./helpers/catalogue.ts";
import { catchUp } from "./helpers/catch-up.ts";
import { MODELS, bindingName, configuredProviders, isDecisionModel } from "./ai/models.ts";
import type { ChangeClassRow } from "./change-class.ts";
import { withLabels, type InteractionRow } from "./interactions.ts";
import { escapeHtml, normalizeMount } from "./util.ts";
import type { SignalRow, ImportedItemRow, ItemRow, SubscriptionRow, HopperRow, HopperItemRow, VersionRow, PrivateVersionRow, MentionInRow, MentionOutRow } from "./types.ts";
import { itemDetail } from "./item-data.ts";
import { readingData, readingSummary } from "./reading-data.ts";
import { enabledRules } from "./background.ts";
import { IMPORTED_READING_DEFAULT, importedReading } from "./imported-reading.ts";
import { getInbound } from "./mentions/store.ts";
import { maybeCheckForUpdate } from "./update-check.ts";
import { normalizeOrigin } from "./stub.ts";
import { mentionFetchFor } from "./mentions/http.ts";
import { platformFetchFor } from "./importer/http.ts";
import { recordBrowse, clearBrowse, type BrowseVia, type BrowseRow } from "./browse-log.ts";
import { classifyLinks, peekItem } from "./peek.ts";
import { fetchImportedHistory, fetchPublicVersion } from "./imported-history.ts";
import { linkLabel } from "./link-label.ts";
import { authoredItemKindSql } from './version-state.ts';
import { versionState } from './version-state.ts';
import { operationAvailability } from './operation-availability.ts';
import { API_CONTRACT_VERSION } from './operation-policy.ts';
import { deploymentUrls } from './deployment-urls.ts';
import { cursorPage } from './cursor-page.ts';
import { mentionGroups, mentionSummary } from './mention-groups.ts';
import { canIndexSearchWord, searchWords } from './search-terms.ts';

const getCapabilitiesOperation = async (context: OperationContext, input: OperationInput) => {
  return success({ contractVersion: API_CONTRACT_VERSION, endpoints: deploymentUrls(context.url, context.env),
    // So a client can tell hidden from gone (studio#178, Aneesh): without owner:private, private items are absent.
    scopes: context.access ? [...context.access.scope] : [...OWNER_SCOPES],
    ...await operationAvailability(context.env.DB, context.access, context.extensions) });
};
// Pin history retains the legacy nullness rule for unresolved version kinds.
const pinKindSql = `CASE WHEN kind IN ('fragment','thread') THEN kind WHEN transclusions IS NULL THEN 'fragment' ELSE 'thread' END`;
const listItemsOperation = async (context: OperationContext, input: OperationInput) => {
  const filters: (string | null)[] = [input.query.status ?? null, input.query.dirty ?? null, input.query.version ?? null, input.query.id ?? null, input.query.updated ?? null];
  const where: string[] = [], binds: (string | number)[] = [];
  if (input.query.status) { where.push('i.status = ?'); binds.push(input.query.status); }
  if (input.query.dirty) { where.push('i.dirty = ?'); binds.push(input.query.dirty === 'true' ? 1 : 0); }
  if (input.query.id) { where.push('i.id = ?'); binds.push(input.query.id); }
  if (input.query.updated) { where.push('i.updated = ?'); binds.push(input.query.updated); }
  if (input.query.version) { where.push('i.version = ?'); binds.push(Number(input.query.version)); }
  // Hidden items are absent and hidden working copies read as their public version (private-access.ts).
  const items = visibleItemsSql(context.access);
  filters.push(items === 'items' ? null : 'restricted');
  return success(await cursorPage<ItemRow & { authored_kind: 'fragment' | 'thread' }, ReturnType<typeof itemResource> & { pins: { version: number; kind: 'fragment' | 'thread' }[] }>(context.env.DB, input.query, {
    name: 'items', filters, domains: ['items'], binds,
    sql: `SELECT i.*, ${authoredItemKindSql('p')} AS authored_kind FROM ${items} i LEFT JOIN versions p ON p.item_id=i.id AND p.version=i.version-1${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`,
    order: [{ column: 'updated', direction: 'desc' }, { column: 'id', direction: 'desc' }],
    project: async rows => {
      // Frozen links, without history bodies. The projection is inside the generation guard.
      const pins = rows.length ? (await context.env.DB.prepare(`SELECT item_id, version, ${pinKindSql} AS kind FROM versions WHERE pinned = 1 AND item_id IN (${rows.map(() => '?').join(',')}) ORDER BY version`).bind(...rows.map(row => row.id)).all<{ item_id: string; version: number; kind: 'fragment' | 'thread' }>()).results : [];
      return rows.map(row => ({ ...itemResource(row, row.authored_kind), pins: pins.filter(pin => pin.item_id === row.id).map(({ version, kind }) => ({ version, kind })) }));
    },
  }));
};
// Owner DTOs feed HTML previews. Sanitize copies, not immutable version rows or
// public protocol snapshots, so legacy bakes cannot regain browser authority.
async function presentVersion(row: Parameters<typeof versionResource>[0]) {
  return versionResource({ ...row, content_html: await sanitizeHtml(row.content_html) });
}
async function presentVersions(db: D1Database, rows: VersionRow[]) {
  const classes = rows.length ? (await db.prepare('SELECT * FROM change_class WHERE item_id = ? AND version IN (SELECT value FROM json_each(?))').bind(rows[0].item_id, JSON.stringify(rows.map(row => row.version))).all<ChangeClassRow>()).results : [];
  return Promise.all(rows.map(async row => {
    const cls = classes.find(value => value.version === row.version);
    return { ...await presentVersion(row), changeClass: cls ? { category: cls.category, model: cls.model, probability: cls.probability, classifiedAt: cls.classified_at, overridden: cls.overridden === 1 } : null };
  }));
}
const getItemSummaryOperation = async (context: OperationContext) => success(await context.env.DB.prepare(`SELECT COUNT(*) AS 'all', COALESCE(SUM(version=0),0) AS drafts, COALESCE(SUM(dirty=1 AND status='public'),0) AS changes, COALESCE(SUM(status='public'),0) AS public, COALESCE(SUM(status='withdrawn'),0) AS withdrawn FROM ${visibleItemsSql(context.access)} i`).first());
const getItemOperation = async (context: OperationContext, input: OperationInput) => {
  const detail = await itemDetail(context.env.DB, input.path.id, visibleItemsSql(context.access));
  if (!detail) return failure('not-found', { error: 'not found' });
  const publicBase = deploymentUrls(context.url, context.env).publicBase;
  // Pins and hopper memberships in one statement: a read batch of 50 items stays within its binding-call cap.
  const rows = (await context.env.DB.prepare(`SELECT 'pin' AS row, version, ${pinKindSql} AS kind, NULL AS hopper_id, NULL AS name, NULL AS public FROM versions WHERE item_id = ? AND pinned = 1
    UNION ALL SELECT 'hopper', NULL, NULL, h.id, h.name, h.public FROM hopper_items hi JOIN hoppers h ON h.id = hi.hopper_id WHERE hi.subscription_id = '~own' AND hi.remote_id = ?
    ORDER BY row DESC, version, name`).bind(detail.item.id, detail.item.id).all<{ row: 'pin' | 'hopper'; version: number; kind: 'fragment' | 'thread'; hopper_id: string; name: string; public: number }>()).results;
  const pins = rows.filter(row => row.row === 'pin').map(({ version, kind }) => ({ version, kind }));
  return success({
    ...itemResource(detail.item, detail.kind), pins,
    media: detail.media.map(row => mediaResource(row, publicBase)),
    publishedMedia: detail.publishedMedia.map(row => mediaResource(row, publicBase)),
    published: detail.published ? (await presentVersions(context.env.DB, [detail.published]))[0] : null,
    // The hoppers this item is a member of, so making it public can say where it will appear.
    hoppers: rows.filter(row => row.row === 'hopper').map(row => ({ id: row.hopper_id, name: row.name, public: row.public === 1 })),
  });
};
const listItemVersionsOperation = async (context: OperationContext, input: OperationInput) => {
  if (!await getItem(context.env.DB, input.path.id)) return failure('not-found', { error: 'not found' });
  return success(await cursorPage<VersionRow, Awaited<ReturnType<typeof presentVersions>>[number]>(context.env.DB, input.query, {
    name: 'item-versions', filters: [input.path.id, input.query.version ?? null], domains: ['items'],
    sql: `SELECT * FROM versions WHERE item_id = ?${input.query.version ? ' AND version = ?' : ''}`, binds: [input.path.id, ...(input.query.version ? [Number(input.query.version)] : [])],
    order: [{ column: 'version', direction: 'desc' }], project: rows => presentVersions(context.env.DB, rows),
  }));
};
// Private versions (decision #94) are listed apart from public ones, newest
// first; they stay after the item goes public, as studio history.
const listPrivateVersionsOperation = async (context: OperationContext, input: OperationInput) => {
  if (!await getItem(context.env.DB, input.path.id)) return failure('not-found', { error: 'not found' });
  return success(await cursorPage<PrivateVersionRow, { itemId: string; version: number; contentMd: string; contentHtml: string; publishedAt: string; note: string | null }>(context.env.DB, input.query, {
    name: 'private-versions', filters: [input.path.id], domains: ['items'],
    sql: 'SELECT * FROM private_versions WHERE item_id = ?', binds: [input.path.id],
    order: [{ column: 'version', direction: 'desc' }],
    project: rows => rows.map(row => ({ itemId: row.item_id, version: row.version, contentMd: row.content_md, contentHtml: row.content_html, publishedAt: row.published_at, note: row.note })),
  }));
};
const getSettingsOperation = async (context: OperationContext, input: OperationInput) => success(settingsResource(await getSettings(context.env.DB), context.env.MEDIA_BODY_LIMIT));
const listSubscriptionsOperation = async (context: OperationContext, input: OperationInput) => success(await cursorPage<SubscriptionRow, ReturnType<typeof subscriptionResource>>(context.env.DB, input.query, {
  name: 'subscriptions', domains: ['subscriptions'], sql: 'SELECT * FROM subscriptions',
  order: [{ column: 'created', direction: 'asc' }, { column: 'id', direction: 'asc' }], project: rows => rows.map(subscriptionResource),
}));
const getSubscriptionOperation = async (context: OperationContext, input: OperationInput) => {
  const sub = await getSubscription(context.env.DB, input.path.id);
  return sub ? success(subscriptionResource(sub)) : failure('not-found', { error: "not found" });
};
const listHoppersOperation = async (context: OperationContext, input: OperationInput) => success(await cursorPage<HopperRow, ReturnType<typeof hopperResource>>(context.env.DB, input.query, {
  name: 'hoppers', domains: ['hopper_catalog'], sql: 'SELECT * FROM hoppers',
  order: [{ column: 'created', direction: 'asc' }, { column: 'id', direction: 'asc' }], project: rows => rows.map(hopperResource),
}));
/** A hopper's own private or tainted members, left out for an access without owner:private. */
const HIDE_OWN_PRIVATE = ` AND NOT (subscription_id = '~own' AND remote_id IN (SELECT id FROM items i WHERE ${hiddenItemSql("i")}))`;
const getHopperOperation = async (context: OperationContext, input: OperationInput) => {
  const hopper = await getHopper(context.env.DB, input.path.id);
  if (!hopper) return failure('not-found', { error: 'not found' });
  const counts = await context.env.DB.prepare(`SELECT COUNT(*) AS total, COUNT(DISTINCT CASE WHEN subscription_id <> '~own' THEN subscription_id END) AS source_count FROM hopper_items WHERE hopper_id = ?${seesPrivate(context.access) ? '' : HIDE_OWN_PRIVATE}`).bind(hopper.id).first<{ total: number; source_count: number }>();
  return success({ hopper: hopperResource(hopper), total: counts?.total ?? 0, sourceCount: counts?.source_count ?? 0 });
};
const listHopperMembershipsOperation = async (context: OperationContext, input: OperationInput) => {
  if (!await getHopper(context.env.DB, input.path.id)) return failure('not-found', { error: 'not found' });
  return success(await cursorPage<HopperItemRow, ReturnType<typeof membershipResource> & { item: ReturnType<typeof importedResource> | null }>(context.env.DB, input.query, {
    // A restricted list leaves hidden members out, so it depends on their visibility: a member's
    // status or taint change moves `hoppers` (migration 0065), and an unrelated edit expires nothing (law 7).
    name: 'hopper-memberships', filters: [input.path.id, seesPrivate(context.access)], domains: ['hoppers', 'subscriptions'],
    sql: `SELECT * FROM hopper_items WHERE hopper_id = ?${seesPrivate(context.access) ? '' : HIDE_OWN_PRIVATE}`, binds: [input.path.id],
    order: [{ column: 'added_at', direction: 'desc' }, { column: 'subscription_id', direction: 'asc' }, { column: 'remote_id', direction: 'asc' }],
    project: async rows => {
      const bodies = (await tupleRead<ImportedItemRow>(context.env.DB, rows.map(row => [row.subscription_id, row.remote_id]), values => `SELECT * FROM imported_items WHERE (subscription_id, remote_id) IN ${values}`)).results;
      return Promise.all(rows.map(async row => {
        const body = bodies.find(item => item.subscription_id === row.subscription_id && item.remote_id === row.remote_id);
        return { ...membershipResource(row), item: body ? importedResource({ ...body, content_html: await sanitizeHtml(body.content_html) }) : null };
      }));
    },
  }));
};
const listSignalsOperation = async (context: OperationContext, input: OperationInput) => success(await cursorPage<SignalRow, ReturnType<typeof signalResource>>(context.env.DB, input.query, {
  name: 'signals', domains: ['signals'], sql: 'SELECT * FROM signals',
  order: [{ column: 'at', direction: 'desc' }, { column: 'subscription_id', direction: 'asc' }, { column: 'remote_id', direction: 'asc' }], project: rows => rows.map(signalResource),
}));
const listMentionsOperation = async (context: OperationContext, input: OperationInput) => {
  const query = input.query, direction = query.direction ?? 'inbound';
  const inboundOnly = ['targetItemId', 'verifiedAt', 'verifiedAtNull', 'lastSeen'];
  if (direction === 'outbound' && inboundOnly.some(key => query[key] !== undefined) ||
      direction === 'inbound' && query.created !== undefined ||
      query.verifiedAt !== undefined && query.verifiedAtNull !== undefined)
    return failure('invalid-input', { error: 'Mention filters do not match the selected direction or combine verifiedAt with verifiedAtNull' });
  const fields = direction === 'inbound'
    ? [['targetItemId', 'target_item_id'], ['verifiedAt', 'verified_at'], ['verifiedAtNull', 'verified_at'], ['lastSeen', 'last_seen'], ['id', 'id']] as const
    : [['created', 'created'], ['id', 'id']] as const;
  const where: string[] = direction === 'inbound' ? ["status IN ('verified','gone')"] : [];
  const binds: (string | null)[] = [], filters: (string | null)[] = [];
  for (const [key, column] of fields) {
    if (query[key] === undefined) { filters.push(null); continue; }
    const value = key === 'verifiedAtNull' ? null : query[key];
    where.push(`${column} IS ?`); binds.push(value); filters.push(query[key]);
  }
  // Preserve every existing unfiltered v1 cursor identity.
  const identity = fields.some(([key]) => query[key] !== undefined) ? [direction, ...filters] : [direction];
  const sql = `SELECT * FROM ${direction === 'inbound' ? 'mentions_in' : 'mentions_out'}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`;
  const page = direction === 'outbound'
    ? await cursorPage<MentionOutRow, ReturnType<typeof outboundMentionResource>>(context.env.DB, query, {
        name: 'mentions', filters: identity, domains: ['mentions'], sql, binds,
        order: [{ column: 'created', direction: 'desc' }, { column: 'id', direction: 'asc' }], project: rows => rows.map(outboundMentionResource),
      }, context.conditionalSnapshot)
    : await cursorPage<MentionInRow, ReturnType<typeof mentionResource>>(context.env.DB, query, {
        name: 'mentions', filters: identity, domains: ['mentions'], sql, binds,
        order: [{ column: 'verified_at', direction: 'desc' }, { column: 'last_seen', direction: 'desc' }, { column: 'id', direction: 'asc' }], project: rows => rows.map(mentionResource),
      }, context.conditionalSnapshot);
  return success({ ...page, direction });
};
const listMentionGroupsOperation = async (context: OperationContext, input: OperationInput) => success(await mentionGroups(context.env.DB, input.query, context.conditionalSnapshot));
const getMentionSummaryOperation = async (context: OperationContext) => success(await mentionSummary(context.env.DB));
const listInteractionsOperation = async (context: OperationContext, input: OperationInput) => {
  const query = input.query, where: string[] = [], binds: (string | number)[] = [];
  for (const field of ['kind', 'id', 'at'] as const) if (query[field] !== undefined) { where.push(`${field} = ?`); binds.push(field === 'id' ? Number(query[field]) : query[field]); }
  return success(await cursorPage<InteractionRow, ReturnType<typeof interactionResource>>(context.env.DB, query, {
    name: 'interactions', filters: [query.kind ?? null, query.id ?? null, query.at ?? null], domains: ['interactions', 'imports', 'subscriptions'],
    sql: `SELECT * FROM interactions${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`, binds,
    order: [{ column: 'at', direction: 'desc' }, { column: 'id', direction: 'desc' }],
    project: async rows => (await withLabels(context.env.DB, rows)).map(interactionResource),
  }));
};
const getAiModelsOperation = async (context: OperationContext, input: OperationInput) => {
  const configured = configuredProviders(context.env);
  return success({
    // Names only: never a key's value, a base_url (it may be a private
    // endpoint) or request params.
    providers: Object.entries(MODELS.providers).map(([id, p]) => ({
      id,
      label: p.label,
      ...(p.key_secret ? { keySecret: p.key_secret } : {}),
      ...(p.api === "workers-ai" ? { binding: bindingName(p) } : {}),
      configured: configured[id] ?? false,
    })),
    // A decision model is marked so Settings lists it only for the classifier.
    models: MODELS.models.map(({ id, provider, label, note }) => ({ id, provider, label, ...(note ? { note } : {}), ...(isDecisionModel(id) ? { kind: "decision" as const } : {}) })),
    local: MODELS.local,
  });
};
const getSignalSummaryOperation = async (context: OperationContext) => success(await context.env.DB.prepare(`SELECT COALESCE(SUM(thumb=1),0) AS liked, COALESCE(SUM(thumb=-1),0) AS disliked, (SELECT COUNT(*) FROM interactions) AS activity FROM signals`).first());
const listThumbsOperation = async (context: OperationContext, input: OperationInput) => {
  const query = input.query, where: string[] = [], binds: (string | number)[] = [];
  for (const [field, column] of [['thumb', 'thumb'], ['at', 'at'], ['subscriptionId', 'subscription_id'], ['remoteId', 'remote_id']] as const) if (query[field] !== undefined) { where.push(`sig.${column} = ?`); binds.push(field === 'thumb' ? Number(query[field]) : query[field]); }
  return success(await cursorPage<{ thumb: 1 | -1; at: string; origin: string; remote_id: string; cursor_sub: string }, ReturnType<typeof thumbResource>>(context.env.DB, query, {
    name: 'thumbs', filters: [query.thumb ?? null, query.at ?? null, query.subscriptionId ?? null, query.remoteId ?? null], binds, domains: ['signals', 'thumb_labels', 'subscriptions'],
    sql: `SELECT sig.thumb, sig.at, sub.origin, sig.remote_id, sig.subscription_id AS cursor_sub FROM signals sig JOIN subscriptions sub ON sub.id = sig.subscription_id${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`,
    order: [{ column: 'at', direction: 'desc' }, { column: 'cursor_sub', direction: 'asc' }, { column: 'remote_id', direction: 'asc' }],
    project: async rows => (await withLabels(context.env.DB, rows)).map(row => thumbResource({ ...row, subscription_id: row.cursor_sub })),
  }));
};
// `read_state: true` advertises that imported entries carry the owner's
// readVersion, so a client can tell "unread" from "this server keeps none".
const mentioning = async (context: OperationContext, input: OperationInput) => {
  if (input.query.mentions !== 'true') return undefined;
  const settings = await getSettings(context.env.DB);
  return ownMentionTargets(settings.author_url, siteOrigin(settings, context.url, normalizeMount(context.env.MOUNT)));
};
const backgroundRules = async (context: OperationContext) => enabledRules((await getSettings(context.env.DB)).bg_rules);
const listReadingOperation = async (context: OperationContext, input: OperationInput) => {
  const settings = await getSettings(context.env.DB);
  const order = input.query.order === 'newest' || input.query.order === 'pace-layered' ? input.query.order : settings.reader_order;
  return success({ ...await readingData(context.env.DB, { ...input.query, limit: input.query.limit ?? 25 }, input.query.sub, readingKind(input.query.kind), input.query.background === 'true', input.query.hopper, await mentioning(context, input), enabledRules(settings.bg_rules), input.query.shelf === 'true', order, input.query.raw === 'true', !seesPrivate(context.access)), readState: true as const, readStateClear: true as const });
};
const getReadingSummaryOperation = async (context: OperationContext, input: OperationInput) => success(await readingSummary(context.env.DB, input.query.sub, readingKind(input.query.kind), input.query.background === 'true', input.query.hopper, await mentioning(context, input), await backgroundRules(context), input.query.shelf === 'true', input.query.raw === 'true', !seesPrivate(context.access)));
// Imported items only, keyset-paged, for clients that author from what they read (studio#11).
const listImportedReadingOperation = async (context: OperationContext, input: OperationInput) => {
  return success(await importedReading(context.env.DB, input.query.cursor, Number(input.query.limit ?? IMPORTED_READING_DEFAULT)));
};
function readingKind(raw: string | undefined): "thread" | "fragment" | undefined {
  return raw === "thread" || raw === "fragment" ? raw : undefined;
}
const getImportedItemOperation = async (context: OperationContext, input: OperationInput) => {
  const row = await getImportedItem(context.env.DB, input.path.sub, input.path.id);
  return row ? success(importedResource({ ...row, content_html: await sanitizeHtml(row.content_html) })) : failure('not-found', { error: "not found" });
};
// History of an imported item (#40), read from its origin on demand. Blyg
// subscriptions only: an L0 feed has no item documents and no versions.
export async function blygSubscription(db: D1Database, id: string) {
  const sub = await getSubscription(db, id);
  return sub && sub.kind === "blyg" ? sub : null;
}
const getImportedHistoryOperation = async (context: OperationContext, input: OperationInput) => {
  const sub = await blygSubscription(context.env.DB, input.path.sub);
  if (!sub) return failure('not-found', { error: "not a blyg subscription" });
  const got = await fetchImportedHistory(platformFetchFor(context.env), sub, input.path.id);
  return got.ok ? success(got.value) : modelFailure({ error: got.error }, got.status);
};
const getImportedVersionOperation = async (context: OperationContext, input: OperationInput) => {
  const sub = await blygSubscription(context.env.DB, input.path.sub);
  if (!sub) return failure('not-found', { error: "not a blyg subscription" });
  const got = await fetchPublicVersion(platformFetchFor(context.env), sub, input.path.id, Number(input.path.v));
  return got.ok ? success({ version: got.value.version, contentMd: got.value.content_md, note: got.value.note, pinned: got.value.pinned }) : modelFailure({ error: got.error }, got.status);
};
// Following links out of an entry (0.49.0). `peekItem` reads one item from its own blyg
// without subscribing; `classifyLinks` says which of an entry's links name blyg items.
const peekItemOperation = async (context: OperationContext, input: OperationInput) => {
  const got = await peekItem(context.env.DB, platformFetchFor(context.env), input.query.origin ?? "", input.query.id ?? "");
  return got.ok ? success({ origin: got.value.origin, id: got.value.id, kind: got.value.kind, version: got.value.version, contentHtml: got.value.content_html, page: got.value.page, url: got.value.url, stubOf: got.value.stub_of, forkedFrom: got.value.forked_from, subscriptionId: got.value.subscription_id }) : modelFailure({ error: got.error }, got.status);
};
const classifyLinksOperation = async (context: OperationContext, input: OperationInput) => {
  const { urls } = (input.body as { urls: string[] });
  const settings = await getSettings(context.env.DB);
  const ourOrigin = siteOrigin(settings, context.url, normalizeMount(context.env.MOUNT));
  return success({ links: await classifyLinks(context.env.DB, platformFetchFor(context.env), urls, ourOrigin, new Date().toISOString()) });
};
const listBrowseOperation = async (context: OperationContext, input: OperationInput) => {
  const where: string[] = [], binds: (string | number)[] = [];
  if (input.query.trail) { where.push('trail = ?'); binds.push(input.query.trail); }
  if (input.query.id) { where.push('id = ?'); binds.push(Number(input.query.id)); }
  // The owner's reader logs every entry it opens, a private one with its title (F4, session 86):
  // a caller who cannot see an item does not see the steps that name it.
  const withPrivate = seesPrivate(context.access);
  if (!withPrivate) where.push(`remote_id NOT IN (SELECT i.id FROM items i WHERE ${hiddenItemSql('i')})`);
  return success(await cursorPage<BrowseRow, ReturnType<typeof browseResource>>(context.env.DB, input.query, {
    name: 'browse', filters: [input.query.trail ?? null, input.query.id ?? null, withPrivate], domains: ['browse', 'items'],
    sql: `SELECT * FROM browse_log${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`, binds,
    order: [{ column: 'id', direction: 'desc' }], project: rows => rows.map(browseResource),
  }));
};
const logBrowseOperation = async (context: OperationContext, input: OperationInput) => {
  const b = (input.body as { trail: string; parentId?: number | null; origin: string; remoteId: string; version?: number | null; via: BrowseVia; title?: string | null });
  const id = await recordBrowse(context.env.DB, { trail: b.trail, parentId: b.parentId, origin: b.origin, remoteId: b.remoteId, version: b.version, via: b.via, title: b.title, at: new Date().toISOString() });
  return created({ id });
};
const clearBrowseOperation = async (context: OperationContext, input: OperationInput) => {
  await clearBrowse(context.env.DB, input.query.trail);
  return success({ ok: true });
};
const getUpdateStateOperation = async (context: OperationContext, input: OperationInput) => {
  const [settings, map] = await Promise.all([getSettings(context.env.DB), getSettingsMap(context.env.DB)]);
  context.defer(maybeCheckForUpdate(context.env.DB, settings, map, Date.now()).catch(() => {}));
  return success({ ...(map.update_checked_at ? { updateCheckedAt: map.update_checked_at } : {}), ...(map.update_latest_seen ? { updateLatestSeen: map.update_latest_seen } : {}) });
};
const getMentionSourceOperation = async (context: OperationContext, input: OperationInput) => {
  const row = await getInbound(context.env.DB, input.path.id);
  if (!row) return failure('not-found', { error: "not found" });
  const holder = await context.env.DB.prepare("SELECT s.id AS id FROM imported_items ii JOIN subscriptions s ON s.id = ii.subscription_id WHERE ii.remote_id = ? AND s.origin = ? AND s.hopper_feed IS NULL LIMIT 1").bind(row.source_id, row.source_origin).first<{ id: string }>();
  const subscription = await context.env.DB.prepare("SELECT * FROM subscriptions WHERE origin = ? AND (hopper_feed IS NULL OR hopper_feed = '') ORDER BY created LIMIT 1")
    .bind(row.source_origin).first<SubscriptionRow>();
  return success({ holder: holder?.id ?? null, subscription: subscription ? subscriptionResource(subscription) : null });
};
const getForkOptionsOperation = async (context: OperationContext, input: OperationInput) => {
  const settings = await getSettings(context.env.DB), mount = normalizeMount(context.env.MOUNT);
  const ourOrigin = siteOrigin(settings, context.url, mount);
  const sub = input.query.sub;
  const fromSub = sub ? (await listSubscriptions(context.env.DB)).find((s) => s.id === sub)?.origin : undefined;
  const origin = normalizeOrigin(fromSub ?? input.query.origin) ?? ourOrigin;
  const result = await forkablePins(context.env.DB, origin, input.query.id ?? "", ourOrigin, mentionFetchFor(context.env));
  return success({ ...result, origin, ourOrigin });
};
const previewOperation = async (context: OperationContext, input: OperationInput) => {
  const mount = normalizeMount(context.env.MOUNT);
  const body = (input.body as { contentMd?: string });
  if ((body as { kind?: string }).kind === "thread") return threadPreview(context, input);
  const handles = await consumeHandles(context.env.DB, previewComments(body.contentMd ?? ""));
  const tk = annotateTkPreview(handles.text);
  // `[[id]]` resolves in the preview too, so an unresolvable link is visible
  // before publish rejects it — same contract as an unresolvable directive.
  const origin = siteOrigin(await getSettings(context.env.DB), context.url, mount);
  const links = withMentionCards(await previewInternalLinks(context.env.DB, tk.text, origin, !seesPrivate(context.access)), handles.cards);
  // Links inside generated blocks resolve here too, as at publish (studio#14).
  const blocks = await resolveBlockLinks(tk, async (md) => withMentionCards(await previewInternalLinks(context.env.DB, md, origin, !seesPrivate(context.access)), handles.cards));
  const html = [links, ...blocks.docs].reduce((acc, doc) => applyInternalLinks(acc, doc), tk.finish(renderMarkdown(links.text)));
  return success({ html, scopes: await scopeSummariesWithSources(context.env.DB, parseScopes(body.contentMd ?? "").scopes, seesPrivate(context.access)), linkErrors: [...links.errors, ...blocks.errors], ...(handles.unresolved.length ? { unresolvedHandles: handles.unresolved } : {}) });
};

/**
 * Read one past version for the editor's history viewer. Studio-only: the
 * stored `content_html` of any version, pinned or not — unlike the public
 * `items/{id}/vN.json` surface, which serves pinned versions only (§2.8).
 * Reading history locally is not the same act as promising it publicly.
 */
const getVersionOperation = async (context: OperationContext, input: OperationInput) => {
  const item = await getItem(context.env.DB, input.path.id);
  if (!item) return failure('not-found', { error: "not found" });
  const version = Number(input.path.v);
  const row = await getVersion(context.env.DB, item.id, version);
  if (!row) return failure('not-found', { error: "version not found" });
  return success(await presentVersion(row));
};

/**
 * The bracket palette's candidate list (§3.2). Searches everything v0.3 lets a
 * thread transclude: own published items of **either** kind (nesting is legal
 * from this version) and imported blyg items (`current`, non-L0) — which is
 * what makes quoting follow reading. The route keeps its 0.1 name; only its
 * subject widened.
 *
 * One list serves both bracket forms, and that is not a convenience: `[[id]]`
 * resolves through `resolveTarget` too — "by the same order", §10.1 — so the
 * set of ids a link can name *is* the set a directive can name. A second
 * endpoint would be a second copy of that rule, free to drift from it.
 */
const SEARCH_PAGE = 20;

const searchOperation = async (context: OperationContext, input: OperationInput) => {
  const source = input.query.source === "mine" || input.query.source === "imported" ? input.query.source : "all";
  const sub = input.query.sub || undefined;
  // Opt-in, for the compose page: own drafts and unpublished changes match by
  // their working copy. The default stays exactly what resolveTarget accepts.
  const drafts = input.query.include === "drafts";
  const withPrivate = seesPrivate(context.access);
  const order = input.query.sort === "oldest" ? "ASC" : "DESC";
  const words = searchWords(input.query.q ?? "");
  const indexedWords = words.filter(canIndexSearchWord);
  const unindexedWords = words.filter(word => !canIndexSearchWord(word));
  // Quote each word as a literal phrase so punctuation and FTS operators in
  // the input stay literal. Use the same ASCII fold as SQLite lower().
  const match = indexedWords.map(word => `"${word.replace(/[A-Z]/g, letter => letter.toLowerCase()).replaceAll('"', '""')}"`).join(' AND ');
  const remainingMatch = unindexedWords.map(() => ' AND (instr(d.search_body, lower(?)) > 0 OR instr(d.search_id, lower(?)) > 0)').join('');
  const remainingBinds = unindexedWords.flatMap(word => [word, word]);
  const parts: { sql: string; binds: string[] }[] = [];
  const searchSource = (scope: 'working' | 'published' | 'imported', table: string, key: string) => {
    const subscription = scope === 'imported' ? sub : undefined;
    if (!match) {
      return { from: table, where: subscription ? ' AND s.id = ?' : '', binds: subscription ? [subscription] : [] };
    }
    const scopeMatch = `scope : "${scope}" AND {search_id search_body} : (${match})`;
    const expression = subscription ? `? || ' AND search_subscription : ":' || hex(?) || ':"'` : '?';
    // Force candidate lookup by key even when the subscription or cursor can
    // also supply an index. MATCH must be the outer loop for a text search.
    return {
      from: `search_fts(${expression}) f CROSS JOIN search_documents d ON d.rowid = f.rowid CROSS JOIN ${table} ON ${key}`,
      where: remainingMatch,
      binds: subscription ? [scopeMatch, subscription, ...remainingBinds] : [scopeMatch, ...remainingBinds],
    };
  };
  const searchable = !words.length || !!match;
  // The same source choices own both SQL inclusion and cursor dependencies.
  const ownSource = searchable && source !== "imported" && !sub;
  const importedSource = searchable && source !== "mine";
  if (ownSource && drafts) {
    // A clean published item's working copy is its published text, so one
    // match on i.content_md covers drafts, unpublished changes and the rest.
    const { from, where, binds } = searchSource('working', 'items i', 'i.id = d.item_id');
    parts.push({ binds, sql: `SELECT 'mine' AS source, i.id AS id, CASE WHEN i.dirty = 1 OR i.version = 0 THEN NULL ELSE v.content_html END AS html,
        i.version AS version, i.updated AS updated, i.kind AS kind,
        NULL AS subscription_id, NULL AS source_title, NULL AS origin,
        CASE WHEN i.dirty = 1 OR i.version = 0 THEN i.content_md END AS draft_md, i.status = 'private' AS is_private
      FROM ${from} LEFT JOIN versions v ON v.item_id = i.id AND v.version = i.version
      WHERE i.status IN ('public', 'draft'${withPrivate ? ", 'private'" : ''}) AND i.kind IN ('fragment', 'thread')${withPrivate ? '' : ` AND ${readableWorkingCopySql('i')}`}${where}` });
    if (!withPrivate) {
      // A hidden working copy is matched by its latest public version instead (Q2, session 85).
      const published = searchSource('published', 'items i', 'i.id = d.item_id');
      parts.push({ binds: published.binds, sql: `SELECT 'mine' AS source, i.id AS id, v.content_html AS html, i.version AS version, i.updated AS updated, i.kind AS kind,
          NULL AS subscription_id, NULL AS source_title, NULL AS origin, NULL AS draft_md, 0 AS is_private
        FROM ${published.from} CROSS JOIN versions v ON v.item_id = i.id AND v.version = i.version
        WHERE i.status = 'public' AND ${hiddenWorkingCopySql('i')} AND i.kind IN ('fragment', 'thread')${published.where}` });
    }
  } else if (ownSource) {
    const { from, where, binds } = searchSource('published', 'items i', 'i.id = d.item_id');
    parts.push({ binds, sql: `SELECT 'mine' AS source, i.id AS id, v.content_html AS html, i.version AS version, i.updated AS updated, i.kind AS kind,
        NULL AS subscription_id, NULL AS source_title, NULL AS origin, NULL AS draft_md, 0 AS is_private
      FROM ${from} CROSS JOIN versions v ON v.item_id = i.id AND v.version = i.version
      WHERE i.status = 'public' AND i.kind IN ('fragment', 'thread')${where}` });
  }
  if (importedSource) {
    // Exactly what resolveTarget will accept at publish, so the picker never
    // offers something the author then can't publish.
    const { from, where, binds } = searchSource('imported', 'imported_items ii', 'ii.subscription_id = d.subscription_id AND ii.remote_id = d.item_id');
    parts.push({ binds, sql: `SELECT 'imported' AS source, ii.remote_id AS id, ii.content_html AS html,
        CASE WHEN ii.state = 'current' THEN ii.version ELSE ii.pinned_version_retained END AS version,
        ii.observed_at AS updated, ii.kind AS kind, s.id AS subscription_id, s.title AS source_title, s.origin AS origin, NULL AS draft_md, 0 AS is_private
      FROM ${from} CROSS JOIN subscriptions s ON s.id = ii.subscription_id
      WHERE ii.l0 = 0 AND (ii.state = 'current' OR ii.pinned_version_retained IS NOT NULL)${where}` });
  }
  type Row = { source: 'mine' | 'imported'; id: string; html: string | null; version: number; updated: string; kind: string; subscription_id: string | null; source_title: string | null; origin: string | null; is_private: number | null; draft_md: string | null };
  return success(await cursorPage(context.env.DB, { ...input.query, limit: input.query.limit ?? SEARCH_PAGE }, {
    name: 'search', filters: [words, source, sub ?? null, order, drafts, withPrivate], domains: ownSource ? importedSource ? ['items', 'imports', 'subscriptions'] : ['items'] : importedSource ? ['imports', 'subscriptions'] : [],
    // FTS drives the source, so separate cursor ranges would repeat the same MATCH.
    combineRanges: Boolean(match),
    sql: parts.length ? parts.map(part => part.sql).join(' UNION ALL ') : 'SELECT NULL AS source, NULL AS id, NULL AS updated, NULL AS subscription_id, 0 AS is_private WHERE 0',
    binds: parts.flatMap(part => part.binds),
    order: ['updated', 'id', 'source', 'subscription_id'].map(column => ({ column, direction: order === 'ASC' ? 'asc' as const : 'desc' as const })),
    project: (rows: Row[]) => rows.map((r) => {
    // From rendered HTML, not markdown source — the picker showed literal
    // "#"/"*" markers otherwise, same bug class as the index rows.
    // A draft has no rendered HTML yet: its excerpt comes from the working copy.
    const html = r.draft_md !== null ? renderMarkdown(withoutComments(r.draft_md)) : r.html ?? "";
    const excerpt = clampText(plainTextFromHtml(markPlain(stripTransclusionQuotes(html))) || plainTextFromHtml(markPlain(html)), 140);
    const label = linkLabel(html, r.kind);
    const excerptAsHtml = excerptHtml(html, 300);
    const sourceTitle = r.source === "mine" ? null : r.source_title || (r.origin ? new URL(r.origin).host : null);
    return {
      id: r.id,
      excerpt,
      excerptHtml: excerptAsHtml,
      label,
      version: r.version,
      updated: r.updated,
      // Pre-0.29 field, kept for existing clients: the kind for own items, the source for imports.
      badge: r.source === "mine" ? r.kind : (sourceTitle ?? ""),
      source: r.source,
      kind: r.kind === "thread" ? ("thread" as const) : ("fragment" as const),
      subscriptionId: r.subscription_id,
      sourceTitle: sourceTitle,
      ...(drafts && r.source === "mine" ? { draft: r.draft_md !== null && !r.is_private } : {}),
      ...(r.is_private ? { private: true as const } : {}),
    };
    }),
  }));
};


/** A line no author writes, standing in for a `![[+ …]]` span while the rest renders. */
const tangleToken = (i: number) => `\uE010tangle${i}\uE010`;
const TANGLE_TOKEN_P = /<p>\uE010tangle(\d+)\uE010<\/p>/g;
const TANGLE_TOKEN = /\uE010tangle(\d+)\uE010/g;

/**
 * A thread's `![[+ …]]` spans as the preview shows them (tangling-plan §2.6):
 * each rendered on its own, as the new item it will be, in a quote marked
 * "new item". The rest of the thread renders with a token in each span's place.
 */
async function previewTangles(db: D1Database, md: string, origin: string, restricted: boolean) {
  const { spans } = parseTangles(md);
  if (!spans.length) return { md, finish: (html: string) => html, errors: [] as unknown[] };
  let text = "";
  let last = 0;
  spans.forEach((span, i) => {
    // A quoted span is a block of its own; a placeholder stays in its sentence.
    text += span.kind === "link" ? `${md.slice(last, span.start)}${tangleToken(i)}` : `${md.slice(last, span.start)}\n${tangleToken(i)}\n\n`;
    last = span.end;
  });
  text += md.slice(last);
  const errors: unknown[] = [];
  const rendered = await Promise.all(spans.map(async (span) => {
    if (span.kind === "link") return "";
    const links = await previewInternalLinks(db, span.text, origin, restricted);
    const resolved = await previewTransclusions(db, links.text, undefined, undefined, restricted);
    errors.push(...links.errors, ...resolved.errors);
    return applyInternalLinks(resolved.html, links);
  }));
  const finish = (html: string) =>
    html
      .replace(TANGLE_TOKEN_P, (_whole, i: string) => `<blockquote class="blyg-tangle-new"><p class="blyg-tangle-label">new item</p>${rendered[Number(i)]}</blockquote>`)
      .replace(TANGLE_TOKEN, (_whole, i: string) => `<span class="blyg-tangle-link" title="new item, linked">${escapeHtml(spans[Number(i)].text)}</span>`);
  return { md: text, finish, errors };
}

async function threadPreview(context: OperationContext, input: OperationInput) {
  const body = (input.body as { contentMd?: string; itemId?: string });
  const restricted = !seesPrivate(context.access);
  const tangles = await previewTangles(context.env.DB, body.contentMd ?? "", siteOrigin(await getSettings(context.env.DB), context.url, normalizeMount(context.env.MOUNT)), restricted);
  const handles = await consumeHandles(context.env.DB, previewComments(tangles.md));
  const tk = annotateTkPreview(handles.text);
  // item_id is the thread being edited — the DAG check needs it, so the
  // preview rejects a circular quote at exactly the point publish would.
  const mount = normalizeMount(context.env.MOUNT);
  const origin = siteOrigin(await getSettings(context.env.DB), context.url, mount);
  const links = withMentionCards(await previewInternalLinks(context.env.DB, tk.text, origin, !seesPrivate(context.access)), handles.cards);
  const blocks = await resolveBlockLinks(tk, async (md) => withMentionCards(await previewInternalLinks(context.env.DB, md, origin, !seesPrivate(context.access)), handles.cards));
  const resolved = await previewTransclusions(context.env.DB, links.text, body.itemId, tk, restricted);
  const html = [links, ...blocks.docs].reduce((acc, doc) => applyInternalLinks(acc, doc), tk.finish(resolved.html));
  return success({
    // The lines the public page puts under its quotes. Placeholders for quotes
    // that don't resolve have no entry to pair with, so they go without.
    // Spans go in after the provenance lines, which pair with quotes by position.
    html: tangles.finish(resolved.errors.length
      ? html
      : await injectNestedProvenance(context.env.DB, injectProvenance(html, await transclusionProvenance(context.env.DB, resolved.transclusions, mount)), mount)),
    errors: [...resolved.errors, ...links.errors, ...blocks.errors, ...tangles.errors],
    transclusions: resolved.transclusions,
    // Every scope in the working copy, comments included: generate addresses
    // them by that order, and a scope in a note can be generated like any other.
    scopes: await scopeSummariesWithSources(context.env.DB, parseScopes(body.contentMd ?? "").scopes, seesPrivate(context.access)),
    ...(handles.unresolved.length ? { unresolvedHandles: handles.unresolved } : {}),
  });
}
async function forkablePins(
  db: D1Database,
  origin: string,
  id: string,
  ourOrigin: string,
  fetchFn: import("./importer/http.ts").FetchLike,
): Promise<{ versions: { version: number; at: string; note: string | null }[]; error?: string }> {
  if (!id) return { versions: [], error: "no item named" };
  if (origin === ourOrigin) {
    const rows = await listVersions(db, id);
    return {
      versions: rows
        .filter((v) => v.pinned === 1 && versionState(v) !== 'withdrawn')
        .map((v) => ({ version: v.version, at: v.published_at, note: v.note })),
    };
  }
  let res, docUrl = itemUrl(origin, null, id);
  try {
    ({ res, url: docUrl } = await fetchOnSurface(db, origin, fetchFn, (s) => itemUrl(origin, s, id)));
  } catch {
    return { versions: [], error: `could not reach ${origin}` };
  }
  if (!res.ok) return { versions: [], error: `${docUrl} returned ${res.status}` };
  try {
    const doc = JSON.parse(await res.text()) as { changelog?: { version: number; at: string; note: string | null; pinned?: boolean }[] };
    const log = Array.isArray(doc.changelog) ? doc.changelog : [];
    return { versions: log.filter((v) => v.pinned === true).map((v) => ({ version: v.version, at: v.at, note: v.note ?? null })) };
  } catch {
    return { versions: [], error: "that origin's item document could not be parsed" };
  }
}

// Helpers (blygger-spec docs/helpers-plan.md): the catalogue, and catch-up.
const listHelpersOperation = async () => success({ helpers: HELPERS.map((h) => ({ ...h })) });
const catchUpOperation = async (context: OperationContext, input: OperationInput) => {
  const settings = await getSettings(context.env.DB);
  const body = input.body as { sub: string; remoteId: string };
  const result = await catchUp(context.env.DB, body, siteOrigin(settings, context.url, normalizeMount(context.env.MOUNT)));
  return result ? success(result) : failure('not-found', { error: "not a published or current entry this reader holds" });
};

export const readOperations = {
  listHelpers: listHelpersOperation,
  catchUp: catchUpOperation,
  getCapabilities: getCapabilitiesOperation,
  listItems: listItemsOperation,
  getItemSummary: getItemSummaryOperation,
  getItem: getItemOperation,
  listItemVersions: listItemVersionsOperation,
  listPrivateVersions: listPrivateVersionsOperation,
  getSettings: getSettingsOperation,
  listSubscriptions: listSubscriptionsOperation,
  getSubscription: getSubscriptionOperation,
  listHoppers: listHoppersOperation,
  getHopper: getHopperOperation,
  listHopperMemberships: listHopperMembershipsOperation,
  listSignals: listSignalsOperation,
  listMentions: listMentionsOperation,
  listMentionGroups: listMentionGroupsOperation,
  getMentionSummary: getMentionSummaryOperation,
  listInteractions: listInteractionsOperation,
  getAiModels: getAiModelsOperation,
  listThumbs: listThumbsOperation,
  getSignalSummary: getSignalSummaryOperation,
  listReading: listReadingOperation,
  getReadingSummary: getReadingSummaryOperation,
  listImportedReading: listImportedReadingOperation,
  getImportedItem: getImportedItemOperation,
  getImportedHistory: getImportedHistoryOperation,
  getImportedVersion: getImportedVersionOperation,
  peekItem: peekItemOperation,
  classifyLinks: classifyLinksOperation,
  listBrowse: listBrowseOperation,
  logBrowse: logBrowseOperation,
  clearBrowse: clearBrowseOperation,
  getUpdateState: getUpdateStateOperation,
  getMentionSource: getMentionSourceOperation,
  getForkOptions: getForkOptionsOperation,
  preview: previewOperation,
  getVersion: getVersionOperation,
  search: searchOperation,
};
