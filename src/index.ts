import { privateItemHidden } from './private-access.ts';
import { publicRetainedMediaSql, avatarMediaSql } from './media-retention.ts';
import { authoredVersionKind } from './version-state.ts';
import { WorkerEntrypoint } from 'cloudflare:workers';
import { conditionalHtmlResponse, htmlCacheResponse, publicHtmlKey, publicHtmlRequest, publicHtmlRevision } from './html-cache.ts';
import { readChanges } from './changes.ts';
import { verifySession } from "./auth.ts";
import { verifyBearer } from "./oauth.ts";
import { requestError } from './request-error.ts';
import { statusError } from './api-error.ts';
import { fontCss } from "./fonts.ts";
import { listHomeItems } from "./public-feed.ts";
import { studioSpa } from "./spa.ts";
import { authorizationApi } from './authorization-api.ts';
import { oauthRoutes } from './oauth-routes.ts';
import { serveMcp } from './mcp.ts';
import { byteRange } from "./media-range.ts";
import { posterKey } from "./media-poster.ts";
import { conditionalResponse, EXPOSED_RESPONSE_HEADERS, setResponseHeaders, validatedResponse } from './http-response.ts';
import { createOwnerApi } from "./owner-api.ts";
// Studio is mounted at {mount}/studio and its assets share that range.
// The API shares the deployment mount. Register both before the public
// sub-app so public-page cache middleware cannot wrap private responses.

import { type Context, Hono } from "hono";


import { buildBlogrollOpml } from "./importer/opml.ts";
import { loadHopperMembers, publicHopperPage } from "./importer/pages.ts";
import { buildHopperFeedXml } from "./hopper-feed.ts";
import { backfillImportedMentions } from "./importer/mention-index.ts";
import { repairImportedUrls, runScheduledPoll } from "./importer/schedule.ts";
import { getHopperBySlug, listBlogrollSubscriptions, sweepOrphanedImports } from "./importer/store.ts";
import { flagSameBlygPairs } from "./importer/same-blyg.ts";
import { purgeExpiredTrash } from "./importer/trash.ts";
import { resolveFrontPage } from "./front-page.ts";
import { authoredKind, getItem, getMedia, getSettings, getVersion, listPublic } from "./model.ts";
import { refreshRepublisher } from "./api.ts";
import { MENTION_CAP_PER_ORIGIN, runQuoteRefresh } from "./quote-refresh.ts";
import { refreshDue } from "./refresh-schedule.ts";
import type { OperationContext } from "./operation-types.ts";
import { servedPublicly, servedPubliclySql } from "./served-publicly.ts";
import { archivePage, feedPage, generatedHighlightCss, permalinkPage, pinnedVersionPage, STYLE_CSS, themeCss, threadPage } from "./pages.ts";
import { buildArchiveIndex, buildItemJson, buildManifest, buildPinnedVersionJson, siteOrigin } from "./protocol.ts";
import { cachedFeed, refreshConfiguredFeed } from './feed-cache.ts';
import { platformFetchFor } from "./importer/http.ts";
import { mentionFetchFor } from "./mentions/http.ts";
import { receiveMention, verifyMention } from "./mentions/receive.ts";

import { drainOutbound } from "./mentions/send.ts";
import { drainImportedChanges } from "./background-model.ts";
import { writeResidentDigest } from "./agentic-digest.ts";
import { digestDue } from "./agentic-schedule.ts";
import { pruneFailedInbound } from "./mentions/store.ts";
import type { Env, Settings } from "./types.ts";
import { FEED_PAGE_SIZE, WEBMENTION_PATH } from "./types.ts";
import { normalizeMount, deploymentPaths } from "./util.ts";
import type { ItemRow } from "./types.ts";
import { meaningful, ownChangelog, ownSubject, storedSummary, summarizeChangelog } from "./changelog-summary.ts";

