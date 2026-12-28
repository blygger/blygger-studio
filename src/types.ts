import type { BackgroundRule } from "./background.ts";
import type { ReaderOrder } from "./feeds/reader-order.ts";
import type { CustomTheme } from "./themes.ts";
export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  OWNER_PASSWORD: string;
  COOKIE_SECRET: string;
  /**
   * Deployment mount path for the public surface (wrangler `vars`).
   * "" or "/" = domain root; otherwise a path like "/blyg". Unset falls back
   * to DEFAULT_MOUNT. Normalized by normalizeMount() (util.ts) before use —
   * session 8, locked decision #14: the mount is deployment config, never
   * protocol vocabulary.
   */
  MOUNT?: string;
  /** Explicit network exception; unset/false restricts outbound destinations. */
  ALLOW_PRIVATE_FETCH?: string;
  /** Owner/per-grant authenticated API calls per minute (default: 1,200 reads and 120 writes). */
  API_READ_LIMIT?: string;
  /** Authenticated MCP envelopes per minute, including discovery (default 300). */
  MCP_REQUEST_LIMIT?: string;
  API_WRITE_LIMIT?: string;
  /** Delegated aggregate per-minute API ceilings; owner quotas are separate. */
  API_DELEGATED_READ_LIMIT?: string;
  API_DELEGATED_WRITE_LIMIT?: string;
  MCP_DELEGATED_REQUEST_LIMIT?: string;
  /** Total AI calls reserved for owner/background work (default 5). */
  AI_OWNER_RESERVED_CALLS?: string;
  AI_GRANT_DAILY_CALL_LIMIT?: string;
  /** REST/authorization request bytes (default 8 MiB). */
  API_BODY_LIMIT?: string;
  /** Body bytes for a media upload (POST {api}/media), 50 MB unless set: clips need more than other writes. */
  MEDIA_BODY_LIMIT?: string;
  /** Actual AI provider calls per UTC day (default: 20). */
  AI_DAILY_CALL_LIMIT?: string;
  /** Stored OAuth clients plus pending anonymous registrations (default: 100). */
  OAUTH_CLIENT_LIMIT?: string;
  /** Grace for abandoned unapproved anonymous clients (default 24 hours). */
  OAUTH_UNAPPROVED_CLIENT_TTL_SECONDS?: string;
  /** The Anthropic API key (the manifest's anthropic key_secret). Wrangler secret, per security-policy.md — never in code or .dev.vars committed to git. */
  AI_PROVIDER_KEY?: string;
  /** OpenAI API key, when an OpenAI model is chosen in Settings (0.26.0). Wrangler secret. */
  OPENAI_API_KEY?: string;
  /** Google Gemini API key, when a Gemini model is chosen in Settings (0.26.0). Wrangler secret. */
  GOOGLE_AI_KEY?: string;
  /** TypeSafe System One API key, when Jev is chosen as the change classifier (session 49). Wrangler secret. */
  TYPESAFE_API_KEY?: string;
  /**
   * The Workers AI binding (`"ai": { "binding": "AI" }` in wrangler.jsonc), for
   * `@cf/…` models (studio#8). Optional and off by default: a model only runs
   * on it when the operator picks one in Settings. A `workers-ai` provider in
   * models.local.json may name a different binding; this is the default.
   */
  AI?: Ai;
}

