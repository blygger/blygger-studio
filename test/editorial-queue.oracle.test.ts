/**
 * This oracle owns the editorial queue: the open entries `listEditorialQueue`
 * returns after quote-refresh runs, dismissals, the standard actions on
 * blocked threads (replace with notices, mark for editing, withdraw) and the
 * owner's own republishes. It owns `src/editorial-queue.ts`, the queue writes
 * in `runQuoteRefresh` and in publish and withdrawal, and the notice's words.
 *
 * ```ts
 * await runQuoteRefresh(db, …)                 // → one open flag per quote it re-baked, with the quote's text before and after
 * await dismissEntry(db, id, now)              // → true, and the entry is no longer open; false for an entry already closed
 * await markForEditing(db, [thread], now)      // → exactly one open blocked entry for a blocked thread; refused for one with nothing blocked
 * await applyNotices(db, threads, origin, republish)
 * // → each blocked quote replaced by its class's notice naming the source; the thread republished; its blocked entry closed
 * // → each thread the result it would get alone
 * ```
 *
 * Why does a thread's blocked entry close when the owner republishes it by
 * hand, though nobody touched the queue? Because a publish succeeds only when
 * every quote resolves (§10.2): a published thread has nothing blocked, so its
 * entry would otherwise sit open over work already done. The same holds for a
 * withdrawn thread, which nobody will republish.
 *
 * Three parts make the queue. The flag: one per quote a run re-baked (a newer
 * version, or a withdrawn source's retained pin), open until dismissed. The
 * blocked entry: at most one open per thread, added by a run that finds the
 * thread blocked or by marking it, and closed by the thread's next publish or
 * withdrawal, or by dismissal. The notice: each blocked quote's line in the
 * working copy becomes one generated sentence naming why the quote is gone and
 * where it came from, and the thread republishes.
 *
 * Law "flags": for every history, the open flags are exactly one per quote
 * any run re-baked and nobody dismissed, each with the quote's origin and its
 * text as baked before and after. Law "the backlog": the open blocked entries
 * are exactly one per thread that a run found blocked or the owner marked,
 * since that thread's last publish or withdrawal and not dismissed, each
 * naming its blocking quotes by class and origin; marking a thread with
 * nothing blocked is refused, and dismissing an entry that is not open
 * answers false. Law "notices": applying notices to a blocked thread with no
 * unpublished edits republishes it with each blocked quote replaced in the
 * working copy by `[TK]impyrt=<notice>[/TK]`, the notice naming the class and
 * the source as this blyg knows it (a link and the withdrawal date where it
 * has them), its other quotes kept and one generated span per notice; a
 * thread with nothing blocked or with edits is refused. Law "bulk": an action
 * on several threads gives each thread the result it would get alone.
 * Authority: blygger-spec docs/quote-refresh-plan.md §8.1, §8.7, §9.3, §9.4
 * and §9.6 laws 5, 9, 10 and 11; Decision by Venkat Rao (GitHub vgururao),
 * 2026-12-07: the four laws, one queue for flags and blocked entries,
 * withdraw never in bulk, the notice drops the quoted words, retained pins
 * re-baked and flagged.
 *
 * How the oracle knows: each history builds its own sources (two own
 * fragments, one imported item from a subscription titled "Them") and up to
 * three threads, withdrawing earlier histories' threads first so runs see
 * only these. Withdrawals take the history's clock, so a notice's date is the
 * plan's. The model replays the plan and predicts the open queue, named by
 * role, after every step, the result of every action, and each noticed
 * thread's working copy. The driver calls the production functions, with the
 * republish the studio's own action uses.
 *
 * Limits: the judgement label is always `not-judged` (no decision model is
 * configured). Quoted sources are fragments, so the own-source link is the
 * fragment page. Withdrawal goes through the studio's route, one thread at a
 * time.
 */
import { env } from 'cloudflare:test';
import fc from 'fast-check';
import { differs, oracleProperty, pass, violation, type Observation } from '@tanstack/oracles';
import { createSubscription } from '../src/importer/store.ts';
import { runQuoteRefresh } from '../src/quote-refresh.ts';
import { applyNotices, dismissEntry, listEditorialQueue, markForEditing, type ActionResult } from '../src/editorial-queue.ts';
import { noticeRepublisher, refreshRepublisher } from '../src/api.ts';
import type { OperationContext } from '../src/operation-types.ts';
import type { ItemRow } from '../src/types.ts';
import { apiJson, login } from './helpers.ts';

// ---- Histories -------------------------------------------------------------
type Instruction = { op: number; a: number; b: number; flag: boolean };
const instruction = fc.record({ op: fc.integer({ min: 0, max: 12 }), a: fc.nat(2), b: fc.integer({ min: 0, max: 7 }), flag: fc.boolean() });
const histories = fc.array(instruction, { minLength: 1, maxLength: 10 });

