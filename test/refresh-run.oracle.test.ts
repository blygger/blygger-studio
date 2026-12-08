/**
 * This oracle owns the quote-refresh daemon's run: `runQuoteRefresh(db,
 * options, refreshRepublisher(context))` republishes the stale public threads
 * it may, in order, up to its limit and under its mention cap, and returns a
 * record of what it did. It owns `runQuoteRefresh` and `listRefreshRuns` in
 * `src/quote-refresh.ts`, and `src/api.ts#refreshRepublisher`.
 *
 * ```ts
 * await runQuoteRefresh(db, { limit: 2, mentionCap, ... }, republish)
 * // → the first 2 eligible threads, oldest live version first, republished; no other thread
 * // → each: version + 1, content_hash unchanged, stale quotes at the held version, note "Quotes refreshed: k" (generated)
 * // → a thread with unpublished edits or a blocked quote: never republished, recorded once as skipped
 * // → the record's counts: exactly the threads, quotes and skips above
 * // → at most mentionCap mentions re-sent to one origin; a thread that would pass it is deferred
 * ```
 *
 * Why is a thread that would fit the mention cap still deferred? Because the
 * cap closes the origin: once one thread is held back for an origin, every
 * later thread that would re-send to it waits too, so a run never jumps a
 * smaller, newer thread ahead of an older one (the plan's §3.4 "defers the
 * rest of that origin's threads to the next run").
 *
 * Three parts make the run. The order: public threads oldest live version
 * first, by when that version was published, creation order breaking a tie.
 * The eligible thread: one with a stale quote, no blocked quote and no
 * unpublished edits; a blocked thread (a quote whose source is withdrawn or
 * gone, or whose passage the newer version dropped) and a thread with edits
 * are skipped, blocked first. The cap: a refreshed quote of another origin
 * re-sends one mention to it, and each origin takes at most `mentionCap` per
 * run.
 *
 * Law "picks": for every history and every run, the run republishes exactly
 * the eligible threads it reaches in order, until `limit` are republished,
 * passing over a thread deferred by the cap. Law "same as a manual refresh":
 * every version a run publishes has the previous version's content_hash, its
 * stale quotes at the version held now, and the note "Quotes refreshed: k"
 * marked generated. Law "never forced": no run republishes a skipped thread,
 * and the record lists each skipped thread once, blocked threads with each
 * blocking quote's class and origin. Law "the record is the truth": the
 * record's thread, quote and flag counts, its deferred list and its errors (a
 * thread edited while the run republished it) equal what the run did, and the
 * stored run (`listRefreshRuns`) equals the one returned.
 * Law "mention bound": the mentions one run queues for an origin number at
 * most `mentionCap`. Authority: blygger-spec docs/quote-refresh-plan.md §3.2,
 * §3.4, §8.7 and §9; decision #121; Decision by Venkat Rao (GitHub vgururao),
 * 2026-12-07: laws 1–4 and 6 of §9.6, order by live version (§9.1), flags not
 * judged until the decision model is built.
 *
 * How the oracle knows: each history builds its own sources (two own
 * fragments, two imported items from one origin, one from another) and up to
 * four threads through the owner API and the import tables, interleaved with
 * runs. The driver stamps every thread's live version with the history's own
 * clock, so the order is the plan's, not the machine's. The model replays the
 * plan: what each quote resolves to, which runs republish what. The driver
 * observes each run's record, each thread's versions (note, generated mark,
 * quote versions, whether the hash changed) and the mention rows each run
 * queued, all named by role. Runs see only this history's threads because
 * every earlier history's threads are withdrawn before it starts.
 *
 * A quote whose source was withdrawn with an older pin retained counts as a
 * re-baked quote like a stale one: the run bakes the pin, counts its mention
 * against the cap, and flags it (plan §8.7; Decision by Venkat Rao (GitHub
 * vgururao), 2026-12-07).
 *
 * Limits: database-only, so a quote whose origin is ahead of our import is not
 * generated. The two-second spacing of
 * a run's publishes is wall-clock and is checked by the e2e run and the first
 * live run, not here. Flags are counted, not read: their contents are the
 * editorial queue oracle's.
 */
import { env } from 'cloudflare:test';
import fc from 'fast-check';
import { differs, oracleProperty, pass, violation, type Observation } from '@tanstack/oracles';
import { createSubscription } from '../src/importer/store.ts';
import { listRefreshRuns, runQuoteRefresh, type RefreshRun, type Republish } from '../src/quote-refresh.ts';
import { refreshRepublisher } from '../src/api.ts';
import type { OperationContext } from '../src/operation-types.ts';
import { apiJson, login } from './helpers.ts';

