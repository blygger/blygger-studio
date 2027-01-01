/*
 * Authoring: compose (`/`) and the editor (`/edit/$id`) — PWA redesign,
 * phase 2A (design/pwa-prototype: viewCompose, itemRow, viewEditor).
 *
 * Client-only additions on top of the existing behaviour: link from
 * clipboard and pour-over paste (links.ts), scan text (OS scanners; the
 * optional on-device reader is ocr.tsx), ⧉ copy + link and share…
 * (plain-text.ts), list filters, and the published banner.
 */
import { offerWithdrawMerged } from './merge.tsx';
import { BLOCKER_LABEL, blockerClass } from '../blockers.ts';
import { createHopper, createItem, addHopperItem, uploadMedia } from './server-mutations.ts';
import { shrinkImage } from './image-shrink.ts';
import { DISCARD_LABELS, discardOffer } from './discard-offer.ts';
import type { ReactNode, RefObject } from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery, useLiveInfiniteQuery, and, eq } from '@tanstack/react-db';
import { Link, useNavigate, useBlocker } from '@tanstack/react-router';
import { OWN } from './reader-links.tsx';
import { formatDateIn } from '../dates.ts';
import { renderMarkdown } from '../markdown.ts';
import { linkInline } from '../grammar.ts';
import { markImported, markImportedAround, parseScopes, previewStrip, scopesWithin } from '../tk.ts';
import { parseComments, withoutComments } from '../comments.ts';
import { extractDirectives } from '../directives.ts';
import { previewFromHtml } from '../preview.ts';
import { excerptHtml, headingHtml, inlineHtml } from '../excerpt-html.ts';
import { CHANGE_CATEGORIES, composeNote, noteIsGenerated, recategorize, type ChangeCategory } from '../change-category.ts';
import type { GenerationSource, ListItemsResponses, Version } from '../../sdk/dist/browser.js';
import { BlyggerApi, BlyggerApiError, unwrap } from '../../sdk/dist/browser.js';
import type { DraftCounterContext, EditorBarContext } from './extension-api.ts';
import { useUnresolvedSources } from './unresolved-sources.ts';
import type { Detail } from './data.ts';
import { client, items, itemVersions, itemPrivateVersions, itemSummary, itemDetail, createDraftAction, settings as settingsCollection, listViews, preloadView } from './data.ts';
import {
  ActionBar,
  Button,
  Failure,
  Html,
  Modal,
  mount,
  useChrome,
  useSettings,
  publicPath,
} from './components.tsx';
import { Button as DesignButton, Toggle, ToggleGroup } from './buttons.tsx';
import { Sheet, confirm, menu, prompt, toast } from './sheets.tsx';
import { Tooltip } from './primitives.tsx';
import { compiledExtensions } from '../../build/extensions.ui.ts';
import { DraftCounterSlot, editorRegions, enabledExtensions, useEditorBars, type HostContext } from './extensions.tsx';
import { join, rebase, split, toFull, toShown, touches, touchesRange } from './editor-regions.ts';
import { MarksLayer } from './editor-marks.tsx';
import type { EditorRegion } from './editor-regions.ts';
import { HandlePicker } from './contacts.tsx';
import { editSyndication } from './syndication.tsx';
import { ownEntry, ownIds, Shelf, shelfLabel, toggleShelf, useShelf } from './shelf.tsx';
import { applyEdit, breakEdit, codeBlockEdit, formulaEdit, indentEdit, onFormatKey } from './format-shortcuts.ts';
import { blockquoteEdit } from './blockquote-edit.ts';
import { BracketPicker } from './picker.tsx';
import { MoreTools } from './more-tools.tsx';
import { revealCaret, setTextAt } from './caret.ts';
import { Draft } from './draft.ts';

import { stripStaleUploads, uploadToken } from './upload-tokens.ts';
import { FRAGMENT_MAX_CHARS as MAX } from '../client.ts';
import { insertLink, isUrl, linkToast } from './links.ts';
import { itemTitle, permalink, plainText, textWithLink } from './plain-text.ts';
import { OcrScan } from './ocr.tsx';
import { addStubQuote, passageCount, quoteCount, stubQuoteForm, withStubQuote } from './stub-quote.ts';
import { CodeBlock, Quote, EnterFocus, Formula, ExitFocus, Image as ImageIcon, IndentIn, IndentOut, LineBreak, LinkIcon, More, Scan, Sparkle } from './icons.tsx';
import { SearchBox, SearchResults, store, stored } from './search.tsx';
import { clipBytes, clipUrls, pinClipNote } from './pin-warning.ts';
import { mayUpload, planUpload, UPLOAD_ACCEPT } from './clip-check.ts';
import { pickPoster } from './poster-frame.ts';
import './authoring.css';

type Kind = 'fragment' | 'thread';
type Row = ListItemsResponses[200]['items'][number];
/** What the published banner, ⧉ copy + link and share… need of an item. */
interface Shareable {
  id: string;
  kind: Kind;
  /** The published text. */
  md: string;
}
interface Published extends Shareable {
  version: number;
}