type Source = 0 | 1 | 2; // 0, 1 own fragments; 2 imported from "Them"
const SOURCES: Source[] = [0, 1, 2];
type Quote = { source: Source; partial: boolean };
type Action =
  | { op: 'publish thread'; thread: number; quotes: Quote[] }
  | { op: 'new version'; source: Source; keep: boolean }
  | { op: 'withdraw source'; source: Source; retain: boolean }
  | { op: 'second subscription' }
  | { op: 'unsubscribe' }
  | { op: 'run' }
  | { op: 'dismiss'; entry: number }
  | { op: 'dismiss again'; entry: number }
  | { op: 'mark'; threads: number[] }
  | { op: 'notice'; threads: number[] }
  | { op: 'edit thread'; thread: number }
  | { op: 'fix and publish'; thread: number }
  | { op: 'withdraw thread'; thread: number };
type Plan = { actions: Action[] };

// ---- Model -----------------------------------------------------------------
type SourceState = { version: number; passage: boolean; gone: null | 'withdrawn' | 'unsubscribed'; retained: boolean; ambiguous: boolean };
type ThreadState = { quotes: Quote[]; baked: number[]; dirty: boolean; withdrawn: boolean; at: number; edits: number };
type Entry = { kind: 'flag'; thread: string; quote: string; oldText: string; newText: string; label: string } | { kind: 'blocked'; thread: string; blockers: string[] };
type State = { sources: SourceState[]; threads: (ThreadState | null)[]; clock: number; queue: Entry[]; dismissed: number };
const fresh = (): State => ({ sources: SOURCES.map(() => ({ version: 1, passage: true, gone: null, retained: false, ambiguous: false })), threads: [null, null, null], clock: 0, queue: [], dismissed: 0 });
const sourceText = (v: number, passage: boolean) => passage ? `Keep v${v}. Drop.` : `Keep v${v}.`;
const ORIGIN = 'https://ORIGIN/', OURS = 'https://studio.example/blyg/';
/** When the history withdraws a source: own items on the 1st, imports on the 2nd (the driver stamps both). */
const WITHDRAWN_ON = ['2026-02-01', '2026-02-01', '2026-02-02'];

type Status = 'current' | 'refreshable' | 'retained' | 'source-withdrawn' | 'source-gone' | 'passage-removed' | 'ambiguous-source';
const BLOCKING: readonly Status[] = ['source-withdrawn', 'source-gone', 'passage-removed', 'ambiguous-source'];
const REBAKED: readonly Status[] = ['refreshable', 'retained'];
/** What a republish would bake (§10.2, §13.4): a retained pin for a withdrawn import, else the current version. */
const held = (s: SourceState) => s.gone === 'withdrawn' && s.retained ? 1 : s.version;
function status(state: State, q: Quote, at: number): Status {
  const s = state.sources[q.source];
  if (s.ambiguous) return 'ambiguous-source';
  if (s.gone === 'unsubscribed') return 'source-gone';
  if (s.gone === 'withdrawn' && !s.retained) return 'source-withdrawn';
  if (held(s) === at) return 'current';
  if (s.gone) return 'retained';
  return q.partial && !s.passage ? 'passage-removed' : 'refreshable';
}
const from = (q: Quote) => q.source === 2 ? ' from A' : '';
const blockersOf = (state: State, t: ThreadState) => t.quotes.flatMap((q, i) => { const s = status(state, q, t.baked[i]); return BLOCKING.includes(s) ? [`source ${q.source}: ${s}${from(q)}`] : []; });
const quotable = (state: State, q: Quote) => { const s = state.sources[q.source]; return !s.ambiguous && s.gone !== 'unsubscribed' && (s.gone ? s.retained : !q.partial || s.passage); };
const live = (state: State, k: number) => { const t = state.threads[k]; return t && !t.withdrawn ? t : null; };

/** The thread's working copy: each quote's directive (and passage), or its notice; then the comment. */
const directive = (q: Quote) => q.partial ? `![[source ${q.source}]]\n> Drop.` : `![[source ${q.source}]]`;
const workingCopy = (k: number, lines: string[], edits: number) => [...lines, `Comment ${k} e${edits}.`].join('\n\n');
/** The notice for one blocked quote, as plan §9.3 (b) words it: class, the source as this blyg holds it, and when it went. */
function notice(state: State, q: Quote, cls: Status): string {
  const s = state.sources[q.source];
  const source = q.source < 2 ? `[an earlier post here](${OURS}f/source ${q.source}/)` : s.gone === 'unsubscribed' ? 'ORIGIN' : `[Them](${ORIGIN}f/source 2/)`;
  const on = s.gone === 'withdrawn' ? ` on ${WITHDRAWN_ON[q.source]}` : '';
  const why = { 'source-withdrawn': `the source was withdrawn${on}`, 'source-gone': 'the source is no longer available', 'passage-removed': 'the quoted passage was later removed from its source', 'ambiguous-source': 'its source can no longer be told apart from another' }[cls as 'source-withdrawn'];
  return `[TK]impyrt=A quotation from ${source} stood here; ${why}.[/TK]`;
}