// ---- Histories -------------------------------------------------------------
type Instruction = { op: number; a: number; b: number; flag: boolean };
const instruction = fc.record({ op: fc.integer({ min: 0, max: 9 }), a: fc.nat(3), b: fc.integer({ min: 0, max: 31 }), flag: fc.boolean() });
const histories = fc.array(instruction, { minLength: 1, maxLength: 12 });

type Source = 0 | 1 | 2 | 3 | 4; // 0, 1 own fragments; 2, 3 imported from origin A; 4 imported from origin B
const SOURCES: Source[] = [0, 1, 2, 3, 4];
const originOf = (s: Source) => s < 2 ? null : s < 4 ? 'A' : 'B';
type Quote = { source: Source; partial: boolean };
type Action =
  | { op: 'publish thread'; thread: number; quotes: Quote[] }
  | { op: 'edit thread'; thread: number }
  | { op: 'publish edits'; thread: number }
  | { op: 'withdraw thread'; thread: number }
  | { op: 'republish own'; source: Source; keep: boolean }
  | { op: 'withdraw own'; source: Source }
  | { op: 'import version'; source: Source; keep: boolean }
  | { op: 'import withdrawal'; source: Source; retain: boolean }
  | { op: 'run'; limit: number; cap: number; interrupt: number | null; only?: number };
type Plan = { actions: Action[] };

// ---- Model -----------------------------------------------------------------
// Everything below is predicted from the plan alone.
type SourceState = { version: number; passage: boolean; gone: boolean; retained: boolean };
type ThreadState = { quotes: Quote[]; baked: number[]; dirty: boolean; withdrawn: boolean; at: number; created: number; versions: VersionView[]; edits: number };
type VersionView = { note: string | null; generated: boolean; quotes: string[]; hashChanged: boolean };
type State = { sources: SourceState[]; threads: (ThreadState | null)[]; clock: number; created: number };
const fresh = (): State => ({ sources: SOURCES.map(() => ({ version: 1, passage: true, gone: false, retained: false })), threads: [null, null, null, null], clock: 0, created: 0 });

type QuoteStatus = 'current' | 'refreshable' | 'retained' | 'source-withdrawn' | 'passage-removed';
/** The version a republish would bake: an import withdrawn with its v1 pin retained resolves to that pin (§13.4). */
const held = (s: SourceState) => s.gone && s.retained ? 1 : s.version;
/** A run re-bakes these (plan §8.7): a newer version, or a withdrawn source's retained pin. */
const REBAKED: readonly QuoteStatus[] = ['refreshable', 'retained'];
/** A quote against what a republish would bake now (§10.2): withdrawn or gone blocks, a dropped passage blocks, a newer version is refreshable, a retained pin is re-baked. */
function status(state: State, q: Quote, baked: number): QuoteStatus {
  const s = state.sources[q.source];
  if (s.gone && s.retained) return baked === 1 ? 'current' : 'retained';
  if (s.gone) return 'source-withdrawn';
  if (s.version === baked) return 'current';
  if (q.partial && !s.passage) return 'passage-removed';
  return 'refreshable';
}
const quoteName = (q: Quote, version: number) => `source ${q.source}@v${version}`;
const quotable = (state: State, q: Quote) => { const s = state.sources[q.source]; return s.gone ? s.retained : !q.partial || s.passage; };
function bake(state: State, t: ThreadState, note: string | null, generated: boolean, hashChanged: boolean) {
  t.baked = t.quotes.map(q => held(state.sources[q.source]));
  t.versions.push({ note, generated, quotes: t.quotes.map((q, i) => quoteName(q, t.baked[i])), hashChanged });
  t.at = ++state.clock;
}

