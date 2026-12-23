// The sources an impyrt scope names, as the save path records them (studio#211,
// decision #125). The grammar holds names only (tk.ts); this file resolves them
// and is their only writer: a client names, the server records what resolved.

import { parseScopes, type ImpyrtName } from "./tk.ts";
import { impyrtSourcesHeld, withImported, type StoredRecords } from "./tk-records.ts";
import { privateSource } from "./tk-generate.ts";
import { resolveTarget } from "./transclusion.ts";
import { composeStubCite } from "./stub.ts";
import { getSettings } from "./model.ts";
import { nowIso } from "./util.ts";
import type { GenerationSource, ItemGenerationSource, ItemRow, ScopeProvenance } from "./types.ts";

/** What a save recorded for its impyrt scopes. */
export interface ImpyrtRecording {
  /** The records to store; null when nothing changes. */
  stored: StoredRecords | null;
  /** A source is one of the caller's private items, so the working copy takes the private mark. */
  tainted: boolean;
  /** Names that resolved to nothing this caller may read, in order, each once. */
  unresolved: ImpyrtName[];
}

/**
 * Record the sources each impyrt scope of `text` names, on top of `stored`, realign's
 * answer for the same save. A name the item already recorded keeps its source as it
 * was (law 3); a new name resolves by §10.2's order, as a generated scope's source does
 * (law 2); a page is recorded as named, never fetched. A caller who may see private
 * items may name one of them (law 4); for any other caller, one is a name that resolves
 * to nothing, worded the same as a missing one (law 5).
 */
export async function recordImpyrtSources(
  db: D1Database,
  item: Pick<ItemRow, "id" | "content_md" | "tk_provenance_json" | "tk_records_json">,
  text: string,
  stored: StoredRecords | null,
  opts: { seesPrivate: boolean; ourOrigin: string; held?: boolean },
): Promise<ImpyrtRecording> {
  const { scopes, errors } = parseScopes(text);
  // Half-typed grammar records nothing and warns of nothing until it reads (as realign);
  // a text with no impyrt scope leaves realign's answer exactly as it is.
  if (errors.length || !scopes.some((s) => s.imported)) return { stored, tainted: false, unresolved: [] };
  // A caller who could not see a private working copy writes from the public version,
  // and what that copy recorded goes with it (api.ts): nothing is held.
  const held = opts.held === false ? new Map() : impyrtSourcesHeld(item);
  const at = nowIso();
  let siteTitle: string | undefined;
  let tainted = false;
  const unresolved: ImpyrtName[] = [];
  const resolve = async (name: ImpyrtName): Promise<{ source: GenerationSource; private: boolean } | null> => {
    if ("url" in name) return { source: { url: name.url, cited: { source: new URL(name.url).host, url: name.url, retrieved: at } }, private: false };
    // A private item comes only from privateSource, for a caller who may see one; any
    // other resolution is restricted to what is public.
    const own = opts.seesPrivate ? await privateSource(db, name.id) : null;
    const target = own ?? (await (async () => {
      const found = await resolveTarget(db, name.id, undefined, true);
      return found.ok ? found.target : null;
    })());
    if (!target) return null;
    const ref: ItemGenerationSource = { id: name.id, version: target.version };
    if (target.origin) {
      siteTitle ??= (await getSettings(db)).site_title;
      ref.origin = target.origin;
      ref.cited = await composeStubCite(db, { origin: target.origin, id: name.id, version: target.version }, opts.ourOrigin, siteTitle, at);
    }
    return { source: ref, private: own !== null };
  };
  const records: (ScopeProvenance | null)[] = [];
  for (const scope of scopes) {
    if (!scope.imported || !scope.imported.named.length) { records.push(null); continue; }
    const sources: GenerationSource[] = [];
    let derived = false;
    for (const name of scope.imported.named) {
      const key = "id" in name ? name.id : name.url;
      // Nothing private is held for a caller who may not see it (held is empty then).
      const found = held.get(key) ?? await resolve(name);
      if (!found) {
        if (!unresolved.some((u) => ("id" in u ? u.id : u.url) === key)) unresolved.push(name);
        continue;
      }
      sources.push(found.source);
      if (found.private) derived = true;
    }
    if (derived) tainted = true;
    // A scope whose names all failed records nothing, and publishes as it did before #211.
    records.push(sources.length
      ? { sources, ...(scope.imported.model ? { model: scope.imported.model } : {}), ...(derived ? { private: true as const } : {}) }
      : null);
  }
  return { stored: withImported(stored, text, records), tainted, unresolved };
}

