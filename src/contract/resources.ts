import { INTERACTION_KINDS, type InteractionView, type listThumbs } from '../interactions.ts';
import { BROWSE_VIA, type BrowseRow } from '../browse-log.ts';
import { versionState } from '../version-state.ts';
import { z } from '@hono/zod-openapi';
import { readSyndication, SYNDICATION_URL_MAX } from '../syndication.ts';
import { OWN_SUBSCRIPTION } from '../own-subscription.ts';
import { ItemRevisionSchema } from './schemas.ts';
import { CHANGE_CATEGORIES } from '../change-category.ts';
import type { ItemRow, VersionRow, MediaRow, SubscriptionRow, HopperRow, ImportedItemRow, MentionInRow, MentionOutRow, HopperItemRow, SignalRow } from '../types.ts';

export const CitationSchema = z.object({ source: z.string(), author: z.string().optional(), excerpt: z.string().optional(), url: z.string(), retrieved: z.string() }).openapi("Citation");
export const VersionReferenceSchema = z.object({ origin: z.string().url(), id: z.string().min(1), version: z.number().int().positive(), cited: CitationSchema.optional() }).strict().openapi("VersionReference");
export const StubSchema = z.union([VersionReferenceSchema, z.object({ url: z.string().url(), cited: CitationSchema.optional() }).strict()]).openapi("CitationTarget");
export const GenerationSourceSchema = z.union([
  z.object({ id: z.string(), version: z.number().int().positive(), origin: z.string().optional().describe("Present for a remote source (0.4, §5.7); omitted for this blyg's own."), cited: CitationSchema.optional() }),
  z.object({ url: z.string().url().describe("A web page the generator read (decision #117)."), cited: CitationSchema }).strict(),
]).openapi("GenerationSource");
export const ProvenanceSchema = z.object({ sources: z.array(GenerationSourceSchema), model: z.string().optional(), at: z.string().optional(), private: z.literal(true).optional().describe('The output drew on a private item: the working copy reads like a private item and publishes only privately.') }).passthrough().openapi("GenerationProvenance");
export const TransclusionSchema = z.object({ id: z.string(), version: z.number().int().positive(), origin: z.string().optional(), cited: CitationSchema.optional(), selector: z.object({ exact: z.string(), prefix: z.string().optional(), suffix: z.string().optional() }).optional() }).openapi("Transclusion");
/** Remote protocol data remains remote data, including members this client does not know. */
const RemoteObjectSchema = z.record(z.string(), z.unknown());
export const ChangeClassSchema = z.object({ category: z.enum(CHANGE_CATEGORIES).nullable(), model: z.string().nullable(), probability: z.number().nullable(), classifiedAt: z.string(), overridden: z.boolean() }).openapi('ChangeClass');

export const ItemSchema = z.object({
  id: z.string(),
  revision: ItemRevisionSchema,
  kind: z.enum(["fragment", "thread"]),
  status: z.enum(["draft", "public", "private", "withdrawn"]),
  created: z.string(),
  updated: z.string(),
  version: z.number(),
  contentMd: z.string(),
  dirty: z.boolean(),
  stubOf: z.union([StubSchema, z.null()]),
  forkedFrom: z.union([VersionReferenceSchema, z.null()]),
  forkCite: z.union([CitationSchema, z.null()]),
  provenance: z.array(z.union([ProvenanceSchema, z.null()])),
  responses: z.enum(["default", "show", "hide"]),
  highlight: z.enum(["default", "show", "hide"]),
  mergePending: z.array(VersionReferenceSchema).describe("Merges waiting for the next public publish (spec 0.4 §16.17): pinned versions whose words were appended to the working copy. The publish records them as the new version's `merged_from`; discarding or restoring the working copy drops them."),
  /**
   * On a save only: sources an impyrt scope names that resolved to nothing this caller
   * may read, each once, by id or address (studio#211). The save went ahead without them.
   */
  unresolvedSources: z.array(z.string()).optional(),
}).openapi("Item");

export const VersionSchema = z.object({
  kind: z.enum(["fragment", "thread", "withdrawn"]),
  itemId: z.string(),
  version: z.number(),
  contentMd: z.string(),
  contentHtml: z.string(),
  contentHash: z.string(),
  publishedAt: z.string(),
  note: z.string().nullable(),
  transclusions: z.array(TransclusionSchema),
  pinned: z.boolean(),
  pinnedAt: z.string().nullable(),
  stubOf: z.union([StubSchema, z.null()]),
  stubCite: z.union([CitationSchema, z.null()]),
  noteGenerated: z.boolean(),
  generated: z.array(ProvenanceSchema),
  changeClass: z.union([ChangeClassSchema, z.null()]).optional(),
  mergedFrom: z.array(VersionReferenceSchema).describe("The pinned versions this version absorbed (§16.17 rule 1); empty for most versions. Fixed when the version was published."),
  mergedInto: z.union([VersionReferenceSchema, z.null()]).describe("On a withdrawal endcap only: the version that absorbed this item (§16.17 rule 2)."),
}).openapi("Version");