type RunView = { threads: number; quotes: number; flags: number; skipped: { thread: string; reason: string; quotes?: string[] }[]; deferred: string[]; errors: string[]; republished: string[]; mentions: Record<string, number> };
function run(state: State, limit: number, cap: number, interrupt: number | null, only?: number): RunView {
  const view: RunView = { threads: 0, quotes: 0, flags: 0, skipped: [], deferred: [], errors: [], republished: [], mentions: {} };
  // A run for one thread (the Stale Refs row's refresh) considers that thread alone.
  const order = state.threads.map((t, k) => ({ t, k })).filter(({ t, k }) => t && !t.withdrawn && (only === undefined || k === only)).sort((x, y) => x.t!.at - y.t!.at || x.t!.created - y.t!.created);
  const sent: Record<string, number> = {}, closed = new Set<string>();
  for (const { t, k } of order) {
    const statuses = t!.quotes.map((q, i) => status(state, q, t!.baked[i]));
    const blocking = t!.quotes.flatMap((q, i) => statuses[i] === 'source-withdrawn' || statuses[i] === 'passage-removed' ? [`source ${q.source}: ${statuses[i]}${originOf(q.source) ? ` from ${originOf(q.source)}` : ''}`] : []);
    const stale = statuses.filter(s => REBAKED.includes(s)).length;
    if (blocking.length) { view.skipped.push({ thread: `thread ${k}`, reason: 'blocked', quotes: blocking }); continue; }
    if (!stale) continue;
    if (t!.dirty) { view.skipped.push({ thread: `thread ${k}`, reason: 'unpublished edits' }); continue; }
    if (view.threads === limit) continue;
    const want: Record<string, number> = {};
    t!.quotes.forEach((q, i) => { const o = originOf(q.source); if (o && REBAKED.includes(statuses[i])) want[o] = (want[o] ?? 0) + 1; });
    if (Object.keys(want).some(o => closed.has(o) || (sent[o] ?? 0) + want[o] > cap)) {
      for (const o of Object.keys(want)) closed.add(o);
      view.deferred.push(`thread ${k}`); continue;
    }
    // The owner edits the thread while the run is at it: its republish fails on the revision, and the edit stays.
    if (k === interrupt) { t!.dirty = true; t!.edits++; view.errors.push(`thread ${k}`); continue; }
    for (const [o, n] of Object.entries(want)) sent[o] = (sent[o] ?? 0) + n;
    view.threads++; view.quotes += stale; view.flags += stale; view.republished.push(`thread ${k}`);
    bake(state, t!, `Quotes refreshed: ${stale}`, true, false);
  }
  view.mentions = sent;
  return view;
}

type Expected = { runs: RunView[]; threads: Record<string, VersionView[]> };
function apply(state: State, action: Action, runs: RunView[]): void {
  switch (action.op) {
    case 'publish thread': { const t: ThreadState = { quotes: action.quotes, baked: [], dirty: false, withdrawn: false, at: 0, created: ++state.created, versions: [], edits: 0 }; state.threads[action.thread] = t; bake(state, t, null, false, true); break; }
    case 'edit thread': state.threads[action.thread]!.dirty = true; state.threads[action.thread]!.edits++; break;
    case 'publish edits': { const t = state.threads[action.thread]!; t.dirty = false; bake(state, t, null, false, true); break; }
    case 'withdraw thread': state.threads[action.thread]!.withdrawn = true; break;
    case 'republish own': case 'import version': { const s = state.sources[action.source]; s.version++; s.passage = action.keep; break; }
    case 'withdraw own': state.sources[action.source].gone = true; break;
    case 'import withdrawal': { const s = state.sources[action.source]; s.version++; s.gone = true; s.retained = action.retain; break; }
    case 'run': runs.push(run(state, action.limit, action.cap, action.interrupt, action.only)); break;
  }
}
function model({ actions }: Plan): Expected {
  const state = fresh(), runs: RunView[] = [];
  for (const action of actions) apply(state, action, runs);
  return { runs, threads: Object.fromEntries(state.threads.flatMap((t, k) => t ? [[`thread ${k}`, t.versions]] : [])) };
}

/** An instruction decoded against the tracked state into a legal action, or dropped. */
function decode(ins: Instruction, state: State): Action | null {
  const thread = ins.a, t = state.threads[thread];
  const source = SOURCES[ins.b % 5], own = source < 2, live = t && !t.withdrawn;
  switch (ins.op) {
    case 0: {
      if (t) return null;
      const quotes = SOURCES.filter(s => ins.b & (1 << s)).map(s => ({ source: s, partial: ins.flag && s % 2 === 0 })).filter(q => quotable(state, q));
      return quotes.length ? { op: 'publish thread', thread, quotes } : null;
    }
    case 1: return own && !state.sources[source].gone ? { op: 'republish own', source, keep: ins.flag } : !own && !state.sources[source].gone ? { op: 'import version', source, keep: ins.flag } : null;
    case 2: return own && !state.sources[source].gone ? { op: 'republish own', source, keep: true } : !own && !state.sources[source].gone ? { op: 'import version', source, keep: true } : null;
    case 3: return !state.sources[source].gone && ins.flag ? (own ? { op: 'withdraw own', source } : { op: 'import withdrawal', source, retain: ins.b >= 16 }) : null;
    case 4: return live ? { op: 'edit thread', thread } : null;
    case 5: return live && t.dirty && t.quotes.every(q => quotable(state, q)) ? { op: 'publish edits', thread } : null;
    case 6: return live && ins.flag ? { op: 'withdraw thread', thread } : null;
    case 7: return { op: 'run', limit: 1 + (ins.b % 3), cap: 1 + (ins.a % 2), interrupt: null };
    case 9: return t ? { op: 'run', limit: 1 + (ins.b % 3), cap: 2, interrupt: null, only: thread } : null;
    case 8: return live ? { op: 'run', limit: 1 + (ins.b % 3), cap: 2, interrupt: thread } : null;
  }
  return null;
}
function resolve(history: Instruction[]): Plan {
  const state = fresh(), actions: Action[] = [], runs: RunView[] = [];
  for (const ins of history) { const action = decode(ins, state); if (action) { apply(state, action, runs); actions.push(action); } }
  return { actions };
}

