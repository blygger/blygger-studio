import type { ReactNode } from 'react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { AiModels, Settings } from '../../sdk/dist/browser.js';
import { BlyggerApi, unwrap } from '../../sdk/dist/browser.js';
import { settings, client, items } from './data.ts';
import { uploadMedia } from './server-mutations.ts';
import { shrinkImage } from './image-shrink.ts';
import { eq, useLiveQuery } from '@tanstack/react-db';
import { itemTitle } from './plain-text.ts';
import {
  Button,
  Failure,
  mount,
  useChrome,
  useSettings,
} from './components.tsx';
import { Link } from '@tanstack/react-router';
import './reading.css';
import {
  THEMES,
  CUSTOM_THEME_ID,
  customFromPreset,
  THEME_NAME_MAX,
  type CustomTheme,
} from '../themes.ts';
import { ThemeEditor, ThemeShare } from './theme-editor.tsx';
import { FONTS } from '../fonts.ts';
import { DEFAULT_FEED_ORDER, FEED_ALGORITHMS } from '../feeds/index.ts';
import { CLIENT } from '../client.ts';
import { AddressBook } from './contacts.tsx';
import { DictionaryCard } from './dictionary.tsx';
import { ERROR_LOG_MAX, describeEntry, diagnostics, errorLog, exportLog, thisDevice } from './error-log.ts';
import { compiledExtensions } from '../../build/extensions.ui.ts';
import { Tab, Tabs } from './primitives.tsx';
import { localPatches } from '../../build/patches.ts';

const fields = [
  "siteTitle",
  'theme',
  "studioTheme",
  "customTheme",
  "customThemeDark",
  "customThemeName",
  'font',
  "authorName",
  "authorUrl",
  "authorBio",
  "authorLinks",
  "siteUrl",
  'timezone',
  "pickerTyping",
  "defaultVisibility",
  "feedOrder",
  "frontPage",
  "postsPath",
  "linksPosition",
  "linksThreads",
  "linksCollections",
  "linksOpml",
  "linksBlogroll",
  "linksBlyggerOrg",
  "linksBlyggerCom",
  "hopperFeeds",
  "avatarMediaId",
  "socialAvatar",
  "aiModelTk",
  "aiModelChangelog",
  "aiModelFeed",
  "aiModelHelpers",
  "aiModelClassify",
  "feedPrompt",
  "agenticDriver",
  "agenticHidden",
  "agenticFrequency",
  "quoteRefresh",
  "quoteRefreshLimit",
  "videoClipMb",
  "videoClipsMax",
  "agenticTitle",
  "aiStylePrompt",
  "changelogDisplay",
  "readerChangelogDisplay",
  "readerOrder",
  "readerMarkRead",
  "backgroundRules",
  "bgModelImported",
  "bgInstruction",
  "bgFlagDisagreement",
  "changelogSummaryPrompt",
  "acceptMentions",
  "updateCheck",
  "showResponsesDefault",
  "highlightGeneratedDefault",
  "autoChangeNotes",
  "changeCategoryInNote",
  "updateFeedUrl",
  'extensions',
] as const;
function editable(row: Settings): Settings {
  return Object.fromEntries(fields.map((key) => [key, row[key]])) as unknown as Settings;
}
export function parseLinks(text: string): Settings["authorLinks"] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const split = line.indexOf('|');
      if (split < 1 || !line.slice(split + 1).trim())
        throw new Error('Use label | url for each link.');
      return {
        label: line.slice(0, split).trim(),
        url: line.slice(split + 1).trim(),
      };
    });
}
export function SettingsPage() {
  useChrome({ framed: false, wide: true });
  const row = useSettings();
  return (
    <>
      <Link className="back-link" to="/more">
        ← more
      </Link>
      <h2 className="view-h">settings</h2>
      {row ? (
        <SettingsForm initial={row} />
      ) : (
        <p className="view-sub">Loading settings…</p>
      )}
    </>
  );
}
/**
 * A whole number between min and max that can be edited freely (session 106: clamping on every
 * keystroke turned an emptied field back into its minimum, so the first digit could not be
 * replaced). What is typed stays as typed; a value in range is passed on at once, and leaving
 * the field clamps it and shows the value kept.
 */
function WholeNumberInput({ id, min, max, value, onValue }: { id: string; min: number; max: number; value: number; onValue: (value: number) => void }) {
  const [text, setText] = useState(String(value));
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setText(String(value));
  }, [value]);
  const parsed = (raw: string) => (/^\d+$/.test(raw.trim()) ? Number(raw.trim()) : null);
  return (
    <input id={id} type="number" inputMode="numeric" min={min} max={max} step={1} value={text}
      onFocus={() => { editing.current = true; }}
      onChange={(event) => {
        setText(event.target.value);
        const next = parsed(event.target.value);
        if (next !== null && next >= min && next <= max) onValue(next);
      }}
      onBlur={() => {
        editing.current = false;
        const next = parsed(text);
        const kept = next === null ? value : Math.min(max, Math.max(min, next));
        onValue(kept);
        setText(String(kept));
      }} />
  );
}

