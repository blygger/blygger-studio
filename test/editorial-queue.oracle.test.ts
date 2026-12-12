/**
 * This oracle owns the editorial queue: the open entries `listEditorialQueue`
 * returns after quote-refresh runs, dismissals, the standard actions on
 * blocked threads (replace with notices, mark for editing, withdraw) and the
 * owner's own republishes. It owns `src/editorial-queue.ts`, the queue writes
 * in `runQuoteRefresh` and in publish and withdrawal, the editorial action
 * route, and the notice's words.
 *
 * ```ts
 * await runQuoteRefresh(db, …)                 // → one open flag per quote occurrence it re-baked, with that occurrence's text before and after
 * await dismissEntry(db, id, now)              // → true, and the entry is no longer open; false for an entry already closed
 * POST /editorial-queue/actions { action: 'mark', threads }
 * // → one result per thread, in the order given; exactly one open blocked entry for each blocked thread
 * POST /editorial-queue/actions { action: 'notice', threads }
 * // → each blocked quote occurrence replaced by its class's notice; the thread republished; its blocked entry closed
 * POST /editorial-queue/actions { action: 'withdraw', threads: [t] }
 * // → the thread withdrawn, and the mentions its last real version owed queued again
 * ```
 *
 * Why does a thread's blocked entry close when the owner republishes it by
 * hand, though nobody touched the queue? Because a publish succeeds only when
 * every quote resolves (§10.2): a published thread has nothing blocked, so its
 * entry would otherwise sit open over work already done. The same holds for a
 * withdrawn thread, which nobody will republish.
 *
 * Three parts make the queue. The flag: one per quote occurrence a run
 * re-baked (a newer version, or a withdrawn source's retained pin), open until
 * dismissed. The blocked entry: at most one open per thread, added by a run
 * that finds the thread blocked or by marking it, and closed by the thread's
 * next publish or withdrawal, or by dismissal. The notice: each blocked quote
 * occurrence in the working copy becomes one generated sentence naming why the
 * quote is gone and where it came from, and the thread republishes; other
 * quotes of the same source, and earlier notices, stay.
 *
 * Law "flags": for every history, the open flags are exactly one per quote
 * occurrence any run re-baked and nobody dismissed, each with the quote's
 * origin and that occurrence's text in the version before the run and the
 * version the run published (not a later one). Law "the backlog": the open
 * blocked entries are exactly one per thread that a run found blocked or the
 * owner marked, since that thread's last publish or withdrawal and not
 * dismissed, each naming its blocking quotes by class and origin; marking a
 * thread with nothing blocked is refused, and dismissing an entry that is not
 * open answers false. Law "notices": after every action, each thread's working
 * copy, revision, published version and generated spans are the model's:
 * applying notices to a blocked thread with no unpublished edits republishes it
 * with each blocked occurrence replaced in the working copy by
 * `[TK]impyrt=<notice>[/TK]`, cumulatively; a refusal changes nothing; a save
 * that lands while a notice is applied wins and the notice is refused; a
 * publish that fails puts the working copy back. Law "bulk": an action on
 * several threads, in any order and including withdrawn threads, gives one
 * result per thread in the order given, each the result it would get alone.
 * Law "withdrawal": the editorial withdrawal queues the mentions of the
 * thread's last real version again, whatever their delivery status was.
 * Authority: blygger-spec docs/quote-refresh-plan.md §8.1, §8.7, §9.3, §9.4
 * and §9.6 laws 5, 9, 10 and 11; spec §2.3.6 (a withdrawn item re-sends its
 * mentions); Decision by Venkat Rao (GitHub vgururao), 2026-12-07: the four
 * laws, one queue for flags and blocked entries, withdraw never in bulk, the
 * notice drops the quoted words, retained pins re-baked and flagged; Kyle
 * Mathews's review of #228 (occurrences, overlapping saves, mixed batches).
 *
 * How the oracle knows: each history builds its own sources (two own
 * fragments, one imported item from a subscription titled "Them"), each
 * version holding some of two passages ("Drop." and "Lose."), and up to three
 * threads, withdrawing earlier histories' threads first so runs see only
 * these. A thread may quote two passages of one source. The model replays the
 * plan and predicts, after every step, the open queue, the result of every
 * action and every thread's working copy, revision and publication, all named
 * by role. The driver uses the studio's REST route for marks, notices and
 * withdrawals; an overlapping save calls `applyNotices` with the studio's own
 * republish, after the save it races.
 *
 * Limits: the judgement label is always `not-judged` (no decision model is
 * configured). Quoted sources are fragments. A failed publish is provoked by
 * a database trigger that refuses the thread's next version.
 * Revisions and versions are counted from the thread's first publish.
 */
import { env } from 'cloudflare:test';
import fc from 'fast-check';
import { differs, oracleProperty, pass, violation, type Observation } from '@tanstack/oracles';
import { createSubscription } from '../src/importer/store.ts';
import { runQuoteRefresh, type Republish } from '../src/quote-refresh.ts';
import { applyNotices, dismissEntry, listEditorialQueue, type ActionResult } from '../src/editorial-queue.ts';
import { noticeRepublisher, refreshRepublisher } from '../src/api.ts';
import type { OperationContext } from '../src/operation-types.ts';
import type { ItemRow } from '../src/types.ts';
import { parseScopes } from '../src/tk.ts';

/** The stored records name the working copy's scopes, in order, by output (none stored is aligned: nothing to steer). */
function recordsAligned(row: ItemRow): boolean {
  if (row.tk_records_json === null) return true;
  const stored = (JSON.parse(row.tk_records_json) as { scopes: { o: string | null }[] }).scopes.map(r => r.o);
  const now = parseScopes(row.content_md).scopes.map(sc => sc.output?.trim() ?? null);
  return JSON.stringify(stored) === JSON.stringify(now);
}
import { apiJson, login } from './helpers.ts';

// ---- Histories -------------------------------------------------------------
type Instruction = { op: number; a: number; b: number; flag: boolean };
const instruction = fc.record({ op: fc.integer({ min: 0, max: 16 }), a: fc.nat(2), b: fc.integer({ min: 0, max: 127 }), flag: fc.boolean() });
const histories = fc.array(instruction, { minLength: 1, maxLength: 12 });

type Source = 0 | 1 | 2; // 0, 1 own fragments; 2 imported from "Them"
const SOURCES: Source[] = [0, 1, 2];
type Part = 'whole' | 0 | 1;
type Quote = { source: Source; part: Part };
type Action =
  | { op: 'publish thread'; thread: number; quotes: Quote[]; pasted: boolean }
  | { op: 'new version'; source: Source; remove: Part }
  | { op: 'withdraw source'; source: Source; retain: boolean }
  | { op: 'second subscription' }
  | { op: 'unsubscribe' }
  | { op: 'run'; interject: boolean }
  | { op: 'dismiss'; entry: number }
  | { op: 'dismiss again'; entry: number }
  | { op: 'mark'; threads: number[] }
  | { op: 'notice'; threads: number[] }
  | { op: 'notice racing a save'; thread: number }
  | { op: 'edit thread'; thread: number }
  | { op: 'notice, publish fails'; thread: number }
  | { op: 'notice, a save, publish fails'; thread: number }
  | { op: 'fix and publish'; thread: number }
  | { op: 'withdraw thread'; thread: number }
  | { op: 'editorial withdraw'; thread: number };
