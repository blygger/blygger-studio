import { bylineFor } from "./byline.ts";
import { retainedMediaSql, avatarMediaSql } from './media-retention.ts';
import { assertItemRevision, ItemRevisionConflict } from './item-revision.ts';
import { authoredItemKindSql, authoredVersionKind, versionState } from './version-state.ts';
import { DEFAULT_FONT, isFont } from "./fonts.ts";
import { DEFAULT_FEED_ORDER } from "./feeds/index.ts";
import { DEFAULT_POSTS_PATH } from "./front-page.ts";
import { parseCustomTheme } from "./themes.ts";
// Data access + publish-flow semantics — v0.1-plan §3.1.

import { consumeHandles, withMentionCards } from "./contacts.ts";
import { directiveLines } from "./directives.ts";
import { mathErrors, renderMarkdown } from "./markdown.ts";
import { MathPublishError } from "./math.ts";
import { mathFailures, withMathFailures } from "./math-render.ts";
import { annotateGenerated, applyGeneratedWrappers, parseScopes, stripToOutput, TkPublishError, unresolvedScopes } from "./tk.ts";
import { realign, storedPositions } from "./tk-records.ts";
import { PRIVATE_TAINT_REASON } from "./private-access.ts";
import { CommentPublishError, parseComments, sameOutsideComments, type CommentRange } from "./comments.ts";
import { recordPublishInteractions } from "./interactions.ts";
import { applyVersionAgreement, composeStubCite, composeTransclusionCite, parseStoredStub } from "./stub.ts";
import {
  applyInternalLinks,
  type TransclusionRefError,
  resolveBlockLinks,
  resolveInternalLinks,
  resolveTransclusions,
  linkEntries,
  TransclusionResolveError,
} from "./transclusion.ts";
import type { ChangelogDisplay, ForkedFrom, ItemRow, MediaRow, MergedInto, ScopeProvenance, Settings, StubCite, StubOf, Transclusion, VersionRow } from "./types.ts";
import { FRAGMENT_MAX_CHARS } from "./types.ts";
import { parseEnabledExtensions } from "./extensions/names.ts";
import { parseBackgroundRules } from "./background.ts";
import { absolutizeHtml, authoredText, contentHash, escapeHtml, isFollowableUrl, newId, nowIso, visibleMedia } from "./util.ts";

/** Bounds of the clip settings (row 190): what a value may be, not what it defaults to. */
export const VIDEO_CLIP_MB = { min: 1, max: 500 } as const;
export const VIDEO_CLIPS_MAX = { min: 0, max: 100000 } as const;
function boundedInt(raw: string | undefined, bounds: { min: number; max: number }) {
  const n = raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : NaN;
  return Number.isSafeInteger(n) && n >= bounds.min && n <= bounds.max ? n : undefined;
}

export { MathPublishError, TkPublishError, TransclusionResolveError };

/** Thrown by publish() when the *published* (TK-stripped) fragment length exceeds the studio cap (§2.7). */
export class FragmentTooLongError extends Error {
  constructor(
    public readonly length: number,
    public readonly max: number,
  ) {
    super(`fragment exceeds ${max} characters`);
  }
}

/** The raw settings rows. The update check needs keys that are not on `Settings` (timestamps, the last version seen). */
export async function getSettingsMap(db: D1Database): Promise<Record<string, string>> {
  const rows = await db.prepare("SELECT key, value FROM settings").all<{ key: string; value: string }>();
  return Object.fromEntries(rows.results.map((r) => [r.key, r.value]));
}

/**
 * The title a blyg publishes when its operator has not set one.
 *
 * This used to be the literal string `"blyg"`, and that default leaked into the
 * world: by session 29, two independent live nodes were publishing
 * `"title": "blyg"` in their manifests, and blygger.com listed both under that
 * name because neither operator had opened Settings. A generic default is a
 * collision generator — every deployment that skips the step lands on the same
 * name, and a directory then has to tell them apart by something else.
 *
 * Derived from the deployment's own `site_url` instead, which makes it unique
 * wherever the domain is: `blyg.thoughtfolio.xyz` publishes as
 * `thoughtfolio.xyz`, not as `blyg`. A leading `blyg.` or `www.` is dropped
 * because neither says anything about whose blyg it is.
 *
 * Deliberately **not** a made-up human name. The honest default is the address,
 * which is true on day one and obviously a placeholder to its owner; inventing
 * "Thoughtfolio's Blyg" would be the client asserting something the operator
 * never said. Venkat's session-29 framing: two people may legitimately both
 * call their blyg the same thing, so the fix is not to forbid collisions but to
 * stop manufacturing them.
 *
 * Falls back to `"blyg"` only when there is no `site_url` at all — a deployment
 * that has published nothing and been configured with nothing.
 */
export function defaultSiteTitle(siteUrl: string | undefined): string {
  if (!siteUrl) return "blyg";
  try {
    const host = new URL(siteUrl).hostname.replace(/^blyg\./i, "").replace(/^www\./i, "");
    return host || "blyg";
  } catch {
    return "blyg";
  }
}

export async function getSettings(db: D1Database): Promise<Settings> {
  const rows = await db.prepare("SELECT key, value FROM settings").all<{ key: string; value: string }>();
  return settingsFromMap(Object.fromEntries(rows.results.map((r) => [r.key, r.value])));
}

/**
 * Every setting as it would read with nothing stored: what the setup wizard's
 * "reset to default" restores. Derived by the same code as a real read, so the
 * two cannot drift. `site_title` is the one derived default (from the address);
 * resetting it stores an empty title, which reads as that derivation.
 */
export function settingDefaults(siteUrl: string): Settings {
  return settingsFromMap({ site_url: siteUrl });
}

/** A stored list of label + url links; malformed JSON or unfollowable urls read as absent. */
function parseLinkList(stored: string | undefined): Settings["author_links"] {
  try {
    const parsed = JSON.parse(stored ?? "[]");
    // Rows stored before 0.27 may hold any scheme; only followable links leave.
    if (Array.isArray(parsed)) return parsed.filter((l) => typeof l?.label === "string" && typeof l?.url === "string" && isFollowableUrl(l.url));
  } catch {
    // ignore malformed settings JSON; treat as no links
  }
  return [];
}

function parseIdList(stored: string | undefined): string[] {
  try {
    const parsed = JSON.parse(stored ?? "[]");
    if (Array.isArray(parsed)) return parsed.filter((id): id is string => typeof id === "string");
  } catch {
    // malformed: no ids
  }
  return [];
}

