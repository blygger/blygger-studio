// The updates tab (blygger-spec docs/quote-refresh-plan.md §5, §9): counts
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
  'Stale quotes are re-baked by quote refresh (Settings → Housekeeping). What it cannot settle waits here, for you or an agent you have given a token.';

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
  ].filter(Boolean).join(' · ');
}

function RefreshPanel({ runs, reload }: { runs?: RefreshRunRecord[]; reload: () => Promise<void> }) {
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
  return (
    <section className="updates-refresh">
      <h3 className="updates-h">quote refresh</h3>
      <p className="h-hint">
        {FREQUENCY_LABEL[settings?.quoteRefresh ?? 'manual']}, up to {settings?.quoteRefreshLimit ?? 25} threads a run. <Link to="/settings" hash="housekeeping">Change</Link>
      </p>
      <p className="updates-actions">
        <button type="button" className="btn" onClick={runNow} disabled={busy}>{busy ? 'Running…' : 'Run now'}</button>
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

function NeedsYou({ rows, reload }: { rows: Row[]; reload: () => Promise<void> }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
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
            </span>
            <span className="row-actions">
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

export function UpdatesPage() {
  useChrome({ framed: false });
  const result = useLiveQuery(staleThreadItemsView);
  const summary = useSyncExternalStore(staleSummaryStore.subscribe, staleSummaryStore.get);
  const { queue, runs, error: housekeepingError, reload } = useHousekeeping();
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
      <h2 className="view-h">updates</h2>
      <p className="view-sub updates-note">{UPDATES_NOTE}</p>
      <Failure error={error} />
      {summary && (
        <p className="updates-summary" data-affected={summary.affected}>
          {summaryLine(summary)}
        </p>
      )}
      <RefreshPanel runs={runs} reload={reload} />
      <Flags entries={(queue ?? []).filter((e) => e.kind === 'flag')} reload={reload} />
      {result.isLoading ? (
        <p className="h-hint">Checking quotes…</p>
      ) : result.data?.length ? (
        <>
          <NeedsYou rows={blockedRows} reload={reload} />
          {staleNow.length > 0 && (
            <section className="updates-stale-now">
              <h3 className="updates-h">stale now</h3>
              <p className="h-hint">The next run re-bakes these, oldest first.</p>
              <ul className="nav-list updates-list">
                {staleNow.map((row) => {
                  const t = row.freshness;
                  return (
                    <li key={t.id} data-behind={t.behind}>
                      <Link to="/edit/$id" params={{ id: t.id }} hash="snapshots">
                        <span className="ml">
                          {label(row)}
                          <span className="md">{stalenessLine(t)}</span>
                        </span>
                        <span className="chev" aria-hidden="true">›</span>
                      </Link>
                    </li>
                  );
                })}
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
