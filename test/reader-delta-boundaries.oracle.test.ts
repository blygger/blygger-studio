/**
 * Reader position deltas preserve complete identities across membership moves,
 * deletion-only changes and empty results. This owns readingData's completed
 * page and ensureReaderOrder's complete stored order, using native local D1.
 *
 * readingData(..., 'pace-layered') // → each held identity in its ranked place
 * moveImport(unheld, held); read() // → an older backfill stays below newer rows
 * deleteOldest(); read() // → remove its position even if no survivor moves
 * clear(); read() // → an empty page and no retained positions
 *
 * Equal remote IDs in two subscriptions and an own item are three identities.
 * Comparing IDs alone loses that distinction. A deletion can also require work
 * when the new result is empty: its obligation depends on the old source size.
 * For every history, the page and stored positions equal the held first-version
 * arrivals; unchanged ranking inputs write nothing, and recomputing identical
 * positions writes only a receipt. Changed orders retain the established linear
 * work allowance over the old and new source extents. Authority: #170 and #171,
 * Kyle Mathews' 2026-11-22 derived-work decision and docs/api.md identity rules.
 *
 * The pure model holds fixture records and subscription existence. Their time
 * order is the independent arrival-array special case of the pace-layered law,
 * with no pins, revisions or ties. Source changes are generated separately from
 * reads. No model result comes from cache tokens, triggers or production rankers.
 * Native trigger controls change OLD/NEW membership guards before the driver
 * runs; their receiving reads must reject the wrong guard under this same law.
 *
 * Histories vary 0–12 main rows, widths 1–3, own/second-subscription presence and
 * up to ten actions. Constructed histories force both membership directions,
 * unheld updates, composite-ID collisions, tail-only deletion and empty results.
 * Removing each axis loses its corresponding boundary; zero widths and unknown
 * actions are excluded. The prior larger work/history budgets remain intact.
 * Limits: local primary D1, first-version fragments with distinct event times.
 * No remote billing, global coalescing, browser scheduling or constant scan law.
 */
import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import fc from 'fast-check';
import { differs, oracleProperty, pass, violation } from '@tanstack/oracles';
import { readingData } from '../src/reading-data.ts';
import { measureD1 } from '../test-oracles/d1-work.ts';
import { withOracleStorage } from './oracle-storage.ts';
import { makeApp } from '../src/index.ts';
import { BASE, login } from './helpers.ts';

const main = 'delta-main', other = 'delta-other';
const actions = ['read', 'update-unheld', 'move-in', 'move-out', 'delete-tail', 'clear', 'arrive', 'attach', 'detach'] as const;
type Action = typeof actions[number];
type Plan = { size: number; width: number; own: boolean; held: boolean; actions: Action[] };
type Identity = { source: 'own' | 'imported'; sub: string; id: string };
type Row = Identity & { time: number; html: string; read: number | null };
type Observe = (checkpoint: string, value: unknown) => void;
const at = (hour: number) => new Date(Date.UTC(2026, 0, 1) + hour * 3600000).toISOString();
const identity = ({ source, sub, id }: Identity): Identity => ({ source, sub, id });
const remote = (i: number) => i === 0 ? 'shared' : `slot-${i}`;
const law = 'complete reader identity deltas';