// A private version (decision #94): studio history, numbered apart from the
// public counter and read by the owner only. No public route serves one.
export const PrivateVersionSchema = z.object({
  itemId: z.string(),
  version: z.number().describe("The private counter: shown as p1, p2, …; never a public version number."),
  contentMd: z.string(),
  contentHtml: z.string().describe("Rendered for the owner's reader: `[[id]]` links that resolve are anchors, anything else stays as typed."),
  publishedAt: z.string(),
  note: z.string().nullable(),
}).openapi("PrivateVersion");

export const MediaSchema = z.object({
  id: z.string(),
  itemId: z.string().nullable(),
  mime: z.string(),
  alt: z.string().nullable(),
  created: z.string(),
  inline: z.boolean(),
  url: z.url(),
}).openapi("Media");

export const SubscriptionSchema = z.object({
  id: z.string(),
  kind: z.enum(["blyg", "rss"]),
  origin: z.string(),
  feedUrl: z.string(),
  title: z.string(),
  status: z.enum(["active", "paused", "degraded"]),
  lastPollAt: z.string().nullable(),
  failCount: z.number(),
  lastIndexSyncAt: z.string().nullable(),
  inBlogroll: z.boolean(),
  flags: z.array(z.object({ type: z.string(), at: z.string(), detail: z.string().optional() })),
  created: z.string(),
  titleFollowsSource: z.boolean(),
  background: z.boolean().describe("The owner moved this whole blyg to Background in the reader. An entry's own placement still wins (blygger-spec docs/background-plan.md)."),
  hopperFeedUrl: z.string().nullable().describe("A hopper subscription (one public hopper at another blyg; spec 0.4 §16.12): the hopper feed's resolved absolute URL, which with origin (the blyg's identity origin) is the subscription's identity. Null for every other subscription."),
}).openapi("Subscription");

export const TrashedSubscriptionSchema = z.object({
  id: z.string().describe("The subscription's own id, kept: a restore brings it back under it."),
  kind: z.enum(["blyg", "rss"]),
  origin: z.string(),
  feedUrl: z.string(),
  hopperFeedUrl: z.string().nullable(),
  title: z.string(),
  trashedAt: z.string(),
  purgeAfter: z.string().describe("When the daily tick deletes it for good: 30 days after trashedAt."),
  kept: z.object({
    hopperItems: z.number().int().nonnegative(),
    signals: z.number().int().nonnegative(),
    readMarks: z.number().int().nonnegative(),
  }).describe("The owner's marks a restore brings back. The items themselves are re-imported from the source."),
}).openapi("TrashedSubscription");

export const HopperSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string().nullable(),
  public: z.boolean(),
  created: z.string(),
  slugFrozen: z.boolean(),
  description: z.string().nullable(),
}).openapi("Hopper");

export const ContactSchema = z.object({
  id: z.string(),
  handle: z.string().describe("The petname typed as @handle. Never leaves the studio."),
  name: z.string(),
  url: z.string(),
  ids: z.array(z.object({ id: z.string(), provenance: z.enum(["self", "bound", "entered"]) })).describe("Alternate identifiers. Only self and bound go on the wire; the API can only add entered ones."),
  created: z.string(),
  updated: z.string(),
}).openapi("Contact");

export const SyndicationEntrySchema = z.object({
  url: z.string().min(1).max(SYNDICATION_URL_MAX).describe("An absolute https: URL at which the copy can be read. Use the most stable URL the network offers."),
  version: z.number().int().positive().describe("The version of the item the copy was made from."),
}).strict().openapi("SyndicationEntry");
export const ShelfEntrySchema = z.object({
  sub: z.string().min(1).max(128).describe(`The subscription the item is held under, or "${OWN_SUBSCRIPTION}" (OWN_SUBSCRIPTION) for one of the owner's own items.`),
  remoteId: z.string().min(1).max(256).describe(`The item's id: the own item's id under "${OWN_SUBSCRIPTION}", else the imported item's remote id.`),
}).strict().openapi("ShelfEntry");