/**
 * An item page in summary mode (Settings' changelog_display) whose summary is
 * not written yet asks for one after the response, so a visitor never waits on
 * a model. The page shows the full changelog meanwhile. One call per item
 * version: summarizeChangelog claims the row first, and a failure is retried
 * only after an hour (src/changelog-summary.ts).
 */
function summarizeInBackground(c: Context<{ Bindings: Env }>, settings: Settings, item: ItemRow): void {
  if (settings.changelog_display !== "summary" || item.kind === "withdrawn" || item.version === 0) return;
  const env = c.env;
  const work = (async () => {
    if (await storedSummary(env.DB, ownSubject(item.id), item.version)) return;
    const entries = await ownChangelog(env.DB, item.id);
    if (!meaningful(entries)) return;
    const r = await summarizeChangelog(env, ownSubject(item.id), item.version, entries);
    if (!r.ok && r.status !== 409) console.warn("changelog summary", item.id, r.error);
  })().catch((e) => console.error("changelog summary failed", item.id, e));
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    // No execution context (some tests): the promise still runs to completion.
  }
}

const cors = (c: { header: (k: string, v: string) => void }) =>
  c.header("Access-Control-Allow-Origin", "*");

/** Build the app for one normalized mount ("" = root, else "/path"). */
export function makeApp(mount: string) {
  const app = new Hono<{ Bindings: Env }>({ strict: false });
  const paths = deploymentPaths(mount);
  const outerError = (path: string, status: number, message: string) => {
    const privateRequest = path === paths.api || path.startsWith(paths.api + '/') ||
      path.replace(/\/+$/, '') === paths.mcp;
    return privateRequest ? statusError(status, message) : { error: message };
  };
  app.onError((_error, c) => {
    // Authentication driver failures can contain SQL parameters and secrets.
    // Keep a bounded event rather than Hono's default raw Error/stack output.
    console.error('Worker request failed', requestError(_error, c));
    return c.json(outerError(c.req.path, 500, 'internal server error'), 500, { 'Cache-Control': 'no-store' });
  });
  app.use('*', async (c, next) => {
    c.env = { ...c.env, MOUNT: mount };
    const path = c.req.path, studio = paths.studio;
    if (path === paths.api || path.startsWith(paths.api + '/') || path === studio || path.startsWith(studio + '/')) {
      const url = new URL(c.req.url);
      const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if (url.protocol !== 'https:' && !loopback) return c.json(outerError(path, 400, 'HTTPS required'), 400, { 'Cache-Control': 'no-store' });
    }
    await next();
  });

  // --- Private deployment routes precede public cache middleware. ---

  app.route(paths.studio + '/auth', oauthRoutes());
  app.all(paths.studio + '/mcp', c => serveMcp(c.req.raw, c.env, c.executionCtx));
  app.use(paths.api + '/*', async (c, next) => {
    if (c.req.header('authorization') || c.req.method === 'OPTIONS') {
      c.header('Access-Control-Allow-Origin', '*');
      c.header('Access-Control-Allow-Methods', 'GET, HEAD, POST, PATCH, PUT, DELETE, OPTIONS');
      c.header('Access-Control-Allow-Headers', 'Authorization, Content-Type, If-None-Match');
      c.header('Access-Control-Expose-Headers', EXPOSED_RESPONSE_HEADERS);
      if (c.req.method === 'OPTIONS') return c.body(null, 204, { 'Cache-Control': 'no-store' });
    }
    await next();
  });
  app.route(paths.api, authorizationApi);
  app.route(paths.studio, studioSpa(mount));

  app.route(paths.api, createOwnerApi(undefined, undefined, paths.api));

  // --- Public surface: mount-relative — cache 60s; JSON/XML get permissive CORS. ---

  const pub = new Hono<{ Bindings: Env }>({ strict: false });

  // Wire resources are readable by browser clients on other origins, including
  // errors and explicit conditional requests. This excludes owner UI and MCP.
  const wireRead = (path: string) => /\.(?:json|xml|opml)$/.test(path) || path.startsWith(mount + '/media/');
  pub.use('*', async (c, next) => {
    if (c.req.method === 'OPTIONS' && wireRead(c.req.path)) {
      return c.body(null, 204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, If-None-Match',
        'Access-Control-Expose-Headers': EXPOSED_RESPONSE_HEADERS,
        'Cache-Control': 'no-store',
      });
    }
    await next();
    if (wireRead(c.req.path)) setResponseHeaders(c, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': EXPOSED_RESPONSE_HEADERS,
    });
  });
  pub.use("*", async (c, next) => {
    await next();
    if (!c.res.headers.has('Cache-Control')) {
      c.header('Cache-Control', c.res.ok ? 'public, max-age=60' : 'no-store');
    }
    const type = c.res.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
    const text = type === 'application/json' || type === 'application/rss+xml' ||
      type === 'text/x-opml' || type === 'text/css';
    if (c.res.status === 200 && text && !/\b(?:private|no-store)\b/i.test(c.res.headers.get('Cache-Control') ?? '')) {
      c.header('Cache-Control', 'no-cache');
      c.res = await validatedResponse(c.req.raw, c.res);
    }
  });

  // strict:false: serves both {mount} and {mount}/ (and "/" at root mount).
  // The root shows the front page when one is set (and still a published
  // thread), else the latest items. src/front-page.ts has the design.
  pub.get("/", async (c) => {
    const settings = await getSettings(c.env.DB);
    const front = await resolveFrontPage(c.env.DB, settings);
    if (front) {
      webmentionLink(c, settings);
      summarizeInBackground(c, settings, front);
      return c.html(await threadPage(c.env.DB, settings, front, mount, siteOrigin(settings, c.req.url, mount)));
    }
    return latestItems(c, settings, false);
  });

  /** The latest items, at the root or at `{mount}/{posts_path}/`. */
  const latestItems = async (c: Context<{ Bindings: Env }>, settings: Settings, atPostsPath: boolean) => {
    const origin = siteOrigin(settings, c.req.url, mount);
    // The front page is not a post, as on WordPress: it stays in feed.xml,
    // the archive and the index, but not in this list.
    const front = atPostsPath ? await resolveFrontPage(c.env.DB, settings) : null;
    const items = (await listHomeItems(c.env.DB, settings, FEED_PAGE_SIZE + 2)).filter((i) => i.id !== front?.id);
    const hasMore = items.length > FEED_PAGE_SIZE;
    const url = `${origin}${settings.posts_path}/`;
    // Without a front page the same list is the root's, and the root is the one to index.
    const at = !atPostsPath ? { url: origin } : front ? { url } : { url, canonical: origin };
    return c.html(await feedPage(c.env.DB, settings, items.slice(0, FEED_PAGE_SIZE), hasMore, mount, origin, at));
  };

  // The stylesheet carries the author's chosen theme appended to the base, so
  // a theme change is one file for every page and the static export picks it
  // up by fetching this route like any other.
  pub.get("/style.css", async (c) => {
    const settings = await getSettings(c.env.DB);
    return c.text(STYLE_CSS + themeCss(settings.theme, settings.custom_theme, settings.custom_theme_dark) + fontCss(settings.font) + generatedHighlightCss(settings.highlight_generated_default), 200, { "Content-Type": "text/css; charset=utf-8" });
  });

  pub.get("/feed.xml", async (c) => {
    return cachedFeed(c.req.raw, c.env, mount, work => c.executionCtx.waitUntil(work));
  });

  pub.get("/blyg.json", async (c) => {
    const settings = await getSettings(c.env.DB);
    cors(c);
    return c.json(await buildManifest(c.env.DB, settings, siteOrigin(settings, c.req.url, mount)));
  });

  pub.get("/items/index.json", async (c) => {
    cors(c);
    return c.json(await buildArchiveIndex(c.env.DB));
  });

  // §2.2 blogroll: 404 when no subscription is flagged public.
  pub.get("/blogroll.opml", async (c) => {
    const subs = await listBlogrollSubscriptions(c.env.DB);
    if (!subs.length) return c.notFound();
    const settings = await getSettings(c.env.DB);
    cors(c);
    return c.body(buildBlogrollOpml(subs, settings.site_title), 200, { "Content-Type": "text/x-opml; charset=utf-8" });
  });

  // §4.2 public hopper page: curation display only (decision #12) — 404 unless the hopper is public.
  pub.get("/h/:slug", async (c) => {
    const hopper = await getHopperBySlug(c.env.DB, c.req.param("slug"));
    if (!hopper || hopper.public !== 1) return c.notFound();
    // The owner's own items show once published, and not after withdrawal.
    const items = await loadHopperMembers(c.env.DB, hopper.id);
    const settings = await getSettings(c.env.DB);
    return c.html(await publicHopperPage(c.env.DB, settings, hopper, items, mount, siteOrigin(settings, c.req.url, mount)));
  });

  // A public hopper's own feed (src/hopper-feed.ts; spec 0.4 §16.12 rule 3),
  // served only while `hopper_feeds` is on. Every other case is the same
  // 404 as an unknown slug, so a private hopper leaks nothing, not even that
  // it exists. The path is hopperFeedPath(); Hono needs it as a literal.
  pub.get("/h/:slug/feed.xml", async (c) => {
    const settings = await getSettings(c.env.DB);
    if (!settings.hopper_feeds) return c.notFound();
    const hopper = await getHopperBySlug(c.env.DB, c.req.param("slug"));
    if (!hopper || hopper.public !== 1 || !hopper.slug) return c.notFound();
    cors(c);
    const xml = await buildHopperFeedXml(c.env.DB, settings, { ...hopper, slug: hopper.slug }, siteOrigin(settings, c.req.url, mount));
    return c.body(xml, 200, { "Content-Type": "application/rss+xml; charset=utf-8" });
  });

  pub.get("/items/:file", async (c) => {
    const file = c.req.param("file");
    if (!file.endsWith(".json")) return c.notFound();
    const item = await getItem(c.env.DB, file.slice(0, -5));
    // 404 unless served publicly (drafts, private items, unknown); withdrawn endcaps are 200 forever (§3.3).
    if (!item || !servedPublicly(item)) return c.notFound();
    const settings = await getSettings(c.env.DB);
    cors(c);
    return c.json(await buildItemJson(c.env.DB, settings, item, siteOrigin(settings, c.req.url, mount)));
  });

  // §2.8 pinned version files: 404 unless pinned; 200 forever once pinned,
  // surviving edits and withdrawal of the live stream.
  pub.get("/items/:id/:vfile", async (c) => {
    const m = /^v(\d+)\.json$/.exec(c.req.param("vfile"));
    if (!m) return c.notFound();
    const item = await getItem(c.env.DB, c.req.param("id") ?? "");
    if (!item || !servedPublicly(item)) return c.notFound();
    const row = await getVersion(c.env.DB, item.id, Number(m[1]));
    if (!row || row.pinned !== 1) return c.notFound();
    const settings = await getSettings(c.env.DB);
    cors(c);
    return c.json(buildPinnedVersionJson(settings, item, row, siteOrigin(settings, c.req.url, mount)));
  });

  /**
   * Webmention endpoint (§2.3.1, decision #28) — inside the origin surface,
   * because it is a protocol surface: a
   * stranger's client finds it from the manifest or a page link, both of
   * which are origin-relative.
   *
   * 202, not 200: the claim is accepted here and *verified* afterwards,
   * against the network. Saying 200 would assert something not yet checked.
   */
  pub.post("/webmention", async (c) => {
    const settings = await getSettings(c.env.DB);
    // §15 is OPTIONAL at every level, so a blyg may decline to receive. 404
    // rather than 403: when mentions are off nothing here is advertised, so the
    // honest answer to a sender is that this blyg has no endpoint — the same
    // answer a static export gives.
    if (!settings.accept_mentions) return c.notFound();
    const origin = siteOrigin(settings, c.req.url, mount);
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const outcome = await receiveMention(
      c.env.DB,
      { source: typeof form.source === "string" ? form.source : undefined, target: typeof form.target === "string" ? form.target : undefined },
      origin,
    );
    // Never cacheable: the public sub-app stamps 60s on anything without a
    // Cache-Control, and a mention endpoint's answer is about one claim.
    c.header("Cache-Control", "no-store");
    // Said in the header so a well-behaved sender waits instead of retrying
    // into the cap: an hour for the rolling-hour limits, less for a repeat
    // claim or a full verification queue.
    if (outcome.status === 429) c.header("Retry-After", String(outcome.retryAfter));
    if (outcome.status !== 202) return c.json({ error: outcome.error }, outcome.status);
    const { mentionId, source } = outcome;
    const itemId = (await c.env.DB.prepare("SELECT target_item_id FROM mentions_in WHERE id = ?").bind(mentionId).first<{ target_item_id: string }>())!
      .target_item_id;
    // Verification runs after the response and can never fail the response:
    // an error here leaves the row `pending` for a later re-send to re-verify.
    c.executionCtx.waitUntil(verifyMention(c.env.DB, mentionId, source, itemId, origin, mentionFetchFor(c.env)).catch(() => {}));
    return c.json({ ok: true, status: "accepted, pending verification" }, 202);
  });
  pub.all('/webmention', async c => {
    c.header('Cache-Control', 'no-store');
    if (!(await getSettings(c.env.DB)).accept_mentions) return c.notFound();
    c.header('Allow', 'POST');
    return c.json({ error: 'method not allowed' }, 405);
  });

  /** W3C discovery also allows the endpoint in a Link header, so item pages carry both. */
  const webmentionLink = (c: Context<{ Bindings: Env }>, settings: Settings) => {
    if (!settings.accept_mentions) return;
    c.header("Link", `<${siteOrigin(settings, c.req.url, mount)}${WEBMENTION_PATH}>; rel="webmention"`);
  };

  pub.get("/f/:id", async (c) => {
    const item = await getItem(c.env.DB, c.req.param("id"));
    if (!item || !servedPublicly(item)) return c.notFound();
    if ((await authoredKind(c.env.DB, item)) !== "fragment") return c.notFound();
    const settings = await getSettings(c.env.DB);
    webmentionLink(c, settings);
    summarizeInBackground(c, settings, item);
    return c.html(await permalinkPage(c.env.DB, settings, item, mount, siteOrigin(settings, c.req.url, mount)));
  });

  // Pinned-version HTML pages (session-18 decision, additive per §2.8's
  // reserved path): the live permalink + /v{n}/. Same gate as the JSON —
  // 404 unless that exact version is pinned; 200 forever once it is,
  // surviving withdrawal. The authored kind of the *pinned version* decides
  // which route serves it (a withdrawn item's kind is 'withdrawn', but its
  // pinned v1 retains its authored kind, with a legacy transclusions fallback).
  const pinnedPage = (wantThread: boolean) => async (c: Context<{ Bindings: Env }>) => {
    const m = /^v(\d+)$/.exec(c.req.param("vseg") ?? "");
    if (!m) return c.notFound();
    const item = await getItem(c.env.DB, c.req.param("id") ?? "");
    if (!item || !servedPublicly(item)) return c.notFound();
    const row = await getVersion(c.env.DB, item.id, Number(m[1]));
    if (!row || row.pinned !== 1) return c.notFound();
    const isThread = authoredVersionKind(row) === "thread";
    if (isThread !== wantThread) return c.notFound();
    const settings = await getSettings(c.env.DB);
    return c.html(await pinnedVersionPage(c.env.DB, settings, item, row, isThread, mount, siteOrigin(settings, c.req.url, mount)));
  };
  pub.get("/f/:id/:vseg", pinnedPage(false));
  pub.get("/t/:id/:vseg", pinnedPage(true));

  // §2.9 thread permalink page.
  pub.get("/t/:id", async (c) => {
    const item = await getItem(c.env.DB, c.req.param("id"));
    if (!item || !servedPublicly(item)) return c.notFound();
    if ((await authoredKind(c.env.DB, item)) !== "thread") return c.notFound();
    const settings = await getSettings(c.env.DB);
    webmentionLink(c, settings);
    summarizeInBackground(c, settings, item);
    return c.html(await threadPage(c.env.DB, settings, item, mount, siteOrigin(settings, c.req.url, mount)));
  });

  pub.get("/archive", async (c) => {
    const settings = await getSettings(c.env.DB);
    return c.html(await archivePage(c.env.DB, settings, await listPublic(c.env.DB), mount, siteOrigin(settings, c.req.url, mount)));
  });

  // Registered after every fixed route, so it can only claim a free segment.
  pub.get("/:posts", async (c) => {
    const settings = await getSettings(c.env.DB);
    if (c.req.param("posts") !== settings.posts_path) return c.notFound();
    return latestItems(c, settings, true);
  });

  const serveMedia = async (c: Context<{ Bindings: Env }>, file: string, id?: string) => {
    const media = await getMedia(c.env.DB, id ?? file.split('.')[0]);
    // The request must name the stored key exactly. An upload stores media/{id}/{sha256}.{ext}
    // (api.ts), so a matching digest URL names those bytes for good; media/{id}.{ext} is the
    // key of uploads from before digest URLs.
    // A clip stored with a poster serves it beside itself, as its own still (session 106):
    // the poster answers exactly when, and to whom, its clip does.
    const asked = id ? `media/${id}/${file}` : `media/${file}`;
    const still = media ? posterKey(media.r2_key) : null;
    if (!media || (media.r2_key !== asked && still !== asked)) return c.notFound();
    const key = asked, mime = key === still ? "image/jpeg" : media.mime;
    // An avatar or a not-yet-published attachment can become private/deletable.
    // Only historical references justify an immutable public cache lifetime.
    // The row was just read, so this aggregate over it has one row.
    const usage = (await c.env.DB.prepare(`SELECT (${publicRetainedMediaSql}) AS retained,
      (${avatarMediaSql}) OR EXISTS (SELECT 1 FROM items WHERE id = media.item_id AND version > 0 AND ${servedPubliclySql()} AND COALESCE(media.inline,0) <> 1) AS exposed
      FROM media WHERE id = ?`).bind(media.id).first<{ retained: number; exposed: number }>())!;
    const publicUse = Boolean(usage.retained || usage.exposed);
    // A refusal below is a 404, which the public middleware marks no-store.
    if (!publicUse) {
      const url = new URL(c.req.url);
      if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return c.notFound();
      const bearer = /^Bearer(?:\s|$)/i.test(c.req.header('authorization') ?? '');
      const access = bearer ? await verifyBearer(c.req.raw, c.env, 'api') : null;
      if (bearer ? !access?.scope.includes('owner:read') : !await verifySession(c.env, c.req.header('cookie'))) return c.notFound();
      // Media attached to a private item is the notebook's, like the item (private-access.ts);
      // the owner's cookie is a null access, which sees private items.
      if (media.item_id && await privateItemHidden(c.env.DB, access, media.item_id)) return c.notFound();
    }
    const cacheControl = publicUse ? id && usage.retained ? "public, max-age=31536000, immutable" : "public, no-cache" : "no-store";
    // Only past the visibility check above: a range is which bytes, never whether (row 190).
    const rangeHeader = c.req.header('range');
    // No stored object: no range either, and the read below finds nothing.
    const head = rangeHeader ? await c.env.MEDIA.head(key) : null;
    const range = head && rangeHeader ? byteRange(rangeHeader, head.size, head.httpEtag, c.req.header('if-range'), c.req.header('if-none-match')) : { kind: 'full' as const };
    if (range.kind === 'unsatisfiable') {
      // Not the file: an answer to this request's range, which no cache may give another. It
      // sets no Cache-Control, so the public middleware marks it no-store, as it does a 404.
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${head!.size}`, "Accept-Ranges": "bytes" } });
    }
    const object = await c.env.MEDIA.get(key, range.kind === 'full' ? undefined : { range: { offset: range.offset, length: range.length } });
    if (!object) return c.notFound();
    const headers: Record<string, string> = {
      "Content-Type": mime,
      // Uploaded SVG can be opened as a document. Keep it inert and give it an
      // opaque origin so delegated uploads cannot inherit an owner's authority.
      "Content-Security-Policy": "sandbox; script-src 'none'",
      "Cache-Control": cacheControl,
      "ETag": object.httpEtag,
      "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": "bytes",
    };
    if (range.kind !== 'full') {
      headers["Content-Range"] = `bytes ${range.offset}-${range.offset + range.length - 1}/${head!.size}`;
      headers["Content-Length"] = String(range.length);
      return conditionalResponse(c.req.raw, c.body(object.body as ReadableStream, 206, headers));
    }
    return conditionalResponse(c.req.raw, c.body(object.body as ReadableStream, 200, headers));
  };
  pub.get('/media/:file', (c) => serveMedia(c, c.req.param('file')));
  pub.get('/media/:id/:file', (c) => serveMedia(c, c.req.param('file'), c.req.param('id')));

  if (mount === "") {
    app.route("/", pub);
  } else {
    app.get("/", (c) => c.redirect(mount + "/"));
    app.route(mount, pub);
  }

  return app;
}

const apps = new Map<string, ReturnType<typeof makeApp>>();

function fetchApp(req: Request, env: Env, ctx: ExecutionContext) {
  const mount = normalizeMount(env.MOUNT);
  let app = apps.get(mount);
  if (!app) {
    app = makeApp(mount);
    apps.set(mount, app);
  }
  return app.fetch(req, env, ctx);
}

/** Cloudflare caches only this entrypoint, never the Studio/API router. */
export class PublicHtml extends WorkerEntrypoint<Env> {
  async fetch(req: Request): Promise<Response> {
    if (!publicHtmlRequest(req, normalizeMount(this.env.MOUNT))) {
      return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    // Render the same bytes for GET and HEAD so their validators agree.
    const response = await fetchApp(new Request(req, { method: 'GET' }), this.env, this.ctx);
    return htmlCacheResponse(req, response);
  }
}

/** A scheduled quote-refresh run when the owner's setting and clock say it is due, publishing as the owner. */
async function runScheduledRefresh(env: Env, at: Date, ctx: ExecutionContext): Promise<void> {
  const settings = await getSettings(env.DB);
  if (!refreshDue(settings.quote_refresh, at, settings.timezone || "UTC")) return;
  const context: OperationContext = { env, url: siteOrigin(settings, "https://unknown.invalid/", normalizeMount(env.MOUNT)), access: null, extensions: [], defer: (work) => ctx.waitUntil(work) };
  await runQuoteRefresh(env.DB, { trigger: "schedule", limit: settings.quote_refresh_limit, mentionCap: MENTION_CAP_PER_ORIGIN, now: () => new Date() }, refreshRepublisher(context));
}

export default {
  fetch(req: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> {
    if (publicHtmlRequest(req, normalizeMount(env.MOUNT))) {
      // Browser reloads validate saved bytes; HTML ignores range requests.
      const headers = new Headers(req.headers);
      for (const name of ['cache-control', 'pragma', 'if-none-match', 'if-modified-since', 'range', 'if-range']) headers.delete(name);
      const read = new Request(req, { method: 'GET', headers });
      // Without the revision the page still renders, cached under the plain key.
      return readChanges(env.DB).then(publicHtmlRevision, () => undefined)
        .then(revision => ctx.exports.PublicHtml.fetch(read, { cf: { cacheKey: publicHtmlKey(req, revision) } }))
        .then(response => conditionalHtmlResponse(req, response));
    }
    return fetchApp(req, env, ctx);
  },
  // The minute tick only warms XML; the 15-minute tick polls due subscriptions.
  // Due-selection and backoff live in importer/schedule.ts.
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (controller.cron === '* * * * *') {
      ctx.waitUntil(refreshConfiguredFeed(env, normalizeMount(env.MOUNT), work => ctx.waitUntil(work)).catch(() => {
        console.warn('Scheduled feed rebuild failed');
      }));
      return;
    }
    const daily = () => {
      ctx.waitUntil(repairImportedUrls(env.DB).catch(() => {
        console.warn('Imported URL repair failed');
      }));
      ctx.waitUntil(pruneFailedInbound(env.DB).catch(() => {}));
      // After the sweep, so a pair is never flagged against a deleted twin.
      ctx.waitUntil(purgeExpiredTrash(env.DB).catch(() => {
        console.warn('Subscription trash purge failed');
      }));
      ctx.waitUntil(sweepOrphanedImports(env.DB).then(() => flagSameBlygPairs(env.DB)).catch(() => {
        console.warn('Orphaned import sweep or same-blyg check failed');
      }));
    };
    if (controller.cron === '0 0 * * *') {
      daily();
      return;
    }
    // A config from before 0.32 lists only "*/15 * * * *" and would never run
    // the daily work, so the quarter-hour tick covering 00:00 UTC runs it too.
    // Both jobs are idempotent: an install with both crons runs them twice.
    const at = new Date(controller.scheduledTime);
    if (at.getUTCHours() === 0 && at.getUTCMinutes() < 15) daily();
    // The built-in digest, when chosen, after the poll has brought in what it reads. The cron knows its origin only from site_url.
    ctx.waitUntil(runScheduledPoll(env.DB, platformFetchFor(env)).then(async () => {
      const settings = await getSettings(env.DB);
      const timeZone = settings.timezone || "UTC";
      // Discovery reads the network, so it runs once a day, at the daily edition's tick, whatever the frequency.
      if (settings.agentic_driver === "resident" && digestDue(settings.agentic_frequency, at, timeZone)) await writeResidentDigest(env.DB, Date.now(), siteOrigin(settings, "https://unknown.invalid/", ""), { discover: digestDue("daily", at, timeZone) ? platformFetchFor(env) : undefined });
    }).catch(() => {
      console.warn('Scheduled poll or digest failed');
    }));
    // Background 4b: imported changes queued by earlier polls, judged a few at a
    // time under the AI budget. Not on the minute tick, which promises an
    // unchanged tick only two small D1 reads (test/polling-cache.oracle.test.ts).
    // Quote refresh (blygger-spec docs/quote-refresh-plan.md §3.2): due by the owner's clock, like the digest.
    ctx.waitUntil(runScheduledRefresh(env, at, ctx).catch(() => {
      console.warn('Scheduled quote refresh failed');
    }));
    ctx.waitUntil(drainImportedChanges(env).catch(() => {
      console.warn('Imported change classification failed');
    }));
    ctx.waitUntil(backfillImportedMentions(env.DB).catch(() => {
      console.warn('Imported mentions backfill failed');
    }));
    // Outbound mentions retry here (§2.3.4): the publish path tries once
    // immediately, and a receiver that was down gets it on a later tick.
    ctx.waitUntil(drainOutbound(env.DB, mentionFetchFor(env)).catch(() => {}));
  },
};