export interface ItemRow {
  id: string;
  /** Merges waiting for the next public publish (§16.17, migration 0076): a JSON MergedFrom[], or NULL. */
  merge_pending_json?: string | null;
  /** Private concurrency identity, independent of the public version. */
  revision: number;
  kind: "fragment" | "thread" | "withdrawn";
  /** `private`: published for the owner alone, never on the wire (docs: sealed-content-build-plan §1). */
  status: "draft" | "public" | "private" | "withdrawn";
  created: string;
  updated: string;
  version: number;
  content_md: string;
  dirty: number;
  /**
   * Working-copy-side cache of per-scope TK generation provenance (migration
   * 0005) — JSON array of `ScopeProvenance | null`, positionally aligned to
   * the scope order in `content_md`, as of the last save whose grammar could be
   * read. Not a wire artifact; tk-records.ts keeps it aligned.
   */
  tk_provenance_json: string | null;
  /** What each record was written for, so an edit cannot hand it to another scope (migration 0073, tk-records.ts). */
  tk_records_json: string | null;
  /** Server-written private taint (migration 0065): 1 while the working copy holds text drawn from a private snapshot. */
  private_taint: number;
  /**
   * Opt-in public display of verified responses to this item (migration 0009,
   * §3.4). Off by default: other people's names appearing on your page is an
   * editorial act, so it is one you take deliberately, per item.
   */
  /** Legacy two-valued flag, superseded by `responses_override` (migration 0012). Retained, not read. */
  show_responses: number;
  /**
   * Whether this item shows its verified responses, or `null` to follow the
   * global default (migration 0012).
   *
   * Three states rather than two, because "off" and "no opinion" stop being
   * the same thing the moment a global default exists: an item that has never
   * been touched should follow the setting, and an item the author decided
   * about should not.
   */
  responses_override: number | null;
  /** Highlight generated spans on public pages: NULL inherits `highlight_generated_default` (migration 0020). */
  highlight_override: number | null;
  /**
   * Working-copy stub citation (migration 0007, v0.3-plan §2.2) — JSON `StubOf`
   * or null. Threads only. Carried onto the published version by publish(),
   * under the version-agreement rule; never re-derived from the body.
   */
  stub_of: string | null;
  /**
   * Fork lineage (migration 0010, v0.3-plan §2.4) — JSON `ForkedFrom` or null.
   * Set once, when the fork action makes the draft, and **immutable**: the API
   * offers no way to add, retarget or clear it, because an item either came
   * from somewhere or it didn't. That immutability is what lets the pinned
   * version documents emit it without any risk of drift.
   */
  forked_from: string | null;
  /** JSON `StubCite` (migration 0010) — the lineage citation's human half, frozen at fork. Client-side only. */
  fork_cite: string | null;
  /**
   * The thread whose `![[+ …]]` span minted this item (migration 0047,
   * tangling-plan §2.7), or null. Studio-private, never on the wire: it lets a
   * thread publish finish a tangle that stopped partway (§2.3 recovery).
   */
  tangled_from: string | null;
}

export interface Transclusion {
  id: string;
  version: number;
  /**
   * Identity origin of a remote source (v0.3-plan §2.1, decision #26) — the
   * subscription's post-redirect fetch origin per 0.2 §12.2, never the
   * manifest's self-asserted `site`. **Omitted for own-origin sources**, which
   * is what keeps every 0.2 document a valid 0.3 document unchanged.
   */
  origin?: string;
  /**
   * The frozen human half of this reference (§5.9, decision #30). Emitted for
   * **remote** entries only: for an own-origin target a reader can just fetch
   * it, so a label would be words with nothing to add.
   */
  cited?: StubCite;
  /**
   * Present only on a **partial** transclusion (§10.1–§10.3, decision #49) — the
   * passage quoted, in the W3C Web Annotation text-quote shape. `exact` is the
   * selection as normalized by `selectionText`; `prefix`/`suffix` are up to 32
   * characters either side of where it was found, for a reader that wants to
   * relocate it in a moved document.
   *
   * A reader may ignore this entirely and stay conformant: the passage is baked
   * into `content_html` like any other transclusion, the relation is still
   * `transclusion`, and staleness is §5.9 unchanged. Mention verification
   * (§15.4) ignores it, as it ignores `cited`.
   */
  selector?: TextQuoteSelector;
}

/** §10.1–§10.3's `selector` — the W3C text-quote shape, kept minimal. */
export interface TextQuoteSelector {
  exact: string;
  prefix?: string;
  suffix?: string;
}

/**
 * A stub's single target (v0.3-plan §2.2, decision #27): a blyg citation, in
 * which `origin` is REQUIRED even when it is our own (a citation is absolute),
 * or a plain-web URL. Exactly one shape per stub, exactly one target per stub.
 */
export type StubOf =
  | { origin: string; id: string; version: number; cited?: StubCite }
  | { url: string; cited?: StubCite };

/**
 * A blyg citation: origin + item + version, the shape `stub_of` uses for a blyg
 * target and the shape `forked_from` takes at 0.3 (v0.3-plan §2.4 — `origin`
 * REQUIRED, amending 0.1 §5.6's two-field form additively).
 *
 * The version a fork names MUST be a **pinned** one: a pin is an irrevocable
 * hosting promise (#8), so it is the only version anyone can promise the
 * lineage still points at.
 */
export type ForkedFrom = { origin: string; id: string; version: number; cited?: StubCite };

/**
 * One version a version absorbed (§16.17 rule 1, decision #127): a §5.9
 * reference, origin always, `cited` for another blyg's item as forks carry it.
 * Never lineage: `forked_from` is untouched by a merge.
 */
