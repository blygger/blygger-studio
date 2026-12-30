// What rebuilding the pace-layered order costs in D1 rows written (studio#190).
//
// A small node measured 31,000 rows written a day from `reading_order` alone:
// each input change rewrote every stored position. Ranking inputs move on
// every import, so the cost that matters is the common one: an input change
// that moves nothing, one new arrival on top, and one entry climbing a place.
// The window is full (`READER_ORDER_WINDOW` entries), the size at which the
// issue's 1,000 rows a run were measured. D1 counts an inserted row twice
// (the table and its primary-key index) and an updated position once.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ensureReaderOrder, MAX_POSITION, orderKeys } from "../src/feeds/reader-order-cache.ts";
import { READER_ORDER_WINDOW } from "../src/feeds/reader-order.ts";
import { measureD1 } from "../test-oracles/d1-work.ts";

const db = () => env.DB;
const SUB = "writes-sub";
const second = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString();

/** Rows written by one rebuild, and the stored order it leaves. */
async function rebuild() {
  const meter = measureD1(db());
  await ensureReaderOrder(meter.db);
  const order = (await db().prepare("SELECT id FROM reading_order ORDER BY position").all<{ id: string }>()).results.map((r) => r.id);
  return { written: meter.totals.written, order };
}
async function arrive(id: string, at: number) {
  await db().prepare(`INSERT INTO imported_items (subscription_id, remote_id, kind, state, version, created, updated, observed_at, content_html)
    VALUES (?, ?, 'fragment', 'current', 1, ?, ?, '2026-11-30T00:00:00.000Z', '<p>x</p>')`).bind(SUB, id, second(at), second(at)).run();
}

describe("rebuilding the reader order writes only what moved (#190)", () => {
  it("costs one row for no change, and a few rows for an arrival or a climb", async () => {
    await db().prepare("INSERT INTO subscriptions (id, kind, origin, feed_url, created) VALUES (?, 'blyg', 'https://writes.example/', 'https://writes.example/feed.xml', '2026-01-01')").bind(SUB).run();
    await db().prepare(`WITH RECURSIVE seq(n) AS (VALUES(0) UNION ALL SELECT n + 1 FROM seq WHERE n + 1 < ?)
      INSERT INTO imported_items (subscription_id, remote_id, kind, state, version, created, updated, observed_at, content_html)
      SELECT ?, printf('w-%04d', n), 'fragment', 'current', 1,
        strftime('%Y-%m-%dT%H:%M:%fZ', '2026-01-01', printf('+%d seconds', n)),
        strftime('%Y-%m-%dT%H:%M:%fZ', '2026-01-01', printf('+%d seconds', n)),
        '2026-11-30T00:00:00.000Z', '<p>x</p>' FROM seq`).bind(READER_ORDER_WINDOW, SUB).run();
    const cold = await rebuild();
    expect(cold.order).toHaveLength(READER_ORDER_WINDOW);
    expect(cold.order[0]).toBe(`w-${String(READER_ORDER_WINDOW - 1).padStart(4, "0")}`);

    // An input change that moves nothing: only the generation receipt.
    await db().prepare("UPDATE reading_order_state SET inputs = inputs + 1 WHERE id = 1").run();
    const same = await rebuild();
    expect(same.order).toEqual(cold.order);
    expect(same.written).toBe(1);

    // One new arrival lands on top and sinks the rest by one place.
    await arrive("w-new", READER_ORDER_WINDOW + 10);
    const arrival = await rebuild();
    expect(arrival.order).toEqual(["w-new", ...cold.order]);
    expect(arrival.written).toBe(2 + 1); // was 503: 500 shifted positions, the insert, the receipt

    // The second newest item gets a second version and climbs one place.
    const climber = cold.order[0]!;
    await db().prepare("UPDATE imported_items SET version = 2, updated = ?, changelog_json = ? WHERE subscription_id = ? AND remote_id = ?")
      .bind(second(READER_ORDER_WINDOW + 20), JSON.stringify([{ version: 1, at: second(READER_ORDER_WINDOW - 1) }, { version: 2, at: second(READER_ORDER_WINDOW + 20) }]), SUB, climber).run();
    const climb = await rebuild();
    expect(climb.order.slice(0, 2)).toEqual([climber, "w-new"]);
    expect(climb.order).toHaveLength(READER_ORDER_WINDOW + 1);
    expect(climb.written).toBe(1 + 1); // was 3: two swapped positions and the receipt
  });
});