// ---- Driver ----------------------------------------------------------------
let historyCount = 0;
const sourceText = (v: number, passage: boolean) => passage ? `Keep v${v}. Drop.` : `Keep v${v}.`;
const T0 = Date.parse('2026-01-01T00:00:00Z');

async function driver({ actions }: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const n = ++historyCount, cookie = await login();
  const ok = async (method: string, path: string, body?: unknown) => {
    const res = await apiJson(cookie, method, `/blyg/api${path}`, body);
    if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(res.json)}`);
    return res.json;
  };
  const deferred: Promise<unknown>[] = [];
  const context: OperationContext = { env, url: 'https://studio.example/blyg/', access: null, extensions: [], defer: p => { deferred.push(p.catch(() => {})); } };
  try {
    // Earlier histories' threads must not take part in this history's runs.
    const left = await env.DB.prepare("SELECT id FROM items WHERE kind = 'thread' AND status = 'public'").all<{ id: string }>();
    for (const { id } of left.results) await ok('POST', `/items/${id}/withdraw`, {});
    const origins = { A: `https://a${n}.example/`, B: `https://b${n}.example/` };
    const subs = { A: await createSubscription(env.DB, { kind: 'blyg', origin: origins.A, feedUrl: `${origins.A}feed.xml`, title: 'A' }), B: await createSubscription(env.DB, { kind: 'blyg', origin: origins.B, feedUrl: `${origins.B}feed.xml`, title: 'B' }) };
    const ids: string[] = [], state = fresh(), threads: (string | null)[] = [null, null, null, null], runs: RunView[] = [];
    for (const s of SOURCES) {
      const origin = originOf(s);
      if (!origin) { const id = (await ok('POST', '/items', { contentMd: sourceText(1, true) })).id as string; await ok('POST', `/items/${id}/publish`, {}); ids.push(id); continue; }
      const id = `${String(n).padStart(23, '0')}rr${s}`; ids.push(id);
      await env.DB.prepare("INSERT INTO imported_items (subscription_id, remote_id, kind, state, version, observed_at, content_md, content_html, l0) VALUES (?, ?, 'fragment', 'current', 1, '2026-01-01T00:00:00Z', ?, ?, 0)")
        .bind(subs[origin as 'A' | 'B'].id, id, sourceText(1, true), `<p>${sourceText(1, true)}</p>`).run();
    }
    const subOf = (s: Source) => subs[originOf(s) as 'A' | 'B'].id;
    const threadText = (k: number, quotes: Quote[], edits: number) => [...quotes.map(q => q.partial ? `![[${ids[q.source]}]]\n> Drop.` : `![[${ids[q.source]}]]`), `Comment ${k} e${edits}.`].join('\n\n');
    /** The history's clock: the live version of a thread published at plan time `at`. */
    const stamp = async (k: number) => {
      const t = state.threads[k]!;
      await env.DB.prepare("UPDATE versions SET published_at = ? WHERE item_id = ? AND version = (SELECT version FROM items WHERE id = ?)").bind(new Date(T0 + t.at * 60_000).toISOString(), threads[k], threads[k]).run();
    };
    let runIndex = 0;
    const sourceName = new Map<string, string>(ids.map((id, s) => [id, `source ${s}`] as const));
    for (const action of actions) {
      switch (action.op) {
        case 'publish thread': {
          const id = (await ok('POST', '/items', { kind: 'thread', contentMd: threadText(action.thread, action.quotes, 0) })).id as string;
          await ok('POST', `/items/${id}/publish`, {}); threads[action.thread] = id; break;
        }
        case 'edit thread': { const t = state.threads[action.thread]!; await ok('PATCH', `/items/${threads[action.thread]}`, { contentMd: threadText(action.thread, t.quotes, t.edits + 1) }); break; }
        case 'publish edits': await ok('POST', `/items/${threads[action.thread]}/publish`, {}); break;
        case 'withdraw thread': await ok('POST', `/items/${threads[action.thread]}/withdraw`, {}); break;
        case 'republish own': {
          const id = ids[action.source];
          await ok('PATCH', `/items/${id}`, { contentMd: sourceText(state.sources[action.source].version + 1, action.keep) });
          await ok('POST', `/items/${id}/publish`, {}); break;
        }
        case 'withdraw own': await ok('POST', `/items/${ids[action.source]}/withdraw`, {}); break;
        case 'import version': {
          const text = sourceText(state.sources[action.source].version + 1, action.keep);
          await env.DB.prepare("UPDATE imported_items SET version = version + 1, content_md = ?, content_html = ? WHERE subscription_id = ? AND remote_id = ?").bind(text, `<p>${text}</p>`, subOf(action.source), ids[action.source]).run(); break;
        }
        case 'import withdrawal':
          // A retained tombstone keeps its pinned v1's bytes (0.2 §13.4).
          await env.DB.prepare("UPDATE imported_items SET state = 'tombstone', version = version + 1, pinned_version_retained = ?, content_md = ?, content_html = ? WHERE subscription_id = ? AND remote_id = ?")
            .bind(action.retain ? 1 : null, action.retain ? sourceText(1, true) : '', action.retain ? `<p>${sourceText(1, true)}</p>` : '', subOf(action.source), ids[action.source]).run(); break;
        case 'run': {
          const before = new Map<number, number>();
          for (const [k, id] of threads.entries()) if (id) before.set(k, (await env.DB.prepare("SELECT version FROM items WHERE id = ?").bind(id).first<{ version: number }>())!.version);
          // A mention is re-sent when its row's target version changes (§15.2); a republish restamps every row's version.
          const targetBefore = new Map((await env.DB.prepare("SELECT item_id || ' ' || target AS k, target_version FROM mentions_out").all<{ k: string; target_version: number | null }>()).results.map(r => [r.k, r.target_version] as const));
          const production = refreshRepublisher(context), interrupted = action.interrupt === null ? null : threads[action.interrupt];
          const republish: Republish = async (item, note) => {
            if (item.id === interrupted) { const t = state.threads[action.interrupt!]!; await ok('PATCH', `/items/${item.id}`, { contentMd: threadText(action.interrupt!, t.quotes, t.edits + 1) }); }
            return production(item, note);
          };
          const record = await runQuoteRefresh(env.DB, { trigger: 'manual', limit: action.limit, mentionCap: action.cap, now: () => new Date(), ...(action.only === undefined ? {} : { threads: [threads[action.only]!] }) }, republish);
          const stored = (await listRefreshRuns(env.DB, 1))[0];
          await Promise.all(deferred.splice(0));
          const name = new Map<string, string>(threads.flatMap((id, k) => id ? [[id, `thread ${k}`] as const] : []));
          const republished: number[] = [], mentions: Record<string, number> = {};
          for (const [k, id] of threads.entries()) {
            if (!id) continue;
            const now = (await env.DB.prepare("SELECT version FROM items WHERE id = ?").bind(id).first<{ version: number }>())!.version;
            if (now === before.get(k)) continue;
            republished.push(k);
            const rows = await env.DB.prepare("SELECT target, target_version FROM mentions_out WHERE item_id = ? AND version = ?").bind(id, now).all<{ target: string; target_version: number | null }>();
            for (const { target, target_version } of rows.results) { if (targetBefore.has(`${id} ${target}`) && targetBefore.get(`${id} ${target}`) === target_version) continue; const o = target.startsWith(origins.A) ? 'A' : target.startsWith(origins.B) ? 'B' : 'other'; mentions[o] = (mentions[o] ?? 0) + 1; }
          }
          observe(`run ${runIndex} record`, viewOf(record, name, sourceName, origins));
          // The stored run is the returned one, every field: ids and times included, compared as a relation.
          observe(`run ${runIndex} stored`, canonical(stored) === canonical(record));
          observe(`run ${runIndex} republished`, republished.map(k => `thread ${k}`));
          observe(`run ${runIndex} mentions`, mentions);
          runIndex++;
          apply(state, action, runs);
          // What the run republished takes the history's clock, so later runs order by the plan.
          for (const k of republished) await stamp(k);
          continue;
        }
      }
      apply(state, action, runs);
      if (action.op === 'publish thread' || action.op === 'publish edits') await stamp(action.thread);
    }
    const views: Record<string, VersionView[]> = {};
    for (const [k, id] of threads.entries()) {
      if (!id) continue;
      const rows = await env.DB.prepare("SELECT note, note_generated, transclusions, content_hash FROM versions WHERE item_id = ? AND content_hash IS NOT NULL AND transclusions IS NOT NULL ORDER BY version").bind(id).all<{ note: string | null; note_generated: number; transclusions: string; content_hash: string }>();
      views[`thread ${k}`] = rows.results.map((r, i) => ({
        note: r.note, generated: r.note_generated === 1,
        quotes: (JSON.parse(r.transclusions) as { id: string; version: number }[]).map(e => `${sourceName.get(e.id) ?? e.id}@v${e.version}`),
        hashChanged: i === 0 || rows.results[i - 1].content_hash !== r.content_hash,
      }));
    }
    observe('thread versions', views);
  } catch (error) { observe('operation error', error instanceof Error ? error.message : String(error)); }
}