export type MergedFrom = { origin: string; id: string; version: number; cited?: StubCite };
/** Where a withdrawn item's words went (§16.17 rule 2): the absorbing version. */
export type MergedInto = { origin: string; id: string; version: number };

/**
 * The human half of a citation, frozen when it is made — at publish for a
 * stub (migration 0008), at fork time for lineage (migration 0010).
 * The marker (`stub_of` / `forked_from`) is machine-readable and never
 * changes; this is what a reader needs when the link has rotted — who it was,
 * what it said, and when we saw it.
 *
 * **On the wire since decision #30** (spec §5.9), as `cited` inside any
 * reference — it was client-side only through 0.3's first draft, on the
 * argument that another client should compose its own rather than inherit our
 * guesses. What changed: six independent implementations exist, so "compose
 * your own" means six clients each inventing a label cache, and a reader whose
 * target has disappeared is shown an identity with no words. A transclusion
 * already bakes the target's *entire* content into our document self-asserted;
 * a label is strictly weaker than what the protocol already permits.
 *
 * It is self-asserted and never authoritative: frozen at the moment the
 * reference was made (which is what makes it a citation rather than a lookup),
 * never consulted by mention verification, never rendered into `content_html`,
 * and a reader that ignores it entirely stays conformant.
 */
export interface StubCite {
  /** Whose blyg it was — the subscription's title, our own title for a self-citation, or the host. */
  source: string;
  /** Author name exactly as the origin asserted it (invariant 6 pass-through), when we hold one. */
  author?: string;
  /** Blyg items have no titles, so a short excerpt stands in for one. */
  excerpt?: string;
  /** The cited item's URL as it stood at publish time. */
  url: string;
  /** When we resolved it — the "retrieved" of an ordinary citation. */
  retrieved: string;
}

/**
 * One `generated[].sources[]` entry: the §5.9 reference (§5.7, decision
 * #44). `origin` is present for a remote source and omitted for our own, so
 * every document published before remote sources stays valid. A remote source
 * carries its frozen human half, composed when the scope was generated.
 */
export type GenerationSource = ItemGenerationSource | PageGenerationSource;
export interface ItemGenerationSource {
  id: string;
  version: number;
  origin?: string;
  cited?: StubCite;
}
/**
 * A web page the generator read (decision #117, spec 0.4 §16.16): §10.6's
 * plain-web shape, never a §5.9 reference. It has no version, so `cited`
 * carries when it was read, and it notifies nobody.
 */
export interface PageGenerationSource {
  url: string;
  cited: StubCite;
}

/** Per-scope TK generation provenance (tk-core-plan.md §3.1/§4). */
export interface ScopeProvenance {
  sources: GenerationSource[];
  model?: string;
  at?: string;
  /**
   * The output drew on the notebook: a private snapshot among the sources, or
   * input already marked (private taint, Venkat, session 84). The working copy
   * then reads like a private item and publishes only privately.
   */
  private?: true;
}

/** A private version (migration 0059): studio history, never on a public route. */
export interface PrivateVersionRow {
  item_id: string;
  version: number;
  content_md: string;
  content_html: string;
  published_at: string;
  note: string | null;
}

export interface VersionRow {
  /** §16.17 rule 1: the versions this one absorbed, a JSON MergedFrom[]; fixed with the version (migration 0076). */
  merged_from_json?: string | null;
  /** §16.17 rule 2: on a withdrawal endcap only, the version that absorbed this item, a JSON MergedInto. */
  merged_into_json?: string | null;
  /** NULL only for legacy versions whose intent was not established (0034). */
  kind: 'fragment' | 'thread' | 'withdrawn' | null;
  item_id: string;
  version: number;
  content_md: string;
  /** Publish-time rendering; for threads this holds the baked transclusion snapshots (migration 0003). */
  content_html: string;
  content_hash: string;
  published_at: string;
  note: string | null;
  /** JSON [{id,version}] for threads; null for fragments (migration 0003). */
  transclusions: string | null;
  pinned: number;
  pinned_at: string | null;
  /** JSON ScopeProvenance[] (migration 0005); null when this version involved no TK generation. */
  generated_json: string | null;
  /** JSON `StubOf` as published (migration 0007); null for non-stubs and for every withdrawal endcap. */
  stub_of: string | null;
  /** JSON `StubCite` (migration 0008) — the citation's human half, frozen at publish so it survives link rot. Client-side only. */
  stub_cite: string | null;
  /** 1 when the studio drafted this version's note and the author published it unedited (migration 0015, #40). */
  note_generated: number;
  /** The working copy this version was published from, `[TK]` scopes included, where it differs from `content_md` (else NULL), and its provenance cache, always set since migration 0065 (studio#184; NULL marks an older version). Studio-private. */
  source_md?: string | null;
  source_provenance_json?: string | null;
  /** JSON `author` frozen at publish (migration 0071); null for a version published before bylines were stored. */
  author_json?: string | null;
  /** JSON `LinkEntry[]` (migration 0048, §10.3a): the plain internal links this version resolved; null for none. */
  links_json: string | null;
}

