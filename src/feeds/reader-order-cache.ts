/** Derived reader positions; the ranking algorithm lives in reader-order.ts. */
import { loadReaderHistory, readerPositions } from './reader-order.ts';

/** The largest position: Reading's cursor key prints `999999999 - position` in nine digits (reading-data.ts). */
export const MAX_POSITION = 999_999_999;
/** Where a renumbered order starts: the keys above it are room for arrivals on top. */
const RENUMBER_FROM = 500_000_000;

/**
 * Positions for `order` (identity tuples, first on top) that keep as many
 * stored positions as the new order allows. Positions are sort keys, not
 * ranks: any strictly increasing integers in [0, MAX_POSITION] give the same
 * order, so a rebuild writes only the entries whose key must change.
 *
 * The kept entries are a longest run of the new order whose stored keys
 * already increase (an entry that moved, or arrived, is outside it). Each
 * stretch of other entries is spread evenly between its kept neighbours. A
 * stretch on top or at the bottom has one neighbour, and is spaced by the
 * renumbering gap from it, so arrivals on top use the room a renumbering
 * leaves above it. When a stretch has no integers left between its
 * neighbours, every entry is renumbered: evenly from RENUMBER_FROM, which is
 * also how a cold order is laid out.
 */
export function orderKeys(order: unknown[][], previous: { source: string; sub: string; id: string; position: number }[]): unknown[][] {
  const n = order.length, gap = Math.floor((MAX_POSITION - RENUMBER_FROM) / Math.max(n, 1));
  const stored = new Map(previous.map(row => [JSON.stringify([row.source, row.sub, row.id]), row.position]));
  const old = order.map(identity => stored.get(JSON.stringify(identity)));
  // Longest increasing subsequence of the stored keys, by patience sorting.
  const tails: number[] = [], back: number[] = [];
  old.forEach((value, i) => {
    if (value === undefined) return;
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (old[tails[mid]]! < value) lo = mid + 1; else hi = mid; }
    back[i] = lo ? tails[lo - 1] : -1;
    tails[lo] = i;
  });
  const keys: (number | undefined)[] = new Array(n);
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = back[i]) keys[i] = old[i];
  const placed = (positions: (number | undefined)[]) => order.map((identity, i) => [...identity, positions[i]]);
  const renumbered = () => placed(order.map((_, i) => RENUMBER_FROM + i * gap));
  if (!tails.length) return renumbered();
  for (let a = 0; a < n; a++) {
    if (keys[a] !== undefined) continue;
    let b = a;
    while (b + 1 < n && keys[b + 1] === undefined) b++;
    const count = b - a + 1;
    const lo = a ? keys[a - 1]! : Math.max(-1, keys[b + 1]! - gap * (count + 1));
    const hi = b + 1 < n ? keys[b + 1]! : Math.min(MAX_POSITION + 1, lo + gap * (count + 1));
    if (hi - lo < count + 1) return renumbered();
    for (let j = 1; j <= count; j++) keys[a + j - 1] = lo + Math.floor(j * (hi - lo) / (count + 1));
    a = b;
  }
  return placed(keys);
}

/**
 * Make `reading_order` current at the ranking inputs counter (migration 0056).
 * Reading's broader revision still expires cursors after presentation changes,
 * but those changes need no history reload or position rewrite. Epochs force a
 * rebuild after restore even if the ranking counter has the same value.
 */