/** A record as JSON with its keys sorted, so two records with the same fields compare equal. */
const canonical = (value: unknown): string => JSON.stringify(value, (_k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => x < y ? -1 : 1)) : v);

/** A run's record, named by role. */
function viewOf(record: RefreshRun, name: Map<string, string>, sourceName: Map<string, string>, origins: { A: string; B: string }) {
  const from = (origin?: string) => origin === undefined ? '' : ` from ${origin === origins.A ? 'A' : origin === origins.B ? 'B' : origin}`;
  return {
    threads: record.threads, quotes: record.quotes, flags: record.flags,
    skipped: record.skipped.map(s => ({ thread: name.get(s.thread) ?? s.thread, reason: s.reason, ...(s.quotes ? { quotes: s.quotes.map(q => `${sourceName.get(q.id) ?? q.id}: ${q.class}${from(q.origin)}`) } : {}) })),
    deferred: record.deferred.map(id => name.get(id) ?? id),
    errors: record.errors.map(e => name.get(e.thread) ?? e.thread),
  };
}

// ---- Check -----------------------------------------------------------------
const PICKS = 'picks', SAME = 'same as a manual refresh', NEVER = 'never forced', RECORD = 'the record is the truth', BOUND = 'mention bound';
const value = (trace: readonly Observation[], checkpoint: string) => trace.find(o => o.checkpoint === checkpoint)?.value;