export interface MediaRow {
  id: string;
  item_id: string | null;
  r2_key: string;
  mime: string;
  alt: string | null;
  created: string;
  /** 1 when the studio placed it in the text (migration 0016): shown only where referenced. */
  inline: number;
}

export interface AuthorLink {
  label: string;
  url: string;
}

// --- v0.2 "Roots" subscribe side (migration 0004, v0.2-plan.md §4.1) ---

export interface SubscriptionRow {
  id: string;
  kind: "blyg" | "rss";
  origin: string;
  feed_url: string;
  title: string;
  status: "active" | "paused" | "degraded";
  etag: string | null;
  last_modified: string | null;
  last_poll_at: string | null;
  newest_guid: string | null;
  fail_count: number;
  last_index_sync_at: string | null;
  in_blogroll: number;
  /** JSON array of ImporterFlag strings — the discrepancy log surfaced in the subs UI. */
  flags: string;
  created: string;
  /** 1 = the title follows the source (manifest or channel title); 0 = the owner named it. */
  title_auto: number;
  /** 1 = the owner moved this whole blyg to Background in the reader (migration 0046). */
  background?: number;
  /** JSON `Surface` (src/surface.ts): where a templated blyg's files live. NULL = default paths. */
  surface: string | null;
  /**
   * A hopper subscription (migration 0038; spec 0.4 §16.12, decision #86):
   * the hopper feed's resolved absolute URL. NULL for every other subscription. Such a
   * row is `kind: "rss"` (its entries are L0 rows), its `origin` is the blyg's
   * identity origin and its `feed_url` the hopper feed: identity is the pair.
   * Lookups that mean "the whole blyg at this origin" exclude it.
   */
  hopper_feed?: string | null;
}

export interface ImportedItemRow {
  /** An imported endcap's `merged_into` (§16.17 rule 2, migration 0076), a JSON MergedInto, or NULL. */
  merged_into_json?: string | null;
  subscription_id: string;
  remote_id: string;
  kind: "fragment" | "thread";
  state: "current" | "tombstone";
  version: number;
  created: string | null;
  updated: string | null;
  observed_at: string;
  content_md: string;
  content_html: string;
  content_hash: string | null;
  author_json: string | null;
  media_json: string | null;
  transclusions_json: string | null;
  /** JSON `LinkEntry[]` as the item document published it (migration 0048, §10.3a); null for none. */
  links_json: string | null;
  l0: number;
  pinned_version_retained: number | null;
  /** Origin-relative permalink as the origin itself declares it (item doc `page`, v0.3-plan §2.3.2); null when the origin omits it and the f/·t/ convention applies. */
  page: string | null;
  /** The origin's `stub_of`, verbatim JSON (migration 0017, studio#12). */
  stub_of_json: string | null;
  /** The origin's `forked_from`, verbatim JSON (migration 0017). */
  forked_from_json: string | null;
  /** JSON `generated` array as published (migration 0027); null when none or imported before it. */
  generated_json: string | null;
  /** §16.14 `syndication` as fetched (migration 0049); null when none. */
  syndication_json?: string | null;
}

export interface HopperRow {
  id: string;
  name: string;
  slug: string | null;
  public: number;
  created: string;
  /** Latches to 1 the first time the hopper is made public — see migration 0006. A frozen slug never re-derives from a rename. */
  slug_frozen: number;
  /** One line shown on the public page and in Collections (migration 0018); null when unset. */
  description: string | null;
}

export interface HopperItemRow {
  hopper_id: string;
  subscription_id: string;
  remote_id: string;
  added_at: string;
}

export interface SignalRow {
  subscription_id: string;
  remote_id: string;
  thumb: 1 | -1;
  at: string;
}