// The source array is the model. Subscription changes select from it; sorting
// numeric fixture event times predicts first-version arrivals without using the
// production cache or ranker. Read marks belong to the full imported identity.
function initial(plan: Plan): Row[] {
  return [
    ...Array.from({ length: plan.size }, (_, i): Row => ({ source: 'imported', sub: main, id: remote(i), time: i, html: `<p>Main ${i}</p>`, read: null })),
    { source: 'imported', sub: other, id: 'shared', time: plan.size + 10, html: '<p>Other shared</p>', read: 1 },
    { source: 'imported', sub: other, id: 'moving', time: -2, html: '<p>Older backfill</p>', read: null },
    ...(plan.own ? [{ source: 'own' as const, sub: '', id: 'shared', time: plan.size + 30, html: '<p>Own shared</p>', read: null }] : []),
  ];
}
function model(plan: Plan) {
  let rows = initial(plan), held = plan.held, built = false;
  const expected: { rows: Omit<Row, 'time'>[]; positions: Identity[]; more: boolean; maxWrites: number; maxCalls: number }[] = [];
  const visible = () => rows.filter(r => r.source === 'own' || r.sub === main || held).sort((a, b) => b.time - a.time);
  function read(touched: boolean, before: Row[]) {
    const current = visible(), positions = current.map(identity);
    const unchanged = JSON.stringify(before.map(identity)) === JSON.stringify(positions);
    // Source cardinality before deletion remains an obligation after an empty
    // result. This extends removal histories without loosening prior budgets.
    const extent = before.length + current.length;
    expected.push({ rows: current.slice(0, plan.width).map(({ time: _time, ...row }) => row), positions, more: current.length > plan.width,
      maxWrites: !built ? 4 * extent + 4 : !touched ? 0 : unchanged ? 1 : 4 * extent + 4,
      maxCalls: 24 + (touched || !built ? extent : 0) });
    built = true;
  }
  read(true, []); read(false, visible());
  for (const [step, action] of plan.actions.entries()) {
    const before = visible().map(row => ({ ...row })); let touched = false;
    switch (action) {
      case 'update-unheld': touched = held && rows.some(r => r.sub === other && r.id === 'shared'); break;
      case 'move-in': case 'move-out': {
        const row = rows.find(r => r.id === 'moving');
        const destination = action === 'move-in' ? main : other;
        if (row && row.sub !== destination) { touched = true; row.sub = destination; }
        break;
      }
      case 'delete-tail': {
        const tail = before.filter(r => r.source === 'imported').at(-1);
        if (tail) { rows = rows.filter(r => r.source !== tail.source || r.sub !== tail.sub || r.id !== tail.id); touched = true; }
        break;
      }
      case 'clear': touched = before.length > 0; rows = []; break;
      case 'arrive': rows.push({ source: 'imported', sub: main, id: `new-${step}`, time: 200 + step, html: `<p>New ${step}</p>`, read: null }); touched = true; break;
      case 'attach': touched = !held && rows.some(r => r.sub === other); held = true; break;
      case 'detach': touched = held && rows.some(r => r.sub === other); if (held) for (const row of rows.filter(r => r.sub === other)) row.read = null; held = false; break;
      case 'read': break;
    }
    read(touched, before);
  }
  return expected;
}
const histories = {
  arbitrary: fc.record({ size: fc.integer({ min: 0, max: 12 }), width: fc.integer({ min: 1, max: 3 }), own: fc.boolean(), held: fc.boolean(), actions: fc.array(fc.constantFrom(...actions), { maxLength: 10 }) }),
  runs: 25, fixedSeeds: [1702026],
  states: ['cold', 'reusable', 'unheld-update', 'moved-in', 'moved-out', 'tail-only', 'empty', 'collision'],
  constructed: [
    { name: 'membership directions', build: (p: Plan): Plan => ({ ...p, size: 3, held: false, actions: ['update-unheld', 'move-in', 'move-out', 'read'] }), enters: ['cold', 'reusable', 'unheld-update', 'moved-in', 'moved-out'] },
    { name: 'tail then empty', build: (p: Plan): Plan => ({ ...p, size: 3, held: false, own: false, actions: ['delete-tail', 'read', 'clear'] }), enters: ['tail-only', 'empty'] },
    { name: 'three equal ids', build: (p: Plan): Plan => ({ ...p, size: 3, held: true, own: true, actions: ['update-unheld', 'delete-tail', 'detach', 'attach'] }), enters: ['collision'] },
    { name: 'empty cold source', build: (p: Plan): Plan => ({ ...p, size: 0, held: false, own: false, actions: ['read', 'clear'] }), enters: ['empty'] },
  ],
  fixed: [{ name: 'delete oldest without moving survivors', history: { size: 3, width: 1, own: false, held: false, actions: ['delete-tail' as const] } }],
};
async function drive(plan: Plan, observe: Observe, guard?: 'old' | 'new' | 'all') {
  await withOracleStorage(async () => {
    if (guard) {
      const migration = (env.TEST_MIGRATIONS as { name: string; queries: string[] }[]).find(m => m.name.startsWith('0067_reader_held_inputs'))!;
      const sql = migration.queries.find(q => q.includes('CREATE TRIGGER reader_order_imported_update'))!;
      const condition = 'EXISTS(SELECT 1 FROM subscriptions WHERE id=OLD.subscription_id OR id=NEW.subscription_id)';
      if (!sql?.includes(condition)) throw new Error('Native UPDATE-trigger control did not match migration');
      const replacement = guard === 'all' ? '1' : `EXISTS(SELECT 1 FROM subscriptions WHERE id=${guard === 'old' ? 'OLD' : 'NEW'}.subscription_id)`;
      await env.DB.batch([env.DB.prepare('DROP TRIGGER reader_order_imported_update'), env.DB.prepare(sql.replace(condition, replacement))]);
    }
    const addSub = (db: D1Database, id: string) => db.prepare("INSERT OR IGNORE INTO subscriptions(id,kind,origin,feed_url,created) VALUES(?,'blyg',?,?,'2026-01-01')").bind(id, `https://${id}.example/`, `https://${id}.example/feed.xml`).run();
    await addSub(env.DB, main); if (plan.held) await addSub(env.DB, other);
    for (const row of initial(plan)) {
      if (row.source === 'own') await env.DB.batch([
        env.DB.prepare("INSERT INTO items(id,kind,status,created,updated,version,content_md) VALUES(?,'fragment','public',?,?,1,'Own shared')").bind(row.id, at(row.time), at(row.time)),
        env.DB.prepare("INSERT INTO versions(item_id,version,kind,content_md,content_html,content_hash,published_at) VALUES(?,1,'fragment','Own shared',?,'own-hash',?)").bind(row.id, row.html, at(row.time)),
      ]);
      else {
        await env.DB.prepare("INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,created,updated,observed_at,content_html) VALUES(?,?,'fragment','current',1,?,?,?,?)")
          .bind(row.sub, row.id, at(row.time), at(row.time), at(2000), row.html).run();
        if (row.read !== null) await env.DB.prepare('INSERT INTO read_state(subscription_id,remote_id,read_version,updated) VALUES(?,?,?,?)').bind(row.sub, row.id, row.read, at(2000)).run();
      }
    }
    const meter = measureD1(env.DB);
    async function read() {
      meter.reset();
      try {
        const result = await readingData(meter.db, { limit: plan.width }, 'all', undefined, false, undefined, undefined, [], false, 'pace-layered');
        const work = { ...meter.totals };
        const positions = (await env.DB.prepare('SELECT source,sub,id FROM reading_order ORDER BY position').all<Identity>()).results;
        const rows = result.items.map(row => ({ source: row.source, sub: row.imported?.subscriptionId ?? '', id: row.imported?.remoteId ?? row.own!.id, html: row.contentHtml, read: row.imported?.readVersion ?? null }));
        observe('page', { status: 200, rows, positions, more: result.page.nextCursor !== null, work });
      } catch (error) { observe('page', { status: 500, error: error instanceof Error ? { name: error.name, message: error.message } : String(error), work: { ...meter.totals } }); }
    }
    await read(); observe('reach', 'cold'); await read(); observe('reach', 'reusable');
    for (const [step, action] of plan.actions.entries()) {
      meter.reset();
      switch (action) {
        case 'update-unheld': {
          const updated = await meter.db.prepare("UPDATE imported_items SET observed_at=? WHERE subscription_id=? AND remote_id='shared'").bind(at(100 + step), other).run();
          const sub = await env.DB.prepare('SELECT id FROM subscriptions WHERE id=?').bind(other).first();
          if (!sub && updated.meta.changes) observe('reach', 'unheld-update'); break;
        }
        case 'move-in': case 'move-out': {
          const destination = action === 'move-in' ? main : other, source = action === 'move-in' ? other : main;
          const result = await meter.db.prepare("UPDATE imported_items SET subscription_id=? WHERE subscription_id=? AND remote_id='moving'").bind(destination, source).run();
          if (result.meta.changes) observe('reach', action === 'move-in' ? 'moved-in' : 'moved-out'); break;
        }
        case 'delete-tail': {
          const before = (await env.DB.prepare('SELECT source,sub,id FROM reading_order ORDER BY position').all<Identity>()).results;
          const deleted = await meter.db.prepare(`DELETE FROM imported_items WHERE (subscription_id,remote_id) IN
            (SELECT i.subscription_id,i.remote_id FROM imported_items i JOIN subscriptions s ON s.id=i.subscription_id ORDER BY i.created ASC LIMIT 1) RETURNING subscription_id AS sub,remote_id AS id`).all<{sub:string;id:string}>();
          observe('source-deletion', { before, removed: deleted.results.map(row => ({ source: 'imported', ...row })) }); break;
        }
        case 'clear': await meter.db.batch([meter.db.prepare('DELETE FROM versions'), meter.db.prepare('DELETE FROM items'), meter.db.prepare('DELETE FROM imported_items')]); break;
        case 'arrive': await meter.db.prepare("INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,created,updated,observed_at,content_html) VALUES(?,?,'fragment','current',1,?,?,?,?)")
          .bind(main, `new-${step}`, at(200 + step), at(200 + step), at(2000), `<p>New ${step}</p>`).run(); break;
        case 'attach': await addSub(meter.db, other); break;
        case 'detach': await meter.db.prepare('DELETE FROM subscriptions WHERE id=?').bind(other).run(); break;
        case 'read': break;
      }
      observe('activity', { action, work: { ...meter.totals } });
      await read();

    }
  }); observe('complete', true);
}
oracleProperty({
  id: 'reader-delta-boundaries', owns: ['src/feeds/reader-order-cache.ts#ensureReaderOrder', 'src/reading-data.ts#readingData'],
  law: { statement: 'For every first-version reader history, completed pages and the complete stored order preserve full held identities across updates, moves and removals, with zero derived writes for unchanged inputs, receipt-only writes for unchanged positions, and linear changed-input work over prior and new source extents.',
    authority: 'Kyle Mathews (GitHub KyleAMathews), #170 derived-work decision, 2026-11-22; #171 held-item rule; docs/api.md Reading identity/order contract.',
    limits: 'Native local D1, 0–12 initial main imports, one own public fragment, distinct first-version event times, no pins or revision replay. Scan counts are observations without a constant bound.' },
  histories, model, driver: drive,
  reached: (plan, trace) => {
    const states = trace.filter(e => e.checkpoint === 'reach').map(e => String(e.value));
    // These are source-history premises, not successful cache postconditions.
    const seeds = initial(plan).filter(row => row.source === 'own' || row.sub === main || plan.held);
    if (seeds.some((row, i) => seeds.slice(0, i).some(other => other.id === row.id))) states.push('collision');
    if (model(plan).some(page => page.positions.length === 0)) states.push('empty');
    for (const event of trace.filter(e => e.checkpoint === 'source-deletion')) {
      const { before, removed } = event.value as { before: Identity[]; removed: Identity[] };
      if (removed.length === 1 && JSON.stringify(before.at(-1)) === JSON.stringify(removed[0])) states.push('tail-only');
    }
    return states;
  },
  check: (_plan, trace, expected) => {
    const pages = trace.filter(e => e.checkpoint === 'page');
    for (const [i, e] of pages.entries()) {
      const actual = e.value as { status: number; rows: unknown; positions: unknown; more: boolean; work: { written: number; calls: number } }, wanted = expected[i];
      if (!wanted) return violation('page', 'Unexpected page', law);
      const bad = differs('page identities', law, { status: actual.status, rows: actual.rows, positions: actual.positions, more: actual.more }, { status: 200, rows: wanted.rows, positions: wanted.positions, more: wanted.more }); if (bad) return bad;
      if (actual.work.written > wanted.maxWrites) return violation('delta writes', 'Unnecessary position or receipt writes', law, { actual: actual.work.written, expected: wanted.maxWrites });
      if (actual.work.calls > wanted.maxCalls) return violation('delta calls', 'Exceeded existing linear call allowance', law, { actual: actual.work.calls, expected: wanted.maxCalls });
    }
    return differs('complete', law, { complete: trace.some(e => e.checkpoint === 'complete'), pages: pages.length }, { complete: true, pages: expected.length }) ?? pass;
  },
  calibrations: [
    { name: 'UPDATE ignores OLD membership', law, history: { constructed: 'membership directions' }, driver: (p, o) => drive(p, o, 'new') },
    { name: 'UPDATE ignores NEW membership', law, history: { constructed: 'membership directions' }, driver: (p, o) => drive(p, o, 'old') },
    { name: 'unheld UPDATE invalidates ranking', law, history: { constructed: 'membership directions' }, driver: (p, o) => drive(p, o, 'all') },
    { name: 'empty response hides retained positions', law, history: { constructed: 'tail then empty' }, corrupt: trace => trace.map(e => e.checkpoint === 'page' && !(e.value as { rows: unknown[] }).rows.length ? { ...e, value: { ...(e.value as object), positions: [{ source: 'imported', sub: main, id: 'retained' }] } } : e) },
  ],
});