function publishThread(state: State, k: number) {
  const t = state.threads[k]!;
  t.baked = t.quotes.map(q => held(state.sources[q.source])); t.dirty = false; t.at = ++state.clock;
  state.queue = state.queue.filter(e => !(e.kind === 'blocked' && e.thread === `thread ${k}`));
}
function markBlocked(state: State, k: number, blockers: string[]) {
  if (!state.queue.some(e => e.kind === 'blocked' && e.thread === `thread ${k}`)) state.queue.unshift({ kind: 'blocked', thread: `thread ${k}`, blockers });
}
/** Text of each source's version, kept as the plan replays, so a flag's old text is what the thread baked. */
type Texts = Map<string, string>;
const textKey = (s: Source, v: number) => `${s}@${v}`;
const initialTexts = (): Texts => new Map(SOURCES.map(s => [textKey(s, 1), sourceText(1, true)]));

type Result = true | 'nothing blocked' | 'unpublished edits' | boolean;
type StepView = { queue: Entry[]; results?: Result[]; copies?: string[] };
function apply(state: State, texts: Texts, action: Action): StepView {
  let results: Result[] | undefined, copies: string[] | undefined;
  switch (action.op) {
    case 'publish thread': state.threads[action.thread] = { quotes: action.quotes, baked: [], dirty: false, withdrawn: false, at: 0, edits: 0 }; publishThread(state, action.thread); break;
    case 'new version': { const s = state.sources[action.source]; s.version++; s.passage = action.keep; texts.set(textKey(action.source, s.version), sourceText(s.version, s.passage)); break; }
    case 'withdraw source': { const s = state.sources[action.source]; if (action.source === 2) s.version++; s.gone = 'withdrawn'; s.retained = action.retain; break; }
    case 'second subscription': state.sources[2].ambiguous = true; break;
    case 'unsubscribe': state.sources[2].gone = 'unsubscribed'; break;
    case 'run': {
      const order = state.threads.map((t, k) => ({ t, k })).filter(({ t }) => t && !t.withdrawn).sort((x, y) => x.t!.at - y.t!.at);
      const flags: Entry[] = [];
      for (const { t, k } of order) {
        const blockers = blockersOf(state, t!);
        if (blockers.length) { markBlocked(state, k, blockers); continue; }
        const rebaked = t!.quotes.map((q, i) => ({ q, i })).filter(({ q, i }) => REBAKED.includes(status(state, q, t!.baked[i])));
        if (!rebaked.length || t!.dirty) continue;
        for (const { q, i } of rebaked) flags.push({ kind: 'flag', thread: `thread ${k}${from(q)}`, quote: `source ${q.source}`, oldText: q.partial ? 'Drop.' : texts.get(textKey(q.source, t!.baked[i]))!, newText: q.partial ? 'Drop.' : texts.get(textKey(q.source, held(state.sources[q.source])))!, label: 'not-judged' });
        publishThread(state, k);
      }
      state.queue.unshift(...flags.reverse());
      break;
    }
    case 'dismiss': state.queue.splice(action.entry, 1); state.dismissed++; results = [true]; break;
    case 'dismiss again': results = [false]; break;
    case 'mark': results = action.threads.map(k => { const b = blockersOf(state, live(state, k)!); if (!b.length) return 'nothing blocked'; markBlocked(state, k, b); return true; }); break;
    case 'notice': {
      copies = [];
      results = action.threads.map(k => {
        const t = live(state, k)!, b = blockersOf(state, t);
        if (!b.length) return 'nothing blocked';
        if (t.dirty) return 'unpublished edits';
        const kept: Quote[] = [], lines: string[] = [];
        t.quotes.forEach((q, i) => { const s = status(state, q, t.baked[i]); if (BLOCKING.includes(s)) lines.push(notice(state, q, s)); else { kept.push(q); lines.push(directive(q)); } });
        copies!.push(workingCopy(k, lines, t.edits));
        t.quotes = kept;
        publishThread(state, k); return true;
      });
      break;
    }
    case 'edit thread': state.threads[action.thread]!.dirty = true; state.threads[action.thread]!.edits++; break;
    case 'fix and publish': { const t = state.threads[action.thread]!; t.quotes = t.quotes.filter(q => quotable(state, q)); t.edits++; publishThread(state, action.thread); break; }
    case 'withdraw thread': state.threads[action.thread]!.withdrawn = true; state.queue = state.queue.filter(e => !(e.kind === 'blocked' && e.thread === `thread ${action.thread}`)); break;
  }
  return { queue: structuredClone(state.queue), ...(results ? { results } : {}), ...(copies ? { copies } : {}) };
}
function model({ actions }: Plan): StepView[] {
  const state = fresh(), texts = initialTexts();
  return actions.map(a => apply(state, texts, a));
}