// --- v0.3 "Trunk" Webmention (migration 0007, v0.3-plan.md §4.1) ---

/** Why a mention relates to us — read out of the source document's own structure, never from body text (§2.3.5). */
/** `link` (§10.3a, #79) is a notice, never a response (§15.5): kept off every public responses list. */
/** `merge` (§16.17 rule 4, #127) is a notice as well. */
export type MentionRelation = "stub" | "transclusion" | "fork" | "source" | "link" | "merge";

/**
 * An inbound mention. `pending` → `verified` | `failed` | `gone`; a row that
 * verified once and stops verifying becomes `gone` rather than being deleted,
 * so a stubber who withdraws and republishes is recognized, not treated as new.
 * No source content is ever stored — this row is a pointer (§2.3.5).
 */
export interface MentionInRow {
  id: string;
  source: string;
  target: string;
  target_item_id: string;
  status: "pending" | "verified" | "failed" | "gone";
  relation: MentionRelation | null;
  source_origin: string | null;
  source_id: string | null;
  source_kind: string | null;
  source_version: number | null;
  source_author_json: string | null;
  source_page: string | null;
  first_seen: string;
  last_seen: string;
  verified_at: string | null;
  attempts: number;
  error: string | null;
  /** The author took this one off the public list (migration 0009). Still visible in the studio, so it can be put back. */
  hidden: number;
}

/** An outbound mention. Fire-and-forget from the author's view: publish enqueues, the cron drains (§2.3.3/§2.3.4). */
export interface MentionOutRow {
  id: string;
  item_id: string;
  /** Our own version that carried the reference. */
  version: number;
  /**
   * The *target's* version this mention was sent about (§15.2, migration 0011).
   * Null for a `{url}` stub, whose target has no version, and for rows written
   * before the column existed. It is the whole re-send test: unchanged means
   * not re-sent.
   */
  target_version: number | null;
  target: string;
  endpoint: string | null;
  status: "pending" | "sent" | "failed" | "no_endpoint";
  attempts: number;
  next_attempt_at: string | null;
  last_error: string | null;
  created: string;
}

/** Site settings with defaults applied. */
/** Session 61: the latest note, every note, or an AI summary of them. */
export type ChangelogDisplay = "latest" | "history" | "summary";
export const CHANGELOG_DISPLAYS: readonly ChangelogDisplay[] = ["latest", "history", "summary"];

