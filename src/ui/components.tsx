import type { ReactNode } from 'react';
import { componentGalleryEnabled } from './build-flags.ts';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Button } from '@base-ui/react/button';
import { Link, useLocation, useRouter } from '@tanstack/react-router';
import { eq, useLiveQuery, type Collection } from '@tanstack/react-db';
import { CancelledError, type QueryClient } from '@tanstack/query-core';
import {
  settings as settingsCollection,
  items as itemsCollection,
  queryClient,
  updates,
} from './data.ts';
import * as sourceData from './data.ts';
import { readState } from '../versions.ts';
import { displayUrl } from '../importer/util.ts';
import { Sheet } from './sheets.tsx';
import { errorLog, type ErrorSource } from './error-log.ts';
import { useGeneratedHighlight } from './generated-highlight.ts';
import { SetupBanner } from './setup.tsx';
import { compiledExtensions } from '../../build/extensions.ui.ts';
import type { StudioExtension } from './extension-api.ts';
import { enabledExtensions, menuPlacement } from './extensions.tsx';
import { applyTheme } from './theme.ts';
import { applyTitle } from './tab.ts';
import { Tooltip } from './primitives.tsx';
import type { CustomTheme } from '../themes.ts';
export { Button };
export const mount =
  document.getElementById('studio-root')!.dataset.mount ?? '';
export const basepath = `${mount}/studio`;
/** An item's public permalink, mount-relative (the page a reader sees). */
export const publicPath = (item: { id: string; kind: string }) =>
  `${mount}/${item.kind === 'thread' ? 't' : 'f'}/${item.id}/`;
export function useSettings() {
  return useLiveQuery({
    query: (q) => q.from({ settings: settingsCollection }),
  }).data?.[0];
}
/** The release check: `behind` when a newer release than this build exists. */
export function useUpdateState() {
  const row = useLiveQuery({ query: (q) => q.from({ update: updates }) })
    .data?.[0];
  return row
    ? readState({
        update_latest_seen: row.updateLatestSeen || '',
        update_checked_at: row.updateCheckedAt || '',
      })
    : undefined;
}
/** Every reading card's citation line: where the entry lives, in a new tab. */
export function SourceLink({ url }: { url?: string | null }) {
  return url ? (
    <a className="entry-src" href={url} target="_blank" rel="noreferrer">
      <span aria-hidden="true">↗ </span>
      {displayUrl(url)}
    </a>
  ) : null;
}
/**
 * §16.14: copies the publisher says they made on other networks. Shown as the
 * publisher's claim and nothing more: never folded with another post, never
 * read as naming the author's account. https: only (the server filters too).
 */
export function CopiesElsewhere({ entries }: { entries?: readonly { url: string; version: number }[] | null }) {
  const copies = (entries ?? []).filter((entry) => {
    try {
      return new URL(entry.url).protocol === 'https:';
    } catch {
      return false;
    }
  });
  if (!copies.length) return null;
  return (
    <p className="entry-src entry-syndication">
      the author says it is also at{' '}
      {copies.map((entry, index) => (
        <span key={entry.url}>
          {index ? ', ' : ''}
          <a href={entry.url} target="_blank" rel="noreferrer" title={`copy of v${entry.version}`}>
            {new URL(entry.url).hostname}
          </a>
        </span>
      ))}
    </p>
  );
}
export function Html({ html, id }: { html: string; id?: string }) {
  return <div id={id} dangerouslySetInnerHTML={{ __html: html }} />;
}
/**
 * An error banner. A failure (an Error, not a message to the author) also goes in
 * this device's error log, and the banner links to it there.
 */
export function Failure({ error, source = 'banner' }: { error: unknown; source?: ErrorSource }) {
  const [logged, setLogged] = useState<string>();
  useEffect(() => setLogged(errorLog.record(error, source)), [error, source]);
  return error ? (
    <p className="error-banner" role="alert">
      {error instanceof Error ? error.message : String(error)}
      {logged ? (
        <>
          {' '}
          <Link className="error-details" to="/settings" hash="errors">
            details
          </Link>
        </>
      ) : null}
    </p>
  ) : null;
}
/** A titled sheet with arbitrary content. Kept for existing callers; new code
 *  can use <Sheet> from sheets.tsx directly. */