function check(_plan: Plan, trace: readonly Observation[], expected: Expected) {
  const error = value(trace, 'operation error');
  if (error !== undefined) return violation('operation error', `the history could not be built: ${String(error)}`, PICKS);
  for (const [i, run] of expected.runs.entries()) {
    const republished = value(trace, `run ${i} republished`) as string[];
    const record = value(trace, `run ${i} record`) as ReturnType<typeof viewOf>;
    const skippedNames = new Set(run.skipped.map(s => s.thread));
    const forced = republished.filter(t => skippedNames.has(t));
    const never = differs(`run ${i} republished`, NEVER, forced, [], 'a skipped thread was republished');
    if (never) return never;
    const picks = differs(`run ${i} republished`, PICKS, republished, [...run.republished].sort());
    if (picks) return picks;
    const skipped = differs(`run ${i} record`, NEVER, record.skipped, run.skipped);
    if (skipped) return skipped;
    const counts = differs(`run ${i} record`, RECORD, { threads: record.threads, quotes: record.quotes, flags: record.flags, deferred: record.deferred, errors: record.errors }, { threads: run.threads, quotes: run.quotes, flags: run.flags, deferred: run.deferred, errors: run.errors });
    if (counts) return counts;
    const stored = differs(`run ${i} stored`, RECORD, value(trace, `run ${i} stored`), true, 'the stored run differs from the one returned');
    if (stored) return stored;
    const mentions = value(trace, `run ${i} mentions`) as Record<string, number>;
    const over = Object.entries(mentions).filter(([, n]) => n > (_plan.actions.filter(a => a.op === 'run')[i] as { cap: number }).cap);
    const bound = differs(`run ${i} mentions`, BOUND, over, [], 'an origin was sent more mentions than the cap');
    if (bound) return bound;
    const sent = differs(`run ${i} mentions`, BOUND, mentions, run.mentions);
    if (sent) return sent;
  }
  return differs('thread versions', SAME, value(trace, 'thread versions'), expected.threads) ?? pass;
}