export interface Settings {
  site_title: string;
  /** Reading theme for the public pages — a key of THEMES, "custom" for custom_theme, or "auto" to follow the reader's system preference. */
  theme: string;
  /** The author's own palette (the nine values a preset has), used when theme is "custom". Null until one is saved. */
  custom_theme: CustomTheme | null;
  /** Optional dark companion to custom_theme. When set, the custom theme follows the reader's light/dark preference, as Auto does. */
  custom_theme_dark: CustomTheme | null;
  /** What the custom look is called when shared ("Pink Quill"). Empty when unnamed. */
  custom_theme_name: string;
  /** Reading typeface for the public pages: a key of FONTS (system font stacks only). "book" is the stylesheet's own. */
  font: string;
  author_name: string;
  /** Where the author is found on the web (§2.3 `author.url`); empty = the blyg's own address. */
  author_url: string;
  author_bio: string;
  author_links: AuthorLink[];
  /** Canonical origin (full base URL incl. any mount path, e.g. https://example.com/blyg/); empty = derive from request origin + MOUNT. */
  site_url: string;
  /**
   * IANA timezone for **rendering dates only** (session 28). Empty = UTC.
   *
   * A Worker runs with its clock in UTC, so `toLocaleDateString` rendered every
   * date in UTC regardless of where the author lives — which is why an evening
   * post could show tomorrow's date on its own page.
   *
   * **The wire does not move.** Feed dates stay RFC-822, item documents stay
   * ISO-8601 UTC, and `toIsoUtc()` keeps normalizing at the parse boundary.
   * Writing local time into a feed would reintroduce the session-18
   * reading-list sort bug on every subscriber that reads us — their sort
   * compares instants, and a local-time string is not one.
   */
  timezone: string;
  avatar_media_id: string;
  /**
   * Whether an item with no image of its own uses the avatar as its social preview
   * image (session 96). On by default; off, such an item unfurls as a text card.
   */
  social_avatar: boolean;
  /**
   * Deprecated alias (0.26.0): reads as the TK model; writing it sets both the
   * TK and changelog models. Kept one release for tools that still send it.
   */
  ai_model: string;
  /** Model for each AI function (0.26.0); a model id from the manifest or typed in. Empty = not configured. */
  ai_model_tk: string;
  ai_model_changelog: string;
  /** Feed scoring: stored now, used once the smart feed's agent exists. */
  ai_model_feed: string;
  /** Text helpers (catch-up-summary, src/helpers/); empty uses ai_model_changelog. */
  ai_model_helpers: string;
  /**
   * The change classifier (session 49): a decision model id (Clef, Jev), or
   * empty, which is off and the default. See src/change-class.ts.
   */
  ai_model_classify: string;
  /**
   * Whether the classifier's category leads the changelog note text, applied in
   * the publish dialog where the author sees it. On by default. With no
   * ai_model_classify, a drafted note judges the change itself and leads with
   * the word (ROADMAP row 87, change-note.ts). The category never travels as a field.
   */
  change_category_in_note: boolean;
  /** The smart feed's rubric: how the owner's agent should score new items. Stored only, for now. */
  feed_prompt: string;
  /** TK generation: optional site-level style prompt appended to every generation request. */
  ai_style_prompt: string;
  /** What an item's own public page shows of its changelog (session 61). */
  changelog_display: ChangelogDisplay;
  /** The same, for blyg items in the reader. */
  reader_changelog_display: ChangelogDisplay;
  /** Owner instructions for changelog summaries and history-to-date notes. */
  changelog_summary_prompt: string;
  /** Which Background rules count in the reader (src/background.ts); all on by default. */
  bg_rules: Record<BackgroundRule, boolean>;
  /** The reader's order (src/feeds/reader-order.ts): pace-layered, the default, or newest first. */
  reader_order: ReaderOrder;
  reader_mark_read: "seen" | "opened" | "never";
  /** Who writes the default Agentic feed: an outside agent (the default), the built-in digest, or nobody, the feed off (session 90). */
  agentic_driver: "off" | "external" | "resident";
  /** With the feed off, the Reading tab is hidden too. */
  agentic_hidden: boolean;
  /** How often the built-in digest is written. */
  agentic_frequency: "hourly" | "daily" | "weekly";
  /** The owner's name for the Agentic feed tab, also the heading of each edition's thread. */
  agentic_title: string;
  /** How often the quote-refresh daemon runs (src/refresh-schedule.ts); manual is Run now only. */
  quote_refresh: "manual" | "hourly" | "every-6-hours" | "daily" | "weekly";
  /** Threads one quote-refresh run may republish (src/quote-refresh.ts REFRESH_LIMITS). */
  quote_refresh_limit: 10 | 25 | 50 | 100 | 250;
  /** The largest clip an upload takes, in MB (row 190); the API body limit also bounds it. */
  video_clip_mb: number;
  /** How many clips this blyg holds (row 190); 0 turns clip uploads off. */
  video_clips_max: number;
  /**
   * Whether this blyg receives Webmentions (0.3 §15, which is **OPTIONAL at
   * every level**). When false the endpoint 404s, the manifest omits its
   * `webmention` key and pages omit the `rel="webmention"` link and header —
   * §15.1: the advertisement is "present only when mentions are accepted".
   *
   * A deployment setting rather than an `Env` var on purpose: it is the one
   * thing an operator who did not want an unauthenticated public endpoint
   * needs to reach, and a setting lives in D1, so it survives the re-clone
   * that is how a hand-stood node upgrades (README § Releases and upgrading).
   * Sending is unaffected — a blyg that does not receive mentions still sends
   * them.
   */
  accept_mentions: boolean;
  /**
   * Check for a newer release of this client and show a banner in the studio
   * when one exists. **Off by default, and that default is the design.**
   *
   * A client that phones home unasked is the wrong shape for a medium whose
   * whole claim is that nothing needs a company in the middle — so this is an
   * operator's choice, made once, rather than something every node does
   * because we shipped it that way. Nothing is sent: it is a GET of a public
   * release feed, with no identifier of this blyg attached, and the answer is
   * used only to render a line in your own studio.
   *
   * The wire is untouched. Venkat's session-26 ruling put the version alert
   * directory-side and off the wire, and that is unchanged: no manifest key,
   * nothing a reader can see, nothing another client must implement. This is
   * the same fact reaching the same operator through the one surface only they
   * look at. (#18d governs *protocol* version, a different question.)
   */
  update_check: boolean;
  /**
   * Whether items show their verified responses when they express no
   * preference of their own (session 28).
   *
   * Off by default, which preserves the session-23 ruling's shape: a response
   * list is opt-in, because it is a page built out of *other people's* items
   * and publishing one is an editorial act. The setting moves that decision
   * from per-item to once — it does not reverse it.
   */
  show_responses_default: boolean;
  highlight_generated_default: boolean;
  /**
   * Draft a changelog note with the configured model whenever a new version is
   * published with an empty note (#40). The draft is shown for editing before
   * anything is published; off by default, because it spends the operator's key.
   */
  auto_change_notes: boolean;
  /** Where you type to search in the [[ / ![[ picker (0.29): auto = the editor with a mouse, the panel on touch. */
  picker_typing: "auto" | "editor" | "panel";
  /** What a publish that names no visibility does to an item that was never public. */
  default_visibility: "public" | "private";
  /** The home page order, an id from `src/feeds` (session 46). Absent = pace-layered; migration 0029 keeps published nodes newest-first. */
  feed_order: string;
  /** A published thread shown at the mount root instead of the latest items (session 47); empty = the latest items. */
  front_page: string;
  /** Where the latest items live, `{mount}/{posts_path}/`; served whether or not a front page is set. */
  posts_path: string;
  /** The links section on every public page (session 47): below the content, or a sidebar on wide screens. */
  links_position: "bottom" | "left" | "right";
  /** Published threads listed first in the links section, in this order. */
  links_threads: string[];
  /** The owner's own links in the links section, after the collections. */
  links_external: AuthorLink[];
  /** Public collections (hoppers) in the links section. On by default. */
  links_collections: boolean;
  /** The blogroll's OPML file in the links section, when the blogroll has anyone in it. On by default. */
  links_opml: boolean;
  /** Each blogroll entry as its own link in the links section (ROADMAP row 68). Off by default. */
  links_blogroll: boolean;
  /** A link to blygger.org (the protocol) in the links section. On by default (ROADMAP row 5). */
  links_blygger_org: boolean;
  /** A link to blygger.com (the directory) in the links section. On by default. */
  links_blygger_com: boolean;
  /**
   * Per-hopper RSS feeds at `{mount}/h/{slug}/feed.xml`, their page links and the
   * manifest's `hoppers` key (src/hopper-feed.ts). Off by default: spec 0.4 §16.12
   * (decision #86) is a ruled shape awaiting its two-node gate.
   */
  hopper_feeds: boolean;
  /** Background 4b: judge other blygs' new versions with the change classifier (off by default). */
  bg_model_imported: boolean;
  /** Background 4b: the owner's routing instruction; non-empty sends the note too (#96 (a)). Empty by default. */
  bg_instruction: string;
  /** Under a routing instruction, keep in view an entry whose note understates the change (on by default; Fable's amendment, session 78). */
  bg_flag_disagreement: boolean;
  /** The Studio's own theme (session 78): empty, the default, wears `theme`; else a theme name or "custom". Public pages always use `theme`. */
  studio_theme: string;
  /** The setup wizard's state: `pending` (fresh install), `notice` (existing node, told once), `done`. */
  setup: "pending" | "notice" | "done";
  /** Where to ask. Configurable so a fork checks its own releases, not ours. */
  update_feed_url: string;
  /**
   * Whether the operator has been told that update checking is on. Because the
   * default is on, they are owed that sentence once — a background network call
   * nobody mentioned is the thing the default-off argument was right about, and
   * saying so plainly is what buys the default.
   */
  update_notice_ack: boolean;
  /** The newest blygger.com listing the owner has seen in Discover (ISO), or "" for never. */
  discover_seen_at: string;
  setup_seen_version: string;
  /** Studio extensions enabled on this node (docs/extensions.md). Every extension starts disabled. */
  extensions: string[];
}