export function Modal({
  open,
  close,
  title,
  children,
  closeButton = true,
}: {
  open: boolean;
  close: () => void;
  title: string;
  children: ReactNode;
  /** Off when the dialog's own actions already include a way out. */
  closeButton?: boolean;
}) {
  return (
    <Sheet open={open} onClose={close} title={title} className="dialog-popup">
      {children}
      {closeButton ? <Sheet.Close>close</Sheet.Close> : null}
    </Sheet>
  );
}


/* ---------------- CHROME ----------------
 * A screen tells the Layout how to frame it with useChrome():
 *   tabs   — show the bottom tab bar / left rail (default true). The editor
 *            turns it off and renders its own <ActionBar>.
 *   framed — sit the screen on one card (default true). Screens not yet
 *            redesigned need it so their text reads against the card (Slate's
 *            page is dark); redesigned screens turn it off and lay out cards.
 *   wide   — the 1240px measure instead of 760px (default: reading, editor).
 */
export interface ChromeOptions {
  tabs?: boolean;
  framed?: boolean;
  wide?: boolean;
}
const ChromeContext = createContext<(options: ChromeOptions) => void>(
  () => {},
);
export function useChrome(options: ChromeOptions) {
  const set = useContext(ChromeContext);
  const { tabs, framed, wide } = options;
  useLayoutEffect(() => {
    set({ tabs, framed, wide });
    return () => set({});
  }, [set, tabs, framed, wide]);
}
/** A bottom action bar, for screens that hide the tab bar (the editor). */
export function ActionBar({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className ? `actionbar ${className}` : 'actionbar'}>
      {children}
    </div>
  );
}

const tabs = [
  { label: 'reading', to: '/reading', icon: '◫' },
  { label: 'compose', to: '/', icon: '✎' },
  { label: 'hoppers', to: '/hoppers', icon: '▤' },
  { label: 'responses', to: '/mentions', icon: '↩' },
  { label: 'stale refs', to: '/updates', icon: '↻' },
  { label: 'more', to: '/more', icon: '⋯' },

] as const;
type Tab = (typeof tabs)[number]['label'];
/** Which tab owns a studio path (relative to the basepath). */
export function tabFor(path: string): Tab | null {
  const p = path.replace(/\/+$/, '') || '/';
  if (p === '/' || p.startsWith('/edit/')) return 'compose';
  if (p === '/reading' || p.startsWith('/reading/') || p === '/subs' || p === '/fork') return 'reading';
  if (p === '/hoppers' || p.startsWith('/hoppers/')) return 'hoppers';
  if (p === '/mentions') return 'responses';
  if (p === '/updates') return 'stale refs';
  if (p === '/more' || p === '/settings' || p === '/syntax' || p === '/signals' || p === '/access' || (componentGalleryEnabled && p === '/components')) return 'more';
  return null;
}
function relativePath(pathname: string) {
  return pathname.startsWith(basepath)
    ? pathname.slice(basepath.length) || '/'
    : pathname;
}

type ReadSource = Pick<Collection, 'health' | 'subscriberCount' | 'on' | 'reload'>;
function isReadSource(value: unknown): value is ReadSource {
  return typeof value === 'object' && value !== null &&
    'health' in value && 'subscriberCount' in value && 'on' in value && 'reload' in value;
}
const readSources = Object.values<unknown>(sourceData).filter(isReadSource);

/** Read the current problem, including failures before the first rows arrive. */
export function currentReadProblem(sources: readonly ReadSource[]) {
  for (const source of sources) {
    if (!source.subscriberCount) continue;
    const problem = source.health.error ?? source.health.failureReason;
    if (problem && !(problem.cause instanceof CancelledError)) return problem;
  }
  return undefined;
}
export function subscribeReadHealth(sources: readonly ReadSource[], notify: () => void) {
  const unsubscribers = sources.flatMap(source => [
    source.on('health:change', notify),
    source.on('subscribers:change', notify),
  ]);
  return () => { for (const unsubscribe of unsubscribers) unsubscribe(); };
}
/** First-load and failed window requests need a new sync run; transient sync failures can refetch. */
export async function retryReadProblems(sources: readonly ReadSource[], client: QueryClient = queryClient) {
  await Promise.allSettled(sources
    .filter(source => source.subscriberCount && source.health.error)
    .map(source => source.reload()));
  await client.refetchQueries({ type: 'active' });
}
const subscribeReadProblems = (notify: () => void) => subscribeReadHealth(readSources, notify);
const readProblemSnapshot = () => currentReadProblem(readSources);