function decode(ins: Instruction, state: State): Action | null {
  const k = ins.a, t = live(state, k), source = SOURCES[ins.b % 3], s = state.sources[source], imported = state.sources[2];
  const chosen = [0, 1, 2].filter(i => live(state, i) && ins.b & (1 << i));
  switch (ins.op) {
    case 0: { if (state.threads[k]) return null; const quotes = SOURCES.filter(x => ins.b & (1 << x)).map(x => ({ source: x, partial: ins.flag && x !== 1 })).filter(q => quotable(state, q)); return quotes.length ? { op: 'publish thread', thread: k, quotes } : null; }
    case 1: return !s.gone && !s.ambiguous ? { op: 'new version', source, keep: ins.flag } : null;
    case 2: return !s.gone && !s.ambiguous && ins.flag ? { op: 'withdraw source', source, retain: source === 2 && ins.a === 1 } : null;
    case 3: return { op: 'run' };
    case 4: return state.queue.length ? { op: 'dismiss', entry: ins.b % state.queue.length } : null;
    case 5: return chosen.length ? { op: 'mark', threads: chosen } : null;
    case 6: return chosen.length ? { op: 'notice', threads: chosen } : null;
    case 7: return t ? { op: 'edit thread', thread: k } : null;
    case 8: return t && t.quotes.some(q => quotable(state, q)) ? { op: 'fix and publish', thread: k } : null;
    case 9: return t && ins.flag ? { op: 'withdraw thread', thread: k } : null;
    case 10: return !imported.gone && !imported.ambiguous && ins.flag ? { op: 'second subscription' } : null;
    case 11: return !imported.gone && !imported.ambiguous && ins.flag ? { op: 'unsubscribe' } : null;
    case 12: return state.dismissed ? { op: 'dismiss again', entry: ins.b % state.dismissed } : null;
  }
  return null;
}
function resolve(history: Instruction[]): Plan {
  const state = fresh(), texts = initialTexts(), actions: Action[] = [];
  for (const ins of history) { const a = decode(ins, state); if (a) { apply(state, texts, a); actions.push(a); } }
  return { actions };
}

// ---- Driver ----------------------------------------------------------------
let historyCount = 0;
const T0 = Date.parse('2026-01-01T00:00:00Z');