export function settingsFromMap(map: Record<string, string>): Settings {
  const links = parseLinkList(map.author_links);
  return {
    // `||` not `??`: an empty string is an unset title, not a chosen one.
    site_title: map.site_title || defaultSiteTitle(map.site_url),
    theme: map.theme ?? "auto",
    custom_theme: parseCustomTheme(map.custom_theme),
    custom_theme_dark: parseCustomTheme(map.custom_theme_dark),
    custom_theme_name: map.custom_theme_name ?? "",
    font: map.font && isFont(map.font) ? map.font : DEFAULT_FONT,
    author_name: map.author_name ?? "",
    author_url: map.author_url ?? "",
    author_bio: map.author_bio ?? "",
    author_links: links,
    site_url: map.site_url ?? "",
    avatar_media_id: map.avatar_media_id ?? "",
    // One model per AI function since 0.26.0; the single pre-0.26 model
    // setting is the fallback for the two functions that existed then.
    ai_model: map.ai_model_tk ?? map.ai_model ?? "",
    ai_model_tk: map.ai_model_tk ?? map.ai_model ?? "",
    ai_model_changelog: map.ai_model_changelog ?? map.ai_model ?? "",
    ai_model_feed: map.ai_model_feed ?? "",
    ai_model_helpers: map.ai_model_helpers ?? "",
    // Off by default: an empty model is no classifier (session 49).
    ai_model_classify: map.ai_model_classify ?? "",
    change_category_in_note: map.change_category_in_note !== "off",
    feed_prompt: map.feed_prompt ?? "",
    ai_style_prompt: map.ai_style_prompt ?? "",
    // The latest note, as every item page showed before session 61.
    changelog_display: changelogDisplay(map.changelog_display),
    reader_changelog_display: changelogDisplay(map.reader_changelog_display),
    changelog_summary_prompt: map.changelog_summary_prompt ?? "",
    // Background rules in the reader (migration 0046): all on until turned off.
    bg_rules: parseBackgroundRules(map.bg_rules),
    // Pace-layered unless the owner switched the Feed tab to chronological (Venkat, session 77).
    reader_order: map.reader_order === "newest" ? "newest" : "pace-layered",
    // Seen counts as read unless the owner chose otherwise (session 79).
    reader_mark_read: map.reader_mark_read === "opened" || map.reader_mark_read === "never" ? map.reader_mark_read : "seen",
    agentic_driver: map.agentic_driver === "resident" || map.agentic_driver === "off" ? map.agentic_driver : "external",
    agentic_hidden: map.agentic_hidden === "on",
    agentic_frequency: map.agentic_frequency === "hourly" || map.agentic_frequency === "weekly" ? map.agentic_frequency : "daily",
    // The owner may call the tab anything: "Daily digest", "My briefing" (Venkat, session 77).
    agentic_title: map.agentic_title?.trim() || "Agentic feed",
    // Unset is manual: a node that upgrades keeps its threads as they are until the owner turns refresh on;
    // setup writes "daily" for a new install (blygger-spec docs/quote-refresh-plan.md §8.6).
    quote_refresh: (["hourly", "every-6-hours", "daily", "weekly"] as const).find((f) => f === map.quote_refresh) ?? "manual",
    quote_refresh_limit: ([10, 25, 50, 100, 250] as const).find((n) => String(n) === map.quote_refresh_limit) ?? 25,
    // Free-tier heuristics by default (row 190): an operator who pays for more raises them.
    video_clip_mb: boundedInt(map.video_clip_mb, VIDEO_CLIP_MB) ?? 7,
    video_clips_max: boundedInt(map.video_clips_max, VIDEO_CLIPS_MAX) ?? 100,
    // Default on: an existing deployment's behaviour must not change under it.
    accept_mentions: map.accept_mentions !== "off",
    // On by default (Venkat, session 28). The argument for off was that a
    // client which phones home unasked is the wrong shape for this medium; the
    // argument that won is that the operators who most need the alert are
    // exactly the ones who will never find a setting to enable it — five live
    // nodes sat three releases behind while the mechanism to tell them did not
    // exist. Default-on plus a visible notice and a one-click off is informed
    // rather than silent, which is the property that actually matters.
    timezone: map.timezone ?? "",
    show_responses_default: map.show_responses_default === "on",
    highlight_generated_default: map.highlight_generated_default === "on",
    auto_change_notes: map.auto_change_notes === "on",
    picker_typing: map.picker_typing === "editor" || map.picker_typing === "panel" ? map.picker_typing : "auto",
    // Public by default: an existing blyg's publishes must not change under it.
    default_visibility: map.default_visibility === "private" ? "private" : "public",
    feed_order: map.feed_order || DEFAULT_FEED_ORDER,
    front_page: map.front_page ?? "",
    posts_path: map.posts_path || DEFAULT_POSTS_PATH,
    // Left by default (Venkat, session 47); "bottom" keeps the menu below the content.
    links_position: map.links_position === "bottom" || map.links_position === "right" ? map.links_position : "left",
    links_threads: parseIdList(map.links_threads),
    links_external: parseLinkList(map.links_external),
    links_collections: map.links_collections !== "off",
    links_opml: map.links_opml !== "off",
    links_blogroll: map.links_blogroll === "on",
    social_avatar: map.social_avatar !== "off",
    links_blygger_org: map.links_blygger_org !== "off",
    links_blygger_com: map.links_blygger_com !== "off",
    // Off by default (spec 0.4 §13.5, decision #86): publishing hopper feeds is opt-in.
    hopper_feeds: map.hopper_feeds === "on",
    bg_model_imported: map.bg_model_imported === "on",
    bg_instruction: map.bg_instruction ?? "",
    bg_flag_disagreement: map.bg_flag_disagreement !== "off",
    studio_theme: map.studio_theme ?? "",
    update_check: map.update_check !== "off",
    update_feed_url: map.update_feed_url ?? "",
    /** Cleared until the operator has seen the "alerts are on" notice once. */
    update_notice_ack: map.update_notice_ack === "on",
    // Discover (session 71): listings after this are new; empty, all of them are.
    discover_seen_at: map.discover_seen_at ?? "",
    // Studio extensions this node has turned on (docs/extensions.md). Empty by default.
    extensions: parseEnabledExtensions(map.extensions),
    // The setup wizard (session 46): pending on a fresh install, a one-time
    // notice on a node that had published before the wizard existed
    // (migration 0029), done once either is finished or dismissed.
    setup: map.setup === "done" || map.setup === "notice" ? map.setup : "pending",
    // What's new (session 82): the newest release whose walk-through the owner
    // has finished or dismissed; settings and highlights after it are offered
    // once after an upgrade. Empty until setup first finishes.
    setup_seen_version: map.setup_seen_version ?? "",
  };
}

function changelogDisplay(value: string | undefined): ChangelogDisplay {
  return value === "history" || value === "summary" ? value : "latest";
}

