// The human page of a stub's target (0.80.0).
//
// A stub's citation names where a reader can see what it answers. When this
// node imports the target, the importer holds its `page`. When it does not (a
// stub made through the API, or published before the next poll imported the
// post), publish used to fall back to the item document (decision #85: never
// guess `f/{id}/`), and "In response to" linked readers to JSON.
//
// Two repairs, both keeping publish network-free and the wire frozen:
// - `learnRemotePage`, deferred when a stub names a target we don't hold, reads
//   the target's item document once, at the origin's own surface, and keeps its
//   `page`. Publish then freezes the page into the citation.
// - `displayStubUrl` shows a page instead of a frozen item-document link on our
//   own HTML pages once the page is known. The published `stub_of.cited.url`
//   is not rewritten: it was frozen when the reference was made (§5.9), and
//   pinned files never change (§8).
import type { FetchLike } from "./importer/http.ts";
import { blygItemUrl } from "./importer/util.ts";
import { boundedText } from "./mentions/http.ts";
import { fetchOnSurface, itemUrl } from "./surface.ts";
import { nowIso } from "./util.ts";

/** An absolute http(s) URL for `page`, resolved against the origin; null otherwise. */
function absolutePage(origin: string, page: unknown): string | null {
  if (typeof page !== "string" || !page.trim()) return null;
  try {
    const url = new URL(page, origin);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** The target's page as this node knows it: an import's `page`, then a learned one. */
export async function knownPage(db: D1Database, origin: string, id: string): Promise<string | null> {
  const imported = await db
    .prepare(
      `SELECT ii.kind AS kind, ii.page AS page FROM imported_items ii JOIN subscriptions s ON s.id = ii.subscription_id
       WHERE ii.remote_id = ? AND s.origin = ? AND s.hopper_feed IS NULL AND ii.page IS NOT NULL`,
    )
    .bind(id, origin)
    .first<{ kind: string; page: string }>();
  if (imported) return blygItemUrl(origin, imported.kind, id, imported.page);
  const learned = await db.prepare("SELECT page FROM remote_pages WHERE origin = ? AND id = ?").bind(origin, id).first<{ page: string }>();
  return learned?.page ?? null;
}

/**
 * Read a target's item document once and keep its `page`. Does nothing when the
 * page is already known. The document must name the same id and origin, since
 * it was fetched at that origin's surface (§12.2: believed because of where it
 * was served). Every failure is silent: the citation falls back to the item
 * document, as before.
 */
export async function learnRemotePage(db: D1Database, fetchFn: FetchLike, origin: string, id: string): Promise<void> {
  if (await knownPage(db, origin, id)) return;
  try {
    const { res } = await fetchOnSurface(db, origin, fetchFn, (surface) => itemUrl(origin, surface, id), { headers: { Accept: "application/json" } });
    if (!res.ok) return;
    const body = await boundedText(res);
    if (!body) return;
    const doc = JSON.parse(body) as Record<string, unknown>;
    if (doc.id !== id || (typeof doc.origin === "string" && doc.origin !== origin)) return;
    const page = absolutePage(origin, doc.page);
    if (!page) return;
    await db
      .prepare("INSERT INTO remote_pages (origin, id, page, fetched_at) VALUES (?, ?, ?, ?) ON CONFLICT (origin, id) DO UPDATE SET page = excluded.page, fetched_at = excluded.fetched_at")
      .bind(origin, id, page, nowIso())
      .run();
  } catch {
    /* unreachable origin, malformed document: the item document stays the link */
  }
}

/**
 * The link our own HTML shows for a stub's citation: the frozen URL, unless it
 * is the target's item document and the target's page is now known. Same item,
 * same version, its human address instead of its machine one.
 */
export async function displayStubUrl(db: D1Database, stub: { origin?: string; id?: string } | null, frozen: string | undefined): Promise<string | undefined> {
  if (!stub?.origin || !stub.id || !frozen) return undefined;
  const machine = frozen === itemUrl(stub.origin, null, stub.id) || (frozen.startsWith(stub.origin) && frozen.endsWith(`/${stub.id}.json`));
  if (!machine) return undefined;
  return (await knownPage(db, stub.origin, stub.id)) ?? undefined;
}