async function driver({ actions }: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const n = ++historyCount, cookie = await login();
  const ok = async (method: string, path: string, body?: unknown) => {
    const res = await apiJson(cookie, method, `/blyg/api${path}`, body);
    if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(res.json)}`);
    return res.json;
  };
  const deferred: Promise<unknown>[] = [];
  const context: OperationContext = { env, url: OURS, access: null, extensions: [], defer: p => { deferred.push(p.catch(() => {})); } };
  try {
    const left = await env.DB.prepare("SELECT id FROM items WHERE kind = 'thread' AND status = 'public'").all<{ id: string }>();
    for (const { id } of left.results) await ok('POST', `/items/${id}/withdraw`, {});
    // Entries from earlier histories are not this history's queue.
    await env.DB.prepare("UPDATE editorial_queue SET status = 'dismissed' WHERE status = 'open'").run();
    const origin = `https://q${n}.example/`, host = `q${n}.example`;
    const sub = await createSubscription(env.DB, { kind: 'blyg', origin, feedUrl: `${origin}feed.xml`, title: 'Them' });
    const ids: string[] = [], threads: (string | null)[] = [null, null, null], dismissed: string[] = [], state = fresh(), texts = initialTexts();
    for (const s of SOURCES) {
      if (s < 2) { const id = (await ok('POST', '/items', { contentMd: sourceText(1, true) })).id as string; await ok('POST', `/items/${id}/publish`, {}); ids.push(id); continue; }
      const id = `${String(n).padStart(24, '0')}eq`; ids.push(id);
      await env.DB.prepare("INSERT INTO imported_items (subscription_id, remote_id, kind, state, version, observed_at, content_md, content_html, l0, page) VALUES (?, ?, 'fragment', 'current', 1, '2026-01-01T00:00:00Z', ?, ?, 0, ?)").bind(sub.id, id, sourceText(1, true), `<p>${sourceText(1, true)}</p>`, `f/${id}/`).run();
    }
    /** Ids, origins and hosts named by role, so two runs of one history give the same trace. */
    const roles = (text: string) => {
      let out = text.replaceAll(origin, ORIGIN).replaceAll(host, 'ORIGIN');
      for (const [s, id] of ids.entries()) out = out.replaceAll(id, `source ${s}`);
      return out;
    };
    const threadText = (k: number, quotes: Quote[], edits: number) => workingCopy(k, quotes.map(q => directive(q)).map(roles).map(line => line.replace(/source (\d)/, (_m, s) => ids[Number(s)])), edits);
    const stamp = async (k: number) => {
      await env.DB.prepare("UPDATE versions SET published_at = ? WHERE item_id = ? AND version = (SELECT version FROM items WHERE id = ?)").bind(new Date(T0 + state.threads[k]!.at * 60_000).toISOString(), threads[k], threads[k]).run();
    };
    const item = async (k: number) => (await env.DB.prepare('SELECT * FROM items WHERE id = ?').bind(threads[k]).first<ItemRow>())!;
    const versionOf = async (k: number) => (await item(k)).version;
    const named = (r: ActionResult): Result => r.ok ? true : /unpublished edits/.test(r.error) ? 'unpublished edits' : /nothing in this thread is blocked/.test(r.error) ? 'nothing blocked' : r.error as Result;
    for (const [step, action] of actions.entries()) {
      let results: Result[] | undefined, copies: string[] | undefined;
      const before = await Promise.all([0, 1, 2].map(k => threads[k] ? versionOf(k) : Promise.resolve(0)));
      switch (action.op) {
        case 'publish thread': { const id = (await ok('POST', '/items', { kind: 'thread', contentMd: threadText(action.thread, action.quotes, 0) })).id as string; await ok('POST', `/items/${id}/publish`, {}); threads[action.thread] = id; break; }
        case 'new version': {
          const s = state.sources[action.source], text = sourceText(s.version + 1, action.keep);
          if (action.source < 2) { await ok('PATCH', `/items/${ids[action.source]}`, { contentMd: text }); await ok('POST', `/items/${ids[action.source]}/publish`, {}); }
          else await env.DB.prepare('UPDATE imported_items SET version = version + 1, content_md = ?, content_html = ? WHERE subscription_id = ? AND remote_id = ?').bind(text, `<p>${text}</p>`, sub.id, ids[2]).run();
          break;
        }
        case 'withdraw source':
          if (action.source < 2) {
            await ok('POST', `/items/${ids[action.source]}/withdraw`, {});
            await env.DB.prepare("UPDATE versions SET published_at = ? WHERE item_id = ? AND version = (SELECT version FROM items WHERE id = ?)").bind(`${WITHDRAWN_ON[action.source]}T00:00:00Z`, ids[action.source], ids[action.source]).run();
          } else {
            // A retained tombstone keeps its pinned v1's bytes (0.2 §13.4).
            const keep = action.retain ? sourceText(1, true) : '';
            await env.DB.prepare("UPDATE imported_items SET state = 'tombstone', version = version + 1, pinned_version_retained = ?, content_md = ?, content_html = ?, observed_at = ? WHERE subscription_id = ? AND remote_id = ?")
              .bind(action.retain ? 1 : null, keep, keep ? `<p>${keep}</p>` : '', `${WITHDRAWN_ON[2]}T00:00:00Z`, sub.id, ids[2]).run();
          }
          break;
        case 'second subscription': {
          const s = state.sources[2], text = sourceText(s.version, s.passage), at = `https://again${n}.example/`;
          const other = await createSubscription(env.DB, { kind: 'blyg', origin: at, feedUrl: `${at}feed.xml`, title: 'Again' });
          await env.DB.prepare("INSERT INTO imported_items (subscription_id, remote_id, kind, state, version, observed_at, content_md, content_html, l0) VALUES (?, ?, 'fragment', 'current', ?, '2026-01-01T00:00:00Z', ?, ?, 0)").bind(other.id, ids[2], s.version, text, `<p>${text}</p>`).run();
          break;
        }
        case 'unsubscribe': await env.DB.prepare('DELETE FROM imported_items WHERE subscription_id = ?').bind(sub.id).run(); break;
        case 'run': await runQuoteRefresh(env.DB, { trigger: 'manual', limit: 3, mentionCap: 20, now: () => new Date() }, refreshRepublisher(context)); break;
        case 'dismiss': { const open = await listEditorialQueue(env.DB); dismissed.push(open[action.entry].id); results = [await dismissEntry(env.DB, open[action.entry].id, new Date().toISOString())]; break; }
        case 'dismiss again': results = [await dismissEntry(env.DB, dismissed[action.entry], new Date().toISOString())]; break;
        case 'mark': results = (await markForEditing(env.DB, await Promise.all(action.threads.map(item)), new Date().toISOString())).map(named); break;
        case 'notice': {
          const out = await applyNotices(env.DB, await Promise.all(action.threads.map(item)), OURS, noticeRepublisher(context));
          results = out.map((r, j) => r.ok && r.version !== before[action.threads[j]] + 1 ? 'version did not move by one' as Result : named(r));
          copies = [];
          for (const [j, r] of out.entries()) if (r.ok) copies.push(roles((await item(action.threads[j])).content_md));
          break;
        }
        case 'edit thread': { const t = state.threads[action.thread]!; await ok('PATCH', `/items/${threads[action.thread]}`, { contentMd: threadText(action.thread, t.quotes, t.edits + 1) }); break; }
        case 'fix and publish': {
          const t = state.threads[action.thread]!;
          await ok('PATCH', `/items/${threads[action.thread]}`, { contentMd: threadText(action.thread, t.quotes.filter(q => quotable(state, q)), t.edits + 1) });
          await ok('POST', `/items/${threads[action.thread]}/publish`, {}); break;
        }
        case 'withdraw thread': await ok('POST', `/items/${threads[action.thread]}/withdraw`, {}); break;
      }
      await Promise.all(deferred.splice(0));
      apply(state, texts, action);
      // Threads published in this step take the history's clock, so runs order by the plan.
      for (const k of [0, 1, 2]) if (threads[k] && (await versionOf(k)) !== before[k] && !state.threads[k]!.withdrawn) await stamp(k);
      const nm = new Map<string, string>(threads.flatMap((id, k) => id ? [[id, `thread ${k}`] as const] : []));
      const fromA = (o?: string) => o === origin ? ' from A' : o ? ` from ${o}` : '';
      const queue = (await listEditorialQueue(env.DB)).map((e): Entry => e.kind === 'flag'
        ? { kind: 'flag', thread: `${nm.get(e.thread) ?? e.thread}${fromA(e.quote!.origin)}`, quote: roles(e.quote!.id), oldText: e.quote!.oldText, newText: e.quote!.newText, label: e.quote!.label }
        : { kind: 'blocked', thread: nm.get(e.thread) ?? e.thread, blockers: (e.blockers ?? []).map(b => `${roles(b.id)}: ${b.class}${fromA(b.origin)}`) });
      observe(`step ${step}`, { queue, ...(results ? { results } : {}), ...(copies ? { copies } : {}) });
      if (action.op === 'notice') {
        // The republished threads: which quotes remain, and one generated span per notice.
        const shape = await Promise.all(action.threads.map(async k => {
          const v = await env.DB.prepare('SELECT v.transclusions, v.generated_json FROM versions v JOIN items i ON i.id = v.item_id AND i.version = v.version WHERE i.id = ?').bind(threads[k]).first<{ transclusions: string | null; generated_json: string | null }>();
          return { quotes: (JSON.parse(v?.transclusions ?? '[]') as { id: string }[]).map(e => roles(e.id)), generated: (JSON.parse(v?.generated_json ?? '[]') as unknown[]).length };
        }));
        observe(`step ${step} threads`, shape);
      }
    }
  } catch (error) { observe('operation error', error instanceof Error ? error.message : String(error)); }
}