export async function putSettings(db: D1Database, patch: Partial<Record<string, string>>): Promise<void> {
  const stmt = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  const batch = Object.entries(patch)
    .filter(([, v]) => typeof v === "string")
    .map(([k, v]) => stmt.bind(k, v));
  if (batch.length) await db.batch(batch);
}

export async function getItem(db: D1Database, id: string): Promise<ItemRow | null> {
  return db.prepare("SELECT * FROM items WHERE id = ?").bind(id).first<ItemRow>();
}

export async function createDraft(
  db: D1Database,
  contentMd: string,
  kind: "fragment" | "thread" = "fragment",
  stub: StubOf | null = null,
  provenance: (ScopeProvenance | null)[] | undefined = undefined,
): Promise<ItemRow> {
  const id = newId();
  const now = nowIso();
  await db
    .prepare("INSERT INTO items (id, kind, status, created, updated, version, content_md, dirty, stub_of, tk_provenance_json) VALUES (?, ?, 'draft', ?, ?, 0, ?, 1, ?, ?)")
    .bind(id, kind, now, now, contentMd, stub ? JSON.stringify(stub) : null, provenance === undefined ? null : JSON.stringify(provenance))
    .run();
  return (await getItem(db, id))!;
}

/**
 * Create a draft that descends from a pinned version (§2.4). Separate from
 * createDraft() because lineage is written exactly once, here: there is no
 * setter, no PUT field, and no way to retarget or clear it afterwards — an
 * item either came from somewhere or it didn't, and a mutable lineage pointer
 * would be a claim that could quietly become false after a pinned version
 * document had already emitted it.
 */