function useAction() {
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState<string>();
  const pending = useRef(0);
  // Whether the error showing came from a background save, which the next
  // successful one may clear; an action's error stays until the next action.
  const backgroundError = useRef(false);
  return {
    error,
    warning,
    busy,
    /**
     * Autosave: reports a failure like an action, but never sets `busy`, so
     * typing does not disable publish and save draft. Safe because draft
     * writes are queued (createPacedDraftAction) and publish saves first.
     */
    background: async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        if (backgroundError.current) {
          backgroundError.current = false;
          setError(undefined);
        }
      } catch (error) {
        backgroundError.current = true;
        // A queued transaction may reject without a reason. Failure needs a
        // visible value, and a thrown function must not become a state updater.
        setError(() => error || new Error('The editor action failed. Please try again.', { cause: error }));
      }
    },
    run: async (fn: () => Promise<unknown>) => {
      pending.current++;
      setBusy(true);
      backgroundError.current = false;
      setError(undefined);
      setWarning(undefined);
      try {
        const result = await fn();
        if (
          result &&
          typeof result === 'object' &&
          'warning' in result &&
          typeof result.warning === 'string'
        )
          setWarning(result.warning);
      } catch (error) {
        setError(() => error || new Error('The editor action failed. Please try again.', { cause: error }));
      } finally {
        pending.current--;
        setBusy(pending.current > 0);
      }
    },
  };
}
function Help({ thread, className = 'compose-help' }: { thread?: boolean; className?: string }) {
  return thread ? (
    <p className={className}>
      Markdown supported. <code>![[id]]</code> quotes an item.{' '}
      <code>[[id]]</code> links an item. <code>[TK]an instruction[/TK]</code>{' '}
      marks AI-drafted text. Type <code>/image</code> on its own line, or
      paste or drop an image, to insert one there. Paste a URL over selected
      text to link it. Cmd/Ctrl+B, I and K make bold, italics and a link. Tab
      and Shift+Tab move a list item in and out; the line-break button ends a
      line inside a paragraph. <code>$x^2$</code> writes a formula.{' '}
      <Link to="/syntax">full syntax reference</Link>
    </p>
  ) : (
    <p className={className}>
      Markdown supported. Write <code>[[id]]</code> to link another item of
      yours or something you read (type <code>[[</code> for a picker), and{' '}
      <code>[TK]an instruction[/TK]</code> to mark a scope for AI-drafted text —
      a <em>generate</em> button appears, which saves and opens the editor.
      Type <code>/image</code> on its own line, or paste or drop an image, to
      insert one there. Paste a URL over selected text to link it. Cmd/Ctrl+B,
      I and K make bold, italics and a link.{' '}
      <Link to="/syntax">full syntax reference</Link>
    </p>
  );
}
/** Whether "syntax help" was left open (per device; false when storage is refused). */
const SYNTAX_HELP_KEY = 'studio.syntaxHelpOpen';
function syntaxHelpOpen() {
  try {
    return localStorage.getItem(SYNTAX_HELP_KEY) === '1';
  } catch {
    return false;
  }
}
/** The syntax paragraph behind a small "syntax help" disclosure, closed until opened once. */
function SyntaxHelp({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(syntaxHelpOpen);
  return (
    <details
      className="syntax-help"
      open={open}
      onToggle={(event) => {
        const next = (event.currentTarget as HTMLDetailsElement).open;
        setOpen(next);
        try {
          localStorage.setItem(SYNTAX_HELP_KEY, next ? '1' : '0');
        } catch {
          /* private mode: the choice lasts this page only */
        }
      }}
    >
      <summary>syntax help</summary>
      {children}
    </details>
  );
}
/**
 * Put `block` on its own paragraph at [start, end) of `text`, adding only the
 * blank lines the surrounding text does not already supply.
 */
export function insertBlock(text: string, start: number, end: number, block: string) {
  const before = text.slice(0, start);
  const after = text.slice(end);
  const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const trail = !after || after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  return { text: before + lead + block + trail + after, caret: (before + lead + block).length };
}

/** A line holding only `/image`, ending at the caret: the slash command. */
export function imageCommandAt(text: string, caret: number) {
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1;
  return text.slice(lineStart, caret).trim() === '/image' &&
    (caret === text.length || text[caret] === '\n')
    ? { start: lineStart, end: caret }
    : null;
}

/* ---------------- text tools: links, brackets, TK, scan ---------------- */

/** Link `raw` over [start, end) of the textarea: the selected words, or an autolink. */
function linkInto(
  el: HTMLTextAreaElement,
  raw: string,
  at: { start: number; end: number },
  change: (text: string) => void,
) {
  const result = insertLink(el.value, at.start, at.end, raw);
  if (!result) {
    toast('That is not a URL.');
    return;
  }
  setTextAt(el, change, result.text, result.caret);
  toast(linkToast(result));
}
/**
 * Pour-over (Burrow): a lone URL pasted while text is selected links the
 * selection. Anything else — no selection, an image, prose — pastes as usual.
 */
function pourOver(
  event: React.ClipboardEvent<HTMLTextAreaElement>,
  change: (text: string) => void,
) {
  const el = event.currentTarget;
  if (el.selectionStart === el.selectionEnd || event.clipboardData.files.length) return false;
  const text = event.clipboardData.getData('text/plain');
  if (!isUrl(text)) return false;
  event.preventDefault();
  linkInto(el, text, { start: el.selectionStart, end: el.selectionEnd }, change);
  return true;
}

type Platform = 'ios' | 'android' | 'other';
function platform(): Platform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'other';
}
const SCAN_HOW = {
  ios: (
    <>
      Long-press the text box and tap <b>Scan Text</b> (or AutoFill → Scan Text). iOS
      reads the camera live; nothing is uploaded.
    </>
  ),
  android: (
    <>
      If your keyboard shows a <b>scan text</b> or <b>Lens</b> button (Gboard on recent
      phones, the Samsung keyboard), tap it. Otherwise open <b>Google Lens</b>, point it
      at the text, tap <b>Copy text</b>, and paste here.
    </>
  ),
};

/**
 * The composer tool row's behaviour, shared by the composer and the editor:
 * link from clipboard, pour-over paste, `[[` / `![[` / `[TK]`, and the scan
 * sheet with its coach mark.
 */
function useTextTools(
  textarea: RefObject<HTMLTextAreaElement | null>,
  change: (text: string) => void,
) {
  const [scan, setScan] = useState<{ start: number; end: number } | null>(null);
  const [coach, setCoach] = useState<string>();
  useEffect(() => {
    if (!coach) return;
    const timer = setTimeout(() => setCoach(undefined), 4500);
    return () => clearTimeout(timer);
  }, [coach]);
  const range = () => {
    const el = textarea.current;
    const end = el?.value.length ?? 0;
    return el ? { start: el.selectionStart, end: el.selectionEnd } : { start: end, end };
  };
  const replace = (start: number, end: number, insert: string, select?: [number, number]) => {
    const el = textarea.current;
    if (!el) return;
    const caret = start + insert.length;
    setTextAt(el, change, el.value.slice(0, start) + insert + el.value.slice(end), ...(select ?? [caret, caret]));
  };
  const focusAt = (at: { start: number; end: number }) => {
    const el = textarea.current;
    if (!el) return;
    // After the sheet has handed focus back to its trigger.
    const focus = () => {
      el.focus();
      el.setSelectionRange(at.start, at.end);
    };
    requestAnimationFrame(focus);
    setTimeout(focus, 300);
  };
  return {
    pourOver: (event: React.ClipboardEvent<HTMLTextAreaElement>) => pourOver(event, change),
    async linkFromClipboard() {
      const el = textarea.current;
      if (!el) return;
      const at = range();
      let clip = '';
      let blocked = false;
      try {
        clip = (await navigator.clipboard.readText()).trim();
      } catch {
        blocked = true;
      }
      if (!isUrl(clip)) {
        // Some browsers will not let a page read the clipboard: typing or
        // pasting the URL is always the other way in.
        const typed = await prompt({
          title: 'link from clipboard',
          body: `${
            blocked
              ? 'This browser would not let the studio read the clipboard.'
              : 'The clipboard does not hold a URL.'
          } Paste or type one — trackers are stripped.`,
          label: 'URL',
          placeholder: 'https://…',
          ok: 'insert link',
        });
        if (typed === null) return;
        clip = typed;
      }
      linkInto(el, clip, at, change);
    },
    bracket(form: '[[' | '![[') {
      const el = textarea.current;
      if (!el) return;
      const { start, end } = range();
      if (form === '[[') return replace(start, end, '[[');
      // The directive owns its line.
      const text = el.value;
      const lineStart = text.lastIndexOf('\n', start - 1) + 1;
      const lead = text.slice(lineStart, start).trim() ? '\n' : '';
      const after = text.slice(end);
      const trail = after && !after.startsWith('\n') ? '\n' : '';
      const caret = start + lead.length + 3;
      replace(start, end, `${lead}![[${trail}`, [caret, caret]);
    },
    tk() {
      const el = textarea.current;
      if (!el) return;
      const { start, end } = range();
      const selection = el.value.slice(start, end);
      if (selection) return replace(start, end, `[TK]${selection}[/TK]`);
      const placeholder = 'an instruction';
      replace(start, end, `[TK]${placeholder}[/TK]`, [start + 4, start + 4 + placeholder.length]);
    },
    openScan: () => setScan(range()),
    sheet: (
      <Sheet open={!!scan} onClose={() => setScan(null)} title="scan text" className="scan-sheet">
        <div className="banner banner-info">
          <span className="mark" aria-hidden="true">
            i
          </span>
          <div className="body">
            {platform() === 'other' ? (
              <>
                <p data-platform="ios">
                  <b>iPhone:</b> {SCAN_HOW.ios}
                </p>
                <p data-platform="android">
                  <b>Android:</b> {SCAN_HOW.android}
                </p>
              </>
            ) : (
              <p data-platform={platform()}>{SCAN_HOW[platform() as 'ios' | 'android']}</p>
            )}
            <div className="scan-where">
              <Button
                className="btn btn-primary btn-mini"
                data-action="show-me-where"
                onClick={() => {
                  const at = scan ?? range();
                  setScan(null);
                  focusAt(at);
                  setCoach(
                    platform() === 'ios'
                      ? 'Long-press here, then tap Scan Text'
                      : 'Look for scan text / Lens on your keyboard',
                  );
                }}
              >
                show me where
              </Button>
            </div>
          </div>
        </div>
        <OcrScan
          insert={(scanned, asQuote) => {
            const el = textarea.current;
            const at = scan ?? range();
            setScan(null);
            if (!el) return;
            const words = scanned.split(/\s+/).filter(Boolean).length;
            if (asQuote) {
              const quote = scanned
                .split('\n\n')
                .map((p) => `> ${p}`)
                .join('\n>\n');
              const placed = insertBlock(el.value, at.start, at.end, quote);
              setTextAt(el, change, placed.text, placed.caret);
            } else replace(at.start, at.end, scanned);
            toast(`scanned ${words} word${words === 1 ? '' : 's'}`);
          }}
        />
        <div className="sheet-actions">
          <Sheet.Close>close</Sheet.Close>
        </div>
      </Sheet>
    ),
    coach: coach ? (
      <div className="coach" role="status">
        {coach}
      </div>
    ) : null,
  };
}
type TextTools = ReturnType<typeof useTextTools>;
/**
 * The tool row: attach image or video, link, scan, the bracket forms and TK, plus a
 * screen's own. One row of small line icons (.act, a 40px target each); each
 * keeps its words as its accessible name and its hover text as its title.
 * The bracket forms are syntax and show their own glyphs.
 */
/** The editing box's classes: fragments are tinted, and over-long text goes red. */
const boxClass = (fragment: boolean, length: number, base = '') =>
  [base, fragment && 'is-fragment', fragment && length > MAX && 'is-over'].filter(Boolean).join(' ') || undefined;

function CharCount({ fragment, length, id }: { fragment: boolean; length: number; id?: string }) {
  return (
    <span className={fragment && length > MAX ? 'counter over' : 'counter'} id={id}>
      {/* Only fragments have a length limit; a thread shows its count alone. */}
      {fragment ? `${length} / ${MAX}` : `${length} chars`}
    </span>
  );
}

function ToolRow({
  tools,
  thread,
  attach,
  attachId,
  disabled,
  children,
  className = 'tools',
  input,
}: {
  tools: TextTools;
  thread: boolean;
  attach: () => void;
  attachId: string;
  disabled?: boolean;
  children?: ReactNode;
  className?: string;
  /** The text box, for the extended formatting row (more-tools.tsx); the full editor passes it. */
  input?: RefObject<HTMLTextAreaElement | null>;
}) {
  return (
    <div className={className}>
      <Tooltip label="Upload an image or a short video clip and insert it at the cursor">
        <Button
          id={attachId}
          className="act icon-only tool"
          disabled={disabled}
          onClick={attach}
        >
          <ImageIcon />
          <span className="sr-only">attach image or video</span>
        </Button>
      </Tooltip>
      <Tooltip label="Read a URL from the clipboard, strip its trackers, and insert it at the cursor — or over the selected text">
        <Button
          className="act icon-only tool"
          data-action="link-clipboard"
          disabled={disabled}
          onClick={() => void tools.linkFromClipboard()}
        >
          <LinkIcon />
          <span className="sr-only">link from clipboard</span>
        </Button>
      </Tooltip>
      <Tooltip label="Scan printed text into the text box with your phone's camera">
        <Button
          className="act icon-only tool"
          data-action="scan"
          disabled={disabled}
          onClick={tools.openScan}
        >
          <Scan />
          <span className="sr-only">scan text</span>
        </Button>
      </Tooltip>
      <Tooltip label="Link to an item, inline anywhere: an ordinary link to its page that notifies no one">
        <Button
          className="act mono tool"
          data-action="bracket-link"
          disabled={disabled}
          aria-label="[[ link an item"
          onClick={() => tools.bracket('[[')}
        >
          [[
        </Button>
      </Tooltip>
      {/* Greyed rather than removed in a fragment, so the row doesn't shift when the kind changes. */}
      <Tooltip label={thread ? 'Quote an item on its own line: bakes a snapshot of it into this thread and tells its author' : 'Quotes are for threads. Make this a thread to quote an item.'}>
        <Button
          className="act mono tool"
          data-action="bracket-quote"
          disabled={disabled || !thread}
          aria-label="![[ quote an item"
          onClick={() => tools.bracket('![[')}
        >
          ![[
        </Button>
      </Tooltip>
      <Tooltip label="Write an instruction for the model; the generated text publishes disclosed as machine-written">
        <Button
          className="act mono tool"
          data-action="tk"
          disabled={disabled}
          aria-label="[TK] instruction"
          onClick={tools.tk}
        >
          [TK]
        </Button>
      </Tooltip>
      {children}
      {input ? <MoreTools input={input} disabled={disabled} /> : null}
    </div>
  );
}

/* ---------------- ⧉ copy + link, share… ---------------- */

/** Resolve only own references needed by this copy/share action. */
async function ownText(md: string) {
  const ids = new Set<string>();
  plainText(md, id => { ids.add(id); return undefined; });
  const resolved = new Map(await Promise.all([...ids].map(async id => {
    let row: { status: string; contentMd: string } | undefined = items.get(id);
    if (!row) {
      try { row = await unwrap(BlyggerApi.getItem({ client, path: { id } })); }
      catch (error) {
        if (!(error instanceof Error && 'statusCode' in error && error.statusCode === 404)) throw error;
      }
    }
    return [id, row?.status === 'public' ? row.contentMd : undefined] as const;
  })));
  return plainText(md, (id, form) => {
    const text = resolved.get(id);
    return text === undefined ? undefined : form === 'link' ? itemTitle(text) : plainText(text);
  });
}
async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  toast(done);
}
function useSharing() {
  const settings = useSettings();
  const base = settings?.siteUrl || new URL(`${mount}/`, location.origin).href;
  const url = (item: Shareable) => permalink(base, item.kind, item.id);
  return {
    copy: async (item: Shareable) =>
      copyText(textWithLink(await ownText(item.md), url(item)), 'copied text + link'),
    async share(item: Shareable) {
      const text = await ownText(item.md);
      if (navigator.share) {
        try {
          await navigator.share({ title: itemTitle(item.md), text, url: url(item) });
          return;
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') return;
        }
      }
      await copyText(textWithLink(text, url(item)), 'no share sheet here — copied text + link instead');
    },
  };
}
/** A row's published words: the working copy when it has no unpublished changes. */
async function publishedOf(item: Row): Promise<Shareable> {
  const kind = item.kind === 'thread' ? 'thread' : 'fragment';
  if (!item.dirty) return { id: item.id, kind, md: item.contentMd };
  const detail = await unwrap(BlyggerApi.getItem({ client, path: { id: item.id } }));
  return { id: item.id, kind, md: detail.published?.contentMd ?? detail.contentMd };
}

/** "published vN" with the permalink, copy + link and share… (Thicket's publish-success). */
function PublishedBanner({
  published,
  dismiss,
}: {
  published: Published | undefined;
  dismiss: () => void;
}) {
  const sharing = useSharing();
  if (!published) return null;
  // Version 0 is a private version: nothing went public, so nothing to link or share.
  if (published.version === 0) return (
    <div className="published" role="status" id="published-banner">
      <span className="mark" aria-hidden="true">✓</span>
      <span className="txt">added a private version; nothing was published</span>
      <Button className="x" aria-label="dismiss" onClick={dismiss}>×</Button>
    </div>
  );
  return (
    <div className="published" role="status" id="published-banner">
      <span className="mark" aria-hidden="true">
        ✓
      </span>
      <span className="txt">published v{published.version}</span>
      <Button className="x" aria-label="dismiss" onClick={dismiss}>
        ×
      </Button>
      <div className="acts">
        <a
          className="btn btn-ghost btn-mini"
          href={publicPath(published)}
          target="_blank"
          rel="noreferrer"
        >
          public permalink ↗
        </a>
        <Tooltip label="This item's text plus its permalink, ready to paste into another app">
          <Button className="btn btn-ghost btn-mini" data-action="copy-link" onClick={() => void sharing.copy(published)}>
            ⧉ copy + link
          </Button>
        </Tooltip>
        <Button
          className="btn btn-ghost btn-mini"
          data-action="share"
          onClick={() => void sharing.share(published)}
        >
          share…
        </Button>
      </div>
    </div>
  );
}

/**
 * Image uploads for both composers. An image goes where the author is
 * writing, not at the end (session 30, Venkat): at the caret when the attach
 * button is pressed, in place of a `/image` line, or where an image is pasted
 * or dropped. A placeholder holds the spot while the upload runs, so text
 * typed meanwhile cannot shift where the image lands; it is replaced by the
 * real markdown on success and removed on failure.
 */
function useUpload(
  id: string | undefined | (() => Promise<string | undefined>),
  textarea: React.RefObject<HTMLTextAreaElement | null>,
  setText: (text: string) => void,
  write: ReturnType<typeof createDraftAction>,
  failed?: (remaining: string) => Promise<void>,
) {
  const input = useRef<HTMLInputElement>(null);
  const action = useAction();
  const [attached, setAttached] = useState('');
  // Where the next picked file goes; captured when the picker opens, because
  // the textarea loses its selection while the file dialog has focus.
  const target = useRef<{ start: number; end: number } | null>(null);
  const current = () => textarea.current?.value ?? '';
  const caret = () => {
    const el = textarea.current;
    return el ? { start: el.selectionStart, end: el.selectionEnd } : { start: current().length, end: current().length };
  };
  const settings = useSettings();
  const upload = async (picked: File, at: { start: number; end: number }, clip: boolean) => {
    const itemId = typeof id === 'function' ? await id() : id;
    const token = uploadToken(picked.name || 'image');
    const placed = insertBlock(current(), at.start, at.end, token);
    setText(placed.text);
    try {
      // Large photos go up smaller (ROADMAP row 10), while the placeholder holds the spot;
      // a clip goes up as it is, with an interior frame as its poster when the browser can draw one.
      const file = clip ? picked : await shrinkImage(picked);
      const still = clip ? await pickPoster(picked) : null;
      const poster = still ? new File([still], 'poster.jpg', { type: 'image/jpeg' }) : undefined;
      const media = itemId
        ? await write({ type: 'upload', file, inline: true, ...(poster ? { poster } : {}) })
        : await uploadMedia({ file, inline: 'true', ...(poster ? { poster } : {}) });
      setText(current().replace(token, `![](${media.url})`));
      setAttached(media.url);
    } catch (error) {
      const now = current();
      const i = now.indexOf(token);
      const remaining = i >= 0 ? now.slice(0, i) + now.slice(i + token.length) : now;
      if (i >= 0) setText(remaining);
      // The caller settles what the failure leaves behind (the composer: a draft made only for it).
      await failed?.(remaining).catch(() => undefined);
      throw error;
    }
  };
  /**
   * Every file handed here is sent or named with the reason it was not (session 106: an
   * iPad clip refused with no word). A paste is the exception: it counts only images and
   * videos, and a clipboard holding text and none the studio takes is a text paste, left to
   * the textarea.
   */
  const uploadFiles = (files: Iterable<File>, at: { start: number; end: number }, paste?: { text: boolean }) => {
    // A paste answers only for the images and videos on the clipboard: any other file (a
    // text file copied in Finder) is not an upload, so the textarea keeps that paste.
    const handed = paste ? [...files].filter((file) => mayUpload(file) || /^(image|video)\//.test(file.type)) : [...files];
    if (!handed.length) return false;
    if (paste?.text && !handed.some(mayUpload)) return false;
    void action.run(async () => {
      const refused: string[] = [];
      for (const file of handed) {
        const plan = await planUpload(file, { clipMb: settings?.videoClipMb ?? 7, clipsMax: settings?.videoClipsMax ?? 100 });
        if (plan.send) await upload(plan.file, at, plan.file.type.startsWith('video/'));
        else refused.push(plan.message);
      }
      if (refused.length) throw new Error(refused.join(' '));
    });
    return true;
  };
  const pick = (at = caret()) => {
    target.current = at;
    input.current?.click();
  };
  // Leaving mid-upload strands the placeholder in the saved draft and the
  // image at the bottom of the page (studio#24), so it asks first.
  useBlocker({
    enableBeforeUnload: () => action.busy,
    shouldBlockFn: async () =>
      action.busy &&
      !(await confirm({
        title: 'An image is still uploading. Leave anyway? It will not be placed in the text.',
        ok: 'leave',
        danger: true,
      })),
  });
  return {
    input,
    action,
    attached,
    pick,
    /**
     * Call from the textarea's onChange with the new value. Returns the value
     * to keep: a completed `/image` line is removed and opens the picker.
     */
    command(value: string): string {
      const el = textarea.current;
      const at = el ? el.selectionStart : value.length;
      const hit = imageCommandAt(value, at);
      if (!hit) return value;
      const rest = value.slice(0, hit.start) + value.slice(hit.end);
      pick({ start: hit.start, end: hit.start });
      return rest;
    },
    textareaProps: {
      onPaste: (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
        if (uploadFiles(event.clipboardData.files, caret(), { text: Boolean(event.clipboardData.getData('text/plain')) })) event.preventDefault();
      },
      onDragOver: (event: React.DragEvent<HTMLTextAreaElement>) => {
        if ([...event.dataTransfer.items].some((i) => i.kind === 'file')) event.preventDefault();
      },
      onDrop: (event: React.DragEvent<HTMLTextAreaElement>) => {
        if (uploadFiles(event.dataTransfer.files, caret())) event.preventDefault();
      },
    },
    element: (
      <input
        ref={input}
        type="file"
        accept={UPLOAD_ACCEPT}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) uploadFiles([file], target.current ?? caret());
          event.target.value = '';
        }}
      />
    ),
  };
}
/** The upload's textarea handlers with pour-over in front of its paste. */
function textareaProps(upload: ReturnType<typeof useUpload>, tools: TextTools) {
  return {
    ...upload.textareaProps,
    onKeyDown: onFormatKey,
    onPaste: (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
      if (!tools.pourOver(event)) upload.textareaProps.onPaste(event);
    },
  };
}
/**
 * The changelog note, confirmed before a new version publishes (#40, session
 * 33). Version 1 has nothing to describe and never asks. For a later version
 * the dialog opens whenever there is a note to confirm: one typed by hand, one
 * from *draft note*, or — when Settings' auto_change_notes is on and the field
 * was left empty — one drafted now. An empty note with the setting off
 * publishes straight away, as before. `generated` is true only when the
 * confirmed text is exactly what the machine produced (noteIsGenerated).
 *
 * With the change classifier on (Settings' ai_model_classify, session 49) the
 * dialog always opens for a later version and asks for a category alongside
 * any draft. The category is an editable chip; with change_category_in_note it
 * also leads the note text (composeNote), here, where the author sees the note
 * exactly as it will publish. A classifier that fails shows why and leaves no
 * chip chosen; publishing is never blocked on it.
 */
type NoteChoice = { note: string; generated: boolean; category?: ChangeCategory | null };
type Classified = {
  loading: boolean;
  category: ChangeCategory | null;
  /** What the classifier said, kept to tell an untouched note from an edited one. */
  model: ChangeCategory | null;
  probability: number | null;
  reason?: string;
};
type PublishCommand = { type: 'publish'; note: string; generated: boolean; category?: ChangeCategory | null; visibility?: 'public' | 'private' };

/**
 * Raising a private item to public asks first and names the public hoppers it
 * will appear in (Venkat on studio#175). Every path that can raise calls this
 * (studio#178 R02), and reads the memberships when it asks, so one changed a
 * moment ago is named (R03). The caller then sends `visibility: 'public'`
 * explicitly, so a default changed while the dialog was open cannot turn the
 * answer into a private version (R04).
 */
async function confirmRaise(id: string): Promise<boolean> {
  const { hoppers } = await unwrap(BlyggerApi.getItem({ client, path: { id } }));
  const names = hoppers.filter((h) => h.public).map((h) => h.name);
  return confirm({
    title: `Make this item public? Anyone can read it once published, and it can never be private again.${names.length ? ` ${joinsHoppers(names)}` : ''}`,
    ok: 'make public',
  });
}

/**
 * Publishing a draft that sits in a public hopper names those hoppers first
 * (sealed-content-build-plan §1 0f law 7; Aneesh on studio#175, studio#178 V9).
 * A draft in no public hopper publishes as before, without a dialog.
 */
async function confirmDraftHoppers(id: string): Promise<boolean> {
  const { hoppers } = await unwrap(BlyggerApi.getItem({ client, path: { id } }));
  const names = hoppers.filter((h) => h.public).map((h) => h.name);
  return names.length ? confirm({ title: `Publish this item? ${joinsHoppers(names)}`, ok: 'publish' }) : true;
}
const joinsHoppers = (names: string[]) => `It will also appear in the public ${names.length === 1 ? 'hopper' : 'hoppers'} ${names.join(', ')}.`;

/**
 * Publish, and when the thread's `![[+ …]]` spans would make new items, say
 * how many and ask first (tangling-plan §2.2): the server refuses without
 * `tangle: true`, so the count is shown to every caller. Resolves undefined if
 * the author declines. After a tangle the source holds a directive per span,
 * so `source` is the rewritten working copy for the caller to take up; an
 * editor that kept its own text would otherwise save the spans back.
 */
async function publishTangle(write: ReturnType<typeof createDraftAction>, command: PublishCommand, itemId: () => string | undefined) {
  try {
    return { result: await write(command) };
  } catch (error) {
    const body = error instanceof BlyggerApiError ? (error.body as { code?: string; details?: { count?: number; parts?: string[] } }) : undefined;
    if (body?.code !== 'tangle-confirmation-required') throw error;
    const count = body.details?.count ?? 0;
    const ok = await confirm({
      title: `This will publish ${count} new item${count === 1 ? '' : 's'} and this thread`,
      body: (
        <>
          <ol className="tangle-parts">{(body.details?.parts ?? []).map((label, i) => <li key={i}>{label}</li>)}</ol>
          <p className="hint">
            Each new item is a thread of its own, published first: this thread quotes each <code>![[+ …]]</code>
            and links each <code>[[+ …]]</code>. To change one later, open that item.
          </p>
        </>
      ),
      ok: 'publish all',
    });
    if (!ok) return undefined;
    const result = await write({ ...command, tangle: true });
    const id = itemId();
    const source = id ? (await unwrap(BlyggerApi.getItem({ client, path: { id } }))).contentMd : undefined;
    return { result, source };
  }
}

function useNoteConfirm(write: ReturnType<typeof createDraftAction>) {
  const settings = useSettings();
  const [state, setState] = useState<{
    version: number;
    /** The note as the author first gave it, before any draft or category. */
    typed: string;
    text: string;
    drafted?: string;
    loading: boolean;
    error?: unknown;
    classify?: Classified;
    inNote: boolean;
    resolve: (choice: NoteChoice | null) => void;
  }>();
  const request = (
    item: { id: string; version: number },
    note: string,
    drafted?: string,
    /** Draft a summary of the history to date rather than of this change (session 61). */
    history = false,
  ): Promise<NoteChoice | null> => {
    const typed = note.trim();
    if (item.version === 0) return Promise.resolve({ note: typed, generated: false });
    const auto = !typed && !!settings?.autoChangeNotes;
    const classifying = !!settings?.aiModelClassify;
    if (!typed && !auto && !classifying) return Promise.resolve({ note: '', generated: false });
    const inNote = classifying && settings?.changeCategoryInNote !== false;
    return new Promise((resolve) => {
      setState({
        version: item.version + 1,
        typed,
        text: typed,
        drafted,
        loading: auto,
        inNote,
        classify: classifying ? { loading: true, category: null, model: null, probability: null } : undefined,
        resolve,
      });
      if (auto)
        write({ type: 'draft-note', history })
          .then((r) =>
            setState((s) => s && { ...s, drafted: r.note, loading: false, text: s.inNote ? composeNote(r.note, s.classify?.category ?? null) : r.note }),
          )
          .catch((error) => setState((s) => s && { ...s, loading: false, error }));
      if (classifying)
        write({ type: 'classify' })
          .then((r) =>
            setState((s) => s && {
              ...s,
              text: s.inNote ? recategorize(s.text, r.category) : s.text,
              classify: { loading: false, category: r.category, model: r.category, probability: r.probability, reason: r.reason },
            }),
          )
          .catch((error) =>
            setState((s) => s && {
              ...s,
              classify: { loading: false, category: null, model: null, probability: null, reason: error instanceof Error ? error.message : String(error) },
            }),
          );
    });
  };
  const finish = (choice: NoteChoice | null) => {
    state?.resolve(choice);
    setState(undefined);
  };
  /**
   * The text the machine produced, if the note began as a machine's: the
   * drafted note led by the classifier's own category, or that category alone
   * when the author left the note empty. Undefined when the author wrote it.
   */
  const machine = (s: NonNullable<typeof state>): string | undefined => {
    const category = s.inNote ? s.classify?.model ?? null : null;
    if (s.drafted !== undefined) return composeNote(s.drafted, category);
    return !s.typed && category ? category : undefined;
  };
  const choose = (category: ChangeCategory | null) =>
    setState((s) => s?.classify && {
      ...s,
      text: s.inNote ? recategorize(s.text, category) : s.text,
      classify: { ...s.classify, category },
    });
  const element = (
    <Modal
      open={!!state}
      close={() => finish(null)}
      title={state ? `Version ${state.version}` : ''}
      closeButton={false}
    >
      {state ? (
        <div className="note-confirm" id="note-confirm">
          {state.classify ? (
            <div className="change-category" id="change-category" role="radiogroup" aria-label="Kind of change">
              <span className="change-category-label">Kind</span>
              {state.classify.loading ? (
                <span className="h-hint" id="change-category-loading">classifying…</span>
              ) : (
                <>
                  {CHANGE_CATEGORIES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={state.classify!.category === c}
                      className={`chip${state.classify!.category === c ? ' chip-on' : ''}`}
                      data-category={c}
                      onClick={() => choose(state.classify!.category === c ? null : c)}
                    >
                      {c}
                      {state.classify!.model === c && state.classify!.probability !== null
                        ? ` · ${Math.round(state.classify!.probability * 100)}%`
                        : ''}
                    </button>
                  ))}
                </>
              )}
            </div>
          ) : null}
          {state.classify && !state.classify.loading && state.classify.model === null ? (
            <p className="h-hint" id="change-category-none">
              No kind suggested{state.classify.reason ? `: ${state.classify.reason}` : ''}. Choose one,
              or publish without.
            </p>
          ) : null}
          <label htmlFor="note-confirm-text">Change</label>
          <textarea
            id="note-confirm-text"
            value={state.text}
            disabled={state.loading}
            placeholder={state.loading ? 'Drafting a note…' : 'what changed? (optional)'}
            onChange={(e) => setState({ ...state, text: e.target.value })}
          />
          {state.drafted !== undefined && noteIsGenerated(state.text, machine(state)) ? (
            <p className="h-hint" id="note-confirm-generated">
              Drafted by the model; it will be marked as generated unless you
              edit it.
            </p>
          ) : state.drafted === undefined && noteIsGenerated(state.text, machine(state)) ? (
            <p className="h-hint" id="note-confirm-generated">
              The note is the classifier&apos;s label; it will be marked as
              generated unless you edit it.
            </p>
          ) : null}
          {state.error ? (
            <p className="h-hint">
              No note could be drafted:{' '}
              {state.error instanceof Error ? state.error.message : String(state.error)}.
              Write one, or confirm without.
            </p>
          ) : null}
          <div className="sheet-actions">
            <Button
              id="note-confirm-ok"
              className="btn btn-primary"
              disabled={state.loading || !!state.classify?.loading}
              onClick={() =>
                finish({
                  note: state.text.trim(),
                  generated: noteIsGenerated(state.text, machine(state)),
                  ...(state.classify ? { category: state.classify.category } : {}),
                })
              }
            >
              Confirm
            </Button>
            <Button id="note-confirm-cancel" className="btn btn-ghost" onClick={() => finish(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
  return { request, element };
}

/* ---------------- COMPOSE ---------------- */

const FILTERS = {
  all: { label: 'all' },
  drafts: { label: 'drafts' },
  changes: { label: 'unpublished changes' },
  public: { label: 'public' },
  withdrawn: { label: 'withdrawn' },
};
type Filter = keyof typeof FILTERS;

export function Compose({ q }: { q?: string } = {}) {
  useChrome({ framed: false });
  const settings = useSettings();
  const navigate = useNavigate();
  // Search (docs/search.md): this blyg only by default, drafts included.
  const [scope, setScope] = useState<'mine' | 'all'>(() => stored('blyg.compose.searchScope', ['mine', 'all'] as const, 'mine'));
  const setQuery = (next: string) => void navigate({ to: '/', search: { ...(next ? { q: next } : {}) }, replace: true });
  const action = useAction();
  const [text, setText] = useState('');
  const [kind, setKind] = useState<Kind>('fragment');
  const [id, setId] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [published, setPublished] = useState<Published>();
  const [filter, setFilter] = useState<Filter>('all');
  const input = useRef<HTMLTextAreaElement>(null);
  const result = useLiveInfiniteQuery(q => {
    let query = q.from({ item: items });
    if (filter === 'drafts') query = query.where(({ item }) => eq(item.version, 0));
    if (filter === 'changes') query = query.where(({ item }) => and(eq(item.dirty, true), eq(item.status, 'public')));
    if (filter === 'public' || filter === 'withdrawn') query = query.where(({ item }) => eq(item.status, filter));
    return query.orderBy(({ item }) => item.orderKey, { direction: 'asc', stringSort: 'lexical' });
  }, { pageSize: 25 });
  const totals = useLiveQuery(q => q.from({ summary: itemSummary }).findOne()).data;
  const current = useRef({ text, kind, id });
  current.current = { text, kind, id };
  const [draftKey, setDraftKey] = useState(0);
  const write = useMemo(() => createDraftAction(), [draftKey]);
  const save = async () => {
    const snapshot = { text: current.current.text, kind: current.current.kind };
    const result = await write({ type: 'save', text: snapshot.text, kind: snapshot.kind });
    const savedId = result.id;
    setId(savedId);
    current.current.id = savedId;
    if (current.current.text !== snapshot.text || current.current.kind !== snapshot.kind)
      return undefined;
    setSaved(true);
    return savedId;
  };
  useBlocker({
    enableBeforeUnload: () => !!current.current.text && !saved,
    shouldBlockFn: async () => {
      if (!current.current.text || saved) return false;
      try {
        return !(await save());
      } catch (error) {
        await action.run(async () => {
          throw error;
        });
        return true;
      }
    },
  });
  // Autosave (studio#23): text in the composer used to reach the server only
  // through save, publish, the editor button or an in-app navigation, so a
  // crashed tab or a closed laptop lost it. The first save creates the draft,
  // so it waits for a pause and a few real characters — a stray keystroke
  // should not leave an item behind; after that, edits save like the editor's.
  useEffect(() => {
    if (saved || !text.trim()) return;
    if (!id && (text.replace(/\s/g, '').length < 8)) return;
    // The first save creates the draft and holds the buttons while it does, so
    // a publish cannot race it into a second item; later saves stay quiet.
    const timer = setTimeout(() => void (id ? action.background(save) : action.run(save)), id ? 400 : 3000);
    return () => clearTimeout(timer);
  }, [text, kind, id, saved]);
  const change = (next: string) => {
    setText(next);
    setSaved(false);
  };
  // An upload from an empty composer first saves a draft to attach to. If the upload then fails,
  // that draft holds nothing but the placeholder autosave stored while it ran, and autosave never
  // stores empty text, so it stayed as a draft reading "uploading…" (session 106, an iPad clip
  // refused as too big). A draft made for a failed upload into an empty composer is deleted.
  const madeForUpload = useRef(false);
  const uploadTarget = async () => {
    const had = current.current.id;
    const savedId = await save();
    madeForUpload.current = !had && !!savedId;
    return savedId;
  };
  const uploadFailed = async (remaining: string) => {
    if (!madeForUpload.current || remaining.trim() || !current.current.id) return;
    madeForUpload.current = false;
    await write({ type: 'delete' });
    setId(undefined);
    current.current.id = undefined;
    setDraftKey((key) => key + 1);
    setSaved(false);
  };
  const upload = useUpload(uploadTarget, input, change, write, uploadFailed);
  const tools = useTextTools(input, change);
  const setKindTo = (value: Kind) => {
    setKind(value);
    setSaved(false);
  };
  const openEditor = async () => {
    const savedId = await save();
    if (savedId) await navigate({ to: '/edit/$id', params: { id: savedId } });
  };
  const publish = async () => {
    const savedId = await save();
    if (!savedId) return;
    const done = await publishTangle(write, { type: 'publish', note: '', generated: false }, () => savedId);
    if (!done) return;
    const { result } = done;
    setPublished({ id: savedId, kind, md: done.source ?? text, version: result.version });
    if (current.current.text === text) {
      setText('');
      setId(undefined);
      current.current.id = undefined;
      setDraftKey(key => key + 1);
      setSaved(false);
    }
    return result;
  };
  const rows = result.data ?? [];
  // The cap measures what would publish, as publish() does.
  const visible = useWithoutComments(text);
  const length = visible.length;
  const bars = useBars({ input, text, shown: text, change, run: action.run });
  const over = length > MAX && kind === 'fragment';
  return (
    <>
      <h2 className="view-h">compose</h2>
      <SyntaxHelp>
        <Help className="view-sub" />
      </SyntaxHelp>
      <PublishedBanner published={published} dismiss={() => setPublished(undefined)} />
      <div className="card composer">
        <ToggleGroup aria-label="kind" value={[kind]}>
          {(['fragment', 'thread'] as const).map((value) => (
            <Toggle
              key={value}
              data-kind={value}
              value={value}
              onClick={() => setKindTo(value)}
            >
              {value}
            </Toggle>
          ))}
        </ToggleGroup>
        {bars.above}
        <div className="ta-wrap">
          <textarea
            ref={input}
            id="composer-text"
            className={boxClass(kind === 'fragment', length)}
            aria-label="compose"
            placeholder={`compose a ${kind}…`}
            value={text}
            {...textareaProps(upload, tools)}
            onChange={(e) => change(upload.command(e.target.value))}
            spellCheck={bars.replaced('spellcheck') ? false : undefined}
            onClick={(e) => {
              const el = e.currentTarget;
              if (el.selectionStart === el.selectionEnd) bars.activate(el.selectionStart);
            }}
          />
          <MarksLayer input={input} text={text} marks={bars.marks} />
          <BracketPicker
            input={input}
            text={text}
            change={change}
            allowTransclude={kind === 'thread'}
          />
          <HandlePicker input={input} text={text} change={change} />
          {tools.coach}
        </div>
        {bars.below}
        {/* Tools left, actions right: one row where it fits, two on a phone. */}
        <div className="composer-foot">
          <ToolRow
            tools={tools}
            thread={kind === 'thread'}
            attach={() => upload.pick()}
            attachId="composer-attach"
            className="composer-tools"
          >
            <Button
              id="composer-full"
              className="act full-editor"
              disabled={action.busy}
              onClick={() => void action.run(openEditor)}
            >
              Full Editor →
            </Button>
          </ToolRow>
          <div className="composer-actions">
            <span className="save-state" id="composer-state" hidden={!saved}>
              {saved ? 'saved' : ''}
            </span>
            <CharCount id="composer-count" fragment={kind === 'fragment'} length={length} />
            <DraftCounter text={visible} run={action.run} />
            <span className="spacer" />
            {text.includes('[TK]') ? (
              <Button
                className="act"
                onClick={() => void action.run(openEditor)}
              >
                generate in editor →
              </Button>
            ) : null}
            <DesignButton
              size="small"
              id="save-draft-btn"
              disabled={action.busy}
              onClick={() => void action.run(save)}
            >
              save draft
            </DesignButton>
            <DesignButton
              size="small"
              id="publish-btn"
              variant="primary"
              disabled={action.busy}
              onClick={() => void action.run(publish)}
            >
              {settings?.defaultVisibility === 'private' ? 'add version' : 'publish'}
            </DesignButton>
          </div>
        </div>
        {over ? (
          <p className="hint over-hint">
            Too long for a fragment ·{' '}
            <button type="button" className="link" onClick={() => setKindTo('thread')}>
              make this a thread
            </button>
          </p>
        ) : null}
        {upload.element}
        <Failure error={action.error || upload.action.error} />
        {action.warning ? (
          <p role="status" className="publish-warning">
            {action.warning}
          </p>
        ) : null}
        <UnresolvedSources id={id} />
      </div>
      {tools.sheet}
      {totals?.all ? (
        <div className="page-search-row">
          <SearchBox value={q ?? ''} onChange={setQuery} label="search your items" />
          {q ? (
            <ToggleGroup aria-label="search scope" value={[scope]}>
              {(['mine', 'all'] as const).map((value) => (
                <Toggle
                  key={value}
                  value={value}
                  onClick={() => {
                    setScope(value);
                    store('blyg.compose.searchScope', value);
                  }}
                >
                  {value === 'mine' ? 'this blyg only' : 'everything'}
                </Toggle>
              ))}
            </ToggleGroup>
          ) : null}
        </div>
      ) : null}
      {q ? (
        <SearchResults filters={{ q, source: scope, include: 'drafts' }} ownOpens="editor" />
      ) : <>
      <Shelf />
      {totals?.all ? (
        <ToggleGroup className="filters" aria-label="show" value={[filter]}>
          {(Object.keys(FILTERS) as Filter[]).map((key) => (
            <Toggle
              key={key}
              data-filter={key}
              value={key}
              count={totals[key]}
              onClick={() => setFilter(key)}
            >
              {FILTERS[key].label}
            </Toggle>
          ))}
        </ToggleGroup>
      ) : null}
      {!result.isLoading && !rows.length && filter === 'all' ? (
        <p className="empty">
          <span className="em" aria-hidden="true">
            ✎
          </span>
          Nothing yet — compose your first fragment above.
        </p>
      ) : !result.isLoading && !rows.length ? (
        <p className="empty">Nothing here.</p>
      ) : null}
      <ol className="list items">
        {rows.map((item) => (
          <ItemRow key={item.id} item={item} onPublished={setPublished} />
        ))}
      </ol>
      {result.hasNextPage ? <Button disabled={result.isFetchingNextPage} onClick={() => void result.fetchNextPage()}>load more items</Button> : null}
      </>}
    </>
  );
}
/** Named impyrt sources the last save could not resolve: one wording, whatever the reason (studio#211). */
function UnresolvedSources({ id }: { id: string | undefined }) {
  const names = useUnresolvedSources(id);
  if (!names.length) return null;
  return (
    <p role="status" className="publish-warning" data-warning="unresolved-sources">
      {names.length === 1 ? 'A named source was' : `${names.length} named sources were`} not found, so{' '}
      {names.length === 1 ? 'it is' : 'they are'} not recorded: {names.join(', ')}. The text is saved.
    </p>
  );
}

function rowDot(item: Row) {
  if (item.status === 'withdrawn') return 'withdrawn';
  if (item.status === 'private') return 'private';
  if (item.version === 0) return 'draft';
  return item.dirty ? 'dirty' : 'public';
}
function ItemRow({
  item,
  onPublished,
}: {
  item: Row;
  onPublished: (published: Published) => void;
}) {
  const settings = useSettings();
  const sharing = useSharing();
  const action = useAction();
  const shelved = useShelf();
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(item.contentMd);
  const [saved, setSaved] = useState(false);
  const session = useMemo(() => {
    let revision = item.revision;
    let current = createDraftAction(item.id, revision);
    let pending = 0;
    const write: typeof current = async (command) => {
      pending++;
      try {
        const result = await current(command);
        if ('revision' in result && typeof result.revision === 'number')
          revision = result.revision;
        return result;
      } finally {
        pending--;
      }
    };
    return {
      write,
      acceptRevision(next: number) {
        // Opening a clean editor explicitly accepts a new baseline. Preserve
        // any active queue and do not roll back an acknowledged local write
        // while its polled props are still catching up.
        if (pending || next < revision) return false;
        if (next !== revision) {
          current = createDraftAction(item.id, next);
          revision = next;
        }
        return true;
      },
    };
  }, [item.id]);
  const { write } = session;
  const confirmNote = useNoteConfirm(write);
  const draft = useRef<Draft | null>(null);
  if (!draft.current)
    draft.current = new Draft(item.contentMd, async (content) => {
      await write({ type: 'save', text: content });
    });
  const acceptFresh = () => {
    if (draft.current!.dirty || !session.acceptRevision(item.revision)) return;
    draft.current!.accept(item.contentMd);
    setText(item.contentMd);
  };
  const kind: Kind = item.kind === 'thread' ? 'thread' : 'fragment';
  // `raise` is a private item going public; any other publish of a private item adds a private version.
  // A draft follows the blyg's default, so in Notebook mode it asks nothing: no hopper sees a private
  // version. The answer is sent explicitly, so a default changed mid-dialog cannot turn it (R04).
  const publishRow = async (raise = item.status === 'private') => {
    const going: 'public' | 'private' = item.status === 'private' ? (raise ? 'public' : 'private') : settings?.defaultVisibility === 'private' ? 'private' : 'public';
    if (raise && !(await confirmRaise(item.id))) return;
    if (item.status === 'draft' && going === 'public' && !(await confirmDraftHoppers(item.id))) return;
    const choice = await confirmNote.request(item, '');
    if (!choice) return;
    const visibility = item.version === 0 ? { visibility: going } : {};
    const done = await publishTangle(write, { type: 'publish', note: choice.note, generated: choice.generated, category: choice.category, ...visibility }, () => item.id);
    if (!done) return;
    if (done.source !== undefined) {
      draft.current!.accept(done.source);
      setText(done.source);
    }
    onPublished({ id: item.id, kind, md: draft.current!.text, version: done.result.version });
    return done.result;
  };
  const save = async () => {
    acceptFresh();
    const current = await draft.current!.save();
    if (current) setSaved(true);
    return current;
  };
  useBlocker({
    enableBeforeUnload: () => draft.current!.dirty,
    shouldBlockFn: async () => {
      if (!draft.current!.dirty) return false;
      try {
        return !(await save());
      } catch (error) {
        await action.run(async () => {
          throw error;
        });
        return true;
      }
    },
  });
  const quickEdit = (value: string) => {
    draft.current!.edit(value);
    setText(value);
    setSaved(false);
  };
  const visible = useWithoutComments(text);
  const length = visible.length;
  const ownWords = withoutComments(item.contentMd);
  const { count, withoutDirectives } = extractDirectives(ownWords);
  const stripped = previewStrip(
    withoutDirectives,
    parseScopes(withoutDirectives).scopes,
  );
  const html = renderMarkdown(stripped.text);
  const own = previewFromHtml(html);
  // An item that only quotes or links has no prose of its own, and read
  // "(empty draft)" here. Ask the preview endpoint once for what the reader
  // and public pages show (quotes baked, links resolved); until it answers,
  // say what the item does.
  const LINK = linkInline();
  const links = (ownWords.match(LINK) ?? []).length;
  // Bare [[id]] tokens are not prose: without them, is anything left?
  const prose = links ? previewFromHtml(renderMarkdown(stripped.text.replace(LINK, ''))) : own;
  const ownEmpty = !prose.title && !prose.body;
  const [resolved, setResolved] = useState<{ md: string; preview: ReturnType<typeof previewFromHtml>; html: string } | null>(null);
  useEffect(() => {
    if (!(ownEmpty || expanded) || !(count || links)) return;
    let live = true;
    unwrap(BlyggerApi.preview({ client, body: { contentMd: item.contentMd, itemId: item.id, kind: item.kind === 'thread' ? 'thread' : 'fragment' } }))
      .then((r) => live && setResolved({ md: item.contentMd, preview: previewFromHtml(r.html), html: r.html }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [ownEmpty, expanded, count, links, item.id, item.kind, item.contentMd]);
  const freshResolved = resolved?.md === item.contentMd ? resolved : null;
  const useResolved = ownEmpty && freshResolved && (freshResolved.preview.title || freshResolved.preview.body);
  const preview = useResolved ? freshResolved.preview : own;
  // The same, as written (0.80.0): formatting kept, flowed inline for the row.
  const shownHtml = useResolved ? freshResolved.html : html;
  const titleHtml = inlineHtml(headingHtml(shownHtml));
  const bodyHtml = inlineHtml(excerptHtml(shownHtml, 160, { dropHeading: true }));
  const doesOnly = count ? `Only quotes ${count} item${count === 1 ? '' : 's'}` : links ? `Only links ${links} item${links === 1 ? '' : 's'}` : null;
  const mutate = (fn: () => Promise<unknown>) =>
    void action.run(async () => {
      acceptFresh();
      if (draft.current!.dirty && !(await save())) return;
      return fn();
    });
  const dot = rowDot(item);
  const pin = async () => {
    if (
      await confirm({
        title: `Pin v${item.version}? It will stay fetchable forever.`,
        ok: `pin v${item.version}`,
      })
    )
      mutate(() => write({ type: 'pin', version: item.version }));
  };
  return (
    <li
      className={`item-row${expanded ? ' is-open' : ''}${item.dirty && item.status === 'public' ? ' dirty' : ''}`}
      data-id={item.id}
    >
      <button
        type="button"
        className="item-head"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className={`dot ${dot}`} title={item.status} />
        <span className="item-main">
          {preview.title || preview.body ? (
            <span className="item-title" dangerouslySetInnerHTML={{ __html: (preview.title && titleHtml) || bodyHtml }} />
          ) : (
            <span className="item-title empty">{doesOnly || '(empty draft)'}</span>
          )}
          {preview.title && preview.body ? (
            <span className="item-excerpt" dangerouslySetInnerHTML={{ __html: bodyHtml }} />
          ) : null}
          <span className="item-meta">
            {item.kind === 'thread' ? <span className="badge">thread</span> : null}
            {count ? <span className="badge">⧉{count}</span> : null}
            {item.stubOf ? <span className="badge">stub</span> : null}
            {item.forkedFrom ? <span className="badge">fork</span> : null}
            <span>
              {item.status} · v{item.version}
              {item.dirty && item.status === 'public' ? (
                <>
                  {' · '}
                  <b className="unpublished">unpublished changes</b>
                </>
              ) : null}
            </span>
          </span>
        </span>
        <span className="chev" aria-hidden="true">
          ›
        </span>
      </button>
      {expanded ? (
        <div className="item-detail">
          {open ? (
            <div className="quick-edit" id={`qe-${item.id}`}>
              <textarea
                aria-label="quick edit"
                className={boxClass(kind === 'fragment', length)}
                value={text}
                onKeyDown={onFormatKey}
                onPaste={(event) => void pourOver(event, quickEdit)}
                onChange={(event) => quickEdit(event.target.value)}
              />
              <div className="row qe-bar">
                {saved ? <span className="save-state">saved</span> : null}
                <CharCount fragment={kind === 'fragment'} length={length} />
                <DraftCounter text={visible} item={{ id: item.id, kind: item.kind, status: item.status, version: item.version, revision: item.revision }} run={action.run} />
                <span className="spacer" />
                <Button className="btn btn-ghost btn-mini" onClick={() => setOpen(false)}>
                  done
                </Button>
                <Button
                  className="btn btn-ghost btn-mini"
                  disabled={action.busy}
                  onClick={() => void action.run(save)}
                >
                  save draft
                </Button>
                <Button
                  className="btn btn-primary btn-mini"
                  disabled={action.busy}
                  onClick={() => mutate(() => publishRow(item.status === 'private' && settings?.defaultVisibility !== 'private'))}
                >
                  {settings?.defaultVisibility === 'private' && item.version === 0 ? 'add version' : item.status === 'private' ? 'publish publicly' : 'publish'}
                </Button>
              </div>
              <Help className="hint" />
            </div>
          ) : (
            <Html html={freshResolved?.html ?? html} />
          )}
          <div className="facts">
            <span>
              Created: {formatDateIn(item.created, settings?.timezone || 'UTC')}
            </span>
            {item.version > 0 ? (
              <span className="version-summary">
                <Link to="/edit/$id" params={{ id: item.id }} hash="history">
                  {item.version} version{item.version === 1 ? '' : 's'}
                </Link>
                {item.pins?.length ? (
                  <span className="pin-chips">
                    {' · '}
                    {item.pins.map((pin) => (
                      <a
                        key={pin.version}
                        href={`${mount}/${pin.kind === 'thread' ? 't' : 'f'}/${
                          item.id
                        }/v${pin.version}/`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        📌 v{pin.version}
                      </a>
                    ))}
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>
          {confirmNote.element}
          <Failure error={action.error} />
          {action.warning ? (
            <p role="status" className="publish-warning">
              {action.warning}
            </p>
          ) : null}
          <UnresolvedSources id={item.id} />
          <div className="actions">
            {item.kind === 'fragment' && item.status !== 'withdrawn' ? (
              <Button
                data-action="quick-edit"
                className={open ? 'btn btn-ghost btn-mini is-on' : 'btn btn-ghost btn-mini'}
                onClick={() => {
                  acceptFresh();
                  setOpen((value) => !value);
                }}
              >
                quick edit
              </Button>
            ) : null}
            <Link className="btn btn-ghost btn-mini" to="/edit/$id" params={{ id: item.id }}>
              full editor
            </Link>
            {item.status !== 'withdrawn' ? (
              <Button
                className="btn btn-ghost btn-mini"
                data-action="shelf"
                disabled={action.busy}
                onClick={() => void action.run(() => toggleShelf(shelved, ownEntry(item.id)))}
              >
                {shelfLabel(shelved, ownEntry(item.id))}
              </Button>
            ) : null}
            {item.version === 0 || item.dirty || item.status === 'withdrawn' ? (
              <Button
                className="btn btn-primary btn-mini"
                disabled={action.busy}
                onClick={() => mutate(() => publishRow())}
              >
                {item.status === 'withdrawn' ? 'republish' : item.status === 'private' ? 'publish publicly' : item.status === 'draft' && settings?.defaultVisibility === 'private' ? 'add version' : 'publish'}
              </Button>
            ) : null}
            {item.version === 0 ? (
              <Button
                className="btn btn-danger btn-mini"
                disabled={action.busy}
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Discard this unpublished draft?',
                      ok: 'discard',
                      danger: true,
                    })
                  )
                    void action.run(async () => {
                      acceptFresh();
                      await write({ type: 'delete' });
                      toast('Draft discarded', { tone: 'ok' });
                    });
                }}
              >
                discard
              </Button>
            ) : item.status === 'public' ? (
              <>
                <Tooltip label="This item's text plus its permalink, ready to paste into another app">
                  <Button
                    className="btn btn-ghost btn-mini"
                    data-action="copy-link"
                    onClick={() => void action.run(async () => sharing.copy(await publishedOf(item)))}
                  >
                    ⧉ copy + link
                  </Button>
                </Tooltip>
                <Button
                  className="btn btn-ghost btn-mini"
                  data-action="share"
                  onClick={() => void action.run(async () => sharing.share(await publishedOf(item)))}
                >
                  share…
                </Button>
                <Button
                  className="btn btn-ghost btn-mini"
                  disabled={action.busy}
                  onClick={() => void pin()}
                >
                  pin v{item.version}…
                </Button>
                <Button
                  className="btn btn-danger btn-mini"
                  disabled={action.busy}
                  onClick={async () => {
                    if (
                      await confirm({
                        title:
                          'Withdraw this item? This publishes a permanent endcap.',
                        ok: 'withdraw',
                        danger: true,
                      })
                    )
                      mutate(() => write({ type: 'withdraw' }));
                  }}
                >
                  withdraw
                </Button>
              </>
            ) : null}
          </div>
        </div>
      ) : (
        confirmNote.element
      )}
    </li>
  );
}

/** The extension slot beside a character count (docs/extensions.md). */
/**
 * The text as it would publish. Comments make that a parse of the whole
 * document, too slow for every keystroke on a long chapter, so it waits for a
 * pause in typing; text with no comment is its own answer at once (#131).
 */
const holdsComment = (text: string) => text.includes('/*') || text.includes('*/');

function useWithoutComments(text: string) {
  const plain = !holdsComment(text);
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    if (plain) return;
    const timer = setTimeout(() => setSettled(text), 300);
    return () => clearTimeout(timer);
  }, [plain, text]);
  if (plain) return text;
  // Text settled before the first comment is stale; a document holding one
  // or two comments parses quickly enough to answer now.
  return withoutComments(holdsComment(settled) ? settled : text);
}

function DraftCounter({ text, item, run }: { text: string; item?: DraftCounterContext['item']; run: (action: () => Promise<unknown>) => Promise<unknown> }) {
  const settings = useSettings();
  const navigate = useNavigate();
  const context: HostContext<DraftCounterContext> = {
    client,
    openDraft: async (body) => {
      const created = await createItem(body);
      await navigate({ to: '/edit/$id', params: { id: created.id } });
    },
    navigate: (location) => navigate(location as never),
    run: async (action) => void (await run(async () => action())),
    text,
    item,
  };
  return <DraftCounterSlot extensions={enabledExtensions(compiledExtensions, settings?.extensions)} context={context} />;
}

/**
 * The editor bars (docs/extensions.md, "Editor bars") for a screen whose text box is
 * `input`. `change` is the screen's own edit path, the one its tools use, so held-out
 * regions, autosave and the preview follow a bar's edits.
 */
function useBars({ input, text, shown, change, item, regions, run }: {
  input: RefObject<HTMLTextAreaElement | null>;
  text: string;
  shown: string;
  change: (text: string) => void;
  item?: DraftCounterContext['item'];
  regions?: EditorBarContext['regions'];
  run: (action: () => Promise<unknown>) => Promise<unknown>;
}) {
  const settings = useSettings();
  const navigate = useNavigate();
  const selection = () => {
    const el = input.current;
    return el ? { start: el.selectionStart, end: el.selectionEnd } : { start: shown.length, end: shown.length };
  };
  const replace = (start: number, end: number, insert: string) => {
    const el = input.current;
    if (!el) return;
    const from = Math.max(0, Math.min(start, el.value.length));
    const to = Math.max(from, Math.min(end, el.value.length));
    setTextAt(el, change, el.value.slice(0, from) + insert + el.value.slice(to), from + insert.length);
  };
  return useEditorBars(enabledExtensions(compiledExtensions, settings?.extensions), {
    client,
    openDraft: async (body) => {
      const created = await createItem(body);
      await navigate({ to: '/edit/$id', params: { id: created.id } });
    },
    navigate: (location) => navigate(location as never),
    run: async (action) => void (await run(async () => action())),
    text,
    shown,
    item,
    selection,
    insert: (insert) => {
      const { start, end } = selection();
      replace(start, end, insert);
    },
    replace,
    select: (start, end) => {
      const el = input.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(start, end);
      revealCaret(el);
    },
    regions,
  });
}

/* ---------------- EDITOR ---------------- */

export function EditorPage({ id }: { id: string }) {
  const [discarding, setDiscarding] = useState(false);
  useChrome({ tabs: false, framed: false });
  const collection = useMemo(() => itemDetail(id), [id]);
  const result = useLiveQuery({
    query: (q) => q.from({ item: collection }),
  });
  return result.data?.[0] ? (
    <Editor key={id} item={result.data[0]} onDiscarding={setDiscarding} />
  ) : discarding ? (
    <p>Discarding draft…</p>
  ) : (
    <p role={result.isReady ? 'alert' : undefined}>
      {result.isReady ? 'Item not found.' : 'Loading editor…'}
    </p>
  );
}
/** A collapsible card whose open state the screen can also set. */
function Card({
  id,
  open,
  setOpen,
  summary,
  hint,
  children,
}: {
  id?: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  summary: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <details
      className="card"
      id={id}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {summary}
        {hint !== undefined ? <span className="muted">{hint}</span> : null}
      </summary>
      {children}
    </details>
  );
}
const initiallyOpen = (hash: string) => location.hash === `#${hash}`;
/**
 * The full editor's held-out regions (`editorRegions`, docs/extensions.md). `box` is
 * what the text box shows; every edit made there goes through `change`, which puts
 * the regions back before the draft sees it. Hidden each time the editor opens;
 * shown, they are read-only, and an edit that touches one is refused. If a join
 * does not give back what the author sees, the edit is still saved whole and the
 * editor stops holding anything out until it is opened again.
 */
function useHeldOut(
  text: string,
  current: () => string,
  item: Detail,
  edit: (text: string) => void,
  input: RefObject<HTMLTextAreaElement | null>,
) {
  const settings = useSettings();
  const [showing, setShowing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [, refuse] = useState(0);
  type NativeInsertion = { before: string; next: string; input: InputEvent; hit: EditorRegion | undefined };
  const pendingInsertion = useRef<NativeInsertion | undefined>(undefined);
  const nativeInsertions = useRef(new WeakMap<Event, NativeInsertion>());
  const found = (full: string): EditorRegion[] =>
    editorRegions(enabledExtensions(compiledExtensions, settings?.extensions), {
      text: full,
      item: { id: item.id, kind: item.kind, status: item.status, version: item.version, revision: item.revision },
    });
  const regionsOf = (full: string): EditorRegion[] => (failed ? [] : found(full));
  // Found once per render: the box's regions, and the ones an editor bar's control sees.
  const all = found(text);
  const regions = failed ? [] : all;
  const parts = split(text, regions);
  const hiding = regions.length > 0 && !showing;
  /** `caret` is the text box's caret after a typed edit; tools that set the text leave it out. */
  const change = (next: string, caret?: number, nativeEvent?: Event) => {
    const full = current();
    const offered = nativeEvent ? nativeInsertions.current.get(nativeEvent) : undefined;
    if (nativeEvent) nativeInsertions.current.delete(nativeEvent);
    const now = regionsOf(full);
    if (!now.length) return edit(next);
    if (!hiding) {
      const hit = offered?.before === full && offered.next === next ? offered.hit : touches(now, full, next, caret);
      if (!hit) return edit(next);
      toast(`The ${hit.label} is read-only here.`);
      // The text box is controlled; a render puts back what it showed.
      refuse((n) => n + 1);
      return;
    }
    const before = split(full, now);
    const joined = join(next, rebase(before.held, before.shown, next, caret));
    if (split(joined, regionsOf(joined)).shown !== next) {
      setFailed(true);
      toast('The editor is showing the whole text now: a hidden part could not be kept apart from this edit.');
    }
    edit(joined);
  };
  // Matching bytes can hide a protected selection, or make an allowed edge
  // insertion look interior. Keep the offered insertion until its actual input
  // event, then bind that exact event to its source judgment. Deletions and tools
  // still use the post-change guard; browser history remains native.
  useEffect(() => {
    const el = input.current;
    if (!el || hiding) return;
    const protectSelection = (event: InputEvent) => {
      pendingInsertion.current = undefined;
      if (event.defaultPrevented || !event.inputType.startsWith('insert')) return;
      const before = current(), start = el.selectionStart, end = el.selectionEnd;
      const hit = touchesRange(regionsOf(before), before.length, start, end);
      if (hit && event.cancelable) {
        event.preventDefault();
        toast(`The ${hit.label} is read-only here.`);
        return;
      }
      const inserted = event.inputType === 'insertLineBreak' || event.inputType === 'insertParagraph' ? '\n' : event.data;
      if (inserted !== null) pendingInsertion.current = { before, next: before.slice(0, start) + inserted + before.slice(end), input: event, hit };
    };
    const receiveInsertion = (event: Event) => {
      const { inputType, data } = event as InputEvent;
      const offered = pendingInsertion.current;
      pendingInsertion.current = undefined;
      if (offered && !offered.input.defaultPrevented && inputType === offered.input.inputType && data === offered.input.data
        && current() === offered.before && el.value === offered.next) nativeInsertions.current.set(event, offered);
    };
    el.addEventListener('beforeinput', protectSelection);
    el.addEventListener('input', receiveInsertion, true);
    return () => {
      pendingInsertion.current = undefined;
      el.removeEventListener('beforeinput', protectSelection);
      el.removeEventListener('input', receiveInsertion, true);
    };
  }, [input, hiding, regionsOf, current]);
  const toggle = () => {
    const el = input.current;
    const caret = el ? (hiding ? toFull(el.selectionStart, parts.held) : toShown(el.selectionStart, text, regions)) : 0;
    setShowing(hiding);
    requestAnimationFrame(() => input.current?.setSelectionRange(caret, caret));
  };
  // For an editor bar that shows its own control (EditorBarContext.regions). Hiding also
  // leaves the fail-safe: the regions are found afresh in the text as it now stands.
  const control = all.length
    ? {
        labels: [...new Set(all.flatMap((region) => region.label.split(', ')))],
        hidden: hiding,
        show: () => {
          if (hiding) toggle();
        },
        hide: () => {
          if (hiding) return;
          const el = input.current;
          const caret = el ? toShown(el.selectionStart, text, all) : 0;
          setFailed(false);
          setShowing(false);
          requestAnimationFrame(() => input.current?.setSelectionRange(caret, caret));
        },
      }
    : undefined;
  const labels = [...new Set(parts.held.flatMap((region) => region.label.split(', ')))].join(', ');
  const notice = regions.length ? (
    <span className="held-out" data-held-out={hiding ? 'hidden' : 'shown'}>
      {hiding ? `${labels} hidden` : `${labels} read-only`}{' '}
      <button type="button" className="link-btn" onClick={toggle}>
        {hiding ? 'show' : 'hide'}
      </button>
    </span>
  ) : null;
  return { box: hiding ? parts.shown : text, change, notice, control };
}

/** How near the top of the window the pointer brings the focus view's controls back. */
const FOCUS_ZONE = 72;
const CARET_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);
/**
 * The editor's focus view: only the text, filling the screen. It is a CSS state
 * of the editor (authoring.css), not a second textarea, so the text, caret, undo
 * history and autosave all carry straight through; its preview tab is the editor's
 * own preview pane, on the same `pane` state phones use. Browser fullscreen is on
 * top where the browser has it, and the view works the same where it doesn't (iPhone)
 * or can't keep it while typing (iPad).
 *
 * The line being written stays mid-window: typing and the caret keys recentre it.
 * A click doesn't, since the text would jump from under the pointer, and scrolling
 * away is left alone until the next keystroke brings the writer back.
 */
function useFocusView(
  input: RefObject<HTMLTextAreaElement | null>,
  text: string,
  pane: 'draft' | 'preview',
  setPane: (pane: 'draft' | 'preview') => void,
) {
  const [active, setActive] = useState(false);
  const [shown, setShown] = useState(false);
  const toggled = useRef(false);
  const pointerY = useRef(Infinity);
  const caretFrame = useRef(0);
  const placed = useRef(false);
  const visit = useRef<{ fullscreen: boolean } | null>(null);
  useEffect(() => {
    input.current?.addEventListener('focus', () => { placed.current = true; }, { once: true });
  }, []);
  const writing = active && pane === 'draft';
  const exiting = useRef<Promise<void> | null>(null);
  const leaveFullscreen = () => {
    if (!document.fullscreenElement) return;
    const done = document.exitFullscreen().catch(() => {}).then(() => {
      if (exiting.current === done) exiting.current = null;
    });
    exiting.current = done;
  };
  const go = (next: boolean) => {
    toggled.current = true;
    // An author who hasn't placed the caret yet is here to carry on from the end.
    const el = input.current;
    if (next && el && !placed.current && !el.selectionEnd) el.setSelectionRange(el.value.length, el.value.length);
    setActive(next);
    setPane('draft');
    setShown(next);
    const mine = next ? { fullscreen: false } : null;
    visit.current = mine;
    // iPad Safari has the API but leaves fullscreen when its keyboard comes up, which
    // would read here as Escape and end the visit: the view does without it there.
    if (next && platform() !== 'ios') {
      const request = () =>
        document.documentElement.requestFullscreen?.().then(() => {
          if (visit.current === mine) mine!.fullscreen = true;
          // Left while the browser was still going fullscreen: come back out.
          else if (!visit.current) leaveFullscreen();
        }).catch(() => {});
      // Asked for while a quick previous visit's exit is still running, the browser
      // says yes at once and the exit then lands on this visit.
      if (exiting.current) void exiting.current.then(request);
      else void request();
    }
  };
  const toggle = () => go(!active);
  const center = () => {
    const el = input.current;
    if (el && writing && document.activeElement === el && el.selectionStart === el.selectionEnd) revealCaret(el);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as Element).closest?.('.sheet')) return;
      const mod = event.metaKey || event.ctrlKey;
      if (active && event.key === 'Enter' && mod && event.altKey) {
        event.preventDefault();
        setPane(pane === 'draft' ? 'preview' : 'draft');
        return;
      }
      const chord = event.key === 'Enter' && event.shiftKey && mod;
      // The picker takes Escape first (preventDefault): it dismisses the picker only.
      if (chord || (active && event.key === 'Escape' && !event.defaultPrevented)) {
        event.preventDefault();
        toggle();
        return;
      }
      // After the browser has moved the caret. Shift extends a selection: leave it be.
      if (writing && CARET_KEYS.has(event.key) && !event.shiftKey) caretFrame.current = requestAnimationFrame(center);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  // Every edit, however it came (typing, paste, undo, the picker), before it paints.
  useLayoutEffect(center, [text]);
  // The controls fade once the writer is typing.
  useEffect(() => {
    if (active) setShown(false);
  }, [text]);
  // An on-screen keyboard shortens the window. Pinch zoom also resizes it: leave that.
  useEffect(() => {
    const view = window.visualViewport;
    if (!writing || !view) return;
    const root = document.documentElement;
    const onResize = () => {
      if (view.scale >= 1.01) return;
      // The view stops above the keyboard, so nothing in it ends up behind one.
      root.style.setProperty('--focus-keyboard', `${Math.max(0, innerHeight - view.height - view.offsetTop)}px`);
      center();
    };
    onResize();
    view.addEventListener('resize', onResize);
    return () => {
      view.removeEventListener('resize', onResize);
      root.style.removeProperty('--focus-keyboard');
    };
  }, [writing]);
  // A tab switch takes the keyboard along; the text keeps its caret and scroll.
  useEffect(() => {
    if (!active) return;
    if (pane === 'draft') input.current?.focus({ preventScroll: true });
    else document.getElementById('preview-pane')?.focus({ preventScroll: true });
  }, [active, pane]);
  useEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    root.classList.add('focus-view');
    // Shown on the way in, so the writer learns they exist.
    const introduced = setTimeout(() => {
      if (pointerY.current >= FOCUS_ZONE) setShown(false);
    }, 2500);
    // The browser keeps Escape for itself in fullscreen, so its exit is how that
    // key arrives here. With a picker or sheet open, that Escape was meant for it.
    // Only once this visit's own request has gone through: an exit before then is
    // left over from a quick previous visit.
    const onFullscreen = () => {
      if (!document.fullscreenElement && visit.current?.fullscreen && !document.querySelector('[data-pane=draft] .picker, .sheet')) go(false);
    };
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => {
      clearTimeout(introduced);
      document.removeEventListener('fullscreenchange', onFullscreen);
      root.classList.remove('focus-view');
      leaveFullscreen();
    };
  }, [active]);
  // Bring the writer back to their caret, once the box has its new shape; going
  // fullscreen resizes it again a moment later. On a touch screen, leaving does
  // not take focus, or the keyboard would rise over the buttons being returned to.
  useEffect(() => {
    const el = input.current;
    if (!toggled.current || !el) return;
    if (active || matchMedia('(hover: hover)').matches) el.focus({ preventScroll: true });
    const observer = new ResizeObserver(() => revealCaret(el));
    observer.observe(el);
    const settled = setTimeout(() => observer.disconnect(), 1500);
    return () => {
      clearTimeout(settled);
      observer.disconnect();
    };
  }, [active]);
  return {
    active,
    toggle,
    // Nothing to type on the preview tab, and the way back must stay in sight.
    controls: shown || pane === 'preview',
    toggleControls: () => setShown((value) => !value),
    surface: active
      ? {
          onPointerMove: (event: React.PointerEvent) => {
            if (event.pointerType !== 'mouse' || event.buttons) return;
            pointerY.current = event.clientY;
            setShown(event.clientY < FOCUS_ZONE);
          },
          onPointerDown: (event: React.PointerEvent) => {
            // A click must not be recentred by a key pressed just before it.
            cancelAnimationFrame(caretFrame.current);
            if (event.pointerType !== 'mouse' && !(event.target as Element).closest('.focus-bar, .focus-hot')) setShown(false);
          },
        }
      : {},
  };
}
function Editor({ item, onDiscarding }: { item: Detail; onDiscarding?: (active: boolean) => void }) {
  const navigate = useNavigate();
  const settings = useSettings();
  const sharing = useSharing();
  const action = useAction();
  const write = useMemo(() => createDraftAction(item.id, item.revision), [item.id]);
  const draft = useRef<Draft | null>(null);
  if (!draft.current) {
    draft.current = new Draft(item.contentMd, async (text) => {
      await write({ type: 'save', text });
    });
    const cleaned = stripStaleUploads(item.contentMd);
    if (cleaned !== item.contentMd) draft.current.edit(cleaned);
  }
  const [text, setText] = useState(draft.current.text);
  const [note, setNote] = useState('');
  // The note the studio drafted (#40); `generated` is sent only while the
  // field still holds exactly that text — an edit makes the words the author's.
  const [drafted, setDrafted] = useState<string>();
  // Off by default and not remembered: a history-to-date note is a choice per version.
  const [historyNote, setHistoryNote] = useState(false);
  const confirmNote = useNoteConfirm(write);
  const [preview, setPreview] =
    useState<Awaited<ReturnType<typeof getPreview>>>();
  // The version in the viewer: a public one (v3) or a private one (p2).
  const [version, setVersion] = useState<{ label: string; contentHtml: string }>();
  const [saved, setSaved] = useState(false);
  const [replacing, setReplacingState] = useState(false);
  const replacementPending = useRef(false);
  const setReplacing = (active: boolean) => {
    replacementPending.current = active;
    setReplacingState(active);
  };
  const [published, setPublished] = useState<Published>();
  // Phones show one pane at a time; ≥900px shows both (authoring.css).
  const [pane, setPane] = useState<'draft' | 'preview'>('draft');
  const [noteOpen, setNoteOpen] = useState(false);
  const [tkOpen, setTkOpen] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(() => initiallyOpen('history'));
  const leaving = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const save = async () => {
    clearTimeout(saveTimer.current);
    const current = await draft.current!.save();
    if (current) setSaved(true);
    return current;
  };
  useBlocker({
    enableBeforeUnload: () => !leaving.current && (replacementPending.current || draft.current!.dirty),
    shouldBlockFn: async () => {
      if (leaving.current) return false;
      if (replacementPending.current) return true;
      if (!draft.current!.dirty) return false;
      try {
        return !(await save());
      } catch (error) {
        await action.run(async () => {
          throw error;
        });
        return true;
      }
    },
  });
  const edit = (text: string) => {
    draft.current!.edit(text);
    setText(text);
    setSaved(false);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void action.background(save), 400);
  };
  useEffect(() => () => clearTimeout(saveTimer.current), []);
  const held = useHeldOut(text, () => draft.current!.text, item, edit, input);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void getPreview(text, item.id, item.kind, controller.signal)
        .then(setPreview)
        .catch((error) => {
          if (!controller.signal.aborted)
            setPreview({
              html: '',
              scopes: [],
              errors: [
                {
                  reason:
                    error instanceof Error ? error.message : String(error),
                },
              ],
            });
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, item.id, item.kind]);
  const upload = useUpload(item.id, input, held.change, write);
  const tools = useTextTools(input, held.change);
  const operation = (fn: () => Promise<unknown>) =>
    void action.run(async () => {
      if (!(await save())) return;
      return fn();
    });
  // The same words as the composer's control (studio#212): it names the kind
  // asked for, so pressing the current one does nothing.
  const setKindTo = (value: Kind) => {
    if (value !== item.kind) operation(() => write({ type: 'update', changes: { kind: value } }));
  };
  const restore = async (version: number, discardChanges = false) => {
    // A published version holds no comments, so going back to one loses them.
    const notes = parseComments(text).ranges.length ? ' Your comments to self in this draft go too.' : '';
    const question = discardChanges
      ? {
          title: `Discard unpublished changes and go back to the published v${version}?`,
          body: `The public item is not affected — it is already v${version}.${notes}`,
          ok: 'discard changes',
          danger: true,
        }
      : {
          title: `Restore v${version} into the working copy?`,
          body: `Nothing is published yet and no version is rewound — this replaces your current draft, which you would then publish as v${
            item.version + 1
          }.${notes}`,
          ok: `restore → v${item.version + 1}`,
        };
    if (!(await confirm(question))) return;
    clearTimeout(saveTimer.current);
    setReplacing(true);
    try {
      const restored = await write({ type: 'restore', version });
      draft.current!.accept(restored.contentMd);
      setText(restored.contentMd);
      setSaved(true);
    } finally {
      setReplacing(false);
    }
  };
  const discardDraft = async () => {
    if (
      !(await confirm({
        title: 'Discard this draft? It was never published.',
        ok: 'discard draft',
        danger: true,
      }))
    )
      return;
    clearTimeout(saveTimer.current);
    setReplacing(true);
    onDiscarding?.(true);
    try {
      await write({ type: 'delete' });
      leaving.current = true;
      await navigate({ to: '/' });
      toast('Draft discarded', { tone: 'ok' });
    } finally {
      setReplacing(false);
      onDiscarding?.(false);
    }
  };
  const withdraw = async () => {
    if (
      !(await confirm({
        title:
          "Withdraw this item? This publishes a permanent endcap — reversible by republishing, but the withdrawal itself can't be undone.",
        ok: 'withdraw',
        danger: true,
      }))
    )
      return;
    operation(() => write({ type: 'withdraw' }));
  };
  const generate = async (scope: number) => {
    const revision = draft.current!.revision;
    let result = await write({ type: 'generate', scope });
    // Links in the draft that could not be read (decision #117): the author
    // decides whether to generate without them. Nothing was saved yet.
    if ('checkpoint' in result) {
      const { read, total, failed } = result.checkpoint;
      const go = await confirm({
        title: `${failed.length} of ${total} ${total === 1 ? 'link' : 'links'} in the draft could not be read. Generate anyway?`,
        body: (
          <>
            <p className="hint">
              {read ? `The ${read} that could be read will be drawn on and listed as sources. ` : ''}
              The model sees only the address of the others, so it should not describe them.
            </p>
            <details className="tk-checkpoint-details">
              <summary>Details</summary>
              <ul>
                {failed.map((f) => (
                  <li key={f.link}>
                    <code>{f.link}</code>: {f.reason}
                  </li>
                ))}
              </ul>
            </details>
          </>
        ),
        ok: 'generate anyway',
      });
      if (!go) return;
      result = await write({ type: 'generate', scope, proceed: true });
      if ('checkpoint' in result) return;
    }
    // `text` is the scope's output alone; the draft is the whole document with
    // it spliced in, which the server has already saved. Replacing the draft
    // with `text` threw away everything around the scope (0.10.0–0.27.1).
    if (draft.current!.revision === revision) edit(result.contentMd);
  };
  const pin = async (version: number) => {
    // A pin keeps the version's clips forever too (session 106): say how much, before it is promised.
    const clips = await unwrap(BlyggerApi.getVersion({ client, path: { id: item.id, v: version } }))
      .then(async (found) => pinClipNote(await Promise.all(clipUrls(found.contentHtml, location.origin).map((url) => clipBytes(url)))))
      .catch(() => 'The studio could not check this version for video clips; a pin keeps any it has forever.');
    if (
      !(await confirm({
        title: `Pin v${version}? This is irrevocable — it stays fetchable forever, even past withdrawal.`,
        ...(clips ? { body: clips, ok: 'pin with clips', cancel: "don't pin" } : { ok: 'pin' }),
      }))
    )
      return;
    await write({ type: 'pin', version });
  };
  // `ask` runs inside the operation, so the button stays disabled while it reads the item's hoppers
  // and a failed read shows as an error (Venkat, session 86: refuse with an error).
  const publish = (visibility?: 'public', ask?: () => Promise<boolean>) =>
    operation(async () => {
      if (ask && !(await ask())) return;
      const choice = await confirmNote.request(item, note, drafted, historyNote);
      if (!choice) return;
      const done = await publishTangle(write, { type: 'publish', note: choice.note, generated: choice.generated, category: choice.category, ...(visibility ? { visibility } : {}) }, () => item.id);
      if (!done) return;
      if (done.source !== undefined) {
        draft.current!.accept(done.source);
        setText(done.source);
      }
      // A note describes one change; it must not ride along on the next.
      setNote('');
      setDrafted(undefined);
      setPublished({ id: item.id, kind: item.kind, md: draft.current!.text, version: done.result.version });
      // A publish that recorded merges offers to withdraw what it absorbed (§16.17).
      if (item.mergePending.length) await offerWithdrawMerged(item.id, done.result.version, item.mergePending);
      return done.result;
    });
  // A private version (decision #94): nothing public changes, so no note dialog.
  const keepPrivately = () =>
    operation(async () => {
      const result = await write({ type: 'publish', note: '', generated: false, visibility: 'private' });
      toast('Added a private version. Nothing was published.', { tone: 'ok' });
      return result;
    });
  // A private-default blyg (Venkat, 2026-11-22): one button, the radio says
  // which kind of version. Going public asks first, since it can't be undone.
  const notebook = settings?.defaultVisibility === 'private' && item.version === 0;
  const [visibility, setVisibility] = useState<'public' | 'private'>('private');
  const addVersion = async () => {
    if (visibility === 'private') return keepPrivately();
    publish('public', () => confirmRaise(item.id));
  };
  const focus = useFocusView(input, held.box, pane, setPane);
  const bars = useBars({
    input,
    text,
    shown: held.box,
    change: held.change,
    item: { id: item.id, kind: item.kind, status: item.status, version: item.version, revision: item.revision },
    regions: held.control,
    run: action.run,
  });
  const isThread = item.kind === 'thread';
  const isPublic = item.status === 'public';
  // Attachments the live version lists that the working copy no longer has.
  const dropped = item.publishedMedia.filter((m) => !item.media.some((w) => w.id === m.id));
  // Own items can go in hoppers beside what you read (session 47); "~own" is
  // the store's marker for them (src/importer/store.ts OWN_SUBSCRIPTION).
  const addToHopper = async () => {
    await preloadView(listViews.hoppers);
    // Action menus retain their callbacks. Read the loaded rows here rather
    // than capturing the editor's rows when the outer menu opens.
    const buckets = listViews.hoppers.toArray;
    const chosen = await menu({
      title: '+ add to hopper…',
      rows: [
        ...buckets.map((bucket) => ({ key: `hopper:${bucket.id}`, icon: '▤', label: bucket.name })),
        { key: 'new', icon: '＋', label: 'new hopper…' },
      ],
    });
    if (!chosen) return;
    let hopperId = chosen.slice('hopper:'.length);
    let name = buckets.find((bucket) => bucket.id === hopperId)?.name;
    if (chosen === 'new') {
      const typed = await prompt({ title: 'Name the new hopper:' });
      if (!typed?.trim()) return;
      const hopper = await createHopper(typed);
      hopperId = hopper.id;
      name = hopper.name;
    }
    await addHopperItem({ id: hopperId, sub: '~own', remoteId: item.id });
    toast(`added to ${name}`);
  };
  const visible = useWithoutComments(text);
  const length = visible.length;
  // A comment to self is not an unpublished change.
  const edited = !saved && visible !== withoutComments(item.contentMd);
  // One discard decision and one action for the ⋯ menu and the action bar (discard-offer.ts).
  const discard = discardOffer({ version: item.version, isPublic, dirty: !!item.dirty, edited });
  const runDiscard = () => void action.run(discard === 'draft' ? discardDraft : () => restore(item.version, true));
  // Unpublished changes, discounting a working copy that already holds the
  // published words again (discard changes leaves `dirty` set on purpose).
  const unpublished =
    edited ||
    (item.dirty &&
      !(
        visible === item.published?.contentMd &&
        !item.published?.generated.length
      ));
  const scopes = preview?.scopes ?? [];
  // A card opens when it has something to say; the author can close it again.
  useEffect(() => {
    if (item.version > 0 && unpublished) setNoteOpen(true);
  }, [item.version > 0 && unpublished]);
  useEffect(() => {
    if (scopes.length) setTkOpen(true);
  }, [scopes.length > 0]);
  useEffect(() => {
    if (upload.attached) setMediaOpen(true);
  }, [upload.attached]);
  const shelved = useShelf();
  const shareable: Shareable = {
    id: item.id,
    kind: item.kind,
    md: item.published?.contentMd ?? item.contentMd,
  };
  const more = () =>
    void menu({
      rows: [
        item.version === 0 && settings?.defaultVisibility !== 'private' && {
          icon: '◌',
          label: 'publish privately',
          description: 'keep a version only you can see; publishing makes it public as v1',
          disabled: action.busy,
          onSelect: () => void keepPrivately(),
        },
        isPublic && {
          icon: '↗',
          label: 'public permalink ↗',
          onSelect: () => void window.open(publicPath(shareable), '_blank', 'noreferrer'),
        },
        isPublic && {
          icon: '⧉',
          label: 'copy + link',
          description: "this item's text plus its permalink, for pasting into another app",
          onSelect: () => void sharing.copy(shareable),
        },
        isPublic && {
          icon: '⇪',
          label: 'share…',
          onSelect: () => void sharing.share(shareable),
        },
        // The static front page (session 47): a published thread at the public root.
        isPublic && isThread && settings && {
          icon: '⌂',
          label: settings.frontPage === item.id ? 'stop using as front page' : 'set as front page',
          description:
            settings.frontPage === item.id
              ? 'your public home page goes back to your latest items'
              : `readers arriving at your blyg see this thread; your latest items move to /${settings.postsPath}/`,
          disabled: action.busy,
          onSelect: () =>
            void action.run(async () => {
              const front = settings.frontPage === item.id ? '' : item.id;
              await settingsCollection.update('settings', (row) => {
                row.frontPage = front;
              }).when('settled');
              toast(front ? 'This thread is now your front page' : 'Your home page shows your latest items again', { tone: 'ok' });
            }),
        },
        item.status !== 'withdrawn' && {
          icon: '⊤',
          label: shelfLabel(shelved, ownEntry(item.id)),
          description: ownIds(shelved).includes(item.id) ? undefined : 'keep it at the top of your compose list, in your order',
          disabled: action.busy,
          onSelect: () => void action.run(() => toggleShelf(shelved, ownEntry(item.id))),
        },
        item.status !== 'withdrawn' && {
          icon: '▤',
          label: 'add to hopper…',
          description: isPublic ? undefined : 'it shows on a public hopper once published',
          disabled: action.busy,
          onSelect: () => void action.run(addToHopper),
        },
        isPublic && {
          icon: '⇉',
          label: 'copies elsewhere…',
          description: 'list where you posted this on other networks; it makes no new version',
          disabled: action.busy,
          onSelect: () => void editSyndication(item.id, item.version, (entries) => write({ type: 'syndication', entries })),
        },
        item.status !== 'withdrawn' && {
          icon: '⤵',
          label: 'merge from…',
          description: "add another item's pinned text at the bottom of this one",
          disabled: action.busy,
          onSelect: () => void navigate({ to: '/merge', search: { target: item.id } }),
        },
        isPublic && {
          icon: '📌',
          label: `pin v${item.version}…`,
          onSelect: () => void action.run(() => pin(item.version)),
        },
        discard && {
          icon: discard === 'draft' ? '✕' : '↺',
          label: DISCARD_LABELS[discard],
          danger: true,
          disabled: action.busy || upload.action.busy,
          onSelect: runDiscard,
        },
        isPublic && {
          icon: '⊘',
          label: 'withdraw',
          danger: true,
          disabled: action.busy,
          onSelect: () => void withdraw(),
        },
      ],
    });
  const writingInFocus = focus.active && pane === 'draft';
  return (
    <div className={focus.active ? 'editor is-focus' : 'editor'} {...focus.surface}>
      {focus.active ? (
        <>
          {/* A tap here brings the controls back, without moving the caret. */}
          <div className="focus-hot" aria-hidden="true" onClick={focus.toggleControls} />
          <div className="focus-bar" data-shown={focus.controls}>
            <div className="segmented compact" role="group" aria-label="focus view tab">
              {(
                [
                  ['draft', 'write'],
                  ['preview', 'preview'],
                ] as const
              ).map(([value, label]) => (
                <Tooltip key={value} label="Switch tab (⌘⌥↩ or Ctrl+Alt+Enter)">
                  <button
                    type="button"
                    data-tab={value}
                    aria-pressed={pane === value}
                    className={pane === value ? 'seg is-active' : 'seg'}
                    onClick={() => setPane(value)}
                  >
                    {label}
                  </button>
                </Tooltip>
              ))}
            </div>
            <Tooltip label="Exit focus view (Esc)">
              <Button
                className="act icon-only focus-exit"
                data-action="exit-focus"
                aria-label="exit focus view"
                onClick={focus.toggle}
              >
                <ExitFocus />
              </Button>
            </Tooltip>
          </div>
        </>
      ) : null}
      <p className="ed-head">
        <Link to="/">← compose</Link> · {item.kind} · {item.status} · v
        {item.version}
        {item.version > 0 && unpublished ? (
          <>
            {' '}
            <span className="badge badge-warn" id="unpublished-badge">
              unpublished changes
            </span>
          </>
        ) : null}
        <Tooltip label="Focus view: only your text, full screen (⌘⇧↩ or Ctrl+Shift+Enter)">
          <Button
            className="act icon-only tool focus-enter"
            data-action="enter-focus"
            aria-label="focus view"
            onClick={focus.toggle}
          >
            <EnterFocus />
          </Button>
        </Tooltip>
      </p>
      <PublishedBanner published={published} dismiss={() => setPublished(undefined)} />
      <div id="error-banner-slot">
        <Failure error={action.error || upload.action.error} />
        {action.warning ? (
          <p role="status" className="publish-warning">
            {action.warning}
          </p>
        ) : null}
        <UnresolvedSources id={item.id} />
        {!writingInFocus && preview?.unresolvedHandles?.length ? (
          <p role="status" className="publish-warning">
            {preview.unresolvedHandles.map((h) => `@${h}`).join(', ')} {preview.unresolvedHandles.length === 1 ? 'is' : 'are'} not in your
            address book and will stay plain text. <Link to="/settings" hash="contacts">add contact</Link>
          </p>
        ) : null}
        {/* Half-typed links are errors until they're finished: they wait for the preview tab. A failed save always shows. */}
        {writingInFocus ? null : preview?.linkErrors?.map((e, i) => (
          <Failure key={`link:${i}`} error={e.reason} />
        ))}
        {writingInFocus ? null : preview?.errors?.map((e, i) => <Failure key={i} error={e.reason} />)}
      </div>
      {item.stubOf ? (
        <p className="stub-head">
          stub of {'url' in item.stubOf ? item.stubOf.url : item.stubOf.id}{' '}
          <Button
            className="btn btn-ghost btn-mini"
            onClick={() =>
              operation(async () => {
                await write({ type: 'update', changes: { stubOf: null } });
              })
            }
          >
            clear stub
          </Button>
        </p>
      ) : null}
      {item.stubOf && 'id' in item.stubOf && isThread ? (
        <StubQuote
          setPane={setPane}
          target={item.stubOf.id}
          text={held.box}
          edit={held.change}
          input={input}
          fresh={item.version === 0}
        />
      ) : null}
      {item.forkedFrom ? (
        <p className="stub-head">
          fork of {item.forkedFrom.id} v{item.forkedFrom.version}
        </p>
      ) : null}
      {item.mergePending.length ? (
        <p className="stub-head" data-merge-pending>
          merging {item.mergePending.map((m) => `${m.id} v${m.version}`).join(', ')}. The text is at the bottom. Publish to finish the merge; discarding your changes cancels it.
        </p>
      ) : null}
      {item.version === 0 ? (
        <ToggleGroup className="kind-toggle" aria-label="kind" value={[item.kind]}>
          {(['fragment', 'thread'] as const).map((value) => (
            <Toggle key={value} data-kind={value} value={value} onClick={() => setKindTo(value)}>
              {value}
            </Toggle>
          ))}
        </ToggleGroup>
      ) : null}
      <ToggleGroup className="pane-toggle" aria-label="pane" value={[pane]}>
        {(['draft', 'preview'] as const).map((value) => (
          <Toggle
            key={value}
            data-pane={value}
            value={value}
            onClick={() => setPane(value)}
          >
            {value}
          </Toggle>
        ))}
      </ToggleGroup>
      <div className="editor-grid" data-pane={pane}>
        {/* Above both panes, so the text box and the preview start level. */}
        <ToolRow
          tools={tools}
          thread={isThread}
          attach={() => upload.pick()}
          attachId="attach-btn"
          disabled={replacing}
          className="ed-tools"
          input={input}
        >
          <Tooltip label="Wrap the selected text as machine-generated text from another tool">
            <Button
              id="tk-impyrt-btn"
              className="act icon-only tool"
              disabled={replacing}
              onClick={() => {
                const el = input.current;
                if (!el) return;
                const value = el.value;
                const [from, to] = [el.selectionStart, el.selectionEnd];
                if (from === to) {
                  toast('Select the pasted generated text first, then mark it.');
                  return;
                }
                // Scopes don't nest (studio#184): offer to wrap around any the
                // selection holds, and change nothing unless the author agrees.
                const inner = scopesWithin(value, from, to);
                if (!inner.length) {
                  held.change(markImported(value, from, to));
                  return;
                }
                void confirm({
                  title: `The selection holds ${inner.length === 1 ? 'a TK scope' : `${inner.length} TK scopes`}, and scopes don't nest`,
                  body: `Mark the text around ${inner.length === 1 ? 'it' : 'them'} as generated instead? ${inner.length === 1 ? 'The scope stays' : 'The scopes stay'} as ${inner.length === 1 ? 'it is' : 'they are'}.`,
                  ok: 'mark the text around it',
                }).then((ok) => {
                  if (ok && input.current?.value === value) held.change(markImportedAround(value, from, to));
                });
              }}
            >
              <Sparkle />
              <span className="sr-only">mark selection as generated</span>
            </Button>
          </Tooltip>
          {/* Markdown's structure, for a keyboard with no Tab key (an iPad's). */}
          {([
            ['indent', <IndentIn />, 'move list item in', 'Move the list item under the cursor in a level, making it a sublist (Tab)'],
            ['outdent', <IndentOut />, 'move list item out', 'Move the list item under the cursor out a level (Shift+Tab)'],
            ['break', <LineBreak />, 'line break', 'Break the line without ending the paragraph, for verse'],
            ['quote', <Quote />, 'blockquote', 'Blockquote the selected lines with > : an ordinary quote, not a verified quote of an item. Press again to take it off'],
            ['code', <CodeBlock />, 'code block', 'Put the selected lines in a code block, or start an empty one'],
            ['formula', <Formula />, 'formula', 'Write a formula in LaTeX between dollars: $x^2$ inline, $$…$$ on its own lines'],
          ] as const).map(([kind, icon, label, title]) => (
            <Tooltip key={kind} label={title}>
              <Button
                className="act icon-only tool"
                data-action={`md-${kind}`}
                disabled={replacing}
                onClick={() => {
                  const el = input.current;
                  if (!el) return;
                  const [from, to] = [el.selectionStart, el.selectionEnd];
                  const change =
                    kind === 'break' ? breakEdit(el.value, from, to)
                    : kind === 'quote' ? blockquoteEdit(el.value, from, to)
                    : kind === 'code' ? codeBlockEdit(el.value, from, to)
                    : kind === 'formula' ? formulaEdit(el.value, from, to)
                    : indentEdit(el.value, from, to, kind === 'outdent');
                  if (change) applyEdit(el, change);
                  else toast(kind === 'quote' ? 'A quote cannot go inside a code block.' : kind === 'indent' ? 'Put the cursor on a list item that has another above it.' : 'Put the cursor on an indented list item.');
                }}
              >
                {icon}
                <span className="sr-only">{label}</span>
              </Button>
            </Tooltip>
          ))}
        </ToolRow>
        {bars.above}
        <div className="editor-pane">
          <div className="ta-wrap">
            <textarea
              id="md-input"
              className={boxClass(!isThread, length, 'md')}
              aria-label="draft"
              readOnly={replacing}
              ref={input}
              value={held.box}
              {...textareaProps(upload, tools)}
              spellCheck={bars.replaced('spellcheck') && !focus.active ? false : undefined}
              onClick={(e) => {
                const el = e.currentTarget;
                if (!focus.active && el.selectionStart === el.selectionEnd) bars.activate(el.selectionStart);
              }}
              onChange={(event) => {
                const typed = event.target.value;
                const next = upload.command(typed);
                held.change(next, next === typed ? event.target.selectionEnd : undefined, event.nativeEvent);
              }}
            />
            <MarksLayer input={input} text={held.box} marks={focus.active ? [] : bars.marks} />
            {!replacing ? (
              <BracketPicker
                input={input}
                text={held.box}
                change={held.change}
                allowTransclude={isThread}
              />
            ) : null}
            {!replacing ? <HandlePicker input={input} text={held.box} change={held.change} /> : null}
            {tools.coach}
          </div>
          {bars.below}
          <div className="row ed-foot">
            <CharCount fragment={!isThread} length={length} />
            <DraftCounter text={visible} item={{ id: item.id, kind: item.kind, status: item.status, version: item.version, revision: item.revision }} run={action.run} />
            {bars.replaced('regionToggle') && !focus.active ? null : held.notice}
            <span className="spacer" />
            {isPublic ? (
              <a href={publicPath(shareable)} target="_blank" rel="noreferrer">
                public permalink ↗
              </a>
            ) : item.status === 'private' ? (
              // A private item has no public page; the owner's reader shows its latest private version.
              <Link to="/reading/$sub/$id" params={{ sub: OWN, id: item.id }} data-action="reader-view">
                reader view
              </Link>
            ) : null}
          </div>
          <SyntaxHelp>
            <Help thread={isThread} className="hint" />
          </SyntaxHelp>
        </div>
        <div className="preview-pane preview" id="preview-pane" aria-label="preview" tabIndex={focus.active ? 0 : undefined}>
          <Html id="preview-body" html={preview?.html ?? ''} />
        </div>
      </div>
      <div className="ed-cards">
        <Card
          id="note-card"
          open={noteOpen}
          setOpen={setNoteOpen}
          summary="edit note"
          hint={settings?.autoChangeNotes && item.version > 0 ? 'drafted for you if empty' : 'optional'}
        >
          <div className="row">
            <input
              id="note-input"
              className="note"
              aria-label="edit note"
              placeholder="what changed? (optional edit note)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            {item.version > 0 && isPublic ? (
              <Tooltip label="Describe the change from the published version; you can edit it before publishing">
                <Button
                  id="draft-note-btn"
                  className="btn btn-ghost btn-mini"
                  disabled={action.busy}
                  onClick={() =>
                    operation(async () => {
                      const result = await write({ type: 'draft-note', history: historyNote });
                      setNote(result.note);
                      setDrafted(result.note);
                    })
                  }
                >
                  draft note
                </Button>
              </Tooltip>
            ) : null}
          </div>
          {item.version > 0 ? (
            <label className="check" id="note-history">
              <input
                type="checkbox"
                checked={historyNote}
                onChange={(e) => setHistoryNote(e.target.checked)}
              />
              <span>
                summarize full history to date{' '}
                <span className="hint">
                  a drafted note covers every version so far, this one included (up to 400 characters)
                </span>
              </span>
            </label>
          ) : null}
          {drafted !== undefined && note.trim() === drafted ? (
            <p className="hint" id="note-generated-hint">
              drafted — published as generated unless you edit it
            </p>
          ) : null}
        </Card>
        <Card id="tk" open={tkOpen} setOpen={setTkOpen} summary="TK scopes" hint={String(scopes.length)}>
          {scopes.length ? (
            <ul className="tk-list">
              {scopes.map((scope) => (
                <li key={scope.index} className="tk-scope-row">
                  {scope.imported ? (
                    <span className="tk-instruction tk-imported">
                      generated elsewhere — disclosed, not regenerated
                    </span>
                  ) : (
                    <>
                      <span className="tk-instruction">{scope.instruction}</span>
                      <Button
                        className="btn btn-primary btn-mini"
                        disabled={action.busy}
                        onClick={() => operation(() => generate(scope.index))}
                      >
                        {scope.hasOutput ? 'regenerate' : 'generate'}
                      </Button>
                      {scope.sources?.length ? (
                        <ul className="tk-sources">
                          {scope.sources.map((source) =>
                            source.ok ? (
                              <li key={source.id}>
                                draws on <strong>{source.from}</strong>
                                {source.excerptHtml ? <> · <q dangerouslySetInnerHTML={{ __html: inlineHtml(source.excerptHtml) }} /></> : source.excerpt ? <> · <q>{source.excerpt}</q></> : null}
                                {source.remote ? <span className="hint"> · its author is told when you publish</span> : null}
                              </li>
                            ) : (
                              <li key={source.id} className="tk-source-bad">
                                <code>![[{source.id}]]</code> cannot be used: {source.reason}
                              </li>
                            ),
                          )}
                        </ul>
                      ) : null}
                      {scope.hasOutput ? <ReadForScope sources={item.provenance[scope.index]?.sources} instructionIds={scope.sources?.map((s) => s.id) ?? []} /> : null}
                    </>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">
              No TK scopes. Wrap an instruction in <code>[TK]…[/TK]</code>.
            </p>
          )}
          {!isThread ? (
            <div className="row tk-more">
              <Button
                id="tk-generate-whole-btn"
                className="btn btn-ghost btn-mini"
                disabled={replacing}
                onClick={async () => {
                  const instruction = await prompt({
                    title: 'Instruction for the whole fragment:',
                  });
                  if (!instruction) return;
                  const existing = draft.current!.text.trim();
                  edit(
                    `[TK]${instruction}${existing ? `[=]${existing}` : ''}[/TK]`,
                  );
                }}
              >
                generate whole fragment…
              </Button>
            </div>
          ) : null}
          <div className="field tk-highlight">
            <span id="tk-highlight-label">
              Highlight generated portions on the public page:
            </span>
            <div
              className="segmented"
              role="group"
              aria-labelledby="tk-highlight-label"
            >
              {(
                [
                  [
                    'default',
                    `default (${settings?.highlightGeneratedDefault ? 'on' : 'off'})`,
                  ],
                  ['show', 'on'],
                  ['hide', 'off'],
                ] as const
              ).map(([value, label]) => (
                <Button
                  key={value}
                  className={item.highlight === value ? 'seg is-active' : 'seg'}
                  aria-pressed={item.highlight === value}
                  disabled={action.busy}
                  onClick={() =>
                    item.highlight === value
                      ? undefined
                      : operation(() =>
                          write({ type: 'update', changes: { highlight: value } }),
                        )
                  }
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>
        </Card>
        <Card
          id="attachments"
          open={mediaOpen}
          setOpen={setMediaOpen}
          summary="attachments"
          hint={String(item.media.length)}
        >
          {upload.attached ? <p className="hint">attached: {upload.attached}</p> : null}
          {item.media.length ? (
            <section className="media">
              {item.media.map((media) => {
                const path = new URL(media.url).pathname;
                const inText = text.includes(media.url) || text.includes(path) || text.includes(path.slice(mount.length + 1));
                // The live version keeps what it lists (studio#7): removing it
                // here takes it off the next version only.
                const live = item.publishedMedia.some((m) => m.id === media.id);
                return (
                  <p key={media.id} className="attachment kv" data-media={media.id}>
                    <a
                      href={media.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {media.alt || media.url}
                    </a>{' '}
                    <span className="muted">· {media.mime} ·</span>{' '}
                    <span className="h-hint">
                      {inText
                        ? 'in the text — delete its line to remove it'
                        : media.inline
                          ? 'not in the text, so not shown'
                          : 'shown below the post'}
                    </span>
                    {!inText ? (
                      <>
                        {' '}
                        <Button
                          className="btn btn-danger btn-mini"
                          data-action="remove-media"
                          disabled={action.busy}
                          onClick={() =>
                            void action.run(async () => {
                              await write({ type: 'delete-media', mediaId: media.id });
                            })
                          }
                        >
                          {live ? 'drop from the next version' : 'remove'}
                        </Button>
                      </>
                    ) : null}
                  </p>
                );
              })}
            </section>
          ) : !upload.attached && !dropped.length ? (
            <p className="hint">None.</p>
          ) : null}
          {dropped.length ? (
            <section className="media" data-dropped>
              {dropped.map((media) => (
                <p key={media.id} className="attachment kv muted" data-media={media.id}>
                  <a href={media.url} target="_blank" rel="noreferrer">
                    {media.alt || media.url}
                  </a>{' '}
                  <span className="h-hint">· in the live version, leaves with the next one</span>
                </p>
              ))}
            </section>
          ) : null}
        </Card>
        {isPublic && isThread ? (
          <QuotedSnapshots id={item.id} version={item.version} unpublished={unpublished} write={write} />
        ) : null}
        <Card
          id="history"
          open={historyOpen}
          setOpen={setHistoryOpen}
          summary="history"
          hint={
            item.version ? `${item.version} version${item.version === 1 ? '' : 's'}` : item.status === 'private' ? 'private' : ''
          }
        >
          {!item.version && item.status !== 'private' ? <p className="hint">Not yet published.</p> : historyOpen ? <>
            {item.version ? <VersionHistory item={item} select={v => setVersion({ label: `v${v.version}`, contentHtml: v.contentHtml })} pinBusy={action.busy} restoreBusy={action.busy || upload.action.busy} pin={version => action.run(() => pin(version))} restore={version => action.run(() => restore(version))} /> : null}
            <PrivateHistory item={item} select={v => setVersion({ label: `p${v.version}`, contentHtml: v.contentHtml })} />
          </> : null}
        </Card>
      </div>
      {confirmNote.element}
      {upload.element}
      {tools.sheet}
      <Modal
        open={!!version}
        close={() => setVersion(undefined)}
        title={`version ${version?.label}`}
      >
        <Html id="h-viewer-body" html={version?.contentHtml ?? ''} />
      </Modal>
      <ActionBar>
        <span className="state">
          {saved ? <b className="save-state">saved</b> : null}
        </span>
        <Tooltip label="more actions">
          <Button
            className="act icon-only more-btn"
            aria-label="more actions"
            data-action="editor-more"
            onClick={more}
          >
            <More />
          </Button>
        </Tooltip>
        {/* In plain view as well as the ⋯ menu (ROADMAP row 51, studio#56): the same offer and the same action (discard-offer.ts). */}
        {discard ? (
          <DesignButton
            size="small"
            variant="plain"
            id="discard-btn"
            disabled={action.busy || upload.action.busy}
            onClick={runDiscard}
          >
            {DISCARD_LABELS[discard]}
          </DesignButton>
        ) : null}
        <DesignButton
          size="small"
          id="save-draft-btn"
          disabled={action.busy}
          onClick={() => void action.run(save)}
        >
          save draft
        </DesignButton>
        {notebook ? (
          <>
            <span className="visibility-choice" role="radiogroup" aria-label="kind of version">
              {(['private', 'public'] as const).map((value) => (
                <label className="check" key={value}>
                  <input type="radio" name="visibility" value={value} checked={visibility === value} onChange={() => setVisibility(value)} />
                  <span>{value}</span>
                </label>
              ))}
            </span>
            <DesignButton size="small" id="publish-btn" variant="primary" disabled={action.busy} onClick={() => void addVersion()}>
              add version
            </DesignButton>
          </>
        ) : (
          <DesignButton
            size="small"
            id="publish-btn"
            variant="primary"
            disabled={action.busy}
            onClick={() => item.status === 'private' ? publish('public', () => confirmRaise(item.id))
              : item.status === 'draft' ? publish('public', () => confirmDraftHoppers(item.id)) : publish()}
          >
            {item.status === 'withdrawn' ? 'republish' : item.status === 'private' ? 'publish publicly' : 'publish'}
          </DesignButton>
        )}
      </ActionBar>
    </div>
  );
}
type Freshness = Awaited<ReturnType<typeof loadFreshness>>;
const loadFreshness = (id: string) =>
  unwrap(BlyggerApi.getItemFreshness({ client, path: { id } }));
const host = (origin: string) => {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
};
function quoteState(q: Freshness['quotes'][number]): string {
  switch (q.status) {
    case 'current':
      return `current · v${q.baked}`;
    case 'refreshable':
      return `v${q.baked} → v${q.held} available`;
    case 'behind':
      return `v${q.baked} → v${q.live} at its origin (imported on refresh)`;
    case 'retained':
      return q.reason ?? q.status;
    // Editorial work, not a failure (quote-refresh-plan §9.2): named by its class.
    case 'passage-missing':
    case 'unresolvable':
      return BLOCKER_LABEL[blockerClass(q)];
  }
}
/**
 * Quoted snapshots (decision #33's direct check; #38: detect always, refresh
 * only on a decision, never silently). A refresh is a republish of the
 * published words, so it waits for unpublished edits to be dealt with, and it
 * says so rather than folding them in.
 */
function QuotedSnapshots({
  id,
  version,
  unpublished,
  write,
}: {
  id: string;
  version: number;
  unpublished: boolean;
  write: ReturnType<typeof createDraftAction>;
}) {
  const action = useAction();
  const [report, setReport] = useState<Freshness>();
  const [failed, setFailed] = useState<unknown>();
  const [note, setNote] = useState('refreshed quoted snapshots');
  const [open, setOpen] = useState(() => initiallyOpen('snapshots'));
  useEffect(() => {
    let live = true;
    setFailed(undefined);
    loadFreshness(id)
      .then((r) => live && setReport(r))
      .catch((e) => live && setFailed(e));
    return () => {
      live = false;
    };
  }, [id, version]);
  const stale = !!report?.stale;
  useEffect(() => {
    if (stale) setOpen(true);
  }, [stale]);
  if (failed) return <Failure error={failed} />;
  if (!report || !report.quotes.length) return null;
  const refresh = () => write({ type: 'refresh', note });
  return (
    <Card
      id="snapshots"
      open={open}
      setOpen={setOpen}
      summary="quoted snapshots"
      hint={
        report.stale
          ? `${report.stale} of ${report.quotes.length} quote an older version`
          : 'all current'
      }
    >
      <ul className="h-list">
        {report.quotes.map((q, i) => (
          <li className={`h-row kv q-${q.status}`} key={`${q.id}-${i}`} data-status={q.status}>
            <code>{q.id.slice(0, 8)}</code>{' '}
            <span className="q-source">{q.origin ? host(q.origin) : 'own'}</span>
            {q.partial ? <span className="badge">excerpt</span> : null}{' '}
            <span className="q-state">{quoteState(q)}</span>
          </li>
        ))}
      </ul>
      {report.stale && !report.blocking ? (
        unpublished ? (
          <div className="banner banner-warn" role="status">
            <span className="mark" aria-hidden="true">
              !
            </span>
            <div className="body">
              This thread has unpublished edits. A refresh republishes the
              published words with new quotes, so publish or discard the edits
              first.
            </div>
          </div>
        ) : (
          <div className="row refresh-row">
            <input
              className="note"
              aria-label="refresh note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <Button
              data-action="refresh-quotes"
              className="btn btn-primary btn-mini"
              disabled={action.busy}
              onClick={() => void action.run(refresh)}
            >
              refresh {report.stale} {report.stale === 1 ? 'quote' : 'quotes'} → v
              {version + 1}
            </Button>
          </div>
        )
      ) : null}
      {report.blocking ? (
        <p className="editorial-note" role="status">
          {report.blocking === 1 ? 'One quote needs' : `${report.blocking} quotes need`} an editorial decision before
          this thread can be republished: edit or remove {report.blocking === 1 ? 'it' : 'them'} here, or use the
          standard actions on <Link to="/updates">Stale Refs</Link> (replace with a notice, mark for editing, withdraw).
        </p>
      ) : null}
      <Failure error={action.error} />
    </Card>
  );
}
/** Per device, like the picker's choices: a dismissed explanation stays dismissed here. */
const STUB_HELP_KEY = 'blygger.stub-help.dismissed';
function stubHelpDismissed() {
  try {
    return localStorage.getItem(STUB_HELP_KEY) === '1';
  } catch {
    return false;
  }
}
function dismissStubHelp() {
  try {
    localStorage.setItem(STUB_HELP_KEY, '1');
  } catch {
    // Storage blocked: the explanation just shows again next time.
  }
}
/**
 * The stub's quote, chosen in the editor's own preview. A stub opens quoting
 * the whole post; selecting text inside a quote in the preview pane writes
 * that passage under its directive (§10.1's partial grammar), and "quote
 * whole post" takes it out again. Replaces the separate chooser pane
 * (session 37), which showed the same post a second time.
 *
 * The preview renders a lone `![[id]]` as the whole baked post, so a passage
 * chosen from it is checked against the same text publish checks. Nested
 * quotes are not offered: only the top-level quotes of the target map to
 * directives in the draft, in order.
 */
function StubQuote({
  target,
  text,
  edit,
  input,
  fresh,
  setPane,
}: {
  target: string;
  text: string;
  edit: (text: string) => void;
  input: RefObject<HTMLTextAreaElement | null>;
  fresh: boolean;
  setPane: (pane: 'draft' | 'preview') => void;
}) {
  const form = stubQuoteForm(text, target);
  // More than one passage is a running commentary; "quote whole post" would
  // destroy it, so it goes.
  const passages = passageCount(text, target);
  const [chosen, setChosen] = useState<{ passage: string; nth: number } | null>(null);
  // A passage that takes in any part of a formula is refused here, as publish would (#105).
  const [acrossFormula, setAcrossFormula] = useState(false);
  const [help, setHelp] = useState(() => fresh && !stubHelpDismissed());
  const [never, setNever] = useState(false);
  const replaceButton = useRef<HTMLButtonElement>(null);
  const helpTop = useRef<HTMLParagraphElement>(null);
  const latest = useRef({ text, chosen });
  latest.current = { text, chosen };
  useEffect(() => {
    // Which quote of the target the selection sits in, counted among the
    // preview's top-level quotes of it; null when it is anywhere else.
    const check = () => {
      const selection = window.getSelection();
      const pane = document.getElementById('preview-body');
      const quote = (node: Node | null) => {
        const element = node instanceof Element ? node : node?.parentElement;
        const found = element?.closest('blockquote.blyg-transclusion');
        return found && pane?.contains(found) ? found : null;
      };
      const within = selection && !selection.isCollapsed ? quote(selection.anchorNode) : null;
      setAcrossFormula(false);
      if (!within || within !== quote(selection!.focusNode) || !selection!.toString().trim()) return setChosen(null);
      const range = selection!.getRangeAt(0);
      if ([...within.querySelectorAll('math')].some((formula) => range.intersectsNode(formula))) {
        setAcrossFormula(true);
        return setChosen(null);
      }
      // Only the target's own top-level quotes map to its directives, in order;
      // one inside a `![[+ …]]` span's preview belongs to the new item.
      const quotes = [...(pane?.querySelectorAll(`blockquote.blyg-transclusion[data-blyg-id="${CSS.escape(target)}"]`) ?? [])].filter(
        (node) => !node.parentElement?.closest('blockquote.blyg-transclusion, .blyg-tangle-new'),
      );
      const nth = quotes.indexOf(within);
      // A stale or unresolved preview would pair the wrong directive.
      const aligned = nth >= 0 && quotes.length === quoteCount(latest.current.text, target);
      setChosen(aligned ? { passage: selection!.toString(), nth } : null);
    };
    document.addEventListener('selectionchange', check);
    return () => document.removeEventListener('selectionchange', check);
  }, [target]);
  const quotePassage = () => {
    const { text, chosen } = latest.current;
    if (!chosen) return;
    edit(withStubQuote(text, target, chosen.passage, chosen.nth));
    window.getSelection()?.removeAllRanges();
    setChosen(null);
    // On a phone the draft is the other pane; show the result in it.
    setPane('draft');
    toast('quoting the passage');
  };
  useEffect(() => {
    // Pressing a button must not collapse the selection it quotes. React's
    // touch listeners are passive, so these are native (as the old pill's were).
    const element = replaceButton.current;
    if (!element) return;
    const touch = (event: TouchEvent) => {
      event.preventDefault();
      quotePassage();
    };
    const mouse = (event: MouseEvent) => event.preventDefault();
    element.addEventListener('touchstart', touch, { passive: false });
    element.addEventListener('mousedown', mouse);
    return () => {
      element.removeEventListener('touchstart', touch);
      element.removeEventListener('mousedown', mouse);
    };
  });
  const closeHelp = () => {
    if (never) dismissStubHelp();
    setHelp(false);
  };
  // Phones show one pane at a time; the selection happens in the preview.
  const choose = (next: string) => {
    if (next !== text) edit(next);
    setPane('preview');
    setTimeout(() => document.getElementById('preview-pane')?.scrollIntoView({ block: 'nearest' }), 0);
  };
  return (
    <div className="stub-quote" data-form={form ?? 'none'}>
      <p className="hint stub-hint">
        {form === 'whole'
          ? 'Quoting the whole post. Write above the quote for a quote post, below it for a reply, or nothing for a repost.'
          : passages > 1
            ? `Quoting ${passages} passages: a running commentary.`
            : form === 'passage'
              ? 'Quoting a passage: the > lines under the quote. Write above it, below it, or both.'
              : 'Not quoting the post: this is a response by link.'}{' '}
        {form === null ? null : 'To quote only part of it, select the text in the preview.'}{' '}
        {passages <= 1 && form !== 'whole' ? (
          <button
            type="button"
            className="link-btn"
            data-action="quote-whole"
            onClick={() => edit(withStubQuote(text, target, null))}
          >
            quote whole post
          </button>
        ) : null}{' '}
        <button
          type="button"
          className="link-btn"
          data-action="choose-passage"
          onClick={() =>
            choose(
              form === null
                ? withStubQuote(text, target, null)
                : form === 'whole'
                  ? text
                  : addStubQuote(text, target, null, input.current?.selectionStart ?? text.length),
            )
          }
        >
          {form === 'passage' ? 'quote another passage' : 'select a passage in the preview'}
        </button>{' '}
        ·{' '}
        <button
          type="button"
          className="link-btn"
          data-action="stub-help"
          onClick={() => setHelp(true)}
        >
          how stubs work
        </button>
      </p>
      {acrossFormula ? (
        <p className="hint" data-note="quote-formula" role="status">
          A passage can’t include a formula. Quote the whole post, or the prose either side of it.
        </p>
      ) : null}
      {chosen !== null ? (
        <div className="quote-pills">
          <button
            ref={replaceButton}
            type="button"
            className="quote-pill"
            data-action="quote-passage"
            onClick={quotePassage}
          >
            ❝ quote only this
          </button>
        </div>
      ) : null}
      <Sheet
        open={help}
        onClose={closeHelp}
        title="How stubs work"
        className="stub-help"
        initialFocus={helpTop}
      >
        <div className="sheet-body prose">
          <p ref={helpTop} tabIndex={-1}>
            A stub is your post in response to one other post, and its author
            is notified. One action covers what other platforms split into
            four:
          </p>
          <table className="stub-grid">
            <thead>
              <tr>
                <th />
                <th>whole post</th>
                <th>a passage</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>your words above</th>
                <td>quote post</td>
                <td>commentary on an excerpt</td>
              </tr>
              <tr>
                <th>your words below</th>
                <td>reply</td>
                <td>inline reply</td>
              </tr>
            </tbody>
          </table>
          <p>Leave out your own words and a whole-post stub is a repost.</p>
          <p>
            <strong>Quoting part of a post.</strong> Put the passage right
            under <code>![[id]]</code>, with <code>&gt;</code> at the start of
            every line, blank ones included:
          </p>
          <pre><code>{'![[id]]\n> First paragraph you are quoting.\n>\n> Second paragraph.\n\nYour reply.'}</code></pre>
          <p>
            Or select the passage in the preview and choose <em>quote only
            this</em>. A passage must be one unbroken stretch of the original, and
            is published as plain text. Quote several passages, each under its
            own <code>![[id]]</code>, for a running commentary.
          </p>
          <p>
            Stubs are for responding: stubbing everything a source posts with
            nothing to say about it is a misuse (§10.6).
          </p>
          <label className="check">
            <input
              type="checkbox"
              checked={never}
              onChange={(event) => setNever(event.target.checked)}
            />{' '}
            don&rsquo;t show this again
          </label>
        </div>
        <div className="sheet-actions">
          <Sheet.Close className="btn btn-primary">got it</Sheet.Close>
        </div>
      </Sheet>
    </div>
  );
}
const getPreview = (
  text: string,
  id: string,
  kind: 'fragment' | 'thread',
  signal?: AbortSignal,
) =>
  unwrap(
    BlyggerApi.preview({
      client,
      body: { contentMd: text, itemId: id, kind },
      signal,
    }),
  );

// Private versions (decision #94), numbered p1, p2, … apart from the public
// counter. They stay listed after the item goes public: studio history.
function PrivateHistory({ item, select }: { item: Detail; select: (version: { version: number; contentHtml: string }) => void }) {
  const history = useLiveInfiniteQuery(q => q.from({ version: itemPrivateVersions })
    .where(({ version }) => eq(version.itemId, item.id)).orderBy(({ version }) => version.version, { direction: 'desc', stringSort: 'lexical' }), { pageSize: 25 });
  if (history.status === 'error') return <Failure error={new Error('Could not load private history.')} />;
  if (!history.data.length) return history.isLoading ? <p className="hint">Loading private history…</p> : null;
  return <section data-private-history>
    <p className="hint">private versions: studio history, never published</p>
    <ul className="h-list">
      {history.data.map((v) => (
        <li className="h-row" key={v.version}>
          <strong className="vnum">p{v.version}</strong>{' '}
          <span className="h-note">{v.note}</span>{' '}
          <span className="h-actions">
            <Button data-action="view-private-version" className="btn btn-ghost btn-mini" onClick={() => select(v)}>view</Button>
          </span>
        </li>
      ))}
    </ul>
    {history.hasNextPage ? <Button disabled={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>load older private versions</Button> : null}
  </section>;
}

function VersionHistory({ item, select, pin, restore, pinBusy, restoreBusy }: {
  item: Detail; select: (version: Version) => void; pin: (version: number) => Promise<unknown>;
  restore: (version: number) => Promise<unknown>; pinBusy: boolean; restoreBusy: boolean;
}) {
  const history = useLiveInfiniteQuery(q => q.from({ version: itemVersions })
    .where(({ version }) => eq(version.itemId, item.id)).orderBy(({ version }) => version.version, { direction: 'desc', stringSort: 'lexical' }), { pageSize: 25 });
  return <>
    {history.isLoading ? <p className="hint">Loading history…</p> : null}
    {history.status === 'error' ? <Failure error={new Error('Could not load history.')} /> : null}
            <ul className="h-list">
              {history.data.map((v) => (
                <li className="h-row" key={v.version}>
                  <strong className="vnum">v{v.version}</strong>{' '}
                  <span className="h-note">{v.note}</span>
                  {v.noteGenerated ? (
                    <span className="badge" title="note drafted by the studio">generated</span>
                  ) : null}
                  {v.changeClass?.category ? (
                    <span
                      className="badge change-class"
                      data-category={v.changeClass.category}
                      title={
                        v.changeClass.overridden
                          ? 'kind of change, set by you (private to this studio)'
                          : v.changeClass.model
                            ? `kind of change, from ${v.changeClass.model}${v.changeClass.probability !== null ? ` (${Math.round(v.changeClass.probability * 100)}%)` : ''} (private to this studio)`
                            : 'kind of change (private to this studio)'
                      }
                    >
                      {v.changeClass.category}
                    </span>
                  ) : null}{' '}
                  <span className="h-actions">
                    <Button
                      data-action="view-version"
                      className="btn btn-ghost btn-mini"
                      onClick={() => select(v)}
                    >
                      view
                    </Button>
                    {v.pinned ? (
                      <>
                        <a
                          className="badge badge-pencil"
                          href={`${mount}/${v.kind === 'thread' ? 't' : 'f'}/${
                            item.id
                          }/v${v.version}/`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          📌 pinned
                        </a>
                        <Link className="btn btn-ghost btn-mini" to="/fork" search={{ id: item.id }}>
                          fork
                        </Link>
                        <Link className="btn btn-ghost btn-mini" data-action="merge-version-row" to="/merge" search={{ id: item.id, version: v.version }}>
                          merge
                        </Link>
                      </>
                    ) : v.kind !== 'withdrawn' ? (
                      <Button
                        data-action="pin"
                        className="btn btn-ghost btn-mini"
                        disabled={pinBusy}
                        onClick={() => void pin(v.version)}
                      >
                        pin
                      </Button>
                    ) : null}
                    {v.kind !== 'withdrawn' ? (
                      <Button
                        className="btn btn-ghost btn-mini"
                        disabled={restoreBusy}
                        onClick={() => void restore(v.version)}
                      >
                        restore → v{item.version + 1}
                      </Button>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
    {history.hasNextPage ? <Button disabled={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>load older versions</Button> : null}
  </>;
}

/**
 * What the last generation of a scope read beyond its instruction's own
 * sources (decision #117): the web pages and linked items it drew on, as the
 * published version will disclose them. Shown so the author reviews the
 * disclosure, and which of it will tell another blyg, before publishing.
 */
function ReadForScope({ sources, instructionIds }: { sources: GenerationSource[] | undefined; instructionIds: string[] }) {
  const read = (sources ?? []).filter((s) => !('id' in s) || !instructionIds.includes(s.id));
  if (!read.length) return null;
  return (
    <ul className="tk-sources tk-read">
      {read.map((s) =>
        'url' in s ? (
          <li key={s.url}>
            read <a href={s.url} target="_blank" rel="noopener noreferrer">{s.cited.source}</a>
            {s.cited.excerpt ? <> · <q>{s.cited.excerpt}</q></> : null}
          </li>
        ) : (
          <li key={s.id}>
            read the linked item <code>[[{s.id}]]</code>
            {s.origin ? <span className="hint"> · from {s.cited?.source ?? new URL(s.origin).host}; its author is told when you publish</span> : null}
          </li>
        ),
      )}
    </ul>
  );
}