// ---- Check -----------------------------------------------------------------
const FLAGS = 'flags', BACKLOG = 'the backlog', NOTICES = 'notices', BULK = 'bulk';
const value = (trace: readonly Observation[], checkpoint: string) => trace.find(o => o.checkpoint === checkpoint)?.value;

function check(plan: Plan, trace: readonly Observation[], expected: StepView[]) {
  const error = value(trace, 'operation error');
  if (error !== undefined) return violation('operation error', `the history could not be built: ${String(error)}`, FLAGS);
  // Replays the model to know each action's starting state.
  const state = fresh(), texts = initialTexts();
  for (const [i, action] of plan.actions.entries()) {
    const before = structuredClone(state);
    apply(state, texts, action);
    const seen = value(trace, `step ${i}`) as StepView;
    const want = expected[i];
    if (action.op === 'mark' || action.op === 'notice') {
      // Each thread alone: the result it would get as the only thread in the action.
      const alone = action.threads.map(k => apply(structuredClone(before), new Map(texts), { ...action, threads: [k] }).results![0]);
      const bulk = differs(`step ${i}`, BULK, seen.results, alone, 'a thread got a different result in the bulk action than alone');
      if (bulk) return bulk;
    }
    const flags = differs(`step ${i}`, FLAGS, seen.queue.filter(e => e.kind === 'flag'), want.queue.filter(e => e.kind === 'flag'));
    if (flags) return flags;
    const backlogResults = action.op === 'mark' || action.op === 'dismiss' || action.op === 'dismiss again';
    const blocked = differs(`step ${i}`, BACKLOG, { queue: seen.queue.filter(e => e.kind === 'blocked'), results: backlogResults ? seen.results : undefined }, { queue: want.queue.filter(e => e.kind === 'blocked'), results: backlogResults ? want.results : undefined });
    if (blocked) return blocked;
    if (action.op === 'notice') {
      const shape = action.threads.map((k, j) => want.results![j] === true
        ? { quotes: state.threads[k]!.quotes.map(q => `source ${q.source}`), generated: before.threads[k]!.quotes.length - state.threads[k]!.quotes.length }
        : { quotes: before.threads[k]!.quotes.map(q => `source ${q.source}`), generated: 0 });
      const notices = differs(`step ${i} threads`, NOTICES, { results: seen.results, copies: seen.copies, threads: value(trace, `step ${i} threads`) }, { results: want.results, copies: want.copies, threads: shape });
      if (notices) return notices;
    }
  }
  return pass;
}

