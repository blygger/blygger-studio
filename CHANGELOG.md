# Changelog — Blygger Studio

Client releases, newest first. **The client version is not the protocol version**
(README § Versioning): an entry here says what this program does, and names the
protocol version it implements rather than changing it. Protocol versions are
released separately, as `/spec/{version}/` documents in
[`blygger-spec`](https://github.com/blygger/blygger-spec).

Every entry states **Migrations** explicitly, because that is the one line an
operator needs before deciding how careful an upgrade has to be. Upgrade
instructions are in the README under
[Releases and upgrading](README.md#releases-and-upgrading).

This file starts at 0.4.1, the first tagged release. Everything before it is in
the [program devlog](https://github.com/blygger/blygger-spec/blob/main/DEVLOG.md) —
sessions 1–26, which is where the client's history lives because the client did
not have its own repo until session 26.

---

## 0.88.2 — Expanded Compose cards resolve their links

- **An expanded card on Compose shows links and quotes resolved** (PR 277,
  Nathan Grouns; studio#275, ROADMAP row 212). The expanded card rendered its
  Markdown in the browser, so `[[id]]` links and `![[id]]` quotes showed as
  raw brackets (every Agentic feed draft does this) until the full editor's
  preview. Expanding a card that has references now asks the server's
  preview, as the collapsed row already did for a draft that is only
  references; a preview is dropped as soon as the text changes.

**Migrations:** none.

## 0.88.1 — The app-access page fits a phone

- **The "Allow …?" page an app sends you to has margins** (PR 276, Jenna
  Dixon, found signing in from Blyglet on an iPhone). Its text ran to both
  edges of a phone; it now sits in the login page's card, a little wider for
  its list of permissions, and long addresses wrap instead of widening the
  page.
- **Plainer words about the app's name.** "This client name is
  self-asserted." now reads "Studio can't verify this app's name. Allow it
  only if you just started signing in from that app." The return address
  still follows, unchanged. No change to the OAuth flow.

**Migrations:** none.

## 0.88.0 — Video posts unfurl with their video; the reader's actions end the full view too

- **A video post's link preview shows the video** (session 110). An item with
  no image of its own used the blyg's avatar as its `og:image`, so a post
  carrying a clip unfurled with the author's face. Its preview image is now,
  in order: the item's first image; else a clip's poster frame (the still
  picked at upload, served beside the clip with its visibility); else the
  thumbnail of a YouTube link the page shows as a player (a paragraph that is
  only the link, the same rule the page script uses); else the avatar, as
  before. A poster or thumbnail is a large card. The reader's browser still
  loads nothing from YouTube until play: only an unfurler fetches the
  thumbnail named in the preview tag.
- **The full view's action row is at the bottom as well as the top.** Session
  87 moved it to the top, where a long body no longer pushed it a scroll
  away; now it also ends the item, for the reader who has just finished it.
  Both rows act on the same entry.

**Migrations:** none.

## 0.87.0 — Merge-in

**Merge one item into another** (spec 0.4 §16.17, decision #127). A pinned
version of an item can now be merged into one of your own items, and the
absorbed item can then be withdrawn with a pointer to where its words went.

- **merge** in the reading ⋯ menu (just below fork) and beside fork on a
  pinned version in the editor's history: choose the version, then the item to
  merge it into.
- **merge from…** in the editor's ⋯ menu: choose the item to merge in, then its
  version.
- A merge needs a pinned version. For your own item whose latest version is
  not pinned, the page offers **pin and merge** and says that the pin is
  permanent. For an item you read, only versions its author has pinned are
  offered.
- The pinned text is added **at the bottom** of the target's working copy,
  copied the way a fork copies it: quotes become attributed blockquotes, and
  generated passages stay disclosed. The editor shows "merging …" until you
  publish. Discarding your changes cancels the merge.
- Publishing records `merged_from` on that version's changelog entry, naming
  the merged pinned versions. Once written, it never changes.
- After that publish, the editor offers to **withdraw** each merged item of
  your own, with `merged_into` on its endcap pointing at the new version. Its
  pinned versions stay fetchable. A withdrawal's pointer is refused unless the
  named version names the item, and republishing the item drops it.
- A withdrawn item's public page, and its Reading entry, say **Merged into …**
  only when the absorbing item agrees in its own changelog and is not itself
  withdrawn. The same holds for items you read, through your copy of the
  absorbing item.
- A merge across blygs sends a mention. The receiver verifies it as `merge`
  only if every version it names is pinned there, and files it as a notice,
  never as a response.

New route `POST /items/{id}/merge`; `withdrawItem` accepts `mergedInto`;
items carry `mergePending`, versions `mergedFrom` and `mergedInto`, reading
entries `mergedInto`; the mention relation `merge`. Oracles
`merge-in` and `merge-mention` own the new code.

Private contract 7.11.0, SDK 0.37.0.
**Migrations:** 0076 (`items.merge_pending_json`, `versions.merged_from_json`,
`versions.merged_into_json`, `imported_items.merged_into_json`).

## 0.86.0 — Hono 5

**The Studio runs on Hono 5** (#261), the web framework under every route:
public pages, the owner API, OAuth and MCP. Behaviour is meant to be
unchanged. Hono 5 is ESM only, drops its bundled runtime adapters (the Studio
used none) and tightens several behaviours: absent query keys are typed as
missing, `c.json()` refuses values that are not JSON, wildcard routes match the
same way in every router, and the request body is cached from a single source.
The one code change is in the REST operation runner, which now keeps only the
query keys that are present. Node's minimum stays 22.24.0.

Contract unchanged (7.10.0); SDK unchanged.
**Migrations:** none.

## 0.85.0 — The site avatar is the favicon; dependency updates

**Public pages use the site avatar as their favicon** (PR #255, Craig
Parravicini). When the blyg has an avatar set in Settings, every public page
links it as `<link rel="icon">`, so a browser tab or bookmark shows the blyg's
own picture instead of a generic icon. Nothing changes when no avatar is set.

**Dependency updates** (PR #260, split from Renovate's #241): the minor and
patch releases of better-auth and its OAuth provider (1.7.31), the
TanStack libraries, markdown-it 15.1.1, temml 0.14.1, @base-ui/react 1.10.0,
the MCP SDK 2.6.0, wrangler 4.176.0, Playwright 1.66.1 and its CI image, and
about fifteen more. temml 0.14.1 now draws `\overline` and `\underline` in
Core MathML itself; the published markup is the same as before apart from a
`class` on the element. The major upgrades (vitest 5, fast-check 5, hono 5,
Node 26 and others) are not in this release; their order is in studio#261.

Tests only: the mixed editor oracle now covers a newline typed inside a
selected code fence (PR #259).

Contract unchanged (7.10.0); SDK unchanged.
**Migrations:** none.

## 0.84.0 — OAuth grants last while they are used

**A grant ends after 90 days without a refresh, not at a fixed deadline**
(studio#245, PR #250, Kyle Mathews). Before, every OAuth grant ended 30 days
after the owner's Studio sign-in, even when its client refreshed every day, so
agents such as a coauthor lost access on a date and needed a fresh sign-in.
Now a grant with `offline_access` lasts while its client keeps refreshing it,
and ends after 90 days without a refresh, on revoke or revoke-all, or when
`COOKIE_SECRET` changes. Each refresh moves the grant's listed end to 90 days
later. The owner's own Studio session stays at 30 days, and manual tokens keep
their fixed 30-day end. Client access shows when an offline grant was last
renewed.

**Edges the open-ended lifetime exposed.** A rotated refresh token that comes
back ends its grant at any age; a refresh token from before revoke-all or a
secret rotation is refused before the provider rotates it; an access token
works for its whole hour while its grant is live, even if the sign-in it was
issued during ends; a disabled or missing client is refused.

**Behaviour change for clients:** a refresh that drops `offline_access` from
its scope is now refused with `invalid_scope`, and the refresh token keeps
working. A refresh that sends no `scope`, or keeps `offline_access`, renews as
before. Token introspection and UserInfo still report an access token inactive
once the sign-in it was issued during ends. Details in `docs/client-access.md`.

Eight new and six changed oracle laws in `auth-lifecycle` and the OAuth
oracles. Contract unchanged (7.10.0); SDK unchanged.
**Migrations:** `0075_oauth_grant_idle` (lists each pre-upgrade grant until its
newest refresh token lapses). Apply it before deploying.

## 0.83.0 — Text generated elsewhere can name its sources

**An `impyrt` scope names what its text drew on** (studio#211, decision #125).
Text generated outside the studio was marked with `[TK]impyrt=…[/TK]`, but it
could not say which items or pages it used, so it published with `sources: []`
and the blygs it drew on were never told. Now the instruction slot takes source
names after the keyword and optional model:
`[TK]impyrt model ![[id]] [a page](https://…)=text[/TK]`, or the same before
`[=]`. The server resolves them on every save, by the order a directive uses,
and is the only writer of the record. A name keeps the version it was first
recorded at, so later saves don't move it. A new name resolves at its current
version, and a removed one is dropped. Web pages are recorded as named, not
fetched. At publish the recorded sources go into that scope's `generated[]`
entry, and each remote source's blyg gets a `source` mention, as for text the
studio generates. A scope that names nothing works as before.

**Private and missing names.** A caller who can see private items may name
one of their own: the record and the item take the private mark, so the item
publishes only privately. To any other caller, that name resolves to nothing,
the same as a missing id. A name that resolves to nothing never blocks a save:
the response lists it in `unresolvedSources`, with no reason given, and the
editor shows it under the draft.

Contract 7.10.0 (`unresolvedSources` on item create and edit responses), SDK
0.36.0. New oracles: `impyrt-grammar` (the slot's grammar) and
`impyrt-sources` (recording, versions, private and missing names, publish and
mentions). **Migrations:** none.

## 0.82.3 — A post is dated from its first publish; one kind control in the editor

**A post's date is the day it was first published** (studio#247, djinna). An
item's `created` was set when its draft was started and never moved, so a post
drafted on Monday and published on Wednesday showed Monday on its page, in
`dt-published` and in its item document, while it sorted by its publish time.
Now the first public version sets it to the publish time, and later versions
keep it. A first private version dates the item too, and going public later
dates it again from its first public appearance. Items published before this
release keep the date they have.

**The full editor switches fragment and thread with the composer's control**
(studio#212, patwater; Venkat, session 106). A never-published draft shows the
same worded fragment / thread toggle as the composer, above the toolbar. The
two-arrows button in the toolbar and the "make this a thread" entry in the ⋯
menu are gone.

**Migrations:** none. Contract and SDK unchanged.

## 0.82.2 — Clip settings edit freely; a refused upload leaves no draft; posters on iPad

**The clip size and count fields can be retyped** (Venkat, session 106). They
clamped on every keystroke, so deleting the only digit put 1 back (or 0 for the
count) and a new number could not be typed. A field now takes what is typed,
passes on any whole number in range at once, and clamps only when you leave it.

**A refused upload from an empty composer leaves nothing behind.** Attaching to
an empty composer saves a draft to attach to, and autosave stored the
"uploading…" placeholder while the file went up. When the server refused the
file (too big, on a slow iPad upload), the placeholder left the editor but
autosave never stores empty text, so the draft stayed, reading "uploading…". A
draft made only for a failed upload is now deleted; a draft with your own words
keeps them, without the placeholder.

**Clips from an iPad or iPhone get a poster.** Safari on iOS loads no frame of a
video until it plays, so choosing a still timed out and the clip went up without
one. The studio now starts a muted play to load the clip before choosing, and
gives each step 8 seconds instead of 4. Untested on a device when released.

**Migrations:** none. Contract and SDK unchanged.

## 0.82.1 — The update dot on more is a dot again

**The flag on the *more* tab drew as a brown blot** (Venkat, session 106). The
dot that says an update notice is waiting shared its class name, `flag`, with
the editorial queue's flag cards added in 0.78.0, so it took their padding and
borders and swelled to about 30 pixels over the tab's icon. It shows only while
an update notice is unacknowledged, which is why most blygs never saw it. The
dot now has its own class, and an end-to-end test measures it.

**Migrations:** none. Contract and SDK unchanged.

## 0.82.0 — Clips: a chosen still, iPhone and iPad .mov, and no silent refusals

**A clip shows a frame from inside it before it plays.** Phone clips often open
on black or a blur, and a player that has not played shows its first frame. At
upload the studio now looks a little way in (10%, 25% and half way), keeps the
frame with the most going on, and sends it beside the clip as a small JPEG. The
clip is stored as `media/{id}/{sha256}.p.mp4` and its poster at
`….p.jpg`, so the address itself says a poster exists: every rendering (the
page, the feed, previews, quotes, imports) names it with `poster=`, and the
poster is served to exactly the readers its clip is, with its cache lifetime.
Clips uploaded before this release play from their first frame, as before.
`POST /media` takes an optional `poster` file (a JPEG of at most 256 KB, video
only; REST multipart, not MCP).

**iPhone and iPad clips in Most Compatible go up.** They are H.264 in a
QuickTime `.mov`, which every browser plays served as MP4; the studio reads the
video track's codec from the file and sends such a clip renamed `.mp4`. HEVC
("High Efficiency") is still refused, now with the camera setting that avoids
it.

**Nothing you hand the studio vanishes.** A file it does not take (a PDF, an
HEIC photo, an HEVC clip, a clip over the size limit, any clip while clips are
off) used to be dropped from the picker, a paste or a drop with no word. Each
now gets a message naming the file and why. A clip over the limit is refused
before any of it is sent, instead of after the whole upload; an upload over the
Worker's body limit no longer says "request body exceeds byte limit". A paste
of text that happens to carry an unsupported file is still a text paste.

**Uploads take up to 50 MB, and the clip setting stops at that.** A media upload
(`POST {api}/media`) now has its own body limit, `MEDIA_BODY_LIMIT`, 50 MB by
default; every other write keeps `API_BODY_LIMIT` (8 MB), so the security budget
for JSON writes is unchanged. The clip size setting can go up to what one upload
carries, 49 MB at the default (room for the poster), and no further: Settings
refuses more, serves a larger stored value as the ceiling, and points bigger
videos at a video service. The default stays 7 MB, inside R2's free storage; the
new read-only `videoClipMbCeiling` on the settings resource reports the ceiling.
The notes under both fields explain the defaults (100 clips of 7 MB is about
700 MB of R2's free 10 GB, which a Cloudflare account's blygs share) and warn
that going higher can run past it. A 50 MB upload is near a Worker's 128 MB of
memory: a 48 MB clip went up in about 8 seconds on blyg.blygger.org and played
back by byte range.

**Pinning a version with clips says what it keeps forever.** A pin promises to
serve its version for good, clips included (spec §8 rule 4), so they can never be
deleted. The pin confirmation now says how many of this blyg's clips the version
carries and how much they weigh, read with a one-byte range request each, and
offers "don't pin" beside "pin with clips".

**Clips in one-line places are stills.** In the item list, search, the picker,
Reading excerpts and signals, a clip drew as a full player inside the row (in
the item list, inside its button). It is now a still the size an image is
there, and the row takes the click.

**Smaller fixes.** A 416 (a range past the end of a file) is `no-store`, not
cached for a year. A clip's fallback link text no longer becomes words of the
post: a post reading "test" with a clip was titled "test video" in the archive,
the feed and its social card; now "test" or "test [video]", as images show
"[image]". "the file is not an MP4 video" (was "a MP4"). The attach button says
image or video.

Private contract 7.9.0 (`poster` on `uploadMedia`, `videoClipMbCeiling` on settings), SDK 0.35.0. Migrations: none.

## 0.81.0 — Short video clips; more / less like this; pick several in the picker

**The blockquote button is a speech bubble.** Its icon was a bar beside lines,
which at phone size read as the list indent buttons next to it. Icon only; the
button does what it did. Migrations: none.

**More / less like this, not thumbs.** The thumbs on Reading entries read as a
like sent to the author; they were always a private signal for your own reader,
never on the wire. They are now trend arrows named "more like this" and "less
like this", and pressing one says so in a toast ("· private, never sent"). The
signals page, the More menu, Settings and the swipe label use the same words.
The stored data, routes and interaction kinds (`thumb_up`, `thumb_down`) are
unchanged. Migrations: none.

**Pick several items at once in the `[[` / `![[` picker.** A click or tap on a
row now checks it instead of inserting it; checks stay while you search again
or switch tabs, and **insert N** (in a tray at the bottom, on phones too) puts
them all in, in the order checked: links one per line, quotes one per line a
blank line apart so each is its own directive, sources in a [TK] instruction a
space apart on the line. Enter inserts the checked rows, or the highlighted
row when none is checked, so picking one from the keyboard is unchanged; with
a mouse or finger, one pick is now two taps. Migrations: none.

**Short video clips** (ROADMAP row 190). Upload an MP4 or WebM clip the way
you upload an image (the editor's image button, paste or drop); `![alt](clip.mp4)`
plays inline as `<video controls preload="metadata" playsinline>`, with a plain
link to the file inside for any reader that can't play it. The type is checked
from the file's bytes, and media is now served with byte ranges (206, 416,
`If-Range`), which Safari and iOS need to play video at all; a range goes
through the same draft and private checks as a whole download. A clip attached
but not placed in the text is appended as a player on its page and in the
feed, and never becomes the social card image. Two new settings (General →
video clips) set the limits: the largest clip, 7 MB by default, and the most
clips, 100 by default (0 turns uploads off). The defaults keep a blyg inside
R2's free tier; raise them if you pay for more, and raise the Worker's
`API_BODY_LIMIT` (8 MB by default) for clips over 7 MB, since no upload can be
larger. Receiving: a `<video>` in an imported post is now redrawn rather than
unwrapped: an https (or relative) source from the element or its first
`<source>`, an https poster, whole-number width and height, and always
controls, metadata-only preload and inline playback; no autoplay, loop or
muted survives. With no usable source it is unwrapped as before, leaving the
fallback link. `<audio>` is still unwrapped. A reversed range (`bytes=12-3`) is ignored and the whole file sent, as
RFC 9110 says. Also fixed: a media file whose
extension holds a digit (`.mp4`) was refused by the media route. Private
contract 7.8.0 (`videoClipMb`, `videoClipsMax` in settings), SDK 0.34.0.
Migrations: none.

**Not yet: iPhone `.mov`.** An iPhone records into QuickTime `.mov`, with the
video in HEVC (the camera's default, "High Efficiency") or H.264 ("Most
Compatible"). The studio refuses `.mov` for now: HEVC plays in Safari but only
on some hardware in Chrome and Firefox, and the studio does not transcode. Until
then, convert the clip first. On a Mac, an H.264 clip needs only a new
container: `ffmpeg -i clip.mov -c copy clip.mp4`. An HEVC clip needs re-encoding
(`ffmpeg -i clip.mov -c:v libx264 -c:a aac clip.mp4`, or QuickTime Player's
Export). Uploading from iPhone Safari may already work if iOS converts the clip
for the page; that is untested. Three options are open (ROADMAP row 201):
accept H.264 `.mov` and store it as MP4, refusing HEVC with directions; accept
HEVC as well, served as recorded, so that only some browsers play it; or
convert in the uploader's browser before upload.

## 0.80.0 — Quote a passage from Reading; a blockquote button; reply links go to pages

**Select a passage, then stub.** In Reading, on a card or in the full view,
select text in a post and press **stub ↗**: the stub opens quoting just that
passage, as `>` lines under `![[id]]`. With nothing selected it quotes the whole
post, as before. The server checks the passage against the snapshot publish
will check; if it can't be matched (a selection across a formula, or one that
spans more than the post's text), the stub opens on the whole post with a note
to choose the passage in the stub editor. This brings back what 0.31.0 took out,
without its pill or menu row: the stub button reads the selection. The stub
editor's own passage choosing is unchanged.

**Blockquote button.** The editor's tool row has a blockquote button beside the
code-block button. It puts `> ` before each selected line, or the caret's line,
and pressed on lines that are all quoted it takes one level off. This is an
ordinary quote, not a verified quote of an item: the button always leaves a
blank line above the quote, so `>` lines can't attach to a `![[id]]` line above
as a partial transclusion, and one below, so the next paragraph doesn't run
into the quote. Refused inside a code block.

**"In response to" links a page, not JSON.** A stub published for a post the
node doesn't import (made through the API, or published before the next poll
brought the post in) froze its citation link as the target's item document, so
public pages sent readers to raw JSON. Seen on two blygs on 2026-12-12. When a
stub names another blyg's item the node doesn't hold, the studio now reads that
item's document once, in the background, and keeps its `page`; publish freezes
the page into the citation. Already-published stubs keep their frozen citation
on the wire (§5.9; pinned files never change), but this node's own HTML pages
show the page once it is known.

**Studio views render posts as written** (Jenna; Venkat). Wherever the studio
showed a post's opening words, it flattened HTML to plain text and cut it at a
character count: "Specs are for ~~insects~~ agents" read as "insects agents",
10^6^ as 106, a formula printed twice, images vanished (an image-only post was
"untitled"), and a thread's quoted block read as the poster's own words. None
of those views had a reason to be plain text. They now render the post's own
words as HTML, formatting, formulas and images included, clipped by height
with CSS like a Reading card:
- **Agentic feed cards**, the built-in digest's Happening conversations
  included: the excerpt, and a headline (when the assistant wrote none) from
  the first block of the poster's own words. A post that only quotes reads
  "quoting {source}".
- **Reading:** "in response to" excerpts (held, and read live from an unheld
  target's blyg), and entry titles, which keep a heading's formatting.
- **Search results and the `[[` picker**, searched words still marked.
- **The compose page's list of your items**, the **"draws on"** line under a
  generation scope, the **Signals** page, and the **peek** page's heading.

Blocks quoted from other items are left out of excerpts everywhere: they are
someone else's words. A post that is nothing but a quote keeps its quote.

Plain text stays only where the destination is plain text: derived feed and
page titles, meta descriptions, hopper feeds, the citation caption frozen into a
published `stub_of`, the share sheet's text, and the browsing trail's stored
labels. There, struck text, superscripts, subscripts, formulas and images stay
visible as `~~…~~`, `^…^`, `~…~`, `$…$` and `[image: alt]`; pure emphasis is
dropped. The quote-refresh flags' before-and-after diff compares text, as a diff
should. Comparisons and partial-quote checks read plain text, unchanged.

API (contract 7.7.0, SDK 0.33.0): `excerptHtml` beside `excerpt` on search
items, `InResponseTo` and scope sources; `labelHtml` beside `label` on
interactions and thumbs. Each is the item's own words as HTML from sanitized or
locally rendered content, clipped with every element closed. The plain fields
are unchanged.

**Generation records after a restore** (0.79.1 regression). Restoring a
version whose only scope carried no record, then saving text with no scopes,
left the restored empty slot in the working copy's records, so the owner API
showed `provenance: [null]` for a draft with no scopes. Nothing wrong was
published. A readable save now clears empty slots; an unreadable one still
moves nothing. Found by the `item-lifecycle` oracle's random seeds, and now
one of its constructed histories.

**Migrations:** `0074_remote_pages` (a studio-private table of learned pages;
derived, so backups leave it out). Private contract 7.7.0, SDK 0.33.0.


## 0.79.1 — Generated text stays marked when scopes move

**A publish could mark the wrong words as generated** (#226, Aneesh Sathe). The
studio remembered which `[TK]` scopes a model had written by their position, and
nothing updated that when scopes moved. Typing, importing, deleting or moving a
scope above a generated one could publish the author's own words as
AI-generated and the model's words with no disclosure. Generating a second
scope above the first lost the first one's record for good, its sources
included.

A record now follows its scope by what the scope says: its instruction and its
output. Rewording generated text keeps it disclosed. A scope that is cut, or
hidden while another is half-typed, keeps its record aside, so pasting or
undoing brings the disclosure back. A scope replaced whole, instruction and
output both, is a new scope with no record. Emptying a scope's output sets its
record aside the same way, until those words come back.

**If you have published a post with more than one `[TK]` scope**, check that
the right text is marked. This release cannot recover a record that was already
overwritten: discard to the published version, or regenerate, or mark the text
with `[TK]impyrt=…[/TK]`.

A stored record that cannot be read is set aside, and the scopes are read by
position, instead of blocking every later save of that post.

Oracle: `tk-provenance`.

**Migrations:** `0073_tk_records` (one new column on `items`; no data change).
Contract and SDK unchanged.

## 0.79.0 — Stale Refs and quote refresh, and replies that say what they answer

**In response to** (ROADMAP row 183). A stub (spec §10.6) names the one item
it answers, and may quote none of it, so a one-line reply read in Reading
looked like a non sequitur. Its card and its full view now lead with
"↩ in response to …": the target's heading, or a quoted excerpt, when this node
holds a copy (another subscription's item, or one of yours), and otherwise its
id and blyg, opening on the peek page, read from its own origin. A reply to a
web page names the page. **A reply that quotes nothing** also shows the opening
of what it answers, about two lines: from this node's copy when it holds one,
otherwise read from the target's own blyg when the card shows (one item,
nothing stored). Some clients write stubs with no quote by default. A reply
that quotes its target (a transclusion of it, or any blockquote) keeps just
the link. Reading entries carry the target as `inResponseTo`, with `quoted`
and `excerpt`.

**Every entry has a full view.** The ⋯ sheet's first row is **open**, for a
short post as for a long one; the byline date still opens it too.


**Quote refresh** (ROADMAP row 170; blygger-spec `docs/quote-refresh-plan.md`
§3, §9; decision #121). A housekeeping daemon re-bakes stale quotes: each run
takes the public threads oldest live version first and republishes up to the
per-run limit (default 25), each as an ordinary refresh with the generated note
"Quotes refreshed: k". It never republishes a thread with unpublished edits or
a blocked quote, and it holds back a thread that would send one origin more
than 20 mentions in a run: one mention per item quoted, however often the
thread quotes it. Each publication is planned once: if an import moves between
the plan and the publish, the run plans that thread again, so the cap, the
counts and the flags describe what was published. A withdrawn source whose
retained version lacks the quoted passage blocks the thread rather than failing
its publish. Settings → Housekeeping: *How often* (Run now only, hourly, every 6
hours, daily at 07:00, Mondays at 07:00, in the owner's timezone; when the
clocks go back, a run due in the repeated hour runs once) and *Re-bakes per
run*. **New installs start daily** (setup lists it
among what it turns on); **an upgraded node starts on Run now only** until the
owner chooses, and the what's-new walk-through asks. Database-only: the
importer keeps imports current, so a run never probes an origin.
Each run records its **largest gap** between two consecutive publishes
(`largestGapMs`, shown in the run list). Runs publish about a second apart, and
readers count gaps of up to 15 s as one batch. The gap is a guided target, measured but
not enforced (blygger-spec RFC-9).

**The editorial queue** (§9.4). Every quote a run re-bakes leaves a flag with
its text before and after, read from the two published versions, each quote
of a source with its own passage (not judged yet: the decision model is the
next step); every thread a run finds blocked goes on the editing backlog, at most
once, and comes off by itself when the thread publishes or is withdrawn.
Blocked quotes are named by class (source withdrawn, source gone, quoted
passage removed, ambiguous source) and shown in the warn colour as editorial
work, never as a failure. Three standard actions: **replace with a notice**
(each blocked quote becomes one generated line saying a quotation stood there
and why; the quoted words are dropped), **mark for editing**, and **withdraw**
(one thread at a time). A notice replaces only the quote that is blocked:
another passage quoted from the same source stays, and so do earlier notices;
inside generated text the notice is plain words. It reads a quote as publish
does, with comments to self removed first, so a note between a quote and its
passage cannot leave the passage behind; the note is kept after the notice. It
is refused if the thread was saved after it was read, puts the working copy
back if its publish fails (unless a save has landed since), and is refused to an agent that cannot see a private working copy. Notices and
marks work in bulk, one result per thread in the order given, a withdrawn
thread in the selection included. Withdrawing from the queue tells quoted
origins, as an ordinary withdrawal does.

**Stale Refs** (was *Updates*; ROADMAP row 184, plan §8.4). The tab is renamed
for what it lists: quotes whose sources changed after you published. It adds
quote refresh (schedule, Run now, the last 30 runs), the flags with a word
diff, and per-row and bulk actions on blocked threads. **Refresh All** first
says what it will do (threads ready, the stale quotes they re-bake, threads
that need your judgment, threads with unpublished edits left alone) and that
it may take a while, and asks; then it runs once with no per-run limit, under
the same per-blyg mention cap. **Every row has its own refresh**: it
republishes that thread and says so, or says it needs your judgment (a blocked
quote moves the thread to your queue; unpublished edits leave it alone). The
latest outcome stays at the top of the page. The address stays `/updates`.

**API**: `POST /quote-refresh/run` (optional body `{all}` for Refresh All, `{threads}` for one row),
`GET /quote-refresh/runs`, `GET /editorial-queue`,
`POST /editorial-queue/{id}/dismiss`, `POST /editorial-queue/actions`; settings
`quoteRefresh` and `quoteRefreshLimit`; a new scope **`owner:editorial`** for an
agent that works the queue without `owner:manage` (`docs/client-access.md`). A
blocked thread's refresh 409 names each quote's `class`.

**Stored bylines** (multi-author M1, blygger-spec `docs/multi-author-plan.md`
§4): each version keeps the `author` it was published with, so a settings
change no longer rewrites the byline of published or pinned documents.
Versions published before this release are served as before.

Oracles: `refresh-run`, `refresh-schedule` (with the Worker's scheduled entry
point), `blocker-notice`, `editorial-queue`, and editorial action bodies in the
REST and MCP permission suites; extended after Kyle Mathews's review.

**The login and consent pages name the blyg.** The login page's heading is the
blyg's title, with its address and "studio sign-in" beneath, and a line saying a
client is asking for access when one is; the consent page says which blyg the
grant is on. Both tab titles name the blyg. An owner with several blygs could not
tell which one was asking (Venkat).

**The AI-generated box on public pages lays out again** (ROADMAP row 187). Under
"Drew on" each source is its own `<dd>`, and in a two-column grid the second one
fell into the label column, so long source names widened the labels and squeezed
every value to one character per line. Labels and values now keep their
columns. Checked in Chromium on the reported page at 1280 and 390 pixels.

**Upgrade requirement.** Install Node.js 22.24.0 or newer before upgrading
Studio or installing the SDK.

**Dependency updates.** Renovate groups routine upgrades into one pull request
and limits automatic updates to Saturdays from midnight to 6 a.m. Pacific.
OSV adds security alerts for direct dependencies.

**Markdown links.** Republishing can drop autolinks for bare hosts with ports
or shorten autolink destinations at Unicode punctuation. Include the URL scheme
for a host with a port. Use explicit Markdown links for URLs that contain
Unicode punctuation.

**Migrations:** `0071_stored_bylines` (`versions.author_json`,
`private_versions.author_json`, `items.author_id`), `0072_quote_refresh`
(`quote_refresh_runs`, `editorial_queue`). Private contract 7.6.0
(`ReadingEntry.inResponseTo`, the quote-refresh and editorial-queue operations,
scope `owner:editorial`), SDK 0.32.0.

## 0.78.2 — OAuth approval after signing in again

**Approving a client after signing in to the studio again could fail** (#231,
Kyle Mathews). Three faults in the hand-over from the studio's password sign-in
to the OAuth provider:

- **A new grant could take an old deadline.** A provider session left over from
  an earlier sign-in dated the new grant from that sign-in. Once that deadline
  passed, the owner approved access in the browser and the client still failed
  to exchange its code. New grants now run 30 days from the current password
  sign-in; grants made earlier keep their own deadlines.
- **A remembered approval could be missed.** One sign-in read the clock twice,
  for the studio cookie and the provider session; when the two readings fell in
  different seconds, the next request did not find the approval just saved.
  Both now use one sign-in time.
- **Two approval tabs could not both finish.** Tabs that sent the same earlier
  provider cookie before either response arrived now share one replacement
  session, chosen in one D1 write, and each keeps its own approval and code. A
  candidate session whose write did not save is removed; a retry reuses one
  that did.

Oracles: `auth-lifecycle-renewed-owner`, `oauth-validation-reauthentication`
and `oauth-flow` (24 two-tab histories); see `docs/auth-oracles.md` § Renewed
Studio sign-in.

**CI: the Check time budget no longer counts runner queues** (#229). The
`ci-time-budget` job measured Check from the run's creation, so Checks that
started together (a Renovate batch, a merge and a follow-up push) queued for
runners and failed the 22-minute budget with every test green. It now sums job
run times along the slowest `needs` chain, read from the workflow files, and
leaves queue time out: PR 227's 27m 56s contended run measures 13m 45s, its
rerun alone 15m 00s. The script refuses what it cannot measure, such as a lane
no run job matches, so a renamed job fails the step instead of counting as
zero, and every failure is an `::error::` annotation. CI only.

**Migrations:** none. Contract and SDK unchanged.

## 0.78.1 — OAuth from another site while signed in

**A signed-in owner sent to authorize by a client on another site got a 500.**
Every OAuth client hands the owner over by a navigation from its own site, so
the browser marks the request `Sec-Fetch-Site: cross-site`, and the owner
bridge refuses cross-site requests by design (`docs/auth-security-evaluation.md`
I02). Signed-out owners never saw it, because the login page's same-origin POST
is what bridges. Now a cross-site arrival is sent, with no cookies, to the
provider's signed login continuation: the owner types the password and reaches
consent. I02 is unchanged, and the grant's 30 days start at that fresh sign-in.
The same holds for an arrival carrying an `Origin` other than the studio's own,
`null` included. Found by the coauthor agent's first grant on a live node.

**Behaviour change: a recent grant no longer skips the password from another
site.** A cross-site arrival that carried a live better-auth session (left by
any grant the owner approved recently) used to reach consent with no password,
because the bridge accepted that session before the I02 check applied. It now
asks for the password like any other cross-site arrival (Kyle Mathews' review).

**Also in this release: CI and the Reading ranking fence** (Kyle Mathews' #223).
The full shelf and Reading mutation campaigns left the required Check and run
on demand (`npm run test:oracles:shelf`, `test:oracles:reader`), and Check
enforces a 22-minute wall-clock budget. Its migration resets the Reading
ranking's fence when a Worker is replaced mid-publication, so no stale
positions or cursors survive an upgrade.

**Migrations:** `0069_reader_publication_fence` (data only: advances
`reading_order_state`'s input fence and bumps the Reading revision; no schema
change). Contract and SDK unchanged.

## 0.78.0 — Formatting, sized images, and better link previews

**More markdown** (ROADMAP row 179). `x^2^` is a superscript, `H~2~O` a
subscript (no spaces inside either, so a stray `~5` stays as typed) and
`==this==` is highlighted, from the markdown-it project's own plugins, pinned.
**Task lists**: an item that starts `[ ] ` or `[x] ` shows ☐ or ☑. The box is a
text glyph, not a checkbox, so it survives every sanitizer and reads as a box
in plain text and in other clients.

**Author-sized images** (spec 0.4 §16.10, decision #75, ROADMAP row 39,
studio#37): `![alt](url){width=33%}`, `{width=400}` or `{height=200}` right
after an image bakes `width`/`height` onto the `<img>`. Only those two keys, as
bare pixels or a percentage; anything else stays literal text. Stylesheets keep
`height: auto` for proportional scaling but let an author's lone height stand.

**The Aa row.** An *Aa* toggle at the end of the full editor's tool row opens a
second row: bold, italic, link, strike, superscript, subscript, highlight, task
list (add, tick, clear), table (a skeleton, or selected tab-separated lines
converted) and image size (small, medium, full). Each is a text edit, so undo
takes it back. The row's open state is remembered per device.

**Discard in plain view** (ROADMAP row 51, studio#56): *discard draft* or
*discard changes* sits beside *save draft* whenever the ⋯ menu offers it.

**Link previews** (ROADMAP row 180). `og:description` carries up to 1,000
characters of the author's own text, cut at a word; the meta description stays
at 200 for search. When an item's only preview image is the avatar, the card is
the small `summary`, never the large banner. New setting `socialAvatar` (on by
default): off, an item with no image of its own shares as a text card; the home
page and archive keep the avatar.

**Blogroll by name** (ROADMAP row 68): new setting `linksBlogroll` (off by
default) lists each blogroll entry as its own link in the links section,
independent of the OPML link.

**An AI-disclosed post keeps its heading** (ROADMAP row 85): a heading that
opens a generated block names the post in `[[id]]` links, cards and
`og:title`, instead of a quoted excerpt.

**Images resized before upload** (ROADMAP row 10). A JPEG, PNG or WebP over
2400 pixels on its longest side, or over the 5 MB limit, is drawn smaller in
the browser and encoded again (photos at quality 0.85, PNG kept lossless),
for editor uploads and the avatar. GIF and SVG go up untouched, and anything
the resize cannot improve goes up as it was. No dependency.

**Drafted change notes say how much changed** (ROADMAP row 87). On a node with
no change classifier model, a drafted note now starts with *typo*, *minor* or
*major*, judged by the classifier's own definitions (`minor: Clarified the
second paragraph.`). The *Start the change note with the label* setting turns
it off and now shows without a classifier.

**The same blyg under two addresses** (ROADMAP row 134). Subscribing to an
address whose archive holds items you already follow from another address (a
`workers.dev` host beside its custom domain) is refused, naming the existing
subscription. A daily check flags pairs already here as `same-blyg` in the
source's details; which to keep is yours.

**Orphan sweep** (ROADMAP row 147, studio#171). The daily tick removes imported
items, hopper memberships, signals and mentions left behind by subscriptions
deleted under earlier builds, a few subscriptions at a time.

**Owner cookie scoped to the mount** (ROADMAP row 165, studio#187 part 1). On
a mounted node `blyg_session` is now set with `Path={mount}` (`Path=/blyg` by
default), so a studio beside another app on one origin no longer sends its
owner cookie to that app. Root mounts keep `Path=/`. **Upgrade note:** the
`Path=/` cookie from earlier builds keeps working until it expires or you sign
out, which clears both; the deprecated host-root `/api` alias no longer sees
the new cookie, so a script calling it with a browser cookie should move to
`{mount}/api` or a bearer token.

**Unsubscribe trash** (ROADMAP row 182). Unsubscribing no longer deletes at
once: the source moves to a trash at the end of Sources for 30 days, like an
email trash, keeping your hopper picks, thumbs and read marks. *restore*, or
subscribing to the same source again, brings them back under the same
subscription and re-imports its items; *delete now* ends it early, and the
daily tick deletes what is older. New operations `listSubscriptionTrash`,
`restoreSubscription` and `purgeSubscriptionTrash`; `deleteSubscription` now
trashes. The trash is in backups.

**Migrations:** `0070_subscription_trash` (four new tables, nothing existing
changed; numbered after PR #223's `0069`). Private contract 7.5.0 (two
settings, three operations), SDK 0.31.0.

## 0.77.0 — The Updates page: counts, needs you, stale now

**The Updates tab is a page now** (ROADMAP row 170, step 2 of blygger-spec
`docs/quote-refresh-plan.md` §5). It opens with a line of counts: every quote
in a published thread's live version, by status (current, refreshable, on a
retained pin, passage removed, source gone). Then **needs you**: threads a
republish would fail on, each naming why. Then **stale now**: the threads a
refresh would re-bake, stalest first, as before. Run history and flags come
with the refresh daemon.

- `GET /freshness` also returns `summary` (`StaleSummary`): the totals, the
  count of each status, and `affected`, the list's length. It comes from the
  same candidate reports as `items`, so the two cannot disagree. Owned by the
  `stale-threads` oracle's laws "the summary counts the full scan" and "needs
  you and stale now partition the list".

**Migrations:** none. Private contract 7.4.0, SDK 0.30.0.

## 0.76.1 — The Updates tab loads again

**The Updates tab finds stale quotes in one query** (ROADMAP row 170, step 1 of
blygger-spec `docs/quote-refresh-plan.md`). The tab used to check every quote
of every published thread on each load: about 34 seconds on a blyg of 329
threads, long enough to fail. A query over each thread's stored quotes now
picks out the threads with a quote that would not re-bake at the version it
baked, and only those get the full check. The list, its order and every
report are unchanged; `threadFreshness` stays the authority on each thread.
Owned by the new `stale-threads` oracle, with nine authored controls
(`npm run test:oracles:stale`).

**Migrations:** none. Contract and SDK unchanged.

## 0.76.0 — Typed data blocks as cards

**Typed data blocks show as cards on public pages** (#213, miguelito4). A fenced
block whose label names a type and whose body is one JSON object, such as a
`claim` with a probability and a resolution date, is drawn as a card: the type
as its label, a headline, up to 12 rows of values, an optional https link, and
the block itself folded underneath. A block may steer the card with an optional
`display` object (`title`, `fields`, `link`). Nothing knows any particular type.
Presentation only: `content_html`, item JSON and `feed.xml` are unchanged, every
published version gets the card without a re-render, and with scripts off the
block stays a code block. Values are set as text, never HTML, and sizes are
capped.

- Code fences stay code: JSON, web, shell and about 120 common programming,
  config and markup languages are never drawn as cards, even when the body is
  a bare JSON object.
- Not yet in the studio's reader or the editor preview (ROADMAP row 174, with
  opting types in from Settings).

**Migrations:** none. Contract and SDK unchanged.

## 0.75.1 — Update only changed Reading positions

- Saved (the shelf) keeps private items in their places when a restricted token saves it, and the save's reply matches what was stored, even if an item turns private during the save. References to unsubscribed or unavailable items are dropped before positions are assigned (#214). The API documentation now states the 1,000-entry shelf ceiling.
- Complete Reading walks for long imported IDs with bounded continuations. Scalar lookups respect D1's parameter limit and keep repeated Agentic references from duplicating burst parts.

Reading updates only the saved positions that changed instead of replacing the
whole order (#190). A rebuild that keeps the same order writes only its receipt.
Dense positions remain, so an arrival at the front can still move the whole order.
Large removals and thread-part lookups split oversized identity bindings.

Held-import and private-history dependencies keep the saved order current. Lists
of interactions, thumbs, imported Reading, hoppers and hopper memberships, plus
search, use the revisions of the sources they return. Unrelated edits no longer
expire their continuations.

Cursors from earlier releases for these collections and search return
`400 invalid-input` after this upgrade because their source identity changed.
Discard those continuations and restart from the first page. Cursors are not
durable bookmarks across client upgrades.

The pinned oracle runner distinguishes permitted message wording and source
programs rejected by the configured TypeScript project from law kills. These
classifications preserve the API contract's existing freedoms.

**Migrations:** `0067_reader_held_inputs`, `0068_collection_revisions`. The latter
adds five collection revisions to `change_state`. Apply both after upstream's
`0066_met_origins`. Private contract 7.3.0 and SDK 0.29.0 are unchanged.

## 0.75.0 — The digest looks outside what you follow

**The built-in digest looks outside what you follow** (blygger-spec `docs/agentic-digest-plan.md` §8,
laws 3 and 4; ROADMAP 168). Two new sections:

- **Mentions from blygs you don't follow:** verified mentions of your posts received in the
  edition's window whose source you do not subscribe to, newest first, at most five.
- **Newly active blygs:** blygs you have met (listed on blygger.com, or quoted, linked, stubbed,
  forked or mentioning you in your reading) that you do not follow and that published an item in
  the last 14 days, most met first, at most five, each with its newest item to open and a
  Subscribe button. Found by a **daily discovery** (the 07:00 tick in your timezone, or
  Regenerate now) of at most 14 fetches: blygger.com's directory, then feeds; hourly editions
  reuse the day's result.

Any assistant's edition may now name two more entry kinds: `mention` (a verified receipt's id) and
`remote` (`{origin, id}` on a blyg the last discovery met). Neither carries content: a mention is
drawn from the stored receipt, a remote item is read live through /peek. Private contract 7.3.0.

**Migrations:** `0066_met_origins` (the last discovery's met blygs; derived, not in backups).

## 0.74.0 — The built-in Agentic digest

**The Agentic feed can write itself** (blygger-spec `docs/agentic-digest-plan.md`, ROADMAP
row 168). Settings → AI → *Who writes it* has three choices:

- **The built-in digest**: two sections, chosen by rule from what you follow, with no AI model
  involved. *Highlights* lists new items of at least 300 words of their own (not stubs or forks)
  from followed blygs outside Background, at most seven. *Happening conversations* lists linked
  sets of items with at least two authors and something new, at most five. It is written
  hourly, daily at 07:00 or on Mondays at 07:00 in your timezone. Its window follows the
  frequency: the day before for hourly and daily, the week before for weekly. An edition that
  would come out the same as the last one is not rewritten. *Regenerate now* on the tab writes
  one at any time (`POST /agentic/{feed}/regenerate`).
- **An external agent** (the default, so nothing changes on upgrade): a program writes the
  edition with a token, as before. Settings now says which scopes that token needs.
- **Off**: no Agentic feed, and optionally no tab in Reading.

**Migrations:** none. Private contract 7.2.0 (the `agenticDriver`, `agenticHidden` and
`agenticFrequency` settings; `regenerateAgentic`), SDK 0.28.0.

## 0.73.1 — The hopper lens lists drafts; private items can move to Background

**The hopper lens lists drafts** (Aneesh, studio#175; Venkat, studio#178 V9). A hopper is a
hopper view, so the reader's hopper lens now lists the owner's draft members, marked *draft*,
with their working copy as the editor previews it: comments to self left out, an ungenerated
`[TK]` scope shown as a placeholder. A draft has no page or version yet, so it has no link,
no stub, *copy link*, fork or Background action. The reader's other lenses, and the Agentic
edition, stay draft-free: drafts take a path of their own (`hopperEntries` in
`src/reading-data.ts`), so the first build's two faults, a 500 on an ungenerated scope and
drafts reaching the Agentic lens, cannot come back through the shared entry path. A token without `owner:private` still sees no tainted draft there.

**Fix: a private item can be moved to Background.** The reader shows the owner their private
items, but *Background* and *Foreground* on one answered 404: placement accepted only published
and withdrawn items. A caller who sees private may now place one; to a token without
`owner:private` it is still an unknown id.

**Migrations:** none. Private contract 7.1.0 (`draft` on an own reading entry), SDK 0.27.1.

## 0.73.0 — Private items need their own scope; [TK] can draw on the notebook; private taint

**Private items, the rest of Phase 0** (blygger-spec `docs/sealed-content-build-plan.md` §1,
0c–0e) **and the hopper fix** (studio#175). Private contract **7.0.0** (breaking for tokens:
private access moves to a new scope; client-written provenance removed). **Migrations:** `0064_search_private.sql`, `0065_private_taint.sql`.

- **`owner:private`, a new scope.** Private items and their private versions need it;
  `owner:read` does not imply it. **A token minted before this change loses private access
  until it is re-granted with the scope**; the owner's own session sees everything, as
  before. Without the scope a private item answers 404 on every `/items/{id}` route (the
  same answer as an unknown id), its media answers 404, and item lists, `/items/summary`,
  search, the reader's `own` and `private` sources, hopper memberships and hopper counts
  leave it out. Private publishing needs the scope too, whether asked for or the blyg's
  default.
- **[TK] on private sources (0c).** An own private item (its latest private version) can be
  a generation source for a caller that may see it. Output drawn from one is tainted (below):
  a public publish is refused while the mark is set; a private publish goes through.
- **Owner search (0d).** Compose search (`include=drafts`) finds private items' working
  copies, marked `private: true`. Migration 0064 recreates `search_source` to cover them
  and backfills. The `[[` picker does not offer private items yet.
- **Hoppers (studio#175).** The owner's hopper view lists the owner's own members, private
  ones included and marked. `getItem` returns `hoppers: [{id, name, public}]`. Raising a
  private item to public confirms in both modes and names the public hoppers it will join.
  Public hopper pages and feeds still show public members only.
- **Private taint.** [TK] output drawn from a private item sets a mark on the item that only
  the server writes (`items.private_taint`, migration 0065, which carries existing marks
  over). Hand-editing the [TK] markers away, raising or discarding the source, or
  regenerating from tainted input does not clear it; discarding the changes does. While it
  is set a public publish is refused with one answer, whatever became of the source. To a
  token without `owner:private`, a tainted draft is hidden like a private item, and a public
  item with tainted pending changes stays visible as its latest public version, with the
  working copy hidden (Venkat, 2026-11-24).
- **Provenance is the server's (breaking).** `provenance` is no longer accepted by item
  create or edit, over REST or MCP: a client could clear the private mark with it, or use a
  source list to probe whether an id was private. Mark text generated elsewhere with
  `[TK]impyrt=…[/TK]`.
- **Hidden is not gone.** `GET /capabilities` lists the access's granted `scopes`, and
  `docs/client-access.md` says a client must not take an item's absence for deletion
  unless its token holds `owner:private` (Aneesh, Burrow).
- **Review fixes (Kyle's oracle review of #178).** A delegated `getItem` batch is back to
  seven D1 calls, with visibility decided in the statement that reads the item. Every path
  that raises a private item asks first, names the public hoppers it is in now, and sends
  `visibility: "public"` explicitly. Compose search marks private hits. The Agentic feed,
  the shelf (hidden entries kept through a replace) and attachments respect the scope. A
  restricted hopper cursor expires when a member turns private. A hidden item answers
  exactly as an unknown one, in errors and diagnostics too. MCP challenges for
  `owner:private` before a publish the default makes private, for an item the token may see;
  a hidden one gets the unknown item's answer. The [TK] preview shows
  private sources to a caller that may see them, and the provider reads a private source
  as the reader shows it, without comments to self.
- **After the independent review (session 85).** The laws are now "For every" statements
  (blygger-spec plan §1 0f) with their own oracle, `test/private-scope.oracle.test.ts`,
  written before these fixes. A hidden item now answers exactly as an unknown id on every
  item operation (signals and read marks too), because the runner runs the handler on an
  id no item has rather than writing its own 404. Preview and publish say "unknown item"
  for a hidden item in the HTML as well as the diagnostics. A restricted hopper cursor
  expires only when a member's visibility changes, not on unrelated edits.
- **A hidden working copy stays hidden through writes (independent review, session 86).** A
  token without `owner:private` now acts on a public item with tainted pending changes as it
  sees it, its latest public version (Venkat):
  - an edit, generate, change-note draft or classification never returns or sends the hidden
    text;
  - a text edit replaces the hidden copy, and its mark and provenance with it;
  - a public publish discards the hidden copy first and publishes the public text, instead of
    answering that the item holds text from a private item;
  - edits that leave the text alone keep the owner's hidden copy.

  The browsing log no longer shows such a token steps that name a hidden item.
- **Agentic editions (Kyle's row 3).** An edition's composed draft thread is hidden like a
  tainted draft while it names a hidden own item (Venkat, session 85; a stopgap until
  agentic-feed-plan §3.1). The mark follows each composition, and an item that turns hidden
  later marks the drafts that name it (migration 0065's trigger). Only the Studio's own
  unedited draft is rewritten.
- **The Agentic feed needs `owner:private` (breaking for tokens).** An edition may name any
  own item, so `GET /agentic` and `GET /agentic/{feed}` need `owner:private` (as
  `listPrivateVersions` does) and `PUT /agentic/{feed}` needs `owner:manage` and
  `owner:private`. A token without the scope gets 403 and no longer sees the Agentic tools
  over MCP, instead of a filtered edition (Venkat, session 88). The owner's session is
  unchanged.
- **Avatar.** The avatar must name an existing medium the caller may see. A token without
  `owner:private` naming a private item's medium gets the unknown medium's answer, and a
  nonexistent id is now refused (400) for every caller, the owner included.
- **Extensions.** word-count's counts and spellcheck's proofread read items as the caller may
  see them: a hidden item is unknown, and a public item with tainted changes is counted and
  proofread as published.
- **Drafts in public hoppers.** Publishing a draft that is in a public hopper asks first and
  names the hopper. The reader's hopper lens still lists no drafts; showing them (Aneesh on
  studio#175) follows in a separate pull request.
- **Publish confirmations (Kyle's row 5).** A browser oracle,
  `test-browser/publish.oracle.test.ts`, presses every publish button for drafts and private
  items, in both modes, through hopper changes and slow or failed reads. The buttons are
  Compose's row, Quick Edit and the editor. It found five faults, all fixed:
  - A draft's publish sends its visibility explicitly. A default changed while the dialog is
    open can no longer turn it private.
  - In Notebook mode, a draft's row and Quick Edit no longer name public hoppers before adding
    a private version.
  - The row's button says *add version*.
  - The editor asks inside the publish action, so the button stays disabled while it reads the
    hoppers. A second press no longer opens a second dialog or publishes twice.
  - A failed read shows an error and publishes nothing (Venkat: refuse with an error).
- **Shelf ceiling (Venkat, session 85; contract).** `PUT /shelf` takes up to 1,000 entries (it was 50), and the stored shelf holds up to 1,000, a
  technical ceiling rather than a product cap (it was 50). A replace drops repeats first,
  keeping each entry's first position. For a token without `owner:private`, hidden entries
  keep their places, and anything past the ceiling comes off the end of that token's own list.

**Migrations:** `0064_search_private.sql`, `0065_private_taint.sql`. Private contract 7.0.0, SDK 0.27.0.

## 0.72.3 — Discard gives back what you published from; the full view leads with its actions; `superseded` at 3 minutes

**Discard changes gives back what you published from** (studio#184, Venkat). Publication strips each `[TK]` scope to its bare output, and discard copied that stripped text back. It lost the scopes and their instructions, and for any version with generated text it left "unpublished changes" showing for good. Each version now keeps the working copy it was published from, with its provenance (**migration** `0063_version_source.sql`), and discard restores both, clean. The source is stored only where it differs from the published text (scopes, comments to self), so an ordinary version costs nothing extra. A version published before 0063 gives back its published text: clean, unless that version disclosed generated text, because republishing the stripped text would drop the disclosure. Marking a selection that holds a TK scope as generated now asks, and offers to mark the text around it instead. Scopes don't nest, and whole-item marking is a separate construct still to be designed.

**The full view leads with its actions** (Venkat, session 87). Opening an entry with *more* put edit, stub, hopper, save and ⋯ below the whole body, a long scroll away. The bar, and the history it opens, now sit under the byline.

**`superseded` looks back 3 minutes, not 15** (Venkat, session 87, studio#183). At 15 it put unrelated posts a few minutes apart into Background, where, unlike a tangle's parts, they fold under nothing. **Migration** `0062_superseded_window.sql` recomputes the stored facts for the new window, so items the old one caught come back. Better cluster detection is a research item on #183.

**Migrations:** `0062_superseded_window.sql`, `0063_version_source.sql`. Private contract unchanged (6.4.0), SDK unchanged.

## 0.72.2 — The Studio stays inside D1's free tier; unquoted links verify

**Fix: an open Studio spent a free plan's D1 reads** (studio#180, fredcy). Since 0.65.0 the
Studio has refreshed with conditional reads, not the old `/changes` preflight. Reading's page
and its summary always run in full before the ETag check, because they can depend on the
mention index, which moves no counter. Each run read about 16,000 rows on a small node, and the
Studio polled every 15 seconds whenever its tab was visible. So a tab left open in front of an
awake screen used up the free tier's 5M rows a day in about two hours, and the public pages
returned 500 until midnight UTC. Two changes:
- Polling runs only while someone is using the Studio: the tab visible, its window focused,
  and some input in the last five minutes. Coming back (focus, a key, the pointer) reloads at
  once.
- Reading's page and summary poll every five minutes instead of every 15 seconds. New entries
  arrive only on the import cron, and your own actions still refresh Reading at once.

An idle Studio now costs nothing, and an hour of active reading costs about 190,000 rows
instead of 3.8M. Making Reading's reads cheap in their own right (the revision shortcut for
non-mention views, and the identity scan) is follow-up work on #180.
**New design rule** (Venkat): the Studio stays inside D1's free tier for a median blyg.

**Fix: an unquoted `href` failed Webmention verification** (studio#181, arubis).
`alternateJsonHref` read `href` only when it was quoted, so pages from Hugo's minifier
(`href=https://…`) failed §15.4 step 1, and the sender saw only the 202. One attribute reader
(`src/html-attr.ts`) now serves verification, endpoint discovery and peek. It reads double-quoted,
single-quoted and unquoted values, never matches `href` inside `data-href`, and decodes
`&amp;`. Peek also stops taking an oEmbed alternate (`application/json+oembed`) for the
item document.

**Migrations:** none. Private contract unchanged (6.4.0), SDK unchanged.

## 0.72.1 — Private items take their place in the reader

**Fix** (Venkat, session 85). In the pace-layered reader, private items stayed on top and
new items arrived below them. The order is ranked from each item's history, and the ranking
read only public history, so a private item never had a position, and an entry without one
sorts first. Private items are now ranked by their private versions, like any other own item,
and a new private version moves its item as a public version does. Nothing changes on the
public surface: the public feed's history does not read private versions.
**Migrations:** `0061_reader_order_private.sql` (the ranking's rebuild triggers also watch
private items and their versions; it marks the order for a rebuild, so it is right on the
first reader load after the upgrade). Private contract unchanged (6.4.0), SDK unchanged.

## 0.72.0 — Private items and Notebook mode; setup covers the newer settings; what's new after an upgrade

**Private items** (blygger-spec decision #94, `docs/sealed-content-build-plan.md` §1). An item
that has never gone public can be published privately: real versions, numbered p1, p2, …,
that appear on no public route. Raising it is an ordinary publish, and its first public
version is v1. A blyg can run in **Notebook mode**, private by default, beside the familiar
**Publish mode**. Owner-only: nothing private reaches the wire, and this is Phase 0 of the
sealed-content build (RFC-6). Private contract **6.4.0**, SDK **0.26.0**.

- **Private items** (blygger-spec `docs/sealed-content-build-plan.md` §1, 0a and 0b;
  decision #94). An item that has never gone public can be **published privately**:
  `POST /items/{id}/publish` with `visibility: "private"` keeps a private version
  (`privateVersion` in the response) and sets the status to `private`. No public route
  serves or lists it: every public route now asks one question, *served publicly*
  (status public or withdrawn), instead of refusing drafts. An ordinary publish raises it
  to public as **v1**; private notes and private versions never reach the changelog. A
  public item can't be made private (409); withdrawal stays its only exit. Publishing
  anything that names a private item by `[[id]]` or `![[id]]` is refused ("item is
  private"). Media that only private versions showed stays private. In the editor:
  *publish privately* in the ⋯ menu, a private item's button reads *publish publicly*.
  Private contract **6.4.0** (`status` gains `private`). New oracles
  `private-items-public-surface`, `private-items-raise-to-public`,
  `private-items-publish-block`; the media-visibility law now says media becomes public
  when it is published publicly. Migration `0059_private_versions.sql`.
- **A blyg can be a private notebook: Publish mode and Notebook mode.** Settings → *mode*:
  **Publish mode** (public by default, unchanged) or **Notebook mode** (private by default).
  In Notebook mode, a publish that names no `visibility` adds a
  private version to any item that has never been public, so a tool or agent makes an item
  public only by sending `visibility: "public"`; an item already public still publishes
  publicly. The editor shows one **add version** button with a private/public choice, and
  asks before making an item public. **Reading → my blyg** now lists private items too,
  marked private, at their latest private version (rendered for the owner only; `[[id]]`
  links that resolve are links, anything else stays as typed). Setting `defaultVisibility`;
  reading entries' `own.private`. New oracles `private-items-default-visibility` and
  `private-items-owner-reader`.
- **Private history.** An item's history panel lists its private versions as **p1, p2, …**
  with their notes, each viewable, apart from the public v1, v2, …; they stay listed after
  the item goes public, as studio history. `GET /items/{id}/private-versions` (owner read,
  newest first). Discarding an item that was never public removes its private versions with
  it. A private publish that races an edit or a public publish is refused (409) and adds
  nothing. Publishing a working copy that names a draft or withdrawn item is refused like
  one naming a private item (unchanged behaviour, now an oracle). New oracles
  `private-items-private-history` and `private-items-private-conflict`.
- **Notebook mode gets its own place to read.** In Notebook mode a **private** tab sits just
  above *compose*: the reader on the new `private` source, your private items only
  (`GET /reading?sub=private`; the summary's `counts.private`). A private item's editor links to
  its **reader view** where a public item links to its public page. Reader cards for private
  items are marked *private* and offer no public link or stub, which they wrongly did in the
  owner's reader before.
- **Setup covers the newer settings, and ends with blygs to read.** The walk-through gains a
  **Mode** step (Publish or Notebook mode) and a **Reading** step (reader order, when an
  entry counts as read, the reader's changelog display, the Agentic feed's name); *Look*
  gains the studio theme and the item pages' changelog display, *Writing and AI* the
  text-helpers model and the change classifier, *Others* collection feeds. A text-helpers
  model chosen in setup was not saved before; it is now. The links menu, front page and
  Background rules stay in Settings. After *Review* saves, a last step, **Read**, opens
  Discover. Discover now says **who writes each blyg** and which client publishes it, from
  blygger.com's `blygs.json` (`author`, `generatorUrl`; listings without them show as
  before).
- **What's new after an upgrade.** The setup walk-through doubles as the post-upgrade cue.
  Setting `setupSeenVersion` is the newest release whose setup you finished or dismissed;
  after an upgrade, a banner lists the new release's highlights once, and *review the new
  settings* walks only the steps with settings added since, each marked new
  (`/setup?new=1`). Nodes already past setup start at 0.71.0, so this release's additions
  are offered on upgrade. For release authors: `HIGHLIGHTS` and `SINCE` in
  `src/ui/whats-new.ts`. Migration `0060_setup_seen_version.sql`.

**Migrations:** `0059_private_versions.sql`, `0060_setup_seen_version.sql`.

## 0.71.0 — Quotes read lines as the spec defines them; Reading rebuilds less; editor formatting fixes; picker sources

**Text content is defined** (blygger-spec decision #118, spec 0.4 §2, twenty-third revision).
A quote's text is now read with a line break at the start **and** end tag of every block
element in §2's list (paragraphs, headings, list items and lists, definition lists,
blockquotes, `pre`, `div`, table parts including cells, figures, sectioning elements,
`details`, `summary`) and at every `br` and `hr`. In a tight nested list a parent item's
text and its first nested item are now two lines, as they always were in a loose one, so
a partial quote of both keeps the nesting in its bake. `selectionText`, `selectionLines`
and `plainTextFromHtml` share the one list. Live partial quotes were re-measured under the
rule before it shipped.

**Reading does less work** (Kyle Mathews, studio#172). Presentation-only changes no longer
rebuild reader positions; an expired or malformed continuation is refused before the order
is prepared; imported hopper changes are scoped to the members they touch; a delayed
rebuild cannot overwrite newer positions; an own pin expires the Reading cursors it
affects. See `docs/reader-derived-work-main-integration.md`. Fixes studio#169.

**Editor formatting fixes** (Kyle Mathews, studio#168): code blocks around text that holds
backticks, the hard-break button in and near code blocks and after paired backslashes,
Tab under long or oddly spaced list markers and over selections with children, Bold and
Italic over asterisk-only or whitespace-only lines, Formula on an existing display
formula, links ending in `?` after `#`, empty edits, selections ending inside an emoji,
read-only text. Status messages replace each other instead of stacking, and a failed save
always says so. Browser formatting oracles (18 files, 41 properties) check sequences of
writing actions.

**Picker sources** (studio#173). A new extension slot, `pickerSource`: an extension adds a
tab to the `[[` / `![[` picker and supplies only results; the Studio lists them, moves
through them with the picker's keyboard and inserts the one picked. See
`docs/extensions.md`.

**Fixes** (djinna, studio#167). The test suite no longer picks up AI keys from an
operator's `.dev.vars` (`vitest.config.ts` blanks all four), which made a self-updating
node's pre-deploy test run fail; and a failed changelog summary can no longer overwrite
one that became ready meanwhile.

**Migrations:** `0058_reader_work.sql`.

## 0.70.0 — [TK] reads the links you give it; Reading loads fast again; seen means read

**[TK] reads the links its author placed** (blygger-spec decision #117, spec 0.4 §16.16).
Before a scope is generated, every link in its instruction or anywhere in the draft is
read: web pages are fetched under the importer's outbound rules (up to 8, about 30,000
characters each), and `[[id]]` links, or URLs naming an item the node holds, come from the
local copy (up to 8). What was read goes to the model, web pages framed as untrusted
fetched text, and is disclosed: items as references, web pages as `{url, cited}` entries in
`generated[].sources`, which send no mention. If any link can't be read, generation stops
at a **checkpoint**: `POST /items/{id}/generate` answers `{ checkpoint: { read, total,
failed } }` and saves nothing, and the editor asks "n of m links could not be read,
generate anyway?" with the failures under Details; `proceed: true` generates without them.
The TK panel lists what each generation read and which entries will tell another blyg.
Code: `src/tk-hydrate.ts`, `runGenerateScope` in `src/tk-generate.ts`.

**Reading loads fast again.** Measured on a live node, a Reading load could sit blank for
4–8 s. (1) The pace-layered order (0.68.0) was rebuilt whenever the items, reading or
subscriptions counters moved, which every poll, autosave and read mark does; it now
rebuilds only when an input to the order changes (migration 0056). (2) The reading route
no longer waits for every list before drawing. (3) Imported items whose subscription no
longer exists (left by an old unsubscribe) sorted first under pace-layered and were then
dropped, so the first pages came back empty; the feed, summary and Raw queries now skip
them. Check for such rows with `SELECT count(*) FROM imported_items ii WHERE NOT EXISTS
(SELECT 1 FROM subscriptions s WHERE s.id = ii.subscription_id)`; they are safe to delete.

**Seen means read.** A new setting, **Count an entry as read** (Settings → reader order):
*when I see it* (the default: about a second fully on screen, short entries included,
marks sent in batches), *when I open it* (the old behaviour), or *only when I mark it*.
Every card's **date opens the entry's full view**. Read marks now move their own change
domain, `marks` (migration 0057), so marking while you scan no longer expires the
feed's page cursors. "retry reads" also reloads the page's lists.

**Migrations:** **0056** (`reading_order_state.inputs` and triggers that move it only on
the order's inputs), **0057** (`change_state.marks`; the read-state triggers move it
instead of `reading`). Apply them before deploying. Private contract **6.3.0**, SDK
**0.25.0**.

## 0.69.0 — Helpers and Catch up; the Agentic feed's foundations; spellcheck, a dictionary and claims; full-text search; quoted lists keep their bullets

**The Agentic feed's foundations** (blygger-spec `docs/agentic-feed-plan.md` §9, row 52):
`GET /agentic`, `GET`/`PUT /agentic/{feed}` (`expectedRevision`, the closed field set),
the digest tab, and each edition composed into a private draft thread. Scopes are
`owner:read`/`owner:manage` until the narrow ones are reviewed.

**Helpers** (blygger-spec `docs/helpers-plan.md`, row 143): `GET /helpers`, the catalogue.
**`catch-up`** (`POST /helpers/catch-up`, mechanical; after Burrow 0.23.0's Catch up):
an entry's ⋯ → *catch up* opens a sheet laying the conversation it carries out oldest
first, each card that post's own words. **`catch-up-summary`**
(`POST /helpers/catch-up-summary`, text): *summarize* in that sheet, a few sentences by the
new **text helpers** model (Settings → AI; blank uses the change-notes model), written once
per set of versions and kept, with its sources in the §5.9 reference shape. Custom sheets
may now use router links (the sheet host has the router's context).

**Background: other blygs' changes judged by the classifier** (blygger-spec
`docs/background-plan.md` §7.2, phase 4b's first half). Opt-in, under Settings → Background
→ *judge other blygs' changes too*, and only with a change classifier chosen in Settings →
AI. A new version the measured rules leave open is judged on the quarter-hour poll, ten at a
time, under the daily AI budget; *typo* or *minor* sends it to Background as a minor change,
*major* leaves it. Only the two texts are sent. Over the budget the
measured rules decide. The `minor` rule now covers your own and other blygs' minor changes. With
an optional **instruction** written beneath the toggle, the classifier also reads each version's
changelog note, and an entry whose note calls a large change minor stays in view with a chip
("note says minor · 35% changed"). With no instruction, notes are never sent. A second
toggle beneath the instruction turns that keep-in-view default off, so the classifier's label
alone decides.

**[TK] generation can write links** (Venkat, session 78). The model is now told how: a
web page as a markdown link, an item of the blyg as `[[id | text]]` with an id from your
instruction, its sources or the draft. A link to an item you supplied that resolves stays a
link, published and disclosed like any other; a link to an id the model invented is reduced
to its words, as before. A quote mid-sentence (`![[…]]`) is still taken out: quotes go on a
line of their own.

**A quote of list items keeps its bullets** (decision #114, spec §16.15, ROADMAP row 136).
A partial quote used to publish quoted list items as bare paragraphs, on every page that
showed it. Now a quoted line that is a list item in the quoted post publishes as one, in a
list like the original's: an ordered run starts at the source's number, and nesting is
kept where both lines are quoted. The structure comes from the quoted post, never from the
markers you type, so a list quoted as plain lines is still a list. The text is unchanged,
so the quote's check at publish is too. The importer keeps an `ol`'s `start`, and a fork
flattens quoted lists as markdown lists with their numbers.

**The reader draws generated text as the public pages do** (session 78): the tinted box and
the robot on every `[TK]` span the reader shows, your own items and other blygs' alike,
quoted ones included, under the same setting (*Highlight generated portions by default*).
Both surfaces now share one set of rules (`src/generated-style.ts`). Code inside a quote keeps
its background in the reader, and a code block's own code is no longer an inline chip.

**The studio may wear its own theme**: Settings → Appearance → *Studio theme*, "Same as public"
by default, or any preset or your custom palette. Public pages always wear the public theme.

**An entry's source name opens that source's feed**, in every reader view (cards, the full
view, the Agentic feed): the same single-source view the Sources tab opens, in the same
lens. Reached that way, its back link reads *← main feed*; reached from Sources, *← sources*.

**Waking a phone or iPad no longer flashes a read error.** On wake every view refetches at
once, often before the network is back (Safari: "Load failed"), and a page walk that spanned
the sleep finds its cursor expired. Such a failure now retries on its own, backing off, and
shows its banner (and enters the error log) only if it lasts more than six seconds. Some
views never polled again and kept the banner until *retry reads*; they now recover by
themselves. Other read failures show at once, as before.

**Full-text search** (Kyle Mathews, #146): the picker, Reading and Compose search through a
SQLite FTS5 index instead of scanning rows. A query needs one word of three or more
letters; shorter words narrow it. Drafts and published copies are indexed apart, so an
unpublished edit shows only in searches that include drafts.

**Spellcheck, a dictionary and editor marks** (#155, #156, #159). A **dictionary** in the
core (`GET /dictionary`, `PUT /dictionary/{source}`): the words this blyg's spellchecking
accepts, the author's own and sets an extension installs, shared by every device and
client (Settings → writing → dictionary). **Editor marks**: an editor bar may underline
stretches of the text (`context.mark`), drawn in a layer over the text box. The shipped
**spellcheck** extension, off by default: a dictionary check that underlines as you type,
replacing the browser's own spellcheck while it is on screen (`spellcheck` joins the
replaceable controls), and an AI proofread that offers corrections only (spec §5.7 rule
10): accepted fixes go in as your own words, and the sheet offers a line for the change
note.

**Claims** (#165, miguelito4), a shipped extension, off by default: `claim` and `resolution`
blocks written through an editor bar, a badge on posts with a claim, pin and resolve from
the post, and a Claims page with your score. Browser-only.

**A false "update" badge is gone.** Since 0.67.0 every Studio with update checks on showed
"update" and a dot on More, because the release check took the highest version-shaped
number anywhere in the release feed, and 0.67.0's notes mention the API contract's 6.0.0.
The check now reads versions only where the feed names a release (its tag links, entry ids
and titles). A node that stored the false version clears it at its next daily check.

**Migrations:** **0050** (`search_index`, #146; backfills the index from existing rows),
**0052** (`agentic_feeds`), **0053** (`helper_results`), **0054** (`imported_change_queue`),
**0055** (`dictionary`). Apply them before deploying. Private contract **6.2.0**, SDK
**0.24.0**. Fixed on the way: the lineage test no longer depends on the `superseded` rule's
timing.

**Upgrade notes:** on nodes with a few thousand items, D1 may report **7429**
(overloaded) on a migration after 0050's search backfill. Wait at least a minute
and rerun the same migration apply command; successful migrations stay recorded
and only pending ones run. Deploy after all migrations finish. Once FTS exists,
plain `wrangler d1 export --remote` fails: the export needs Wrangler 4.166.0 or
newer and `--compatibility sqlite3_cli_only`, and the dump cannot be imported
back into D1. See [migration retries, backups and SQL exports](docs/search.md#applying-migration-0050)
for commands, the Studio backup archive and D1 Time Travel.

---

## 0.68.0 — Reading reorganised: Feed (pace-layered), Mentions, Agentic feed, Saved, Background, Raw; Background's measured rules

**Reading has six tabs** (Venkat, session 77): **Feed**, **Mentions**, **Agentic feed**,
**Saved**, **Background**, **Raw**. The Feed makes structural decisions only: its order,
and what it folds or moves to Background. It carries its own controls: All, Threads or
Fragments, and **Pace-layered** (now the default everywhere) or **Chronological**,
remembered in the `readerOrder` setting. The **Agentic feed** (formerly Smart Feed) is
where an assistant will make editorial judgments about what you see and how; its prompt
is now the *agentic feed prompt* in Settings, and the tab is still a placeholder.
**Saved** is the Shelf renamed, and an entry's action reads **+ save**. **Raw** is what
came in from the blygs you read, newest first, with nothing moved to Background and
nothing folded. Old `lens=smart` links open the Agentic feed. The reading API takes
`raw=true` and an `order` per request.

**Background, phase 2** (blygger-spec `docs/background-plan.md` §2, §7.1; ROADMAP row 112).
Three more rules send an entry to Background, each with its chip and its toggle in
Settings → Background, all on by default:

- **Quotes refreshed:** a new version with the same text whose quotes now show newer
  versions of what they quote. A refresh that brought in a quote whose text was
  rewritten is its own case, **including rewritten quotes**, on by default; turn it off
  to keep those in the main lenses.
- **Small edits:** a new version that changes at most 40 characters and 2 % of the
  text (`isNearSame`, the measure the home page's order already used).
- **Followed within 15 minutes:** an item its blyg followed with a newer item within 15
  minutes. A later version of it brings it back. Applies to your own items in your
  reader too; public pages are unchanged. The window is a constant for now.

**The Feed is pace-layered** (ROADMAP row 69): the home page's order run over everything
you read, chosen in the Feed tab or Settings → reader order. New items arrive on top and sink as others come, more slowly the more their blyg
has pinned them; a new version climbs one place, none when it was maintenance. Only a
blyg's own pins count (decision #73). The importer now keeps each item's changelog and
which of its versions arrived as maintenance; an item imported earlier counts as its
first and latest versions until its next version arrives. The order is stored and
rebuilt when the reading collection changes, so pages keep the ordinary cursor; the
replay ranks the newest 500 entries and the rest follow newest first. Hoppers and the
Shelf keep their own order.

Private contract **6.1.0** (`readerOrder`, new Background rules), SDK 0.23.0.

**Migrations:** **0051** (`imported_items.changelog_json`, `maintenance_json`, the
`imported_items` change trigger recreated with them, `reading_order`,
`reading_order_state`). 0050 is reserved for #146.

## 0.67.1 — Copies elsewhere show in the reader

0.67.0's reader kept an imported item's copies elsewhere but showed them only in the
full view, and only when that view was reached from the feed. A short entry has no
"more", so for most fragments the line never appeared; and the full view opened by
its address (a reload, a shared link) dropped the entries. Found by the syndication
gate run between venkateshrao and protocol-institute (decision #98). Now every reading
card shows "the author says it is also at …" under its source line, and the full view
carries it however it was opened. Contract and SDK unchanged.

**Migrations:** none.

## 0.67.0 — Copies elsewhere (`syndication`); `/changes` removed; three publisher changes for the reader suite

**Copies elsewhere** (#148/#160, Aneesh Sathe; spec 0.4 §16.14, decision #98). When
you post an item somewhere else too (Bluesky, a newsletter, any https page), list the
copy from the editor's ⋯ menu, **copies elsewhere…**. The live item document carries
`syndication: [{ url, version }]`, written in place: no new version, no changelog
entry, no feed entry, no mention. Pinned files and a withdrawal's endcap never carry
it. The public page shows the copies as `u-syndication` links. On the reading side,
imported items keep the entries their author published (well-formed https only), and
the reader says "the author says it is also at …". Nothing hides or merges another
party's post on the strength of an entry. Owner API: `GET` and `PUT
/items/{id}/syndication` (`owner:read`, `owner:publish`), with the item's revision.
This build ships ahead of the spec's promotion of §16.14, as hopper feeds did; the
promotion follows a live run between two nodes.

**`GET /changes` and the SDK's `getChanges` are removed** (#162, decision #111), as
0.65.0 announced. Poll the resources you need with conditional GETs (`If-None-Match`,
bodyless `304`); the SDK's `conditionalReads` option does this for you. The Studio
stopped calling `/changes` in 0.65.0.

**What the reader conformance suite asks of a publisher** (#161, decision #102):
- A directive line in a fragment is a publish error, in its body or in generated
  output, instead of publishing as literal text. Make it a thread, or link with
  `[[id]]`.
- A link to another blyg's item whose document names no `page` points at its item
  document, never a guessed `f/…/` address.
- A quote baked from an own-line directive in generated output sits outside the
  `blyg-tk-gen` wrapper, which closes before it and reopens after; the scope keeps its
  one `generated[]` entry.

The reader suite (blygger-spec `conformance/reader`) passes 103 of 103.

**Private contract 6.0.0, SDK 0.22.0** (breaking: `getChanges` is gone; syndication's
two operations are new). **Migrations:** `0049_syndication.sql` (`item_syndication`,
`imported_items.syndication_json`, and the `change_imported_items_update` trigger
recreated). Apply it before deploying.

## 0.66.0 — Editor bars and replaceable controls; mentions in natural grammar; two editor fixes

**Editor bars** (#154). A new extension slot, `editorBar`: a bar of controls in a row
of its own above or below the text box, in the composer and the full editor. An
extension asks for a row and for room (1–4 blocks); the Studio shares the two rows and
puts what doesn't fit in the bars menu, the button labelled "bars" at the end of the
row above, where each bar can also be hidden on this device. A bar can read the
selection and insert or replace text through the Studio's own edit path, and in the
full editor show and hide the held-out regions. Focus view leaves the bars out. With no
bar enabled nothing changes. Template: `extensions/bars-example`; docs:
`docs/extensions.md` → "Editor bars". This comes from New Nature, which inserts
citations at the cursor and owns its chapter navigation.

**Replaceable controls** (decision #113). A short named list of the Studio's own
controls an extension may replace, not a general override. Every entry keeps one
contract: the replacement drives the Studio's own state; one owner, the first claimant
in compiled order, told so in `context.bar.owns`; the Studio's control comes back
whenever the owner is not standing in for it (hidden, in the menu, crashed, or in
focus view); keyboard and label parity. The first entry is `regionToggle`, the
held-out notice beside the counts (`editorBar.replaces: ['regionToggle']`). A bar that
inserts model-generated text must disclose it, through the generate endpoint or as
`[TK]impyrt …[/TK]`; `docs/mods.md` adds this as a mod's third promise.

**Mentions in natural grammar** (#158). `@mike's case` and `a @mike-driven agenda`
both link Mike. A handle that names no contact falls back to its longest prefix ending
before a `-` or `_` that does; an exact or longer handle still wins. The `@` picker
still inserts `@handle ` with a space, but a possessive, hyphen or closing punctuation
typed straight after the pick takes the space's place.

**Fixes** (#157). Clicking into a finished `[[id | label]]` no longer reopens the
`[[` / `![[` picker or, on a touch screen, takes the keyboard: the picker stays shut
inside closed brackets and past a label's `|`. Shift+Enter no longer writes the
backslash line break: an iPad's on-screen keyboard, with Shift on after a full stop,
sends Shift+Enter for Return, so stray backslashes appeared. Enter is always a plain
newline; the break comes from typing `\` or the toolbar's line-break button.

`GET /changes` still answers in this release, as announced; it goes in 0.67.0.

Private contract 5.14.0, SDK 0.20.0 (unchanged). **Migrations:** none.

## 0.65.0 — Conditional resource reads; the host-root `/api` alias removed

**Poll resources with ETags** (#152). Private resource GETs accept
`If-None-Match` and return a bodyless `304` when their representation is
unchanged. Validators are opaque. The SDK's optional `conditionalReads`
setting reuses a schema-validated body with its matching validator; ordinary
HTTP clients can use the same endpoints directly. Studio refreshes resources
after writes without a `/changes` preflight and automatically reacquires reads
superseded by a write while preserving explicit cancellation and real failures.

**Change counters deprecated, with two releases to migrate.** `GET /changes`
and SDK `getChanges` retain their existing behavior in 0.65.0 and 0.66.0, marked
deprecated in OpenAPI and the SDK. They will be removed in 0.67.0 with private
contract 6.0.0. Tools should poll the resources they need with conditional GETs.

**The host-root `/api` alias is gone** (#151). It was kept for two releases after
0.49.12 moved the private API under the mount, and its window has run out. Mounted
installations (a studio at `example.com/blyg/`, say) now serve the private API only at
`{mount}/api`. Tools using the former host-root `/api` address or token audience must
rediscover the endpoint and authorize access to the mounted resource again. A studio
on its own subdomain is unaffected.

**Tooling.** The oracle suites run on `@tanstack/oracles` (#151), and CI runs the one
WebKit browser test in its own job, so a slow package mirror cannot hold up the
Chromium suite. Nothing an operator runs changes.

Private contract 5.14.0, SDK 0.20.0. **Migrations:** none.

## 0.64.1 — Security: Hono and fast-xml-parser upgrades

**Upgrade if you run your own node.** Hono, the framework that routes every request, goes
from 4.13.14 to 4.13.18. The older version has published advisories, among them one where
the router can skip wildcard middleware for some routes and for paths with an encoded line
terminator ([GHSA-h7mg-cq63-vhpq](https://github.com/advisories/GHSA-h7mg-cq63-vhpq),
[GHSA-4m76-xfj5-7975](https://github.com/advisories/GHSA-4m76-xfj5-7975),
[GHSA-46wx-v44x-9hh2](https://github.com/advisories/GHSA-46wx-v44x-9hh2),
[GHSA-4h7h-rv7c-7m2v](https://github.com/advisories/GHSA-4h7h-rv7c-7m2v),
[GHSA-3gg2-335m-rxc6](https://github.com/advisories/GHSA-3gg2-335m-rxc6)). The studio
attaches its sign-in checks as wildcard middleware, so this release does not wait to find
out whether any route was reachable. fast-xml-parser, which reads the feeds you subscribe
to, goes from 5.11.2 to 5.12.1 for a low-severity CPU-exhaustion advisory
([GHSA-474x-hrwr-fgx4](https://github.com/advisories/GHSA-474x-hrwr-fgx4)). `npm audit`
reports no runtime vulnerabilities after it. No behaviour changes. Private contract 5.13.0,
SDK 0.19.0, unchanged. **Migrations:** none.

## 0.64.0 — Shared components, link notices apart, two tangling fixes

**Shared UI components** (Shannon's studio#88). The studio's controls now come from one set
of primitives, most of them on [Base UI](https://base-ui.com/): buttons, icon buttons,
toggles and toggle groups, tabs, fields and inputs, checkboxes, radios, selects,
accordions, tooltips, dialogs, sheets and toasts. Each has documented names, variants and
states, with better keyboard and screen-reader behaviour. Two things look different: the
reading filters are a toggle group instead of pills, and the secondary button is a lighter
shade. Everything else looks and behaves as before. On a phone, toasts now appear at the
top of the screen, so one that appears under the last tap is not held open by the hover
Safari keeps there; a WebKit browser test guards it.

**Link notices apart** (spec 0.4 §15.5; ROADMAP row 77). On the responses page, each item's
links from other blygs are listed under "Linked from", after its responses, labelled as
notices that are never shown on the public page. The counts line says how many blygs link
there, and "on the page now" no longer counts them.

**Tangling fixes** (tangling plan §2.4, §2.6). A thread version that no longer quotes or
links a part it made publishes as before, and the publish warning names the part, which
stays published on its own. In a stub, the passage chooser leaves alone a quote inside a
`![[+ …]]` span, since that quote belongs to the new item, and a quote added with the
cursor inside a span goes after it.

`MentionGroup` gains `links`, and its `visible` no longer counts link notices. Private
contract 5.13.0, SDK 0.19.0. **Migrations:** none.

## 0.63.0 — Tangling, placeholders, and links on the wire

**Tangling** (decisions #78, #100; ROADMAP row 45). Wrap a passage in `![[+ …]]` and
publishing makes it a new item of its own, quoted back where it stood: the thread keeps
reading the same, and the passage gains its own page, version history and feed entry. Each
new item is a thread. Publish shows a count first ("this will create N new items") and
asks before minting them, for the studio and for any client on the API (a publish that
would tangle answers `409 tangle-confirmation-required` until it sends `tangle: true`).
Nothing is minted unless every new item and the thread itself would publish; the new items
publish first, then the thread, so the thread is the newest entry (§13.7). A tangle that
stopped part way is finished by the next publish. Up to 10 spans per publish. The preview
shows a span as a dashed quote; spans are inert in code, TK scopes and comments.

**Placeholders.** `[[+ text]]` inline makes a new thread for an idea not yet written and
turns the sentence's text into a link to it, `[[id | text]]`. The new thread's text is the
anchor text as a heading, and its working copy carries a comment naming the thread and
the sentence it came from (comments never publish). Placeholders share tangling's count,
cap and confirmation.

**Links on the wire** (spec 0.4 §10.3a, decision #79; ROADMAP row 77). Every version
records the items its `[[id]]` links resolve to, in text order, and item documents carry
them as `links[]`, each with an `origin` when it is another blyg's. Imports store them.
**A link to another blyg's item now sends it a mention**; the receiver files it as `link`,
the last of the §15.4 relations. A `link` is a notice: it is never listed among an item's
public responses (§15.5). The syntax page says so beside `[[id]]`.

**Folding** (spec §13.7, eighteenth revision, decision #112). A thread's placeholders fold
under it as its parts do, but only when published in the same act **and** saying no more
than the link's own text. A chapter linked by a contents page published seconds later is
its own arrival. Your own items fold by link only when the thread minted them.

**Local patches.** `npm run patches` lists the commits this install carries that upstream
does not, and flags the ones that touch the wire. Settings shows "This build carries N
local patches". `npm run upgrade` lists them before merging and names the local commits in
any file that conflicts. The bug template asks for the count. The developers' guide,
[Where does my change belong?](docs/where-does-it-go.md), says when a change should be a
patch, a mod, an extension or a pull request.

Publish takes `tangle` and answers `parts: [{id, version}]`; items carry `tangled_from`;
versions carry `links_json`; the mention relation enum gains `link`. Private contract
5.12.0, SDK 0.18.0. **Migrations:** two. `0047_tangled_from.sql` adds `items.tangled_from`;
`0048_links.sql` adds `versions.links_json` and `imported_items.links_json`. Both recreate
their tables' change triggers. Versions published before 0048 carry no `links[]` until
they are next published.

## 0.62.0 — Mathematics, and bursts fold under their thread

**Mathematics** (decision #105; spec 0.4 §2, §5.2, §14; studio#149). Write `$…$` inline and
`$$…$$` on their own lines, by pandoc's `tex_math_dollars` rule: money, lone dollars,
escaped `\$` and anything in code render exactly as before. A formula publishes as MathML
Core with its TeX in an `application/x-tex` annotation, and nothing else: no stylesheet,
script or font. A formula that does not parse shows in red in the preview and blocks
publishing, naming it; a partial quote that cuts through a formula is refused. Excerpts,
titles and labels show a formula as its TeX in dollars. A Σ button and a Mathematics
section on the syntax page. Drawing is `temml` 0.14.0 (MIT, no dependencies), in the
Worker only; the build fails if it reaches the browser bundle. **In the reader**, every
formula in an imported or quoted document is discarded and redrawn from its TeX
annotation by the same renderer, so nothing inside a formula is ever the publisher's
markup; one with no annotation is dropped, and past 1,000 formulas or on any error a
formula shows as its TeX in code. Reviewed twice by Fable (sessions 69–70) and checked on
an iPad.

**A thread published with its parts folds them** (spec §13.7; ROADMAP row 112, Background
phase 3, pulled forward so readers fold a tangle before the studio can publish one). When a
thread version is the first to name items from its own blyg that were first published
within 15 minutes before it, those items go to Background as *part of a burst*, and the
thread shows **+N parts**, listing them in place. Times are clamped to when this reader
first saw them, so a future-dated item folds nothing. A part's later version is an ordinary
update and leaves Background; a thread quoting an older item, or another blyg's, folds
nothing. Your own tangles fold the same way in your own reading feed. The rule is one
definition shared with the public pace-layered order (`src/burst.ts`). Public pages and
`feed.xml` are unchanged: every part is still published and imported (§7, §13.1).

**Two more Background rules:** *no words of its own* (a version that is only quotes of
other posts, §15.4's repost test as §13.2 allows) and *republished unchanged* (the same
text and the same quotes, §13.2). Each rule has its own toggle in Settings → Feed →
Background, on by default; turning one off moves its items back at once. They apply to
versions that arrive from now on; nothing already held is reclassified.

`ReadingEntry.parts` lists a thread's burst; a settings `PATCH` may name only the
Background rules it changes. Private contract 5.11.0, SDK 0.17.0. **Migrations:** none.

## 0.61.0 — The Reading redesign: Shelf, Background, lenses in a new order

**Lenses in a new order:** All, Mentions, Smart Feed, Fragments, Threads, Shelf,
Background (ROADMAP row 115).

**The Shelf** (#137, Aneesh Sathe; rows 114 and 115): a private, owner-ordered list of
items, synced across clients through `GET`/`PUT {mount}/api/shelf`. An entry is
`{ sub, remoteId }`, named the way hopper membership names an item (`"~own"` for your
own). A `PUT` replaces the whole list and must send `expectedRevision`; a stale one is
a 409 `revision-conflict` carrying the current list. Entries that do not resolve
(a withdrawn own item, an imported tombstone without its pin, an unknown
subscription) are dropped quietly. The shelf never reaches an item document, a feed,
the manifest or a public page, and never will. In the studio:

- every reading entry has *+ add to shelf* beside *+ add to hopper…* (below 430 px
  both shorten to *+ shelf* and *+ hopper…*);
- the **Shelf lens** lists shelved entries in your order, whatever their Background
  placement (`GET /reading?shelf=true`);
- your own shelved items, drafts included, sit at the top of the compose list, with
  move up, move down and remove; each compose row and the editor's ⋯ menu add or
  remove one.

**Background, phase 1** (row 112; plan in blygger-spec `docs/background-plan.md`): an
entry is in Background by your choice on it, else on its blyg, else an enabled rule;
withdrawn posts always are. An entry's ⋯ menu moves it to Background or Foreground,
clears the choice, or moves its whole blyg; the source inspector has an *in
Background* checkbox; in the Background lens the byline says why. Settings → Feed
has a Background card: withdrawn always on, your own minor changes (typo, minor,
refresh) on by default. `PUT /reading/placement`, `background` on
`PATCH /subscriptions/{id}`, the `backgroundRules` setting.

**A stub of an item this blyg does not hold** (row 116) froze `f/{id}/` as its
citation, a 404 for every thread. It now names the item's document, as a mention
does; publishing stays network-free.

The download backup includes the shelf and Background placements.

Private contract 5.10.0, SDK 0.16.0. **Migrations: 0044 (the shelf) and 0046
(Background).** Apply both before deploying: `/changes` selects every change domain by
name, and the reading queries read the new columns. 0044 sorts before 0.58.0's 0045;
wrangler applies migrations by name, so a node that has 0045 still applies 0044.
Both were proven on a remote D1 (the `CASE … END;` splitter check) before release.

## 0.60.1 — Discover offers only blygs you do not follow; tooltips

**Discover's "new" view offered blygs you already follow** (on a first visit, all of
them): it filtered on the seen mark alone. It now lists only the blygs you do not
follow, newest listing first, five at a time with *show more* until they run out;
rows listed since your last visit carry a *new* badge. *All* is unchanged and still
shows followed blygs. The sheet waits for your subscriptions to load, so a followed
blyg never flashes into "new".

**The setup walk-through ends with Discover**: the finish screen offers *discover
blygs*. It is not a step, because subscribing writes at once and the steps write
nothing until the end.

**Tooltips are one pattern.** Every hover hint on a control (the reading page's
icons, thumbs and ⋯ on entries, the composer and editor toolbars, *copy + link*, the
update badge) is a styled tooltip that shows on hover and on keyboard focus, after a
shared 300 ms delay, instead of the browser's slow `title`. `Tooltip` and
`IconButton` in `src/ui/primitives.tsx` are taken from the design-system work in
#88, with the same names and classes.

Contract and SDK unchanged. **Migrations:** none.

## 0.60.0 — Download a backup, discover blygs

**Download backup** (ROADMAP row 15). More → *download backup* streams the whole blyg as
one `.tar` from `{studio}/backup`: every database table as JSON lines under `tables/`,
paged so no table is held in memory, every uploaded file under `media/` by its storage
key, a `README.txt`, and `backup.json` last, naming the client, the latest applied
migration and the counts, with `complete: true`. A backup without `backup.json` did not
finish. Plain tar, since media is already compressed. The owner's browser session only,
never a delegated token. Left out: the OAuth and security tables (grants, tokens, signing
keys, rate-limit budgets), wrangler's migration ledger and the feed cache. Restoring one
into a fresh node is row 53 and not built.

The button is marked beta: it runs inside one Worker request, which caps storage reads,
so on a blyg with very many files it can stop partway (and then has no `backup.json`).
For those, **`npm run backup -- --base https://your.blyg/ [--env NAME]`** makes the same
archive from a deployment checkout through `wrangler`, one request per table page and per
file with retries, so the cap does not apply; a large blyg is only slower. It uses your
`wrangler login` session and the deployment's wrangler config. `npm run export` is still
the public site only, for moving to a static host, not a backup.

Tables are copied by allow-list. The auth library makes its own tables at runtime
(`session`, `jwks`, `oauthAccessToken`, `user` and kin), outside `migrations/`; a
deny-list missed them on a live node before release. A new test makes every migration's
table either backed up or named as left out.

**Discover** (ROADMAP row 17). ✦ beside ＋ on every reading screen opens the blygs listed
on blygger.com, read from the browser through blygger.com's `/blygs.json`: *new* (listed
since you last looked) or *all*, most active first, each with its activity level and last
post, a *preview ↗* link that opens the blyg in a new tab, and whether you already follow
it. Subscribe one at a time or tick several; both go through the OPML import's paced walk
with `backfill: false`, and stay out of the blogroll unless the box is ticked. Your own
blyg is never offered. "New" is one timestamp, the newest listing date shown, in the new
`discoverSeenAt` setting.

Private contract 5.9.0, SDK 0.15.0 (`discoverSeenAt`). **Migrations:** none.

---

## 0.59.0 — Extensions from other repositories, menu zones and editor regions

Three changes for extension authors and operators, held on `main` since 0.58.1. It also
carries everything in 0.58.2 and 0.58.3, which were released from a branch without them.

**Vendoring an extension from another repository** (#59, decision #89). An operator can
compile a browser-only extension published in someone else's repository into their own
build: `npm run ext:add -- <https repo> <commit>` fetches exactly that commit on the
operator's machine, checks its layout, that it has no server half, its imports and a
typecheck against the extension API, prints every file and a tree hash, and vendors it
only after a yes. `ext:update` and `ext:remove` do the rest. The source goes into the
gitignored `extensions-vendor/` and the lock into `extensions.local.json`, so nothing
vendored is committed and a release build never carries one; `npm run build` re-hashes
each vendored tree and refuses one edited since. No Studio loads anything at run time,
and there is no registry. See `docs/extension-vendoring.md`.

**Menu zones** (#143). An extension page asks for a place in the main menu with
`page.mainMenu.zone`: `top` (one page, above reading), `visible` (one page, above
compose; the default, and where `mainMenu: { icon }` put a page before) or `hidden`
(More). The Studio decides: a full zone moves a page down, never up, in compiled order,
and the page's context says what it asked for and where it landed (`menu: { asked,
zone }`). Template: `extensions/menu-top-example`.

**Editor regions** (#144). An extension can keep parts of the full editor's text out of
its text box, for text a tool writes and the author should not edit by hand, such as
chapter navigation. `editorRegions({ text, item })` returns ranges; the box shows the
rest, and every edit is joined back with the regions before the draft sees it, so
autosave, preview, counts and publish keep the whole text. Hidden each time the editor
opens, read-only when shown, and if a join does not round-trip the edit is saved whole
and the editor shows everything. Full editor only. Template:
`extensions/regions-example`.

**Extensions and the error log** (0.58.2's hooks, carried to the new surfaces): an
extension page's context is built per extension, so its errors are logged under its
name and it has `showError`.

Private contract and SDK unchanged. Protocol version unchanged (`"0.4"`).

**Migrations:** none. A node coming from before 0.58.0 needs `0045`.

## 0.58.3 — Sublists, verse and code blocks are easier to type

Sublists, line breaks inside a paragraph and code blocks always rendered: the Studio's
markdown is CommonMark. What was missing was a way to type them in a text box.
- **Tab and Shift+Tab** move the list item under the cursor in and out a level; with
  several lines selected they all move, and undo takes it back. A numbered item that
  opens a sublist is renumbered to 1, which is the only way markdown reads it as a list.
  Off a list, or on the first item of one, Tab moves focus as usual.
- **Shift+Enter** breaks a line without ending the paragraph, for verse or an address.
  It types markdown's backslash line break, which you can see in the text. Inside a
  code block it types a plain newline.
- **The full editor's toolbar** has a button for each, and one that puts the selected
  lines in a code block (or starts an empty one), for an iPad's keyboard, which has no
  Tab key.
- The syntax page has a Markdown section saying how to write each by hand.

Private contract and SDK unchanged. Protocol version unchanged (`"0.4"`).

**Migrations:** none. A node coming from before 0.58.0 needs `0045`.

## 0.58.2 — An error log you can read and send, and focus view on an iPad

**The Studio keeps an error log** (Settings → Errors). An error banner can be gone
before you have read it; what it said is now kept, with the time, the page you were on,
the item, the request that failed with its status and error code, the Studio version and
a stack. Every banner has a *details* link to its entry. Errors that never reach a
banner are kept too: uncaught exceptions, unhandled promise rejections, and a page that
failed to load. A failure repeated within a minute is one entry with a count and the
time it first happened.
- **The log stays on the device.** It lives in the browser's own storage, holds the
  latest 100 entries, and is sent nowhere. Each device has its own. It records failures,
  not writing: no draft text, and no query strings.
- **Export error log** hands over a dated JSON file with the entries, the Studio
  version and the device (browser, platform, screen and window size, whether the Studio
  was opened from the home screen, language, timezone). A phone or tablet opens the
  share sheet; a desktop saves the file. **Copy diagnostics** puts the same as plain
  text on the clipboard, for an issue. **Clear error log** empties it.
- Not logged: messages to the author such as a link that does not resolve, requests the
  Studio cancelled, and requests the browser dropped because you were leaving the page.
- Only the browser Studio is covered. Cron, the importer and Webmention run on the
  server with no browser attached, and their errors are in the Worker's own logs.

**Extensions.** What an extension throws in a slot is logged under its name and the slot
(the slot still renders nothing until the page reloads). An error caught by
`context.run` is logged the same way, as well as shown. **New: `context.showError(error)`**
shows an error the extension found for itself in the screen's error line and logs it;
pass an `Error` or a message. Existing extensions need no change. The example extension
uses it, and `docs/extensions.md` describes it.

**Focus view on an iPad closed as soon as it opened.** iPad Safari has browser
fullscreen and leaves it when the on-screen keyboard comes up; the Studio took that for
Escape. On an iPad and iPhone the view no longer asks for browser fullscreen, so
Safari's toolbar stays and the view stays open.

**Hiding or showing a response** could fail with "Collection must be in 'ready' state for
manual sync operations" if you left the page before the server answered: the one write
0.58.1's fix (#142) had missed.

Private contract and SDK unchanged. Protocol version unchanged (`"0.4"`).

**Migrations:** none. A node coming from before 0.58.0 needs `0045`.

## 0.58.1 — Stubs from Reading open again, and long chapters type quickly

**stub ↗ on Reading could fail** with "Collection must be in 'ready' state for manual
sync operations" (#142, reported by fredcy). It happened once the studio had dropped its
copy of your items after you left the pages that use it: the server made the draft, but
the editor never opened, and each try left another empty draft behind. Those drafts are
safe to discard. The same could happen to a link post, an extension page's create, or
adding a subscription, hopper or client token; all of them now carry on.

**Comments to self** (`/* … */`, 0.57.0):
- A comment now opens only at the start of a line or after a space, and never as `/**`.
  So `src/*.ts` publishes as written instead of refusing, and `/**bold**/` no longer
  disappears. A `/*` attached to a word with a `*/` after it in the same paragraph
  (`word/*note*/`) refuses publish and says to put a space before it, so a note written
  that way under 0.57.0 cannot slip out.
- Typing in a long document with many comments no longer lags. The editor counts and
  checks for unpublished changes after a pause in typing instead of on every keystroke.

**Focus view keeps a fragment's tint** whether or not the text box has focus (it showed
only while you were typing). **Quick edit shows the word count** beside the character
count when the `word-count` extension is on, with the counts on their own row on a phone.

Private contract and SDK unchanged. Protocol version unchanged (`"0.4"`).

**Migrations:** none. A node coming from before 0.58.0 needs `0045`.

## 0.58.0 — Changelogs you can read, and an order that ignores the noise

**Changelog display** (#140, decision #95). Settings → Feed → changelog chooses, for your
own item pages and separately for blyg items in your reader, what to show of an item's
changelog: the latest note (the default, as before), the full history of notes newest
first, or an AI summary of them. A summary is written from the notes only, never from
the text of earlier versions, so it cannot reveal what the author left unpinned. It is
labelled with the model's name and stays in your studio, never in the item document or
the feed. Each summary is written once per version and kept: on your pages, in the
background on a version's first view, with the full history shown meanwhile; in your
reader, only when you open an item. Settings → AI → changelog summaries takes your
instructions for how summaries should read.

**Summarize the history to date** (#140). The editor's note card has a new checkbox, off
each time: a drafted note then covers every version so far, ending with this one, up to
400 characters, under the same rule as any note against quoting unpinned text. The note
becomes the start of that version's feed title.

**The pace-layered order** (#141, RFC-3, decision #97). A version republished unchanged,
or with an edit of a few characters, no longer climbs. A thread published together with
the fragments it names, within 15 minutes, is one publication: it takes one place in the
order, with the fragments beneath the thread. A withdrawn thread's fragments stand on
their own. The order's fixtures now live in blygger-spec (`conformance/feeds/`), where
other clients can check against them.

Private contract **5.8.0** (additive: `POST /changelog-summary`, `history` on
`draftNote`, three settings); SDK **0.14.0**. Protocol version unchanged (`"0.4"`).

**Migrations:** `0045` (`changelog_summaries`). Apply it before deploying.

## 0.57.0 — Writing a book on the studio

Most of this release was asked for while writing a book on the studio (the blykker
pilot, *New Nature*).

**Comments to self** (#131). In a working copy, `/* … */` holds a note for you:
inline or over several lines, kept across saves and publishes, and left out of
everything public: the page, feeds, item documents, history and quotes. A `[TK]`
scope inside one can be generated as usual. Editing only a comment is not an
unpublished change. An unclosed `/*`, or a `*/` on its own, blocks publish rather
than risk showing the note. In code they are literal; elsewhere `\/*` and `\*/` write
the characters. **Existing text can change meaning:** a working copy that already has
`/*` outside code will either refuse to publish with a reason or, if a `*/` follows,
drop the text between them at its next publish or quote refresh. The preview shows
this first, and already-published versions don't change. Discarding changes or
restoring a version removes comments, and the confirm dialog says so.

**Focus view** (#126). A full-screen writing view in the full editor: the icon at the
right of the editor's head line, or ⌘⇧↩ / Ctrl+Shift+Enter; Esc leaves. It has
typewriter scrolling, controls that fade while you type, the counts in a corner, and a
**preview** tab (⌘⌥↩ / Ctrl+Alt+Enter). Text, caret, scroll and undo history all
survive the switch, and autosave keeps running.

**Word count while writing** (#125). The `word-count` extension now also shows its
count beside the character count, in the composer and the full editor, through a
new general `draftCounter` extension slot. Like the character count, it leaves comments
to self out.

**Extension pages can sit in the main menu** (#133). `page.mainMenu: { icon }` links an
extension page from the main menu, above compose, instead of from More. Browser only.

**A quote's label is shown to readers** (#136, ROADMAP row 79, decision #81). A labelled
directive, `![[id | text]]`, bakes `data-blyg-label` on its blockquote. Public pages,
the reader and fork flattening use it as the attribution link's text. What the link
said before stays beside it, so a label never hides whose quote it is and is never
shown as the quoted item's title. Unlabelled quotes bake byte-identically. The reader
conformance suite goes from 74 to 79 passing.

**Single-node deploys** (#138). A self-host whose `wrangler.private.jsonc` has no
`env` block (one target, `"env": ""`) now passes `npm test` and `deploy:all`'s
cross-check. The pinned-`account_id` guard still applies.

Private contract, SDK and protocol version unchanged (`"0.4"`).

**Migrations:** none.

## 0.56.0 — Mentions means people now

**A Mentions lens in the reader** (#134, `tn-6`). Reading's new lens lists items you
already read whose own h-cards name you: your author URL or your blyg's address. The
mention is highlighted wherever you read it, and in this lens the card scrolls to it.
It is a find, not a notification: nobody told you, nothing is verified, nothing is sent,
and it shows no tally. Quotes of someone else's words don't count, feeds you don't read
aren't searched, and legacy RSS items aren't indexed. Items imported earlier are read
by a backfill, 500 every 15 minutes, so older mentions appear over a while.

**The old mentions tab is now "responses".** Only the label changes: `/mentions`, the
API and the protocol's own term stay.

Private contract **5.7.0** (additive: `mentions=true` on `GET /reading` and
`/reading/summary`); SDK **0.13.0**. Protocol version unchanged (`"0.4"`).

**Migrations:** `0043` (`imported_mentions`, `imported_mentions_backfill`). Apply it
before deploying.

## 0.55.3 — Item pages say who wrote them, to software

**Item pages are microformats2 h-entries** (#132, `tn-6`). Live and pinned-version
pages mark up the URL, date, content and author, with the byline as a `p-author
h-card`, so a parser gets the author and any mentions from one read. It is hidden, so
pages look as they did. It is page markup only: nothing reaches item documents or feeds.

Private contract and SDK unchanged. Protocol version unchanged (`"0.4"`).

**Migrations:** none. A node coming from before 0.55.0 needs `0042`.

## 0.55.2 — Knowing which mode you are in, and the editors' keyboard

**Fragment or thread at a glance** (#128). In the composer, full editor and quick
edit, a fragment's box takes a light tint of the theme's accent. Thread-only tools stay
in the row, greyed, so nothing shifts when the kind changes. The count is bolder and
now appears in quick edit; past 1000 in a fragment, it and the text go red. The full
editor's count never went red before: a stylesheet rule cancelled it.

**Bold, italics and links from the keyboard** (#129). Cmd/Ctrl+B, I and K in all three
editors. Pressing again takes the formatting off, and undo works. Macs use Cmd only, so
Ctrl+B and Ctrl+K keep their system meanings.

**The full editor's panes start level, and its preview's quotes look like the public
page's** (#130). The toolbar sits above both panes. Quotes take the public styling, and
a thread preview shows the line under each one.

**Subscribing stays in one sheet** (#127). After subscribing to a blyg, the sheet
carries on to the address book offer instead of closing and opening another.

Private contract and SDK unchanged. Protocol version unchanged (`"0.4"`).

**Migrations:** none.

## 0.55.1 — The address book meets you where you find people

**Subscribing offers the blyg** (#124). Subscribe to one blyg by hand and the Studio
asks "Add this blyg to address book?", filled in from its manifest. It doesn't ask for
OPML imports, RSS feeds or hopper subscriptions, or when the URL is already in the book.

**The reading menu's "add author to address book"** does the same for an entry's author.

**Help text on each field, and the address book has its own form.** It used to sit
inside the settings form, so "save settings" sat beside it and did nothing for it, and
Enter would have saved settings. "Name" is now "Display name".

Private contract and SDK unchanged. Protocol version unchanged (`"0.4"`).

**Migrations:** none.

## 0.55.0 — An address book, and @mentions that become links at publish

**Type `@handle` while writing** (#123, `tn-6`). Add people in Settings → Address
book. At publish, a handle that names a contact becomes a link in `content_md` and
an h-card in `content_html`, on every write path: the editor, the API and any tool.
Your working copy keeps the `@handle`. A handle that names nobody stays plain text,
and publish and preview return it as `unresolvedHandles`, with a warning in the editor.

A mention notifies nobody. Nothing new reaches the wire: no member, no relation,
nothing sent.

**Adding a contact reads their page** for `rel="me"` links, and those identifiers
travel with the mention. Identifiers added by hand or through the API stay in the
book and never go on the wire. A contact needs an `https` URL for now.

Private contract **5.6.0** (additive: `/contacts`, `POST /contacts/{id}/resolve`,
`unresolvedHandles`); SDK **0.12.0**. Protocol version unchanged (`"0.4"`).

**Migrations:** `0042` (`contacts`). Apply it before deploying.

## 0.54.1 — One theme colour at the door, and mention identifiers survive import

**The themed login page carries one `theme-color` tag.** It had the default and
the theme's, so which one a browser used was up to the browser.

**Imported HTML keeps `<data value>`.** A mention's alternate identifiers travel
in `<data class="u-url" value="…">` (`tn-6` section 5.3), and the sanitizer used to
unwrap them. `value` is allowed on `<data>` only. It is inert text and is never
fetched. Nothing in the Studio writes this markup yet.

Private contract and SDK unchanged. Protocol version unchanged (`"0.4"`).

**Migrations:** none.

## 0.54.0 — Word counts, a hopper picker that waits for its list

**The `word-count` extension** (#117). Each reading entry's byline shows its word
count, published and in draft. A thread whose outline forms a clean tree (list items
that are nothing but `[[id]]` links, as a table of contents is written) also gets
the words in the whole document under it, again on both sides. Inline links and
transclusions are not followed. A cycle, a repeated item, a link to anything that
is not one of your own items, or a tree over 500 items gives no total, and the
tooltip says why. It has a server half, so releases don't carry it: compile it in
through `extensions.local.json`, then turn it on in Settings → extensions. Nothing
reaches the wire. `docs/extensions.md` has the rule.

**The editor's "add to hopper…" picker waits for its list** (Kyle Mathews, #122).
Opening the actions menu before the hopper list had loaded could offer only "new
hopper…", because the menu kept the empty list it started with. The Mentions half
of #118 is still open.

**A test that expired.** `classifyLinks` compared its cache's age with the wall clock
rather than the `now` it was given, so `test/peek.test.ts` began to fail on
2026-11-05 on every checkout. No effect on a running node.

Private contract **5.5.0** (additive: `GET /api/ext/word-count/counts`, which answers
404 unless the extension is compiled in and enabled); SDK **0.11.0**. Protocol
version unchanged (`"0.4"`).

**Migrations:** none.

## 0.53.0 — Search, the install's theme at the door, tabs that say which studio

**Search on the reading and compose pages** (#120). The search the `[[` picker
runs, on two more pages. Type in the box at the top; the query goes in the
address (`?q=`), so back returns to the results. `/` focuses the box and Escape
clears it. Matched words are marked.

- **Reading** searches what the picker offers: your published items and the blygs
  you follow. With one source selected it searches that source only; a button
  widens it to everything. Hits open in the reader.
- **Compose** searches *this blyg only* by default, or *everything*. It finds
  drafts and unpublished changes too, marked as such. Your own items open in the
  editor.

The picker is unchanged: it still offers only what a quote or link can name.

**The login page wears the install's theme** (#119). It used to show the
studio's own light/dark colours until you logged in; now it is painted in the
theme the studio switches to, wrong-password page included.

**Each studio's tab says which it is** (#121). The tab title is
"blyg studio — {site title}", and the ❝ tab icon takes the theme's accent, so
several open studios can be told apart without clicking in.

**Read batches keep malformed paths to themselves** (Kyle Mathews, #116). A path
with malformed Unicode now fails only its own read, with a 400, after the usual
permission and quota checks; the other reads in the batch keep their results.

Private contract **5.4.0** (additive: `include=drafts` on `GET /search`, `draft`
on its results); SDK **0.10.0**. Protocol version unchanged (`"0.4"`).

**Migrations:** none.

## 0.52.0 — Collection read batches and smaller Mentions loads

Mentions opens with 10 groups and 10 receipts per group. Each list keeps its
own cursor and full counts. Corrected page sizes avoid extra continuation
requests, and simultaneous freshness checks share one pending read.

Studio batches independent reads by collection operation while retaining the
existing endpoints, query validation, permissions, and work budgets. Each child
keeps its own status and retry hints. Within each server read batch, ready SQL
and admission statements share D1 calls without a timer window or query rewrites.
Logical read charges stay unchanged. Batch results are not cached, and a mutation
starts a fresh revision check.
Browser batches dispatch in microtasks, so they do not wait for timers that can
be throttled in background tabs.

The group query aggregates counts and uses indexed winner lookups instead of
ranking every receipt with window functions. No rollup table or trigger is added.

Private contract **5.3.0** (additive `POST /read-batch`); SDK **0.9.0**.
Protocol version unchanged (`"0.4"`).

**Subscribing to a collection no longer needs your own collection feeds on**
(Aneesh Sathe, #112). Pasting the page or feed URL of another blyg's public
collection now proposes a collection subscription on every node; the
`hopper_feeds` setting governs only publishing this node's own collection feeds.
API clients that want the whole blyg send `wholeBlyg: true`.

**Two lookups no longer read whole tables** (#113, reported by patwater).
Resolving an imported item by id alone, and listing each reading entry's
collections, each scanned a table on free-plan D1, where the reads count against
a daily limit. Both now use an index. (The reader inbox's own ordering index
shipped in 0.49.12; nodes older than that should upgrade for it.)

**Migrations:** **0040** (one covering expression index on `mentions_in`) and
**0041** (indexes on `imported_items(remote_id)` and `hopper_items` membership).
Indexes only. Apply before deploying.

## 0.51.0 — Faster Studio actions, paged Mentions

**Buttons act at once** (Kyle Mathews, #111). Saving, read marks, thumbs and
other row actions now change the row you are looking at straight away, and the
server's answer confirms it. They used to wait for the server and then reload
whole collections, which is why many buttons felt slow. A write that fails puts
the row back. Rapid clicks on one row are applied in order. Each view now loads
only what it shows: the editor asks for one item, Updates only the stale ones.

**Mentions opens quickly on a busy blyg.** It loads 25 posts at a time, each
with its first 10 mentions, and "load more" fetches the rest. Totals are still
complete. Source cards load as they scroll into view and never hold up
navigation.

Private contract **5.2.0** (additive: `GET /mention-groups`,
`GET /mentions/summary`, `GET /mentions?targetItemId=…`); SDK **0.8.0**.
TanStack DB 1.0.0-rc.1.2. Protocol version unchanged (`"0.4"`).

**Migrations:** **0039** (one index on `mentions_in`, no data change). Apply
before deploying.

## 0.50.0 — Hopper feeds, and two quoting fixes

**Hopper feeds** (Aneesh Sathe, #84; spec 0.4 §16.12, decision #86). Off until
you turn on **Settings → Network → hopper feeds**. With it on:

- Each **public** hopper gets an RSS feed at `{mount}/h/{slug}/feed.xml`. The
  feed is the whole list, newest-joined first. Each entry is an excerpt that
  links to the member's own page, with `<source>` naming the member's blyg.
  It carries no `blyg:` markup, so blyg-aware readers never take it for a
  second feed of your blyg. The hopper page links to it.
- Your manifest gains a `hoppers` list naming your public hoppers. A private
  hopper is never listed, and its feed answers 404.
- **Subscribing**: paste a hopper's page or feed URL from another blyg, and
  the subscribe sheet offers that hopper, with "whole blyg instead" beside it.
  A hopper subscription lives next to a whole-blyg subscription to the same
  blyg. Its entries are summaries and links: they are never quoted or used as
  a source, and they never stand in for the blyg's own citation. An entry that
  leaves the hopper leaves your reading at the next poll. If the blyg stops
  listing the hopper, the subscription pauses and says so. It never turns into
  a whole-blyg subscription on its own.
- Your feed, item documents and archive index are byte-identical with the
  setting on or off.

**Partial quotes follow CommonMark's blockquote** (Aneesh Sathe, #106, fixes
#104; decision #76). A line written directly under a quote, without its own
`>`, is now part of the quoted passage, as it is when the quote renders. It
used to publish as your own words. An unprefixed `![[id]]` line still ends the
quote. If you have a draft that relied on the old reading, add a blank line
after the quote.

**Quotes in generated text with provenance** (Aneesh Sathe, #107, fixes #105;
decision #60). An own-line `![[id]]` in the output of a generated block that
records its sources is now quoted at publish, inside the generated block. It
used to stay literal text, while the publish warning said it had been quoted.
The thread preview does the same.

Private contract **5.1.0** (additive: `Subscription.hopperFeedUrl`, hopper
subscribe proposals, `wholeBlyg` on `createSubscription`, the `hopperFeeds`
setting); SDK **0.7.0**. Protocol version unchanged (`"0.4"`).

**Migrations:** **0038** (`subscriptions.hopper_feed`, a unique index on hopper
subscriptions, the subscriptions change trigger recreated). Apply before
deploying. 0037 is left unused on purpose. It is reserved for a later
migration, and applying 0038 first is safe.

## 0.49.12 — Host-root `/api` alias for mounted nodes

0.49.7 moved REST to `{mount}/api` with no alias. A node mounted at a path
(`/blyg` is one of the two recommended mounts) broke every tool still calling
host-root `/api`. The old address answers again, for two releases: requests to
`/api/…` on a mounted node are served as `{mount}/api/…`, with
`Deprecation: true` and a `Link: <…{mount}/api>; rel="successor-version"`
header. Bearer tokens issued for the old `{origin}/api` audience are accepted
on both addresses, and a stored grant for it can still refresh. Discovery
(capabilities, OpenAPI `servers`, resource metadata, `data-api-base`) names only
the mounted address. Root-mounted nodes are unchanged. Move tools to
`{mount}/api` before the alias is removed.

**Migrations:** none.

## 0.49.11 — Digest media URLs

New uploads use media/{id}/{sha256}.{ext}, including unattached files. A verified
digest URL retained by a published version uses immutable public caching. Legacy
URLs, current avatars, and later attachments without a published reference keep
ETag revalidation. Private bytes stay private and no-store.

Discarding a draft preserves media rows used by published posts or the current
avatar. Digest URL text wraps in Studio attachment cards on phones. Private API
preflight explicitly sends no-store. Existing duplicate uploads retain their URL
and revision, including legacy URLs.

**Migrations:** None. Existing media URLs and publication bytes need no rewrite.
This release uses private contract5.0.0 and SDK0.6.0 from0.49.10.

## 0.49.10 — Bounded cursor pages

Private collection reads use opaque cursor pages. Studio loads bounded item,
history, hopper, signal and browse windows through the native TanStack pager.
Item and hopper detail no longer include whole historical/member collections.
Named summary reads provide counts. Relevant mutations expire continuations
with409 cursor-expired so clients restart the acquisition.

This is a hard private contract cutover to5.0.0 and SDK0.6.0. Update clients and
API together. HTTP offset, imported-feed next, embedded history and hopper preview
inputs are removed. Public protocol representations do not change.

Imported created/updated dates normalize to ISO8601 UTC at storage. Invalid dates
become null. Existing timestamps need the bundled resumable metadata repair before
deployment. It preserves content, versions, observation times and read state.
Finish pending writes and generation, then avoid edits through repair/deployment.

**Migrations:** 0036_cursor_generations.sql adds interactions/browse change domains
and cursor indexes. After schema migration, run
`node --import tsx scripts/normalize-import-dates.ts --remote` for source installs,
or `node normalize-import-dates.mjs --remote` for Worker archives, before deploying.
The current updater and deploy-all run this step. Older running updaters need the
explicit command after declining their deploy prompt. See README upgrade steps.

## 0.49.9 — Explicit private resources

The private API and SDK use camelCase fields and explicit resources. Imported
metadata contains structured values, retains unknown remote members, and falls
back per damaged stored column. Item kind stays fragment or thread after
withdrawal, with publication state in status. Media URLs are absolute and
include the deployment mount. Private errors use code, message, and optional
details. Studio and SDK0.5.0 use private contract4.0.0 together.

This is a hard private API cutover. Update clients with the server. Storage and
public Blygger protocol formats stay intact, including legacy media URLs.
Finish pending writes and generation before upgrading, and avoid edits until
deployment finishes.

**Migrations:** none in this release. Earlier stack releases include 0035.

## 0.49.8 — Conditional item writes

Item reads and creation return a private revision. Item commands require
`expectedRevision` and return the resulting revision. Stale commands return409
with `code: "revision-conflict"`. Text, generation provenance, attachment
membership, and publication changes share the same conditional transition.
Studio keeps the revision tied to its accepted text and serializes its writes.
Private contract version:3.0.0. SDK version:0.4.0.

**Migrations:** 0035 adds the private revision and updates private item polling
invalidation. Finish pending writes, including generation, before this upgrade.
Avoid edits until deployment finishes. Old in-flight writes do not participate
in the new revision checks.

## 0.49.7 — Mounted private API

REST now lives at `{mount}/api`. Set SDK base URLs to that full address. Mounted nodes remove host-root `/api`; replace old REST tokens or request new OAuth consent. MCP audiences stay the same. Private contract version: 2.0.0. SDK version: 0.3.0.

**Migrations:** none.

## 0.49.6 — 2026-10-31

**Migrations: none.**

- REST and MCP invoke shared domain operations after identity verification.
  The shared runner applies scopes, conditional permissions, live extension
  gates, validation, and work budgets. MCP no longer creates internal REST
  requests or multipart forms.
- Both upload adapters supply the same decoded media bytes and metadata.
  Existing duplicate handling, published-item permissions, rollback, retained
  bytes, publication warnings, and background effects remain part of the
  shared operations.
- Server extension read handlers receive a domain context and validated input,
  and return typed outcomes. See `docs/extensions.md` for the callback change.
  Private API payloads, paths, and generated SDK stay stable in this part.

## 0.49.5 — 2026-10-31

**Migrations: none.**

- Authenticated clients can read `/api/capabilities` for canonical endpoints,
  the contract version, available operations, and extension state. Each grant
  can inspect its own capabilities, including a grant with only `reading:state`.
- REST and MCP use each operation's declared scopes and conditional permission
  rules. MCP discovery filters disabled and uncompiled extensions. Execution
  checks current feature state again. Static OpenAPI and SDKs retain all routes.
- MCP hints describe effects rather than HTTP verbs. Live previews spend the
  read budget. Link classification retains read authority and spends the write
  budget because it can fetch remote pages and store its probe cache.

## 0.49.4 — 2026-10-31

**Migrations: 0034** (`versions.kind`, nullable for unresolved legacy rows).

- Normal empty and media-only publications retain their authored kind. They can
  be pinned, restored, forked, and compared without being mistaken for withdrawal
  endcaps. Studio history offers the same pin and restore actions.
- New publications and withdrawals store explicit version state. The migration
  backfills facts supported by retained data and leaves ambiguous old rows
  unclassified. Those rows keep each reader's existing legacy interpretation.
  Frozen publication fields remain unchanged. Old Workers can still insert rows
  during the migration/deploy window.
- Authored-kind reads use stored version state across private reading, public
  pages, feeds, provenance, forks, and mentions. Publishing-history ordering
  includes explicit empty publications and excludes withdrawals.

## 0.49.3 — 2026-10-31

**Migrations: none.**

- Public JSON, OPML, CSS, Studio assets, and legacy media URLs provide ETags
  and conditional GET/HEAD responses. JSON validators cover all emitted data,
  including changelog pin flags and mutable author/origin metadata on pins.
  Legacy random-ID media URLs revalidate rather than promise immutable caching.
- CORS and cache policy apply to actual OAuth responses, public wire errors,
  explicit conditional preflight, and bearer-authenticated private media reads.
  Browser clients can inspect validators, retry delays, supported methods,
  returned locations, and authentication challenges where CORS permits reads.
- Authorization endpoints exclude CORS on canonical and trailing-slash routes,
  including preflight. Early private size-limit errors and MCP origin denials
  have an explicit no-store policy. Native OAuth discovery retains its public
  cache lifetime, and signing-key metadata has an explicit revalidation policy.
- Wrong-method responses include owner grant administration, schema delivery,
  and MCP in their Allow headers. Enabled Webmention reports POST as its method;
  disabled Webmention remains absent.

## 0.49.2 — 2026-10-31

**Migrations: none.**

- Restoring an item version restores its attachment membership with its text.
  Discard restores detached published attachments and excludes unpublished
  additions. Earlier versions retain their media and bytes. A stale restore
  returns 409 without changing text or membership.
- A provenance-only PATCH guards the stored text used to validate its TK scopes.
  A concurrent text change returns 409. A PATCH supplying replacement text and
  matching provenance keeps its existing behavior.

## 0.49.1 — 2026-10-30

**Migrations: none.**

Two contributed Studio changes (Kyle Mathews' #85 and #86) and two end-to-end test fixes. No API, contract or data changes.

- **The studio title links to the reading page** (#86). The site name and
  "blygger studio" in the top bar are now a link, with a visible keyboard focus
  outline.
- **Preloads and polling use TanStack Query's own machinery** (#85). Hovering or
  focusing a Studio link now completes the preload: route loaders warm hopper
  previews, mention source details and reader targets before the page renders.
  The custom polling scheduler and its per-component hooks are gone; live
  collections opt into Query's 15-second polling with visibility handling, and
  Settings and Authorizations refresh on return, reconnect or write without a
  timer. Reader links (quoted layers, body links, breadcrumbs, history, peek
  sources) are router links, so they open in new tabs and preload on intent.
  Hover and focus do not change the browsing trail or log a visit. DB and
  React DB move to 1.0.0-rc.1, Query Collection to 1.5.0 and Query Core to
  5.105.0; DB is now an explicit dependency.
- **`AGENTS.md` is the project instructions file** (#85), with `CLAUDE.md`
  kept as a symlink to it.
- Tests: `reader-browse` waits for the feed to end the walk before re-entering
  an item, and `generated-highlight` runs under the per-test edge identity and
  resets its setting in `afterEach`.

## 0.49.0 — 2026-10-29

**Migrations: 0033** (`browse_log`, `link_probe`; both studio-private). Apply it to every D1 before deploying.

- **Browse the thicket from the reader.** Every quoted layer in an entry, at
  any depth, now says whose it is and opens in the reader; so does any ordinary
  link that names a blyg item (the server looks at the page the link points to,
  §5.8's `rel="alternate"` item document, and remembers the answer for a
  week). An item of a blyg you hold opens at its own address; one you do not
  hold opens at `/peek`, read from its origin with nothing stored, with a
  *subscribe* button. A stub opened that way shows what it responds to, and
  that opens too. Back retraces the descent one entry at a time, and a
  breadcrumb shows the path.
- **Browsing history.** The walk is logged privately (`browse_log`, a tree: each
  step names the step it was reached from) and a *history* pane beside the
  reader (a bottom sheet on a phone) shows this walk and earlier ones, with
  *clear history*. Never on the wire or a public page.
- **Public pages name every nested quote.** `injectNestedProvenance`: the
  provenance line, with a link, now appears on quotes inside quotes too; an
  absent `data-blyg-origin` takes the origin of the layer that baked it. Links
  behave as ordinary links.
- **Links that are not blyg items open in a new tab**, so reading your place is
  kept; and opening an item of a blyg you do not subscribe to shows an alert,
  *You're not subscribed to this blyg — subscribe?*, with the subscribe sheet
  prefilled.
- **Withdrawn posts are background.** The Background lens, a placeholder until
  now, lists withdrawn posts (your own endcaps and the blygs you read); every
  other lens, the sources counts and hopper timelines leave them out.
  `GET /reading` takes `background=true`.
- **A revised post leads with its latest changelog entry.** On a feed card for
  an imported blyg item past its first version the line `V3: …` comes first,
  read from the origin's changelog once the card is on screen (nothing new is
  stored); with no note for that version it says `V3: No changelog entry
  available`.
- New operations: `peekItem`, `classifyLinks` (both `owner:read`), `listBrowse`
  (`owner:read`), `logBrowse` and `clearBrowse` (`reading:state`).

- **A stub's passage is selected in the editor's own preview.** The separate
  chooser pane, which showed the quoted post a second time, is gone. Select
  text inside the stub's quote in the preview and press *quote only this*; the
  passage is written under that quote's `![[id]]`, whichever of several it is.
  On a phone the button *select a passage in the preview* switches panes, and
  the draft returns after the choice. *Quote another passage* adds a whole-post
  quote after the cursor to select from, replacing *add as another quote* and
  *replace the first quote*. Selections inside a nested quote, or while the
  preview is out of step with the draft, offer nothing.

## 0.48.2 — 2026-10-20

**Migrations: none.** Implements protocol 0.4.

- **A mention without the target's page names its item document** (decision
  #85, [blygger-spec#17](https://github.com/blygger/blygger-spec/issues/17),
  Robert Peake's follow-up). §15.2's sixth revision says a sender targets the
  item's `page` when it holds one and otherwise the item document, expanded
  from the target origin's `item` template or the default `items/{id}.json`;
  it must never guess the `f/{id}/`·`t/{id}/` convention. The studio used to
  guess, and called every item of unknown kind a fragment, which a 0.48.1
  receiver refuses for a thread and Soapbox refuses always. Now a subscribed
  origin's stored surface supplies the template with no network; for an
  origin we do not subscribe to, the publish path reads `{origin}blyg.json`
  once per origin with the bounded mention fetch, takes its `item` template
  and its `webmention` endpoint, and falls back to the default address when
  the manifest is missing or says nothing. The endpoint is recorded on the
  outbound row, because delivery finds endpoints through subscriptions and an
  item document carries no `rel="webmention"` for W3C discovery. Stubs,
  transclusions, links, generation sources and forks all take the same path;
  the re-send test on the target's version is unchanged. Mentions already
  queued keep the target they were queued with.

## 0.48.1 — 2026-10-20

**Migrations: none.** Implements protocol 0.4.

- **A Webmention may name a pinned version of an item** (decision #84,
  [blygger-spec#17](https://github.com/blygger/blygger-spec/issues/17), Robert
  Peake). §15.3 step 1 now tests a target by membership: it must resolve, by
  the receiver's own published data, to one of its items. The endpoint
  already accepted an item's page and its item document; it now also accepts
  a pinned version's document (`items/{id}/v{n}.json`) and page
  (`f/{id}/v{n}/`, `t/{id}/v{n}/`, under the version's authored kind). Each
  resolves to the item, and the mention is recorded against the item, never
  a version. A version that is not pinned, or an unknown id, is still 400.
  So is a live page named under the wrong kind (a fragment at `t/{id}/`, a
  thread at `f/{id}/`): the studio answers 404 there, so it is not an address
  this receiver serves. A withdrawn item keeps its authored kind, and the
  item document stays accepted for either kind.
  The mount-prefix check stays, with a comment saying why it is a membership
  test here (this studio never relocates its surface or emits an absolute
  `page`) and what a client that does either must check instead.

## 0.48.0 — 2026-10-19

**Migrations: 0028, 0030, 0031, 0032** — apply them before deploying
(`wrangler d1 migrations apply DB --remote`). 0031 backfills
`version_media` so no live document changes at upgrade. Optional new secret
`TYPESAFE_API_KEY`, needed only to use Jev as the change classifier.
Implements protocol 0.4.

- **Own items in the reading feed get stub ↗, add to hopper and fork**
  (Venkat). Your own entries offered only edit and link post. A stub of your
  own post quotes its live version and cites it with a same-origin `stub_of`,
  which sends no mention (§15.2); a withdrawn post is cited without a quote.
  The lineage sheet now offers these actions on your own posts and says what
  differs.
- **Local mentions on public pages** (Venkat). A fragment or thread page lists
  this blyg's own published items that stub, quote or fork it, each linked
  back, so a transclusion is walkable in both directions on your site. Like
  Responses it is page chrome, never in a document, feed or hash; unlike
  Responses it needs no opt-in, because every row is your own. Only live
  versions count: a quote edited out, or a withdrawn quoter, leaves the list.
- **Attachments per version** (studio#7, Aneesh Sathe; migration 0031). Each
  published version records the attachments it showed. Removing an attachment
  drops it from the next version only; earlier versions keep listing it and
  its bytes keep serving. Before, an attachment appended below a post could
  have its bytes deleted while a published version still listed it.
- **Duplicate uploads return the existing file** (studio#7, Aneesh Sathe;
  migration 0028). The same bytes, type and placement on the same item store
  nothing new; `POST /api/media` answers `200` with `duplicate: true`.
- **Optional change classifier** (Aneesh Sathe; migration 0030). Off unless
  Settings → AI → change classifier names a decision model (Clef or Clef-flash
  on Workers AI, or TypeSafe's Jev). It suggests `typo`, `minor` or `major`
  for a new version in the publish dialog, `refresh` for a republish of the
  same words with no model call, and can lead the change note with that word.
  The label is kept privately with the version; readers see it only as words
  in your note, and no client gives it meaning (decision #83).
- **OPML import** (studio#63, Aneesh Sathe). Import subscriptions from an OPML
  file in Sources, with a preview, per-feed choice, an optional add-to-blogroll,
  and a per-row result. Imported feeds are fetched by the next background poll.
- **Mentions show up as they arrive** (Aneesh Sathe; migration 0032). Verified
  responses, and hiding or showing one, now refresh the public page at once
  instead of after the edge cache expired (up to about six minutes), and the
  studio's mention views re-read only when something changed.
- **Newest Webmention responses first** (Kyle Mathews). Response groups on the
  Webmentions page had come back in random id order.
- **Label grammar: six edge cases fixed** (#70, Aneesh Sathe), found porting
  the renderer to another client, among them a label escaped twice inside a
  generated block and a backtick in one label disabling a later link.
- **Studio on the phone** (Aneesh Sathe): no more random zoom on iOS (fields
  under 16px, double-tap), compact reading cards, full-screen reading, and a
  quieter composer and editor.
- TanStack DB packages updated (Kyle Mathews).

---

## 0.47.0 — 2026-10-17

**Migrations: none.** No config change. Implements protocol 0.4, opened today.

- **Labels on links and quotes: `[[id | text]]` and `![[id | text]]`** (0.4
  §10.1, decision #70; blygger-spec#16, ROADMAP row 66). On a link the label is
  the link text, in place of the target's heading or an excerpt. On a quote
  it is a note for you that keeps a thread's source readable, and it never
  reaches the published quote, `transclusions[]` or provenance. The id comes
  first; the label runs to `]]`, may contain a pipe, and an empty one is no
  label. The picker and *copy [[id]]* now write the long form, labelled with
  the text the link would have shown, so nothing changes until you edit it.
  Search results carry that text as a new `label` field. Labelled forms are
  inert inside code like the rest of the grammar, and fork flattening keeps a
  labelled link's text.
- **Generated text no longer publishes literal brackets** (ROADMAP row 67). A
  model that echoed `[[id]]` or an inline `![[id]]` from its context left raw
  brackets in the post. The generation prompt now asks for none, and any that
  survive are removed before the text reaches the draft, keeping a label's
  words. A quote alone on its own line still quotes, as before (decision #60).
- The bracket grammar is defined once (`src/grammar.ts`) and every reader of
  it, server and studio, builds from there. Code comments now cite protocol
  0.4's sections instead of 0.3's appendix.

## 0.46.3 — 2026-10-17

**Migrations: none.** No config change. **The code is 0.46.2's**, released under
a new number because 0.46.2's tag could not be: the conformance-suite images
that 0.46.2's new `oauth-interop` CI job pins by digest were deleted from
GitLab's registry when GitLab rebuilt the `release-v5.3.2` tag, so that
commit's Check could not pass. Both images are re-pinned to the tag's current
digests. If you upgraded to 0.46.2 from its tag, nothing changes but the
version string.

## 0.46.2 — 2026-10-17 (tagged, never released)

**Migrations: none.** No config change.

- **OAuth clients that leave out `resource` now get a working token** (Kyle
  Mathews, #66; reported as #54). A client that omits the RFC 8707 resource
  indicator, as generic OAuth clients and manually configured MCP proxies do,
  could complete the owner's consent and then fail at the token endpoint with
  `invalid_grant`. The authorization request now defaults to the node's MCP
  resource before login, consent and code issuance, and the consent page shows
  that MCP address. An explicit resource is validated as before, and the
  default grant cannot reach the REST API: REST clients still ask for the API
  resource by name. No new routes, no host-root paths. `docs/oauth-interop.md`
  and `docs/issue-54-cloudflare-mcp.md` have the findings and the Cloudflare
  portal setup.
- **Hover text on the editor toolbar** (#48). The `[[`, `![[` and `[TK]`
  buttons had labels for screen readers only; each now says what it does when
  pointed at, and *attach image* does too.
- **CI:** a new `oauth-interop` job runs MCP Inspector 2.10.1 and selected
  OpenID Foundation conformance modules against disposable Workers, with the
  package version and container digests pinned (#66).

## 0.46.1 — 2026-10-13

**Migrations: none.** No config change.

- **Publishing shows at once on public pages.** Since 0.39.0 the edge cache
  kept serving a page's old copy for up to a minute after a publish, a
  withdrawal or a settings change, and a reload could not get past it. The
  cache key now carries the blyg's public revision (the `change_state`
  counters for items, subscriptions, hoppers, settings and feed), so the
  first read after a change goes to a fresh entry. Each public read costs one
  small D1 query. The owner's reading state and thumbs do not move the key.
  Hiding or showing an inbound mention still waits out the 60-second window:
  mentions have no revision counter yet.

## 0.46.0 — 2026-10-12

**Migrations: none.** One default changes: the main menu (`links_position`)
now sits on the **left** unless the owner chose otherwise, so a blyg that never
set it moves its menu from below the content to a left sidebar on upgrade.
Choose *Below the content* in Settings → Links to keep the old place.

- **Settings on one page, in sections**, with a sidebar of anchors: General,
  Feed, Appearance, Links, AI, Network (and Extensions when the build has
  any). The section in view is marked, `settings#ai` and the like link
  straight to one, and on a phone the sidebar is a row of chips under the top
  bar. Under Links, the two menus are named for where they appear: the
  *masthead menu* (your author links) and the *main menu*. Under AI, each
  function's model sits beside its own instructions: TK generation with the
  house style, change notes with auto-drafting, the smart feed with its
  scoring prompt.
- **The front page is chosen by search**, like the main menu's threads, with
  *use latest items* to go back.

## 0.45.0 — 2026-10-12

**Migrations: none.**

- **Your own posts in hoppers.** *Add to hopper…* in a post's ⋯ menu puts it
  in a hopper beside what you have read (or in a new one). A public hopper's
  page shows it as your home page does, once published and not after
  withdrawal; the studio's hopper view lists it with *edit* and *remove*.
  Clients: `PUT /api/hoppers/{id}/items/~own/{itemId}` (the existing route,
  with `~own` in place of a subscription id).
- **Typing no longer greys out publish.** Autosave ran through the same busy
  state as publish and save draft, so every pause disabled both until the save
  returned. It now saves quietly; a publish clicked meanwhile waits for the
  save and publishes the newest text.
- **The side menu, done properly.** On the left or right, one link per line
  in a narrow column; your name and title sit over the content rather than the
  menu; on a phone or a narrow window the menu folds behind a *Menu* button
  under your name instead of falling to the bottom of the page.
- **Find threads by search** when choosing what the links section lists,
  instead of scrolling one long list.

## 0.44.0 — 2026-10-12

**Migrations: none.** The new settings are ordinary settings rows.

- **A links section on every public page** (Settings → links section). It
  lists threads you choose, in your order (an About or Now page, say), your
  public collections, your own links (one per line, `label | url`), and a
  line of standard links: your blogroll as OPML when it lists anyone, *Made
  with Blygger* (blygger.org) and *Find more blygs* (blygger.com). Each group
  can be turned off; the standard links start on. It sits below the content
  by default, so no page moves on upgrade; choose left or right for a sidebar
  on wide screens, which falls below the content on a phone. A listed thread
  that is withdrawn drops out, and the front page's entry links to the root.
  Collections now appear here rather than at the foot of the home page and
  archive, unless that group is off.
- **Settings save after a withdrawal.** A front page or listed thread that
  had since been withdrawn made every later Settings save fail, because the
  form sends each field back. A stored value is now accepted as it is, and a
  withdrawn listed thread is dropped.

## 0.43.0 — 2026-10-12

**Migrations: none.** Both new settings are ordinary settings rows, written
only when the owner changes them.

- **A static front page**, as on WordPress. Choose a published thread in
  Settings → home page, or with *set as front page* in the thread's ⋯ menu,
  and readers arriving at your blyg see it instead of your latest items. You
  edit it like any thread. The latest items move to `{mount}/posts/`, which
  every public page then links to in its header; the address is a setting
  (one lowercase segment; names the blyg already uses, such as `feed`,
  `archive` and `studio`, are refused) and is served whether or not a front
  page is set. The thread's permalink keeps working and names the root as
  canonical. The front page is left off the posts page but stays in
  `feed.xml`, the archive and `items/index.json`, so nothing changes on the
  wire. If it is later withdrawn, the root shows the latest items again. The
  static export saves the posts page too.
- **Canceled reads stay out of the error banner** (#71, Kyle Mathews). TanStack
  Query cancels a pending read during normal updates, and the studio showed
  that as a `CancelledError` banner, intermittently, while editing.

## 0.42.0 — 2026-10-12

**Migrations: `0029_feed_order_and_setup.sql`** (two settings rows, written
only on a node that has published: `feed_order` = `reverse-chronological` and
`setup` = `notice`). Apply it before deploying:
`wrangler d1 migrations apply <database> --remote`. `0028` is reserved for the
duplicate-upload guard (#7) and is not skipped by mistake.

- **A pace-layered home page: the diachronic view** (`docs/pace-layered-feed.md`).
  Items sink as new ones arrive and climb one place with each new version.
  Pins slow the sinking: each unit of pin weight drops an item one of six
  layers (fashion to nature), each sinking at half the speed of the one above.
  An item's weight is its own pinned versions plus half the weight of each item
  that quotes it in a pinned version, out to six hops. An item pinned and
  revised often holds the top. It reads only what is public (changelog, pins,
  own-origin transclusions), so other clients can compute the same order;
  `test/fixtures/feeds/` holds worked histories with their expected orders.
  Only the home page follows it: feeds and the archive stay newest first.
- **The home page order is a setting** (Settings → home page): pace-layered,
  the default for a fresh install, or newest first. A node that has published
  keeps newest first until its owner chooses.
- **Extensions can add home page orders** (`docs/extensions.md`, "Feed
  orders"). An order sees the same public history and returns ids; the page
  shows published items only, once each, and renders every card itself.
  `extensions/feed-example` ("Pinned first") is the template.
- **A setup walk-through** (`/studio/setup`): you, look, home page, writing
  and AI, others, then a review. Every setting shows its current value and
  its default; nothing is saved until the end, and then only what changed.
  A fresh install is greeted with it; a node that had published is told once
  that it exists. Settings can run it again.
- **Discard changes leaves the item clean.** It now restores the published
  version whole, its stub citation included, so a stub whose quote had moved
  on no longer showed "unpublished changes" that neither discard nor publish
  could clear. Publish also writes the version-agreed citation back to the
  working copy, which is how the two drifted apart.

## 0.41.1 — 2026-10-10

**Migrations: none.**

- **TK grammar quoted in code inside a scope is text** (#68). The parser
  skipped code only when looking for an opening `[TK]`, so inside a scope a
  `[TK]` in a code span read as a nested scope and a `[/TK]` as its close, and
  an `impyrt` scope that quoted the grammar could not publish ("nested TK
  scopes are not supported"). Every token search now skips code.
- **The AI box's source links take the page's link colour** instead of the
  browser default (0.41.0's "Drew on …" line).
- **CI** (#67): Check runs its jobs in parallel and scopes a pull request's
  e2e and mutation suites to the files it changes; Release publishes after the
  tagged commit's green Check on `main` instead of rerunning the suite.
  Nothing an operator runs changes.

## 0.41.0 — 2026-10-10

**Migrations: `0027_imported_generated.sql`** (`imported_items.generated_json`,
and the imported-items change trigger recreated to watch it). Apply it before
deploying: `wrangler d1 migrations apply <database> --remote`.

**Protocol: the version key is now `"0.4"`** in the manifest, item documents
and pinned files. This build implements remote generation sources (spec 0.3
§16.3, decision #44), the first construct a receiver must act on to be correct;
it is the build that opens the 0.4 document. Readers accept any 0.x value, so
nothing that reads a blyg changes. A pinned file's content is unchanged; its
`blyg` key reports what the serving deployment implements, as at 0.3.

- **A [TK] scope can draw on any item a quote can name** (#44). Sources
  resolve like a directive: your published items of either kind, then an
  imported item that is current or withdrawn with a pinned snapshot kept.
  Threads and other blygs' items are sources now; drafts, plain RSS (L0) items
  and an id imported from two origins are refused by name. The generator reads
  the local snapshot, never a live fetch: a fragment's text, or a thread as its
  readers see it, quotes included.
- **A remote source is disclosed and notifies.** Its `generated[].sources[]`
  entry carries `origin` and a `cited` frozen when the scope was generated, and
  publishing sends that blyg a mention. A receiver running this build verifies
  it as the new relation **`source`** and lists it publicly as "drew on this";
  a 0.3 receiver reports it failed, which is correct for 0.3. An item that both
  quotes and draws on the same post sends one mention.
- **Imports keep `generated`** verbatim (migration 0027): on
  `GET /api/imports/{sub}/{id}` as `generated_json`, and on
  `GET /api/reading/imported` as `generated`.
- **Studio.** Typing `![[` in a scope's instruction, inline or on its own line,
  opens the picker as a *source* picker. The TK panel lists each scope's
  sources, "draws on Friend's Blyg · excerpt · its author is told", or why one
  would be refused, before you generate. The public "AI-generated" box lists
  remote sources by their citation. The syntax page is updated, including
  decision #60's rule that only the instruction names sources.
- **API:** `relation` on mentions may be `source`; preview scopes carry
  `sources`; `GenerationSource` (`id`, `version`, `origin?`, `cited?`) types
  `generated[].sources[]`.
- The lineage-glyph extension ignores `source` mentions for now.

## 0.40.0 — 2026-10-10

**Migrations: none.** Six contributor PRs, merged together.

**`/api`, all additive:** `GET /api/reading/imported` (#61); `Settings` gains
`custom_theme`, `custom_theme_dark`, `custom_theme_name` and `font` (#58); in
`GET /api/ai/models` a provider's `key_secret` is optional and a Workers AI
provider carries `binding` (#60); the lineage-glyph extension's two reads under
`/api/ext/lineage-glyph/` (#53, 404 unless compiled in and enabled).

### Reading API (Aneesh Sathe, #61)

- **`GET /api/reading/imported`**, under `owner:read`: every imported item,
  newest observed first, with the fields a client authors from (markdown,
  author, signal, hopper ids, the origin's transclusions, `stubOf` and
  `forkedFrom` verbatim, `readVersion`). Paged by an opaque keyset cursor over
  `(observed_at, subscription, id)`, so ties split exactly and a poll between
  two requests never shifts or repeats rows. A cursor the server did not issue
  is a 400; `limit` is 1–100, default 50. For clients such as Blygger Desktop
  that would otherwise need one `/imports/{sub}/{id}` call per row.

### Public pages (Aneesh Sathe, #62, closes #9)

- **A paragraph that is only a bare YouTube link becomes a click-to-play
  poster.** Strict URL rule (YouTube's own hosts, video path shapes, an
  11-character id, no credentials or port). The poster comes from
  `i.ytimg.com` with no referrer; nothing loads from YouTube itself until play,
  and then the player is `youtube-nocookie.com`. The link stays as the caption.
- **An off-origin image that fails to load becomes "Image: alt ↗ (host)"**, a
  link to it (a span inside an existing link, so links never nest).
- Both are done by a page script on screen only: `content_html`, feeds and item
  JSON are unchanged, every version (pinned ones too) gets the same treatment,
  and with scripts off the link is a plain link.

### Theme and typeface (Miguel, #58, roadmap row 4)

**Custom theme.** A *Custom* tile beside the presets opens an editor for the
author's own palette: the same nine values a preset has (`dark` plus `page`,
`paper`, `ink`, `inkSoft`, `rule`, `pencil`, `genBg`, `genRule`), so the public
pages and the studio take it through the same path as any preset. It starts
from whichever preset was showing, previews live, warns when text, secondary
text, links or generated highlights fall below WCAG AA contrast on the paper
(advisory, never blocking), and exports and imports the palette as JSON so a
look can be passed from one blyg to another. **Colours only:** every value must
be `#rrggbb`, checked in the studio and again by the server before it is
stored, so nothing but a colour reaches `style.css`.

**Light and dark.** *Follow the reader's light/dark setting* adds a dark
companion (`custom_theme_dark`): the custom theme then behaves like Auto, with
the author's colours — the light palette in the base block, the dark one under
`prefers-color-scheme: dark`, and the studio flipping with the device the same
way. Most devices switch on their own now, and a custom theme that ignored that
would be a step back from Auto. The pair must be coherent (light `dark: false`,
companion `dark: true`, never a companion without a light half), checked in
the studio and by the server. Without a companion, a custom palette is fixed,
like a preset. A pair exports and imports as `{"light": {…}, "dark": {…}}`.

**A name for the look.** *Name this look* (`custom_theme_name`, optional,
one line, at most 40 characters) labels the Custom tile and travels with the
look when it is shared: `{"name": "Pink Quill", "light": {…}, "dark": {…}}`.
It is shown as text and never reaches the stylesheet.

Switching to a preset
keeps the palette, so switching back restores it; `custom_theme: null` clears
it, and is refused while the theme in use is `custom`.

**Reading typeface.** A choice of eight system font stacks (from Modern Font
Stacks, CC0): Book (the default, unchanged), Transitional, Humanist sans,
Geometric sans, System sans, Rounded, Slab serif, Monospace. Each names fonts
already on the reader's device, so nothing is downloaded and no third party
sees a reader; "no web fonts" still holds. Only `--serif` changes, so all
reading text follows the choice while the apparatus keeps its sans. Unknown
ids are refused (400). Public pages only; the studio keeps its own type.

### AI providers (Aneesh Sathe, #60, closes #8)

- **Cloudflare Workers AI** (studio#8, after Aneesh Sathe's local patch). A
  `workers-ai` provider in `models.json` runs `@cf/…` models on the Worker's
  own `ai` binding, with no API key; Gemma 4 26B, Llama 4 Scout, Llama 3.3 70B
  and Mistral Small 3.1 are listed, and any `@cf/…` id can be typed in. The
  binding is commented out in `wrangler.jsonc` and in what `npm run init`
  writes: uncomment it to offer these models. Nothing runs on it until a model
  is chosen in Settings: still no default model and no fallback. Reasoning a
  model inlines into its answer is removed, and Gemma 4 is asked not to think.
- **OpenAI-compatible endpoints.** An `openai-chat` provider calls any Chat
  Completions endpoint at its `base_url` (OpenRouter, Groq, Together,
  Cloudflare's OpenAI-compatible endpoint, a local Ollama), with its key in a
  Worker secret named by `key_secret`. Add one in `models.local.json`; README §
  AI models has an example. The build now refuses a manifest whose provider
  could not be called: an unknown api, a missing key secret or base URL, a
  base URL that is not https or carries credentials, or a `key_secret` naming
  `OWNER_PASSWORD` or `COOKIE_SECRET`.
- Both spend the daily AI budget like every other provider.
- **API:** in `GET /api/ai/models`, a provider's `key_secret` is now optional
  (absent for Workers AI and keyless endpoints) and a Workers AI provider
  carries `binding`. `configured` means the key is set, the binding is bound,
  or neither is needed.
- Tests never reach real, billed Workers AI (`remoteBindings: false`).

### Extensions (Aneesh Sathe, #53)

- **lineage-glyph**, #35's lineage glyph, hex view and action ring, ported
  onto the extension mechanism. It has a server half (two owner reads), so it is
  compiled in by an operator and never ships in release archives;
  `extensions.json` is unchanged. Hrefs from foreign documents must pass
  `isFollowableUrl`.

### Fixes

- **Composer tools place the caret at once** (Aneesh Sathe, #64). `[TK]`,
  `[[`, `![[`, link from clipboard, scan and the bracket picker placed the caret
  one animation frame late, so anything that selected or typed in between had
  its selection collapsed and appended instead of replacing. This was the CI
  flake in `compose-pwa.spec.ts:179`.

## 0.39.0 — 2026-10-09

**Migrations: `0026_read_state.sql`** (a `read_state` table and five triggers).
Apply it before deploying: `wrangler d1 migrations apply <database> --remote`.

- **Read state for imported items** (Aneesh Sathe, #44 and #45). Reading
  entries show an unread dot. Opening an entry marks it read, and a select mode
  marks several read or unread at once, or the whole feed read. Read state is
  stored per imported item with the version you read, so a new version of an
  item shows as unread again. Marking unread leaves a tombstone, so a stale
  "read" from a client that was offline cannot undo it. It stays in the studio:
  nothing about it reaches the feed, the item documents or other blygs.
- **API:** `PUT` and `DELETE /api/reading/{sub}/{remoteId}/read`, the batch
  routes `POST /api/reading/read` and `POST /api/reading/unread` (up to the
  batch limit in one write), and `readVersion` on `GET /api/reading`. A change
  advances the `reading` revision in `GET /api/changes`. Read state is deleted
  along with its imported item or subscription.
- **A new scope, `reading:state`**, for marking read and unread. A reader app
  that only syncs read state does not need `owner:manage`, which can also
  delete subscriptions, and `owner:manage` does not include read state. Existing
  grants are unchanged; a client that wants read state asks for the new scope.

## 0.38.0 — 2026-10-09

**Migrations: none.**

- **Two extensions come with every release, both off.** Until now releases
  compiled in no extensions, so trying the 0.37.0 mechanism meant building
  from source. Two browser-only ones now ship, each turned on in Settings →
  extensions:
  - **Reading time** puts an estimate at the end of each reading entry's
    byline ("· 4 min", the word count on hover). Words count at 230 a minute,
    Han, kana and Hangul characters at 500.
  - **Inspect** adds "inspect" to an entry's ⋯ sheet: the record this Studio
    holds for it (id, kind, version, state, content hash, `stub_of`,
    `forked_from`, transclusions) and its JSON with the bodies left out, with
    a copy button. It reads your own item or the imported copy through the
    existing API and fetches nothing from the item's origin.

  Neither has a server half or routes, and a test keeps anything that does
  out of `extensions.json`. An operator who wants neither can put
  `{"remove": ["inspect", "reading-time"]}` in `extensions.local.json`. The
  Settings card now appears on every node.

## 0.37.0 — 2026-10-09

**Migrations: none.**

- **Studio extensions** (Aneesh Sathe, blygger-studio#52). A way to run UI
  experiments on a real node without them becoming the reference design.
  An extension is first-party TypeScript in `extensions/<name>/`, compiled in
  only when the operator lists it in a gitignored `extensions.local.json`, and
  then enabled per node in Settings → extensions. Releases compile none in, and
  with none enabled the Studio's markup is unchanged. Extensions get slots on
  the reading entry (byline, ⋯ sheet rows, a sheet of their own) and a page at
  `/studio/ext/<name>` linked from More. Server routes are owner reads only, at
  `GET /api/ext/<name>/…`, behind the owner API's auth, scope and budget
  middleware, and 404 while disabled. Nothing reaches the wire. Read the
  security model in `docs/extensions.md` before compiling one in: an
  extension's UI holds the owner's session. New setting: `extensions` (empty).
- **Fresh installs deploy again** (ruthvik-947, blygger-studio#46). Since 0.28,
  `npm run init` wrote a config without `nodejs_compat`, so a new install's
  first deploy failed with `No such module "node:crypto"`. Init now writes it,
  and CI checks that init's config and `wrangler.jsonc` agree on every runtime
  setting. An install that hit the error can add
  `"compatibility_flags": ["nodejs_compat"]` to its own `wrangler.jsonc`.
- **Autosave keeps one write in flight** (Kyle Mathews, blygger-studio#47).
  Typing that outpaces the backend now merges into the latest pending save
  instead of queueing every snapshot; generate, publish, restore and delete
  still run in order after the saves before them. TanStack DB paced mutations
  replace the hand-written promise queues. Upgrades React DB to 0.5.7 and
  Query DB Collection to 1.4.2.
- **Shared item and hopper reads** (Kyle Mathews, blygger-studio#55). Opening
  an editor makes one item request, and hopper collections share identical
  requests instead of each fetching the same response. A discarded draft no
  longer shows a false read-error banner.

## 0.36.1 — 2026-10-07

**Migrations: none.**

- **Webmention receiver: repeat claims and the verification queue.** The hourly
  caps count rows, and a repeat claim for a source/target pair already stored
  adds none, so the same POST could be sent without limit, each time spending
  two outbound fetches and flipping a verified mention back to pending. A pair
  claimed again within a minute is now refused with a 429, and the stored row
  is left alone. A second cap refuses new claims while 30 are awaiting
  verification (rows touched in the last ten minutes, so a row whose
  verification died ages out). Both 429s now carry their own `Retry-After`
  (the remaining cooldown, or five minutes) instead of a flat hour. The
  per-host, per-domain and global hourly caps and the 30-day prune of failed
  rows (0.4.1) are unchanged.

## 0.36.0 — 2026-10-07

**Migrations: none.**

- **A generated block at the end of a post renders as a block.** A scope
  followed by a single trailing newline (or preceded by a leading one) was
  taken as sharing a paragraph with prose, so its disclosure rendered inline.
  The edges of the document now count as blank lines, whitespace and one
  newline included. `publish_blyg.py` had worked around this by stripping the
  final newline; the workaround is no longer needed.
- **Author URL in settings.** `author.url` in item documents was always the
  blyg's own address. A new `author_url` setting (Settings → profile) sets it;
  blank keeps the old behaviour. Must be an absolute http(s) URL.
- **`[[id]]` links take a heading as their text.** When the target opens with
  a heading (a thread's H1 is its title by convention) the link reads as that
  heading, in plain text; otherwise the quoted excerpt is used as before.
  Frozen into `content_html` at publish, so existing posts are unchanged until
  republished.

## 0.35.1 — 2026-10-07

**Migrations: none.**

- **An absolute `page` is used as it is.** §16.6e lets a blyg's permalinks
  live outside its mount (Soapbox's are WordPress post URLs), but every link
  built from `page` glued it onto the origin, giving
  `https://site/blyg/https://site/archives/…`. That covered reading-view
  source links, quote attribution, stub citations, and the target of every
  mention sent to such a blyg, so a mention to Soapbox would have failed on
  arrival. Found subscribing the official blyg to robertpeake.com.

Protocol: implements 0.3 (eleventh revision), plus the reader half of the
§16.6e 0.4 shape.

## 0.35.0 — 2026-10-07

**Migrations: 0025** (`subscriptions.surface`, plus the subscriptions change
trigger recreated to watch it). Apply it before deploying.

**Reads templated blygs** (spec §16.6e, decision #51; v0.4-plan.md §7.5
M1–M3). A blyg's manifest may now say where its feed, archive index, item
documents and pins live, as absolute or origin-relative URLs and RFC 6570
templates (`item` with `{id}`, `pin` with `{id}` and `{n}`). This is what
lets a WordPress site publish a blyg. The first is Robert Peake's Soapbox at
robertpeake.com/blyg/.

- **Subscribing** stores the locations the manifest declares (NULL means the
  default paths), and the daily manifest read refreshes them. That read now
  happens even for subscriptions you have renamed; your name is still never
  overwritten.
- **Every remote item or pin URL goes through one helper** (`src/surface.ts`):
  the importer, imported history and diffs, stale-quote checks, fork discovery
  and fork lineage, and quote attribution. For an origin you do not subscribe
  to, the default path is tried first and the manifest is read only when that
  fails.
- **Resolution follows `rel="blyg"` to a manifest at any path.** If the
  linked URL is itself a manifest, that is the manifest; otherwise
  `blyg.json` is appended as before. A blyg's identity is the manifest's URL
  minus its last path segment.
- **Mention verification accepts a templated sender.** When an item document
  was served from outside `{origin}items/{id}.json`, the verifier reads the
  sender's own `blyg.json` (a third fetch) and accepts only an exact match
  with its `item` template. A missing manifest, or a URL matching neither,
  fails the claim.
- **Fixed: the verifier took WordPress's oEmbed link for the item document.**
  It accepted any `rel="alternate"` whose type *began* with
  `application/json`, so `application/json+oembed`, which WordPress lists
  first, won. It now requires `application/json` exactly (parameters
  aside).

Our own surface is unchanged and emits no template keys.

Protocol: implements 0.3 (eleventh revision), plus the reader half of the
§16.6e 0.4 shape.

## 0.34.1 — 2026-10-07

**Migrations: none.**

Three studio fixes from Venkat's click-through of 0.34.0.

- **Mentions: the item heading opens its public page.** Responses are shown
  there, so that is where the heading goes, in a new tab. A small "edit" link
  beside it opens the editor, which is where the heading used to go.
- **The top bar's "public page ↗" follows the editor.** While you edit a
  published item it opens that item's page; everywhere else it still opens
  the blyg's home page.
- **Mentions say the public page lags.** Public pages are cached at the edge
  for about a minute (0.33.0, #41), so showing or hiding responses takes that
  long to appear. A note under each item now says so.

Also: the deploy-manifest test no longer assumes every node is on its own
Cloudflare account. The official blyg shares the personal account with
venkateshrao.

Protocol: implements 0.3 (eleventh revision).

## 0.34.0 — 2026-10-06

**Migrations: none.**

**The studio's data layer is rebuilt on shared sources** (Kyle Mathews,
blygger-studio#43). Each kind of record (items, hoppers, reading entries,
subscriptions, mentions and the rest) now has one source per browser tab,
and every list, editor and preview reads from it. An edit made in the editor
shows in the lists at once and rolls back everywhere if the save fails.
Nothing about the API changes.

- **Responses are checked before they are used.** Every response the studio
  loads is parsed with validators generated from the API contract; a
  response that does not match fails that read, keeps the last good rows on
  screen and can be retried.
- **The SDK exports those validators** as `@blygger/sdk/schemas`. The
  addition is additive; the SDK version stays 0.2.0.
- TanStack packages updated: `@tanstack/react-db` 0.5.5,
  `@tanstack/query-db-collection` 1.4.0, `@tanstack/query-core` 5.104.1.

Protocol: implements 0.3 (eleventh revision).

## 0.33.0 — 2026-10-06

**Migrations: none.** **Config: add a block to your own deployment config**
for the public HTML cache (below). Without it the studio works as before,
with only the browser half of the change.

**Public pages are cached at the edge for 60 seconds** (Kyle Mathews,
blygger-studio#41). The homepage, archive, fragment and thread pages, pinned
version pages and public collection pages are served from Cloudflare's
shared cache through a separate `PublicHtml` entrypoint; the studio, the API,
media and every wire file stay uncached. Browsers get a content ETag and
`Cache-Control: no-cache`, so a reload costs a bodyless 304 when nothing
changed. An edit or withdrawal can take up to a minute to reach readers. A
static export run right after an edit can pick up the cached page too.
Enable it by adding this next to `compatibility_date` in your Wrangler
config (the template already has it), and use Wrangler 4.107.0 or later:

```jsonc
"cache": { "enabled": false },
"exports": {
  "PublicHtml": { "type": "worker", "cache": { "enabled": true } }
},
```

After deploying, a second request for a public page should show
`Cf-Cache-Status: HIT`.

**One long subscription URL no longer stops all outgoing Webmentions**
(Kyle Mathews, blygger-studio#42). Delivery looked up each target's origin
with a SQL `LIKE` pattern, which D1 caps at 50 bytes; one subscription with
a longer URL made the lookup throw for every pending mention. Pending
mentions retry on the next delivery pass.

**Search accepts long words.** The same 50-byte cap made a search for a
pasted URL fail. Search now matches words of any length, still ignoring
ASCII case, and treats `%` and `_` as ordinary characters.

Protocol: implements 0.3 (eleventh revision).

## 0.32.3 — 2026-10-06

**Migrations: none.**

**A fork no longer carries `[[id]]` links that re-resolve in the forker's
context** (blygger-spec decision #63, spec §5.6 rule 6 in the 0.3 eleventh
revision). Forking already flattened a thread's quotes from the pinned
document (0.20.0), but inline `[[id]]` links in the copied prose were kept
as written. On publish they resolved against the forker's own blyg and
imports, so a link to an origin the forker had not imported failed publish,
and one that resolved could point somewhere other than what the source
linked. Each link now becomes an ordinary markdown link with the text and
absolute address that the pinned version rendered, in forked fragments and
threads alike. `[[id]]` inside code is left as written. If a link's rendered
anchor cannot be found (the target declares its own `page`), the fork is
rebuilt from the pinned HTML, as it already was when quotes did not line up.

Protocol: implements 0.3 (eleventh revision).

## 0.32.2 — 2026-10-06

**Migrations: none.** Upgrade promptly: the first item is a security fix.

**Mention verification checks the full address, path included** (blygger-spec
decision #61, spec §15.4 step 2 in the 0.3 eighth revision; found by Aneesh
Sathe's conformance toolkit, findings F1 and F4).

- **Two blygs on one host can no longer verify in each other's name.** The
  verifier compared only scheme, host and port, so a document served under
  `example.com/alice/` could claim to be `example.com/carol/`. It now requires
  the item document to have been fetched from exactly
  `{origin}items/{id}.json` for the origin and id it declares.
- **A pinned copy of a stub no longer verifies after the stub is withdrawn.**
  A pin file's address is never the live document's, so a mention whose
  source resolves to a pin fails. Honest senders are unaffected: a source is
  the item's page, whose alternate link names the live document.
- **A mention target on our host but outside our mount is refused** (§15.3).
  On a path-mounted blyg, `example.com/f/{id}/` is not ours when we live at
  `example.com/blyg/`.

Mentions verified under the old rule keep their status until they are re-sent
or re-verified.

**TK output and sources** (decision #60, settling blygger-studio#5).

- **A generation source is only what the instruction names.** A `![[id]]`
  that appears only in a scope's output is no longer recorded in
  `generated[].sources`, because the generator never read it.
- **Publish warns about an unrequested quote in generated text.** An
  own-line `![[id]]` left in TK output still becomes a real quote at publish,
  as in 0.20.1. When the instruction did not name that id, usually because a
  model echoed it, the publish response now says so, since the quoted origin
  was also notified.

**`page` stability is now tested** (decision #56): an item's `page` is the
same across edits and on its withdrawal endcap.

Protocol: implements 0.3 (eighth revision).

---

## 0.32.1 — 2026-10-06

- **Migration 0024 applies on Cloudflare.** As shipped in 0.32.0 it failed on `wrangler d1 migrations apply --remote` with `incomplete input`, because each trigger opened with a `CASE … END;` guard and D1's remote executor ends a trigger at the first `END;`. Local tests apply migrations another way and passed. The guards are now `SELECT RAISE(…) WHERE NOT EXISTS(…)`, which behaves the same; a new test rejects the old shape in any migration. Nothing was applied by the failed attempt, so if you tried 0.32.0, apply again.
- **Migrations: 0024_change_state.sql** (the corrected file). Apply before deploying. Do not deploy 0.32.0.

## 0.32.0 — 2026-10-06

- **Fewer D1 reads (#40, Kyle Mathews).** Studio polls `GET /api/changes`, a set of per-domain revision counters kept by database triggers, and reloads a collection only when its counter moved. `feed.xml` is rendered into the `MEDIA` bucket and served from there with an `ETag` and `304`s, rebuilt in the background when the feed's revision changes (stale-while-revalidate: a reader can get the previous feed while the new one builds). Design, operations and the verification record are in `docs/d1-polling-cache-*.md`.
- **Three crons:** `* * * * *` keeps the saved feed current (it needs **Settings → Canonical site URL**), `*/15 * * * *` polls subscriptions and retries mentions as before, and `0 0 * * *` runs the daily URL repair and mention pruning. A config that still lists only `*/15 * * * *` keeps working: its tick at 00:00 UTC runs the daily work too.
- Before restoring a database backup, read `docs/d1-polling-cache-operations.md`: run `scripts/reset-change-epoch.sql` after the restore.
- **Migrations: 0024_change_state.sql.** Adds the `change_state` row and its triggers. Apply before deploying.

## 0.31.0 — 2026-10-06

- **One response action: `stub`.** A stub is a quote post, a reply, commentary on an excerpt or an inline reply, depending on whether your words go above or below the quote and whether it quotes the whole post or a passage; with no words of your own it is a repost. *Quote selection* is gone from the reading view's ⋯ menu, along with the floating pill and selecting text in an entry to quote it: technically it was always a stub with a passage under the quote.
- **A stub opens quoting the whole post**, whatever its length. 0.30.0 quoted a long post's opening passage, which was rarely the passage wanted.
- **Passages are chosen in the stub editor.** A line under the stub header says what the draft is doing, and *quote a passage instead* shows the post: select a passage and press *quote only this*, which writes it under `![[id]]` as `>` lines. *Quote whole post* takes it out again. Once there is a passage, the next one is added after the cursor as its own quote (*add as another quote*), so a stub can be a running commentary with several passages; *replace the first quote* is beside it. Every passage is checked against the same snapshot publish checks.
- **How stubs work**: an explanation with the four shapes as a table and the `>` syntax opens with a new stub until *don't show this again* is ticked (remembered per device), and from a link on the stub header any time. The syntax page's stub section says the same.
- `POST /api/items` with `mode: "response"` still accepts `selection`, for other clients. Without one, the draft quotes the whole item.
- Migrations: none.

## 0.30.1 — 2026-10-06

- **Live preview no longer throttles editing.** `POST /api/preview` renders a draft and stores nothing, but 0.28 counted it against the owner's write budget (120 a minute); the editor sends one on every pause in typing, so ordinary composing hit "API work budget exceeded" and the preview stalled. It now spends the read budget (1,200 a minute). Real writes stay bounded.
- **The daily sync runs when a feed is unchanged.** A blyg subscription's poll returned on `304 Not Modified` before its daily index sync and manifest-name refresh, so an origin that honours ETags was never re-synced after its first poll; if that first sync failed (as during 0.28.0–0.28.2's DNS-check outage), its index and name stayed stale indefinitely. A 304 now runs the sync when it is due, and a degraded subscription reconciles on one too.
- Migrations: none.

## 0.30.0 — 2026-10-05

The first release since 0.28.2: 0.28.3 and 0.29.0 were deployed but never released, so their entries below ship here too.

- **Subscription names follow their source.** A blyg's manifest title is re-read with the daily index sync, and an RSS feed's channel title on every poll; a name the owner gave is never overwritten (`PATCH` with a `title` makes it the owner's, `title: null` hands it back). Existing blyg subscriptions follow their source; existing RSS ones keep their names. The subscription resource gains `title_follows_source`.
- **Resync all feeds**: a button in the reading header, and `POST /api/subscriptions/poll`, polls every subscription that is not paused, now, degraded ones included.
- Discarding a draft confirms with a green "Draft discarded" toast instead of a red "not found" (the compose list refetched the deleted item). Toasts can be dismissed.
- Stubbing a long item quotes its opening passage instead of starting from an empty quote line that the preview reported as an error.
- The composer counts a thread's characters without the fragment limit, and a compose-list row that only quotes or links shows what it quotes.
- **Migrations: 0023_subscription_title_source.sql.** Adds `subscriptions.title_auto`. Apply before deploying.

## 0.29.0 — 2026-10-05

- **The `[[` / `![[` picker is a panel with real search.** It searched only a 70-character excerpt and the id, so on a node with ~1,400 candidates almost nothing was findable. `GET /api/search` now matches every word anywhere in an item's text, in SQL, with `source=all|mine|imported`, `sub=<subscription>`, `sort=newest|oldest`, paging and a total; rows gain `source`, `kind`, `subscription_id` and `source_title` (`badge` is kept for older clients). What it offers is unchanged: only what publish will accept.
- The picker opens as a non-modal panel at the right (docked at the bottom on a phone, with the draft scrolled into view above it): link or quote named in its header, a source radio, sort, a subscription menu under *imported*, and rows with excerpt, source, kind, age and version. Where you type to search is a new setting, Settings → writing: *automatic* (the default) keeps typing in the editor with a mouse and gives the picker its own search box on a touch screen, where it fills the screen until you pick or cancel; or always *the editor*; or always *the picker*. Source and sort are remembered per device.
- The reading list's swipe hint is hidden on mouse devices (#36, Aneesh Sathe).
- Migrations: none.

## 0.28.3 — 2026-10-05

- **Feed polling and Webmentions work again.** 0.28.0's outbound DNS check called `fetch` with `redirect: 'error'`, which the Workers runtime rejects outright, so on a deployed node every check threw: every subscription poll failed, outgoing mentions stayed queued and incoming ones went unverified. The tests stubbed `fetch` and accepted the mode. The check now uses `redirect: 'manual'` and still fails closed on anything but a 200; a new test refuses `'error'` the way the edge does. Polls, queued mentions and verification resume on their own at the next cron tick after upgrading.
- Migrations: none.

## 0.28.2 — 2026-10-05

- A thread's published `content_html` bakes each transcluded item's HTML verbatim again, as §5.2 and §10.2 specify. 0.28.0 ran the bake through the import sanitizer, which put sanitizer output into the protocol bytes other origins import. Sanitizing stays at every render instead: the public thread pages and version history already sanitize the stored HTML, and the editor's transclusion preview now sanitizes its own output. Threads published under 0.28.0–0.28.1 keep their bytes (published versions are immutable).
- The client access page described a password change as revoking every client authorization. Since 0.28.0 it only logs out Studio sessions; rotating the cookie secret is what revokes them. The page now says so.
- Migrations: none.

## 0.28.1 — 2026-10-05

- Imported HTML keeps the content of tags the 0.28.0 allowlist does not name. 0.28.0 deleted them together with everything inside, so an image inside `<picture>` (Substack's feed markup), text inside `<font>` and `<video>` fallback text all vanished from reading views and transclusion bakes. Unlisted tags are now unwrapped. Active, foreign and raw-text elements (`script`, `style`, `textarea`, `noscript`, `svg`, `math`, `iframe` and the like) are still dropped whole, because unwrapping their content would turn it into live markup.
- Migrations: none.

## 0.28.0 — 2026-10-05

- Bound owner/per-grant REST/MCP work, delegated aggregate work, AI calls with an owner reserve, anonymous client storage and request bodies (migration 0022). Reclaim abandoned unapproved registrations after a configurable grace.
- Keep unused draft uploads private with authenticated no-store previews; published media keeps serving the same bytes through later versions and withdrawal (§5.4). Choosing the avatar needs `owner:publish`. Stub and fork citation links accept only http(s), on write and on render; author links accept http(s) or mailto, and `site_url` only http(s), with stored rows filtered on read. Sanitize remote transclusion bakes and legacy displays, and validate/escape attribution links.
- Check revocation during refresh-token introspection and atomic grant recording. Show full native callback destinations on consent and suppress remote fetch exception text.
- Restrict outbound fetches to public destinations unless explicitly enabled for LAN use; cap streamed bodies and recheck redirects. DNS rebinding remains a deployment gap.
- Sanitize imported editorial HTML at private/public rendering boundaries, prevent stale draft deletion after publication, and patch quadratic Markdown linkification.

**Migrations: 0021_oauth.sql, 0022_security_budgets.sql.** Apply after 0.27.0's 0020. Adds OAuth provider tables, a shared rate limiter,
client authorizations, and revocation state. Enable `nodejs_compat` before deployment.

- Upgrade compatibility: existing owner login cookies are invalidated once. Log in
  again after upgrading. SDK 0.2.0 owner clients must replace a plain `auth` string
  with `headers.Cookie` or a scheme-specific auth callback; bearer clients also use
  a scheme-specific callback. Protected routes require HTTPS except on loopback.
- Clients can use scoped OAuth grants or named manual bearer tokens for REST and MCP.
  The owner approves permissions and manages grants from Studio's Client access page.
- MCP exposes the existing API operations with the same scope checks. The generated
  JavaScript SDK supports owner cookies and bearer tokens in browsers and Node.js.
- Refresh replay, signing-secret changes, and explicit revocation invalidate grants.
  Owner-password reset invalidates browser sessions and preserves delegated tokens.
  Native refresh cleanup can also invalidate another grant's refresh token for the
  same client and owner. Other grants' access tokens retain their own revocation state.
- Mounted discovery is available. Host-root `.well-known` routes remain deferred.
- Security oracles include source-linked laws, model checks, browser probes, a
  controlled two-isolate race, and mutations that verify the enforcement checks.

---

## 0.27.2 — 2026-10-05

**Migrations: none.** `/api` change, additive: `POST /api/items/{id}/generate`
also returns `content_md`, the whole working copy with the scope's new output
spliced in, as saved.

**Generating a TK scope no longer throws away the rest of the draft.** Since
0.10.0, pressing *generate* in the editor replaced the whole draft with just
the scope's output. The server had spliced and saved the full text correctly,
but the editor then autosaved its truncated copy over it. The editor now uses
the returned `content_md`. The studio keeps no history of draft saves, so text
lost this way can come back only from a published version: if the post had
been published before the generate, *discard changes* (or restoring from its
history) brings back the published text. An unpublished draft's surrounding
text is gone.

---

## 0.27.1 — 2026-10-05

**Migrations: none.** The same program as 0.27.0, released.

The release workflow had failed on every tag since 0.21.2, so 0.21.2 through
0.27.0 have no release downloads. The cause was two problems in the test
plumbing, not in what ships. A browser test wrote a screenshot to a path that
exists only on the maintainer's machine. And since 0.26.0, the mutation check
built its temporary tree without `build/models.json`. Both are fixed. Operators
upgrading by tag should take this release; the notes for 0.21.2 to 0.27.0
below still describe what changed.

---

## 0.27.0 — 2026-10-05

**Migrations: 0020** (`items.highlight_override`, nullable). Apply it before
deploying. `/api` changes, both additive: settings gain
`highlight_generated_default`, and items gain `highlight`
(`default` | `show` | `hide`) on read and on `PATCH /api/items/{id}`.

**Highlight generated portions on public pages.**

- **Setting.** Settings → theme has a checkbox: *Highlight generated portions
  by default*. It is off by default, so upgrading changes nothing anyone sees.
- **Look.** When it's on, text written by `[TK]` generation (`blyg-tk-gen`)
  shows in a lightly tinted box with a thin outline. A generated block wears a
  small robot badge on its bottom-left edge, following Brady Dale's convention
  on bradydale.com, and an inline span gets the robot before its first word.
- **Themes.** Every theme names its own tint and outline colour (`genBg`,
  `genRule`), and the automatic light and dark defaults have their own pair.
- **Per post.** A post can override the default from its editor's TK card:
  default, on or off.
- **Presentation only.** The default lives in `style.css`, and a post's own
  choice is a `gen-on` or `gen-off` class on its `<article>`. `content_html`,
  the item document and the feed are unchanged.

**The robot says what the author disclosed.** Hover over the robot badge, or
tap or click it, and a small box opens. It says the author marked the text as
machine-generated, and that this is self-reported and not verified. Under that
it lists the model or models, when the text was generated, and how many of the
blyg's own items it drew on, all taken from the version's `generated[]`.

- **Version-level details.** The details cover the whole version, as §5.7
  does, so a post with several generated passages says the details cover all
  of them.
- **Quoted text.** A generated span inside a quoted item points to that item
  instead.
- **Version carousel.** It carries each version's disclosure along with its
  text, so the box stays accurate after a swap.
- **Mechanics.** The box is one fixed-position element per page, so a feed
  card can't clip it. Escape or a click elsewhere closes it. With scripts off,
  the robot is still drawn, it just doesn't open anything.

---

## 0.26.1 — 2026-10-04

**Migrations: none.** `POST /api/subscriptions` with `confirm: true` now replies
before the initial backfill finishes, so the subscription it returns has not
been polled yet.

**Subscribing no longer hangs on confirm.**

- Confirming a subscription used to copy the source's whole archive, one item at
  a time, before replying. On a large blyg the button sat there for a long time
  and gave no sign that anything was happening. The archive is now copied in the
  background, and its items show up in reading as they arrive. If the copy is
  cut short, the next scheduled poll (within 15 minutes) finishes it.
- The sheet's buttons say `checking…` and `subscribing…` while they wait, and
  the sheet closes as soon as the subscription exists.

**Reading opens on the feed.** Feed and Sources are peer tabs at the top of
reading, where `← sources` used to be: `/reading` is now every source's
timeline, and the sources list moved to `/reading?view=sources` (`/subs` still
redirects there). Every reading screen has the same head under every lens:
the tabs, a title with its count, its own actions and ＋ subscribe. Before,
Background and Smart Feed dropped the back link and the count, so the page
jumped when you switched to them, and ＋ was only on the sources list.

**Subscribing twice to the same source is refused.** A second subscription
imported every item again, and a stub of any of those items then failed with
"ambiguous id imported from multiple sources". `POST /api/subscriptions` now
answers 409 `already subscribed to …` on both the first step and the confirm
step, matching on the resolved origin or feed URL (so a blyg's `feed.xml` added
as plain RSS counts too). This does not remove duplicates a node already has:
delete the extra one from its source inspector.

**The Smart Feed lens says "Coming soon."** It is a placeholder, and it read
as if it worked.

**Every reading card shows where it lives.** A muted citation line under the
body (`↗ host/path`, shortened the way the ⋯ sheet shows it) opens the entry's
source in a new tab. It appears on every card that has a URL, in every
timeline and on the hopper page. Before this, the link was only in the ⋯ sheet,
or on the title when the entry opened with a heading.

---

## 0.26.0 — 2026-10-04

**Migrations: none.** `/api` changes, all additive: settings gain `ai_model_tk`,
`ai_model_changelog`, `ai_model_feed` and `feed_prompt`; new `GET /api/ai/models`.
`ai_model` still works for one release: it reads as the TK model, and writing it
sets both the TK and changelog models.

**A model for each AI function, from three providers.**

- **Settings → AI models** has a model picker per function: TK generation,
  changelog notes and feed scoring, plus a disabled *authoring* row reserved
  for agentic authoring. Your existing model carries over to the first two.
- **The list comes from `models.json`**, which you can edit. Put your changes
  in a gitignored `models.local.json` (same shape) so `npm run upgrade` never
  conflicts, then redeploy. *other…* takes any model id; its provider is
  inferred from the prefix (`claude-`, `gpt-`, `gemini-`). Prebuilt release
  workers carry the shipped list only.
- **Anthropic, OpenAI and Google models all work**, each called directly over
  HTTP like the existing Anthropic call. Set the key for each provider you use:
  `AI_PROVIDER_KEY` (Anthropic), `OPENAI_API_KEY` or `GOOGLE_AI_KEY`. Settings
  shows which keys are set, never their values.
- **Smart feed prompt:** Settings gains a prompt for the future Smart Feed,
  a rubric your AI agent will score new items against. It is saved now and not
  yet used; the agent that reads it, with your signals, is still to be designed.

Shipped list (checked against each provider's model page 2026-10-04): Claude
Fable 5.1, Opus 5.5, Sonnet 5.5, Haiku 4.5; GPT-6 Astra, GPT-6.1 Sol, GPT-6 Luna;
Gemini 3.1 Pro (preview), Gemini 3.8 Flash, Gemini 3.1 Flash-Lite.

Protocol: implements 0.3, unchanged. `generated[].model` was always free text,
so a non-Anthropic model id is valid on the wire as it stands.

---

## 0.25.0 — 2026-10-04

**Migrations: 0019** (the `interactions` table, with a backfill). Apply it before
deploying: `npx wrangler d1 migrations apply DB --remote`. `/api` changes, all
additive: `GET /api/reading` takes `kind=thread|fragment`; new `GET /api/interactions`
(paged, filterable by `kind`) and `GET /api/thumbs`.

**Scaffolding for better reading.** This release telegraphs where reading is
going: a feed your own AI agent sorts and filters from a prompt you write. The
agent is not designed or built yet. What ships is the record it will need.

- **Reading lenses.** Every reading screen has a lens bar: All, Threads,
  Fragments, Background and Smart Feed. Threads and Fragments filter whatever is
  open, a source, a hopper or everything, and the sources list counts follow the
  lens. Background and Smart Feed are placeholders, marked with dashed outlines:
  Background is for procedural staleness updates once the `ignyr` changelog
  directive is designed into the protocol; Smart Feed is for the agent-ranked feed.
- **Interaction log.** A private, append-only record of what you do with other
  people's items: thumbs up, down and cleared, hopper adds and removals, and the
  stubs, forks and quotes you publish. Each act is logged when it becomes real on
  the server, never on a click you abandon, and is keyed by origin and id so it
  survives an unsubscribe. The migration backfills it from current thumbs, hopper
  memberships and your published versions. It is never published.
- **more → signals.** Your current likes and dislikes, and the activity log,
  newest first.

Protocol: implements 0.3, unchanged. Nothing in this release is on the wire
(decisions #11 and #12: AI, identity and editorial convenience never are).

---

## 0.24.0 — 2026-10-04

**Migrations: 0018** (adds `hoppers.description`). Apply it before deploying:
`npx wrangler d1 migrations apply DB --remote`. `/api` change: hoppers gain
`description`, and `PATCH /api/hoppers/{id}` accepts it (an empty string clears it).

**Public hoppers are now findable.** A public hopper has had its own page since
v0.2, but nothing on the site linked to it.

- **Collections:** the homepage and archive list your public hoppers, each with
  its item count and description. A hopper never appears in your feed, as before
  (decision #12).
- **The hopper page wears the site's header and masthead**, says how many items
  it holds from how many sources, and carries a description, title and social
  metadata like every other public page.
- **Fixed:** the page's "Home" link pointed at the host root, which on a
  path-mounted blyg is not the blyg.
- **Description:** each hopper takes an optional one-line description in its
  settings, shown on the public page and in Collections.

Protocol: implements 0.3, unchanged.

---

## 0.23.0 — 2026-10-04

**Migrations: none.** `/api` change: `GET /api/freshness` entries gain `behind`, and the
list now comes stalest first. Additive; regenerate the SDK if you use it.

**Stale quotes move out of compose into a new *updates* tab.**

- The warning banner at the top of compose is gone. It listed every thread
  whose quotes had fallen behind, which read as a to-do list, and acting on
  each alert as it came would publish a flood of trivial versions.
- **updates** sits after *mentions* in the tab bar. It lists the same threads,
  stalest first, each with how far behind it is: "4 versions behind · 2 stale
  quotes", and "needs editing" when a republish would fail.
- Staleness is the versions a thread's stale quotes have missed, summed. One
  quote three versions behind and another one behind make a thread four behind.
- The page states the norm it is built for: refresh items in batches, stalest
  first, when they have drifted far enough, rather than one version per alert.
  The same ordered queue is meant for a future maintenance agent.

Protocol: implements 0.3, unchanged.

---

## 0.22.0 — 2026-10-04

**Migrations: none. No API, contract or data changes** — this release touches
the studio's front end and the static files the Worker serves for it.

**The studio is redesigned for the phone**, after the owner console of
aneeshsathe.com ("Thicket Console"): a top bar, a bottom tab bar (a left rail
on wide screens), cards, pill controls and bottom sheets. Every existing
control and confirmation keeps its wording.

- **It wears your theme.** The reading theme in Settings now paints the studio
  as well as the public pages — one setting, the same six themes plus Auto.
- **Five tabs:** reading, compose, hoppers, mentions, more. *More* holds
  settings, syntax, the public page, log out, and the update notices.
- **Reading works like NetNewsWire:** a list of sources (all, my blyg, your
  hoppers, every subscription with its status and count) opens into each
  source's timeline. A source's ⓘ panel pauses, resyncs, lists in the
  blogroll or deletes it — `/subs` now redirects to reading. Entries keep every
  action; the rarer ones live under ⋯. Select text in an entry and a *quote
  selection* button appears. Swipe a source ← for its panel, → to pause;
  swipe an entry → for 👍, ← to stub.
- **Compose and the editor:** filters over your items (drafts, unpublished
  changes, public, withdrawn); rows that expand to quick edit and act; a
  *published* banner with **copy + link** (the text plus its permalink, for
  pasting into other apps) and **share…**; on phones the editor swaps between
  draft and preview, with its actions in a bottom bar.
- **New writing tools, all in the browser:** *link from clipboard* strips
  tracking parameters and links the selected words; pasting a URL over
  selected text links it; *scan text* points you at your phone's own text
  scanning (iPhone: long-press → Scan Text; Android: the keyboard's scan or Lens
  button, or Google Lens). An **optional**, per-device setting adds on-device
  photo scanning with Tesseract.js, loaded from jsDelivr only when used.
- **Every browser `confirm`/`prompt`/`alert` is now an in-app sheet.**
- **Installable:** a web app manifest and a service worker that caches only the
  app shell (never `/api`), so the studio can live on a phone's home screen.

---

## 0.21.2 — 2026-10-04

**Migrations: none.**

**Five fixes found by the conformance toolkit** (blygger-spec#11, by Aneesh
Sathe), each reproduced on 0.21.0.

- **A feed that drops every new entry no longer strands a reader** (#27). Any
  gap in the feed window now triggers the index diff, as §13.2 says. Before,
  the reader also needed a new entry in the feed, and otherwise stayed stale
  until the daily sync.
- **A stub's version agreement matches its target by origin as well as id**
  (#28). A local item sharing a remote target's id could overwrite
  `stub_of.version` with its own version.
- **Forking an older client's thread keeps the author's own `>` lines** (#29).
  Lines after a quote directive are treated as an attached excerpt only when
  the pinned bake is marked partial.
- **A fork of a remote pin cites the pinned page when the origin serves one**
  (#30), as a fork of our own pin already did. The JSON file stays the
  citation when there is no page, since pinned pages are optional (§8.4).
  Existing forks keep the citation frozen when they were made.
- **`feed.xml` carries `<dc:creator>`** when the author name is set (#31,
  §7's SHOULD).

Protocol: implements 0.3, unchanged.

---

## 0.21.1 — 2026-10-04

**Migrations: none.**

**Blyg feeds subscribe in strict RSS readers.** Contributed by akashtattva (#33).

- `feed.xml` renders in a fixed number of database queries instead of several
  per item. Live feeds were slow enough that some readers timed out and called
  them invalid.
- Public pages advertise the feed with an absolute URL and the blyg's title, so
  pasting a blyg's address into a reader finds it.
- The feed carries an `atom:link rel="self"`, and its `<description>` falls back
  to the site title when the bio is empty.
- The feed and the public pages now share one loader for quote provenance, so
  they cannot disagree about whose quote a blockquote is.

Protocol: implements 0.3, unchanged.

---

## 0.21.0 — 2026-10-03

**Migrations: none.**

**Every changelog note is confirmed before a new version publishes**, and the
studio can write one for you.

- When you publish version 2 or later with a note, a *Version N* dialog shows
  the note under **Change** for a last edit, with **Confirm** and **Cancel**.
  This happens whether you typed the note, made it with *draft note*, or let
  the studio draft it. **Cancel** publishes nothing.
- A new setting, **Automatically generate changelog notes when publishing a new
  version** (Settings, under the AI model; off by default because it uses your
  AI key), drafts a note from the change whenever you publish with the note
  field empty. You see the draft in the same dialog before anything is
  published.
- A note confirmed exactly as the model drafted it is marked
  `"generated": true` in the changelog (§16.6c). Once you edit it, the words
  are yours and carry no mark.
- Version 1 never asks, since there's no earlier version to describe. With the
  setting off and an empty note, publishing works as before, with no dialog.
- The dialog covers every way to publish a new version of an existing item:
  the full editor, quick edit, and *publish*/*republish* in the item list.

## 0.20.2 — 2026-10-03

**Migrations: none.**

- **The feed can no longer be broken by a pasted character** (studio#15, part 3).
  Characters XML 1.0 forbids (C0 controls other than tab and newline, U+FFFE and
  U+FFFF, and unpaired surrogates) used to pass straight into `feed.xml`. One of
  them makes most feed readers reject the *whole* feed. They are now filtered
  wherever the feed is written. Publish also strips them, along with this
  client's internal marker characters, from the published text; your working
  copy keeps what you typed.
- **Excerpts never cut a character in half** (studio#15, part 2). Feed titles,
  citation excerpts and card previews used to be able to end in half an emoji,
  which readers show as �. Truncation now cuts between whole characters.
  Charset-aware imports (part 1) are still open.
- **`npm test` passes on an operator's install** (studio#1). Two tests asserted
  that `wrangler.jsonc` was still the shipped template, so every correctly
  configured install failed them. That check now runs only in this repository's
  CI (`npm run check:template`).
- **Local migrations have a reserved range** (studio#10). Number your own
  migrations from `9000_`; upstream will never use `9000_`–`9999_`. See the
  README section "If you fork this". CI enforces the range on this repository.

## 0.20.1 — 2026-10-03

**Migrations: none.**

- **A `![[id]]` left on its own line in TK output becomes a quote at publish
  again.** This is a provisional ruling (session 33): the protocol notes read
  it as a real transclusion, and 0.17.0's change that made it inert (studio#5)
  is reverted until the spec settles it. Code stays exempt (§10.1).
- **"TK transcludes are not yet implemented"** replaces "unresolvable source"
  when a `[TK]` scope names an imported item or a thread. Those ids are valid;
  using them as generation sources arrives with remote generation sources
  (decision #44). A draft, a withdrawn item, or an unknown id still gets an
  "unresolvable source" error that says why.

## 0.20.0 — 2026-10-03

**Migrations: none.**

**A fork starts from the pinned document, not from its directives** (decision
#57, spec §16.6f). Forking a thread used to copy its `![[id]]` directives,
which then resolved again in *your* blyg when you published. You could get a
later version of a quote, a publish failure for a source you don't subscribe
to, or quote-mentions sent to other people on your behalf. Now:

- Your fork's own prose is copied exactly. Each quote becomes an ordinary,
  editable blockquote of the text the pinned version baked, closed by a
  *quoted from* line that links the quoted item. Nested quotes become nested
  blockquotes, and a partial quote keeps its passage.
- The fork inherits no `transclusions[]` and sends no quote-mentions. If you
  want a live quote, write the `![[id]]` yourself.
- Generated text stays disclosed. It comes back as `[TK]impyrt=…[/TK]`, with
  the model where the source recorded one, so the fork republishes it as
  generated. This also fixes fragment forks, which dropped `generated[]`
  before.
- If the source's markdown and its pinned HTML don't line up, the fork is
  rebuilt entirely from the pinned HTML. Exact prose gives way before a
  disclosure does.



**Migrations: none.**

- **The composer autosaves** (studio#23), like the full editor. Before this,
  text typed on the home page reached the server only through *save draft*,
  *publish*, *Full Editor* or an in-app navigation, so a crashed tab or a closed
  laptop lost it. The first save, which creates the draft, waits for a
  three-second pause and at least eight characters, so a stray keystroke
  doesn't leave an empty item behind. After that, edits save 400 ms after you
  stop typing.
- **Image alt text keeps escaped characters** (studio#6). `![a \* b](…)` now gets
  `alt="a * b"`, the same as the text outside an image. Before this the escape
  disappeared, because markdown-it 14 represents escapes and entities as a token
  type the default image renderer skipped.



**Migrations: apply `0017_imported_lineage.sql`.** It adds two nullable columns
to `imported_items` and changes no stored values.

**Imports keep what an item answers and descends from** (studio#12). The
importer used to keep a subscribed item's `transclusions` but drop its
`stub_of` and `forked_from`. Both are now stored verbatim, including their
`cited` citations, and exposed on imported items (`stub_of_json`,
`forked_from_json`). A reader can show lineage from local data without
re-fetching each document, and a citation now survives import on another node.
Rows imported earlier fill in when their origin next publishes a version.

**Responses to plain web pages say what they answer** (decision #55, spec
§16.1a). A stub of a feed entry used to cite only the host
(`simonwillison.net`). It now records the feed's name as `source` and the
entry's title as `excerpt`, frozen when the stub is made, as §5.9 specifies for
`stub_of`. Through the API, `PATCH /items/{id}` accepts `cited` on a `{url}`
stub: `retrieved` is required, and `excerpt` is clamped near 200 characters.



**Migrations: none.**

**The bracket and TK grammar now apply only where they should.** Five reports
from studio issues, all in the same code that turns `[[id]]`, `![[id]]` and
`[TK]` into HTML:

- **Code is plain text** (#4; spec §10.1, decision #54). `![[id]]`, `[[id]]`
  and `[TK]…[/TK]` inside a code span or a code block (fenced with ``` or ~~~,
  indented, or inside a list item) are no longer transcluded, linked or treated
  as generation scopes. You can write about the syntax in a blyg, and an example
  id in code no longer fails publish. Code blocks are found with the same
  markdown parser that renders the text, so the two always agree.
- **Inside generated text, `![[id]]` is never a quote** (#5, decision #20). An
  own-line `![[id]]` inside TK output that spans several lines, or inside
  hand-written output, is no longer transcluded or sent a mention.
- **Links never nest** (#13). `[see [[id]]](url)` becomes one anchor whose text
  is the target's label. In an autolink or a bare URL, your `[[id]]` stays part
  of the URL. In an image's alt text it stays literal.
- **The preview resolves links inside generated blocks the way publish does**
  (#14). An unknown id there is now reported in the preview instead of failing
  only at publish.
- **No internal marker characters reach the HTML** (#3). Generated text that
  linkify absorbs into a URL, or that sits in image alt text, now appears as
  plain text. The item's `generated[]` still discloses it.



**Migrations: apply `0016_media_inline.sql`.** It adds `media.inline` and marks
existing images that are already referenced in their item's text as inline.

**No built-in AI model.** This matters only if you have set the
`AI_PROVIDER_KEY` Worker secret (without it, generation has never run and
still reports the missing key). If you set a key and left Settings' model field
blank, generation used to fall back to Claude Opus 5, billed to your key. Now
*generate* and *draft note* ask you to choose one instead (for example
`claude-sonnet-5-5`). Which model you pay for is your decision, so the package
no longer makes it.

**Images belong to the text they are in** (studio#24, and Venkat's report).

- An image uploaded in the Studio is placed in the text and now appears only
  there. Before this it also appeared again at the bottom of the post, and
  stayed on the page after you deleted its line. Deleting the line now removes
  it from the page, the feed and the item's `media` list.
- Images uploaded by other tools through `POST /api/media` are not placed in the
  text, so they are still shown below the post.
- **Removing an attachment.** The editor's attachments list says where each image
  stands (in the text, not shown, or shown below the post), and any image not in
  the text has *remove* (`DELETE /api/media/{id}`). Files that a published
  version still shows are kept, because a media URL must keep serving the same
  bytes (§5.4); the image only leaves the item. Files nothing published shows
  are deleted.
- **Leaving the page while an image is uploading now asks first.** Leaving
  mid-upload saved the "uploading…" placeholder into the draft and left the
  image at the bottom of the page. Any such placeholder left from an abandoned
  page is removed when the editor opens.

**The full editor fills the window.** The draft field used to be a fixed height
inside a pane that stretched to the preview's length, which left the lower half
blank. It now takes the whole pane, and on a desktop the panes start at most of
the window's height.

**`$` in generated text and headings publishes as written** (studio#2). Two
splices used string replacements, so `$&`, `` $` ``, `$'` and `$$` were expanded
as patterns. Both now insert the text verbatim.



**Migrations: none.**

**History for what you read** (decision #40, the reader half). An entry from a
blyg subscription in *reading* now has a *history* toggle. It shows the item's
changelog, read from its origin when you open it: every version's note and
date, which versions are pinned, and which notes the publisher's studio drafted
(`changelog[].generated`).

*See the change* shows a word diff of the markdown between two versions. It is
offered only between versions the origin serves publicly: adjacent pins, and
the last pin against the current version. An unpinned version's text is
withheld at its source (§5.2), and nothing here offers or attempts it.

API: `GET /imports/{sub}/{id}/history` and `GET /imports/{sub}/{id}/versions/{v}`,
both fetched from the origin on demand. The diff is a small dependency-free
word diff (`src/word-diff.ts`) that aligns paragraphs before words, so a long
thread does not become a quadratic comparison.

## 0.14.0 — 2026-10-03

**Migrations: apply `0015_note_generated.sql`.** It adds one column with a
default of 0 and changes no stored values.

**The studio can draft a version's changelog note** (decision #40, spec §16.6c).
In the editor, *draft note* describes the change between the published version
and your working copy. The draft goes into the note field, and you can keep it,
edit it, or replace it before publishing.

- **The depth rule is enforced, not just requested.** When the previous version is
  unpinned, its text is private, so a note may describe the change but must not
  quote that text (§5.2). The prompt says so, and the studio also checks the
  result: a draft that reproduces six or more consecutive words found only in the
  previous version is refused. Between two pinned versions nothing is withheld,
  so the check does not apply.
- **A note you publish unedited is marked `"generated": true` in the changelog.**
  Once you edit it, the words are yours and carry no mark. History in the editor
  shows a *generated* chip on such notes.
- Drafting happens before publish and never inside it, so publishing still needs
  no network. Drafting uses the model and key configured for TK generation.
- **Fixed:** the editor's note field now clears after a publish. Before this, the
  previous note stayed in the field and was sent again with the next publish.

## 0.13.0 — 2026-10-03

**Migrations: none.**

**Text generated somewhere else can be disclosed as generated** (decision #37,
spec §5.7 rule 7). Paste the text, select it in the editor, and click *mark
selection as generated*. You can also type the wrap yourself:

```
[TK]impyrt=the pasted text[/TK]
[TK]impyrt claude-opus-5=the pasted text[/TK]
```

The text publishes as written, in a `blyg-tk-gen` span, with a `generated[]`
entry whose `sources` is empty ("no sources declared"). `model` appears only if
you wrote one, and there is never an `at`: the studio cannot know when someone
else's model produced the text. There is no "external" marker, because the
claim is that the prose is machine-generated, not where the model ran.

An `impyrt` scope's provenance comes from its own grammar, not from the
position-indexed record that generated scopes use. So adding or reordering other
scopes cannot move its disclosure onto the wrong span. It is never regenerated,
and a `![[id]]` inside it is not read as a source reference.

## 0.12.0 — 2026-10-03

**Migrations: none.**

**Stale quotes are visible, and one click refreshes them.** A thread bakes each
quote at the version it held when it published. When the quoted item changes
later, the thread keeps the old words, which is correct (§10.4). Until now
nothing told you it had happened.

- **Compose** lists every published thread whose quotes are behind, with links.
- **The thread editor** has a *quoted snapshots* panel. Each quote shows the
  version baked and the version now available. For a quote from another blyg,
  the panel asks that blyg directly for its current version (decision #33).
  A quote can also be shown as unable to refresh: the source was withdrawn, or
  an excerpt's passage is gone from the new version.
- **Refresh** republishes the thread with the same words and new quotes. A quote
  whose source is ahead of your import resyncs that subscription first. The new
  version's `content_hash` is unchanged, so readers can tell a re-bake from an
  edit (#38). The thread gets a new feed entry, and the sources whose version
  changed get mentions. Refresh is never automatic.
- Refresh refuses when the working copy has unpublished edits. It also refuses
  when republishing would drop a generated-text disclosure that the published
  version carried.

API: `GET /freshness`, `GET /items/{id}/freshness`, `POST /items/{id}/refresh`
(see `docs/api.md` § Quote freshness). The publish handler and refresh share one
code path, so a refresh runs the same lineage check and error mapping.

## 0.11.1 — 2026-10-03

**Migrations: apply `0014_public_page_indexes.sql` after the earlier migrations.**

The public homepage loads published card content, pin numbers, images, and
citation sources in batches. It reuses the avatar and newest published content
for page metadata. Pin links on other public pages now read only pin numbers,
not entire version histories. The rendered HTML and public protocol stay the same.

Indexes support the public item order, pinned versions, item media, and legacy
citation source lookups. The migration changes no stored values. Regression
checks bound query count and rows read with large histories and unrelated data.

## 0.11.0 — 2026-10-02

**Migrations: none from 0.10.0. From 0.8.x, apply `0013_signal_poll_index.sql`
(added in 0.10.0).** Upgrading from 0.8.x or earlier? Read
**[docs/upgrading-to-0.11.md](docs/upgrading-to-0.11.md)** first: it covers
both upgrade paths, path-mounted blygs, how to check the result, rollback,
and the API changes third-party tools need.

Implements protocol 0.3. Public pages, feeds, item documents and the static
export stay compatible with every other blyg.

### If you are coming from 0.8.x: what 0.9 and 0.10 changed

0.9.0 and 0.10.0 were contributed by **Kyle Mathews**
([#21](https://github.com/blygger/blygger-studio/pull/21),
[#22](https://github.com/blygger/blygger-studio/pull/22)), the largest change to
this client since it was split out of `blygger-spec`.

- **The Studio is a React app.** Compose, the editors, reading, subscriptions,
  hoppers, mentions and settings were rebuilt with React, TanStack Router and
  DB, and Base UI. The layout, themes and features are the ones you know. Views
  refresh every 15 seconds while open. The old server-rendered Studio and its
  inline scripts are gone. **Source installs now have a build step.** `npm
  install` runs it, and so do the `deploy` scripts.
- **Saving is safer.** A failed save keeps what you typed, instead of reloading
  the stored draft over it. Publishing waits for the save, autosaves no longer
  overlap, and leaving the editor saves first, staying put if the save fails.
- **`/api` is a documented, validated contract.** 39 operations, defined once
  and published as OpenAPI 3.1 (`/api/openapi.json` for a signed-in owner), with
  a generated JavaScript/TypeScript SDK that runs in browsers, Node and Workers.
  Routes are resource-shaped: POST creates, PATCH edits only the fields you
  send, PUT pins. Bodies are validated strictly. **Several pre-0.9 routes were
  removed with no aliases**; the upgrade guide has the old-to-new table. Auth is
  unchanged: one owner session cookie.
- **Releases carry downloads.** Each GitHub release has a Worker archive with
  migrations built in, so you can deploy with no build, plus the OpenAPI file,
  the SDK package, a manifest and SHA-256 checksums.
- **Tests.** Browser tests on desktop and mobile Chromium (126 now), API
  property tests against independent models, upgrade tests that run the real
  0.8.3 `npm run upgrade`, and checks on the extracted release downloads.

### New in 0.11.0

- **Images resolve correctly between blygs.** Studio published image paths like
  `/blyg/media/x.png` inside an item's `content_html`. A subscriber imported that
  HTML and resolved the path against its own host, so the image was broken in
  their reading feed and in any thread that quoted it. The RSS feed was already
  correct, because §7 requires absolute URLs there. Now:
  - publishing writes absolute URLs into `content_html`, as `[[id]]` links already
    did (§16.2). The markdown source is untouched;
  - importing resolves a fetched item's relative URLs against the source blyg;
  - a quoted snapshot is resolved against its own blyg before it is baked into a
    thread, so it can never be pointed at yours;
  - items already imported are repaired in the background, up to 200 per poll.
  Versions published before 0.11.0 keep their old HTML, because published
  versions are frozen. Subscribers on 0.11.0 repair them on their side.
- **Thread cards on the public feed show the thread.** A card used to be a
  plain-text excerpt with the "thread" label run into the first sentence. It now
  shows the top of the thread's own page, with the same formatting, quotes and
  their provenance lines, and indentation, cut at a fixed height with a fade.
  "THREAD · 2 quoted" is its own label line. Titles, link previews, RSS
  headlines and archive rows still name a thread in its author's own words.
- **Insert an image anywhere while writing.** In both the composer and the
  editor:
  - the attach button inserts at the cursor instead of at the end;
  - typing `/image` on a line by itself opens the picker for that spot;
  - you can paste or drop an image.
  A placeholder holds the spot while the upload runs. `/image` is handled in the
  editor and never reaches the stored text.
- **Releases are cut from tags.** A `v{version}` tag starts the release
  workflow; merging to `main` no longer does, despite what 0.9.0 says below.
- Fixed two start-up races in the browser test harness that failed CI
  intermittently.

## 0.10.0 — 2026-10-01

**Migrations: apply `0013_signal_poll_index.sql`.**

Studio is now a React SPA with TanStack Router, TanStack DB, and Base UI.
Route loaders preload SDK reads. Active views poll the D1-backed API every
15 seconds, pause in hidden tabs, and refresh on focus. Reading loads 25 entries
at a time. Saves stay ordered, failed writes keep local edits, and navigation
waits for pending draft saves. Cached reads never replace unsaved editor text.

The UI keeps the existing themes, navigation, authoring, reading, subscriptions,
hoppers, mentions, settings, history, uploads, bracket search, and TK controls.
Mounted installations load assets within `{mount}/studio/`. The Worker embeds
the assets, so downloaded Worker installations need no extra binding or build.
All old Studio renderers, inline scripts, and SDK compatibility adapters are
removed. Public pages, protocol output, and subscription cron remain unchanged.

Item lists now include optional pinned-version references without loading
history bodies. A signal-order index reduces repeated scans during polling.
SDK 0.1.1 includes this additive response field. CI covers
SPA state, desktop/mobile browser flows, mounted forwarding, draft recovery,
API oracles, source upgrades, and extracted release downloads.

## 0.9.0 — 2026-09-30

**Migrations: none.**

Studio reads and writes through an authenticated OpenAPI Hono API and a
Hey API-generated JavaScript/TypeScript SDK. The existing UI keeps its layout,
and public Blygger protocol output keeps its behavior. Reading batches page bodies, and item
reads keep D1 query counts bounded. The owner API uses resource routes, strict
Zod request validation, boolean preferences, structured item references, and
offset pagination. Partial edits validate before an atomic write. Replaced
private routes are removed, and Studio uses the new routes throughout.
Empty threads retain correct pinned links. Long version histories no longer
share one D1 result row. Reads tolerate malformed stored JSON without changing
it. Mentions page beyond their old caps, and hopper previews load three bodies.
Dependency installation builds the SDK for upgrades from 0.8.3.

Merges to main now publish GitHub releases automatically. Downloads include the
OpenAPI spec, a Worker bundle with migrations and generic deployment config,
and an installable SDK package. A manifest and SHA-256 checksums accompany them.
CI checks versions, contracts, SDK generation, Worker behavior, browser flows,
and extracted release artifacts before publication.

Editors serialize saves and retain current text when a save fails. Publishing
stops after a failed save. A response for older text cannot reload over newer
edits. Independent lifecycle, pagination, and PATCH oracles protect the owner
API, with SDK, browser recovery, mounted routing, and upgrade tests in CI.
Release checks install the SDK in Node and browser projects and verify its
TypeScript declarations. Native generator settings emit Node-compatible imports.
Mutation controls check the production path. Restart tests check persisted
D1/R2 state, and response-loss tests cover committed writes.

## 0.8.3 — 2026-09-29

**Migrations: none.**

**A blyg no longer titles itself "blyg".** The default value of a blyg's title
was the literal string `blyg`, which meant every operator who skipped that
settings field published under the same name. Two unrelated live nodes were
doing exactly that, and the directory at blygger.com listed both as "blyg" —
then briefly held a third submission as a suspected impersonation, queueing a
stranger because of our default.

The default is now derived from the deployment's own address, which is unique
because domains are: a blyg at `blyg.example.com` titles itself `example.com`
until its operator says otherwise. A leading `blyg.` or `www.` is dropped —
neither says whose blyg it is. Your own title, once set, always wins; emptying
it returns to the derivation rather than to a blank.

Deliberately not a made-up human name. "Example's Blyg" would be the client
asserting something its operator never said.

`npm run init` now also writes `site_url` while it has the domain in hand, so a
freshly provisioned blyg has correct absolute URLs and a distinctive title from
its first publish. Re-running init never overwrites a title you have set.

There is an advisory for other client authors at
[blygger.org/start/](https://blygger.org/start/#advisory-do-not-ship-a-generic-default-title):
a default identical across installations destroys information, and the
deployment usually already knows a truer answer.

**`npm run upgrade` now moves between releases, not to the tip of `main`.** The
two halves of the version story disagreed: the studio's update alert compares
against the GitHub releases feed, while the upgrade script merged `main`. An
operator could upgrade, land on unreleased commits, and still be told they were
current — and `CLIENT.version` on `main` between releases is the *previous*
release's number, so "what am I running?" had no meaningful answer. It merges
the newest `v*` tag now, which is the only thing that carries a changelog entry
and therefore the only thing that can tell you whether there are migrations.
Tracking `main` remains a legitimate choice; it is just not what the script
does, and the README says so.

---

## 0.8.2 — 2026-09-29

**Migrations: none.** Presentation only; no published document changes.

**A thread is named in its author's own words.** A thread's `content_html`
contains other people's writing, baked in as transclusion blockquotes. That is
right on the thread's own page, where a quote is shown as a quote with a
provenance line under it. It was wrong everywhere the client had to *name* the
thread in one line, because flattening that HTML to text drops the structure
that made the attribution legible.

Measured on a live node before the fix: of 19 published threads, **5 opened
with a transclusion** — which is the shape the stub action prefills, so it is
the common case. For those five, the browser tab, the search-result heading,
the social card, the RSS headline and the feed-page excerpt were all someone
else's sentence presented as the author's. Others ran the author's prose
straight into a quote mid-excerpt with no boundary, so a card read as one
continuous paragraph by one person when it was two people.

Fixed in one place and used by all four surfaces: the feed card, the page
`<title>`/`og:title`/description, the RSS headline and the archive row. A
thread's card also gained a **quote count** (`⧉2`), which is what now says the
item is longer than the teaser; and a thread that quotes without adding
anything of its own names what it answers instead of borrowing the quoted
sentence.

Nothing here changes the wire. `content_html`, the item document, the feed
description and the static export all keep the quotes, and the thread's own
page still renders them in full with their provenance.

**Also fixed:** a thread mixing whole and partial transclusions mis-paired its
provenance lines, because the injector matched the class attribute as a literal
string — so a partial quote got no line and every following line shifted onto
the wrong quote.

---

## 0.8.1 — 2026-09-29

**Migrations: none.** `versions.transclusions` is JSON text, so the new member
below needs no schema change and every document published before this release
stays valid and unchanged.

**Partial transclusion — quote a passage instead of the whole item.**
Spec §16.4, decision #49. The medium had three registers of borrowing and only
two of them were writable: transclude the whole item for commentary (the stub),
or fork from a pin for a derivative. Quoting a passage as the thing you are
responding to — the common blogging norm — was the missing rung.

**The grammar is adjacency.** A `![[id]]` directive immediately followed, with
no blank line, by a markdown blockquote is a partial transclusion, and the
blockquote is the passage:

```
![[7c9wk2mhq0v3xj8tn5rzfd41bg]]
> Stigmergy is what a protocol looks like from inside, and the
> reason it looks like nothing at all is the point.

Commentary begins after a blank line.
```

A blank line detaches it. That is deliberate and it is why there is no new
sigil: transcluding an item whole and then quoting a bit of it yourself has
been writable since 0.1, and nothing anyone has already written changes meaning.

**The passage must really be in the target.** At publish, the selection must be
a substring of the target snapshot's text content at the version being baked —
tags stripped, whitespace collapsed within a block, block boundaries kept as
line breaks — else a publish error, exactly like an unresolvable directive. A
quote that welds two of the source's paragraphs into one sentence is refused,
because the source has a break there and the quote does not.

**In the studio.** Highlight a passage in the reading view and press
`quote ↗`: you land in the editor with the directive and the passage already
attached, and the passage is checked while you are still choosing it rather
than at publish. Stubbing a long item now prefills an empty quote line instead
of the whole-item form — a suggestion, not a rule; delete the line and the
whole form publishes as before.

**On the page**, a partial quote says *"excerpt of v2"* where a whole
transclusion says *"snapshot of v2"*. Without that a reader cannot tell a part
from the whole: a short quote and a short item look the same.

**On the wire**, the `transclusions[]` entry gains an OPTIONAL `selector` in
the W3C text-quote shape (`exact`, with short `prefix`/`suffix`). **A reader
that ignores it entirely stays conformant** — the passage is baked into
`content_html` like any other transclusion, the relation is still
`transclusion`, staleness is unchanged, and mention verification ignores it as
it ignores `cited`. The bake carries `class="blyg-transclusion blyg-partial"`,
and the second class is how a reader knows this is a part.

This is a 0.3 revision, not a new protocol version: nothing a reader or a
receiver does changes. `PROTOCOL_VERSION` stays `"0.3"`.

**Also fixed:** a thread mixing whole and partial transclusions mis-paired its
provenance lines, because the injector matched the class attribute as a literal
string. Only reachable with a partial in the thread, so no published document
is affected — but the failure mode was attributing one origin's words to
another's, which is worth naming.

---

## 0.8.0 — 2026-09-29

**Migrations: one — `0012_responses_default.sql`.** It adds a nullable
per-item override for the responses list; the backfill is written so that an
upgrade changes nothing that is currently visible on your pages (see below).
Run `npm run upgrade`, or apply migrations and deploy as usual.

**No wire changes.** Everything in this release is presentation, studio
behaviour or packaging. `PROTOCOL_VERSION` is unchanged and no published
document is affected.

### Reading

**A two-pane reader.** Sources on the left, one stream on the right, with
per-source filtering and "Add feed" at the top. Subscriptions left the nav
because the list of them is now where you read them — the page stays, and owns
pause, resume, resync, delete, blogroll membership and poll diagnostics, all of
which the sidebar deliberately does not try to hold.

**Reading entries show the item's address, not an "open" label.** Several
origins stubbing one item were indistinguishable from each other: the body is
what they share and the origin is what they do not.

**The entry's controls are split by what they do.** Composition (`stub`,
`fork`, and the new `link post`, which starts a fragment containing `[[id]]`)
sits apart from the rest (`copy [[id]]`, `copy url`, the address). `stub ↗`
remains the one control that means "I am responding".

### Titles

A titled item is now named the same way on every surface that names it. A
leading heading becomes the linked title on the feed page, in the studio
reader, on the permalink, **and** — new here — in the archive listing and in
the page's own `<head>`. Before this, the archive ran the heading into the body
("On Protocols Protocols are the thin layer…") and so did every social card.
Items remain titleless on the wire (§5.3): all of this is derivation from the
item's own first block, never a new field.

### Social cards

The head has carried `description`, `og:*` and `twitter:card` since 0.4.1. This
release fixes what they *said*: `og:title` is the declared heading where there
is one (and carries no site suffix — `og:site_name` is the tag that says
where), and the description is taken from what follows the heading rather than
repeating it. The pinned-version page and the archive gained an `og:image`;
a pinned page uses the blyg's avatar rather than the item's current
attachments, because its whole promise is the bytes from when it froze.

### Studio chrome

**The nav is a top menu.** Sections are real targets with a hover state and a
filled current tab; `public page` and `log out` are a separate group. Below
640px the bar collapses behind a hamburger.

**A mobile pass over every studio and public page at phone width.** Horizontal
overflow is gone (a single pasted URL used to set the page's minimum width, so
every page scrolled sideways), tap targets are ~44px where they were 18–26px,
and the reading sidebar collapses behind a control that names the source you
are filtered to.

Both collapses are gated on a marker that only a scripted browser sets, so a
browser with JavaScript off gets the full navigation rather than a button that
does nothing.

### Settings

**A timezone for displayed dates.** A Worker's clock is UTC, so an evening post
could show tomorrow's date. The picker is filled by your *browser's* list of
zones and preselects your device's. The wire is unchanged and tested — feed
dates stay RFC-822 in GMT and item documents ISO-8601 UTC; this is what a human
reads on the page.

**A global default for whether items show their responses, overridable per
item.** The old column was two-valued, so "off" and "no opinion" were the same
row and a default could never take effect. Migration 0012 adds the override.
**The backfill is conservative on purpose:** existing explicit opt-ins become
hard overrides and everything else inherits a default that is off, which
reproduces exactly what your pages show today. An upgrade that newly exposed
other people's responses on someone's pages would be a bad day.

**Update alerts, on by default.** The studio compares its own `CLIENT.version`
against the public releases feed and says when you are behind. Nothing about
your deployment is sent — it is a version comparison against a feed, not a
check-in. Dismissable, and switchable off in settings.

### Packaging

**`npm run init` and `npm run upgrade`.** `init` provisions a new deployment
idempotently, picks the Cloudflare account explicitly even when there is only
one, and never sees your owner password (`COOKIE_SECRET` is generated and piped
on stdin). `upgrade` shows what is coming, calls out changed migrations, keeps
your `wrangler.jsonc` on conflict, and gates on typecheck and tests before
offering to deploy.

**The shipped client names no deployment.** The committed `wrangler.jsonc`
carried two Cloudflare accounts, three D1 databases, bucket and worker names,
zones with route patterns, and a comment describing a live production API
surface — a copy of this repo inherited all of it. None of it was a credential
and all of it was already public, so this removes nothing from the world; what
it does is make the artifact honest. Configure your instance in
`wrangler.jsonc` and nothing under `src/`; if you ever have to edit `src/` to
configure an instance, that is a bug in this client, because it breaks your
upgrade path. Please report it.

---

## 0.7.0 — 2026-09-28

**Migrations: none.** Studio UI only; nothing on the wire changes and no
published document is affected.

**The `[[` picker now exists, in all three composers.** `[[id]]` has rendered and
resolved since 0.6.0, but the only way to find an id for one was to know it:
the picker lived inside the thread editor and fired only on `![[` at the start of
a line, while `[[id]]` is legal **inline and in a fragment**. The one construct
you can write anywhere was the one construct with no way to look anything up.

- The palette is now shared by the quick composer, the fragment editor and the
  thread editor, and it distinguishes the two bracket forms: `![[` with only
  whitespace before it on the line inserts a directive over the whole line;
  `[[` anywhere inserts a link in place and leaves the rest of the sentence
  alone. The `!` guard that separates them is the client-side spelling of the
  negative lookbehind the renderer already uses, so an inline `![[` — which
  inside a `[TK]` scope means a source reference — still opens nothing.
- **The directive form is offered in the thread editor only**, because only a
  thread resolves transclusions at publish. In a fragment `![[id]]` publishes as
  literal text, so a picker there would have written a line that does nothing.
  `[[id]]` resolves for both kinds and is offered everywhere.
- One panel serves both forms and both use the same candidate list, because
  `[[id]]` resolves through the same order as the directive — the same set of
  ids, by construction rather than by coincidence.
- A hint line in the palette names which form you are in and what it will do.

**Removed: the palette's dead search box.** It looked like the query field, took
focus and keystrokes, and was wired to nothing — the query has always been the
text you are typing in the editor. It is replaced by the hint line above. This
is half of the "picker has no search" report; the other half, paging past the
first 20 candidates, is still open.

**The thread editor had no discard button at all.** `threadEditPage` computed
`discardBtn` — both branches, with the comment explaining the distinction — and
then never interpolated it, so a thread draft could not be discarded and a
thread's unpublished changes could not be thrown away. The fragment editor
rendered the same control correctly, and every case in the discard test block
used the fragment editor, so the whole control could go missing from half the
studio with the suite green. Fixed, with thread cases added and
`noUnusedLocals` turned on so a control that is built and then dropped is a
compile error rather than a silent gap.

**The picker pages, and says how many there are.** `/fragments/search` capped
at 20 silently, so a blyg with more than 20 quotable items had a picker that
just stopped — indistinguishable from having nothing more to offer. The
response now carries `total`/`offset`/`limit`, the palette states "showing 20
of 63" (or "26 matches, all shown"), and ArrowDown at the bottom of a partial
list fetches the next page instead of sticking. Clicking the count line does
the same. This closes the rest of the reported picker bug.

**Reading entries link out.** Every entry rendered its body and linked to
nothing, so the most ordinary next move — read the whole thing where it lives —
had no affordance and meant copying an origin out of the byline. Each entry now
carries `open ↗`, derived from `sourceTitleAndUrl`, the same rule the stub
gesture already used: the origin's declared `page` wins (§2.3.2, decision #29),
the `f/`·`t/` convention is only a fallback, an L0 entry points at the anchor
its feed supplied, and an own entry points at our own public page. Always a new
tab — the studio holds unsaved composer text. A withdrawn own item offers no
link, because sending a reader to an endcap as "open" promises the text and
delivers its absence.

**Nav order: reading now leads.** Then compose, hoppers, mentions,
subscriptions, settings, syntax. The order follows the shape of a session
rather than the order the features were built in — you arrive to read, and most
writing is a response to something read. Subscriptions moved down beside
settings because it configures the reading feed rather than being a place you
work. The order was never asserted, so it is now.

**A draft can change its mind about what it is.** `PUT /api/items/:id` now
accepts `kind` on a never-published draft, and both editors offer "make this a
thread" / "make this a fragment". The composer's toggle always worked by
deleting the draft and recreating it — safe only because the text lives in the
textarea it was typed into — so past the Full Editor door, where the draft has
attachments, TK scopes and a save history, choosing the wrong kind meant
retyping. The row changes in place instead.

- **Never-published only**, guarded in the handler and again in the SQL. Once
  an item is published its `kind` is a field readers have and history records;
  moving it would make the archive disagree with itself. A **withdrawn** item
  is published by this test — its endcap and its versions are both out there.
- **A stub thread is refused (409), not silently converted.** Only threads
  carry a citation, and a stub is a claim the author made about what they are
  responding to; dropping it as a side effect of a kind switch would discard
  that claim. The error names "clear the stub" as the way through, which is a
  button already in the editor.
- Switching a long thread to a fragment is allowed and publish still enforces
  the 1000-char cap, so the editor's counter shows you are over rather than the
  switch pretending the text is fine.

**`copy [[id]]` in the reader (decision #50).** `[[id]]` has been publishable
since 0.6.0 and pickable from inside a composer since earlier in this release,
but it was unreachable from the one place authors actually meet other people's
items: the reading feed. Raised as a possible collision with decision #27
("one affordance, no lighter sibling") and ruled otherwise — #27's forbidden
sibling was a *response* gesture that did not declare itself, and #32 ruled
`[[id]]` declares nothing, so this is a different act: citing without
responding.

- It is named for what it does, and it sits in the byline beside `open ↗`
  where a copy-permalink would. It is **not** in the actions row with
  `stub ↗` and `fork ↗`: `stub ↗` remains the one affordance meaning "I am
  responding", and a peer in that row would say otherwise by position alone.
  #50 makes that placement semantic rather than cosmetic, so it is pinned by
  tests.
- Offered only where the link would resolve at publish, by `resolveTarget`'s
  order: our own published items, and imported non-L0 blyg items that are
  current or pin-retained. An L0 row has no item document and no version, so it
  gets `open ↗` and nothing else — offering a link there would hand you a
  construct that fails your whole publish later.
- It copies the construct, `[[id]]`, not the bare id: an id alone would make
  you remember a grammar you came to the reader to look up. Where
  `navigator.clipboard` is unavailable (an insecure context), the text appears
  in a selected field instead of failing silently.

**Verification:** 578 tests, `tsc --noEmit` clean, and everything above
exercised by hand against a local node — each bracket form in each composer,
arrow-key paging past the 20-item boundary (no duplicates, selection held), the
thread editor's restored discard button, the reader's new link, and a draft
switched from fragment to thread in place with its text intact, and a real
click on `copy [[id]]` putting `[[<id>]]` on the clipboard.

## 0.6.1 — 2026-09-28

**⚠️ Migrations: one — `0011_outbound_target_version.sql`.** The first release
that needs a database step, which is what that line in every entry is for:

```bash
npx wrangler d1 migrations apply <your-db> --remote
```

**A republish no longer re-notifies every origin it quotes.** Spec 0.3 §15.2 says
a republish re-sends "only for references that are new or whose target version
changed", and adds that "the reference client records the target version per
outbound reference for this purpose" — which was not true. `mentions_out` is keyed
`(item_id, target)` and held only *our* version, so `enqueueOutbound` reset every
row to `pending` on every publish: fixing a typo in a thread re-notified every
blyg it quoted. Harmless at two nodes, rude at eleven, and the spec vouched for
behaviour that did not exist.

- The queue now stores `target_version`, and delivery state resets only when the
  row is new, when the target's version actually changed, or when the caller
  forces it. The comparison is null-safe (`IS NOT`), because a `{url}` stub has
  no target version and two nulls must read as *unchanged* — otherwise a stub of
  a plain web page would re-send on every republish forever.
- **Withdrawal forces a re-send**, and is the only caller that may. §15.7 owes
  the receiver one notification precisely *because* nothing about the target
  changed: it re-verifies, finds a withdrawn document, and marks the mention
  gone. Without the override the new rule would have swallowed the one mention a
  withdrawal exists to send.
- Rows written before the migration have a null target version; a null-to-value
  transition counts as a change, so each pre-existing row re-sends at most once.
  §15.2 allows that explicitly — "a sender that re-sends everything on every
  republish is conformant but noisy" — and one noisy round beats a silent wrong
  answer.

Decision #33's staleness probe needs the same stored fact and is still unbuilt;
the roadmap asks for them together, and this is the half the spec freeze needed.

**Verification:** 531 tests, `tsc --noEmit` clean.

## 0.6.0 — 2026-09-28

**The three constructs the 0.3 freeze was waiting on.** Protocol 0.3 records
them in its §16 as *ruled but not built* — the project's rule is that testing
precedes prose (#21), so the spec text follows this release rather than leading
it. Level moves to **2**, which 0.3 §3 defines as this specification.

- **`[[id]]` is a plain internal link** (§16.2). Inline anywhere in a document,
  resolved at publish by the same order a `![[id]]` directive uses, rendered as
  an ordinary anchor to the target's own page — absolute, because `content_html`
  travels to subscribers. An unresolvable link fails the publish, like an
  unresolvable directive. It is **silent on the wire**: no `transclusions[]`
  entry, no Webmention, no class. In a medium where every other way of citing
  notifies the other side, this is the one that does not, deliberately.
- **`cited` carries a reference's human half** (§16.1). A frozen
  `{source, author?, excerpt?, url, retrieved}` inside `stub_of`, each **remote**
  `transclusions[]` entry, and `forked_from`, on live and pinned documents. It is
  additive and optional: own-origin transclusions are byte-identical to before,
  so every 0.2 document is still a valid 0.3 one. It is self-asserted and never
  authoritative — never read by mention verification, never rendered into
  `content_html`, and a reader that ignores it stays conformant. Why it exists:
  a reference carries identity and no words, so a reader whose target has
  disappeared was shown an id and nothing else, and seven client
  implementations would each have had to invent a label cache.
  - **This also fixes a stale byline.** The provenance line under a baked remote
    quote was rendered from a live join against the subscription, so renaming or
    deleting a subscription silently rewrote what an already-published document
    said about its source. It now reads the frozen citation. A citation that
    changes after publication was never a citation.
  - An **imported** document's own `cited` values are retained verbatim rather
    than recomposed from local guesses. Nothing renders them yet — the
    second-degree reference view does not exist — but a citation discarded on
    import could never be recovered.
- **`generator_url` in the manifest** (§16.6a): one absolute URL to this
  client's source, derived from `CLIENT` exactly as `generator` is. SHOULD, never
  MUST, and readers may not gate on it. It exists because five of the seven
  live client implementations have no locatable repository, and a manifest is
  the one place every blyg is required to be public — so it is the only channel
  through which a directory could ever point an operator at a release page.
- **`level` 1 → 2.** Live nodes were publishing 0.3 constructs while announcing
  level 1. Readers may not gate on the level (§3.2), so this is honesty rather
  than compatibility — it was wrong in the only way a self-report can be, by
  understating what is there.

**Migrations: none.** `cited` rides the reference objects and the two citation
columns migrations 0008 and 0010 already added.

**Verification:** 528 tests, `tsc --noEmit` clean. Documents published before
this release are unchanged and still conformant; nothing is rewritten in place.

## 0.5.0 — 2026-09-28

**A blyg can now decline to receive Webmentions.** Protocol 0.3, unchanged —
§15 is OPTIONAL at every level, and this release is the client catching up to
that. Until now `blygger-studio` had no way to express it: `buildManifest` took
a `webmention: false` option that no caller ever passed, so every deployment
served the endpoint whether its operator wanted one or not. That is the wrong
default to impose on somebody who stood a node up by following a start page.

- **Settings → "Accept Webmentions"**, on by default, so nothing changes for an
  existing node until its operator changes it. Unchecked, the endpoint is
  *withdrawn rather than guarded*: the manifest omits its `webmention` key,
  pages omit both the `<link rel="webmention">` element and the `Link` header,
  and a POST gets **404** — the same answer a static export gives, rather than a
  403 that would imply an endpoint with a policy.
- **A setting, not an `Env` var**, because it has to survive the way these nodes
  actually upgrade: a re-clone carries `wrangler.jsonc` across by hand, and a D1
  setting is never in that path.
- **Sending is unaffected.** A blyg that does not receive mentions still sends
  them when it quotes, stubs or forks someone — the two halves were always
  independent and stay so. Responses already collected stay in the studio.
- `accept_mentions` accepts a boolean, or the strings `"on"`/`"off"`, and
  **rejects anything else with 400** instead of storing it. Any stored value but
  `"off"` reads as on, so a silently-accepted typo would re-open the endpoint an
  operator meant to close.

**Migrations: none** — settings are key/value rows in an existing table.

**Verification:** 515 tests, `tsc --noEmit` clean.

## 0.4.1 — 2026-09-28

**Security hardening of the Webmention endpoint. Recommended for every live node,
and the reason this release exists.** `POST {mount}/webmention` is the only
unauthenticated public endpoint in this program, and as of this month the origins
that advertise it are published in a public directory — so the defaults shipped
here are the ones strangers now find. Protocol 0.3, unchanged. Level 1, unchanged.

- **Rate limit now also counts the registrable domain**, not just the source host,
  at 120/hour. The existing per-host cap of 60/hour was defeated by wildcard DNS:
  `a.spam.example` and `b.spam.example` are different hosts, so a flooder paid one
  DNS label per 60 accepted claims. Both caps apply; the domain cap is the higher
  of the two on purpose, because the domain grouping is a documented heuristic and
  a hosting suffix it does not know about would otherwise cap every site behind
  that suffix collectively.
- **A global cap of 300 accepted claims/hour on the endpoint as a whole.** No
  per-source limit bounds a total: fifty domains sending 119 each sat inside every
  previous cap while spending up to ~11,900 outbound fetches at URLs strangers
  chose — on the deployer's Cloudflare account. Once this cap binds, further new
  claims in that window are refused, so the refusal now carries `Retry-After`.
- **`failed` inbound claims are deleted after 30 days**, on the existing cron.
  They previously accumulated forever, which made an endpoint anyone can POST to
  into an unbounded write surface. `verified`, `gone` and `pending` rows are
  untouched — `gone` in particular is kept deliberately, so that a responder who
  withdraws and republishes is recognized as the same relationship.

**Migrations: none.** Every cap counts columns that already exist, so upgrading is
a redeploy with no database step.

**Verification:** 512 tests, `tsc --noEmit` clean.

## 0.4.0 — 2026-09-28 (untagged)

The rename and the split, recorded here for continuity; there is no tag, because
this changelog did not exist yet.

- This client moved out of `blygger-spec/worker/` into its own repository with all
  59 of its commits, and was renamed **`blyg-ref` → `blygger-studio`**, the name
  people were already using for it in public.
- `CLIENT` (name + version) became a constant of its own, deliberately decoupled
  from `BRAND`: the brand is the protocol's vocabulary, and a client renaming
  itself must not read as a protocol change. This release is the first where the
  client version and the protocol version differ.
- Both outbound user-agent strings are now derived from `GENERATOR`. They had been
  written by hand and had drifted to `blyg-ref/0.2` and `blyg-ref/0.3` on a 0.3.0
  client.
- **Nodes reporting `blyg-ref/0.3.0` are this same software under its old name.**
  Nothing about such a deployment is wrong or broken; it is simply behind, and as
  of 0.4.1 it is behind on the Webmention hardening above.

**Migrations: none.**