/**
 * Single source of truth for the project's brand tokens (session 6 rename,
 * ygg -> blygger). `name` is the human-facing brand; `slug` is the
 * machine-facing *wire* token: manifest filename, JSON version key, GUID
 * scheme, XML namespace prefix + element names, cookie name, CSS class
 * prefix. These are protocol-permanent and never vary per deployment.
 *
 * Session 8 (locked decision #14) split the *mount* — where under a domain
 * the public surface lives — out of the slug: the mount is deployment config
 * (Env.MOUNT, default DEFAULT_MOUNT below), freely assignable including ""
 * (domain root). `/blyg/blyg.json` is the intended asymmetry: the path is
 * the deployer's, the filename is the protocol's. Config files that can't
 * import this (wrangler.jsonc, package.json) are listed in RENAME.md.
 */
export const BRAND = {
  name: "blygger",
  slug: "blyg",
  /** Protocol XML namespace URI. Permanent opaque token (decision #22): never tracks the protocol version — the manifest "blyg" key is the version signal. */
  nsUri: "https://blygger.org/ns/0.1",
} as const;

/** Reference-client default mount when Env.MOUNT is unset. Deployment lexicon, not wire vocabulary — deliberately ≠ BRAND.slug. */
export const DEFAULT_MOUNT = "/blyg";