// ---- Reach -----------------------------------------------------------------
const STATES = ['marked with an import', 'flag from a run', 'flag from a retained pin', 'flag dismissed', 'dismissed twice', 'blocked by a run', 'marked by the owner', 'mark refused', 'closed by a publish', 'closed by withdrawal', 'notice applied', 'notice refused for edits', 'notice refused for nothing blocked', 'notice for an own withdrawal', 'notice for an import withdrawal', 'notice for a gone source', 'notice for an ambiguous source', 'notice for a removed passage', 'bulk of two'];
function reached(plan: Plan, _trace: readonly Observation[], expected: StepView[]) {
  const out = new Set<string>();
  plan.actions.forEach((a, i) => {
    const prev = i ? expected[i - 1].queue : [], now = expected[i].queue;
    if (a.op === 'run' && now.some(e => e.kind === 'flag' && !prev.includes(e))) out.add('flag from a run');
    if (a.op === 'run' && now.some(e => e.kind === 'flag' && e.newText === sourceText(1, true) && e.oldText !== e.newText)) out.add('flag from a retained pin');
    if (a.op === 'run' && now.filter(e => e.kind === 'blocked').length > prev.filter(e => e.kind === 'blocked').length) out.add('blocked by a run');
    if (a.op === 'dismiss' && prev[a.entry]?.kind === 'flag') out.add('flag dismissed');
    if (a.op === 'dismiss again') out.add('dismissed twice');
    if (a.op === 'mark' && expected[i].results?.includes(true)) out.add('marked by the owner');
    if (a.op === 'mark' && now.some(e => e.kind === 'blocked' && e.blockers.some(b => b.includes(' from A')) && !prev.includes(e))) out.add('marked with an import');
    if (a.op === 'mark' && expected[i].results?.includes('nothing blocked')) out.add('mark refused');
    if (a.op === 'fix and publish' && prev.some(e => e.kind === 'blocked' && e.thread === `thread ${a.thread}`)) out.add('closed by a publish');
    if (a.op === 'withdraw thread' && prev.some(e => e.kind === 'blocked' && e.thread === `thread ${a.thread}`)) out.add('closed by withdrawal');
    if (a.op === 'notice' && expected[i].results?.includes(true)) out.add('notice applied');
    if (a.op === 'notice' && expected[i].results?.includes('unpublished edits')) out.add('notice refused for edits');
    if (a.op === 'notice' && expected[i].results?.includes('nothing blocked')) out.add('notice refused for nothing blocked');
    for (const copy of expected[i].copies ?? []) {
      if (/an earlier post here.*withdrawn on/.test(copy)) out.add('notice for an own withdrawal');
      if (/\[Them\].*withdrawn on/.test(copy)) out.add('notice for an import withdrawal');
      if (/from ORIGIN stood here/.test(copy)) out.add('notice for a gone source');
      if (/told apart/.test(copy)) out.add('notice for an ambiguous source');
      if (/passage was later removed/.test(copy)) out.add('notice for a removed passage');
    }
    if ((a.op === 'notice' || a.op === 'mark') && a.threads.length >= 2) out.add('bulk of two');
  });
  return out;
}

// ---- Constructed histories -------------------------------------------------
// op 0 publish (b: source bitmask), 1 new version (b%3 source, flag keep), 2 withdraw source (flag; a=1 retains an import's v1),
// 3 run, 4 dismiss (b%queue), 5 mark / 6 notice (b: live-thread bitmask), 7 edit, 8 fix and publish, 9 withdraw thread (flag),
// 10 second subscription (flag), 11 unsubscribe (flag), 12 dismiss again (b%dismissed).
const I = (op: number, a: number, b: number, flag: boolean): Instruction => ({ op, a, b, flag });
const constructed = [
  { name: 'a run flags, the owner dismisses twice', enters: ['flag from a run', 'flag dismissed', 'dismissed twice'], build: () => [I(0, 0, 5, false), I(1, 0, 0, true), I(1, 0, 2, true), I(3, 0, 0, false), I(4, 0, 0, false), I(12, 0, 0, false)] },
  { name: 'withdrawn with v1 retained', enters: ['flag from a retained pin'], build: () => [I(1, 0, 2, true), I(0, 0, 4, false), I(2, 1, 2, true), I(3, 0, 0, false)] },
  { name: 'the owner marks a thread whose import was withdrawn', enters: ['marked with an import', 'marked by the owner'], build: () => [I(0, 0, 4, false), I(2, 0, 2, true), I(5, 0, 1, false)] },
  { name: 'blocked by a run, fixed by hand', enters: ['blocked by a run', 'closed by a publish'], build: () => [I(0, 0, 3, false), I(2, 0, 0, true), I(3, 0, 0, false), I(8, 0, 0, false)] },
  { name: 'marked, refused for a clean thread, then withdrawn', enters: ['marked by the owner', 'mark refused', 'bulk of two', 'closed by withdrawal'], build: () => [I(0, 0, 1, false), I(0, 1, 2, false), I(2, 0, 0, true), I(5, 0, 3, false), I(9, 0, 0, true)] },
  { name: 'notices on two threads, one with edits', enters: ['notice applied', 'notice refused for edits', 'bulk of two', 'notice for an own withdrawal'], build: () => [I(0, 0, 3, false), I(0, 1, 5, true), I(2, 0, 0, true), I(1, 0, 2, false), I(7, 1, 0, false), I(6, 0, 3, false)] },
  { name: 'notices for an import withdrawn and a removed passage, one clean', enters: ['notice for an import withdrawal', 'notice for a removed passage', 'notice refused for nothing blocked'], build: () => [I(0, 0, 4, false), I(0, 1, 1, true), I(0, 2, 2, false), I(2, 0, 2, true), I(1, 0, 0, false), I(6, 0, 7, false)] },
  { name: 'notice for an ambiguous source', enters: ['notice for an ambiguous source'], build: () => [I(0, 0, 4, false), I(10, 0, 0, true), I(6, 0, 1, false), I(0, 1, 1, false)] },
  { name: 'notice for an unsubscribed source', enters: ['notice for a gone source'], build: () => [I(0, 0, 4, false), I(11, 0, 0, true), I(6, 0, 1, false)] },
];