export const DictionarySourceSchema = z.object({
  source: z.string().describe('"owner" for the words the author adds; any other name for a set an extension or client installed.'),
  words: z.array(z.string()).describe("The source's words, sorted without regard to case."),
}).openapi("DictionarySource");

export const DictionarySchema = z.object({
  sources: z.array(DictionarySourceSchema).describe('Every source that holds a word: "owner" first, then the rest by name.'),
  revision: z.number().int().nonnegative().describe("The dictionary's revision. Send it back as expectedRevision for a conditional replace; every successful PUT bumps it."),
}).openapi("Dictionary");

export const ShelfSchema = z.object({
  entries: z.array(ShelfEntrySchema).describe(`The shelved items, in the owner's order, each named as hopper membership names an item. Own drafts may be shelved; a withdrawn own item, or an imported tombstone with no retained pin, is omitted. A discarded draft, an imported item no longer held, and every entry of a deleted subscription leave the shelf. Studio-private for good: never in an item document, feed, manifest or public page, and the shelf never gains a public mode.`),
  revision: z.number().int().nonnegative().describe("The shelf's revision. Send it back as expectedRevision for a conditional replace; every successful PUT bumps it."),
}).openapi("Shelf");

export const ImportedItemSchema = z.object({
  subscriptionId: z.string(),
  remoteId: z.string(),
  kind: z.enum(["fragment", "thread"]),
  state: z.enum(["current", "tombstone"]),
  version: z.number(),
  created: z.string().nullable(),
  updated: z.string().nullable(),
  observedAt: z.string(),
  contentMd: z.string(),
  contentHtml: z.string(),
  contentHash: z.string().nullable(),
  l0: z.boolean(),
  pinnedVersionRetained: z.number().nullable(),
  page: z.string().nullable(),
  author: z.union([RemoteObjectSchema, z.null()]),
  media: z.array(z.unknown()).nullable(),
  transclusions: z.array(z.unknown()).nullable(),
  stubOf: z.union([RemoteObjectSchema, z.null()]),
  forkedFrom: z.union([RemoteObjectSchema, z.null()]),
  generated: z.array(z.unknown()).nullable(),
  syndication: z.array(SyndicationEntrySchema).nullable().optional().describe("The origin's `syndication` member (spec 0.4 §16.14) as last fetched, kept to well-formed https: entries: copies the publisher says they made on other networks. The publisher's claim, never a reason to hide or merge another post. Absent or null when there are none. Fetched with the item document, so an entry added after the held version arrives with the next one."),
}).openapi("ImportedItem");

export const MentionSchema = z.object({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  targetItemId: z.string(),
  status: z.enum(["pending", "verified", "failed", "gone"]),
  relation: z.enum(["stub", "transclusion", "fork", "source", "link", "merge"]).nullable(),
  sourceOrigin: z.string().nullable(),
  sourceId: z.string().nullable(),
  sourceKind: z.string().nullable(),
  sourceVersion: z.number().nullable(),
  sourcePage: z.string().nullable(),
  firstSeen: z.string(),
  lastSeen: z.string(),
  verifiedAt: z.string().nullable(),
  attempts: z.number(),
  error: z.string().nullable(),
  hidden: z.boolean(),
  sourceAuthor: z.union([RemoteObjectSchema, z.null()]),
}).openapi("Mention");

/** One private inbound target group, before the item's response policy. */
export const MentionGroupSchema = z.object({
  targetItemId: z.string(),
  total: z.number().int().nonnegative(),
  visible: z.number().int().nonnegative().describe('Verified, unhidden responses before the target item response policy is applied. `link` notices are never responses (spec 0.4 §15.5) and are not counted.'),
  links: z.number().int().nonnegative().describe('Verified `link` notices: other blygs linking to the target. Counted in total, never in visible.'),
  verifiedAt: z.string().describe('Latest verifiedAt with SQL NULL coalesced to an empty string.'),
  lastSeen: z.string().describe('Latest lastSeen among receipts tied at the group verifiedAt.'),
  firstId: z.string().describe('Smallest receipt id among receipts tied at both group timestamps.'),
}).openapi('MentionGroup');

export const OutboundMentionSchema = z.object({
  id: z.string(),
  itemId: z.string(),
  version: z.number(),
  targetVersion: z.number().nullable(),
  target: z.string(),
  endpoint: z.string().nullable(),
  status: z.enum(["pending", "sent", "failed", "no_endpoint"]),
  attempts: z.number(),
  nextAttemptAt: z.string().nullable(),
  lastError: z.string().nullable(),
  created: z.string(),
}).openapi("OutboundMention");

