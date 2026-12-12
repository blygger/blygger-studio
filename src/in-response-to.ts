// "In response to" for Reading (ROADMAP row 183). A stub (§10.6) names one
// item it answers in `stub_of`, and may quote none of it, so a short reply
// read on its own says nothing about what it answers. Reading entries now
// carry the target, labelled from this node's own copy when it holds one: an
// imported item of a subscription to the target's origin, or one of the
// owner's public items. A reply that quotes nothing of its target also gets
// the target's opening lines (`excerpt`), since its link alone says little:
// some clients write stubs with no quote by default. Nothing is fetched here:
// an unheld target keeps its id and origin, and the reader reads it from its
// own blyg on demand (peekItem).
import { tupleRead, type IdentityTuple } from "./d1-tuples.ts";
import { excerptHtml } from "./excerpt-html.ts";
import { linkLabel } from "./link-label.ts";
import { excerptFromHtml } from "./markdown.ts";
import { LEADING_HEADING } from "./preview.ts";
import { OWN_SUBSCRIPTION } from "./own-subscription.ts";

/** The target as stored: a versioned item reference, or a cited web page. */
export interface StubTarget {
  origin: string | null;
  id: string | null;
  version: number | null;
  url: string | null;
}

export interface InResponseTo extends StubTarget {
  /** The target's heading, else a quoted excerpt (or, beside an excerpt, "a thread"/"a fragment"), from the copy held here; null when not held. */
  label: string | null;
  /** The reply quotes the target (a transclusion of it, or a blockquote of its own): the link is enough. */
  quoted: boolean;
  /** The target's opening text, up to EXCERPT_CHARS, from the copy held here, given only when the reply quotes nothing. */
  excerpt: string | null;
  /** The same opening as HTML, formatting kept (0.80.0), for a reader to render; null with `excerpt`. */
  excerptHtml: string | null;
  /** Where the held copy reads in this reader: a subscription id, or "~own"; null when not held. */
  sub: string | null;
}

export const EXCERPT_CHARS = 200;
/** A reader clamps the HTML itself; this only bounds the payload. */
export const EXCERPT_HTML_CHARS = 600;

/** Does the reply quote its target? A transclusion of the target, or any blockquote of the reply's own. */
export function quotesTarget(target: StubTarget, transclusions: unknown, contentHtml: string): boolean {
  let list = transclusions;
  if (typeof list === "string") { try { list = JSON.parse(list); } catch { list = null; } }
  if (Array.isArray(list) && target.id && list.some((t) => t && typeof t === "object" && (t as { id?: unknown }).id === target.id)) return true;
  return /<blockquote\b/i.test(contentHtml);
}

/** The label and, for an unquoted reply, the opening text, from a held copy of the target. */
export function describeTarget(contentHtml: string, kind: string, quoted: boolean): { label: string; excerpt: string | null; excerptHtml: string | null } {
  if (quoted) return { label: linkLabel(contentHtml, kind), excerpt: null, excerptHtml: null };
  const heading = LEADING_HEADING.exec(contentHtml);
  const title = heading ? excerptFromHtml(heading[1], 80) : "";
  const body = heading ? contentHtml.slice(heading.index + heading[0].length) : contentHtml;
  const excerpt = excerptFromHtml(body, EXCERPT_CHARS) || null;
  // Beside its own opening lines, a target with no heading is named by kind, not by repeating them.
  return { label: title || (excerpt ? (kind === "thread" ? "a thread" : "a fragment") : linkLabel(contentHtml, kind)), excerpt, excerptHtml: excerpt ? excerptHtml(body, EXCERPT_HTML_CHARS) : null };
}

/** Parse stored `stub_of` JSON; null when absent or not a stub reference. */
export function stubTarget(raw: unknown): StubTarget | null {
  let value = raw;
  if (typeof raw === "string") {
    try { value = JSON.parse(raw); } catch { return null; }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const text = (x: unknown) => (typeof x === "string" && x ? x : null);
  const id = text(v.id), url = text(v.url);
  if (!id && !url) return null;
  return {
    origin: id ? text(v.origin) : null,
    id,
    version: id && typeof v.version === "number" && Number.isInteger(v.version) ? v.version : null,
    url: id ? null : url,
  };
}

/**
 * Label each target from what this node holds. A target with no origin is a
 * stub of this blyg's own item (§5.9). One naming an origin is looked up among
 * the subscriptions to that origin and, failing that, among the owner's own
 * public items by id: the reading query has no request to spell this blyg's
 * origin from, and an item id names one item wherever it is held.
 */
export async function resolveInResponseTo(db: D1Database, targets: readonly ((StubTarget & { quoted: boolean }) | null)[]): Promise<(InResponseTo | null)[]> {
  const named = targets.filter((t): t is StubTarget & { quoted: boolean; id: string } => !!t?.id);
  const [importedRows, ownRows] = await Promise.all([
    tupleRead<{ origin: string; remote_id: string; subscription_id: string; kind: string; content_html: string }>(db,
      unique(named.filter(t => t.origin).map(t => [withSlash(t.origin!), t.id] as const)),
      values => `SELECT s.origin, i.remote_id, i.subscription_id, i.kind, i.content_html FROM imported_items i JOIN subscriptions s ON s.id = i.subscription_id
        WHERE i.state = 'current' AND (s.origin, i.remote_id) IN ${values} ORDER BY i.l0, i.subscription_id`),
    tupleRead<{ id: string; kind: string; content_html: string | null }>(db,
      unique(named.map(t => [t.id] as const)),
      values => `SELECT i.id, i.kind, v.content_html FROM items i JOIN versions v ON v.item_id = i.id AND v.version = i.version
        WHERE i.status = 'public' AND i.kind <> 'withdrawn' AND i.id IN ${values}`),
  ]);
  const imported = new Map<string, { sub: string; html: string; kind: string }>();
  // A blyg's own row (l0 = 0) wins over a hopper's copy of the same item.
  for (const r of importedRows.results) {
    const key = JSON.stringify([r.origin, r.remote_id]);
    if (!imported.has(key)) imported.set(key, { sub: r.subscription_id, html: r.content_html, kind: r.kind });
  }
  const owned = new Map(ownRows.results.map(r => [r.id, { sub: OWN_SUBSCRIPTION, html: r.content_html ?? "", kind: r.kind }]));
  return targets.map((t) => {
    if (!t) return null;
    const unheld = { ...t, label: null, sub: null, excerpt: null, excerptHtml: null };
    if (!t.id) return unheld;
    const held = (t.origin ? imported.get(JSON.stringify([withSlash(t.origin), t.id])) : undefined) ?? owned.get(t.id);
    return held ? { ...t, ...describeTarget(held.html, held.kind, t.quoted), sub: held.sub } : unheld;
  });
}

const withSlash = (origin: string) => (origin.endsWith("/") ? origin : `${origin}/`);
function unique<T extends IdentityTuple>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => { const k = JSON.stringify(r); if (seen.has(k)) return false; seen.add(k); return true; });
}
