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
 * One plan per publication (Kyle Mathews's review of #228): the cap counts the
 * distinct targets a publication re-sends to, not its quotes, so twenty-one
 * quotes of one item owe one mention; an import that advances between the
 * run's plan and its publish makes the run plan the thread again, so the cap,
 * the counts and the flags describe what was committed; a retained pin without
 * the quoted passage blocks the thread and puts it on the editorial queue. The
 * driver records the order of commits as they happen, before it restamps any
 * clock, and threads may share a publication time, ties going to creation
 * order whatever order a run was given them in.
 *
 * Limits: database-only, so a quote whose origin is ahead of our import is not
 * generated. The two-second spacing of a run's publishes is not checked here
 * (open: see the #228 thread). Flags are counted, not read: their contents are
 * the editorial queue oracle's.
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
const instruction = fc.record({ op: fc.integer({ min: 0, max: 12 }), a: fc.nat(3), b: fc.integer({ min: 0, max: 63 }), flag: fc.boolean() });
const histories = fc.array(instruction, { minLength: 1, maxLength: 12 });

type Source = 0 | 1 | 2 | 3 | 4 | 5; // 0, 1 own fragments; 2, 3, 5 imported from origin A; 4 imported from origin B
const SOURCES: Source[] = [0, 1, 2, 3, 4, 5];
const IMPORTS: Source[] = [2, 3, 4, 5];
const originOf = (s: Source) => s < 2 ? null : s === 4 ? 'B' : 'A';
const CAPS = [1, 2, 20] as const;
type Quote = { source: Source; partial: boolean };
type Action =
  | { op: 'publish thread'; thread: number; quotes: Quote[]; sameTime: boolean }
  | { op: 'edit thread'; thread: number }
  | { op: 'publish edits'; thread: number }
  | { op: 'withdraw thread'; thread: number }
  | { op: 'republish own'; source: Source; keep: boolean }
  | { op: 'withdraw own'; source: Source }
  | { op: 'import version'; source: Source; keep: boolean }
  | { op: 'import withdrawal'; source: Source; pin: number | null }
  | { op: 'run'; limit: number; cap: number; interrupt: number | null; only?: number[]; advance?: { thread: number; source: Source } };
type Plan = { actions: Action[] };

// ---- Model -----------------------------------------------------------------
// Everything below is predicted from the plan alone.
/** `passages[v]`: whether version v holds the passage ("Drop."); `pin`: the version a withdrawn import retains. */
type SourceState = { version: number; passages: boolean[]; gone: boolean; pin: number | null };
type ThreadState = { quotes: Quote[]; baked: number[]; dirty: boolean; withdrawn: boolean; at: number; created: number; versions: VersionView[]; edits: number };
type VersionView = { note: string | null; generated: boolean; quotes: string[]; hashChanged: boolean };
type State = { sources: SourceState[]; threads: (ThreadState | null)[]; clock: number; created: number; blocked: Set<number> };
const fresh = (): State => ({ sources: SOURCES.map(() => ({ version: 1, passages: [true, true], gone: false, pin: null })), threads: [null, null, null, null], clock: 0, created: 0, blocked: new Set() });

type QuoteStatus = 'current' | 'refreshable' | 'retained' | 'source-withdrawn' | 'passage-removed';
/** The version a republish would bake: an import withdrawn with a pin retained resolves to that pin (§13.4). */
const held = (s: SourceState) => s.gone && s.pin !== null ? s.pin : s.version;
/** A run re-bakes these (plan §8.7): a newer version, or a withdrawn source's retained pin. */
const REBAKED: readonly QuoteStatus[] = ['refreshable', 'retained'];
/** A quote against what a republish would bake now (§10.2): withdrawn or gone blocks, a dropped passage blocks, a newer version is refreshable, a retained pin is re-baked. */
function status(state: State, q: Quote, baked: number): QuoteStatus {
  const s = state.sources[q.source];
  if (s.gone && s.pin === null) return 'source-withdrawn';
  const h = held(s);
  if (h === baked) return 'current';
  // A republish re-checks a partial quote against whatever it would bake, a retained pin included.
  const missing = q.partial && !s.passages[h];
  // An older retained pin is a withdrawal; without the passage it blocks as one (class source-withdrawn).
  if (s.gone && h < baked) return missing ? 'source-withdrawn' : 'retained';
  return missing ? 'passage-removed' : 'refreshable';
}
const quoteName = (q: Quote, version: number) => `source ${q.source}@v${version}`;
const quotable = (state: State, q: Quote) => { const s = state.sources[q.source]; return (!s.gone || s.pin !== null) && (!q.partial || s.passages[held(s)]); };
function bake(state: State, t: ThreadState, note: string | null, generated: boolean, hashChanged: boolean, sameTime = false) {
  t.baked = t.quotes.map(q => held(state.sources[q.source]));
  t.versions.push({ note, generated, quotes: t.quotes.map((q, i) => quoteName(q, t.baked[i])), hashChanged });
  t.at = sameTime ? state.clock : ++state.clock;
}

type RunView = {
  threads: number; quotes: number; flags: number; skipped: { thread: string; reason: string; quotes?: string[] }[]; deferred: string[]; errors: string[];
  republished: string[]; commits: string[]; mentions: Record<string, Record<string, number>>; blocked: string[];
};
function run(state: State, limit: number, cap: number, interrupt: number | null, only?: number[], advance?: { thread: number; source: Source }): RunView {
  const view: RunView = { threads: 0, quotes: 0, flags: 0, skipped: [], deferred: [], errors: [], republished: [], commits: [], mentions: {}, blocked: [] };
  // A run for named threads considers those alone, in run order whatever order it was given them in.
  const order = state.threads.map((t, k) => ({ t, k })).filter(({ t, k }) => t && !t.withdrawn && (only === undefined || only.includes(k))).sort((x, y) => x.t!.at - y.t!.at || x.t!.created - y.t!.created);
  const sent: Record<string, number> = {}, closed = new Set<string>();
  let advanced = false;
  for (const { t, k } of order) {
    for (;;) {
      const statuses = t!.quotes.map((q, i) => status(state, q, t!.baked[i]));
      const blocking = t!.quotes.flatMap((q, i) => statuses[i] === 'source-withdrawn' || statuses[i] === 'passage-removed' ? [`source ${q.source}: ${statuses[i]}${originOf(q.source) ? ` from ${originOf(q.source)}` : ''}`] : []);
      const stale = statuses.filter(s => REBAKED.includes(s)).length;
      if (blocking.length) {
        view.skipped.push({ thread: `thread ${k}`, reason: 'blocked', quotes: blocking });
        // One open entry per thread: a thread already waiting is not queued again.
        if (!state.blocked.has(k)) { state.blocked.add(k); view.blocked.push(`thread ${k}`); }
        break;
      }
      if (!stale) break;
      if (t!.dirty) { view.skipped.push({ thread: `thread ${k}`, reason: 'unpublished edits' }); break; }
      if (view.threads === limit) break;
      // One mention per distinct target: repeated quotes of one item owe one.
      const targets: Record<string, Set<Source>> = {};
      t!.quotes.forEach((q, i) => { const o = originOf(q.source); if (o && REBAKED.includes(statuses[i])) (targets[o] ??= new Set()).add(q.source); });
      if (Object.keys(targets).some(o => closed.has(o) || (sent[o] ?? 0) + targets[o].size > cap)) {
        for (const o of Object.keys(targets)) closed.add(o);
        view.deferred.push(`thread ${k}`); break;
      }
      // The owner edits the thread while the run is at it: its republish fails on the revision, and the edit stays.
      if (k === interrupt) { t!.dirty = true; t!.edits++; view.errors.push(`thread ${k}`); break; }
      // An import advances between the plan and the publish: a thread that quotes it is planned again.
      if (advance && advance.thread === k && !advanced) {
        advanced = true;
        const s = state.sources[advance.source]; s.version++; s.passages[s.version] = s.passages[s.version - 1];
        if (t!.quotes.some(q => q.source === advance.source)) continue;
      }
      for (const [o, ids] of Object.entries(targets)) sent[o] = (sent[o] ?? 0) + ids.size;
      view.threads++; view.quotes += stale; view.flags += stale; view.republished.push(`thread ${k}`); view.commits.push(`thread ${k}`);
      const per = Object.fromEntries(Object.entries(targets).map(([o, ids]) => [o, ids.size]));
      if (Object.keys(per).length) view.mentions[`thread ${k}`] = per;
      state.blocked.delete(k);
      bake(state, t!, `Quotes refreshed: ${stale}`, true, false);
      break;
    }
  }
  return view;
}

type Expected = { runs: RunView[]; threads: Record<string, VersionView[]> };
function apply(state: State, action: Action, runs: RunView[]): void {
  switch (action.op) {
    case 'publish thread': { const t: ThreadState = { quotes: action.quotes, baked: [], dirty: false, withdrawn: false, at: 0, created: ++state.created, versions: [], edits: 0 }; state.threads[action.thread] = t; bake(state, t, null, false, true, action.sameTime); break; }
    case 'edit thread': state.threads[action.thread]!.dirty = true; state.threads[action.thread]!.edits++; break;
    case 'publish edits': { const t = state.threads[action.thread]!; t.dirty = false; state.blocked.delete(action.thread); bake(state, t, null, false, true); break; }
    case 'withdraw thread': state.threads[action.thread]!.withdrawn = true; state.blocked.delete(action.thread); break;
    case 'republish own': case 'import version': { const s = state.sources[action.source]; s.version++; s.passages[s.version] = action.keep; break; }
    case 'withdraw own': state.sources[action.source].gone = true; break;
    case 'import withdrawal': { const s = state.sources[action.source]; s.version++; s.passages[s.version] = false; s.gone = true; s.pin = action.pin; break; }
    case 'run': runs.push(run(state, action.limit, action.cap, action.interrupt, action.only, action.advance)); break;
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
  const source = SOURCES[ins.b % 6], own = source < 2, live = t && !t.withdrawn, s = state.sources[source];
  const publish = (quotes: Quote[], sameTime: boolean): Action | null => {
    const ok = quotes.filter(q => quotable(state, q));
    return !t && ok.length ? { op: 'publish thread', thread, quotes: ok, sameTime: sameTime && state.created > 0 } : null;
  };
  switch (ins.op) {
    case 0: return publish(SOURCES.filter(x => ins.b & (1 << x)).map(x => ({ source: x, partial: ins.flag && x % 2 === 0 })), false);
    case 1: return !s.gone ? (own ? { op: 'republish own', source, keep: ins.flag } : { op: 'import version', source, keep: ins.flag }) : null;
    case 2: return !s.gone ? (own ? { op: 'republish own', source, keep: true } : { op: 'import version', source, keep: true }) : null;
    case 3: {
      if (s.gone || !ins.flag) return null;
      if (own) return { op: 'withdraw own', source };
      // (b >> 3) % 3: no pin, the v1 pin, or the version before the current one.
      const pick = (ins.b >> 3) % 3, pin = pick === 0 ? null : pick === 1 ? 1 : Math.max(1, s.version - 1);
      return { op: 'import withdrawal', source, pin };
    }
    case 4: return live ? { op: 'edit thread', thread } : null;
    case 5: return live && t.dirty && t.quotes.every(q => quotable(state, q)) ? { op: 'publish edits', thread } : null;
    case 6: return live && ins.flag ? { op: 'withdraw thread', thread } : null;
    case 7: return { op: 'run', limit: 1 + (ins.b % 3), cap: CAPS[ins.a % 3], interrupt: null };
    case 8: return live ? { op: 'run', limit: 1 + (ins.b % 3), cap: 2, interrupt: thread } : null;
    case 9: {
      // Named threads (bitmask), in an order the flag can reverse.
      const named = [0, 1, 2, 3].filter(k => state.threads[k] && ins.b & (1 << k));
      return named.length ? { op: 'run', limit: 3, cap: CAPS[(ins.b >> 4) % 3], interrupt: null, only: ins.flag ? named.reverse() : named } : null;
    }
    // One imported item quoted 2, 20 or 21 times.
    case 10: return publish(Array.from({ length: [2, 20, 21][(ins.b >> 2) % 3] }, () => ({ source: IMPORTS[ins.b % 4], partial: false })), ins.flag);
    case 11: {
      const moved = IMPORTS[ins.b % 4];
      return live && !state.sources[moved].gone ? { op: 'run', limit: 3, cap: CAPS[(ins.b >> 2) % 3], interrupt: null, advance: { thread, source: moved } } : null;
    }
    case 12: return publish(SOURCES.filter(x => ins.b & (1 << x)).map(x => ({ source: x, partial: false })), true);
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
/** A fixture step that did not complete: not evidence about the run. */
class FixtureError extends Error {}
const T0 = Date.parse('2026-01-01T00:00:00Z');

async function driver({ actions }: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const n = ++historyCount, cookie = await login();
  const ok = async (method: string, path: string, body?: unknown) => {
    const res = await apiJson(cookie, method, `/blyg/api${path}`, body);
    if (res.status >= 300) throw new FixtureError(`${method} ${path}: ${res.status} ${JSON.stringify(res.json)}`);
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
        case 'import withdrawal': {
          // A retained tombstone keeps its pinned version's bytes (0.2 §13.4).
          const keep = action.pin === null ? '' : sourceText(action.pin, state.sources[action.source].passages[action.pin]);
          await env.DB.prepare("UPDATE imported_items SET state = 'tombstone', version = version + 1, pinned_version_retained = ?, content_md = ?, content_html = ? WHERE subscription_id = ? AND remote_id = ?")
            .bind(action.pin, keep, keep ? `<p>${keep}</p>` : '', subOf(action.source), ids[action.source]).run(); break;
        }
        case 'run': {
          const before = new Map<number, number>();
          for (const [k, id] of threads.entries()) if (id) before.set(k, (await env.DB.prepare("SELECT version FROM items WHERE id = ?").bind(id).first<{ version: number }>())!.version);
          // A mention is re-sent when its row's target version changes (§15.2); a republish restamps every row's version.
          const targetBefore = new Map((await env.DB.prepare("SELECT item_id || ' ' || target AS k, target_version FROM mentions_out").all<{ k: string; target_version: number | null }>()).results.map(r => [r.k, r.target_version] as const));
          const production = refreshRepublisher(context), interrupted = action.interrupt === null ? null : threads[action.interrupt];
          const advanceAt = action.advance ? threads[action.advance.thread] : null;
          let advanced = false;
          const commits: string[] = [];
          const republish: Republish = async (item, note, expect) => {
            if (item.id === interrupted) { const t = state.threads[action.interrupt!]!; await ok('PATCH', `/items/${item.id}`, { contentMd: threadText(action.interrupt!, t.quotes, t.edits + 1) }); }
            if (item.id === advanceAt && !advanced) {
              // The import moves after the run planned this publication and before it commits.
              advanced = true;
              const s = state.sources[action.advance!.source], text = sourceText(s.version + 1, s.passages[s.version]);
              await env.DB.prepare('UPDATE imported_items SET version = version + 1, content_md = ?, content_html = ? WHERE subscription_id = ? AND remote_id = ?').bind(text, `<p>${text}</p>`, subOf(action.advance!.source), ids[action.advance!.source]).run();
            }
            const outcome = await production(item, note, expect);
            // The commit order, as it happens: before the driver restamps any clock.
            if (outcome.ok) commits.push(item.id);
            return outcome;
          };
          const record = await runQuoteRefresh(env.DB, { trigger: 'manual', limit: action.limit, mentionCap: action.cap, now: () => new Date(), ...(action.only === undefined ? {} : { threads: action.only.map(k => threads[k]!) }) }, republish);
          const stored = (await listRefreshRuns(env.DB, 1))[0];
          await Promise.all(deferred.splice(0));
          const name = new Map<string, string>(threads.flatMap((id, k) => id ? [[id, `thread ${k}`] as const] : []));
          const republished: number[] = [], mentions: Record<string, Record<string, number>> = {};
          for (const [k, id] of threads.entries()) {
            if (!id) continue;
            const now = (await env.DB.prepare("SELECT version FROM items WHERE id = ?").bind(id).first<{ version: number }>())!.version;
            if (now === before.get(k)) continue;
            republished.push(k);
            // Newly queued or requeued targets of this publication, by origin.
            const rows = await env.DB.prepare("SELECT target, target_version FROM mentions_out WHERE item_id = ? AND version = ?").bind(id, now).all<{ target: string; target_version: number | null }>();
            for (const { target, target_version } of rows.results) {
              if (targetBefore.has(`${id} ${target}`) && targetBefore.get(`${id} ${target}`) === target_version) continue;
              const o = target.startsWith(origins.A) ? 'A' : target.startsWith(origins.B) ? 'B' : 'other';
              (mentions[`thread ${k}`] ??= {})[o] = (mentions[`thread ${k}`]?.[o] ?? 0) + 1;
            }
          }
          const blocked = (await env.DB.prepare("SELECT thread_id FROM editorial_queue WHERE run_id = ? AND kind = 'blocked'").bind(record.id).all<{ thread_id: string }>()).results.map(r => name.get(r.thread_id) ?? r.thread_id).sort();
          observe(`run ${runIndex} record`, viewOf(record, name, sourceName, origins));
          observe(`run ${runIndex} commits`, commits.map(id => name.get(id) ?? id));
          observe(`run ${runIndex} blocked entries`, blocked);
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
  } catch (error) { observe(error instanceof FixtureError ? 'fixture error' : 'runtime error', error instanceof Error ? error.message : String(error)); }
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
    // A recorded error names its thread and says why.
    errors: record.errors.map(e => (name.get(e.thread) ?? e.thread) + (e.error ? '' : ' (no reason given)')),
  };
}

// ---- Check -----------------------------------------------------------------
const PICKS = 'picks', SAME = 'same as a manual refresh', NEVER = 'never forced', RECORD = 'the record is the truth', BOUND = 'mention bound', FIXTURE = 'fixture';
const value = (trace: readonly Observation[], checkpoint: string) => trace.find(o => o.checkpoint === checkpoint)?.value;

function check(_plan: Plan, trace: readonly Observation[], expected: Expected) {
  const fixture = value(trace, 'fixture error');
  if (fixture !== undefined) return violation('fixture error', `the history could not be built: ${String(fixture)}`, FIXTURE);
  const runtime = value(trace, 'runtime error');
  if (runtime !== undefined) return violation('runtime error', `production threw: ${String(runtime)}`, RECORD);
  for (const [i, run] of expected.runs.entries()) {
    const republished = value(trace, `run ${i} republished`) as string[];
    const record = value(trace, `run ${i} record`) as ReturnType<typeof viewOf>;
    const skippedNames = new Set(run.skipped.map(s => s.thread));
    const forced = republished.filter(t => skippedNames.has(t));
    const never = differs(`run ${i} republished`, NEVER, forced, [], 'a skipped thread was republished');
    if (never) return never;
    const picks = differs(`run ${i} republished`, PICKS, republished, [...run.republished].sort());
    if (picks) return picks;
    // Oldest live version first, creation order breaking a tie, as committed.
    const order = differs(`run ${i} commits`, PICKS, value(trace, `run ${i} commits`), run.commits);
    if (order) return order;
    const skipped = differs(`run ${i} record`, NEVER, record.skipped, run.skipped);
    if (skipped) return skipped;
    const counts = differs(`run ${i} record`, RECORD, { threads: record.threads, quotes: record.quotes, flags: record.flags, deferred: record.deferred, errors: record.errors }, { threads: run.threads, quotes: run.quotes, flags: run.flags, deferred: run.deferred, errors: run.errors });
    if (counts) return counts;
    const stored = differs(`run ${i} stored`, RECORD, value(trace, `run ${i} stored`), true, 'the stored run differs from the one returned');
    if (stored) return stored;
    const blocked = differs(`run ${i} blocked entries`, NEVER, value(trace, `run ${i} blocked entries`), [...run.blocked].sort());
    if (blocked) return blocked;
    const mentions = value(trace, `run ${i} mentions`) as Record<string, Record<string, number>>;
    const totals: Record<string, number> = {};
    for (const per of Object.values(mentions)) for (const [o, n] of Object.entries(per)) totals[o] = (totals[o] ?? 0) + n;
    const over = Object.entries(totals).filter(([, n]) => n > (_plan.actions.filter(a => a.op === 'run')[i] as { cap: number }).cap);
    const bound = differs(`run ${i} mentions`, BOUND, over, [], 'an origin was sent more mentions than the cap');
    if (bound) return bound;
    const sent = differs(`run ${i} mentions`, BOUND, mentions, run.mentions);
    if (sent) return sent;
  }
  return differs('thread versions', SAME, value(trace, 'thread versions'), expected.threads) ?? pass;
}

// ---- Reach -----------------------------------------------------------------
const STATES = ['twenty-one quotes of one target under a cap of twenty', 'repeated quotes of one target', 'distinct targets over the cap', 'distinct targets at the cap', 'retained pin without the passage blocked', 'import advanced before the commit', 'advance pushes a thread over the cap', 'equal publication times', 'named run in reverse order', 'retained pin re-baked', 'at the cap exactly', 'republish interrupted', 'blocked import', 'republished by a run', 'two threads in one run', 'limit reached', 'deferred by the cap', 'origin closed for a fitting thread', 'skipped for edits', 'blocked by a withdrawn source', 'blocked by a dropped passage', 'second run picks up', 'own and imported refreshed together', 'one thread refreshed alone', 'a run for one thread leaves the rest', 'a current quote beside a stale one'];
function reached(_plan: Plan, _trace: readonly Observation[], expected: Expected) {
  const out = new Set<string>();
  const plan = _plan.actions.filter(a => a.op === 'run') as { limit: number; cap: number; only?: number[] }[];
  const runs = _plan.actions.filter(a => a.op === 'run') as Extract<Action, { op: 'run' }>[];
  const publishes = _plan.actions.filter(a => a.op === 'publish thread') as Extract<Action, { op: 'publish thread' }>[];
  if (publishes.some(p => p.sameTime)) out.add('equal publication times');
  for (const [i, run] of expected.runs.entries()) {
    const totals: Record<string, number> = {};
    for (const per of Object.values(run.mentions)) for (const [o, n] of Object.entries(per)) totals[o] = (totals[o] ?? 0) + n;
    if (Object.values(totals).some(n => n === plan[i].cap)) out.add('at the cap exactly');
    if (Object.values(run.mentions).some(per => Object.values(per).some(n => n >= 2))) out.add('distinct targets at the cap');
    for (const k of run.republished) {
      const p = publishes.find(x => `thread ${x.thread}` === k);
      if (p && p.quotes.length >= 2 && new Set(p.quotes.map(q => q.source)).size === 1) out.add('repeated quotes of one target');
      if (p && p.quotes.length === 21 && plan[i].cap === 20) out.add('twenty-one quotes of one target under a cap of twenty');
    }
    if (run.deferred.some(k => { const p = publishes.find(x => `thread ${x.thread}` === k); return p && new Set(p.quotes.filter(q => originOf(q.source)).map(q => q.source)).size > plan[i].cap; })) out.add('distinct targets over the cap');
    if (run.skipped.some(s => s.quotes?.some(q => q.includes('source-withdrawn') && q.includes(' from '))) && run.blocked.length) out.add('retained pin without the passage blocked');
    if (runs[i].advance) {
      out.add('import advanced before the commit');
      if (run.deferred.includes(`thread ${runs[i].advance!.thread}`)) out.add('advance pushes a thread over the cap');
    }
    if (runs[i].only && runs[i].only!.length >= 2 && runs[i].only!.some((k, j) => j && k < runs[i].only![j - 1]) && run.commits.length >= 2) out.add('named run in reverse order');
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
    if (plan[i].only?.length === 1 && expected.runs.slice(i + 1).some(r => r.republished.some(t => t !== `thread ${plan[i].only![0]}`))) out.add('a run for one thread leaves the rest');
  }
  for (const versions of Object.values(expected.threads)) for (const [j, v] of versions.entries()) {
    if (v.generated && v.quotes.length >= 2) out.add('own and imported refreshed together');
    // The record counts re-baked quotes only, so a quote already current must not be counted (found in independent review of #228).
    if (v.generated && j > 0 && v.quotes.some((q, n) => versions[j - 1].quotes[n] === q) && v.quotes.some((q, n) => versions[j - 1].quotes[n] !== q)) out.add('a current quote beside a stale one');
    if (v.generated && j > 0 && v.quotes.some((q, n) => q.endsWith('@v1') && versions[j - 1].quotes[n] !== q)) out.add('retained pin re-baked');
  }
  return out;
}

// ---- Constructed histories -------------------------------------------------
// op 0 publish (b: source bitmask; flag makes even sources partial), 1 new source version b%6 (flag: keep passage), 2 the same keeping it,
// 3 withdraw source b%6 (flag; an import's pin by (b>>3)%3: none, v1, the version before), 4 edit, 5 publish edits, 6 withdraw thread,
// 7 run (b%3+1 limit, CAPS[a%3] cap), 8 run interrupted at thread a, 9 run for named threads (b bitmask, flag reverses, CAPS[(b>>4)%3]),
// 10 thread a quoting IMPORTS[b%4] 2/20/21 times by (b>>2)%3 (flag: same time), 11 run whose import IMPORTS[b%4] advances before
// thread a commits (CAPS[(b>>2)%3]), 12 publish at the same time as the last publish (b bitmask).
const I = (op: number, a: number, b: number, flag: boolean): Instruction => ({ op, a, b, flag });
const RUN = (limit: number, cap: (typeof CAPS)[number]) => I(7, CAPS.indexOf(cap), limit - 1, false);
const constructed = [
  { name: 'one own and one imported quote refreshed', enters: ['republished by a run', 'own and imported refreshed together'], build: () => [I(0, 0, 5, false), I(1, 0, 0, true), I(1, 0, 2, true), RUN(1, 2)] },
  { name: 'limit of one over two stale threads, then a second run', enters: ['republished by a run', 'limit reached', 'second run picks up'], build: () => [I(0, 0, 1, false), I(0, 1, 2, false), I(1, 0, 0, true), I(1, 0, 1, true), RUN(1, 1), RUN(1, 1)] },
  { name: 'two threads under a limit of three', enters: ['two threads in one run'], build: () => [I(0, 0, 1, false), I(0, 1, 2, false), I(1, 0, 0, true), I(1, 0, 1, true), RUN(3, 1)] },
  { name: 'cap of one: the second thread on origin A waits, and so does the third', enters: ['deferred by the cap', 'origin closed for a fitting thread'], build: () => [I(0, 0, 12, false), I(0, 1, 4, false), I(0, 2, 8, false), I(1, 0, 2, true), I(1, 0, 3, true), RUN(3, 1)] },
  { name: 'edited thread skipped', enters: ['skipped for edits'], build: () => [I(0, 0, 1, false), I(4, 0, 1, false), I(1, 0, 0, true), RUN(1, 1)] },
  // Source 2 moves to v2, the thread bakes it, then the origin withdraws it keeping v1: the run re-bakes v1 and re-sends its mention.
  { name: 'withdrawn with v1 retained', enters: ['retained pin re-baked', 'republished by a run'], build: () => [I(1, 0, 2, true), I(0, 0, 4, false), I(3, 0, 8, true), RUN(1, 2)] },
  { name: 'two threads on one origin, cap of one', enters: ['deferred by the cap', 'at the cap exactly'], build: () => [I(0, 0, 4, false), I(0, 1, 8, false), I(1, 0, 2, true), I(1, 0, 3, true), RUN(2, 1)] },
  { name: 'one quote each on two origins, cap of one', enters: ['at the cap exactly', 'two threads in one run'], build: () => [I(0, 0, 4, false), I(0, 1, 16, false), I(1, 0, 2, true), I(1, 0, 4, true), RUN(2, 1)] },
  { name: 'edited while the run republishes it', enters: ['republish interrupted', 'skipped for edits'], build: () => [I(0, 0, 1, false), I(1, 0, 0, true), I(8, 0, 0, false), RUN(1, 1)] },
  { name: 'imported source withdrawn', enters: ['blocked import', 'blocked by a withdrawn source'], build: () => [I(0, 0, 4, false), I(3, 0, 2, true), RUN(1, 1)] },
  // Two stale threads; a run for the newer one republishes it alone, and the next whole run takes the older.
  { name: 'a run for one thread, then a whole run', enters: ['one thread refreshed alone', 'a run for one thread leaves the rest', 'second run picks up'], build: () => [I(0, 0, 1, false), I(0, 1, 2, false), I(1, 0, 0, true), I(1, 0, 1, true), I(9, 1, 2, false), RUN(3, 2)] },
  { name: 'source withdrawn and passage dropped', enters: ['blocked by a withdrawn source', 'blocked by a dropped passage'], build: () => [I(0, 0, 1, true), I(0, 1, 2, false), I(1, 0, 0, false), I(3, 0, 1, true), RUN(2, 1)] },
  { name: 'twenty-one quotes of one target at a cap of twenty', enters: ['twenty-one quotes of one target under a cap of twenty', 'repeated quotes of one target', 'republished by a run'], build: () => [I(10, 0, 8, false), I(2, 0, 2, false), RUN(1, 20)] },
  { name: 'distinct targets at and over the cap', enters: ['distinct targets at the cap', 'distinct targets over the cap', 'at the cap exactly', 'deferred by the cap'], build: () => [I(0, 0, 12, false), I(0, 1, 44, false), I(2, 0, 2, false), I(2, 0, 3, false), I(2, 0, 5, false), RUN(2, 2)] },
  // Source 2: v2 drops the passage, v3 restores it, the thread quotes v3's passage, the origin withdraws keeping v2.
  { name: 'a retained pin without the quoted passage', enters: ['retained pin without the passage blocked', 'blocked import', 'blocked by a withdrawn source'], build: () => [I(1, 0, 2, false), I(1, 0, 2, true), I(0, 0, 4, true), I(3, 0, 20, true), RUN(1, 1)] },
  { name: 'an import advances between plan and commit at the cap', enters: ['import advanced before the commit', 'advance pushes a thread over the cap', 'deferred by the cap'], build: () => [I(0, 0, 12, false), I(2, 0, 2, false), I(11, 0, 1, false)] },
  { name: 'one of two quotes stale', enters: ['a current quote beside a stale one', 'republished by a run'], build: () => [I(0, 0, 3, false), I(1, 0, 0, true), RUN(1, 1)] },
  { name: 'equal times, a named run in reverse order', enters: ['equal publication times', 'named run in reverse order', 'two threads in one run'], build: () => [I(0, 0, 1, false), I(12, 1, 2, false), I(1, 0, 0, true), I(1, 0, 1, true), I(9, 0, 3, true)] },
];

oracleProperty({
  id: 'refresh-run',
  owns: ['src/quote-refresh.ts#runQuoteRefresh', 'src/quote-refresh.ts#listRefreshRuns', 'src/api.ts#refreshRepublisher', 'src/blockers.ts#blockerClass'],
  law: {
    statement: 'For every history of own and imported source versions and withdrawals, thread publishes, edits and withdrawals, and runs with a limit and a mention cap, over every thread or one named thread: each run republishes exactly the eligible threads (of those it was given) it reaches oldest live version first until the limit, passing over threads deferred by the cap (picks); every version it publishes keeps the content_hash, bakes its re-baked quotes (newer versions, and retained pins of withdrawn sources) at the version held now and carries the generated note "Quotes refreshed: k" (same as a manual refresh); no skipped thread is republished and the record lists each skipped thread once, blocked ones with each blocking quote\'s class (never forced); the record\'s counts, deferred list and errors equal what the run did, and the stored run equals the returned one (the record is the truth); and no origin is queued more than the cap\'s mentions (mention bound).',
    authority: 'blygger-spec docs/quote-refresh-plan.md §3.2, §3.4, §8.7, §9.1, §9.6; decision #121 with Fable\'s amendment (no flag state in the note); Decision by Venkat Rao (GitHub vgururao), 2026-12-07: laws 1–4 and 6, order by live version, flags not judged until the decision model is built; retained pins re-baked, counted and flagged as §8.7 says.',
    limits: 'Database-only: no quote behind its origin. Flags are counted here; their contents are the editorial queue oracle\'s. Two own fragments, four imported items on two origins, four threads, twelve instructions; limits 1–3, caps 1, 2 and 20. The two-second spacing between a run\'s publishes is not checked (open on #228).',
  },
  histories: { arbitrary: histories, runs: 6, fixedSeeds: [20261207], states: STATES, constructed },
  resolve, model, driver, reached, check, timeout: 90_000,
  calibrations: [
    { name: 'a run republishes one thread fewer', law: PICKS, history: { constructed: 'two threads under a limit of three' }, corrupt: trace => trace.map(o => o.checkpoint === 'run 0 republished' ? { ...o, value: (o.value as string[]).slice(1) } : o) },
    { name: 'a refresh without the generated mark', law: SAME, history: { constructed: 'one own and one imported quote refreshed' }, corrupt: trace => trace.map(o => o.checkpoint === 'thread versions' ? { ...o, value: Object.fromEntries(Object.entries(o.value as Record<string, VersionView[]>).map(([k, vs]) => [k, vs.map(v => ({ ...v, generated: false }))])) } : o) },
    { name: 'an edited thread republished', law: NEVER, history: { constructed: 'edited thread skipped' }, corrupt: trace => trace.map(o => o.checkpoint === 'run 0 republished' ? { ...o, value: ['thread 0'] } : o) },
    { name: 'a quote counted twice', law: RECORD, history: { constructed: 'one own and one imported quote refreshed' }, corrupt: trace => trace.map(o => o.checkpoint === 'run 0 record' ? { ...o, value: { ...(o.value as object), quotes: 3 } } : o) },
    { name: 'two mentions to an origin capped at one', law: BOUND, history: { constructed: 'cap of one: the second thread on origin A waits, and so does the third' }, corrupt: trace => trace.map(o => o.checkpoint === 'run 0 mentions' ? { ...o, value: { 'thread 0': { A: 2 } } } : o) },
    { name: 'commits in reverse order', law: PICKS, history: { constructed: 'equal times, a named run in reverse order' }, corrupt: trace => trace.map(o => o.checkpoint === 'run 0 commits' ? { ...o, value: [...(o.value as string[])].reverse() } : o) },
    { name: 'a budget that counts quotes, not targets', law: PICKS, history: { constructed: 'twenty-one quotes of one target at a cap of twenty' }, corrupt: trace => trace.map(o => o.checkpoint === 'run 0 republished' ? { ...o, value: [] } : o) },
    { name: 'a missing passage treated as publishable', law: NEVER, history: { constructed: 'a retained pin without the quoted passage' }, corrupt: trace => trace.map(o => o.checkpoint === 'run 0 republished' ? { ...o, value: ['thread 0'] } : o) },
    { name: 'a record taken from the plan before the import moved', law: RECORD, history: { constructed: 'an import advances between plan and commit at the cap' }, corrupt: trace => trace.map(o => o.checkpoint === 'run 0 record' ? { ...o, value: { ...(o.value as object), threads: 1, quotes: 1, flags: 1, deferred: [] } } : o) },
  ],
});