/**
 * A transient read failure retries on its own, and is shown (and so logged)
 * only if it outlasts READ_BANNER_MS. Waking a phone or iPad refetches every
 * collection at once, often before the network is back; Safari says "Load
 * failed", and a cursor walked across the sleep has expired. Those heal in a
 * second or two and are not the owner's business. A real outage still shows,
 * with "retry reads"; retries back off while it lasts. Any other failure (a
 * server error, a refused page) shows at once, as before: retrying it would
 * restart the window and quietly drop the page that was asked for.
 */
export const READ_RETRY_MS = 2_000;
export const READ_BANNER_MS = 6_000;
const READ_RETRY_MAX_MS = 60_000;
/** A network failure, or a cursor that expired while it was walked: both heal on a fresh read. */
export function transientReadProblem(problem: Error): boolean {
  const error = problem.cause instanceof Error ? problem.cause : problem;
  if (error instanceof TypeError) return true;
  const body = 'body' in error && typeof error.body === 'object' && error.body ? error.body as Record<string, unknown> : undefined;
  return body?.code === 'cursor-expired';
}
function useSettledReadProblem(problem: Error | undefined): Error | undefined {
  const [shown, setShown] = useState<Error>();
  const attempts = useRef(0);
  // When this run of failures began: a retry that fails again is a new error
  // object, and must not restart the banner's delay.
  const since = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!problem) {
      attempts.current = 0;
      since.current = undefined;
      setShown(undefined);
      return;
    }
    if (!transientReadProblem(problem)) {
      setShown(problem);
      return;
    }
    since.current ??= Date.now();
    const delay = Math.min(READ_RETRY_MS * 2 ** attempts.current, READ_RETRY_MAX_MS);
    const retry = setTimeout(() => {
      attempts.current++;
      void retryReadProblems(readSources);
    }, delay);
    const show = setTimeout(() => setShown(problem), Math.max(0, since.current + READ_BANNER_MS - Date.now()));
    return () => {
      clearTimeout(retry);
      clearTimeout(show);
    };
  }, [problem]);
  return problem ? shown : undefined;
}