/** The same identity-delta promise includes a large unsubscribe. The replay
 * window bounds ranking, not the number of stored positions. D1 limits each
 * string binding to 2,000,000 bytes (developers.cloudflare.com/d1/platform/limits
 * and /d1/worker-api/prepared-statements). Recording the real binding sizes
 * tests that receiving constraint even though local D1 accepts larger strings.
 * The cloud failure response is not reproduced by this local driver.
 *
 * The independent model removes one subscription's identities and keeps the
 * other subscription and own item, including equal IDs. The enumeration spans
 * empty removal, both sides of the existing 500-row chunk boundary, and two
 * large removals that exceed the provider bound as one serialized list. Wide
 * IDs interleaved with short survivors distinguish row counts from byte counts;
 * quote-heavy IDs distinguish JSON size from the underlying string size. Each
 * history warms the real cache, unsubscribes through owner HTTP, then reads
 * twice. The second read must remain usable without another cache publication.
 * Thread histories cross enabled and disabled burst projection. Three wide
 * thread IDs fit individually, as do their stored part references, while the
 * aggregate lookup JSON does not. Warm responses must keep the part identities
 * that ReadingEntry.parts promises while the rule is on. Foreground values
 * on all 34 wide threads expose an omitted placement group at the 33/34 cut.
 * Non-ASCII identities distinguish encoded bytes from JavaScript code units.
 */