// ---- Reach -----------------------------------------------------------------
const STATES = ['retained pin re-baked', 'at the cap exactly', 'republish interrupted', 'blocked import', 'republished by a run', 'two threads in one run', 'limit reached', 'deferred by the cap', 'origin closed for a fitting thread', 'skipped for edits', 'blocked by a withdrawn source', 'blocked by a dropped passage', 'second run picks up', 'own and imported refreshed together', 'one thread refreshed alone', 'a run for one thread leaves the rest'];
function reached(_plan: Plan, _trace: readonly Observation[], expected: Expected) {
  const out = new Set<string>();
  const plan = _plan.actions.filter(a => a.op === 'run') as { limit: number; cap: number; only?: number }[];
  for (const [i, run] of expected.runs.entries()) {
    if (Object.values(run.mentions).some(n => n === plan[i].cap)) out.add('at the cap exactly');
    if (run.errors.length) out.add('republish interrupted');
    if (run.skipped.some(s => s.quotes?.some(q => q.includes(' from ')))) out.add('blocked import');
    if (run.republished.length) out.add('republished by a run');
    if (run.republished.length >= 2) out.add('two threads in one run');
    if (run.threads === plan[i].limit) out.add('limit reached');
    if (run.deferred.length) out.add('deferred by the cap');
    if (run.deferred.length >= 2) out.add('origin closed for a fitting thread');
    if (run.skipped.some(s => s.reason === 'unpublished edits')) out.add('skipped for edits');
    if (run.skipped.some(s => s.quotes?.some(q => q.includes('source-withdrawn')))) out.add('blocked by a withdrawn source');
    if (run.skipped.some(s => s.quotes?.some(q => q.includes('passage-removed')))) out.add('blocked by a dropped passage');
    if (i > 0 && run.republished.length) out.add('second run picks up');
    if (plan[i].only !== undefined && run.republished.length) out.add('one thread refreshed alone');
    if (plan[i].only !== undefined && expected.runs.slice(i + 1).some(r => r.republished.some(t => t !== `thread ${plan[i].only}`))) out.add('a run for one thread leaves the rest');
  }
  for (const versions of Object.values(expected.threads)) for (const [j, v] of versions.entries()) {
    if (v.generated && v.quotes.length >= 2) out.add('own and imported refreshed together');
    if (v.generated && j > 0 && v.quotes.some((q, n) => q.endsWith('@v1') && versions[j - 1].quotes[n] !== q)) out.add('retained pin re-baked');
  }
  return out;
}

// ---- Constructed histories -------------------------------------------------
// op 0 publish (b: source bitmask), 1 new source version (flag: keep passage), 4 edit, 5 publish edits, 3 withdraw source, 7 run (b%3+1 limit, a%2+1 cap), 9 run for thread a alone.
const I = (op: number, a: number, b: number, flag: boolean): Instruction => ({ op, a, b, flag });
const RUN = (limit: number, cap: number) => I(7, cap - 1, limit - 1, false);
const constructed = [
  { name: 'one own and one imported quote refreshed', enters: ['republished by a run', 'own and imported refreshed together'], build: () => [I(0, 0, 5, false), I(1, 0, 0, true), I(1, 0, 2, true), RUN(1, 2)] },
  { name: 'limit of one over two stale threads, then a second run', enters: ['republished by a run', 'limit reached', 'second run picks up'], build: () => [I(0, 0, 1, false), I(0, 1, 2, false), I(1, 0, 0, true), I(1, 0, 1, true), RUN(1, 1), RUN(1, 1)] },
  { name: 'two threads under a limit of three', enters: ['two threads in one run'], build: () => [I(0, 0, 1, false), I(0, 1, 2, false), I(1, 0, 0, true), I(1, 0, 1, true), RUN(3, 1)] },
  { name: 'cap of one: the second thread on origin A waits, and so does the third', enters: ['deferred by the cap', 'origin closed for a fitting thread'], build: () => [I(0, 0, 12, false), I(0, 1, 4, false), I(0, 2, 8, false), I(1, 0, 2, true), I(1, 0, 3, true), RUN(3, 1)] },
  { name: 'edited thread skipped', enters: ['skipped for edits'], build: () => [I(0, 0, 1, false), I(4, 0, 1, false), I(1, 0, 0, true), RUN(1, 1)] },
  // Source 2 moves to v2, the thread bakes it, then the origin withdraws it keeping v1: the run re-bakes v1 and re-sends its mention.
  { name: 'withdrawn with v1 retained', enters: ['retained pin re-baked', 'republished by a run'], build: () => [I(1, 0, 2, true), I(0, 0, 4, false), I(3, 0, 17, true), RUN(1, 2)] },
  { name: 'two threads on one origin, cap of one', enters: ['deferred by the cap', 'at the cap exactly'], build: () => [I(0, 0, 4, false), I(0, 1, 8, false), I(1, 0, 2, true), I(1, 0, 3, true), RUN(2, 1)] },
  { name: 'one quote each on two origins, cap of one', enters: ['at the cap exactly', 'two threads in one run'], build: () => [I(0, 0, 4, false), I(0, 1, 16, false), I(1, 0, 2, true), I(1, 0, 4, true), RUN(2, 1)] },
  { name: 'edited while the run republishes it', enters: ['republish interrupted', 'skipped for edits'], build: () => [I(0, 0, 1, false), I(1, 0, 0, true), I(8, 0, 0, false), RUN(1, 1)] },
  { name: 'imported source withdrawn', enters: ['blocked import', 'blocked by a withdrawn source'], build: () => [I(0, 0, 4, false), I(3, 0, 2, true), RUN(1, 1)] },
  // Two stale threads; a run for the newer one republishes it alone, and the next whole run takes the older.
  { name: 'a run for one thread, then a whole run', enters: ['one thread refreshed alone', 'a run for one thread leaves the rest', 'second run picks up'], build: () => [I(0, 0, 1, false), I(0, 1, 2, false), I(1, 0, 0, true), I(1, 0, 1, true), I(9, 1, 2, false), RUN(3, 2)] },
  { name: 'source withdrawn and passage dropped', enters: ['blocked by a withdrawn source', 'blocked by a dropped passage'], build: () => [I(0, 0, 1, true), I(0, 1, 2, false), I(1, 0, 0, false), I(3, 0, 1, true), RUN(2, 1)] },
];

