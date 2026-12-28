/**
 * The archive's rows (studio#267, PR 268; law proposed by Aneesh Sathe on PR
 * 268 and approved by Venkat Rao, session 109, 2026-12-27).
 *
 * Contract: archivePage's own rule (§2.8: a withdrawn item's endcap is a
 * permanent URL, and the kind it was authored as picks its route), with the
 * authored-kind rule that authoredItemKindSql shares with loadProvenance:
 * the version before the endcap names its kind, and a legacy version with no
 * kind is a thread when it carries transclusions, else a fragment.
 * Model: up to four items, each created as a fragment or a thread, each a
 * draft, private, public or withdrawn, with the time it last changed (one
 * clock tick per action, or the same tick as the action before) and its
 * creation order.
 * History grammar: create a fragment or a thread; publish (a draft, or
 * republish a withdrawn item); publish a never-published draft privately;
 * withdraw a public item; turn a withdrawn item's last authored version into a
 * legacy one with no kind, carrying transclusions iff it was a thread (as
 * rows from before migration 0034 do: a fragment quotes nothing). Each action may
 * share the previous action's second, so ties occur.
 * Driver: the real Worker through SELF with the owner cookie, Date faked to a
 * clock that moves one second per tick; the legacy version is written to D1
 * directly, as an old row would be. The archive is read at /blyg/archive/ and
 * its rows filtered to this history's items (histories share one database).
 * Refinement: after every action, the archive's rows in order, each as the
 * item it links, the route it links (t or f) and whether it is withdrawn.
 * Limits: four items; no stubs, titles or labels (only what each row links);
 * the D1 call count, which test/archive-batch.test.ts pins, is not this law.
 */
import { env } from 'cloudflare:test';
import { vi } from 'vitest';
import fc from 'fast-check';
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { apiJson, getPublic, login } from './helpers.ts';

type Kind = 'fragment' | 'thread';
type Status = 'draft' | 'private' | 'public' | 'withdrawn';
type Item = { kind: Kind; status: Status; version: number; updated: number; legacy: boolean };
type Action =
  | { op: 'create'; kind: Kind; same: boolean }
  | { op: 'publish' | 'publishPrivate' | 'withdraw'; item: number; same: boolean }
  | { op: 'legacy'; item: number; same: boolean };
type Plan = { actions: Action[] };
type Instruction = { choice: number; pick: number; flag: boolean; same: boolean };
type Row = { item: number; route: 't' | 'f'; withdrawn: boolean };

const MAX_ITEMS = 4;

/** The legal actions in this state, so every generated history can run. */
function legal(items: Item[]): ((t: Instruction) => Action | null)[] {
  const where = (ok: (i: Item) => boolean) => items.flatMap((i, n) => (ok(i) ? [n] : []));
  const of = (pool: number[], op: 'publish' | 'publishPrivate' | 'withdraw') => (t: Instruction): Action | null => (pool.length ? { op, item: pool[t.pick % pool.length], same: t.same } : null);
  const withdrawn = where((i) => i.status === 'withdrawn');
  return [
    (t) => (items.length < MAX_ITEMS ? { op: 'create', kind: t.flag ? 'thread' : 'fragment', same: t.same } : null),
    of(where((i) => i.status === 'draft' || i.status === 'withdrawn'), 'publish'),
    of(where((i) => i.status === 'draft' && i.version === 0), 'publishPrivate'),
    of(where((i) => i.status === 'public'), 'withdraw'),
    (t) => (withdrawn.length ? { op: 'legacy', item: withdrawn[t.pick % withdrawn.length], same: t.same } : null),
  ];
}

/** The model's next state; the clock ticks unless the action shares the last second. */
function step(items: Item[], clock: { now: number }, a: Action) {
  if (!a.same) clock.now++;
  if (a.op === 'create') { items.push({ kind: a.kind, status: 'draft', version: 0, updated: clock.now, legacy: false }); return; }
  const it = items[a.item];
  if (a.op === 'publish') { it.status = 'public'; it.version++; it.legacy = false; it.updated = clock.now; }
  if (a.op === 'publishPrivate') { it.status = 'private'; it.updated = clock.now; }
  if (a.op === 'withdraw') { it.status = 'withdrawn'; it.version++; it.updated = clock.now; }
  // A row rewrite, not an action of the item: its time does not move, and
  // its kind is still the authored one (a legacy thread carried transclusions).
  if (a.op === 'legacy') it.legacy = true;
}

function resolve({ instructions }: { instructions: Instruction[] }): Plan {
  const items: Item[] = [], clock = { now: 0 }, actions: Action[] = [];
  for (const t of instructions) {
    const choices = legal(items).map((f) => f(t)).filter((a): a is Action => a !== null);
    const action = choices[t.choice % choices.length];
    actions.push(action);
    step(items, clock, action);
  }
  return { actions };
}

