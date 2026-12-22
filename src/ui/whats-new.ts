/*
 * What's new after an upgrade (session 82): the pure half. The setup
 * walk-through doubles as the post-upgrade cue. Each wizard setting carries the
 * release it joined the walk-through in, and each release may name a few
 * highlights that have no setting. The owner's setupSeenVersion is the newest
 * release they have finished or dismissed; whatever came after it is offered
 * once, as a banner and a walk-through of just the new steps.
 *
 * Adding a setting to the wizard? Tag it in SINCE with the release it ships in.
 * A feature worth a line without a setting goes in HIGHLIGHTS.
 */

/** The release each wizard setting joined the walk-through in. Untagged keys predate this (0.71.0 and earlier). */
export const SINCE: Record<string, string> = {
  defaultVisibility: '0.72.0',
  studioTheme: '0.72.0',
  changelogDisplay: '0.72.0',
  readerOrder: '0.72.0',
  readerMarkRead: '0.72.0',
  readerChangelogDisplay: '0.72.0',
  agenticTitle: '0.72.0',
  aiModelHelpers: '0.72.0',
  aiModelClassify: '0.72.0',
  changeCategoryInNote: '0.72.0',
  hopperFeeds: '0.72.0',
  quoteRefresh: '0.78.0',
  // The step after Review that opens Discover.
  read: '0.72.0',
};

/** Per release, newest first: what changed for the owner, in a line each. */
export const HIGHLIGHTS: { version: string; items: string[] }[] = [
  {
    version: '0.82.0',
    items: [
      'A clip now shows a frame from inside it before it plays, picked at upload, instead of a blank first frame.',
      'iPhone and iPad clips recorded in Most Compatible upload as they are. A file the studio cannot take now says why (HEVC, too big, not a kind it takes) instead of vanishing.',
    ],
  },
  {
    version: '0.81.0',
    items: [
      'Short video clips: upload an MP4 or WebM clip like an image, and it plays inline. Settings → General → video clips sets the largest clip (7 MB) and how many you keep (100).',
      'The thumbs on Reading entries are now "more like this" and "less like this": a private signal for your own reader, never sent.',
      'In the [[ and ![[ picker, a click checks a row; insert N puts every checked item in at once.',
    ],
  },
  {
    version: '0.80.0',
    items: [
      'Select a passage in a post in Reading, then press stub ↗: the stub opens quoting just that passage. With nothing selected it quotes the whole post, as before.',
      'A new blockquote button in the editor\'s tool row puts > before the selected lines: an ordinary quote, not a verified one. Press it again to take the quoting off.',
      'A reply to a post your blyg has not imported now links "in response to" to the post\'s page, not its data file.',
      'Excerpts across the studio (Agentic feed cards, in-response-to lines, search, the item list, signals) show posts as written: italics, strikes, superscripts, formulas and images, never the words a thread quotes from someone else.',
    ],
  },
  {
    version: '0.79.1',
    items: [
      'Text a model wrote stays marked as generated, and yours does not become marked, when you add, move or delete [TK] scopes around it. If you have published a post with more than one, check that the right text is marked.',
    ],
  },
  {
    version: '0.79.0',
    items: [
      'A reply now says what it answers: "in response to" leads its card and its full view in Reading, with the opening lines of that post when the reply quotes none of it.',
      'Every post in Reading opens in full from its ⋯ menu, however short.',
      'Quote refresh: the studio can re-bake stale quotes for you, a few threads a run, as ordinary republishes with a generated note. It is off on an upgraded blyg until you choose how often in Settings → Housekeeping; the Stale Refs tab shows how many quotes are waiting.',
      'Every quote a run re-bakes is flagged on the Stale Refs tab with its old and new words, so you (or an agent with the new owner:editorial scope) can rewrite around it.',
      'Threads blocked by a withdrawn or changed source are shown as editorial work, each with its reason and three standard actions: replace the quote with a notice, mark for editing, or withdraw.',
      'Bylines are now stored with each version, so changing your name in Settings no longer rewrites what you published before.',
      'Updates is now Stale Refs. Refresh All tells you what it will do and asks first, and every row has its own refresh, which either does it or tells you it needs your judgment.',
    ],
  },
  {
    version: '0.78.0',
    items: [
      'The editor\'s Aa button opens a row of formatting: bold, italic, link, strike, superscript, subscript, highlight, task lists, tables and image size.',
      'New in markdown: x^2^, H~2~O, ==highlight==, task lists (- [ ] and - [x]) and image sizes ({width=33%} after an image).',
      'Discard draft and discard changes now sit beside save draft, not only in the ⋯ menu.',
      'Link previews carry more of your text. In Settings you can stop posts with no image from using your avatar, and list your blogroll by name in the links section.',
      'Large photos are resized in your browser before they upload.',
      'A drafted change note now starts with typo, minor or major, even without a change classifier.',
      'Subscribing to a blyg you already follow at another address is refused, and existing pairs are flagged.',
      'Unsubscribing now moves a source to a trash at the end of Sources for 30 days, keeping your hopper picks, thumbs and read marks. Restore it, or subscribe again, to get them back.',
    ],
  },
  {
    version: '0.77.0',
    items: [
      'The Updates tab loads quickly again and opens with counts of your quotes by status, then the threads that need editing before they can be republished, then the ones that are simply stale.',
    ],
  },
  {
    version: '0.76.0',
    items: [
      'A fenced block labelled with a type (like `claim`) holding one JSON object now shows as a card on your public pages.',
    ],
  },
  {
    version: '0.75.0',
    items: [
      "The built-in digest adds mentions from blygs you don't follow, and newly active blygs to discover, found once a day.",
    ],
  },
  {
    version: '0.74.0',
    items: [
      'The Agentic feed can write itself: choose the built-in digest in Settings → AI, hourly, daily or weekly.',
    ],
  },
  {
    version: '0.72.0',
    items: [
      'Notebook mode: a blyg can be private by default, and an item goes public only when you say so.',
      'Each item’s history lists its private versions, p1, p2, …',
      'Discover shows who writes each blyg.',
      'Setup now covers your mode, your reader, and the newer look and AI settings.',
    ],
  },
];

const parts = (version: string) => version.split('.').map((part) => Number.parseInt(part, 10) || 0);

/** Negative when a is older than b. A blank version is older than every release. */
export function compareVersions(a: string, b: string): number {
  if (!a || !b) return a ? 1 : b ? -1 : 0;
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

export interface WhatsNew {
  /** Wizard keys (and `read`) added after the seen release. */
  keys: string[];
  /** Highlights of the releases after it, newest first. */
  highlights: { version: string; items: string[] }[];
  /** What setupSeenVersion becomes once this has been shown: never backwards. */
  latest: string;
}

/**
 * What is new since `seen`. A blank `seen` means setup has never finished:
 * the whole walk-through is due, which is not a what's-new, so nothing is
 * returned here. `running` is the studio's own version, so the marker never
 * sits behind the release that showed it.
 */
export function whatsNew(seen: string, running: string, since = SINCE, highlights = HIGHLIGHTS): WhatsNew {
  const versions = [running, ...Object.values(since), ...highlights.map((h) => h.version)];
  const latest = versions.reduce((a, b) => (compareVersions(a, b) >= 0 ? a : b), seen);
  if (!seen) return { keys: [], highlights: [], latest };
  return {
    keys: Object.keys(since).filter((key) => compareVersions(since[key]!, seen) > 0),
    highlights: highlights.filter((h) => compareVersions(h.version, seen) > 0),
    latest,
  };
}
