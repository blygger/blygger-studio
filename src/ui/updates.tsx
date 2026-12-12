// The Stale Refs tab (was "updates"; blygger-spec docs/quote-refresh-plan.md §5, §8.4, §9): counts
// first, then the quote-refresh daemon (its schedule, Run now, its runs), the
// editorial queue's flags, the threads that need the owner, and what is stale
// now. The daemon does the routine re-baking; this page is for what it leaves
// to a person or an agent delegate.
//
// Blocked threads are editorial work, not failures (§9.2): they wear the warn
// colour, never the failure banner, and each blocking quote shows its class.
// The three standard actions (§9.3) are offered per thread, and the two that
// cannot destroy anything also in bulk.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from '@tanstack/react-db';
import { Link } from '@tanstack/react-router';
import { BlyggerApi, unwrap, type EditorialQueueEntry, type RefreshRunRecord, type StaleSummary, type ThreadFreshness } from '../../sdk/dist/browser.js';
import { renderMarkdown } from '../markdown.ts';
import { withoutComments } from '../comments.ts';
import { extractDirectives } from '../directives.ts';
import { previewFromHtml } from '../preview.ts';
import { BLOCKER_LABEL as CLASS_LABEL, blockerClass, type BlockerClass } from '../blockers.ts';
import { diffText } from '../word-diff.ts';
import { formatDateIn } from '../dates.ts';
import { client, queryClient, staleSummaryStore, staleThreadItemsView } from './data.ts';
import { splitStale } from '../stale-split.ts';
import { Failure, useChrome, useSettings } from './components.tsx';
import { confirm, toast } from './sheets.tsx';

export const UPDATES_NOTE =
  'Quotes in your threads whose sources have changed since you published. Quote refresh re-bakes them (Settings → Housekeeping), or press Refresh All or a row\'s refresh. What needs your judgment waits here, for you or an agent you have given a token.';

/** What one Stale Refs row's refresh did, in a sentence (ROADMAP row 184). */
export function rowOutcome(run: RefreshRunRecord): { text: string; judgment: boolean } {
  if (run.threads) return { text: `Refreshed: ${plural(run.quotes, 'quote')} re-baked and republished, flagged below for a second look.`, judgment: false };
  const skipped = run.skipped[0];
  if (skipped?.reason === 'blocked') return { text: 'Needs your judgment: a quoted source is gone or changed under it. Moved to your queue.', judgment: true };
  if (skipped?.reason === 'unpublished edits') return { text: 'Needs your judgment: it has unpublished edits. Publish or discard them, then refresh.', judgment: true };
  if (run.deferred.length) return { text: 'Held back: it would notify a blyg more than this run allows. Try again later.', judgment: false };
  if (run.errors.length) return { text: `Could not refresh: ${run.errors[0].error}`, judgment: false };
  return { text: 'Nothing to refresh: its quotes are current now.', judgment: false };
}