/** What /archive/ owes: public and withdrawn items once each, newest first, later-created first in a tie. */
function rows(items: Item[]): Row[] {
  return items
    .map((it, n) => ({ it, n }))
    .filter(({ it }) => it.status === 'public' || it.status === 'withdrawn')
    .sort((a, b) => b.it.updated - a.it.updated || b.n - a.n)
    .map(({ it, n }) => ({ item: n, route: it.kind === 'thread' ? 't' : 'f', withdrawn: it.status === 'withdrawn' }));
}

function reference({ actions }: Plan): Observation[] {
  const items: Item[] = [], clock = { now: 0 };
  return actions.map((a) => { step(items, clock, a); return { checkpoint: 'archive rows', value: rows(items) }; });
}

async function driver({ actions }: Plan, observe: (checkpoint: string, value: unknown) => void) {
  // Log in on the real clock, then run the history on a clock that starts at
  // the next whole second and moves only when an action ticks it. Rows are
  // filtered to this history's items, so other histories' times do not matter.
  const cookie = await login();
  const base = Math.floor(Date.now() / 1000) * 1000 + 1000;
  let tick = 0;
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const ids: string[] = [], items: Kind[] = [];
    const revision = async (id: string) => (await apiJson(cookie, 'GET', `/blyg/api/items/${id}`)).json.revision as number;
    for (const a of actions) {
      if (!a.same) tick++;
      vi.setSystemTime(base + tick * 1000);
      let status: number;
      if (a.op === 'create') {
        const res = await apiJson(cookie, 'POST', '/blyg/api/items', { contentMd: `archive words ${ids.length}`, kind: a.kind });
        ids.push(res.json.id); items.push(a.kind);
        status = res.status === 201 ? 200 : res.status;
      } else if (a.op === 'legacy') {
        const id = ids[a.item];
        const endcap = (await env.DB.prepare('SELECT version FROM items WHERE id = ?').bind(id).first<{ version: number }>())!.version;
        await env.DB.prepare('UPDATE versions SET kind = NULL, transclusions = ? WHERE item_id = ? AND version = ?')
          .bind(items[a.item] === 'thread' ? JSON.stringify([{ id: 'quoted-elsewhere', version: 1 }]) : null, id, endcap - 1).run();
        // D1 counts the change triggers' rows too, so read the row back rather than trust meta.changes.
        const row = await env.DB.prepare('SELECT kind FROM versions WHERE item_id = ? AND version = ?').bind(id, endcap - 1).first<{ kind: string | null }>();
        status = row && row.kind === null ? 200 : 500;
      } else {
        const id = ids[a.item];
        const res = a.op === 'withdraw'
          ? await apiJson(cookie, 'POST', `/blyg/api/items/${id}/withdraw`, { expectedRevision: await revision(id) })
          : await apiJson(cookie, 'POST', `/blyg/api/items/${id}/publish`, a.op === 'publishPrivate' ? { visibility: 'private' } : {});
        status = res.status;
      }
      if (status !== 200) { observe('archive action refused', { action: a, status }); return; }
      const html = await (await getPublic('/blyg/archive/')).text();
      const listed = [...html.matchAll(/<li( class="withdrawn")?><span class="row-main">(?:<span class="kind-chip">thread<\/span> )?<a href="\/blyg\/([tf])\/([^/"]+)\/">/g)]
        .map((m) => ({ item: ids.indexOf(m[3]), route: m[2] as 't' | 'f', withdrawn: !!m[1] }))
        .filter((r) => r.item >= 0);
      observe('archive rows', listed);
    }
  } catch (error) {
    observe('archive operation error', error instanceof Error ? error.message : String(error));
  } finally {
    vi.useRealTimers();
  }
}

const LAW = '/archive/ lists each public or withdrawn item once, newest first, each linking its own route';
const check = (_plan: Plan, trace: readonly Observation[], expected: Observation[]) => {
  for (let i = 0; i < expected.length; i++) {
    const mismatch = differs(`${trace[i]?.checkpoint ?? 'archive rows'} ${i + 1}`, LAW, trace[i], expected[i]);
    if (mismatch) return mismatch;
  }
  return differs('archive completion', LAW, trace.length, expected.length) ?? pass;
};