export const HopperMembershipSchema = z.object({
  hopperId: z.string(),
  subscriptionId: z.string(),
  remoteId: z.string(),
  addedAt: z.string(),
}).openapi("HopperMembership");

export const SignalSchema = z.object({
  subscriptionId: z.string(),
  remoteId: z.string(),
  thumb: z.union([z.literal(1), z.literal(-1)]),
  at: z.string(),
}).openapi("Signal");

/** Parse damaged columns independently without changing stored or remote bytes. */
function stored<T>(value: string | null, schema: z.ZodType<T>, fallback: T): T {
  if (value === null) return fallback;
  try { const parsed = schema.safeParse(JSON.parse(value)); return parsed.success ? parsed.data : fallback; }
  catch { return fallback; }
}
const overrideMode = (value: number | null | undefined) => value == null ? 'default' : value === 1 ? 'show' : 'hide';
export const mediaUrl = (key: string, publicBase: string) => `${publicBase}/${key}`;

export const itemResource = (row: ItemRow, kind: "fragment" | "thread") => ItemSchema.parse({
  id: row.id,
  revision: row.revision,
  kind: kind,
  status: row.status,
  created: row.created,
  updated: row.updated,
  version: row.version,
  contentMd: row.content_md,
  dirty: row.dirty === 1,
  stubOf: stored(row.stub_of, ItemSchema.shape.stubOf, null),
  forkedFrom: stored(row.forked_from, ItemSchema.shape.forkedFrom, null),
  forkCite: stored(row.fork_cite, ItemSchema.shape.forkCite, null),
  provenance: stored(row.tk_provenance_json, ItemSchema.shape.provenance, []),
  responses: overrideMode(row.responses_override),
  highlight: overrideMode(row.highlight_override),
  mergePending: stored(row.merge_pending_json ?? null, ItemSchema.shape.mergePending, []),
});

export const versionResource = (row: VersionRow) => VersionSchema.parse({
  kind: versionState(row),
  itemId: row.item_id,
  version: row.version,
  contentMd: row.content_md,
  contentHtml: row.content_html,
  contentHash: row.content_hash,
  publishedAt: row.published_at,
  note: row.note,
  transclusions: stored(row.transclusions, VersionSchema.shape.transclusions, []),
  pinned: row.pinned === 1,
  pinnedAt: row.pinned_at,
  stubOf: stored(row.stub_of, VersionSchema.shape.stubOf, null),
  stubCite: stored(row.stub_cite, VersionSchema.shape.stubCite, null),
  noteGenerated: row.note_generated === 1,
  generated: stored(row.generated_json, VersionSchema.shape.generated, []),
  mergedFrom: stored(row.merged_from_json ?? null, VersionSchema.shape.mergedFrom, []),
  mergedInto: stored(row.merged_into_json ?? null, VersionSchema.shape.mergedInto, null),
});

export const mediaResource = (row: MediaRow, publicBase: string) => MediaSchema.parse({
  id: row.id,
  itemId: row.item_id,
  mime: row.mime,
  alt: row.alt,
  created: row.created,
  inline: row.inline === 1,
  url: mediaUrl(row.r2_key, publicBase),
});

export const subscriptionResource = (row: SubscriptionRow) => SubscriptionSchema.parse({
  id: row.id,
  kind: row.kind,
  origin: row.origin,
  feedUrl: row.feed_url,
  title: row.title,
  status: row.status,
  lastPollAt: row.last_poll_at,
  failCount: row.fail_count,
  lastIndexSyncAt: row.last_index_sync_at,
  inBlogroll: row.in_blogroll === 1,
  flags: stored(row.flags, SubscriptionSchema.shape.flags, []),
  created: row.created,
  titleFollowsSource: row.title_auto !== 0,
  background: row.background === 1,
  hopperFeedUrl: row.hopper_feed ?? null,
});

export const hopperResource = (row: HopperRow) => HopperSchema.parse({
  id: row.id,
  name: row.name,
  slug: row.slug,
  public: row.public === 1,
  created: row.created,
  slugFrozen: row.slug_frozen === 1,
  description: row.description,
});