type RemovalPlan = { count: number; width: number; retained: boolean; interleaved?: boolean; escaped?: boolean; thread?: boolean; burst?: boolean; parts?: boolean; placed?: boolean; utf8?: boolean };
type WarmEntry = Identity & { kind: 'fragment' | 'thread'; parts: { sub: string; id: string }[]; placement: 'foreground' | 'background' | null };
const removalHistories: RemovalPlan[] = [
  { count: 0, width: 32, retained: false },
  { count: 499, width: 32, retained: true },
  { count: 500, width: 96, retained: false },
  { count: 501, width: 96, retained: true },
  { count: 20000, width: 96, retained: false },
  { count: 20001, width: 96, retained: true },
  { count: 501, width: 4096, retained: true, interleaved: true },
  { count: 1, width: 1000000, retained: false, escaped: true },
  { count: 3, width: 32, retained: false, thread: true, burst: true, parts: true },
  { count: 3, width: 400000, retained: false, escaped: true, thread: true, burst: false, parts: true },
  { count: 3, width: 400000, retained: false, escaped: true, thread: true, burst: true, parts: true },
  { count: 1, width: 1000000, retained: false, escaped: true, thread: true, burst: true },
  { count: 34, width: 32000, retained: false, escaped: true, thread: true, burst: true, parts: true, placed: true },
  { count: 34, width: 32000, retained: false, thread: true, burst: true, parts: true, placed: true, utf8: true },
];
const removalAt = (index: number) => new Date(Date.UTC(2020, 0, 1) + index * 3600000).toISOString();
const removalLaw = 'complete reader identity deltas';
const removalSub = 'binding-removal', retainedSub = 'binding-retained';
const removalId = (index: number, width: number, escaped = false, utf8 = false) => `bound-${String(index).padStart(6, '0')}-`.padEnd(width, utf8 ? 'é' : escaped ? '"' : 'x');
function removalModel(plan: RemovalPlan) {
  const remaining: Identity[] = !plan.retained ? [] : [{ source: 'own', sub: '', id: removalId(0, plan.width) }, ...(plan.interleaved
    ? Array.from({ length: plan.count }, (_, index): Identity => ({ source: 'imported', sub: retainedSub, id: `short-${plan.count - index - 1}` }))
    : [{ source: 'imported' as const, sub: retainedSub, id: removalId(0, plan.width) }])];
  const warm: WarmEntry[] | null = !plan.thread ? null : Array.from({ length: plan.count }, (_, index): WarmEntry => ({
    source: 'imported', sub: removalSub, id: removalId(index, plan.width, plan.escaped, plan.utf8), kind: 'thread',
    parts: plan.parts && plan.burst ? [{ sub: removalSub, id: `part-${index}` }] : [],
    placement: plan.placed ? 'foreground' : null,
  })).concat(plan.parts && !plan.burst ? Array.from({ length: plan.count }, (_, index): WarmEntry => ({ source: 'imported', sub: removalSub, id: `part-${index}`, kind: 'fragment', parts: [], placement: null })) : []);
  return { remaining, warm, warmCount: plan.count * (plan.parts ? 2 : 1) + remaining.length };
}
oracleProperty({
  id: 'reader-removal-bindings',
  owns: ['src/feeds/reader-order-cache.ts#ensureReaderOrder', 'src/reading-data.ts#readingData'],
  law: { statement: 'For every removal history, completed Reading pages and stored positions preserve the full surviving identities, enabled thread-part identities and explicit placements, using valid D1 bindings; a completed publication remains reusable on the next read.',
    authority: 'Kyle Mathews (GitHub KyleAMathews), #170 derived-work decision, 2026-11-22; docs/api.md Reading identity contract and src/contract/routes.ts ReadingEntry parts/background contract; Cloudflare D1 limits: maximum string binding 2,000,000 bytes, maximum 100 parameters per query.',
    limits: 'Fourteen enumerated local D1 histories, first-version IDs from 32 to 1,000,000 encoded bytes, including one UTF-8 history of 34 threads with 32,000 code units per ID, at most 20,001 removed entries, stored burst parts and foreground placements. Warm thread entries and parts are compared as identity sets; other properties own general ranking and burst classification. Real D1 bindings are observed; local D1 does not enforce the cloud string limit, so a deployed 500 response is not claimed.' },
  histories: { enumerated: removalHistories, states: ['empty-removal', 'chunk-tail', 'large-removal', 'retained-identities', 'wide-removal', 'escaped-identity', 'thread-parts', 'burst-disabled', 'placement-tail', 'utf8-identities'] },
  model: removalModel,
  reached: plan => [...(!plan.count ? ['empty-removal'] : []), ...(plan.count === 501 ? ['chunk-tail'] : []), ...(plan.count >= 20000 ? ['large-removal'] : []), ...(plan.retained ? ['retained-identities'] : []), ...(plan.interleaved ? ['wide-removal'] : []), ...(plan.escaped ? ['escaped-identity'] : []), ...(plan.parts && plan.burst ? ['thread-parts'] : []), ...(plan.thread && !plan.burst ? ['burst-disabled'] : []), ...(plan.placed ? ['placement-tail'] : []), ...(plan.utf8 ? ['utf8-identities'] : [])],
  driver: async (plan, observe) => {
    await withOracleStorage(async () => {
      const cookie = await login(), app = makeApp('/blyg');
      const add = (sub: string) => env.DB.prepare("INSERT INTO subscriptions(id,kind,origin,feed_url,created) VALUES(?,'blyg',?,?,'2026-01-01')").bind(sub, `https://${sub}.example/`, `https://${sub}.example/feed.xml`).run();
      await add(removalSub);
      if (plan.thread) await env.DB.prepare("INSERT INTO settings(key,value) VALUES('bg_rules',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify({ burst: plan.burst })).run();
      for (let start = 0; start < plan.count; start += 100) {
        if (plan.escaped || plan.thread) {
          for (let index = start; index < Math.min(start + 100, plan.count); index++) await env.DB.prepare("INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,created,updated,observed_at,content_html) VALUES(?,?,?,'current',1,?,?,?,'<p>Bound entry</p>')")
            .bind(removalSub, removalId(index, plan.width, plan.escaped, plan.utf8), plan.thread ? 'thread' : 'fragment', removalAt(index * 2), removalAt(index * 2), removalAt(plan.count * 2 + 20)).run();
          continue;
        }
        const rows = Array.from({ length: Math.min(100, plan.count - start) }, (_, offset) => [removalId(start + offset, plan.width), removalAt((start + offset) * (plan.interleaved ? 2 : 1))]);
        await env.DB.prepare(`INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,created,updated,observed_at,content_html)
          SELECT ?,json_extract(value,'$[0]'),'fragment','current',1,json_extract(value,'$[1]'),json_extract(value,'$[1]'),?,'<p>Bound entry</p>' FROM json_each(?)`)
          .bind(removalSub, removalAt(plan.count * 2 + 20), JSON.stringify(rows)).run();
      }
      if (plan.parts) for (let index = 0; index < plan.count; index++) await env.DB.prepare(`INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,created,updated,observed_at,content_html,bg_reasons,bg_detail)
        VALUES(?,?,'fragment','current',1,?,?,?,?,'["burst"]',?)`)
        .bind(removalSub, `part-${index}`, removalAt(index * 2), removalAt(index * 2), removalAt(plan.count * 2 + 20), `<p>Part ${index}</p>`, JSON.stringify({ thread: removalId(index, plan.width, plan.escaped, plan.utf8) })).run();
      if (plan.placed) for (let index = 0; index < plan.count; index++) await env.DB.prepare("INSERT INTO reading_placement(source,sub,id,placement,at) VALUES('imported',?,?,'foreground','2026-01-01')")
        .bind(removalSub, removalId(index, plan.width, plan.escaped, plan.utf8)).run();
      if (plan.retained) {
        await add(retainedSub);
        const id = removalId(0, plan.width);
        if (plan.interleaved) await env.DB.prepare(`INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,created,updated,observed_at,content_html)
          SELECT ?,json_extract(value,'$[0]'),'fragment','current',1,json_extract(value,'$[1]'),json_extract(value,'$[1]'),?,'<p>Retained</p>' FROM json_each(?)`)
          .bind(retainedSub, removalAt(plan.count * 2 + 20), JSON.stringify(Array.from({ length: plan.count }, (_, index) => [`short-${index}`, removalAt(index * 2 + 1)]))).run();
        await env.DB.batch([
          ...(!plan.interleaved ? [env.DB.prepare("INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,created,updated,observed_at,content_html) VALUES(?,?,'fragment','current',1,?,?,?,'<p>Retained</p>')").bind(retainedSub, id, removalAt(-1), removalAt(-1), removalAt(plan.count * 2 + 20))] : []),
          env.DB.prepare("INSERT INTO items(id,kind,status,created,updated,version,content_md) VALUES(?,'fragment','public',?,?,1,'Own retained')").bind(id, removalAt(plan.count * 2 + 10), removalAt(plan.count * 2 + 10)),
          env.DB.prepare("INSERT INTO versions(item_id,version,kind,content_md,content_hash,published_at) VALUES(?,1,'fragment','Own retained','hash',?)").bind(id, removalAt(plan.count * 2 + 10)),
        ]);
      }
      let maximumBytes = 0, maximumParameters = 0, publications = 0;
      const native = new WeakMap<D1PreparedStatement, D1PreparedStatement>(), sqls = new WeakMap<D1PreparedStatement, string>();
      function wrap(statement: D1PreparedStatement, sql: string): D1PreparedStatement {
        const proxy = new Proxy(statement, { get(target, key) {
          if (key === 'bind') return (...values: unknown[]) => {
            maximumParameters = Math.max(maximumParameters, values.length);
            for (const value of values) if (typeof value === 'string') maximumBytes = Math.max(maximumBytes, new TextEncoder().encode(value).length);
            return wrap(target.bind(...values), sql);
          };
          const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value;
        } });
        native.set(proxy, statement); sqls.set(proxy, sql); return proxy;
      }
      const db = new Proxy(env.DB, { get(target, key) {
        if (key === 'prepare') return (sql: string) => wrap(target.prepare(sql), sql);
        if (key === 'batch') return (statements: D1PreparedStatement[]) => {
          if (statements.some(statement => sqls.get(statement)?.includes('INSERT INTO reading_order_state'))) publications++;
          return target.batch(statements.map(statement => native.get(statement) ?? statement));
        };
        const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value;
      } });
      const request = async (path: string, method = 'GET') => {
        const context = createExecutionContext();
        const response = await app.fetch(new Request(BASE + path, { method, headers: { cookie } }), { ...env, DB: db }, context);
        const json = await response.json() as { items?: { source: 'own' | 'imported'; kind: 'fragment' | 'thread'; imported?: { subscriptionId: string; remoteId: string }; own?: { id: string }; parts?: { sub: string; id: string }[]; background?: { placement: 'foreground' | 'background' | null } }[] };
        await waitOnExecutionContext(context);
        const entries: WarmEntry[] = json.items?.map(row => ({ source: row.source, sub: row.imported?.subscriptionId ?? '', id: row.imported?.remoteId ?? row.own!.id, kind: row.kind, parts: row.parts?.map(({ sub, id }) => ({ sub, id })) ?? [], placement: row.background?.placement ?? null })) ?? [];
        return { status: response.status, rows: entries.map(identity), entries };
      };
      const path = '/blyg/api/reading?order=pace-layered&limit=2';
      observe('warm', { ...await request(plan.thread ? path.replace('limit=2', 'limit=50') : path), count: await env.DB.prepare('SELECT COUNT(*) AS n FROM reading_order').first<number>('n'), maximumBytes, maximumParameters });
      observe('unsubscribe', (await request(`/blyg/api/subscriptions/${removalSub}`, 'DELETE')).status);
      for (const attempt of [0, 1]) {
        maximumBytes = maximumParameters = publications = 0;
        const result = await request(path);
        const positions = (await env.DB.prepare('SELECT source,sub,id FROM reading_order ORDER BY position').all<Identity>()).results;
        observe('removal page', { attempt, ...result, positions, maximumBytes, maximumParameters, publications });
      }
    });
  },
  check: (plan, trace, expected) => {
    const warm = trace.find(event => event.checkpoint === 'warm')?.value as { status: number; count: number; maximumBytes: number; maximumParameters: number; entries: WarmEntry[] } | undefined;
    if (warm && warm.maximumParameters > 100) return violation('D1 binding admission', 'A query exceeds the documented D1 parameter count', removalLaw, { actual: warm.maximumParameters, expected: 100 });
    const badWarm = differs('warm removal cache', removalLaw, warm && { status: warm.status, count: warm.count }, { status: 200, count: expected.warmCount }); if (badWarm) return badWarm;
    if (expected.warm) {
      const ordered = (rows: WarmEntry[]) => [...rows].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      const bad = differs('warm thread identities and parts', removalLaw, ordered(warm!.entries), ordered(expected.warm)); if (bad) return bad;
    }
    if (warm!.maximumBytes > 2000000) return violation('D1 binding admission', 'A warm-cache binding exceeds the documented D1 string limit', removalLaw, { actual: warm!.maximumBytes, expected: 2000000 });
    const badUnsubscribe = differs('unsubscribe', removalLaw, trace.find(event => event.checkpoint === 'unsubscribe')?.value, 200); if (badUnsubscribe) return badUnsubscribe;
    const pages = trace.filter(event => event.checkpoint === 'removal page');
    for (const event of pages) {
      const actual = event.value as { attempt: number; status: number; rows: Identity[]; positions: Identity[]; maximumBytes: number; maximumParameters: number; publications: number };
      if (actual.maximumParameters > 100) return violation('D1 binding admission', 'A query exceeds the documented D1 parameter count', removalLaw, { actual: actual.maximumParameters, expected: 100 });
      const bad = differs('removal identities', removalLaw, { status: actual.status, rows: actual.rows, positions: actual.positions }, { status: 200, rows: expected.remaining.slice(0, 2), positions: expected.remaining }); if (bad) return bad;
      if (actual.maximumBytes > 2000000) return violation('D1 binding admission', 'A string binding exceeds the documented 2,000,000-byte D1 limit', removalLaw, { actual: actual.maximumBytes, expected: 2000000 });
      if (actual.publications !== (actual.attempt === 0 && plan.count > 0 ? 1 : 0)) return violation('removal publication', 'Removal must publish once and remain reusable', removalLaw, { actual: actual.publications, expected: actual.attempt === 0 && plan.count > 0 ? 1 : 0 });
    }
    return differs('completed removal reads', removalLaw, pages.length, 2) ?? pass;
  },
  calibrations: [
    { name: 'oversized D1 binding despite correct local bytes', law: removalLaw, history: { enumerated: 1 }, corrupt: trace => trace.map(event => event.checkpoint === 'removal page' ? { ...event, value: { ...(event.value as object), maximumBytes: 2000001 } } : event) },
    { name: 'thread parts omitted despite valid bindings', law: removalLaw, history: { enumerated: 8 }, corrupt: trace => trace.map(event => event.checkpoint === 'warm' ? { ...event, value: { ...(event.value as object), entries: (event.value as { entries: WarmEntry[] }).entries.map(entry => ({ ...entry, parts: [] })) } } : event) },
    { name: 'too many D1 parameters despite correct entries', law: removalLaw, history: { enumerated: 12 }, corrupt: trace => trace.map(event => event.checkpoint === 'warm' ? { ...event, value: { ...(event.value as object), maximumParameters: 101 } } : event) },
  ],
});

/** Bulk removal has the same held-identity law at a larger transport boundary.
 * The initial page and cache count establish a materialized source. Subsequent
 * reads must remove every lost identity and preserve an equal ID held under a
 * different subscription. Count plus at most two retained positions represents
 * the complete expected result, including unexpected extras, without retaining
 * multi-megabyte snapshots of the old cache. The array model orders independent
 * fixture arrival times; it does not read the ranker or a generation counter.
 *
 * These bounded histories vary row count, scalar text and removal path. Long
 * text and JSON escapes make aggregate value size independent of row count.
 * Both reads after removal owe the same page; only the first may do linear
 * derived work. Native Worker D1 supplies the actual binding and transaction.
 * Cloud D1's documented value limit is stricter than this local runtime's limit.
 * We also observe actual native bind arguments against the published2MB/100
 * parameter constraints. A wide page distinguishes valid scalar source IDs
 * from an oversized projection aggregate. No measured cloud cutoff is claimed.
 */
type BulkPlan = { count: number; tail: string; keep: boolean; removal: 'subscription' | 'items'; width?: number };
const bulkMain = 'bulk-main', bulkOther = 'bulk-other';
const bulkId = (index: number, plan: BulkPlan) => `bulk-${String(index).padStart(6, '0')}${plan.tail}`;
const bulkLaw = 'complete reader identity deltas';
function bulkModel(plan: BulkPlan) {
  const source = Array.from({ length: plan.count }, (_, index) => ({ source: 'imported' as const, sub: bulkMain, id: bulkId(index, plan), time: index }));
  if (plan.keep) source.push({ source: 'imported', sub: bulkOther, id: bulkId(0, plan), time: plan.count + 1 });
  const ordered = source.sort((left, right) => right.time - left.time);
  return { initial: ordered.map(identity), retained: ordered.filter(row => row.sub !== bulkMain).map(identity) };
}
async function driveBulk(plan: BulkPlan, observe: Observe, swapTail = false) {
  await withOracleStorage(async () => {
    await env.DB.batch([bulkMain, bulkOther].map(sub => env.DB.prepare("INSERT INTO subscriptions(id,kind,origin,feed_url,created) VALUES(?,'blyg',?,?,'2026-01-01')").bind(sub, `https://${sub}.example/`, `https://${sub}.example/feed.xml`)));
    // Fixture generation stays in SQLite: no aggregate test parameter supplies
    // the very large value that the production publication must avoid.
    if (plan.count) await env.DB.prepare(`WITH RECURSIVE seq(n) AS (VALUES(0) UNION ALL SELECT n+1 FROM seq WHERE n+1 < ?)
      INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,created,updated,observed_at,content_html)
      SELECT ?,printf('bulk-%06d',n)||?,'fragment','current',1,
        strftime('%Y-%m-%dT%H:%M:%fZ','2026-01-01',printf('+%d seconds',n)),
        strftime('%Y-%m-%dT%H:%M:%fZ','2026-01-01',printf('+%d seconds',n)),
        '2026-11-30T00:00:00.000Z','<p>Body</p>' FROM seq`).bind(plan.count, bulkMain, plan.tail).run();
    if (plan.keep) await env.DB.prepare("INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,created,updated,observed_at,content_html) VALUES(?,?,'fragment','current',1,?,?,'2026-11-30T00:00:00.000Z','<p>Body</p>')")
      .bind(bulkOther, bulkId(0, plan), new Date(Date.UTC(2026, 0, 1) + (plan.count + 1) * 1000).toISOString(), new Date(Date.UTC(2026, 0, 1) + (plan.count + 1) * 1000).toISOString()).run();
    const meter = measureD1(env.DB);
    async function read(checkpoint: string) {
      meter.reset();
      try {
        const result = await readingData(meter.db, { limit: plan.width ?? 1 }, 'all', undefined, false, undefined, undefined, [], false, 'pace-layered');
        const work = { ...meter.totals }, bindings = { ...meter.bindings };
        // A calibration simulates a wrong publication outside the work meter.
        // It swaps the stored keys of the last two entries, whatever their values.
        if (swapTail && checkpoint === 'materialized') {
          const [last, before] = (await env.DB.prepare('SELECT position FROM reading_order ORDER BY position DESC LIMIT 2').all<{ position: number }>()).results.map(row => row.position);
          await env.DB.prepare('UPDATE reading_order SET position = CASE position WHEN ? THEN ? ELSE ? END WHERE position IN (?,?)').bind(last, before, last, last, before).run();
        }

        const count = await env.DB.prepare('SELECT count(*) AS n FROM reading_order').first<number>('n');
        const rows = result.items.map(row => ({ source: row.source, sub: row.imported?.subscriptionId ?? '', id: row.imported?.remoteId ?? row.own!.id }));
        const positions = checkpoint === 'materialized' ? [] : (await env.DB.prepare('SELECT source,sub,id FROM reading_order ORDER BY position LIMIT 2').all<Identity>()).results;
        // Check the entire initial sequence without copying megabyte identities
        // into the trace. This independent arrival-array formula compares every
        // full stored identity in order; count is separate. The ordinal does not
        // prescribe a numeric encoding for positions.
        const initialMismatches = checkpoint === 'materialized' ? await env.DB.prepare(`WITH ordered AS (SELECT source,sub,id,ROW_NUMBER() OVER (ORDER BY position,source,sub,id)-1 AS ordinal FROM reading_order)
          SELECT count(*) AS n FROM ordered
          WHERE ordinal < 0 OR ordinal >= ? OR source <> 'imported'
            OR sub <> CASE WHEN ? AND ordinal = 0 THEN ? ELSE ? END
            OR id <> CASE WHEN ? AND ordinal = 0 THEN 'bulk-000000' || ?
              ELSE printf('bulk-%06d', ? - 1 + ? - ordinal) || ? END`)
          .bind(plan.count + Number(plan.keep), Number(plan.keep), bulkOther, bulkMain, Number(plan.keep), plan.tail, plan.count, Number(plan.keep), plan.tail).first<number>('n') : null;
        observe(checkpoint, { status: 200, rows, count, positions, initialMismatches, more: result.page.nextCursor !== null, work, bindings });
      } catch (error) { observe(checkpoint, { status: 500, error: error instanceof Error ? { name: error.name, message: error.message } : String(error), work: { ...meter.totals }, bindings: { ...meter.bindings } }); }
    }
    await read('materialized');
    if (plan.removal === 'subscription') await env.DB.prepare('DELETE FROM subscriptions WHERE id=?').bind(bulkMain).run();
    else await env.DB.prepare('DELETE FROM imported_items WHERE subscription_id=?').bind(bulkMain).run();
    await read('removed'); await read('retried');
  });
  observe('complete', true);
}
oracleProperty({
  id: 'reader-removal-scale', owns: ['src/d1-tuples.ts', 'src/feeds/reader-order-cache.ts#ensureReaderOrder', 'src/reading-data.ts#readingData'],
  law: { statement: 'For every enumerated removal history, completed Reading pages and the complete stored order retain exactly the held identities on the first read and each retry, with valid D1 binding arguments, existing linear changed-input work and zero warm derived writes.',
    authority: 'Kyle Mathews (GitHub KyleAMathews), #170 derived-work decision, 2026-11-22; #171 held-item rule; docs/api.md Reading identity/order contract; Cloudflare D1 platform limits for string values and SQL parameters.',
    limits: 'Native local primary D1; bounded enumeration over small, 500-row and multi-megabyte removal inputs, first-version fragments and one retained equal ID in another subscription. No cloud value-cutoff or billing claim.' },
  histories: { enumerated: [
    ...[0, 23, 24, 25, 31, 32, 33, 499, 500, 501].map(count => ({ count, tail: '', keep: count % 2 === 1, removal: 'items' as const })),
    { count: 501, tail: 'x'.repeat(4000), keep: true, removal: 'subscription' as const },
    { count: 600, tail: '😀'.repeat(1000), keep: false, removal: 'items' as const },
    { count: 2300, tail: 'x'.repeat(4000), keep: true, removal: 'subscription' as const },
    { count: 600, tail: 'x'.repeat(18000), keep: false, removal: 'subscription' as const },
    { count: 1200, tail: '\\'.repeat(4000), keep: false, removal: 'items' as const },
    { count: 51, tail: 'x'.repeat(50000), keep: true, removal: 'subscription' as const, width: 50 },
    { count: 1, tail: '\\'.repeat(1000000), keep: false, removal: 'items' as const, width: 2 },
  ], states: ['empty-source', 'many-identities', 'long-identities', 'escaped-identities', 'retained-collision', 'subscription-loss', 'source-deletion', 'giant-scalar'] },
  label: (plan: BulkPlan) => `${plan.count}-${plan.tail.length}-${plan.tail.codePointAt(0) ?? 0}-${plan.keep}-${plan.removal}${plan.width ? `-width${plan.width}` : ''}`,
  model: bulkModel, driver: driveBulk,
  reached: (plan, trace) => trace.some(event => event.checkpoint === 'materialized' && (event.value as { status: number }).status === 200) ? [
    ...(plan.count === 0 ? ['empty-source'] : []), ...(plan.tail.length >= 1000000 ? ['giant-scalar'] : []), ...(plan.count > 500 ? ['many-identities'] : []), ...(plan.tail.length ? ['long-identities'] : []), ...(plan.tail.includes('\\') ? ['escaped-identities'] : []), ...(plan.keep ? ['retained-collision'] : []), plan.removal === 'subscription' ? 'subscription-loss' : 'source-deletion',
  ] : [],
  check: (plan, trace, expected) => {
    // This observes real arguments at the D1 interface, without simulating a
    // cloud failure that the local runtime's larger value limit does not cause.
    for (const event of trace.filter(event => ['materialized', 'removed', 'retried'].includes(event.checkpoint))) {
      const bindings = (event.value as { bindings?: { maxStringBytes: number; maxParameters: number } }).bindings;
      if (!bindings || bindings.maxStringBytes > 2000000 || bindings.maxParameters > 100) return violation(event.checkpoint, 'Invalid D1 binding arguments', bulkLaw, { actual: bindings, expected: { maxStringBytes: 2000000, maxParameters: 100 } });
    }
    const width = plan.width ?? 1;
    const built = trace.find(event => event.checkpoint === 'materialized')?.value as { status: number; rows: Identity[]; count: number; initialMismatches: number; more: boolean } | undefined;
    const initial = differs('materialized', bulkLaw, built && { status: built.status, rows: built.rows, count: built.count, initialMismatches: built.initialMismatches, more: built.more }, { status: 200, rows: expected.initial.slice(0, width), count: expected.initial.length, initialMismatches: 0, more: expected.initial.length > width }); if (initial) return initial;
    for (const [index, checkpoint] of ['removed', 'retried'].entries()) {
      const page = trace.find(event => event.checkpoint === checkpoint)?.value as { status: number; rows: Identity[]; count: number; positions: Identity[]; more: boolean; work: { written: number; returned: number; calls: number } } | undefined;
      const mismatch = differs(checkpoint, bulkLaw, page && { status: page.status, rows: page.rows, count: page.count, positions: page.positions, more: page.more }, { status: 200, rows: expected.retained.slice(0, width), count: expected.retained.length, positions: expected.retained, more: expected.retained.length > width }); if (mismatch) return mismatch;
      const extent = expected.initial.length + expected.retained.length;
      if (page!.work.written > (index ? 0 : 4 * extent + 4)) return violation(checkpoint, 'Unnecessary derived writes', bulkLaw, { actual: page!.work.written, expected: index ? 0 : 4 * extent + 4 });
      if (page!.work.returned > 12 + (index ? 0 : 3 * extent) || page!.work.calls > 24 + (index ? 0 : extent)) return violation(checkpoint, 'Exceeded the existing derived-work allowance', bulkLaw, { actual: page!.work, expected: { returned: 12 + (index ? 0 : 3 * extent), calls: 24 + (index ? 0 : extent) } });
    }
    return differs('complete', bulkLaw, trace.some(event => event.checkpoint === 'complete'), true) ?? pass;
  },
  calibrations: [
    { name: 'initial tail order differs', law: bulkLaw, history: { enumerated: 1 }, driver: (plan, observe) => driveBulk(plan, observe, true) },
    { name: 'empty page hides retained positions', law: bulkLaw, history: { enumerated: 0 }, corrupt: trace => trace.map(event => event.checkpoint === 'removed' ? { ...event, value: { ...(event.value as object), count: 1 } } : event) },
    { name: 'oversized argument despite local success', law: bulkLaw, history: { enumerated: 0 }, corrupt: trace => trace.map(event => event.checkpoint === 'materialized' ? { ...event, value: { ...(event.value as object), bindings: { maxStringBytes: 2000001, maxParameters: 1 } } } : event) },
    { name: 'too many scalar parameters', law: bulkLaw, history: { enumerated: 0 }, corrupt: trace => trace.map(event => event.checkpoint === 'materialized' ? { ...event, value: { ...(event.value as object), bindings: { maxStringBytes: 1, maxParameters: 101 } } } : event) },
  ],
});