oracleProperty({
  id: 'refresh-run',
  owns: ['src/quote-refresh.ts#runQuoteRefresh', 'src/quote-refresh.ts#listRefreshRuns', 'src/api.ts#refreshRepublisher', 'src/blockers.ts#blockerClass'],
  law: {
    statement: 'For every history of own and imported source versions and withdrawals, thread publishes, edits and withdrawals, and runs with a limit and a mention cap, over every thread or one named thread: each run republishes exactly the eligible threads (of those it was given) it reaches oldest live version first until the limit, passing over threads deferred by the cap (picks); every version it publishes keeps the content_hash, bakes its re-baked quotes (newer versions, and retained pins of withdrawn sources) at the version held now and carries the generated note "Quotes refreshed: k" (same as a manual refresh); no skipped thread is republished and the record lists each skipped thread once, blocked ones with each blocking quote\'s class (never forced); the record\'s counts, deferred list and errors equal what the run did, and the stored run equals the returned one (the record is the truth); and no origin is queued more than the cap\'s mentions (mention bound).',
    authority: 'blygger-spec docs/quote-refresh-plan.md §3.2, §3.4, §8.7, §9.1, §9.6; decision #121 with Fable\'s amendment (no flag state in the note); Decision by Venkat Rao (GitHub vgururao), 2026-12-07: laws 1–4 and 6, order by live version, flags not judged until the decision model is built; retained pins re-baked, counted and flagged as §8.7 says.',
    limits: 'Database-only: no quote behind its origin. The two-second spacing between a run\'s publishes is wall-clock and is checked by the e2e run and the first live run. Flags are counted here; their contents are the editorial queue oracle\'s. Two own fragments, three imported items on two origins, four threads, twelve instructions; limits 1–3, caps 1–2.',
  },
  histories: { arbitrary: histories, runs: 6, fixedSeeds: [20261207], states: STATES, constructed },
  resolve, model, driver, reached, check, timeout: 90_000,
  calibrations: [
    { name: 'a run republishes one thread fewer', law: PICKS, history: { constructed: 'two threads under a limit of three' }, corrupt: trace => trace.map(o => o.checkpoint === 'run 0 republished' ? { ...o, value: (o.value as string[]).slice(1) } : o) },
    { name: 'a refresh without the generated mark', law: SAME, history: { constructed: 'one own and one imported quote refreshed' }, corrupt: trace => trace.map(o => o.checkpoint === 'thread versions' ? { ...o, value: Object.fromEntries(Object.entries(o.value as Record<string, VersionView[]>).map(([k, vs]) => [k, vs.map(v => ({ ...v, generated: false }))])) } : o) },
    { name: 'an edited thread republished', law: NEVER, history: { constructed: 'edited thread skipped' }, corrupt: trace => trace.map(o => o.checkpoint === 'run 0 republished' ? { ...o, value: ['thread 0'] } : o) },
    { name: 'a quote counted twice', law: RECORD, history: { constructed: 'one own and one imported quote refreshed' }, corrupt: trace => trace.map(o => o.checkpoint === 'run 0 record' ? { ...o, value: { ...(o.value as object), quotes: 3 } } : o) },
    { name: 'two mentions to an origin capped at one', law: BOUND, history: { constructed: 'cap of one: the second thread on origin A waits, and so does the third' }, corrupt: trace => trace.map(o => o.checkpoint === 'run 0 mentions' ? { ...o, value: { A: 2 } } : o) },
  ],
});