const states = ['draft unlisted', 'private unlisted', 'fragment listed', 'thread listed', 'withdrawn fragment', 'withdrawn thread', 'legacy thread by transclusions', 'legacy fragment', 'republished after withdrawal', 'tie broken by creation order'];
function reached({ actions }: Plan, trace: readonly Observation[]) {
  const r = new Set<string>(), items: Item[] = [], clock = { now: 0 };
  const done = trace.filter((e) => e.checkpoint === 'archive rows').length;
  for (const [i, a] of actions.entries()) {
    if (i >= done) break;
    const wasWithdrawn = a.op === 'publish' && items[a.item].status === 'withdrawn';
    step(items, clock, a);
    for (const it of items) {
      if (it.status === 'draft') r.add('draft unlisted');
      if (it.status === 'private') r.add('private unlisted');
      if (it.status === 'public') r.add(`${it.kind} listed`);
      if (it.status === 'withdrawn' && !it.legacy) r.add(`withdrawn ${it.kind}`);
      if (it.status === 'withdrawn' && it.legacy) r.add(it.kind === 'thread' ? 'legacy thread by transclusions' : 'legacy fragment');
    }
    if (wasWithdrawn) r.add('republished after withdrawal');
    const listed = items.filter((it) => it.status === 'public' || it.status === 'withdrawn');
    if (listed.some((x, n) => listed.some((y, m) => n !== m && x.updated === y.updated))) r.add('tie broken by creation order');
  }
  return r;
}

const I = (choice: number, pick = 0, flag = false, same = false): Instruction => ({ choice, pick, flag, same });
// Choices index the legal list: create 0, then publish, private publish, withdraw and legacy as each applies.
const constructed = [
  // A fragment and a thread, both published, both withdrawn; then the thread republished.
  { name: 'both kinds withdrawn and one returned', enters: ['fragment listed', 'thread listed', 'withdrawn fragment', 'withdrawn thread', 'republished after withdrawal'],
    build: () => ({ instructions: [I(0), I(0, 0, true), I(1, 0), I(1, 0), I(1, 0), I(2, 0), I(1, 1)] }) },
  // A thread withdrawn and made legacy with transclusions; a fragment withdrawn and made legacy without; a draft and a private item.
  { name: 'legacy rows, a draft and a private item', enters: ['legacy thread by transclusions', 'legacy fragment', 'draft unlisted', 'private unlisted'],
    build: () => ({ instructions: [I(0, 0, true), I(1, 0), I(1, 0), I(2, 0), I(0), I(1, 1), I(2, 0), I(2, 1), I(0), I(0), I(1, 1)] }) },
  // Two items published in the same second: the later-created one comes first.
  { name: 'a tie in time', enters: ['tie broken by creation order', 'fragment listed'],
    build: () => ({ instructions: [I(0), I(0), I(1, 0), I(1, 0, false, true)] }) },
];

oracleProperty({
  id: 'archive-rows',
  owns: ['src/pages.ts#archivePage', 'src/model.ts#listArchive'],
  law: {
    statement: 'For every history of creating fragments and threads, publishing them publicly or privately, withdrawing and republishing them, and old version rows with no kind: /archive/ lists each public or withdrawn item exactly once and no draft or private item, newest updated first with the later-created item first in a tie; a live item links to its own route (t/ for a thread, f/ for a fragment), and a withdrawn item to the route of the kind it was authored as, read from the version before its endcap (a version with no kind is a thread when it carries transclusions).',
    authority: 'archivePage (§2.8 endcap URLs; the authored kind picks the route) and the authoredItemKindSql rule loadProvenance shares; law proposed by Aneesh Sathe (GitHub aneeshsathe) on PR 268 and approved by Venkat Rao (GitHub vgururao), 2026-12-27.',
    limits: 'Four items; links, routes and order only, not titles, labels or stubs; the D1 call count (test/archive-batch.test.ts) is outside this law.',
  },
  histories: { arbitrary: fc.record({ instructions: fc.array(fc.record({ choice: fc.nat(9), pick: fc.nat(9), flag: fc.boolean(), same: fc.boolean() }), { minLength: 1, maxLength: 12 }) }), runs: 10, fixedSeeds: [20261227], states, constructed },
  resolve, model: reference, driver, reached, check,
  calibrations: [
    { name: 'a withdrawn thread routed as a fragment', law: LAW, history: { constructed: 'both kinds withdrawn and one returned' },
      corrupt: (trace) => trace.map((e, i) => (i === 5 ? { ...e, value: (e.value as Row[]).map((r) => (r.withdrawn ? { ...r, route: 'f' as const } : r)) } : e)) },
    { name: 'oldest first', law: LAW, history: { constructed: 'a tie in time' },
      corrupt: (trace) => trace.map((e, i) => (i === 3 ? { ...e, value: [...(e.value as Row[])].reverse() } : e)) },
  ],
});