/** The confirmation Refresh All asks for: what will happen, from the counts on the page. */
export function refreshAllPrompt(rows: { stale: number; dirty: boolean; blocking: number }[]): { title: string; body: string } {
  const ready = rows.filter((r) => !r.blocking && !r.dirty);
  const quotes = ready.reduce((n, r) => n + r.stale, 0);
  const edited = rows.filter((r) => !r.blocking && r.dirty).length;
  const blocked = rows.filter((r) => r.blocking).length;
  return {
    title: `Refresh ${plural(ready.length, 'thread')}?`,
    body: [
      `${plural(ready.length, 'thread')} ${ready.length === 1 ? 'is' : 'are'} ready to republish, re-baking ${plural(quotes, 'stale quote')}.`,
      blocked ? `${plural(blocked, 'thread')} ${blocked === 1 ? 'needs' : 'need'} your judgment and ${blocked === 1 ? 'goes' : 'go'} to your queue.` : '',
      edited ? `${plural(edited, 'thread')} with unpublished edits ${edited === 1 ? 'is' : 'are'} left alone.` : '',
      'Each thread becomes a new version with a generated note and notifies the blygs it quotes. This can take a while: a second or two per thread. A blyg quoted more than 20 times waits for the next run.',
    ].filter(Boolean).join(' '),
  };
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** "3 versions behind · 2 stale quotes · 1 needs editing", leaving out zeros. */
export function stalenessLine(t: Pick<ThreadFreshness, 'behind' | 'stale' | 'blocking'>): string {
  return [
    t.behind ? `${plural(t.behind, 'version')} behind` : '',
    t.stale ? plural(t.stale, 'stale quote') : '',
    t.blocking ? `${t.blocking} ${t.blocking === 1 ? 'needs' : 'need'} editing` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** "329 threads, 222 quotes: 195 current · 20 refreshable · 3 passage removed …", leaving out zeros. */
export function summaryLine(s: StaleSummary): string {
  const parts = [
    `${s.current} current`,
    s.refreshable ? `${s.refreshable} refreshable` : '',
    s.retained ? `${s.retained} on a retained pin` : '',
    s.passageMissing ? `${s.passageMissing} passage removed` : '',
    s.unresolvable ? `${s.unresolvable} source gone` : '',
  ].filter(Boolean);
  return `${plural(s.threads, 'thread')}, ${plural(s.quotes, 'quote')}: ${parts.join(' · ')}`;
}


/** The classes of a thread's blocking quotes, one per quote. */
export const blockerClasses = (t: ThreadFreshness): BlockerClass[] =>
  t.quotes.filter((q) => q.status === 'passage-missing' || q.status === 'unresolvable').map(blockerClass);

const FREQUENCY_LABEL: Record<string, string> = {
  manual: 'Off: runs only when you press Run now',
  hourly: 'Every hour',
  'every-6-hours': 'Every 6 hours',
  daily: 'Daily at 07:00',
  weekly: 'Mondays at 07:00',
};

/** The editorial queue and the run history, loaded on open and on focus: no polling (D1 free tier). */
function useHousekeeping() {
  const [queue, setQueue] = useState<EditorialQueueEntry[]>();
  const [runs, setRuns] = useState<RefreshRunRecord[]>();
  const [error, setError] = useState<unknown>();
  const load = useCallback(async () => {
    try {
      const [q, r] = await Promise.all([unwrap(BlyggerApi.listEditorialQueue({ client })), unwrap(BlyggerApi.listRefreshRuns({ client }))]);
      setQueue(q.entries); setRuns(r.runs); setError(undefined);
    } catch (e) { setError(e); }
  }, []);
  useEffect(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);
  const reload = useCallback(async () => {
    await Promise.all([load(), queryClient.invalidateQueries({ queryKey: ['stale-threads'] })]);
  }, [load]);
  return { queue, runs, error, reload };
}

function runLine(run: RefreshRunRecord, timeZone: string): string {
  return [
    formatDateIn(run.started, timeZone),
    run.trigger === 'manual' ? 'run now' : 'scheduled',
    plural(run.threads, 'thread') + ' re-baked',
    run.flags ? plural(run.flags, 'flag') : '',
    run.skipped.length ? `${run.skipped.length} left for you` : '',
    run.deferred.length ? `${run.deferred.length} deferred` : '',
    run.errors.length ? plural(run.errors.length, 'error') : '',
    run.largestGapMs != null ? `largest gap ${(run.largestGapMs / 1000).toFixed(1)} s` : '',
  ].filter(Boolean).join(' · ');
}

function RefreshPanel({ runs, reload, rows }: { runs?: RefreshRunRecord[]; reload: () => Promise<void>; rows: ThreadFreshness[] }) {
  const settings = useSettings();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const timeZone = settings?.timezone || 'UTC';
  const runNow = () => {
    setBusy(true); setError(undefined);
    unwrap(BlyggerApi.runQuoteRefresh({ client }))
      .then((run) => { toast(run.threads ? `Re-baked ${plural(run.threads, 'thread')}.` : 'Nothing to re-bake.'); return reload(); }, setError)
      .finally(() => setBusy(false));
  };
  const refreshAll = async () => {
    const prompt = refreshAllPrompt(rows);
    if (!(await confirm({ title: prompt.title, body: prompt.body, ok: 'refresh all' }))) return;
    setBusy(true); setError(undefined);
    try {
      const run = await unwrap(BlyggerApi.runQuoteRefresh({ client, body: { all: true } }));
      toast([
        `Re-baked ${plural(run.quotes, 'quote')} in ${plural(run.threads, 'thread')}.`,
        run.skipped.length ? `${run.skipped.length} need your judgment.` : '',
        run.deferred.length ? `${run.deferred.length} wait for the next run.` : '',
        run.errors.length ? `${plural(run.errors.length, 'error')}.` : '',
      ].filter(Boolean).join(' '));
      await reload();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <section className="updates-refresh">
      <h3 className="updates-h">quote refresh</h3>
      <p className="h-hint">
        {FREQUENCY_LABEL[settings?.quoteRefresh ?? 'manual']}, up to {settings?.quoteRefreshLimit ?? 25} threads a run. <Link to="/settings" hash="housekeeping">Change</Link>
      </p>
      <p className="updates-actions">
        <button type="button" className="btn" data-action="refresh-all" onClick={() => void refreshAll()} disabled={busy || !rows.some((r) => !r.blocking)}>{busy ? 'Refreshing…' : 'Refresh All'}</button>
        <button type="button" className="btn" onClick={runNow} disabled={busy}>Run now</button>
      </p>
      <Failure error={error} />
      {runs && runs.length > 0 && (
        <details className="updates-runs">
          <summary>Last run: {runLine(runs[0], timeZone)}</summary>
          <ul>{runs.map((run) => <li key={run.id}>{runLine(run, timeZone)}</li>)}</ul>
        </details>
      )}
    </section>
  );
}

/** Old and new quote text, changed words marked. */
function QuoteDiff({ before, after }: { before: string; after: string }) {
  return (
    <p className="quote-diff">
      {diffText(before, after).map((op, i) =>
        op.op === 'eq' ? <span key={i}>{op.text}</span> : op.op === 'del' ? <del key={i}>{op.text}</del> : <ins key={i}>{op.text}</ins>)}
    </p>
  );
}

const JUDGEMENT: Record<string, string> = {
  'not-judged': 'not judged',
  'same-meaning': 'same meaning',
  'meaning-changed': 'meaning changed',
  reversed: 'reversed',
  error: 'could not judge',
};

function Flags({ entries, reload }: { entries: EditorialQueueEntry[]; reload: () => Promise<void> }) {
  const [error, setError] = useState<unknown>();
  const dismiss = (id: string) => unwrap(BlyggerApi.dismissEditorialEntry({ client, path: { id } })).then(reload, setError);
  if (!entries.length) return null;
  return (
    <section className="updates-flags">
      <h3 className="updates-h">flagged, for a second look</h3>
      <p className="h-hint">These quotes were re-baked and their source's words changed. Rewrite your own words around one if they no longer fit, or mark it fine.</p>
      <Failure error={error} />
      <ul className="flag-list">
        {entries.map((e) => (
          <li key={e.id} className="flag">
            <div className="flag-head">
              <Link to="/edit/$id" params={{ id: e.thread }} hash="snapshots">{e.title || e.thread.slice(0, 8)}</Link>
              <span className="chip chip-editorial">{JUDGEMENT[e.quote?.label ?? 'not-judged'] ?? e.quote?.label}</span>
            </div>
            {e.quote && <QuoteDiff before={e.quote.oldText} after={e.quote.newText} />}
            <p className="flag-actions">
              <button type="button" className="btn small" onClick={() => void dismiss(e.id)}>Fine</button>
              <Link className="btn small" to="/edit/$id" params={{ id: e.thread }}>Open the thread</Link>
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

type Row = { id: string; title: string; classes: BlockerClass[]; marked: boolean };

function NeedsYou({ rows, reload, report }: { rows: Row[]; reload: () => Promise<void>; report: (said: Outcome) => void }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [outcomes, setOutcomes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const act = async (action: 'notice' | 'mark' | 'withdraw', threads: string[]) => {
    if (action === 'withdraw' && !(await confirm({ title: 'Withdraw this thread?', body: 'Withdrawal is permanent: its page will say it was withdrawn, and its pinned versions stay.', ok: 'withdraw', danger: true }))) return;
    if (action === 'notice' && !(await confirm({ title: `Replace the blocked ${threads.length === 1 ? 'quotes' : `quotes in ${plural(threads.length, 'thread')}`} with notices?`, body: 'Each blocked quote becomes one line saying a quotation stood here and why, marked as generated text, and the thread is republished. The quoted words are not kept.', ok: 'replace and republish' }))) return;
    setBusy(true); setError(undefined);
    try {
      const { results } = await unwrap(BlyggerApi.editorialAction({ client, body: { action, threads } }));
      const failed = results.filter((r) => !r.ok);
      if (failed.length) setError(new Error(failed.map((r) => ('error' in r ? r.error : '')).join(' ')));
      setSelected(new Set());
      await reload();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  // A blocked thread's refresh says so and puts it on the queue: the run marks it (§9.3 (c)).
  const refreshOne = async (id: string) => {
    setBusy(true); setError(undefined);
    try {
      const said = rowOutcome(await unwrap(BlyggerApi.runQuoteRefresh({ client, body: { threads: [id] } })));
      setOutcomes((o) => ({ ...o, [id]: said.text }));
      report({ ...said, title: rows.find((r) => r.id === id)?.title ?? id.slice(0, 8) });
      await reload();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  if (!rows.length) return null;
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const chosen = [...selected].filter((id) => rows.some((r) => r.id === id));
  return (
    <section className="updates-needs-you">
      <h3 className="updates-h">needs you</h3>
      <p className="h-hint">Quotes whose source is gone or changed under them. Nothing is wrong; each thread needs an editorial decision before it can be republished.</p>
      {chosen.length > 0 && (
        <p className="updates-bulk">
          <span>{chosen.length} selected</span>
          <button type="button" className="btn small" disabled={busy} onClick={() => void act('notice', chosen)}>Replace with notices</button>
          <button type="button" className="btn small" disabled={busy} onClick={() => void act('mark', chosen)}>Mark for editing</button>
        </p>
      )}
      {error ? <p className="editorial-note" role="status">{error instanceof Error ? error.message : String(error)}</p> : null}
      <ul className="nav-list blocked-list">
        {rows.map((row) => (
          <li key={row.id} className="blocked">
            <input type="checkbox" aria-label={`select ${row.title}`} checked={selected.has(row.id)} onChange={() => toggle(row.id)} />
            <span className="ml">
              <Link to="/edit/$id" params={{ id: row.id }} hash="snapshots">{row.title}</Link>
              <span className="chips">
                {row.classes.map((c, i) => <span key={i} className="chip chip-editorial">{CLASS_LABEL[c]}</span>)}
                {row.marked && <span className="chip">on the editing backlog</span>}
              </span>
              {outcomes[row.id] ? <span className="row-outcome editorial-note" role="status" data-row-outcome>{outcomes[row.id]}</span> : null}
            </span>
            <span className="row-actions">
              <button type="button" className="btn small" data-action="refresh-row" disabled={busy} onClick={() => void refreshOne(row.id)}>refresh</button>
              <button type="button" className="btn small" disabled={busy} onClick={() => void act('notice', [row.id])}>Notice</button>
              {!row.marked && <button type="button" className="btn small" disabled={busy} onClick={() => void act('mark', [row.id])}>Mark</button>}
              <button type="button" className="btn small" disabled={busy} onClick={() => void act('withdraw', [row.id])}>Withdraw…</button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

type Outcome = { text: string; judgment: boolean; title?: string };

/** One stale thread: open it, or refresh it here and say what happened (ROADMAP row 184). */
function StaleRow({ t, title, reload, report }: { t: ThreadFreshness; title: string; reload: () => Promise<void>; report: (said: Outcome) => void }) {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  const refresh = async () => {
    setBusy(true); setOutcome(undefined);
    try {
      const run = await unwrap(BlyggerApi.runQuoteRefresh({ client, body: { threads: [t.id] } }));
      const said = rowOutcome(run);
      setOutcome(said);
      // A refreshed row leaves the list on reload: the page keeps the report.
      report({ ...said, title });
      await reload();
    } catch (e) {
      setOutcome({ text: e instanceof Error ? e.message : String(e), judgment: false });
    } finally { setBusy(false); }
  };
  return (
    <li data-behind={t.behind} data-stale-row={t.id}>
      <Link to="/edit/$id" params={{ id: t.id }} hash="snapshots">
        <span className="ml">
          {title}
          <span className="md">{stalenessLine(t)}</span>
          {outcome ? <span className={`row-outcome${outcome.judgment ? ' editorial-note' : ''}`} role="status" data-row-outcome>{outcome.text}</span> : null}
        </span>
      </Link>
      <span className="row-actions">
        <button type="button" className="btn small" data-action="refresh-row" disabled={busy} onClick={() => void refresh()}>{busy ? 'refreshing…' : 'refresh'}</button>
      </span>
    </li>
  );
}

export function UpdatesPage() {
  useChrome({ framed: false });
  const result = useLiveQuery(staleThreadItemsView);
  const summary = useSyncExternalStore(staleSummaryStore.subscribe, staleSummaryStore.get);
  const { queue, runs, error: housekeepingError, reload } = useHousekeeping();
  const [lastOutcome, setLastOutcome] = useState<Outcome>();
  const { needsYou, staleNow } = splitStale((result.data ?? []).map((row) => ({ ...row, blocking: row.freshness.blocking })));
  const error = result.isLoadingError || result.isCrashed || result.isSyncError
    ? new Error('Could not check quoted snapshots.') : housekeepingError;
  const label = ({ freshness, item }: NonNullable<typeof result.data>[number]) => {
    if (!item) return freshness.id.slice(0, 8);
    const p = previewFromHtml(
      renderMarkdown(extractDirectives(withoutComments(item.contentMd)).withoutDirectives),
    );
    return p.title || p.body || freshness.id.slice(0, 8);
  };
  const marked = new Set((queue ?? []).filter((e) => e.kind === 'blocked').map((e) => e.thread));
  const blockedRows: Row[] = needsYou.map((row) => ({ id: row.freshness.id, title: label(row), classes: blockerClasses(row.freshness), marked: marked.has(row.freshness.id) }));
  return (
    <>
      <h2 className="view-h">stale refs</h2>
      <p className="view-sub updates-note">{UPDATES_NOTE}</p>
      <Failure error={error} />
      {summary && (
        <p className="updates-summary" data-affected={summary.affected}>
          {summaryLine(summary)}
        </p>
      )}
      <RefreshPanel runs={runs} reload={reload} rows={(result.data ?? []).map((row) => row.freshness)} />
      {lastOutcome ? (
        <p className={`updates-outcome${lastOutcome.judgment ? ' editorial-note' : ''}`} role="status" data-page-outcome>
          <strong>{lastOutcome.title}</strong>: {lastOutcome.text}
        </p>
      ) : null}
      <Flags entries={(queue ?? []).filter((e) => e.kind === 'flag')} reload={reload} />
      {result.isLoading ? (
        <p className="h-hint">Checking quotes…</p>
      ) : result.data?.length ? (
        <>
          <NeedsYou rows={blockedRows} reload={reload} report={setLastOutcome} />
          {staleNow.length > 0 && (
            <section className="updates-stale-now">
              <h3 className="updates-h">stale now</h3>
              <p className="h-hint">The next run re-bakes these, oldest first.</p>
              <ul className="nav-list updates-list">
                {staleNow.map((row) => <StaleRow key={row.freshness.id} t={row.freshness} title={label(row)} reload={reload} report={setLastOutcome} />)}
              </ul>
            </section>
          )}
        </>
      ) : result.isReady && !error ? (
        <p className="h-hint">Nothing is stale right now.</p>
      ) : null}
    </>
  );
}