export function Layout({ children }: { children: ReactNode }) {
  const settings = useSettings();
  useGeneratedHighlight(settings?.highlightGeneratedDefault);
  const update = useUpdateState();
  const path = relativePath(useLocation({ select: (l) => l.pathname }));
  // In Notebook mode, private (just above compose) is the reader on the private source.
  const privateSource = useLocation({ select: (l) => (l.search as { sub?: string }).sub === 'private' });
  const privateActive = path.replace(/\/+$/, '') === '/reading' && privateSource;
  const notebook = settings?.defaultVisibility === 'private';
  const active = privateActive ? null : tabFor(path);
  const [chrome, setChrome] = useState<ChromeOptions>({});
  const showTabs = chrome.tabs ?? true;
  const framed = chrome.framed ?? true;
  const wide = chrome.wide ?? (path === '/reading' || path.startsWith('/edit/'));
  const router = useRouter();
  const readProblem = useSyncExternalStore(subscribeReadProblems, readProblemSnapshot);
  const shownProblem = useSettledReadProblem(readProblem);
  const error = shownProblem?.cause ?? shownProblem;
  // The studio wears the reading theme. Until settings load, the theme
  // applied at startup (the last one seen on this device) stays.
  // The Studio may wear its own palette (studioTheme, session 78); empty wears the public one.
  const theme = settings ? settings.studioTheme || settings.theme : undefined;
  // The palettes as strings, so the effect re-runs on a changed colour but not
  // on every new settings object with the same values.
  const customKey = settings?.customTheme
    ? JSON.stringify(settings.customTheme)
    : '';
  const customDarkKey = settings?.customThemeDark
    ? JSON.stringify(settings.customThemeDark)
    : '';
  useEffect(() => {
    if (theme === undefined) return;
    const custom = customKey ? (JSON.parse(customKey) as CustomTheme) : null;
    const customDark = customDarkKey
      ? (JSON.parse(customDarkKey) as CustomTheme)
      : null;
    applyTheme(theme, custom, customDark);
    // `auto` and a custom light/dark pair follow the device; keep in step when it flips.
    const media = matchMedia('(prefers-color-scheme: dark)');
    const flip = () => applyTheme(theme, custom, customDark);
    media.addEventListener('change', flip);
    return () => media.removeEventListener('change', flip);
  }, [theme, customKey, customDarkKey]);
  const siteTitle = settings?.siteTitle;
  useEffect(() => {
    if (settings) applyTitle(siteTitle);
  }, [siteTitle, settings === undefined]);
  useEffect(() => {
    document.body.classList.toggle('has-tabs', showTabs);
    document.body.classList.toggle('no-tabs', !showTabs);
  }, [showTabs]);
  // In the editor of a published item, "public page" means that item's page;
  // everywhere else it is the blyg's home.
  const editing = path.startsWith('/edit/') ? path.split('/')[2] : undefined;
  const editedItem = useLiveQuery({
    query: (q) => editing
      ? q.from({ item: itemsCollection }).where(({ item }) => eq(item.id, editing)).findOne()
      : undefined,
  }).data;
  const publicHref =
    editedItem?.status === 'public' ? publicPath(editedItem) : `${mount}/`;
  const behind = !!(settings?.updateCheck && update?.behind);
  const unacked = !!(settings?.updateCheck && !settings.updateNoticeAck);
  const menu = menuPlacement(enabledExtensions(compiledExtensions, settings?.extensions));
  const extensionTab = (extension: StudioExtension) => {
    const current = path.replace(/\/+$/, '') === `/ext/${extension.name}`;
    return (
      <Link
        key={`ext-${extension.name}`}
        to="/ext/$name"
        params={{ name: extension.name }}
        className={current ? 'tab is-active' : 'tab'}
        aria-current={current ? 'page' : undefined}
      >
        <span className="ti" aria-hidden="true">
          {extension.page!.mainMenu!.icon}
        </span>
        <span className="tl">{extension.page!.title}</span>
      </Link>
    );
  };
  return (
    <ChromeContext.Provider value={setChrome}>
      <header className="topbar">
        <h1 className="topbar-title">
          <Link to="/reading">
            <span aria-hidden="true">❝ </span>
            {settings?.siteTitle ? `${settings.siteTitle} ` : ''}
            <small>blygger studio</small>
          </Link>
        </h1>
        <div className="topbar-actions">
          {behind ? (
            <Tooltip label="A newer release exists">
              <Link
                to="/more"
                className="tb-badge warn"
                id="update-badge"
              >
                update
              </Link>
            </Tooltip>
          ) : null}
          <a
            className="tb-btn"
            href={publicHref}
            target="_blank"
            rel="noreferrer"
            aria-label="public page ↗"
          >
            <span className="lbl">public page </span>↗
          </a>
        </div>
      </header>
      <main className={wide ? 'views wide' : 'views'}>
        {error ? (
          <div className="read-error">
            <Failure error={error} source="read" />
            <Button
              className="btn btn-ghost btn-mini"
              onClick={() => {
                // Pages draw before their lists load (session 79), so a list
                // that failed there is reloaded by its route's loader too.
                void retryReadProblems(readSources).then(() => router.invalidate());
              }}
            >
              retry reads
            </Button>
          </div>
        ) : null}
        {path === '/setup' ? null : <SetupBanner />}
        <div className={framed ? 'screen framed' : 'screen'}>{children}</div>
      </main>
      {showTabs ? (
        <nav className={menu.top.length || menu.visible.length ? 'tabbar has-extension-tab' : 'tabbar'} aria-label="studio">
          {menu.top.map(extensionTab)}
          {tabs.flatMap((tab) => [
            // The Studio's spot for visible extension pages: just above compose.
            ...(tab.label === 'compose' ? menu.visible.map(extensionTab) : []),
            ...(tab.label === 'compose' && notebook
              ? [
                  <Link
                    key="private"
                    to="/reading"
                    search={{ sub: 'private' }}
                    className={privateActive ? 'tab is-active' : 'tab'}
                    aria-current={privateActive ? 'page' : undefined}
                    data-tab="private"
                  >
                    <span className="ti" aria-hidden="true">◇</span>
                    <span className="tl">private</span>
                  </Link>,
                ]
              : []),
            <Link
              key={tab.label}
              to={tab.to}
              preload={tab.label === 'responses' ? 'viewport' : undefined}
              className={tab.label === active ? 'tab is-active' : 'tab'}
              aria-current={tab.label === active ? 'page' : undefined}
            >
              <span className="ti" aria-hidden="true">
                {tab.icon}
              </span>
              <span className="tl">{tab.label}</span>
              {tab.label === 'more' && (behind || unacked) ? (
                <span className="tab-flag" aria-hidden="true" />
              ) : null}
            </Link>,
          ])}
        </nav>
      ) : null}
    </ChromeContext.Provider>
  );
}