type Plan = { actions: Action[] };

// ---- Model -----------------------------------------------------------------
const PASSAGES = ['Drop.', 'Lose.'] as const;
type SourceState = { version: number; passages: [boolean, boolean]; gone: null | 'withdrawn' | 'unsubscribed'; retained: boolean; ambiguous: boolean };
type Line = { quote: Quote; baked: number } | { notice: string };
/** `pasted`: the thread opens with a generated scope whose TK provenance is recorded (tk-records.ts). */
type ThreadState = { lines: Line[]; pasted: boolean; provenance: ('generated' | null)[] | null; dirty: boolean; withdrawn: boolean; at: number; edits: number; revision: number; version: number; generated: number; published: Quote[] };
type Entry = { kind: 'flag'; thread: string; quote: string; oldText: string; newText: string; label: string } | { kind: 'blocked'; thread: string; blockers: string[] };
type State = { sources: SourceState[]; threads: (ThreadState | null)[]; clock: number; queue: Entry[]; dismissed: number };
const fresh = (): State => ({ sources: SOURCES.map(() => ({ version: 1, passages: [true, true], gone: null, retained: false, ambiguous: false })), threads: [null, null, null], clock: 0, queue: [], dismissed: 0 });
const sourceText = (v: number, passages: readonly boolean[]) => [`Keep v${v}.`, ...PASSAGES.filter((_, p) => passages[p])].join(' ');
const ORIGIN = 'https://ORIGIN/', OURS = 'https://studio.example/blyg/';
/** When the history withdraws a source: own items on the 1st, imports on the 2nd (the driver stamps both). */
const WITHDRAWN_ON = ['2026-02-01', '2026-02-01', '2026-02-02'];

type Status = 'current' | 'refreshable' | 'retained' | 'source-withdrawn' | 'source-gone' | 'passage-removed' | 'ambiguous-source';
const BLOCKING: readonly Status[] = ['source-withdrawn', 'source-gone', 'passage-removed', 'ambiguous-source'];
const REBAKED: readonly Status[] = ['refreshable', 'retained'];
/** Each source version's passages, as the plan replays, so a status reads the version a republish would bake. */
type Versions = Map<string, [boolean, boolean]>;
const key = (s: Source, v: number) => `${s}@${v}`;
const initialVersions = (): Versions => new Map(SOURCES.map(s => [key(s, 1), [true, true]]));
/** What a republish would bake (§10.2, §13.4): a retained pin for a withdrawn import, else the current version. */
const held = (s: SourceState) => s.gone === 'withdrawn' && s.retained ? 1 : s.version;
function status(state: State, versions: Versions, q: Quote, at: number): Status {
  const s = state.sources[q.source];
  if (s.ambiguous) return 'ambiguous-source';
  if (s.gone === 'unsubscribed') return 'source-gone';
  if (s.gone === 'withdrawn' && !s.retained) return 'source-withdrawn';
  const h = held(s);
  if (h === at) return 'current';
  const missing = q.part !== 'whole' && !versions.get(key(q.source, h))![q.part];
  if (s.gone) return missing ? 'source-withdrawn' : 'retained';
  return missing ? 'passage-removed' : 'refreshable';
}
const from = (q: Quote) => q.source === 2 ? ' from A' : '';
const quotes = (t: ThreadState) => t.lines.flatMap(l => 'quote' in l ? [l] : []);
const blockersOf = (state: State, versions: Versions, t: ThreadState) => quotes(t).flatMap(l => { const s = status(state, versions, l.quote, l.baked); return BLOCKING.includes(s) ? [`source ${l.quote.source}: ${s}${from(l.quote)}`] : []; });
const quotable = (state: State, versions: Versions, q: Quote) => {
  const s = state.sources[q.source];
  if (s.ambiguous || s.gone === 'unsubscribed' || (s.gone && !s.retained)) return false;
  return q.part === 'whole' || versions.get(key(q.source, held(s)))![q.part];
};
const live = (state: State, k: number) => { const t = state.threads[k]; return t && !t.withdrawn ? t : null; };
const partName = (q: Quote) => q.part === 'whole' ? `source ${q.source}` : `source ${q.source} "${PASSAGES[q.part]}"`;

/** The thread's working copy: each quote's directive (and passage) or its notice; then the comment. */
const directive = (q: Quote) => q.part === 'whole' ? `![[source ${q.source}]]` : `![[source ${q.source}]]\n> ${PASSAGES[q.part]}`;
const PASTED = '[TK]Say a line[=]Generated words.[/TK]';
const workingCopy = (k: number, t: Pick<ThreadState, 'lines' | 'edits' | 'pasted'>) =>
  [...(t.pasted ? [PASTED] : []), ...t.lines.map(l => 'quote' in l ? directive(l.quote) : l.notice), `Comment ${k} e${t.edits}.`].join('\n\n');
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
  for (const l of t.lines) if ('quote' in l) l.baked = held(state.sources[l.quote.source]);
  t.dirty = false; t.at = ++state.clock; t.version++; t.revision++;
  t.published = quotes(t).map(l => l.quote); t.generated = t.lines.filter(l => 'notice' in l).length + (t.pasted ? 1 : 0);
  state.queue = state.queue.filter(e => !(e.kind === 'blocked' && e.thread === `thread ${k}`));
}
function markBlocked(state: State, k: number, blockers: string[]) {
  if (!state.queue.some(e => e.kind === 'blocked' && e.thread === `thread ${k}`)) state.queue.unshift({ kind: 'blocked', thread: `thread ${k}`, blockers });
}
/** The text a reader saw of one quote at a version: the passage for a partial quote, the whole text otherwise. */
const quoteText = (versions: Versions, q: Quote, v: number) => q.part === 'whole' ? sourceText(v, versions.get(key(q.source, v))!) : PASSAGES[q.part];

type Result = true | false | 'nothing blocked' | 'unpublished edits' | 'not a published thread' | 'changed' | 'publish failed' | { status: number };
type ThreadView = { copy: string; dirty: boolean; revision: number; version: number; quotes: string[]; generated: number; withdrawn: boolean; provenance: ('generated' | null)[] | null; records: 'aligned' | 'misaligned' };
type StepView = { queue: Entry[]; results?: Result[]; threads: (ThreadView | null)[]; requeued?: number };
const view = (state: State): (ThreadView | null)[] => state.threads.map((t, k) => t && {
  copy: workingCopy(k, t), dirty: t.dirty, revision: t.revision, version: t.version,
  quotes: t.withdrawn ? [] : t.published.map(partName), generated: t.withdrawn ? 0 : t.generated, withdrawn: t.withdrawn, provenance: t.provenance && [...t.provenance],
  // The stored generation records always describe the working copy's own scopes (src/tk-records.ts), whatever wrote it.
  records: 'aligned',
});