/** Origin-relative path of the reference client's Webmention endpoint (v0.3-plan §2.3.1) — inside the origin surface, because it is a protocol surface. */
export const WEBMENTION_PATH = "webmention";

/**
 * This client's own name and version — deliberately NOT derived from BRAND.
 * Renamed from `blyg-ref` to `blygger-studio` at session 26 (2026-09-28), when
 * the client moved to its own repo: six independent implementations now exist,
 * so "the reference client" stopped being a name and became a role. `blyg-ref`
 * is left free as a generic conformance label.
 *
 * The client version is independent of PROTOCOL_VERSION below and always will
 * be: this is implementation identity, which the wire is indifferent to.
 */
import { CLIENT } from "./client.ts";
export { CLIENT, FRAGMENT_MAX_CHARS } from "./client.ts";

/**
 * Manifest `generator` key — informative per decision #18d, never a
 * compatibility gate. Nodes that never upgrade keep reporting `blyg-ref/0.3.0`
 * truthfully; blygger.com's directory reads this key to census the ecosystem,
 * which is the whole version-alert mechanism (roadmap-tracks.md, Track 3.1).
 */
export const GENERATOR = `${CLIENT.name}/${CLIENT.version}`;

/**
 * Manifest `generator_url` — one absolute URL to this client's canonical source
 * (§6.1, decision #34; the precedent is Atom's generator `uri`). SHOULD be
 * emitted, and readers MUST NOT gate on it (§3.2), so it is honesty for
 * directories and strangers rather than a compatibility signal. Derived from
 * `CLIENT` exactly as `GENERATOR` is, because a hand-written copy of an
 * identity string is how both user agents drifted two versions stale.
 *
 * There is deliberately no maintained/unmaintained companion: the software that
 * would have to say "I am unmaintained" is exactly the software nobody is
 * updating, so maintenance is for directories to observe, never for the wire to
 * assert.
 */
export const GENERATOR_URL = CLIENT.url;
/**
 * Version key policy (v0.2-plan.md §2.3, decision #18d): the spec version this
 * deployment **implements**, and informative rather than a compatibility gate —
 * readers MUST accept any 0.x value and ignore constructs they don't know.
 *
 * Bumped to "0.3" at session 23, when `page`, `stub_of` and
 * `transclusions[].origin` went live, *before* `protocol-v0.3.md` exists. That
 * ordering is deliberate and has precedent: "0.2" shipped at session 13 with
 * the blogroll key and its document was not drafted until session 20. The key
 * reports what the wire carries; the document follows (decision #21 — building
 * the implementation is how the protocol gets tested).
 *
 * "0.4" since 0.41.0 (session 44): remote generation sources (§5.7,
 * decision #44) put `origin` on `generated[].sources[]` and a `source`
 * mention on the wire, a construct a receiver must act on (#43), and the
 * templated surface (§6.1) was already read. Bumped with the build and
 * before `protocol-v0.4.md` exists, as both earlier bumps were. Pinned files
 * report it too: a pin's promise is its content (§8 rules 1 and 6), and this
 * key says what the serving deployment implements.
 */
export const PROTOCOL_VERSION = "0.4";
/**
 * The conformance level this deployment implements. **2 since session 27:** 0.3
 * §3 defines L2 as this specification, and live nodes were publishing 0.3
 * constructs — `page`, `stub_of`, `transclusions[].origin`, threads,
 * Webmention — while still announcing `1`. Readers may not gate on the level
 * (§3.2), so this is honesty rather than compatibility; it was wrong in the one
 * way a self-report can be wrong, which is by understating what is there.
 */
export const PROTOCOL_LEVEL = 2;
export const FEED_WINDOW = 50;
export const FEED_PAGE_SIZE = 100;