export async function createFork(
  db: D1Database,
  contentMd: string,
  kind: "fragment" | "thread",
  ref: ForkedFrom,
  cite: StubCite,
): Promise<ItemRow> {
  const id = newId();
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO items (id, kind, status, created, updated, version, content_md, dirty, forked_from, fork_cite)
       VALUES (?, ?, 'draft', ?, ?, 0, ?, 1, ?, ?)`,
    )
    .bind(id, kind, now, now, contentMd, JSON.stringify(ref), JSON.stringify(cite))
    .run();
  return (await getItem(db, id))!;
}

/**
 * The item's authored kind — 'fragment' or 'thread' — independent of the
 * transient 'withdrawn' state a live item.kind carries after withdrawal.
 * For a withdrawn item, use the previous publication's stored kind, with its
 * legacy transclusions fallback, per §3.1 republish rules.
 */
export async function authoredKind(db: D1Database, item: ItemRow): Promise<"fragment" | "thread"> {
  if (item.kind === "fragment" || item.kind === "thread") return item.kind;
  const prev = await db
    .prepare("SELECT kind, transclusions FROM versions WHERE item_id = ? AND version = ?")
    .bind(item.id, item.version - 1)
    .first<Pick<VersionRow, "kind" | "transclusions">>();
  return authoredVersionKind(prev, Boolean(prev?.transclusions));
}

/**
 * Does this item show its verified responses?
 *
 * One function, because the rule is a fallback chain and a second copy of a
 * fallback chain is how the public page and the studio's own control end up
 * disagreeing about what is published — the worst possible place for a
 * disagreement, since only one of them is what readers actually see.
 *
 * `responses_override` is the item's own decision; `null` means it has none
 * and the global default applies (migration 0012).
 */
export function itemShowsResponses(item: ItemRow, settings: Settings): boolean {
  return item.responses_override === null || item.responses_override === undefined
    ? settings.show_responses_default
    : item.responses_override === 1;
}

/** Save the working copy. Does not touch `updated` for ever-published items — that field is publish-facing. */
/**
 * Does saving `next` leave the working copy holding the published words? Only
 * when comments are what changed: a note to self is not an unpublished change,
 * and treating it as one would invite a new public version with the same words.
 * The second case is a clean item back from a half-typed comment, whose unclosed
 * opener hid the text after it. A version that disclosed generation is excluded
 * for the reason in holdsPublishedWords.
 */
export async function keepsPublishedWords(db: D1Database, item: ItemRow, next: string): Promise<boolean> {
  if (item.status !== "public" || item.version === 0) return false;
  if (item.dirty === 0 && sameOutsideComments(item.content_md, next)) return true;
  const comments = parseComments(next);
  if (comments.errors.length || !comments.ranges.length) return false;
  const published = await publishedVersion(db, item);
  return !!published && published.content_md === authoredText(comments.text) && !published.generated_json;
}

export async function saveWorkingCopy(db: D1Database, id: string, contentMd: string): Promise<void> {
  const item = await getItem(db, id);
  const stored = item && realign(item, contentMd);
  await db
    .prepare(`UPDATE items SET content_md = ?, ${stored ? "tk_provenance_json = ?, tk_records_json = ?, " : ""}dirty = 1, updated = CASE WHEN version = 0 THEN ? ELSE updated END, revision = revision + 1 WHERE id = ?`)
    .bind(contentMd, ...(stored ? [stored.provenance, stored.records] : []), nowIso(), id)
    .run();
}

/**
 * Working-copy-side TK generation provenance (tk-core-plan.md §4/§5, migration
 * 0005): each scope's {sources,model,at} record, in scope order. This is NOT the
 * wire artifact (that's versions.generated_json, emitted at publish); it's the
 * bridge that lets provenance survive from generate-time through to the next
 * publish, since sources resolve to "the latest published version at generation
 * time" (§2.3) rather than being re-resolved at publish like transclusions.
 * Which record is whose after an edit is tk-records.ts's to decide (studio#226).
 */
export function getTkProvenance(item: ItemRow): (ScopeProvenance | null)[] {
  return storedPositions(item);
}

/**
 * The provenance cache lines up with every scope in the working copy, and
 * publish() sees only those outside comments. A scope in a comment publishes
 * nothing, so its record is dropped, not handed to the scope after it.
 */
function publishedProvenance(item: ItemRow, working: string, ranges: CommentRange[]): (ScopeProvenance | null)[] {
  const cache = getTkProvenance(item);
  if (!ranges.length) return cache;
  const { scopes, errors } = parseScopes(working);
  if (errors.length) throw new TkPublishError(errors);
  return scopes.flatMap((scope, i) => (ranges.some((r) => scope.start >= r.start && scope.start < r.end) ? [] : [cache[i] ?? null]));
}

/**
 * Publish the working copy as version N+1. First strips every TK scope (§2.4)
 * down to its bare output — content_md and the hash cover exactly that
 * stripped text, never the studio grammar (decision #20). Fragments then
 * render content_html directly; threads resolve every `![[id]]` directive
 * against currently published local fragments and bake the snapshot into
 * content_html, storing provenance in transclusions (§2.9). Generated spans
 * with recorded provenance (model.getTkProvenance) get a `blyg-tk-gen`
 * disclosure wrapper and an entry in `generated_json` (§3.1/§3.2); spans with
 * no provenance (hand-authored output) are plain text, no disclosure.
 * Throws TkPublishError for malformed/unresolved TK scopes, FragmentTooLongError
 * if the published fragment exceeds the studio cap, or TransclusionResolveError
 * if a thread directive fails to resolve — nothing is written in any case.
 *
 * With `dryRun`, every check runs and nothing is written: tangling's
 * pre-flight (tangling-plan §2.1) raises here whatever the real publish would,
 * before any new item is minted. Everything up to the final batch only reads.
 */
/** `restricted`: the caller may not see private things, so a hidden item it names resolves as unknown (private-access.ts). */
/**
 * A publish told which quote versions to bake (`expect`) resolved others: an
 * import advanced since the caller planned. Thrown before anything is written.
 */
export class QuotePlanChanged extends Error {
  constructor() { super("a quoted source changed while the refresh was being planned"); }
}

/** One quote a caller expects a publish to bake: the target, at this version. */
export type PlannedQuote = { id: string; version: number };

export function publish(db: D1Database, item: ItemRow, note: string | null, ourOrigin?: string, noteGenerated = false, opts: { dryRun?: boolean; restricted?: boolean; expect?: readonly PlannedQuote[] } = {}): Promise<number> {
  return withMathFailures(() => publishScoped(db, item, note, ourOrigin, noteGenerated, opts.dryRun === true, opts.restricted === true, opts.expect));
}

async function publishScoped(db: D1Database, item: ItemRow, note: string | null, ourOrigin: string | undefined, noteGenerated: boolean, dryRun: boolean, restricted: boolean, expect?: readonly PlannedQuote[]): Promise<number> {
  const now = nowIso();
  const version = item.version + 1;
  const kind = await authoredKind(db, item);

  // What gets published is authored text: XML-safe, no internal sentinels
  // (studio#15). The working copy keeps whatever was typed.
  // `@handle` is consumed here, on every write path (tn-6 section 5.2, #91): the
  // working copy keeps it and `content_md` never carries it.
  // Comments to self go first, before anything can act on their contents: no
  // handle consumed, no directive resolved, no scope required to have output.
  const working = authoredText(item.content_md);
  const comments = parseComments(working);
  if (comments.errors.length) throw new CommentPublishError(comments.errors);
  if (comments.ranges.length && !comments.text.trim()) {
    throw new CommentPublishError([{ at: 0, reason: "this holds only comments, so there is nothing to publish" }]);
  }
  const authored = comments.text;
  const handles = await consumeHandles(db, authored);
  const source = handles.text;
  const { scopes, errors: parseErrors } = parseScopes(source);
  const unresolved = unresolvedScopes(scopes);
  if (parseErrors.length || unresolved.length) {
    throw new TkPublishError([
      ...parseErrors,
      ...unresolved.map((s) => ({ at: s.start, reason: "scope has no output (never generated)" })),
    ]);
  }

  const { text: strippedMd, spans } = stripToOutput(source, scopes);
  // A formula that does not parse is refused like a link that does not resolve (#105).
  const badMath = mathErrors(strippedMd);
  if (badMath.length) throw new MathPublishError(badMath);
  // The cap measures the author's words, before a handle expands into a link.
  const authoredLength = handles.cards.size ? stripToOutput(authored, parseScopes(authored).scopes).text.length : strippedMd.length;
  if (kind === "fragment" && authoredLength > FRAGMENT_MAX_CHARS) {
    throw new FragmentTooLongError(authoredLength, FRAGMENT_MAX_CHARS);
  }

  // An `impyrt` scope carries its provenance in the grammar (decision #37):
  // generated elsewhere, so `model` appears only if the author wrote it, and its
  // sources are those the save path recorded for the names in its slot (decision
  // #125, studio#211), none when it names none. Never `at`: when it was generated
  // is not known here.
  const cache = publishedProvenance(item, working, comments.ranges);
  const provenanceCache: (ScopeProvenance | null)[] = scopes.map((s, i) =>
    s.imported ? { sources: cache[i]?.sources ?? [], ...(s.imported.model ? { model: s.imported.model } : {}), ...(cache[i]?.private ? { private: true as const } : {}) } : cache[i] ?? null,
  );
  const hasProvenance = scopes.map((_, i) => provenanceCache[i] != null);
  const annotated = annotateGenerated(strippedMd, spans, hasProvenance);

  // The absolute base for any `[[id]]` anchor, needed before the HTML is built:
  // `content_html` travels to subscribers, so a relative href in it would
  // resolve against *their* origin.
  const settings = await getSettings(db);
  const origin = ourOrigin ?? settings.site_url;

  // `[[id]]` plain internal links (§10.1, decision #32) — substituted to
  // sentinels here and spliced back after rendering, like TK's inline spans.
  //
  // Run over the body *and* over each independently-rendered generated block,
  // because annotateGenerated has already lifted those blocks out of the body
  // text: a link inside one would otherwise stay literal. Each block is
  // resolved over its own markdown and rendered again, never over its HTML,
  // where a label has already been through markdown and escaping once.
  // Token sequence is global, so the maps merge.
  const linkErrors: TransclusionRefError[] = [];
  const links = withMentionCards(await resolveInternalLinks(db, annotated.text, normalizedOrigin(origin), () => null, restricted), handles.cards);
  linkErrors.push(...links.errors);
  const { docs: blockLinks, errors: blockErrors } = await resolveBlockLinks(annotated, async (md) =>
    withMentionCards(await resolveInternalLinks(db, md, normalizedOrigin(origin), () => null, restricted), handles.cards),
  );
  linkErrors.push(...blockErrors);
  if (linkErrors.length) throw new TransclusionResolveError(linkErrors);
  const spliceLinks = (html: string): string =>
    [links, ...blockLinks].reduce((acc, doc) => applyInternalLinks(acc, doc), html);

  let contentHtml: string;
  let transclusionsJson: string | null = null;
  if (kind === "thread") {
    const resolved = await resolveTransclusions(db, links.text, item.id, annotated, restricted);
    if (resolved.errors.length) throw new TransclusionResolveError(resolved.errors);
    if (expect && (expect.length !== resolved.transclusions.length || expect.some((q, k) => q.id !== resolved.transclusions[k].id || q.version !== resolved.transclusions[k].version))) throw new QuotePlanChanged();
    contentHtml = spliceLinks(applyGeneratedWrappers(resolved.html, annotated));
    // §5.9 / decision #30: every **remote** entry carries its frozen human
    // half. Stored inside the entry rather than in a column of its own, which
    // is where a per-reference fact belongs in an array of references — and it
    // makes the wire emission the stored object, so a published citation and
    // the document that carries it cannot drift apart.
    const withCites = [];
    for (const entry of resolved.transclusions) {
      withCites.push(
        entry.origin
          ? { ...entry, cited: await composeTransclusionCite(db, { ...entry, origin: entry.origin }, normalizedOrigin(origin), settings.site_title, now) }
          : entry,
      );
    }
    transclusionsJson = JSON.stringify(withCites);
  } else {
    // A fragment quotes nothing (§10.3, #100, #102): a directive line, in the body or
    // in a generated block's output (#60), is a publish error, never literal text.
    const quoted = [links.text, ...annotated.blockSources.values()].flatMap(directiveLines);
    if (quoted.length) {
      throw new TransclusionResolveError(quoted.map((directive) => ({ directive, reason: "a fragment can't quote another item: make this a thread, or link it with [[id]]" })));
    }
    contentHtml = spliceLinks(applyGeneratedWrappers(renderMarkdown(links.text), annotated));
  }
  // Every render above recorded the formulas that failed in it (R1): what was
  // drawn is what is judged, and nothing has been written yet.
  const failedMath = mathFailures();
  if (failedMath.length) throw new MathPublishError(failedMath);

  // Every URL in `content_html` is made absolute against our own origin, for
  // the same reason `[[id]]` anchors are (§10.1): the HTML travels to
  // subscribers, and a host-rooted `/blyg/media/x.png` resolves against *their*
  // host there — a 404, or someone else's file (session 30, found on a live
  // import). Remote snapshots baked into a thread are already absolute against
  // their own origin by now (resolveTarget), and absolutizeHtml leaves absolute
  // URLs alone, so this cannot re-point them at us. The RSS description was
  // already absolutized at feed time (§7); this makes the item document match.
  if (origin) contentHtml = absolutizeHtml(contentHtml, normalizedOrigin(origin));

  const generated: ScopeProvenance[] = scopes.map((_, i) => provenanceCache[i]).filter((p): p is ScopeProvenance => p != null);
  // A public version may not carry words drawn from a private item (sealed-content-build-plan
  // §1 0f, laws 4 and 5): the server-written mark decides, with one answer whatever became of
  // the source. Raising or discarding the source, or editing the markers away, does not clear it.
  if (item.private_taint === 1) throw new TkPublishError([{ at: 0, reason: PRIVATE_TAINT_REASON }]);
  const generatedJson = generated.length ? JSON.stringify(generated) : null;

  // §2.2 version agreement: a stub's citation takes the version actually
  // baked when the body quotes its target, so the quote and the citation can
  // never disagree on a published document. Threads only — the working copy
  // of a fragment never carries a stub (the API refuses to set one).
  const stub = kind === "thread" ? parseStoredStub(item.stub_of) : null;
  const agreed = stub ? applyVersionAgreement(stub, transclusionsJson ? (JSON.parse(transclusionsJson) as Transclusion[]) : [], normalizedOrigin(origin)) : null;
  const stubJson = agreed ? JSON.stringify(agreed) : null;
  // The citation's human half is resolved once and frozen (migration 0008):
  // the subscription that supplies the source's name can be renamed or
  // deleted, and the target can withdraw, but a published citation must keep
  // reading correctly. Not on the wire — see StubCite.
  const citeJson = agreed ? JSON.stringify(await composeStubCite(db, agreed, normalizedOrigin(origin), settings.site_title, now)) : null;

  if (dryRun) return version;
  // §10.3a: the links this version's text resolves, emitted as `links[]`.
  const linksFound = await linkEntries(db, strippedMd);
  const linksJson = linksFound.length ? JSON.stringify(linksFound) : null;
  const hash = await contentHash(strippedMd);
  // The attachments this version shows (§5.4, studio#7): appended ones, and
  // inline ones its text places. Frozen with the version, so dropping one from
  // the working copy changes the next version and never this one.
  const shown = JSON.stringify(visibleMedia(await listMediaForItem(db, item.id), contentHtml).map((m) => m.id));
  const committed = await db.batch([
    db.prepare(
      "INSERT INTO versions (item_id, version, content_md, content_html, content_hash, published_at, note, transclusions, generated_json, stub_of, stub_cite, note_generated, kind, links_json, source_md, source_provenance_json, author_json, merged_from_json) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULLIF(content_md, ?), COALESCE(tk_provenance_json, '[]'), ?, ? FROM items WHERE id = ? AND revision = ?",
    ).bind(item.id, version, strippedMd, contentHtml, hash, now, note, transclusionsJson, generatedJson, stubJson, citeJson, note && noteGenerated ? 1 : 0, kind, linksJson, strippedMd, storedByline(settings, origin), item.merge_pending_json ?? null, item.id, item.revision),
    // Rows still attached at the write, so a removal racing the publish wins.
    db.prepare("INSERT INTO version_media (item_id, version, media_id) SELECT ?, ?, m.id FROM json_each(?) s JOIN media m ON m.id = s.value WHERE m.item_id = ? AND EXISTS (SELECT 1 FROM items WHERE id = ? AND revision = ?)")
      .bind(item.id, version, shown, item.id, item.id, item.revision),
    // The agreed citation goes back into the working copy as well, or the copy
    // keeps citing the older version and differs from what it just published.
    // An item's date is its first public appearance, not the day its draft was
    // started (studio#247); later versions keep it. SQLite reads the old row,
    // so version = 0 here means this publish is the first.
    // The working copy's pending merges, as the caller may read them (a hidden
    // working copy reads as none), become this version's `merged_from` above and
    // are cleared here (§16.17 rule 1). The revision guard makes the row current.
    db.prepare("UPDATE items SET status = 'public', kind = ?, created = CASE WHEN version = 0 THEN ? ELSE created END, version = ?, dirty = 0, updated = ?, stub_of = ?, merge_pending_json = NULL, revision = revision + 1 WHERE id = ? AND revision = ?")
      .bind(kind, now, version, now, stubJson, item.id, item.revision),
    // A publish needs every quote to resolve, so a thread waiting on the editorial
    // queue as blocked is settled by publishing (blygger-spec quote-refresh-plan §9.4).
    closeBlockedEntry(db, item.id, version, now),
  ]);
  if (!committed[2].meta.changes) throw new ItemRevisionConflict(item.id, item.revision);
  // The owner's private interaction log (src/interactions.ts): stubs, forks and
  // quotes of other blygs' items that this version newly makes.
  await recordPublishInteractions(db, item.id, version, normalizedOrigin(origin));
  return version;
}

/** Closes a thread's open blocked entry, in the same batch as the write that reached `version`, and only if that write landed. */
function closeBlockedEntry(db: D1Database, id: string, version: number, now: string): D1PreparedStatement {
  return db.prepare("UPDATE editorial_queue SET status = 'closed', resolved = ? WHERE kind = 'blocked' AND status = 'open' AND thread_id = ? AND EXISTS (SELECT 1 FROM items WHERE id = ? AND version = ?)")
    .bind(now, id, id, version);
}

/** Origins are compared and built as strings everywhere; an empty site_url leaves us with no absolute base to offer. */
function normalizedOrigin(raw: string): string {
  if (!raw) return "";
  return raw.endsWith("/") ? raw : raw + "/";
}

/**
 * Withdraw a published item (v0.1-plan §2.3/§3.1, session-3 revision): publish
 * a permanent empty-content endcap — version bump, kind 'withdrawn', item file
 * stays 200 forever, one feed entry. Reversible via publish() (vN+1 restores
 * 'public'/'fragment'). The working copy is retained; dirty=1 because it now
 * differs from the published endcap. Pinned versions are untouched and remain
 * fetchable.
 */
export async function withdraw(db: D1Database, item: ItemRow, note: string | null, mergedInto: MergedInto | null = null): Promise<number> {
  const now = nowIso();
  const version = item.version + 1;
  const hash = await contentHash("");
  const committed = await db.batch([
    // The endcap keeps the byline of the version it ends.
    // A merge's withdrawal says where the words went (§16.17 rule 2); the caller checked it.
    db.prepare("INSERT INTO versions (item_id, version, content_md, content_hash, published_at, note, kind, author_json, merged_into_json) SELECT ?, ?, '', ?, ?, ?, 'withdrawn', (SELECT author_json FROM versions WHERE item_id = items.id AND version = items.version), ? FROM items WHERE id = ? AND revision = ?")
      .bind(item.id, version, hash, now, note, mergedInto ? JSON.stringify(mergedInto) : null, item.id, item.revision),
    db.prepare("UPDATE items SET status = 'withdrawn', kind = 'withdrawn', version = ?, dirty = 1, updated = ?, revision = revision + 1 WHERE id = ? AND revision = ?")
      .bind(version, now, item.id, item.revision),
    // Nobody republishes a withdrawn thread, so nothing on the editorial queue waits for it.
    closeBlockedEntry(db, item.id, version, now),
  ]);
  if (!committed[1].meta.changes) throw new ItemRevisionConflict(item.id, item.revision);
  return version;
}

/**
 * Publish privately (sealed-content-build-plan §1 0b, decision #94): a private
 * version of the working copy in `private_versions`, which no public route
 * reads, and status 'private'. Only an item that has never gone public can do
 * this; a public item is never lowered, withdrawal is its only exit (#8). The
 * public counter stays 0, so the first public publish is v1. Nothing is
 * resolved or rendered, because nothing here reaches the wire.
 */
/** The byline a version freezes (migration 0071). With no known origin it stays unstored, and is served from settings as before. */
function storedByline(settings: Settings, origin: string | undefined): string | null {
  return origin ? JSON.stringify(bylineFor(settings, normalizedOrigin(origin))) : null;
}

export async function publishPrivately(db: D1Database, item: ItemRow, note: string | null, ourOrigin?: string): Promise<number> {
  const now = nowIso();
  // Rendered for the owner's reader only: comments and TK markers go as at a
  // public publish, a `[[id]]` that resolves becomes an anchor and any other
  // reference stays literal, since a private version refuses nothing.
  const working = parseComments(authoredText(item.content_md)).text;
  const text = stripToOutput(working, parseScopes(working).scopes).text;
  const settings = await getSettings(db);
  // A private publish needs owner:private, so its caller sees the notebook.
  const links = await resolveInternalLinks(db, text, normalizedOrigin(ourOrigin ?? settings.site_url), (err) => escapeHtml(err.directive), false);
  const html = await withMathFailures(async () => applyInternalLinks(renderMarkdown(links.text), links));
  const version = (await db.prepare("SELECT COALESCE(MAX(version), 0) + 1 AS next FROM private_versions WHERE item_id = ?").bind(item.id).first<{ next: number }>())!.next;
  const committed = await db.batch([
    db.prepare("INSERT INTO private_versions (item_id, version, content_md, content_html, published_at, note, author_json) SELECT id, ?, content_md, ?, ?, ?, ? FROM items WHERE id = ? AND revision = ? AND version = 0")
      .bind(version, html, now, note, storedByline(settings, ourOrigin ?? settings.site_url), item.id, item.revision),
    // A first private version dates the item too (studio#247); a later public
    // publish dates it again, from its first public appearance.
    db.prepare("UPDATE items SET status = 'private', created = CASE WHEN status = 'draft' THEN ? ELSE created END, dirty = 0, updated = ?, revision = revision + 1 WHERE id = ? AND revision = ? AND version = 0")
      .bind(now, now, item.id, item.revision),
  ]);
  if (!committed[1].meta.changes) throw new ItemRevisionConflict(item.id, item.revision);
  return version;
}

/** Hard-delete a never-published draft or private item. Published items are withdrawn, never deleted. */
export async function discardDraft(db: D1Database, item: ItemRow): Promise<boolean> {
  // Authorize at the atomic write boundary. A publication after the caller's
  // read must preserve both the public item and its media.
  const owner = 'item_id = ? AND EXISTS (SELECT 1 FROM items WHERE id = ? AND version = 0 AND revision = ?)';
  const keep = `(${retainedMediaSql}) OR (${avatarMediaSql})`;
  const results = await db.batch([
    db.prepare(`DELETE FROM media WHERE ${owner} AND NOT (${keep})`).bind(item.id, item.id, item.revision),
    db.prepare(`UPDATE media SET item_id = NULL WHERE ${owner} AND (${keep})`).bind(item.id, item.id, item.revision),
    db.prepare(`DELETE FROM private_versions WHERE ${owner}`).bind(item.id, item.id, item.revision),
    db.prepare("DELETE FROM items WHERE id = ? AND version = 0 AND revision = ?").bind(item.id, item.revision),
  ]);
  return results[3].meta.changes > 0;
}

/** Thrown by restoreVersion() when the target version can't serve as a working copy. */
export class RestoreVersionError extends Error {}

/**
 * Load a past version's content back into the working copy as an unpublished
 * draft (studio furniture — decision #3). **Forward-only:** this does not
 * rewind anything. The restored text becomes the working copy, which the
 * author then publishes as v(current+1), so the version counter keeps its
 * strict +1 discipline (decision #19) and no subscriber ever sees a version
 * number go backwards (importer invariant #18b, which would read a regression
 * as a suspected history rewrite).
 *
 * Restoring an older version gives back its published `content_md`, which is
 * TK-stripped (publish() writes the bare output), so `tk_provenance_json` is
 * cleared: the cache is positionally aligned to scope order, and the restored
 * copy has no scopes for it to describe.
 *
 * Restoring the **current** version is "discard changes", and there the
 * working copy becomes that version whole and clean: the working copy it was
 * published from (`source_md`, with its `[TK]` scopes, and their provenance,
 * migration 0063), its attachments and its stub citation (publish
 * version-agrees the citation, §2.2, so the published one can be ahead of the
 * working copy's). Before 0063 a version kept only its stripped text, so
 * discard lost the scopes (studio#184). Such a version still gives back that
 * text, and stays dirty if it disclosed generated text: republishing the
 * stripped text would drop the disclosure (`holdsPublishedWords`).
 */
export async function restoreVersion(db: D1Database, item: ItemRow, version: number): Promise<void> {
  const row = await getVersion(db, item.id, version);
  if (!row) throw new RestoreVersionError(`item has no version ${version}`);
  if (versionState(row) === "withdrawn") {
    throw new RestoreVersionError(`v${version} is a withdrawal endcap and has no content to restore`);
  }
  const discard = version === item.version;
  // Since 0063 every version records its provenance cache (see the discard below).
  const sourced = row.source_provenance_json != null;
  // All three statements see the same source state in one transaction. Do not
  // detach attachments if an edit or publication invalidated the caller's read.
  const guard = "id = ? AND revision = ?";
  const expected = [item.id, item.revision];
  const results = await db.batch([
    db.prepare(`UPDATE media SET item_id = NULL WHERE item_id = ? AND id NOT IN (SELECT media_id FROM version_media WHERE item_id = ? AND version = ?) AND EXISTS (SELECT 1 FROM items WHERE ${guard})`)
      .bind(item.id, item.id, version, ...expected),
    // A prior detach retains the media row and bytes for its published versions.
    db.prepare(`UPDATE media SET item_id = ? WHERE id IN (SELECT media_id FROM version_media WHERE item_id = ? AND version = ?) AND EXISTS (SELECT 1 FROM items WHERE ${guard})`)
      .bind(item.id, item.id, version, ...expected),
    // Discard gives back the working copy as published, scopes and provenance and all,
    // clean (studio#184). Since 0063 every version records its provenance cache, and its
    // source only where that differs from the published text. A version from before
    // 0063 recorded neither: its published text comes back, clean unless that version
    // disclosed generated text, which a republish of the stripped text would drop.
    // The private mark goes with the copy it marked (plan §1 0f law 4): a public version was
    // never published from a tainted copy (law 5), so the provenance it gives back names no
    // private source.
    // A pending merge goes with the working copy that held its text (§16.17).
    db.prepare(`UPDATE items SET content_md = ?, tk_provenance_json = ?, tk_records_json = NULL, private_taint = 0, merge_pending_json = NULL, stub_of = CASE WHEN ? THEN ? ELSE stub_of END, dirty = ?, revision = revision + 1 WHERE ${guard}`)
      .bind(discard ? row.source_md ?? row.content_md : row.content_md, discard && sourced ? row.source_provenance_json : null, discard ? 1 : 0, row.stub_of, discard && (sourced || !row.generated_json) ? 0 : 1, ...expected),
  ]);
  if (!results[2].meta.changes) throw new ItemRevisionConflict(item.id, item.revision);
}

/** Irrevocably pin a version (§2.8). Idempotent; never unset. */
export async function pinVersion(db: D1Database, itemId: string, version: number, expectedRevision?: number): Promise<number> {
  const item = await getItem(db, itemId);
  if (!item) throw new ItemRevisionConflict(itemId, expectedRevision ?? 0);
  assertItemRevision(item, expectedRevision ?? item.revision);
  const row = await getVersion(db, itemId, version);
  if (!row || row.pinned === 1) return item.revision;
  const committed = await db.batch([
    db.prepare("UPDATE versions SET pinned = 1, pinned_at = COALESCE(pinned_at, ?) WHERE item_id = ? AND version = ? AND EXISTS (SELECT 1 FROM items WHERE id = ? AND revision = ?)")
      .bind(nowIso(), itemId, version, itemId, item.revision),
    db.prepare("UPDATE items SET revision = revision + 1 WHERE id = ? AND revision = ?")
      .bind(itemId, item.revision),
  ]);
  if (!committed[1].meta.changes) throw new ItemRevisionConflict(itemId, item.revision);
  return item.revision + 1;
}

export async function getVersion(db: D1Database, itemId: string, version: number): Promise<VersionRow | null> {
  return db
    .prepare("SELECT * FROM versions WHERE item_id = ? AND version = ?")
    .bind(itemId, version)
    .first<VersionRow>();
}

/** Published items + withdrawn endcaps, newest `updated` first (public surfaces). */
export async function listPublic(db: D1Database, limit?: number): Promise<ItemRow[]> {
  // `rowid DESC` is the tiebreaker, exactly as in feedEvents() (session 11):
  // `updated` has only second precision, so two items published inside the
  // same second sorted nondeterministically — the public feed's own order.
  // rowid is monotonic with insertion, so it resolves ties by actual order.
  const sql =
    "SELECT * FROM items WHERE status IN ('public','withdrawn') ORDER BY updated DESC, rowid DESC" +
    (limit ? " LIMIT ?" : "");
  const stmt = limit ? db.prepare(sql).bind(limit) : db.prepare(sql);
  return (await stmt.all<ItemRow>()).results;
}

/** An archive row: the item, what its published version says, and its authored kind. */
export interface ArchiveRow {
  item: ItemRow;
  latest: Pick<VersionRow, "content_html" | "stub_of" | "stub_cite"> | null;
  kind: "fragment" | "thread";
}

/**
 * Every public and withdrawn item with its published version, in listPublic's
 * order, in one query. The archive used to await publishedVersion (and
 * authoredKind for a withdrawn item) once per item, one after another, so a
 * blyg with a few thousand items ran out of wall time before it answered.
 * A withdrawn item's version row is its empty endcap, so it reads the version
 * before it for the authored kind, by the shared batched rule.
 */
export async function listArchive(db: D1Database): Promise<ArchiveRow[]> {
  const rows = (await db.prepare(
    `SELECT i.*, v.content_html AS archive_html, v.stub_of AS archive_stub_of, v.stub_cite AS archive_stub_cite,
      ${authoredItemKindSql("p")} AS archive_kind
    FROM items i
    LEFT JOIN versions v ON i.kind != 'withdrawn' AND v.item_id = i.id AND v.version = i.version
    LEFT JOIN versions p ON i.kind = 'withdrawn' AND p.item_id = i.id AND p.version = i.version - 1
    WHERE i.status IN ('public','withdrawn') ORDER BY i.updated DESC, i.rowid DESC`,
  ).all<ItemRow & { archive_html: string | null; archive_stub_of: string | null; archive_stub_cite: string | null; archive_kind: "fragment" | "thread" }>()).results;
  return rows.map(({ archive_html, archive_stub_of, archive_stub_cite, archive_kind, ...item }) => ({
    item,
    latest: archive_html === null ? null : { content_html: archive_html, stub_of: archive_stub_of, stub_cite: archive_stub_cite },
    kind: archive_kind,
  }));
}

export async function listAll(db: D1Database): Promise<ItemRow[]> {
  return (await db.prepare("SELECT * FROM items ORDER BY updated DESC, rowid DESC").all<ItemRow>()).results;
}

export async function listVersions(db: D1Database, itemId: string): Promise<VersionRow[]> {
  return (
    await db.prepare("SELECT * FROM versions WHERE item_id = ? ORDER BY version ASC").bind(itemId).all<VersionRow>()
  ).results;
}

/** The published (latest-version) content of an item; the empty endcap row for withdrawn items. */
export async function publishedVersion(db: D1Database, item: Pick<ItemRow, "id" | "version">): Promise<VersionRow | null> {
  return db
    .prepare("SELECT * FROM versions WHERE item_id = ? AND version = ?")
    .bind(item.id, item.version)
    .first<VersionRow>();
}

export interface FeedEvent {
  item: ItemRow;
  version: VersionRow;
}

/**
 * Publish events for the feed window, newest first (§2.6). One entry per
 * publish event; withdrawn items contribute only their withdrawal endcap
 * (their content is no longer published, so earlier events would be empty
 * noise — DEVLOG session 2 interpretation, carried over from tombstones).
 */
export async function feedEvents(db: D1Database, limit: number): Promise<FeedEvent[]> {
  const rows = await db
    .prepare(
      // rowid tiebreak: published_at has only second precision, so two
      // events in the same second otherwise sort nondeterministically —
      // rowid is monotonic with insertion (hence publish) order, so it
      // resolves ties to the correct chronological order every time.
      `SELECT v.item_id, v.version, v.content_md, v.content_hash, v.published_at, v.note, v.pinned, v.pinned_at
       FROM versions v JOIN items i ON i.id = v.item_id
       WHERE i.status = 'public' OR (i.status = 'withdrawn' AND v.version = i.version)
       ORDER BY v.published_at DESC, v.version DESC, v.rowid DESC LIMIT ?`,
    )
    .bind(limit)
    .all<VersionRow>();
  const items = new Map<string, ItemRow>();
  // One query for every distinct item, not one per event: the feed window
  // holds up to 50 publish events and the old per-event getItem turned one
  // feed render into dozens of sequential D1 roundtrips (~29s observed on
  // live nodes — past every reader's fetch timeout, so the feed read as
  // "invalid"). Order of events is preserved; only the item lookup is batched.
  if (rows.results.length) {
    const ids = JSON.stringify([...new Set(rows.results.map((v) => v.item_id))]);
    const found = await db
      .prepare(`SELECT * FROM items WHERE id IN (SELECT value FROM json_each(?))`)
      .bind(ids)
      .all<ItemRow>();
    for (const item of found.results) items.set(item.id, item);
  }
  const events: FeedEvent[] = [];
  for (const v of rows.results) {
    events.push({ item: items.get(v.item_id)!, version: v });
  }
  return events;
}

export async function insertMedia(
  db: D1Database,
  row: Omit<MediaRow, "created">,
  unpublishedOnly = false,
  sha256: string | null = null,
  expectedRevision?: number,
): Promise<MediaRow | null> {
  const created = nowIso();
  const item = row.item_id ? await getItem(db, row.item_id) : null;
  if (row.item_id && !item) {
    if (expectedRevision !== undefined) throw new ItemRevisionConflict(row.item_id, expectedRevision);
    return null;
  }
  if (item) assertItemRevision(item, expectedRevision ?? item.revision);
  const revision = item?.revision ?? 0;
  // Membership and the owning item's revision commit in one transaction.
  const committed = await db.batch([
    db.prepare("INSERT INTO media (id, item_id, r2_key, mime, alt, created, inline, sha256) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ? IS NULL OR EXISTS (SELECT 1 FROM items WHERE id = ? AND revision = ? AND (? = 0 OR version = 0))")
      .bind(row.id, row.item_id, row.r2_key, row.mime, row.alt, created, row.inline, sha256, row.item_id, row.item_id, revision, unpublishedOnly ? 1 : 0),
    db.prepare("UPDATE items SET dirty = CASE WHEN status = 'public' THEN 1 ELSE dirty END, revision = revision + 1 WHERE id = ? AND revision = ? AND EXISTS (SELECT 1 FROM media WHERE id = ? AND item_id = ?)")
      .bind(row.item_id, revision, row.id, row.item_id),
  ]);
  if (!committed[0].meta.changes) {
    const current = item ? await getItem(db, item.id) : null;
    if (item && current?.revision !== revision) throw new ItemRevisionConflict(item.id, revision);
    return null;
  }
  return { ...row, created };
}

/** The item's earlier upload of the same file (bytes and type) in the same placement, if any (migration 0028, studio#7). */
export async function findDuplicateMedia(db: D1Database, itemId: string, sha256: string, mime: string, inline: number): Promise<MediaRow | null> {
  return db
    .prepare("SELECT id, item_id, r2_key, mime, alt, created, inline FROM media WHERE item_id = ? AND sha256 = ? AND mime = ? AND inline = ? ORDER BY created ASC LIMIT 1")
    .bind(itemId, sha256, mime, inline)
    .first<MediaRow>();
}

export async function getMedia(db: D1Database, id: string): Promise<(MediaRow & { sha256: string | null }) | null> {
  return db.prepare("SELECT * FROM media WHERE id = ?").bind(id).first<MediaRow & { sha256: string | null }>();
}

/** The attachments a published version shows (migration 0031), detached rows included: what that version's document and pages list. */
export async function listVersionMedia(db: D1Database, itemId: string, version: number): Promise<MediaRow[]> {
  return (
    await db
      .prepare("SELECT m.* FROM version_media vm JOIN media m ON m.id = vm.media_id WHERE vm.item_id = ? AND vm.version = ? ORDER BY m.created ASC, m.rowid ASC")
      .bind(itemId, version)
      .all<MediaRow>()
  ).results;
}

/** The working copy's attachments: what the next version will show. */
export async function listMediaForItem(db: D1Database, itemId: string): Promise<MediaRow[]> {
  return (
    await db.prepare("SELECT * FROM media WHERE item_id = ? ORDER BY created ASC, rowid ASC").bind(itemId).all<MediaRow>()
  ).results;
}

/** Latest public `updated` timestamp, for manifest/index/feed build dates. */
export async function lastUpdated(db: D1Database): Promise<string> {
  const row = await db
    .prepare("SELECT MAX(updated) AS m FROM items WHERE status IN ('public','withdrawn')")
    .first<{ m: string | null }>();
  return row?.m ?? nowIso();
}