/** The standard notice for thread k, alone: its result, applied to the state. */
function applyNotice(state: State, versions: Versions, k: number, mode: 'plain' | 'race' | 'fail' | 'save then fail'): Result {
  const race = mode === 'race';
  const t = live(state, k);
  if (!t) return 'not a published thread';
  // The notice reads the thread first; a racing save lands before its write, and is made either way.
  const b = blockersOf(state, versions, t), dirty = t.dirty;
  if (race) { t.edits++; t.dirty = true; t.revision++; }
  if (!b.length) return 'nothing blocked';
  if (dirty) return 'unpublished edits';
  if (race) return 'changed';
  // The rewrite is saved, the publish fails, and the working copy it replaced is put back.
  if (mode === 'fail') { t.revision += 2; return 'publish failed'; }
  // An editor's save lands after the rewrite is saved and before the publish fails: the save wins, and nothing is put back over it.
  if (mode === 'save then fail') { t.edits++; t.dirty = true; t.revision += 2; return 'publish failed'; }
  const noticed = quotes(t).filter(l => BLOCKING.includes(status(state, versions, l.quote, l.baked))).length;
  t.lines = t.lines.map(l => { if (!('quote' in l)) return l; const s = status(state, versions, l.quote, l.baked); return BLOCKING.includes(s) ? { notice: notice(state, l.quote, s) } : l; });
  // Each notice is a new scope after the pasted one; provenance takes a null for it, and the pasted entry stays first.
  if (t.provenance) t.provenance.push(...Array.from({ length: noticed }, () => null));
  t.revision++;
  publishThread(state, k);
  return true;
}
function applyMark(state: State, versions: Versions, k: number): Result {
  const t = live(state, k);
  if (!t) return 'not a published thread';
  const b = blockersOf(state, versions, t);
  if (!b.length) return 'nothing blocked';
  markBlocked(state, k, b);
  return true;
}
function withdrawThread(state: State, k: number) {
  const t = state.threads[k]!;
  t.withdrawn = true; t.version++; t.revision++; t.dirty = true;
  state.queue = state.queue.filter(e => !(e.kind === 'blocked' && e.thread === `thread ${k}`));
}

function apply(state: State, versions: Versions, action: Action): StepView {
  let results: Result[] | undefined, requeued: number | undefined;
  switch (action.op) {
    case 'publish thread': state.threads[action.thread] = { lines: action.quotes.map(quote => ({ quote, baked: 0 })), pasted: action.pasted, provenance: action.pasted ? ['generated'] : null, dirty: false, withdrawn: false, at: 0, edits: 0, revision: -1, version: -1, generated: 0, published: [] }; publishThread(state, action.thread); break;
    case 'new version': {
      const s = state.sources[action.source]; s.version++;
      if (action.remove !== 'whole') s.passages[action.remove] = false;
      versions.set(key(action.source, s.version), [...s.passages]);
      break;
    }
    case 'withdraw source': { const s = state.sources[action.source]; if (action.source === 2) s.version++; s.gone = 'withdrawn'; s.retained = action.retain; break; }
    case 'second subscription': state.sources[2].ambiguous = true; break;
    case 'unsubscribe': state.sources[2].gone = 'unsubscribed'; break;
    case 'run': {
      const order = state.threads.map((t, k) => ({ t, k })).filter(({ t }) => t && !t.withdrawn).sort((x, y) => x.t!.at - y.t!.at);
      const flags: Entry[] = [];
      let interjected = false;
      for (const { t, k } of order) {
        const blockers = blockersOf(state, versions, t!);
        if (blockers.length) { markBlocked(state, k, blockers); continue; }
        const rebaked = quotes(t!).filter(l => REBAKED.includes(status(state, versions, l.quote, l.baked)));
        if (!rebaked.length || t!.dirty) continue;
        for (const l of rebaked) flags.push({ kind: 'flag', thread: `thread ${k}${from(l.quote)}`, quote: `source ${l.quote.source}`, oldText: quoteText(versions, l.quote, l.baked), newText: quoteText(versions, l.quote, held(state.sources[l.quote.source])), label: 'not-judged' });
        publishThread(state, k);
        // The owner republishes the first refreshed thread without its first quote before the run reads its flags.
        if (action.interject && !interjected && quotes(t!).length >= 2) {
          interjected = true;
          t!.lines.splice(t!.lines.indexOf(quotes(t!)[0]), 1); t!.edits++; t!.revision++;
          publishThread(state, k);
        }
      }
      state.queue.unshift(...flags.reverse());
      break;
    }
    case 'dismiss': state.queue.splice(action.entry, 1); state.dismissed++; results = [true]; break;
    case 'dismiss again': results = [false]; break;
    case 'mark': results = action.threads.map(k => applyMark(state, versions, k)); break;
    case 'notice': results = action.threads.map(k => applyNotice(state, versions, k, 'plain')); break;
    case 'notice racing a save': results = [applyNotice(state, versions, action.thread, 'race')]; break;
    case 'notice, publish fails': results = [applyNotice(state, versions, action.thread, 'fail')]; break;
    case 'notice, a save, publish fails': results = [applyNotice(state, versions, action.thread, 'save then fail')]; break;
    case 'edit thread': { const t = state.threads[action.thread]!; t.edits++; t.dirty = true; t.revision++; break; }
    case 'fix and publish': { const t = state.threads[action.thread]!; t.lines = t.lines.filter(l => !('quote' in l) || quotable(state, versions, l.quote)); t.edits++; t.revision++; publishThread(state, action.thread); break; }
    case 'withdraw thread': withdrawThread(state, action.thread); break;
    case 'editorial withdraw': {
      // The last real version's remote references are queued again: one row per remote target.
      requeued = state.threads[action.thread]!.published.some(q => q.source === 2) ? 1 : 0;
      withdrawThread(state, action.thread); results = [true]; break;
    }
  }
  return { queue: structuredClone(state.queue), ...(results ? { results } : {}), threads: view(state), ...(requeued !== undefined ? { requeued } : {}) };
}
function model({ actions }: Plan): StepView[] {
  const state = fresh(), versions = initialVersions();
  return actions.map(a => apply(state, versions, a));
}

const PARTS: Part[] = ['whole', 0, 1];
function decode(ins: Instruction, state: State, versions: Versions): Action | null {
  const k = ins.a, t = live(state, k), source = SOURCES[ins.b % 3], s = state.sources[source], imported = state.sources[2];
  // A selection: existing threads (withdrawn ones too), in an order the flag can reverse.
  const existing = [0, 1, 2].filter(i => state.threads[i] && ins.b & (1 << i));
  const selection = ins.flag ? existing.reverse() : existing;
  switch (ins.op) {
    case 0: {
      if (state.threads[k]) return null;
      // b ≥ 32: source b%3's two passages (bit 4 reverses them). Otherwise bits 0–2 pick sources 0–2; bit 3 makes sources 0
      // and 2 partial, quoting 'Drop.', or 'Lose.' with bit 4.
      const picked: Quote[] = ins.b & 32
        ? (ins.b & 16 ? [1, 0] as const : [0, 1] as const).map(part => ({ source, part }))
        : SOURCES.filter(x => ins.b & (1 << x)).map(x => ({ source: x, part: ins.b & 8 && x !== 1 ? (ins.b & 16 ? 1 : 0) : 'whole' }));
      const qs = picked.filter(q => quotable(state, versions, q));
      // b ≥ 64: the thread opens with pasted generated text.
      return qs.length ? { op: 'publish thread', thread: k, quotes: qs, pasted: (ins.b & 64) !== 0 } : null;
    }
    // (b >> 2) % 3: 0 keeps both passages, 1 removes 'Drop.', 2 removes 'Lose.'.
    case 1: return !s.gone && !s.ambiguous ? { op: 'new version', source, remove: PARTS[(ins.b >> 2) % 3] } : null;
    case 2: return !s.gone && !s.ambiguous && ins.flag ? { op: 'withdraw source', source, retain: source === 2 && ins.a === 1 } : null;
    case 3: return { op: 'run', interject: ins.flag };
    case 4: return state.queue.length ? { op: 'dismiss', entry: ins.b % state.queue.length } : null;
    case 5: return selection.length ? { op: 'mark', threads: selection } : null;
    case 6: return selection.length ? { op: 'notice', threads: selection } : null;
    case 7: return t ? { op: 'edit thread', thread: k } : null;
    case 8: return t && quotes(t).some(l => quotable(state, versions, l.quote)) ? { op: 'fix and publish', thread: k } : null;
    case 9: return t && ins.flag ? { op: 'withdraw thread', thread: k } : null;
    case 10: return !imported.gone && !imported.ambiguous && ins.flag ? { op: 'second subscription' } : null;
    case 11: return !imported.gone && !imported.ambiguous && ins.flag ? { op: 'unsubscribe' } : null;
    case 12: return state.dismissed ? { op: 'dismiss again', entry: ins.b % state.dismissed } : null;
    case 13: return t ? { op: 'notice racing a save', thread: k } : null;
    case 14: return t ? { op: 'notice, publish fails', thread: k } : null;
    case 15: return t && ins.flag ? { op: 'editorial withdraw', thread: k } : null;
    case 16: return t ? { op: 'notice, a save, publish fails', thread: k } : null;
  }
  return null;
}
function resolve(history: Instruction[]): Plan {
  const state = fresh(), versions = initialVersions(), actions: Action[] = [];
  for (const ins of history) { const a = decode(ins, state, versions); if (a) { apply(state, versions, a); actions.push(a); } }
  return { actions };
}

