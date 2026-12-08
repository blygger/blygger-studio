// "In response to" for Reading (ROADMAP row 183). A stub (§10.6) names one
// item it answers in `stub_of`, and may quote none of it, so a short reply
// read on its own says nothing about what it answers. Reading entries now
// carry the target, labelled from this node's own copy when it holds one: an
// imported item of a subscription to the target's origin, or one of the
// owner's public items. Nothing is fetched: an unheld target keeps its id
// and origin, and the reader's peek page reads it on demand.
import { tupleRead, type IdentityTuple } from "./d1-tuples.ts";
import { linkLabel } from "./link-label.ts";
import { OWN_SUBSCRIPTION } from "./own-subscription.ts";

/** The target as stored: a versioned item reference, or a cited web page. */
export interface StubTarget {
  origin: string | null;
  id: string | null;
  version: number | null;
  url: string | null;
}

export interface InResponseTo extends StubTarget {
  /** The target's heading, else a quoted excerpt, from the copy held here; null when not held. */
  label: string | null;
  /** Where the held copy reads in this reader: a subscription id, or "~own"; null when not held. */
  sub: string | null;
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
export async function resolveInResponseTo(db: D1Database, targets: readonly (StubTarget | null)[]): Promise<(InResponseTo | null)[]> {
  const named = targets.filter((t): t is StubTarget & { id: string } => !!t?.id);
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
  const imported = new Map<string, { sub: string; label: string }>();
  // A blyg's own row (l0 = 0) wins over a hopper's copy of the same item.
  for (const r of importedRows.results) {
    const key = JSON.stringify([r.origin, r.remote_id]);
    if (!imported.has(key)) imported.set(key, { sub: r.subscription_id, label: linkLabel(r.content_html, r.kind) });
  }
  const owned = new Map(ownRows.results.map(r => [r.id, linkLabel(r.content_html ?? "", r.kind)]));
  return targets.map((t) => {
    if (!t) return null;
    if (!t.id) return { ...t, label: null, sub: null };
    const held = t.origin ? imported.get(JSON.stringify([withSlash(t.origin), t.id])) : undefined;
    if (held) return { ...t, label: held.label, sub: held.sub };
    const label = owned.get(t.id);
    return label === undefined ? { ...t, label: null, sub: null } : { ...t, label, sub: OWN_SUBSCRIPTION };
  });
}

const withSlash = (origin: string) => (origin.endsWith("/") ? origin : `${origin}/`);
function unique<T extends IdentityTuple>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => { const k = JSON.stringify(r); if (seen.has(k)) return false; seen.add(k); return true; });
}