type Stored = { source: string; sub: string; id: string; position: number };
const ids = (order: string[]) => order.map((id) => ["imported", "s", id]);
const stored = (placed: unknown[][]): Stored[] => placed.map(([source, sub, id, position]) => ({ source, sub, id, position }) as Stored);

describe("orderKeys", () => {
  // Any strictly increasing integers in range give Reading the same order.
  function valid(order: string[], placed: unknown[][]) {
    const keys = placed.map((row) => row[3] as number);
    const bad = keys.findIndex((k, i) => !Number.isInteger(k) || k < 0 || k > MAX_POSITION || (i > 0 && k <= keys[i - 1]!));
    if (bad >= 0 || placed.some((row, i) => row[2] !== order[i])) expect({ bad, keys: keys.slice(Math.max(0, bad - 2), bad + 2) }).toEqual({ bad: -1 });
  }
  const moved = (before: Stored[], after: unknown[][]) => {
    const was = new Map(before.map((r) => [r.id, r.position]));
    return after.filter((row) => was.get(row[2] as string) !== row[3]).length;
  };

  it("keeps the order and every key it can through arrivals, moves and removals", () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    let order = Array.from({ length: 40 }, (_, i) => `e${i}`), next = 40;
    let rows = stored(orderKeys(ids(order), []));
    valid(order, rows.map((r) => [r.source, r.sub, r.id, r.position]));
    for (let step = 0; step < 2000; step++) {
      const action = random(4);
      if (action === 0) order = [`e${next++}`, ...order];
      else if (action === 1 && order.length > 1) { const i = random(order.length); const [e] = order.splice(i, 1); order.splice(random(order.length + 1), 0, e!); }
      else if (action === 2 && order.length > 1) order.splice(random(order.length), 1);
      else order.splice(random(order.length + 1), 0, `e${next++}`);
      const placed = orderKeys(ids(order), rows);
      valid(order, placed);
      rows = stored(placed);
    }
  });

  it("writes one key for an arrival on top, and renumbers only when the room above runs out", () => {
    let order = Array.from({ length: 500 }, (_, i) => `e${i}`);
    let rows = stored(orderKeys(ids(order), []));
    const costs: number[] = [];
    for (let t = 0; t < 1000; t++) {
      order = [`top${t}`, ...order];
      const placed = orderKeys(ids(order), rows);
      valid(order, placed);
      costs.push(moved(rows, placed));
      rows = stored(placed);
    }
    // Room for about one renumbering's worth of arrivals, then one renumbering.
    expect(costs.slice(0, 450).every((c) => c === 1)).toBe(true);
    expect(costs.filter((c) => c > 1).length).toBeLessThanOrEqual(2);
    expect(costs.reduce((a, b) => a + b, 0) / costs.length).toBeLessThan(3);
  });

  it("renumbers once from dense positions written before #190", () => {
    const order = Array.from({ length: 30 }, (_, i) => `e${i}`);
    const dense = order.map((id, position) => ({ source: "imported", sub: "s", id, position }));
    expect(moved(dense, orderKeys(ids(order), dense))).toBe(0);
    const placed = orderKeys(ids(["new", ...order]), dense);
    valid(["new", ...order], placed);
    const again = orderKeys(ids(["newer", "new", ...order]), stored(placed));
    expect(moved(stored(placed), again)).toBe(1);
  });
});