// ---- Driver ----------------------------------------------------------------
let historyCount = 0;
const T0 = Date.parse('2026-01-01T00:00:00Z');

/** A fixture step that did not complete: not evidence about the queue. */
class FixtureError extends Error {}

async function driver({ actions }: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const n = ++historyCount, cookie = await login();
  const call = (method: string, path: string, body?: unknown) => apiJson(cookie, method, `/blyg/api${path}`, body);
  const ok = async (method: string, path: string, body?: unknown) => {
    const res = await call(method, path, body);
    if (res.status >= 300) throw new FixtureError(`${method} ${path}: ${res.status} ${JSON.stringify(res.json)}`);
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
    const ids: string[] = [], threads: (string | null)[] = [null, null, null], dismissed: string[] = [], state = fresh(), versions = initialVersions();
    const base: { revision: number; version: number }[] = [];
    const full = sourceText(1, [true, true]);
    for (const s of SOURCES) {
      if (s < 2) { const id = (await ok('POST', '/items', { contentMd: full })).id as string; await ok('POST', `/items/${id}/publish`, {}); ids.push(id); continue; }
      const id = `${String(n).padStart(24, '0')}eq`; ids.push(id);
      await env.DB.prepare("INSERT INTO imported_items (subscription_id, remote_id, kind, state, version, observed_at, content_md, content_html, l0, page) VALUES (?, ?, 'fragment', 'current', 1, '2026-01-01T00:00:00Z', ?, ?, 0, ?)").bind(sub.id, id, full, `<p>${full}</p>`, `f/${id}/`).run();
    }
    /** Ids, origins and hosts named by role, so two runs of one history give the same trace. */
    const roles = (text: string) => {
      // The studio's route names its own pages from the request (helpers.ts BASE).
      let out = text.replaceAll(origin, ORIGIN).replaceAll(host, 'ORIGIN').replaceAll('https://example.com/blyg/', OURS);
      for (const [s, id] of ids.entries()) out = out.replaceAll(id, `source ${s}`);
      return out;
    };
    const byId = (text: string) => text.replace(/source (\d)/g, (_m, s) => ids[Number(s)]);
    const textOf = (k: number, t: Pick<ThreadState, 'lines' | 'edits'>) => byId(workingCopy(k, { ...t, pasted: state.threads[k]?.pasted ?? false }));
    const stamp = async (k: number) => {
      await env.DB.prepare("UPDATE versions SET published_at = ? WHERE item_id = ? AND version = (SELECT version FROM items WHERE id = ?)").bind(new Date(T0 + state.threads[k]!.at * 60_000).toISOString(), threads[k], threads[k]).run();
    };
    const item = async (k: number) => (await env.DB.prepare('SELECT * FROM items WHERE id = ?').bind(threads[k]).first<ItemRow>())!;
    // A success that publishes (a notice, a withdrawal) names the version it published; a mark publishes nothing.
    const named = (r: ActionResult, publishes = true): Result => r.ok ? (!publishes || typeof r.version === 'number' ? true : 'publish failed')
      : /unpublished edits/.test(r.error) ? 'unpublished edits'
      : /nothing in this thread is blocked/.test(r.error) ? 'nothing blocked'
      : /is not a published thread/.test(r.error) ? 'not a published thread'
      : /changed while/.test(r.error) ? 'changed'
      : 'publish failed';
    const action$ = async (body: { action: string; threads: number[] }) => {
      const res = await call('POST', '/editorial-queue/actions', { action: body.action, threads: body.threads.map(k => threads[k]) });
      return res.status === 200 ? (res.json.results as ActionResult[]).map(r => named(r, body.action !== 'mark')) : [{ status: res.status } as Result];
    };
    const threadViews = async (): Promise<(ThreadView | null)[]> => Promise.all([0, 1, 2].map(async k => {
      if (!threads[k]) return null;
      const row = await item(k);
      const v = await env.DB.prepare('SELECT transclusions, generated_json FROM versions WHERE item_id = ? AND version = ?').bind(threads[k], row.version).first<{ transclusions: string | null; generated_json: string | null }>();
      const entries = JSON.parse(v?.transclusions ?? '[]') as { id: string; selector?: { exact: string } }[];
      return {
        copy: roles(row.content_md), dirty: row.dirty === 1, revision: row.revision - base[k].revision, version: row.version - base[k].version,
        quotes: entries.map(e => roles(e.id) + (e.selector ? ` "${e.selector.exact}"` : '')), generated: (JSON.parse(v?.generated_json ?? '[]') as unknown[]).length, withdrawn: row.status === 'withdrawn',
        provenance: row.tk_provenance_json === null ? null : (JSON.parse(row.tk_provenance_json) as unknown[]).map(e => e ? 'generated' as const : null),
        records: recordsAligned(row) ? 'aligned' : 'misaligned',
      };
    }));
    for (const [step, action] of actions.entries()) {
      let results: Result[] | undefined, requeued: number | undefined;
      const before = await Promise.all([0, 1, 2].map(async k => threads[k] ? (await item(k)).version : 0));
      switch (action.op) {
        case 'publish thread': {
          const lines = action.quotes.map(quote => ({ quote, baked: 0 }));
          const id = (await ok('POST', '/items', { kind: 'thread', contentMd: byId(workingCopy(action.thread, { lines, edits: 0, pasted: action.pasted })) })).id as string;
          // The generated scope's provenance, as generation records it, before the first publish discloses it.
          if (action.pasted) await env.DB.prepare('UPDATE items SET tk_provenance_json = ? WHERE id = ?').bind(JSON.stringify([{ sources: [], model: 'pasted-model', at: '2026-01-01T00:00:00Z' }]), id).run();
          await ok('POST', `/items/${id}/publish`, {}); threads[action.thread] = id;
          const row = await item(action.thread); base[action.thread] = { revision: row.revision, version: row.version };
          break;
        }
        case 'new version': {
          const s = state.sources[action.source], passages: [boolean, boolean] = [...s.passages];
          if (action.remove !== 'whole') passages[action.remove] = false;
          const text = sourceText(s.version + 1, passages);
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
            const keep = action.retain ? full : '';
            await env.DB.prepare("UPDATE imported_items SET state = 'tombstone', version = version + 1, pinned_version_retained = ?, content_md = ?, content_html = ?, observed_at = ? WHERE subscription_id = ? AND remote_id = ?")
              .bind(action.retain ? 1 : null, keep, keep ? `<p>${keep}</p>` : '', `${WITHDRAWN_ON[2]}T00:00:00Z`, sub.id, ids[2]).run();
          }
          break;
        case 'second subscription': {
          const s = state.sources[2], text = sourceText(s.version, s.passages), at = `https://again${n}.example/`;
          const other = await createSubscription(env.DB, { kind: 'blyg', origin: at, feedUrl: `${at}feed.xml`, title: 'Again' });
          await env.DB.prepare("INSERT INTO imported_items (subscription_id, remote_id, kind, state, version, observed_at, content_md, content_html, l0) VALUES (?, ?, 'fragment', 'current', ?, '2026-01-01T00:00:00Z', ?, ?, 0)").bind(other.id, ids[2], s.version, text, `<p>${text}</p>`).run();
          break;
        }
        case 'unsubscribe': await env.DB.prepare('DELETE FROM imported_items WHERE subscription_id = ?').bind(sub.id).run(); break;
        case 'run': {
          const production = refreshRepublisher(context);
          let interjected = false;
          const republish: Republish = async (row, note, expect) => {
            const outcome = await production(row, note, expect);
            const k = threads.indexOf(row.id), t = state.threads[k]!;
            if (action.interject && outcome.ok && !interjected && quotes(t).length >= 2) {
              // The owner's own publish lands before the run reads its flags.
              interjected = true;
              const lines = t.lines.filter(l => l !== quotes(t)[0]);
              await ok('PATCH', `/items/${row.id}`, { contentMd: textOf(k, { lines, edits: t.edits + 1 }) });
              await ok('POST', `/items/${row.id}/publish`, {});
            }
            return outcome;
          };
          await runQuoteRefresh(env.DB, { trigger: 'manual', limit: 3, mentionCap: 20, now: () => new Date() }, republish);
          break;
        }
        case 'dismiss': { const open = await listEditorialQueue(env.DB); dismissed.push(open[action.entry].id); results = [await dismissEntry(env.DB, open[action.entry].id, new Date().toISOString())]; break; }
        case 'dismiss again': results = [await dismissEntry(env.DB, dismissed[action.entry], new Date().toISOString())]; break;
        case 'mark': results = await action$({ action: 'mark', threads: action.threads }); break;
        case 'notice': results = await action$({ action: 'notice', threads: action.threads }); break;
        case 'notice racing a save': {
          // The notice is built from the thread as read; the editor's save lands before its write.
          const t = state.threads[action.thread]!, read = await item(action.thread), production = noticeRepublisher(context);
          const out = await applyNotices(env.DB, [read], OURS, async (row, md, provenance, note) => {
            await ok('PATCH', `/items/${row.id}`, { contentMd: textOf(action.thread, { lines: t.lines, edits: t.edits + 1 }) });
            return production(row, md, provenance, note);
          });
          // Refused before its write (nothing blocked, or edits already there): the save had nothing to race, so it lands now.
          if (!out[0].ok && !/changed while/.test(out[0].error)) await ok('PATCH', `/items/${read.id}`, { contentMd: textOf(action.thread, { lines: t.lines, edits: t.edits + 1 }) });
          results = out.map(r => named(r));
          break;
        }
        case 'edit thread': { const t = state.threads[action.thread]!; await ok('PATCH', `/items/${threads[action.thread]}`, { contentMd: textOf(action.thread, { lines: t.lines, edits: t.edits + 1 }) }); break; }
        case 'notice, publish fails': {
          // Any publish failure will do: the database refuses this thread's next version, once.
          await env.DB.prepare(`CREATE TRIGGER oracle_publish_fails BEFORE INSERT ON versions WHEN NEW.item_id = '${threads[action.thread]}' BEGIN SELECT RAISE(ABORT, 'oracle: publish refused'); END`).run();
          try { results = await action$({ action: 'notice', threads: [action.thread] }); }
          finally { await env.DB.prepare('DROP TRIGGER IF EXISTS oracle_publish_fails').run(); }
          break;
        }
        case 'notice, a save, publish fails': {
          // The editor's save lands just after the notice writes the rewrite (a trigger on that write makes it, with the
          // working copy's TK state as it was), and the database then refuses the thread's next version.
          const t = state.threads[action.thread]!, id = threads[action.thread];
          const saved = textOf(action.thread, { lines: t.lines, edits: t.edits + 1 }).replace(/'/g, "''");
          await env.DB.prepare(`CREATE TRIGGER oracle_save_lands AFTER UPDATE OF content_md ON items WHEN NEW.id = '${id}' AND NEW.content_md <> OLD.content_md BEGIN UPDATE items SET content_md = '${saved}', tk_provenance_json = OLD.tk_provenance_json, tk_records_json = OLD.tk_records_json, dirty = 1, revision = revision + 1 WHERE id = NEW.id; END`).run();
          await env.DB.prepare(`CREATE TRIGGER oracle_publish_fails BEFORE INSERT ON versions WHEN NEW.item_id = '${id}' BEGIN SELECT RAISE(ABORT, 'oracle: publish refused'); END`).run();
          try { results = await action$({ action: 'notice', threads: [action.thread] }); }
          finally {
            await env.DB.prepare('DROP TRIGGER IF EXISTS oracle_save_lands').run();
            await env.DB.prepare('DROP TRIGGER IF EXISTS oracle_publish_fails').run();
          }
          break;
        }
        case 'fix and publish': {
          const t = state.threads[action.thread]!;
          const lines = t.lines.filter(l => !('quote' in l) || quotable(state, versions, l.quote));
          await ok('PATCH', `/items/${threads[action.thread]}`, { contentMd: textOf(action.thread, { lines, edits: t.edits + 1 }) });
          await ok('POST', `/items/${threads[action.thread]}/publish`, {}); break;
        }
        case 'withdraw thread': await ok('POST', `/items/${threads[action.thread]}/withdraw`, {}); break;
        case 'editorial withdraw': {
          // Whatever the earlier deliveries did, mark every row this thread owes as spent; a requeue resets it.
          await env.DB.prepare("UPDATE mentions_out SET status = 'failed', attempts = 7 WHERE item_id = ?").bind(threads[action.thread]).run();
          results = await action$({ action: 'withdraw', threads: [action.thread] });
          await Promise.all(deferred.splice(0));
          requeued = (await env.DB.prepare("SELECT COUNT(*) AS n FROM mentions_out WHERE item_id = ? AND attempts <> 7").bind(threads[action.thread]).first<{ n: number }>())!.n;
          break;
        }
      }
      await Promise.all(deferred.splice(0));
      apply(state, versions, action);
      // Threads published in this step take the history's clock, so runs order by the plan.
      for (const k of [0, 1, 2]) if (threads[k] && (await item(k)).version !== before[k] && !state.threads[k]!.withdrawn) await stamp(k);
      const nm = new Map<string, string>(threads.flatMap((id, k) => id ? [[id, `thread ${k}`] as const] : []));
      const fromA = (o?: string) => o === origin ? ' from A' : o ? ` from ${o}` : '';
      const queue = (await listEditorialQueue(env.DB)).map((e): Entry => e.kind === 'flag'
        ? { kind: 'flag', thread: `${nm.get(e.thread) ?? e.thread}${fromA(e.quote!.origin)}`, quote: roles(e.quote!.id), oldText: e.quote!.oldText, newText: e.quote!.newText, label: e.quote!.label }
        : { kind: 'blocked', thread: nm.get(e.thread) ?? e.thread, blockers: (e.blockers ?? []).map(b => `${roles(b.id)}: ${b.class}${fromA(b.origin)}`) });
      observe(`step ${step}`, { queue, ...(results ? { results } : {}), threads: await threadViews(), ...(requeued !== undefined ? { requeued } : {}) });
    }
  } catch (error) {
    observe(error instanceof FixtureError ? 'fixture error' : 'runtime error', error instanceof Error ? error.message : String(error));
  }
}

// ---- Check -----------------------------------------------------------------
const FLAGS = 'flags', BACKLOG = 'the backlog', NOTICES = 'notices', BULK = 'bulk', WITHDRAWAL = 'withdrawal', FIXTURE = 'fixture';
const value = (trace: readonly Observation[], checkpoint: string) => trace.find(o => o.checkpoint === checkpoint)?.value;

function check(plan: Plan, trace: readonly Observation[], expected: StepView[]) {
  // A fixture step that failed says nothing about the queue; production throwing is evidence against it.
  const fixture = value(trace, 'fixture error');
  if (fixture !== undefined) return violation('fixture error', `the history could not be built: ${String(fixture)}`, FIXTURE);
  const runtime = value(trace, 'runtime error');
  if (runtime !== undefined) return violation('runtime error', `production threw: ${String(runtime)}`, NOTICES);
  // Replays the model to know each action's starting state.
  const state = fresh(), versions = initialVersions();
  for (const [i, action] of plan.actions.entries()) {
    const before = structuredClone(state), beforeVersions = new Map(versions);
    apply(state, versions, action);
    const seen = value(trace, `step ${i}`) as StepView | undefined;
    const want = expected[i];
    if (!seen) return violation(`step ${i}`, 'the step was not observed', FIXTURE);
    if (action.op === 'mark' || action.op === 'notice') {
      // Each thread alone, from the state the action started in, in the order given.
      const alone = action.threads.map(k => apply(structuredClone(before), new Map(beforeVersions), { ...action, threads: [k] }).results![0]);
      const bulk = differs(`step ${i}`, BULK, seen.results, alone, 'a thread got a different result in the bulk action than alone, or a result is missing');
      if (bulk) return bulk;
    }
    const flags = differs(`step ${i}`, FLAGS, seen.queue.filter(e => e.kind === 'flag'), want.queue.filter(e => e.kind === 'flag'));
    if (flags) return flags;
    const backlogResults = action.op === 'mark' || action.op === 'dismiss' || action.op === 'dismiss again';
    const blocked = differs(`step ${i}`, BACKLOG, { queue: seen.queue.filter(e => e.kind === 'blocked'), results: backlogResults ? seen.results : undefined }, { queue: want.queue.filter(e => e.kind === 'blocked'), results: backlogResults ? want.results : undefined });
    if (blocked) return blocked;
    if (action.op === 'editorial withdraw') {
      const withdrawal = differs(`step ${i}`, WITHDRAWAL, { results: seen.results, requeued: seen.requeued }, { results: want.results, requeued: want.requeued });
      if (withdrawal) return withdrawal;
    }
    const notices = differs(`step ${i}`, NOTICES, { results: seen.results, threads: seen.threads }, { results: want.results, threads: want.threads });
    if (notices) return notices;
  }
  return pass;
}

// ---- Reach -----------------------------------------------------------------
const STATES = [
  'marked with an import', 'flag from a run', 'flag from a retained pin', 'flags for two passages of one source', 'owner publish before flags', 'flag dismissed', 'dismissed twice',
  'blocked by a run', 'marked by the owner', 'mark refused', 'closed by a publish', 'closed by withdrawal',
  'notice applied', 'notice refused for edits', 'notice refused for nothing blocked', 'notice for one of two passages', 'second notice keeps the first', 'repeat notice refused', 'notice lost to a save', 'notice publish failed', 'a save between the notice and its failed publish',
  'notice for an own withdrawal', 'notice for an import withdrawal', 'notice for a gone source', 'notice for an ambiguous source', 'notice for a removed passage',
  'bulk of two', 'bulk with a withdrawn thread', 'bulk in reverse order', 'editorial withdrawal requeues', 'notice after pasted text',
];
/** Entries keyed stably: a reach is a new key, or a key whose count grew. */
const counts = (queue: Entry[]) => { const m = new Map<string, number>(); for (const e of queue) { const k = JSON.stringify(e); m.set(k, (m.get(k) ?? 0) + 1); } return m; };
const grew = (prev: Entry[], now: Entry[], pick: (e: Entry) => boolean) => { const p = counts(prev); return [...counts(now)].some(([k, c]) => pick(JSON.parse(k) as Entry) && c > (p.get(k) ?? 0)); };
function reached(plan: Plan, _trace: readonly Observation[], expected: StepView[]) {
  const out = new Set<string>();
  plan.actions.forEach((a, i) => {
    const prevView = i ? expected[i - 1] : { queue: [] as Entry[], threads: [null, null, null] as (ThreadView | null)[] }, prev = prevView.queue, now = expected[i].queue, r = expected[i].results ?? [];
    const newFlags = now.filter((e, j) => e.kind === 'flag' && grew(prev, now.slice(0, j + 1), x => x.kind === 'flag'));
    if (a.op === 'run' && grew(prev, now, e => e.kind === 'flag')) out.add('flag from a run');
    if (a.op === 'run' && grew(prev, now, e => e.kind === 'flag' && e.newText === sourceText(1, [true, true]) && e.oldText !== e.newText)) out.add('flag from a retained pin');
    if (a.op === 'run' && newFlags.some(e => e.kind === 'flag' && e.oldText === 'Drop.') && newFlags.some(e => e.kind === 'flag' && e.oldText === 'Lose.')) out.add('flags for two passages of one source');
    if (a.op === 'run' && a.interject && expected[i].threads.some((t, k) => t && prevView.threads[k] && t.version - prevView.threads[k]!.version === 2)) out.add('owner publish before flags');
    if (a.op === 'run' && grew(prev, now, e => e.kind === 'blocked')) out.add('blocked by a run');
    if (a.op === 'dismiss' && prev[a.entry]?.kind === 'flag') out.add('flag dismissed');
    if (a.op === 'dismiss again') out.add('dismissed twice');
    if (a.op === 'mark' && r.includes(true)) out.add('marked by the owner');
    if (a.op === 'mark' && grew(prev, now, e => e.kind === 'blocked' && e.blockers.some(b => b.includes(' from A')))) out.add('marked with an import');
    if (a.op === 'mark' && r.includes('nothing blocked')) out.add('mark refused');
    if (a.op === 'fix and publish' && prev.some(e => e.kind === 'blocked' && e.thread === `thread ${a.thread}`)) out.add('closed by a publish');
    if ((a.op === 'withdraw thread' || a.op === 'editorial withdraw') && prev.some(e => e.kind === 'blocked' && e.thread === `thread ${a.thread}`)) out.add('closed by withdrawal');
    if (a.op === 'editorial withdraw' && expected[i].requeued) out.add('editorial withdrawal requeues');
    if (a.op === 'notice racing a save' && r[0] === 'changed') out.add('notice lost to a save');
    if (a.op === 'notice, publish fails' && r[0] === 'publish failed') out.add('notice publish failed');
    if (a.op === 'notice, a save, publish fails' && r[0] === 'publish failed') out.add('a save between the notice and its failed publish');
    if (a.op === 'notice') {
      if (r.includes(true)) out.add('notice applied');
      if (r.includes('unpublished edits')) out.add('notice refused for edits');
      if (r.includes('nothing blocked')) out.add('notice refused for nothing blocked');
      if (a.threads.length >= 2) out.add('bulk of two');
      if (a.threads.some(k => prevView.threads[k]?.withdrawn)) out.add('bulk with a withdrawn thread');
      if (a.threads.some((k, j) => j && k < a.threads[j - 1])) out.add('bulk in reverse order');
      a.threads.forEach((k, j) => {
        const was = prevView.threads[k], is = expected[i].threads[k];
        if (!was || !is || was.withdrawn) return;
        const base = (q: string) => q.split(' "')[0];
        if (r[j] === true && was.quotes.some(q => was.quotes.filter(x => base(x) === base(q)).length >= 2 && is.quotes.some(x => base(x) === base(q)))) out.add('notice for one of two passages');
        if (r[j] === true && was.generated > (was.provenance ? 1 : 0)) out.add('second notice keeps the first');
        if (r[j] === true && was.provenance) out.add('notice after pasted text');
        if (r[j] === 'nothing blocked' && was.generated > 0) out.add('repeat notice refused');
        if (r[j] === true) {
          if (/an earlier post here.*withdrawn on/.test(is.copy) && !/an earlier post here.*withdrawn on/.test(was.copy)) out.add('notice for an own withdrawal');
          if (/\[Them\].*withdrawn on/.test(is.copy)) out.add('notice for an import withdrawal');
          if (/from ORIGIN stood here/.test(is.copy)) out.add('notice for a gone source');
          if (/told apart/.test(is.copy)) out.add('notice for an ambiguous source');
          if (/passage was later removed/.test(is.copy)) out.add('notice for a removed passage');
        }
      });
    }
    if (a.op === 'mark' && a.threads.length >= 2) out.add('bulk of two');
    if (a.op === 'mark' && a.threads.some(k => prevView.threads[k]?.withdrawn)) out.add('bulk with a withdrawn thread');
  });
  return out;
}

// ---- Constructed histories -------------------------------------------------
// op 0 publish (see decode), 1 new version (b%3 source; (b>>2)%3: 0 keeps both passages, 1 removes 'Drop.', 2 removes 'Lose.'),
// 2 withdraw source (flag; a=1 retains an import's v1), 3 run (flag: the owner publishes before flags), 4 dismiss, 5 mark /
// 6 notice (b: thread bitmask; flag reverses), 7 edit, 8 fix and publish, 9 withdraw thread (flag), 10 second subscription
// (flag), 11 unsubscribe (flag), 12 dismiss again, 13 notice racing a save, 14 notice whose publish fails, 15 editorial withdraw (flag), 16 a save between the notice's write and its failed publish.
// New versions of source 0: b=0 keeps both, b=6 removes 'Drop.', b=9 removes 'Lose.'; of source 2: b=2 keeps, b=5 removes 'Drop.'.
const I = (op: number, a: number, b: number, flag: boolean): Instruction => ({ op, a, b, flag });
/** Thread 0 quoting source 0's 'Drop.' and then its 'Lose.'. */
const TWO_PASSAGES = I(0, 0, 33, false);
const constructed = [
  { name: 'a run flags, the owner dismisses twice', enters: ['flag from a run', 'flag dismissed', 'dismissed twice'], build: () => [I(0, 0, 5, false), I(1, 0, 0, true), I(1, 0, 2, true), I(3, 0, 0, false), I(4, 0, 0, false), I(12, 0, 0, false)] },
  { name: 'withdrawn with v1 retained', enters: ['flag from a retained pin'], build: () => [I(1, 0, 2, true), I(0, 0, 4, false), I(2, 1, 2, true), I(3, 0, 0, false)] },
  { name: 'the owner marks a thread whose import was withdrawn', enters: ['marked with an import', 'marked by the owner'], build: () => [I(0, 0, 4, false), I(2, 0, 2, true), I(5, 0, 1, false)] },
  { name: 'blocked by a run, fixed by hand', enters: ['blocked by a run', 'closed by a publish'], build: () => [I(0, 0, 3, false), I(2, 0, 0, true), I(3, 0, 0, false), I(8, 0, 0, false)] },
  { name: 'marked, refused for a clean thread, then withdrawn', enters: ['marked by the owner', 'mark refused', 'bulk of two', 'closed by withdrawal'], build: () => [I(0, 0, 1, false), I(0, 1, 2, false), I(2, 0, 0, true), I(5, 0, 3, false), I(9, 0, 0, true)] },
  { name: 'notices on two threads, one with edits', enters: ['notice applied', 'notice refused for edits', 'bulk of two', 'notice for an own withdrawal'], build: () => [I(0, 0, 3, false), I(0, 1, 13, false), I(2, 0, 0, true), I(1, 0, 5, false), I(7, 1, 0, false), I(6, 0, 3, false)] },
  { name: 'notices for an import withdrawn and a removed passage, one clean', enters: ['notice for an import withdrawal', 'notice for a removed passage', 'notice refused for nothing blocked', 'bulk in reverse order'], build: () => [I(0, 0, 4, false), I(0, 1, 9, false), I(0, 2, 2, false), I(2, 0, 2, true), I(1, 0, 6, false), I(6, 0, 7, true)] },
  { name: 'notice for an ambiguous source', enters: ['notice for an ambiguous source'], build: () => [I(0, 0, 4, false), I(10, 0, 0, true), I(6, 0, 1, false), I(0, 1, 1, false)] },
  { name: 'notice for an unsubscribed source', enters: ['notice for a gone source'], build: () => [I(0, 0, 4, false), I(11, 0, 0, true), I(6, 0, 1, false)] },
  { name: 'two passages of one source: one removed, noticed, then the other', enters: ['notice for one of two passages', 'second notice keeps the first', 'repeat notice refused', 'notice applied'], build: () => [TWO_PASSAGES, I(1, 0, 6, false), I(6, 0, 1, false), I(6, 0, 1, false), I(1, 0, 9, false), I(6, 0, 1, false)] },
  { name: 'two passages of one source re-baked, the owner publishing before flags', enters: ['flags for two passages of one source', 'owner publish before flags'], build: () => [TWO_PASSAGES, I(1, 0, 0, false), I(3, 0, 0, true)] },
  { name: 'the later passage blocked first, behind a quote of another source', enters: ['notice for one of two passages', 'notice applied'], build: () => [TWO_PASSAGES, I(0, 1, 3, false), I(1, 0, 9, false), I(2, 0, 1, true), I(6, 0, 3, false)] },
  { name: 'a notice in a thread that opens with pasted generated text', enters: ['notice applied', 'notice after pasted text'], build: () => [I(0, 0, 64 + 1, false), I(0, 1, 1, false), I(2, 0, 0, true), I(6, 0, 3, false)] },
  { name: 'a save lands while a notice is applied', enters: ['notice lost to a save'], build: () => [I(0, 0, 1, false), I(2, 0, 0, true), I(13, 0, 0, false)] },
  { name: 'the notice\'s publish fails', enters: ['notice publish failed'], build: () => [I(0, 0, 1, false), I(2, 0, 0, true), I(14, 0, 0, false)] },
  // The rewrite's records differ from the copy's (a null for the notice's scope): the failed publish puts the copy's back with its text.
  { name: 'the notice\'s publish fails after pasted text', enters: ['notice publish failed', 'notice after pasted text'], build: () => [I(0, 0, 64 + 1, false), I(2, 0, 0, true), I(14, 0, 0, false), I(6, 0, 1, false)] },
  { name: 'a save between the notice and its failed publish', enters: ['a save between the notice and its failed publish'], build: () => [I(0, 0, 64 + 1, false), I(2, 0, 0, true), I(16, 0, 0, false)] },
  { name: 'a mixed batch with a withdrawn thread, then an editorial withdrawal', enters: ['bulk with a withdrawn thread', 'bulk of two', 'editorial withdrawal requeues'], build: () => [I(0, 0, 4, false), I(0, 1, 4, false), I(0, 2, 4, false), I(9, 0, 0, true), I(2, 0, 2, true), I(5, 0, 3, true), I(6, 0, 3, false), I(15, 2, 0, true)] },
];

oracleProperty({
  id: 'editorial-queue',
  owns: ['src/editorial-queue.ts', 'src/quote-refresh.ts#runQuoteRefresh', 'src/api.ts#noticeRepublisher', 'src/api.ts#editorialActionOperation', 'src/blocker-notice.ts#noticeText', 'src/blockers.ts#blockerClass'],
  law: {
    statement: 'For every history of source versions (each holding some of two passages), withdrawals (with and without a retained pin), second subscriptions and unsubscriptions, thread publishes (one source may be quoted for two passages), edits, fixes and withdrawals, quote-refresh runs (with an owner publish landing before flags are read), dismissals and the standard actions (in any order, including withdrawn threads, with a save landing during a notice, and with the notice’s publish failing, alone or after a save): the open flags are exactly one per quote occurrence a run re-baked and nobody dismissed, with its origin and that occurrence\'s text in the version before the run and the version the run published (flags); the open blocked entries are exactly one per thread a run found blocked or the owner marked, since its last publish or withdrawal and not dismissed, naming each blocking quote by class and origin, marking a thread with nothing blocked is refused, and dismissing an entry that is not open answers false (the backlog); every thread\'s working copy, revision, published version, quotes and generated spans are the model\'s after every action, and its stored generation records name its own scopes: a notice replaces exactly the blocked occurrences, cumulatively, a refusal changes nothing, a save during a notice wins, a failed publish puts the working copy back unless a save has landed since (notices); an action on several threads gives one result per thread in the order given, each the result it would get alone (bulk); the editorial withdrawal queues the last real version\'s mentions again (withdrawal).',
    authority: 'blygger-spec docs/quote-refresh-plan.md §8.1, §8.7, §9.3, §9.4, §9.6 laws 5, 9, 10, 11; spec §2.3.6; Decision by Venkat Rao (GitHub vgururao), 2026-12-07: one queue for flags and blocked entries, the four laws, withdraw never in bulk, the notice drops the quoted words, retained pins re-baked and flagged; Kyle Mathews\'s review of #228.',
    limits: 'No decision model, so every flag is not-judged. Quoted sources are fragments. A failed publish comes from a database trigger refusing the next version. Revisions and versions count from each thread\'s first publish. Two own fragments, one imported item, three threads, twelve instructions.',
  },
  histories: { arbitrary: histories, runs: 5, fixedSeeds: [20261207], states: STATES, constructed },
  resolve, model, driver, reached, check, timeout: 120_000,
  calibrations: [
    { name: 'a dismissed flag still open', law: FLAGS, history: { constructed: 'a run flags, the owner dismisses twice' }, corrupt: trace => { const prev = trace.find(o => o.checkpoint === 'step 3')!.value as StepView; return trace.map(o => o.checkpoint === 'step 4' ? { ...o, value: { ...prev, results: [true], threads: (o.value as StepView).threads } } : o); } },
    { name: 'a fixed thread still on the backlog', law: BACKLOG, history: { constructed: 'blocked by a run, fixed by hand' }, corrupt: trace => { const prev = trace.find(o => o.checkpoint === 'step 2')!.value as StepView; return trace.map(o => o.checkpoint === 'step 3' ? { ...o, value: { ...(o.value as StepView), queue: prev.queue } } : o); } },
    { name: 'a notice without its date', law: NOTICES, history: { constructed: 'notices on two threads, one with edits' }, corrupt: trace => trace.map(o => o.checkpoint === 'step 5' ? { ...o, value: { ...(o.value as StepView), threads: (o.value as StepView).threads.map(t => t && { ...t, copy: t.copy.replace(/ on 2026-\d\d-\d\d/, '') }) } } : o) },
    { name: 'a bulk response that omits one result', law: BULK, history: { constructed: 'notices on two threads, one with edits' }, corrupt: trace => trace.map(o => o.checkpoint === 'step 5' ? { ...o, value: { ...(o.value as StepView), results: (o.value as StepView).results!.slice(0, 1) } } : o) },
    { name: 'a refusal that clears an earlier notice', law: NOTICES, history: { constructed: 'two passages of one source: one removed, noticed, then the other' }, corrupt: trace => trace.map(o => o.checkpoint === 'step 3' ? { ...o, value: { ...(o.value as StepView), threads: (o.value as StepView).threads.map(t => t && { ...t, copy: t.copy.replace(/\[TK\]impyrt=[^\n]*\[\/TK\]/, '![[source 0]]\n> Drop.') }) } } : o) },
    { name: 'a failed action that changes the draft', law: NOTICES, history: { constructed: 'the notice\'s publish fails' }, corrupt: trace => trace.map(o => o.checkpoint === 'step 2' ? { ...o, value: { ...(o.value as StepView), threads: (o.value as StepView).threads.map(t => t && { ...t, copy: t.copy.replace('![[source 0]]', '[TK]impyrt=x[/TK]') }) } } : o) },
    { name: 'the first excerpt\'s text on both flags', law: FLAGS, history: { constructed: 'two passages of one source re-baked, the owner publishing before flags' }, corrupt: trace => trace.map(o => o.checkpoint === 'step 2' ? { ...o, value: { ...(o.value as StepView), queue: (o.value as StepView).queue.map(e => e.kind === 'flag' ? { ...e, oldText: 'Drop.', newText: 'Drop.' } : e) } } : o) },
    { name: 'an editorial withdrawal that queues nothing', law: WITHDRAWAL, history: { constructed: 'a mixed batch with a withdrawn thread, then an editorial withdrawal' }, corrupt: trace => trace.map(o => o.checkpoint === 'step 7' ? { ...o, value: { ...(o.value as StepView), requeued: 0 } } : o) },
  ],
});