export const importedResource = (row: ImportedItemRow) => ImportedItemSchema.parse({
  subscriptionId: row.subscription_id,
  remoteId: row.remote_id,
  kind: row.kind,
  state: row.state,
  version: row.version,
  created: row.created,
  updated: row.updated,
  observedAt: row.observed_at,
  contentMd: row.content_md,
  contentHtml: row.content_html,
  contentHash: row.content_hash,
  l0: row.l0 === 1,
  pinnedVersionRetained: row.pinned_version_retained,
  page: row.page,
  author: stored(row.author_json, ImportedItemSchema.shape.author, null),
  media: stored(row.media_json, ImportedItemSchema.shape.media, null),
  transclusions: stored(row.transclusions_json, ImportedItemSchema.shape.transclusions, null),
  stubOf: stored(row.stub_of_json, ImportedItemSchema.shape.stubOf, null),
  forkedFrom: stored(row.forked_from_json, ImportedItemSchema.shape.forkedFrom, null),
  generated: stored(row.generated_json, ImportedItemSchema.shape.generated, null),
  syndication: readSyndication(stored(row.syndication_json ?? null, z.unknown(), null)),
});

export const mentionResource = (row: MentionInRow) => MentionSchema.parse({
  id: row.id,
  source: row.source,
  target: row.target,
  targetItemId: row.target_item_id,
  status: row.status,
  relation: row.relation,
  sourceOrigin: row.source_origin,
  sourceId: row.source_id,
  sourceKind: row.source_kind,
  sourceVersion: row.source_version,
  sourcePage: row.source_page,
  firstSeen: row.first_seen,
  lastSeen: row.last_seen,
  verifiedAt: row.verified_at,
  attempts: row.attempts,
  error: row.error,
  hidden: row.hidden === 1,
  sourceAuthor: stored(row.source_author_json, MentionSchema.shape.sourceAuthor, null),
});

export const outboundMentionResource = (row: MentionOutRow) => OutboundMentionSchema.parse({
  id: row.id,
  itemId: row.item_id,
  version: row.version,
  targetVersion: row.target_version,
  target: row.target,
  endpoint: row.endpoint,
  status: row.status,
  attempts: row.attempts,
  nextAttemptAt: row.next_attempt_at,
  lastError: row.last_error,
  created: row.created,
});

export const membershipResource = (row: HopperItemRow) => HopperMembershipSchema.parse({
  hopperId: row.hopper_id,
  subscriptionId: row.subscription_id,
  remoteId: row.remote_id,
  addedAt: row.added_at,
});

export const signalResource = (row: SignalRow) => SignalSchema.parse({
  subscriptionId: row.subscription_id,
  remoteId: row.remote_id,
  thumb: row.thumb,
  at: row.at,
});

export const InteractionSchema = z.object({ id: z.number().int(), at: z.string(), kind: z.enum(INTERACTION_KINDS), origin: z.string(), remoteId: z.string(), version: z.number().int().nullable(), ownItemId: z.string().nullable(), ownVersion: z.number().int().nullable(), hopperId: z.string().nullable(), hopperName: z.string().nullable(), backfilled: z.boolean(), subscriptionId: z.string().nullable(), label: z.string().nullable(), labelHtml: z.string().nullable().optional().describe("The label as inline HTML, the target's own formatting kept (0.80.0).") }).openapi("Interaction");

export const ThumbSchema = z.object({ thumb: z.union([z.literal(1), z.literal(-1)]), at: z.string(), origin: z.string(), remoteId: z.string(), subscriptionId: z.string().nullable(), label: z.string().nullable(), labelHtml: z.string().nullable().optional().describe("The label as inline HTML, the target's own formatting kept (0.80.0).") }).openapi("Thumb");

export const BrowseStepSchema = z.object({ id: z.number().int(), at: z.string(), trail: z.string(), parentId: z.number().int().nullable(), origin: z.string(), remoteId: z.string(), version: z.number().int().nullable(), via: z.enum(BROWSE_VIA), title: z.string().nullable() }).openapi("BrowseStep");

export const interactionResource = (row: InteractionView) => InteractionSchema.parse({
  id: row.id, at: row.at, kind: row.kind, origin: row.origin, remoteId: row.remote_id,
  version: row.version, ownItemId: row.own_item_id, ownVersion: row.own_version,
  hopperId: row.hopper_id, hopperName: row.hopper_name, backfilled: row.backfilled === 1,
  subscriptionId: row.subscription_id, label: row.label, labelHtml: row.label_html ?? null,
});
export const thumbResource = (row: Awaited<ReturnType<typeof listThumbs>>[number]) => ThumbSchema.parse({
  thumb: row.thumb, at: row.at, origin: row.origin, remoteId: row.remote_id,
  subscriptionId: row.subscription_id, label: row.label, labelHtml: row.label_html ?? null,
});
export const browseResource = (row: BrowseRow) => BrowseStepSchema.parse({
  id: row.id, at: row.at, trail: row.trail, parentId: row.parent_id, origin: row.origin,
  remoteId: row.remote_id, version: row.version, via: row.via, title: row.title,
});