oracleProperty({
  id: 'editorial-queue',
  owns: ['src/editorial-queue.ts', 'src/quote-refresh.ts#runQuoteRefresh', 'src/api.ts#noticeRepublisher', 'src/blocker-notice.ts#noticeText', 'src/blockers.ts#blockerClass'],
  law: {
    statement: 'For every history of source versions, withdrawals (with and without a retained pin), second subscriptions and unsubscriptions, thread publishes, edits, fixes and withdrawals, quote-refresh runs, dismissals and the standard actions: the open flags are exactly one per quote a run re-baked and nobody dismissed, with its origin and text before and after (flags); the open blocked entries are exactly one per thread a run found blocked or the owner marked, since its last publish or withdrawal and not dismissed, naming each blocking quote by class and origin, marking a thread with nothing blocked is refused, and dismissing an entry that is not open answers false (the backlog); applying notices republishes a blocked thread without unpublished edits with each blocked quote replaced in the working copy by its class\'s notice naming the source (with a link and the withdrawal date where this blyg has them), its other quotes kept and one generated span per notice, and refuses any other thread (notices); an action on several threads gives each the result it would get alone (bulk).',
    authority: 'blygger-spec docs/quote-refresh-plan.md §8.1, §8.7, §9.3, §9.4, §9.6 laws 5, 9, 10, 11; Decision by Venkat Rao (GitHub vgururao), 2026-12-07: one queue for flags and blocked entries, the four laws, withdraw never in bulk, the notice drops the quoted words, retained pins re-baked and flagged.',
    limits: 'No decision model, so every flag is not-judged. Quoted sources are fragments. Withdrawal is one thread at a time through the studio\'s route. Two own fragments, one imported item, three threads, ten instructions.',
  },
  histories: { arbitrary: histories, runs: 5, fixedSeeds: [20261207], states: STATES, constructed },
  resolve, model, driver, reached, check, timeout: 90_000,
  calibrations: [
    { name: 'a dismissed flag still open', law: FLAGS, history: { constructed: 'a run flags, the owner dismisses twice' }, corrupt: trace => { const prev = trace.find(o => o.checkpoint === 'step 3')!.value as StepView; return trace.map(o => o.checkpoint === 'step 4' ? { ...o, value: { ...prev, results: [true] } } : o); } },
    { name: 'a fixed thread still on the backlog', law: BACKLOG, history: { constructed: 'blocked by a run, fixed by hand' }, corrupt: trace => { const prev = trace.find(o => o.checkpoint === 'step 2')!.value as StepView; return trace.map(o => o.checkpoint === 'step 3' ? { ...o, value: prev } : o); } },
    { name: 'a notice without its date', law: NOTICES, history: { constructed: 'notices on two threads, one with edits' }, corrupt: trace => trace.map(o => o.checkpoint === 'step 5' ? { ...o, value: { ...(o.value as StepView), copies: (o.value as StepView).copies!.map(c => c.replace(/ on 2026-\d\d-\d\d/, '')) } } : o) },
    { name: 'a bulk notice that refuses both', law: BULK, history: { constructed: 'notices on two threads, one with edits' }, corrupt: trace => trace.map(o => o.checkpoint === 'step 5' ? { ...o, value: { ...(o.value as StepView), results: ['unpublished edits', 'unpublished edits'] } } : o) },
  ],
});