export async function ensureReaderOrder(db: D1Database): Promise<void> {
  // Native D1 owns the epoch and monotonically increasing inputs counter.
  // A missing change_state row throws before source loading or any cache writes.
  const state = (await db.prepare(`SELECT c.epoch, c.reading, COALESCE(r.inputs, 0) AS inputs, r.generation
    FROM change_state c LEFT JOIN reading_order_state r ON r.id = c.id WHERE c.id = 1`)
    .first<{ epoch: string; reading: number; inputs: number; generation: string | null }>())!;
  const generation = JSON.stringify([state.epoch, state.inputs]);
  if (state.generation === generation) return;
  const { items, identities } = await loadReaderHistory(db);
  // Read once per changed input, then write only additions, removals and
  // changed positions (#190). Positions are sparse keys (orderKeys), so an
  // arrival on top is one inserted row, not a shift of every position.
  const previous = (await db.prepare('SELECT source, sub, id, position FROM reading_order')
    .all<{ source: string; sub: string; id: string; position: number }>()).results;
  const rows = orderKeys(readerPositions(items).flatMap(key => {
    const identity = identities.get(key);
    return identity ? [[identity.source, identity.sub, identity.id]] : [];
  }), previous);
  // Compare identities as tuples: IDs can contain separators, and an imported
  // item in two subscriptions is two positions.
  const key = (row: unknown[]) => JSON.stringify(row.slice(0, 3));
  const positions = new Map(previous.map(row => [JSON.stringify([row.source, row.sub, row.id]), row.position]));
  const next = new Set(rows.map(key));
  const removed = previous.filter(row => !next.has(JSON.stringify([row.source, row.sub, row.id])))
    .map(row => [row.source, row.sub, row.id]);
  const changed = rows.filter(row => positions.get(key(row)) !== row[3]);
  // Every mutation shares this guard inside the atomic batch. An older
  // builder must not overwrite newer positions after another reader prepares.
  // Reading also fences source changes when preparation began without a
  // ranking-state row, leaving fallback inputs at zero. Use that snapshot's
  // generation nullness: a peer can create the row before this batch runs.
  const current = `EXISTS (SELECT 1 FROM change_state c
    LEFT JOIN reading_order_state r ON r.id = c.id
    WHERE c.id = 1 AND c.epoch = ? AND COALESCE(r.inputs, 0) = ? AND (? IS NOT NULL OR c.reading = ?) AND r.generation IS NOT ?)`;
  const publish = (sql: string, ...values: unknown[]) =>
    db.prepare(sql).bind(...values, state.epoch, state.inputs, state.generation, state.reading, generation);
  // D1's string limit applies to encoded bytes, including JSON escapes. A
  // single row can fit as individual cells while its JSON exceeds that limit.
  const valueLimit = 2_000_000, encoder = new TextEncoder();
  type Chunk = { json: string } | { row: unknown[] };
  const chunks = (values: unknown[][]): Chunk[] => {
    const result: Chunk[] = [];
    let pending: unknown[][] = [], bytes = 2;
    const flush = () => {
      const json = JSON.stringify(pending);
      result.push(encoder.encode(json).length > valueLimit ? { row: pending[0] } : { json });
      pending = []; bytes = 2;
    };
    for (const row of values) {
      const size = encoder.encode(JSON.stringify(row)).length;
      if (pending.length && bytes + 1 + size > valueLimit) flush();
      bytes += size + (pending.length ? 1 : 0);
      pending.push(row);
    }
    if (pending.length) flush();
    return result;
  };
  const insert = (chunk: Chunk) => 'row' in chunk
    ? publish(`INSERT INTO reading_order (source, sub, id, position) SELECT ?, ?, ?, ? WHERE ${current}
      ON CONFLICT (source, sub, id) DO UPDATE SET position = excluded.position`, ...chunk.row)
    : publish(`INSERT INTO reading_order (source, sub, id, position)
      SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]') FROM json_each(?)
      WHERE ${current}
      ON CONFLICT (source, sub, id) DO UPDATE SET position = excluded.position`, chunk.json);
  const remove = (chunk: Chunk) => 'row' in chunk
    ? publish(`DELETE FROM reading_order WHERE source = ? AND sub = ? AND id = ? AND ${current}`, ...chunk.row)
    : publish(`DELETE FROM reading_order WHERE (source, sub, id) IN
      (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?))
      AND ${current}`, chunk.json);
  await db.batch([
    ...chunks(removed).map(remove),
    ...chunks(changed).map(insert),
    publish(`INSERT INTO reading_order_state (id, generation) SELECT 1, ? WHERE ${current}
      ON CONFLICT (id) DO UPDATE SET generation = excluded.generation`, generation),
  ]);
}