function SettingsForm({ initial }: { initial: Settings }) {
  // The most one upload can carry, from the server (50 MB upload limit → 49 MB of clip by default).
  const clipCeiling = initial.videoClipMbCeiling ?? 7;
  const [form, setForm] = useState(() => {
    const copy = editable(initial);
    if (!copy.timezone)
      copy.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    return copy;
  });
  const [links, setLinks] = useState(
    initial.authorLinks
      .map((link) => `${link.label} | ${link.url}`)
      .join('\n'),
  );
  const aiModels = useAiModels();
  const [externalLinks, setExternalLinks] = useState(
    initial.linksExternal
      .map((link) => `${link.label} | ${link.url}`)
      .join('\n'),
  );
  const [error, setError] = useState<unknown>();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [avatar, setAvatar] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const change = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setSaved(false);
    setForm((previous) => ({ ...previous, [key]: value }));
  };
  const zones = [
    ...new Set(['', form.timezone, ...Intl.supportedValuesOf('timeZone')]),
  ];
  const field = (
    key:
      | "siteTitle"
      | "authorName"
      | "authorUrl"
      | "authorBio"
      | "siteUrl"
      | "aiStylePrompt"
      | "feedPrompt"
      | "agenticTitle"
      | "changelogSummaryPrompt"
      | "bgInstruction"
      | "updateFeedUrl",
    label: string,
    multiline = false,
    placeholder?: string,
  ) => (
    <div className="field">
      <label htmlFor={key}>
        <span>{label}</span>
      </label>
      {multiline ? (
        <textarea
          id={key}
          rows={key === "feedPrompt" || key === "changelogSummaryPrompt" ? 4 : 3}
          value={form[key]}
          placeholder={placeholder}
          onChange={(event) => change(key, event.target.value)}
        />
      ) : (
        <input
          id={key}
          type={key === "siteUrl" || key === "updateFeedUrl" ? 'url' : 'text'}
          value={form[key]}
          placeholder={placeholder}
          onChange={(event) => change(key, event.target.value)}
        />
      )}
    </div>
  );
  const toggle = (
    key:
      | "updateCheck"
      | "showResponsesDefault"
      | "highlightGeneratedDefault"
      | "acceptMentions"
      | "autoChangeNotes"
      | "changeCategoryInNote"
      | "linksCollections"
      | "linksOpml"
      | "linksBlogroll"
      | "socialAvatar"
      | "linksBlyggerOrg"
      | "linksBlyggerCom"
      | "hopperFeeds"
      | "agenticHidden",
    label: string,
    hint?: ReactNode,
  ) => (
    <>
      <label className="check">
        <input
          id={key}
          type="checkbox"
          checked={form[key]}
          aria-describedby={hint ? `${key}-hint` : undefined}
          onChange={(event) => change(key, event.target.checked)}
        />
        <span>{label}</span>
      </label>
      {hint ? (
        <p className="hint check-hint" id={`${key}-hint`}>
          {hint}
        </p>
      ) : null}
    </>
  );
  return (
    <div className="settings-layout">
    <SettingsNav />
    <div className="settings-main">
    <form
      className="settings-form"
      id="settings-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        setError(undefined);
        setSaved(false);
        try {
          const author_links = parseLinks(links);
          const links_external = parseLinks(externalLinks);
          await settings.update('settings', (row) => {
            Object.assign(row, form, { authorLinks: author_links, linksExternal: links_external });
          }).when('settled');
          setSaved(true);
        } catch (failure) {
          setError(failure);
        } finally {
          setBusy(false);
        }
      }}
    >
      <Failure error={error} />
      <section className="settings-section" id="general" aria-labelledby="general-h">
      <h2 className="section-title" id="general-h">General</h2>
      <p className="view-sub settings-intro">
        <Link to="/setup" id="run-setup">Walk through setup again</Link>, one
        step at a time, with each setting's default beside it. Tokens and
        connected apps are on the <Link to="/access">Access</Link> page.
      </p>
      <section className="card">
        <h3 className="card-h">profile</h3>
        {field("siteTitle", 'Site title')}
        {field("authorName", 'Author name')}
        {field("authorUrl", 'Author URL', false, 'blank = this blyg\'s own address')}
        {field("authorBio", 'Bio', true)}
        <div className="field">
          <label htmlFor="avatarMediaId">
            <span>Avatar media ID</span>
          </label>
          <input
            id="avatarMediaId"
            type="text"
            value={form.avatarMediaId}
            onChange={(event) => change("avatarMediaId", event.target.value)}
          />
        </div>
        <div className="row avatar-row">
          {avatar ? (
            <img src={avatar} alt="Uploaded avatar" />
          ) : null}
          <span className="spacer" />
          <Button
            type="button"
            className="btn btn-ghost btn-mini"
            disabled={busy}
            onClick={() => file.current?.click()}
          >
            upload avatar
          </Button>
          <Button
            type="button"
            className="btn btn-ghost btn-mini"
            onClick={() => {
              change("avatarMediaId", '');
              setAvatar('');
            }}
          >
            clear avatar
          </Button>
        </div>
        {toggle(
          "socialAvatar",
          'Use the avatar in link previews of posts with no image',
          <>Off, a post with no image of its own shares as a text card. Either way the avatar shows as a small thumbnail, never the large banner.</>,
        )}
        <input
          ref={file}
          hidden
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
          onChange={async (event) => {
            const selected = event.target.files?.[0];
            event.target.value = '';
            if (!selected) return;
            setBusy(true);
            setError(undefined);
            try {
              const media = await uploadMedia({ file: await shrinkImage(selected) });
              change("avatarMediaId", media.id);
              setAvatar(media.url);
            } catch (failure) {
              setError(failure);
            } finally {
              setBusy(false);
            }
          }}
        />
      </section>
      <section className="card">
        <h3 className="card-h">site</h3>
        {field("siteUrl", 'Canonical site URL (blank = derive from request)')}
        <div className="field">
          <label htmlFor="timezone">
            <span>Timezone for displayed dates</span>
          </label>
          <select
            id="timezone"
            value={form.timezone}
            onChange={(event) => change('timezone', event.target.value)}
          >
            {zones.map((zone) => (
              <option key={zone} value={zone}>
                {zone || 'UTC'}
              </option>
            ))}
          </select>
          {!initial.timezone ? (
            <p className="hint">detected from this device — save to keep it</p>
          ) : null}
          <p className="hint">
            Your blyg runs on a server whose clock is UTC, so without this an
            evening post can show tomorrow’s date. This changes display only, on
            your pages and in the studio. Feed dates stay RFC-822 and item
            documents stay ISO-8601 UTC.
          </p>
        </div>
      </section>
      <section className="card">
        <h3 className="card-h">writing</h3>
        <div className="field" role="radiogroup" aria-labelledby="picker_typing-label">
          <span id="picker_typing-label">
            When you type <code>[[</code> or <code>![[</code>, search by typing in
          </span>
          {(
            [
              ['auto', 'Automatic', 'the editor with a mouse, the picker on a touch screen, where it fills the screen'],
              ['editor', 'The editor', 'keep typing after the brackets; arrow keys and Enter pick'],
              ['panel', 'The picker', 'the picker opens with its own search box'],
            ] as const
          ).map(([value, label, hint]) => (
            <label className="check" key={value}>
              <input
                type="radio"
                name="pickerTyping"
                value={value}
                checked={form.pickerTyping === value}
                onChange={() => change("pickerTyping", value)}
              />
              <span>
                {label} <span className="hint">{hint}</span>
              </span>
            </label>
          ))}
        </div>
      </section>
      <section className="card" id="mode">
        <h3 className="card-h">mode</h3>
        <div className="field" role="radiogroup" aria-labelledby="default_visibility-label">
          <span id="default_visibility-label">When you add a version of an item that has never been public, it is</span>
          {MODE_OPTIONS.map(([value, label, hint]) => (
            <label className="check" key={value}>
              <input
                type="radio"
                name="defaultVisibility"
                value={value}
                checked={form.defaultVisibility === value}
                onChange={() => change("defaultVisibility", value)}
              />
              <span>
                {label} <span className="hint">{hint}</span>
              </span>
            </label>
          ))}
          <p className="hint">Tools and agents follow this too: in Notebook mode they make an item public only by asking for it.</p>
        </div>
      </section>
      <section className="card" id="dictionary-card">
        <h3 className="card-h">dictionary</h3>
        <DictionaryCard />
      </section>
      <section className="card">
        <h3 className="card-h">updates</h3>
        {toggle(
          "updateCheck",
          'Tell me when a newer release of this client exists',
          <>
            On by default. Once a day your blyg fetches the client’s public
            release feed and compares the newest version to the one you are
            running — currently <code>{CLIENT.version}</code>. Nothing about
            your blyg is sent: no URL, no identifier, no query. Before 1.0 the
            wire format can change between releases, so an old client can stop
            making sense to other blygs.
          </>,
        )}
        {field(
          "updateFeedUrl",
          'Release feed (blank = this client’s own)',
          false,
          'https://github.com/blygger/blygger-studio/releases.atom',
        )}
        <p className="hint">
          Only change this if you have modified the client and track your own
          versions. Point it at your releases, or turn the check off.
        </p>
        {localPatches === null ? null : (
          <p className="hint">
            {localPatches === 0
              ? 'This build carries no local patches.'
              : `This build carries ${localPatches} local patch${localPatches === 1 ? '' : 'es'}.`}{' '}
            <code>npm run patches</code> lists them. Nothing about patches is
            published.
          </p>
        )}
      </section>
      <section className="card" id="video-clips">
        <h3 className="card-h">video clips</h3>
        <p className="hint">
          Short MP4 or WebM clips upload like images and play inline, stored in Cloudflare R2
          beside your images.
        </p>
        <div className="field">
          <label htmlFor="video_clip_mb">Largest clip (MB)</label>
          <WholeNumberInput id="video_clip_mb" min={1} max={clipCeiling} value={form.videoClipMb}
            onValue={(value) => change('videoClipMb', value)} />
          <p className="hint">
            Default 7 MB: a few seconds straight off a phone, about 20 seconds at 720p. Max {clipCeiling} MB,
            the most one upload can carry. Larger clips fill the free storage sooner (see below). Use a video
            service like YouTube for bigger videos, and link or embed them.
          </p>
        </div>
        <div className="field">
          <label htmlFor="video_clips_max">Most clips</label>
          <WholeNumberInput id="video_clips_max" min={0} max={100000} value={form.videoClipsMax}
            onValue={(value) => change('videoClipsMax', value)} />
          <p className="hint">
            Default 100: at the default 7 MB each, at most about 700 MB, well inside R2&apos;s free
            10 GB, which every blyg and bucket on your Cloudflare account shares. Now up to about{' '}
            {(form.videoClipMb * form.videoClipsMax / 1000).toFixed(1)} GB. Going higher can use up the
            free storage, and Cloudflare bills what is over it. 0 turns clip uploads off; clips
            already published keep playing.
          </p>
        </div>
      </section>
      </section>
      <section className="settings-section" id="feed" aria-labelledby="feed-h">
      <h2 className="section-title" id="feed-h">Feed</h2>
      <section className="card">
        <h3 className="card-h">home page</h3>
        <div className="field" role="radiogroup" aria-labelledby="feed_order-label">
          <span id="feed_order-label">Order of your public home page</span>
          {(initial.feedOrders ?? FEED_ALGORITHMS).map((algorithm) => (
            <label className="check" key={algorithm.id}>
              <input
                type="radio"
                name="feedOrder"
                value={algorithm.id}
                checked={form.feedOrder === algorithm.id}
                onChange={() => change("feedOrder", algorithm.id)}
              />
              <span>
                {algorithm.title}
                {algorithm.id === DEFAULT_FEED_ORDER ? ' (recommended)' : ''}{' '}
                <span className="hint">{algorithm.description}</span>
              </span>
            </label>
          ))}
          <span className="hint">
            Feeds and the archive stay newest first whichever you choose. An
            extension that adds an order shows it here once it is enabled and
            saved.
          </span>
        </div>
        <FrontPageFields form={form} change={change} />
      </section>
      <section className="card" id="changelog-display">
        <h3 className="card-h">changelog</h3>
        {(
          [
            ['changelogDisplay', 'On your item pages, show', 'changelog_display'],
            ['readerChangelogDisplay', 'In your reader, for blyg items, show', 'reader_changelog_display'],
          ] as const
        ).map(([key, legend, id]) => (
          <div className="field" role="radiogroup" aria-labelledby={`${id}-label`} key={key}>
            <span id={`${id}-label`}>{legend}</span>
            {CHANGELOG_DISPLAY_OPTIONS.map(([value, label, hint]) => (
              <label className="check" key={value}>
                <input
                  type="radio"
                  name={key}
                  value={value}
                  checked={form[key] === value}
                  onChange={() => change(key, value)}
                />
                <span>
                  {label} <span className="hint">{hint}</span>
                </span>
              </label>
            ))}
          </div>
        ))}
        <p className="hint">
          A summary reads only the notes, never the text, and is written once
          per new version and kept: on your pages when a version is first
          viewed, in your reader when you open an item. Until it exists, the
          full history shows. It is labelled as AI-written and never goes into
          your feed or your item files. An item with one version and no note
          shows just its version line.
        </p>
      </section>
      <section className="card" id="reader-order">
        <h3 className="card-h">reader order</h3>
        <div className="field" role="radiogroup" aria-labelledby="reader-order-label">
          <span id="reader-order-label">Order what you read</span>
          {READER_ORDER_OPTIONS.map(([value, label, hint]) => (
            <label className="check" key={value}>
              <input type="radio" name="readerOrder" value={value} checked={(form.readerOrder ?? 'newest') === value} onChange={() => change('readerOrder', value)} />
              <span>
                {label} <span className="hint">{hint}</span>
              </span>
            </label>
          ))}
          <span className="hint">Hoppers and the Shelf keep their own order.</span>
        </div>
        <div className="field" role="radiogroup" aria-labelledby="reader-mark-read-label">
          <span id="reader-mark-read-label">Count an entry as read</span>
          {READER_MARK_READ_OPTIONS.map(([value, label, hint]) => (
            <label className="check" key={value}>
              <input type="radio" name="readerMarkRead" value={value} checked={(form.readerMarkRead ?? 'seen') === value} onChange={() => change('readerMarkRead', value)} />
              <span>
                {label} <span className="hint">{hint}</span>
              </span>
            </label>
          ))}
        </div>
      </section>
      <section className="card" id="background">
        <h3 className="card-h">Background</h3>
        <p className="hint">
          The Background lens in your reader holds what you have moved there,
          blygs you have moved there, and entries these rules send there. Every
          other lens leaves them out. Background never marks anything read and
          never changes what you publish. Use an entry&rsquo;s ⋯ menu to move it
          either way; your choice beats the rules.
        </p>
        <label className="check">
          <input type="checkbox" checked disabled />
          <span>
            Withdrawn items <span className="hint">always in Background</span>
          </span>
        </label>
        {([
          ['burst', 'Parts published with a thread', 'items a thread names that were published with it, within 15 minutes; the thread lists them as “+N parts”'],
          ['wordless', 'Posts with no words of their own', 'only quotes of other posts, nothing the author wrote'],
          ['maintenance', 'Republished unchanged', 'a new version with the same text and the same quotes'],
          ['quotes-refreshed', 'Quotes refreshed', 'a new version with the same text whose quotes now show newer versions of what they quote'],
          ['quotes-material', 'Including rewritten quotes', 'a refresh that brings in a quote whose text was rewritten; off keeps those in the main lenses'],
          ['near-same', 'Small edits', 'a new version that changes at most 40 characters and 2% of the text'],
          ['superseded', 'Followed within 15 minutes', 'an item its blyg followed with a newer item within 15 minutes; a later version of it comes back'],
        ] as const).map(([rule, label, hint]) => (
          <label className={rule === 'quotes-material' ? 'check sub-check' : 'check'} key={rule} data-rule={rule}>
            <input
              type="checkbox"
              disabled={rule === 'quotes-material' && form.backgroundRules?.['quotes-refreshed'] === false}
              checked={form.backgroundRules?.[rule] ?? true}
              onChange={(event) => change('backgroundRules', { ...form.backgroundRules, [rule]: event.target.checked })}
            />
            <span>
              {label} <span className="hint">{hint}</span>
            </span>
          </label>
        ))}
        <label className="check">
          <input
            type="checkbox"
            checked={form.backgroundRules?.minor ?? true}
            onChange={(event) => change('backgroundRules', { ...form.backgroundRules, minor: event.target.checked })}
          />
          <span>
            Minor changes
            <span className="hint">
              a version the change classifier calls a typo, minor or refresh
              (Settings → AI → change classifier)
            </span>
          </span>
        </label>
        <label className="check sub-check">
          <input
            type="checkbox"
            disabled={!form.aiModelClassify?.trim()}
            checked={!!form.bgModelImported}
            onChange={(event) => change('bgModelImported', event.target.checked)}
          />
          <span>
            Judge other blygs&rsquo; changes too
            <span className="hint">
              {form.aiModelClassify?.trim()
                ? 'one classifier call per new version the rules above leave open, ten every quarter hour, under your daily AI budget; over it, the rules above decide. Only the two texts are sent, unless you write an instruction below.'
                : 'choose a change classifier model in Settings → AI first'}
            </span>
          </span>
        </label>
        {form.bgModelImported && form.aiModelClassify?.trim()
          ? field(
              "bgInstruction",
              'Your instruction (optional). While written, each version’s note is read too, and a note calling a big change minor keeps the entry in view, marked.',
              true,
              'e.g. Treat a note that says it fixes typos as a typo, unless whole sentences changed.',
            )
          : null}
        {form.bgModelImported && form.aiModelClassify?.trim() && form.bgInstruction?.trim() ? (
          <label className="check sub-check">
            <input
              type="checkbox"
              checked={form.bgFlagDisagreement ?? true}
              onChange={(event) => change('bgFlagDisagreement', event.target.checked)}
            />
            <span>
              Keep an entry in view when its note understates the change
              <span className="hint">
                a note that says “typo” or “minor” while much of the text changed; off, the classifier&rsquo;s label decides
              </span>
            </span>
          </label>
        ) : null}
      </section>
      </section>
      <section className="settings-section" id="appearance" aria-labelledby="appearance-h">
      <h2 className="section-title" id="appearance-h">Appearance</h2>
      <section className="card">
        <h3 className="card-h">theme</h3>
        <div className="field">
          <span>
            Public theme — your public pages, and this studio unless it has its own below
          </span>
          <div className="theme-grid" role="radiogroup" aria-label="Public theme">
            {['auto', ...Object.keys(THEMES)].map((id) => {
              const theme = THEMES[id];
              const automatic = id === 'auto';
              const background = automatic
                ? 'linear-gradient(90deg,#fafbfb 50%,#14191a 50%)'
                : theme.page;
              const ink = automatic
                ? 'linear-gradient(90deg,#1b2426 50%,#e3e7e7 50%)'
                : theme.ink;
              return (
                <label className="theme-opt" key={id}>
                  <input
                    type="radio"
                    name="theme"
                    value={id}
                    checked={form.theme === id}
                    onChange={() => change('theme', id)}
                  />
                  <span className="theme-swatch" style={{ background }}>
                    <span
                      className="sheet-mini"
                      style={{
                        background: automatic ? 'transparent' : theme.paper,
                      }}
                    >
                      <span className="line" style={{ background: ink }} />
                      <span
                        className="line short"
                        style={{ background: ink, opacity: 0.55 }}
                      />
                    </span>
                  </span>
                  <span className="theme-name">
                    {automatic ? 'Auto' : theme.label}
                  </span>
                </label>
              );
            })}
            <label className="theme-opt" key={CUSTOM_THEME_ID}>
              <input
                type="radio"
                name="theme"
                value={CUSTOM_THEME_ID}
                checked={form.theme === CUSTOM_THEME_ID}
                onChange={() => {
                  // First time: start from whichever preset was showing.
                  if (!form.customTheme)
                    change(
                      "customTheme",
                      customFromPreset(Object.prototype.hasOwnProperty.call(THEMES, form.theme) ? form.theme : 'paper'),
                    );
                  change('theme', CUSTOM_THEME_ID);
                }}
              />
              <span
                className={`theme-swatch${form.customTheme ? '' : ' theme-swatch-empty'}`}
                style={{
                  background:
                    form.customTheme && form.customThemeDark
                      ? `linear-gradient(90deg,${form.customTheme.page} 50%,${form.customThemeDark.page} 50%)`
                      : form.customTheme?.page,
                }}
              >
                {form.customTheme ? (
                  <span
                    className="sheet-mini"
                    style={{
                      background: form.customThemeDark
                        ? `linear-gradient(90deg,${form.customTheme.paper} 50%,${form.customThemeDark.paper} 50%)`
                        : form.customTheme.paper,
                    }}
                  >
                    <span
                      className="line"
                      style={{
                        background: form.customThemeDark
                          ? `linear-gradient(90deg,${form.customTheme.ink} 50%,${form.customThemeDark.ink} 50%)`
                          : form.customTheme.ink,
                      }}
                    />
                    <span
                      className="line short"
                      style={{ background: form.customTheme.pencil }}
                    />
                  </span>
                ) : (
                  <span className="theme-plus" aria-hidden="true">
                    +
                  </span>
                )}
              </span>
              <span className="theme-name">
                {form.customThemeName || 'Custom'}
              </span>
            </label>
          </div>
        </div>
        {form.theme === CUSTOM_THEME_ID && form.customTheme ? (
          <CustomThemeFields
            name={form.customThemeName}
            light={form.customTheme}
            dark={form.customThemeDark}
            font={FONTS[form.font]?.stack}
            onName={(name) => change("customThemeName", name)}
            onChange={(light, dark) => {
              change("customTheme", light);
              change("customThemeDark", dark);
            }}
          />
        ) : null}

        <StudioThemeField form={form} change={change} />
        <div className="field">
          <span>
            Typeface — fonts already on the reader's device, so nothing is
            downloaded and no one else sees your readers. It will look a little
            different from one device to the next.
          </span>
          <div className="font-grid" role="radiogroup" aria-label="Typeface">
            {Object.entries(FONTS).map(([id, f]) => (
              <label className="font-opt" key={id}>
                <input
                  type="radio"
                  name="font"
                  value={id}
                  checked={form.font === id}
                  onChange={() => change('font', id)}
                />
                <span className="font-sample" style={{ fontFamily: f.stack }}>
                  <span className="font-sample-text">
                    The quick brown fox
                  </span>
                  <span className="font-name">{f.label}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
        {toggle(
          "highlightGeneratedDefault",
          'Highlight generated portions by default',
          <>
            Text written by <code>[TK]</code> generation shows on your public
            pages in a lightly tinted, outlined box, in every theme. A post can
            override this in its editor's TK card. Your reader follows this
            setting too, for every post it shows, yours and other blygs&rsquo;.
          </>,
        )}
      </section>
      </section>
      <section className="settings-section" id="links" aria-labelledby="links-h">
      <h2 className="section-title" id="links-h">Links</h2>
      <section className="card" id="masthead-menu">
        <h3 className="card-h">masthead menu</h3>
        <p className="hint">Links under your name at the top of every public page, such as your newsletter or other sites. They are also your <code>author.links</code> in <code>blyg.json</code>.</p>
        <div className="field">
          <label htmlFor="authorLinks">
            <span>One per line: label | url</span>
          </label>
          <textarea
            id="authorLinks"
            rows={3}
            value={links}
            onChange={(event) => {
              setLinks(event.target.value);
              setSaved(false);
            }}
          />
        </div>
      </section>
      <section className="card" id="links-section">
        <h3 className="card-h">main menu</h3>
        <p className="hint">
          A short list on every public page: threads you choose, your public
          collections, your own links, and a line of standard links.
        </p>
        <div className="field" role="radiogroup" aria-labelledby="links_position-label">
          <span id="links_position-label">Where it sits</span>
          {(
            [
              ['left', 'On the left (default)'],
              ['right', 'On the right'],
              ['bottom', 'Below the content'],
            ] as const
          ).map(([value, label]) => (
            <label className="check" key={value}>
              <input
                type="radio"
                name="linksPosition"
                value={value}
                checked={form.linksPosition === value}
                onChange={() => change("linksPosition", value)}
              />
              <span>{label}</span>
            </label>
          ))}
          <span className="hint">
            A side column shows on wide screens; on a phone it folds behind a
            Menu button under your name.
          </span>
        </div>
        <LinkedThreads
          ids={form.linksThreads}
          onChange={(ids) => change("linksThreads", ids)}
        />
        <div className="field">
          <label htmlFor="linksExternal">
            <span>Your links, one per line: label | url</span>
          </label>
          <textarea
            id="linksExternal"
            rows={3}
            value={externalLinks}
            placeholder="Résumé | https://example.com/resume.pdf"
            onChange={(event) => {
              setSaved(false);
              setExternalLinks(event.target.value);
            }}
          />
        </div>
        {toggle("linksCollections", 'Your public collections')}
        {toggle("linksOpml", 'Your blogroll as an OPML file, when it lists anyone')}
        {toggle("linksBlogroll", 'Each blog in your blogroll as its own link')}
        {toggle("linksBlyggerOrg", 'Made with Blygger (blygger.org)')}
        {toggle("linksBlyggerCom", 'Find more blygs (blygger.com)')}
      </section>
      </section>
      <section className="settings-section" id="ai" aria-labelledby="ai-h">
      <h2 className="section-title" id="ai-h">AI</h2>
      <p className="hint section-intro">AI bindings: which model each function uses, and what it is told. A function with no model never calls one.</p>
      <ModelIntro manifest={aiModels} />
      <section className="card" id="ai-tk">
        <h3 className="card-h">TK generation</h3>
        <ModelField fkey="aiModelTk" label="Model" name="TK generation" manifest={aiModels} form={form} change={change} />
        {field(
          "aiStylePrompt",
          'House style (optional): added to every [TK] generation request',
          true,
        )}
      </section>
      <section className="card" id="ai-changelog">
        <h3 className="card-h">change notes</h3>
        <ModelField fkey="aiModelChangelog" label="Model" name="change notes" manifest={aiModels} form={form} change={change} />
        {toggle(
          "autoChangeNotes",
          'Draft a note when I publish a new version without one',
          <>
            When a new version is published with no note, the changelog model
            drafts one from the change. You see it and can edit it before
            anything is published. A note published exactly as drafted is
            marked as generated in the changelog.
          </>,
        )}
      </section>
      <section className="card" id="ai-changelog-summary">
        <h3 className="card-h">changelog summaries</h3>
        <p className="hint">
          Uses the change-notes model above. Applies to the summaries chosen
          under Feed → changelog, and to a change note drafted with{' '}
          <em>summarize full history to date</em>.
        </p>
        {field(
          "changelogSummaryPrompt",
          'Instructions for roll-up summaries (optional)',
          true,
          'e.g. One short paragraph. Say which versions were substantial rewrites and which were small corrections, and what the piece argues now.',
        )}
      </section>
      <section className="card" id="ai-classify">
        <h3 className="card-h">change classifier</h3>
        <p className="hint">
          Off unless you choose a model. A decision model (Clef on Workers AI,
          or TypeSafe&apos;s Jev) labels each new version <em>typo</em>,{' '}
          <em>minor</em> or <em>major</em> before you publish it; a republish of
          the same words is <em>refresh</em> with no model call. You see the
          label and can change or clear it. It is kept privately with the
          version and is never sent as data: readers see it only as the words
          of your change note.
        </p>
        <ModelField
          fkey="aiModelClassify"
          label="Model"
          name="change classifier"
          decision
          manifest={aiModels}
          form={form}
          change={change}
        />
        {toggle(
          "changeCategoryInNote",
          'Start the change note with the label',
          form.aiModelClassify ? (
            <>
              An empty note becomes the label (<code>minor</code>); a note
              becomes <code>minor: your note</code>, unless it already starts
              with a label. The publish dialog shows the note as it will
              publish.
            </>
          ) : (
            <>
              With no classifier model, a drafted change note judges the change
              itself and starts with the label (<code>minor: what changed</code>).
              Notes you write are left alone.
            </>
          ),
        )}
      </section>
      <section className="card" id="ai-helpers">
        <h3 className="card-h">text helpers</h3>
        <p className="hint">
          Small writing jobs you and your agents ask for, such as the summary
          in <em>Catch up</em>. Each is written once for the versions it reads
          and kept. Blank uses the change-notes model.
        </p>
        <ModelField fkey="aiModelHelpers" label="Model" name="text helpers" manifest={aiModels} form={form} change={change} />
      </section>
      <section className="card" id="ai-feed">
        <h3 className="card-h">agentic feed</h3>
        <ModelField fkey="aiModelFeed" label="Model" name="agentic feed" hint="not used yet" manifest={aiModels} form={form} change={change} />
        <div className="field" role="radiogroup" aria-labelledby="agentic_driver-label">
          <span id="agentic_driver-label">Who writes it</span>
          {AGENTIC_DRIVER_OPTIONS.map(([value, label, hint]) => (
            <label className="check" key={value}>
              <input type="radio" name="agenticDriver" value={value} checked={form.agenticDriver === value} onChange={() => change("agenticDriver", value)} />
              <span>
                {label} <span className="hint">{hint}</span>
              </span>
            </label>
          ))}
        </div>
        {form.agenticDriver === 'resident' ? (
          <div className="field">
            <label htmlFor="agentic_frequency">How often</label>
            <select id="agentic_frequency" value={form.agenticFrequency} onChange={(event) => change('agenticFrequency', event.target.value as Settings['agenticFrequency'])}>
              {AGENTIC_FREQUENCY_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <p className="hint">In your timezone. <em>Regenerate now</em> on the tab writes one at any time.</p>
          </div>
        ) : form.agenticDriver === 'external' ? (
          <p className="hint">
            Give your agent a token: in <Link to="/access">Client access</Link>, create one with
            {' '}<code>owner:read</code>, <code>owner:manage</code> and <code>owner:private</code>, and paste it into the
            agent. It reads your reading and writes the edition with <code>PUT /api/agentic/default</code>.
          </p>
        ) : (
          toggle('agenticHidden', 'Hide the tab in Reading')
        )}
        {field("agenticTitle", 'Tab name: what you call it in Reading, and the heading of each edition', false, 'Agentic feed')}
        {field(
          "feedPrompt",
          'Agentic feed prompt: how your assistant should organize what you read',
          true,
          'e.g. Prioritize tech news and significant updates to items I have interacted with or liked. Deprioritize sports content, trivial updates, and items like ones I have disliked.',
        )}
        <p className="hint">
          The Agentic feed is an assistant who organizes your reading for you:
          it makes editorial judgments about what you should see and how, which
          the Feed never does (the Feed uses AI only for structure, like folding
          small changes). This prompt is its brief. It will read your{' '}
          <Link to="/signals">signals</Link> (more / less like this, hoppers, stubs, forks and
          quotes) to know what you want more of and have engaged with. The assistant is
          not built yet: the prompt is saved now so it can use it when it is.
        </p>
      </section>
      <section className="card" id="ai-authoring">
        <h3 className="card-h">authoring</h3>
        <div className="field model-field">
          <label htmlFor="ai_model_authoring">
            <span>
              Model<span className="hint"> · coming later</span>
            </span>
          </label>
          <select id="ai_model_authoring" disabled value="">
            <option value="">reserved for agentic authoring</option>
          </select>
        </div>
      </section>
      </section>
      <section className="settings-section" id="housekeeping" aria-labelledby="housekeeping-h">
      <h2 className="section-title" id="housekeeping-h">Housekeeping</h2>
      <section className="card">
        <h3 className="card-h">quote refresh</h3>
        <p className="hint">
          When a post you quoted gets a new version, quote refresh republishes your thread with the new words, as an
          ordinary version with a generated note, and flags each change on the <Link to="/updates">Stale Refs</Link> tab
          for a second look. A thread with unpublished edits, or whose source was withdrawn, is left for you.
        </p>
        <div className="field">
          <label htmlFor="quote_refresh">How often</label>
          <select id="quote_refresh" value={form.quoteRefresh} onChange={(event) => change('quoteRefresh', event.target.value as Settings['quoteRefresh'])}>
            {QUOTE_REFRESH_OPTIONS.map(([value, label, hint]) => <option key={value} value={value}>{label} ({hint})</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="quote_refresh_limit">Re-bakes per run</label>
          <select id="quote_refresh_limit" value={form.quoteRefreshLimit} onChange={(event) => change('quoteRefreshLimit', Number(event.target.value) as Settings['quoteRefreshLimit'])}>
            {[10, 25, 50, 100, 250].map((n) => <option key={n} value={n}>{n} threads</option>)}
          </select>
          <p className="hint">About 0.3 quotes a day go stale on a blyg of 330 threads; 25 re-bakes a day keeps up with that and clears a backlog of a few hundred within two weeks.</p>
        </div>
      </section>
      </section>
      <section className="settings-section" id="network" aria-labelledby="network-h">
      <h2 className="section-title" id="network-h">Network</h2>
      <section className="card">
        <h3 className="card-h">responses from other blygs</h3>
        {toggle(
          "showResponsesDefault",
          'Show verified responses on my items’ public pages, by default',
          <>
            Applies to items that have not decided for themselves. An item’s
            override keeps winning if you change this later. Set overrides and
            hide individual responses in the responses tab. A response list is a
            citation trail with no count.
          </>,
        )}
        {toggle(
          "acceptMentions",
          'Accept Webmentions — let other blygs tell yours when they quote, respond to or fork an item',
          <>
            Unchecking this removes the public Webmention endpoint and its
            discovery links. Requests return 404. You still send mentions when
            you quote other people, and collected responses stay in your Studio.
          </>,
        )}
      </section>
      <section className="card" id="network-hopper-feeds">
        <h3 className="card-h">collection feeds <span className="hint">· off by default</span></h3>
        {toggle(
          'hopperFeeds',
          'Give each public collection its own RSS feed',
          <>
            Each public collection gets a feed at <code>h/&lt;slug&gt;/feed.xml</code>,
            linked from its page, and blyg.json lists your public collections.
            Entries are curation, not reposts: an excerpt, who wrote it, and a
            link to where it lives. Off by default (spec 0.4 §13.5). Subscribing to
            someone else's collection works either way.
          </>,
        )}
      </section>
      </section>
      {compiledExtensions.length ? (
        <section className="settings-section" id="extensions" aria-labelledby="extensions-h">
          <h2 className="section-title" id="extensions-h">Extensions</h2>
          <p className="hint">
            Experiments compiled into this build, by the release or by its
            operator. They are not part of the reference Studio and change
            only what you see here, never your public pages or what other
            blygs read. Each starts off.
          </p>
          {compiledExtensions.map((extension) => (
            <div key={extension.name}>
              <label className="check">
                <input
                  id={`extension-${extension.name}`}
                  type="checkbox"
                  data-extension={extension.name}
                  checked={form.extensions.includes(extension.name)}
                  aria-describedby={`extension-${extension.name}-hint`}
                  onChange={(event) =>
                    change(
                      'extensions',
                      event.target.checked
                        ? [...form.extensions, extension.name].sort()
                        : form.extensions.filter((name) => name !== extension.name),
                    )
                  }
                />
                <span>{extension.label}</span>
              </label>
              <p className="hint check-hint" id={`extension-${extension.name}-hint`}>
                {extension.description}
              </p>
            </div>
          ))}
        </section>
      ) : null}
      <div className="save-bar">
        <span className="state">
          {saved ? <span role="status">saved</span> : null}
        </span>
        <Button className="btn btn-primary" type="submit" disabled={busy}>
          save settings
        </Button>
      </div>
    </form>
    {/* Its own form and its own save: "save settings" does not reach it. */}
    <section className="settings-section" id="contacts" aria-labelledby="contacts-h">
      <h2 className="section-title" id="contacts-h">Address book</h2>
      <AddressBook />
    </section>
    <section className="settings-section" id="errors" aria-labelledby="errors-h">
      <h2 className="section-title" id="errors-h">Errors</h2>
      <ErrorLog />
    </section>
    </div>
    </div>
  );
}

/**
 * This device's error log (error-log.ts): what each banner said, newest first,
 * and one button to copy the lot into an issue.
 */
function ErrorLog() {
  const entries = useSyncExternalStore(errorLog.subscribe, errorLog.entries);
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [entries]);
  return (
    <section className="card" id="error-log">
      <p className="hint">
        The last errors the Studio showed in this browser, kept on this device
        only: nothing here is sent anywhere unless you export it. Each device
        keeps its own list, of the latest {ERROR_LOG_MAX}. An export carries the errors
        with this browser, screen and Studio version, and none of your text.
      </p>
      {entries.length ? (
        <ol className="error-log">
          {entries.map((entry) => (
            <li key={entry.id}>
              <details>
                <summary>
                  <span className="error-log-message">{entry.message}</span>
                  <span className="error-log-when">
                    <time dateTime={entry.at}>{new Date(entry.at).toLocaleString()}</time>
                    {entry.count > 1 ? ` · ×${entry.count}` : ''}
                  </span>
                </summary>
                <pre>{describeEntry(entry)}</pre>
              </details>
            </li>
          ))}
        </ol>
      ) : (
        <p id="error-log-empty">No errors logged on this device.</p>
      )}
      <div className="error-log-actions">
        <Button
          type="button"
          className="btn btn-ghost btn-mini"
          id="error-log-copy"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(diagnostics(entries, thisDevice()));
              setCopied(true);
            } catch {
              /* clipboard blocked: each entry's text is selectable above */
            }
          }}
        >
          {copied ? 'copied' : 'copy diagnostics'}
        </Button>
        <Button
          type="button"
          className="btn btn-ghost btn-mini"
          id="error-log-export"
          onClick={async () => {
            const { name, text } = exportLog(entries, thisDevice(), new Date());
            const file = new File([text], name, { type: 'application/json' });
            // A phone or tablet hands the file to Mail, Messages or AirDrop; a desktop saves it.
            if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
              try {
                await navigator.share({ files: [file], title: name });
                return;
              } catch (failure) {
                if (failure instanceof Error && failure.name === 'AbortError') return;
              }
            }
            const link = document.createElement('a');
            link.href = URL.createObjectURL(file);
            link.download = name;
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
          }}
        >
          export error log
        </Button>
        {entries.length ? (
          <Button type="button" className="btn btn-ghost btn-mini" id="error-log-clear" onClick={() => errorLog.clear()}>
            clear error log
          </Button>
        ) : null}
      </div>
    </section>
  );
}

/** The page's sections, in order; the sidebar and its scroll tracking read this. */
const SECTIONS = [
  ['general', 'General'],
  ['feed', 'Feed'],
  ['appearance', 'Appearance'],
  ['links', 'Links'],
  ['ai', 'AI'],
  ['network', 'Network'],
  ['housekeeping', 'Housekeeping'],
  ...(compiledExtensions.length ? [['extensions', 'Extensions'] as const] : []),
  ['contacts', 'Address book'],
  ['errors', 'Errors'],
] as const;

/**
 * One page, a sidebar of anchors (session 47): the section in view is marked
 * current, and a link like settings#ai lands on its section. On a phone the
 * sidebar is a row of chips under the top bar.
 */
function SettingsNav() {
  const [current, setCurrent] = useState<string>(SECTIONS[0][0]);
  useEffect(() => {
    const go = location.hash.slice(1);
    if (SECTIONS.some(([id]) => id === go)) document.getElementById(go)?.scrollIntoView();
    // The topmost section crossing the upper part of the screen is the current one.
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setCurrent(visible[0].target.id);
      },
      { rootMargin: '-20% 0px -70% 0px' },
    );
    for (const [id] of SECTIONS) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, []);
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    // On a phone the chips scroll sideways; keep the current one in view.
    const chip = nav.current?.querySelector<HTMLElement>('[aria-current="true"]');
    const row = nav.current;
    if (chip && row && row.scrollWidth > row.clientWidth)
      row.scrollTo({ left: chip.offsetLeft - row.clientWidth / 2 + chip.offsetWidth / 2, behavior: 'smooth' });
  }, [current]);
  return (
    <nav className="settings-nav" aria-label="settings sections" ref={nav}>
      <ul>
        {SECTIONS.map(([id, label]) => (
          <li key={id}>
            <a
              href={`#${id}`}
              aria-current={current === id ? 'true' : undefined}
              onClick={(event) => {
                // Scroll here rather than let the router see a navigation.
                event.preventDefault();
                document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
                history.replaceState(history.state, '', `#${id}`);
                setCurrent(id);
              }}
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

// Radio choices shared with the setup wizard: [value, label, hint].
// The two modes (Venkat, 2026-11-23): Publish mode is a public blog, Notebook mode a private notebook.
export const AGENTIC_DRIVER_OPTIONS = [
  ['resident', 'The built-in digest', 'highlights and happening conversations from what you follow, by rule'],
  ['external', 'An external agent', 'a program of yours, or someone else’s, writes it with a token'],
  ['off', 'Off', 'no Agentic feed'],
] as const;
export const AGENTIC_FREQUENCY_OPTIONS = [
  ['hourly', 'Every hour'],
  ['daily', 'Every day, at 7:00'],
  ['weekly', 'Every Monday, at 7:00'],
] as const;
export const MODE_OPTIONS = [
  ['public', 'Publish mode', 'public by default, a blog: publishing puts an item on your pages and feed'],
  ['private', 'Notebook mode', 'private by default, a notebook: versions are yours until you choose to make one public'],
] as const;
export const CHANGELOG_DISPLAY_OPTIONS = [
  ['latest', 'The latest note', 'the note for the current version, as before'],
  ['history', 'The full history', 'every version\u2019s note, newest first'],
  ['summary', 'An AI summary', 'written from the notes by the change-notes model; uses tokens'],
] as const;
/** How often quote refresh runs (Settings → Housekeeping and the setup walk-through). */
export const QUOTE_REFRESH_OPTIONS = [
  ['manual', 'Only when I press Run now', 'stale quotes wait on the Stale Refs tab'],
  ['hourly', 'Every hour', 'on the hour, in your timezone'],
  ['every-6-hours', 'Every 6 hours', 'at 01:00, 07:00, 13:00 and 19:00'],
  ['daily', 'Daily', 'at 07:00 in your timezone'],
  ['weekly', 'Weekly', 'Mondays at 07:00'],
] as const;
export const READER_ORDER_OPTIONS = [
  ['newest', 'Newest first', 'by when each item or version arrived'],
  ['pace-layered', 'Pace-layered', 'the home page’s order over everything you read: new items arrive on top and sink as others come, more slowly the more their blyg has pinned them, and a new version climbs one place'],
] as const;
export const READER_MARK_READ_OPTIONS = [
  ['seen', 'When I see it', 'once it has been on screen for about a second as you scroll, short entries included'],
  ['opened', 'When I open it', 'its full view: “more”, its date, or its title'],
  ['never', 'Only when I mark it', 'select mode and “mark all read” in the feed’s menu'],
] as const;

const FUNCTIONS = [
  { key: "aiModelTk", label: 'TK generation' },
  { key: "aiModelChangelog", label: 'changelog notes' },
  { key: "aiModelFeed", label: 'agentic feed', hint: 'for the Agentic feed; not used yet' },
  { key: "aiModelHelpers", label: 'text helpers', hint: 'Catch up summaries; blank uses the change-notes model' },
] as const;
const OTHER = '__other__';

/** A provider's readiness in words: a key, a Workers AI binding (studio#8), or neither needed. */
function providerStatus(p: AiModels['providers'][number]): string {
  if (p.binding) return p.configured ? 'binding set' : 'no binding';
  if (!p.keySecret) return 'no key needed';
  return p.configured ? 'key set' : 'no key';
}

/** The model manifest, once per page: providers with their key status, and listed models. */
export function useAiModels(): AiModels | undefined {
  const [manifest, setManifest] = useState<AiModels>();
  useEffect(() => {
    let live = true;
    unwrap(BlyggerApi.getAiModels({ client }))
      .then((m) => live && setManifest(m))
      .catch(() => live && setManifest({ providers: [], models: [], local: false }));
    return () => {
      live = false;
    };
  }, []);
  return manifest;
}

/** Where the model list comes from, and which provider keys this install has. */
function ModelIntro({ manifest }: { manifest?: AiModels }) {
  return (
    <>
      <p className="hint model-hint">
        Each AI function uses its own model. The list comes from{' '}
        <code>models.json</code> in your studio install, and you can edit it:
        add or remove models there, or put your changes in{' '}
        <code>models.local.json</code> (same shape) so upgrades never conflict,
        then redeploy.{manifest?.local ? ' This install has a models.local.json.' : ''}{' '}
        Choose <em>other…</em> to type any model id.
      </p>
      {manifest ? (
        <ul className="provider-keys" aria-label="provider keys">
          {manifest.providers.map((p) => (
            <li key={p.id} data-configured={p.configured}>
              {p.configured ? '✓' : '–'} {p.label}{' '}
              <span className="hint">
                {providerStatus(p)}
                {p.keySecret || p.binding ? (
                  <>
                    {' '}
                    (<code>{p.keySecret ?? p.binding}</code>)
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

type ModelKey = (typeof FUNCTIONS)[number]['key'] | "aiModelClassify";

/**
 * One AI function's model, chosen from the manifest or typed in (0.26.0).
 * `decision` lists decision models only (the change classifier); without it,
 * decision models are left out, since they write no text.
 */
export function ModelField({
  fkey,
  label,
  name = label,
  hint,
  decision = false,
  manifest,
  form,
  change,
}: {
  fkey: ModelKey;
  label: string;
  /** The function, for the typed-id box's label when `label` is just "Model". */
  name?: string;
  hint?: string;
  decision?: boolean;
  manifest?: AiModels;
  form: Settings;
  change: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
}) {
  const [other, setOther] = useState(false);
  const value = form[fkey];
  const models = (manifest?.models ?? []).filter((m) => (m.kind === 'decision') === decision);
  const providers = (manifest?.providers ?? []).filter((p) => models.some((m) => m.provider === p.id));
  const listed = models.some((m) => m.id === value);
  const isOther = other || (!!value && !!manifest && !listed);
  return (
    <div className="field model-field">
      <label htmlFor={fkey}>
        <span>
          {label}
          {hint ? <span className="hint"> · {hint}</span> : null}
        </span>
      </label>
      <select
        id={fkey}
        value={isOther ? OTHER : value}
        onChange={(event) => {
          const next = event.target.value;
          setOther(next === OTHER);
          if (next !== OTHER) change(fkey, next);
        }}
      >
        <option value="">— none —</option>
        {providers.map((p) => (
          <optgroup key={p.id} label={p.configured ? p.label : `${p.label} (${providerStatus(p)})`}>
            {models
              .filter((m) => m.provider === p.id)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                  {m.note ? ` — ${m.note}` : ''}
                </option>
              ))}
          </optgroup>
        ))}
        <option value={OTHER}>other…</option>
      </select>
      {isOther ? (
        <input
          type="text"
          aria-label={`${name} model id`}
          placeholder={decision ? 'model id, e.g. jev-1.14.0' : 'model id, e.g. claude-sonnet-5-5'}
          value={value}
          onChange={(event) => change(fkey, event.target.value)}
        />
      ) : null}
    </div>
  );
}

/**
 * Every AI function's model in one block, for the setup walk-through. The
 * settings page instead puts each model beside its own function's settings.
 * The fourth row, authoring, is reserved and disabled: it signals where the
 * studio is going without pretending to do it.
 */
export function ModelSettings({
  form,
  change,
}: {
  form: Settings;
  change: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
}) {
  const manifest = useAiModels();
  return (
    <>
      <ModelIntro manifest={manifest} />
      {FUNCTIONS.map((f) => (
        <ModelField
          key={f.key}
          fkey={f.key}
          label={f.label}
          hint={'hint' in f ? f.hint : undefined}
          manifest={manifest}
          form={form}
          change={change}
        />
      ))}
      <div className="field model-field">
        <label htmlFor="ai_model_authoring">
          <span>
            authoring<span className="hint"> · coming later</span>
          </span>
        </label>
        <select id="ai_model_authoring" disabled value="">
          <option value="">reserved for agentic authoring</option>
        </select>
      </div>
    </>
  );
}

/**
 * The custom theme's fields: one palette, or a light palette with a dark
 * companion so the theme follows the reader's light/dark preference the way
 * Auto does. Most people's devices switch on their own now; a custom theme
 * that ignored that would be a step back from Auto.
 */
function CustomThemeFields({
  name,
  light,
  dark,
  font,
  onName,
  onChange,
}: {
  name: string;
  light: CustomTheme;
  dark: CustomTheme | null;
  font?: string;
  onName: (name: string) => void;
  onChange: (light: CustomTheme, dark: CustomTheme | null) => void;
}) {
  const [editing, setEditing] = useState<'light' | 'dark'>('light');
  const paired = dark !== null;
  const showing = paired && editing === 'dark' ? 'dark' : 'light';
  return (
    <div className="custom-theme">
      <div className="field">
        <label htmlFor="theme-name">
          <span>Name this look (optional)</span>
        </label>
        <input
          id="theme-name"
          type="text"
          maxLength={THEME_NAME_MAX}
          value={name}
          placeholder="e.g. Pink Quill"
          onChange={(event) => onName(event.target.value)}
        />
        <p className="hint">
          Shown on the tile, and carried with the look when you share it.
        </p>
      </div>
      <label className="check">
        <input
          type="checkbox"
          checked={paired}
          onChange={(event) => {
            if (event.target.checked) {
              // A pair is a light palette plus a dark one. If the palette so
              // far is dark, it becomes the dark half and a light one is
              // seeded; otherwise a dark one is seeded from Nord.
              if (light.dark) onChange(customFromPreset('paper'), light);
              else onChange(light, customFromPreset('nord'));
              setEditing('dark');
            } else {
              onChange(light, null);
              setEditing('light');
            }
          }}
        />
        <span>Follow the reader's light/dark setting</span>
      </label>
      <p className="hint check-hint">
        Adds a dark version. Readers whose device is in dark mode get it;
        everyone else gets the light one.
      </p>
      {paired ? (
        <Tabs label="Palette" value={showing} onValueChange={(value) => setEditing(value as 'light' | 'dark')}>
          {(['light', 'dark'] as const).map((which) => (
            <Tab
              key={which}
              value={which}
            >
              {which === 'light' ? 'Light palette' : 'Dark palette'}
            </Tab>
          ))}
        </Tabs>
      ) : null}
      {showing === 'dark' && dark ? (
        <ThemeEditor
          key="dark"
          value={dark}
          font={font}
          lockDark
          onChange={(next) => onChange(light, { ...next, dark: true })}
        />
      ) : (
        <ThemeEditor
          key="light"
          value={light}
          font={font}
          lockDark={paired}
          onChange={(next) =>
            onChange(paired ? { ...next, dark: false } : next, dark)
          }
        />
      )}
      <ThemeShare
        name={name}
        light={light}
        dark={dark}
        onImport={(look) => {
          onChange(look.light, look.dark);
          if (look.name) onName(look.name);
          setEditing('light');
        }}
      />
    </div>
  );
}

/**
 * The static front page (session 47): a published thread at the public root,
 * the latest items moved to {mount}/{posts_path}/. The server refuses anything
 * but a published thread and a free single-segment address.
 */
function FrontPageFields({
  form,
  change,
}: {
  form: Settings;
  change: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
}) {
  const rows =
    useLiveQuery({ query: (q) => q.from({ item: items })
      .where(({ item }) => eq(item.status, 'public')) }).data ?? [];
  const threads = rows.filter((row) => row.kind === 'thread');
  const missing =
    form.frontPage && !threads.some((row) => row.id === form.frontPage);
  return (
    <>
      <div className="field">
        <span id="front_page-label">Front page</span>
        <p className="front-page-choice" id="frontPage" aria-labelledby="front_page-label">
          <strong>
            {!form.frontPage
              ? 'Your latest items'
              : missing
                ? 'A thread that is no longer published'
                : itemTitle(threads.find((row) => row.id === form.frontPage)!.contentMd) || form.frontPage}
          </strong>
          {form.frontPage ? (
            <>
              {' '}
              <Button className="btn btn-ghost btn-mini" onClick={() => change("frontPage", '')}>
                use latest items
              </Button>
            </>
          ) : null}
        </p>
        <ThreadSearch
          id="front_page_search"
          label="find a thread for the front page"
          placeholder="Find a thread to use as the front page…"
          threads={threads.filter((row) => row.id !== form.frontPage)}
          onPick={(id) => change("frontPage", id)}
        />
        <span className="hint">
          Choose a published thread to greet readers at {mount || ''}/ instead
          of your latest items, as a static front page. You edit it like any
          thread, and it stays in your feed and archive.
          {missing
            ? ' This one has been withdrawn, so readers see your latest items until you choose another.'
            : ''}
        </span>
      </div>
      <div className="field">
        <label htmlFor="postsPath">
          <span>Address of your latest items</span>
        </label>
        <input
          id="postsPath"
          value={form.postsPath}
          onChange={(event) =>
            change("postsPath", event.target.value.trim().toLowerCase())
          }
        />
        <span className="hint">
          Your latest items are always at {mount || ''}/{form.postsPath || 'posts'}/,
          and with a front page every public page links there. Lowercase
          letters, digits and hyphens.
        </span>
      </div>
    </>
  );
}

/** Choose published threads for the links section, in order. */
function LinkedThreads({
  ids,
  onChange,
}: {
  ids: string[];
  onChange: (ids: string[]) => void;
}) {
  const rows =
    useLiveQuery({ query: (q) => q.from({ item: items })
      .where(({ item }) => eq(item.status, 'public')) }).data ?? [];
  const threads = rows.filter((row) => row.kind === 'thread');
  const title = (id: string) => {
    const row = threads.find((t) => t.id === id);
    return row ? itemTitle(row.contentMd) || id : 'a thread that is no longer published';
  };
  const move = (from: number, to: number) => {
    const next = [...ids];
    const [id] = next.splice(from, 1);
    next.splice(to, 0, id);
    onChange(next);
  };
  const available = threads.filter((row) => !ids.includes(row.id));
  return (
    <div className="field">
      <span>Threads to list</span>
      {ids.length ? (
        <ol className="linked-threads">
          {ids.map((id, i) => (
            <li key={id}>
              <span>{title(id)}</span>{' '}
              <Button
                className="btn btn-ghost btn-mini"
                aria-label="move up"
                disabled={i === 0}
                onClick={() => move(i, i - 1)}
              >
                ↑
              </Button>
              <Button
                className="btn btn-ghost btn-mini"
                aria-label="move down"
                disabled={i === ids.length - 1}
                onClick={() => move(i, i + 1)}
              >
                ↓
              </Button>
              <Button
                className="btn btn-ghost btn-mini"
                aria-label="remove"
                onClick={() => onChange(ids.filter((other) => other !== id))}
              >
                ✕
              </Button>
            </li>
          ))}
        </ol>
      ) : null}
      {available.length ? (
        <ThreadSearch
          id="links_threads_search"
          label="find a thread to add"
          placeholder="Find a thread to add…"
          threads={available}
          onPick={(id) => onChange([...ids, id])}
        />
      ) : (
        <span className="hint">
          {ids.length ? '' : 'Publish a thread to list it here.'}
        </span>
      )}
    </div>
  );
}

type ThreadRow = { id: string; contentMd: string; updated: string };

/**
 * Find a published thread by title or id (session 47): up to eight matches,
 * newest first, since a long blyg has too many threads for a dropdown. Enter
 * picks the first match and never submits the settings form.
 */
function ThreadSearch({
  id,
  label,
  placeholder,
  threads,
  onPick,
}: {
  id: string;
  label: string;
  placeholder: string;
  threads: ThreadRow[];
  onPick: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const matches = needle
    ? threads
        .filter((row) => (itemTitle(row.contentMd) + ' ' + row.id).toLowerCase().includes(needle))
        .sort((a, b) => (a.updated < b.updated ? 1 : -1))
        .slice(0, 8)
    : [];
  const pick = (picked: string) => {
    onPick(picked);
    setQuery('');
  };
  return (
    <div className="thread-search">
      <input
        id={id}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        autoComplete="off"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          if (matches[0]) pick(matches[0].id);
        }}
      />
      {needle ? (
        matches.length ? (
          <ul className="thread-matches" aria-label={`matching threads: ${label}`}>
            {matches.map((row) => (
              <li key={row.id}>
                <button type="button" className="link" onClick={() => pick(row.id)}>
                  {itemTitle(row.contentMd) || row.id}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <span className="hint">No published thread matches.</span>
        )
      ) : null}
    </div>
  );
}

/**
 * The Studio's own palette, reader included (Venkat, session 78): "Same as
 * public" (empty, the default) wears the public theme; any preset or the
 * custom palette may be chosen instead. Public pages are unaffected.
 */
export function StudioThemeField({ form, change }: { form: Settings; change: <K extends keyof Settings>(key: K, value: Settings[K]) => void }) {
  const ids = ['', 'auto', ...Object.keys(THEMES), ...(form.customTheme ? [CUSTOM_THEME_ID] : [])];
  const label = (id: string) =>
    id === '' ? 'Same as public' : id === 'auto' ? 'Auto' : id === CUSTOM_THEME_ID ? form.customThemeName || 'Custom' : THEMES[id]!.label;
  const colours = (id: string) => {
    const shown = id === '' ? form.theme : id;
    if (shown === 'auto') return { page: 'linear-gradient(90deg,#fafbfb 50%,#14191a 50%)', paper: 'transparent', ink: 'linear-gradient(90deg,#1b2426 50%,#e3e7e7 50%)' };
    if (shown === CUSTOM_THEME_ID && form.customTheme) return { page: form.customTheme.page, paper: form.customTheme.paper, ink: form.customTheme.ink };
    const t = THEMES[shown] ?? THEMES.paper!;
    return { page: t.page, paper: t.paper, ink: t.ink };
  };
  return (
    <div className="field">
      <span>Studio theme — this studio and its reader</span>
      <div className="theme-grid" role="radiogroup" aria-label="Studio theme">
        {ids.map((id) => {
          const c = colours(id);
          return (
            <label className="theme-opt" key={id || 'same'}>
              <input type="radio" name="studioTheme" value={id} checked={(form.studioTheme ?? '') === id} onChange={() => change('studioTheme', id)} />
              <span className="theme-swatch" style={{ background: c.page }}>
                <span className="sheet-mini" style={{ background: c.paper }}>
                  <span className="line" style={{ background: c.ink }} />
                  <span className="line short" style={{ background: c.ink, opacity: 0.55 }} />
                </span>
              </span>
              <span className="theme-name">{label(id)}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
