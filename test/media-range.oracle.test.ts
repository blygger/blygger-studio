/** This oracle owns which bytes a media read returns once the reader may read
 * the file, and the inert headers on every served byte. It is checked on the
 * responses of `GET {mount}/media/{id}/{sha256}.{ext}` and owns
 * `src/index.ts#serveMedia` with `src/media-range.ts#byteRange`.
 *
 * ```ts
 * GET media (10 bytes) with Range: bytes=2-5   // → 206, bytes 2..5, Content-Range: bytes 2-5/10
 * GET media (10 bytes) with Range: bytes=-20   // → 206, all 10 bytes: a suffix longer than the file
 * GET media (10 bytes) with Range: bytes=10-   // → 416, a Content-Range naming only the size, 10, never cached
 * GET media with Range: bytes=12-3             // → 200, the whole file: a reversed range is ignored
 * GET media with Range and a stale If-Range    // → 200, the whole file
 * ```
 *
 * Why does `bytes=12-3` on a ten-byte file get the whole file and not 416?
 * Because it is not a satisfiable range that starts past the end: RFC 9110
 * §14.1.1 calls a range whose last position is below its first invalid, and an
 * invalid range set is ignored like any other the server does not take. Only a
 * valid range with nothing in the file earns 416.
 *
 * Three parts decide the answer. The validator: an `If-None-Match` that
 * matches the file's ETag (or `*`) turns the read into 304, and an `If-Range`
 * that is not the file's strong ETag (a weak tag, another tag, a date) sends
 * the whole file. The range set: one `bytes=first-last`, `bytes=first-` or
 * `bytes=-suffix`; several ranges, another unit or anything malformed is
 * ignored. The satisfiable test: a span is satisfiable when it starts inside
 * the file, a suffix when it is longer than zero and the file is not empty.
 *
 * Law `media byte range`: for every read the reader may make, a satisfiable
 * single range answers 206 with exactly those bytes (a span clamped to the
 * last byte) and `Content-Range: bytes first-last/size`; a valid range that is
 * not satisfiable answers 416 with `Content-Range: bytes * /size` and
 * `Cache-Control: no-store`, since it answers this request's range and is not
 * the file (decision by Venkat Rao (GitHub vgururao), 2026-12-21); every other
 * request answers 200 with the whole file, or 304 when `If-None-Match`
 * matches. Every 200, 206 and 416 advertises `Accept-Ranges: bytes`. RFC 9110
 * §14 and §13.1.5; ROADMAP row 190 (Safari and iOS play no video without
 * ranges). Law `media inert`: every response that serves bytes (200 or 206)
 * carries the type the file was stored with, `X-Content-Type-Options:
 * nosniff`, the sandbox CSP `sandbox; script-src 'none'`, and the file's
 * ETag, the same one `If-Range` is compared with. docs/auth-security-oracles.md
 * (an uploaded SVG opened as a document must not run script) and SEC-02 in
 * docs/security-attack-inventory.md.
 *
 * The model reads only the plan: the file's size, the request's range,
 * validators and the file's type. Histories store one file (PNG, SVG or an
 * MP4 clip, empty to 24 bytes past the clip's box, or a clip's JPEG poster,
 * read at its own URL beside the clip) either private, read with
 * the owner cookie, or published inline, read anonymously, and send one to
 * seven requests mixing spans, suffixes, malformed sets and validators. The
 * driver reads the stored ETag from R2 only to spell `If-Range` and
 * `If-None-Match`, and records status, body (as bytes), `Content-Range`,
 * `Accept-Ranges`, a 416's `Cache-Control` and the inert headers of each
 * response.
 *
 * Limits: whether a reader may read at all, and the cache lifetime of every
 * response but a 416, are media-visibility-security's law. Offsets stay below 64, so
 * numbers past `Number.MAX_SAFE_INTEGER` are not sent. Local R2 only.
 */
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import fc from 'fast-check';
import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { makeApp } from '../src/index.ts';
import { testRevisionBody } from './helpers.ts';
import { withOracleStorage } from './oracle-storage.ts';

type Range =
  | { kind: 'none' }
  | { kind: 'span'; first: number; last: number | null }
  | { kind: 'suffix'; n: number }
  | { kind: 'raw'; text: string };
type Request = { range: Range; ifRange: null | 'same' | 'weak' | 'other' | 'date'; ifNoneMatch: null | 'same' | 'star' | 'other' };
type Mime = 'image/png' | 'image/svg+xml' | 'video/mp4';
/** `poster`: the clip is uploaded with a poster, and every request reads the poster (session 106). */
type History = { mime: Mime; size: number; published: boolean; poster: boolean; requests: Request[] };

const RANGE_LAW = 'media byte range', INERT_LAW = 'media inert';
/** Range sets the server must ignore: several ranges, another unit, malformed spellings. */
const MALFORMED = ['bytes=0-1,3-4', 'items=0-1', 'bytes=-', 'bytes=a-1', 'bytes 0-1', 'bytes=0--1'] as const;
const CLIP_BOX = '\u0000\u0000\u0000\u0018ftypisom';

/** The stored bytes: a clip starts with its `ftyp` box, so the upload's byte check accepts it. */
const fileText = (h: History) => (h.mime === 'video/mp4' ? CLIP_BOX : '') + 'abcdefghijklmnopqrstuvwx'.slice(0, h.size);
/** A poster opens with a JPEG's SOI marker, so the upload's poster check accepts it. */
const posterBytes = (h: History) => new Uint8Array([0xff, 0xd8, 0xff, ...new TextEncoder().encode('abcdefghijklmnopqrstuvwx'.slice(0, h.size))]);
/** The bytes the requests read: the file, or its poster. */
const readBytes = (h: History) => (posterOf(h) ? posterBytes(h) : new TextEncoder().encode(fileText(h)));
const posterOf = (h: History) => h.poster && h.mime === 'video/mp4';
/** Bodies are compared byte for byte, one character per byte, since a poster's bytes are not text. */
const latin1 = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join('');
const rangeHeader = (range: Range) => range.kind === 'span' ? `bytes=${range.first}-${range.last ?? ''}` : range.kind === 'suffix' ? `bytes=-${range.n}` : range.kind === 'raw' ? range.text : undefined;

const offset = fc.integer({ min: 0, max: 40 });
const rangeArb: fc.Arbitrary<Range> = fc.oneof(
  fc.record({ kind: fc.constant('none' as const) }),
  fc.record({ kind: fc.constant('span' as const), first: offset, last: fc.option(offset, { nil: null }) }),
  fc.record({ kind: fc.constant('suffix' as const), n: offset }),
  fc.record({ kind: fc.constant('raw' as const), text: fc.constantFrom(...MALFORMED) }),
);
const requestArb: fc.Arbitrary<Request> = fc.record({
  range: rangeArb,
  ifRange: fc.constantFrom(null, 'same' as const, 'weak' as const, 'other' as const, 'date' as const),
  ifNoneMatch: fc.constantFrom(null, 'same' as const, 'star' as const, 'other' as const),
});
const historyArb: fc.Arbitrary<History> = fc.record({
  mime: fc.constantFrom('image/png' as const, 'image/svg+xml' as const, 'video/mp4' as const),
  size: fc.integer({ min: 0, max: 24 }),
  published: fc.boolean(),
  poster: fc.boolean(),
  requests: fc.array(requestArb, { minLength: 1, maxLength: 7 }),
});

type Answer = { status: 200 | 206 | 304 | 416; first?: number; last?: number };
/** RFC 9110 §14 and §13.1.5 for one request, from the plan alone. */
function answer(size: number, request: Request): Answer {
  if (request.ifNoneMatch === 'same' || request.ifNoneMatch === 'star') return { status: 304 };
  const { range } = request;
  // If-Range takes only the file's strong ETag; anything else means "send it all".
  if (range.kind === 'none' || range.kind === 'raw' || (request.ifRange !== null && request.ifRange !== 'same')) return { status: 200 };
  if (range.kind === 'suffix') return range.n > 0 && size > 0 ? { status: 206, first: size - Math.min(range.n, size), last: size - 1 } : { status: 416 };
  // §14.1.1: last below first is an invalid range, ignored like a malformed one.
  if (range.last !== null && range.last < range.first) return { status: 200 };
  return range.first < size ? { status: 206, first: range.first, last: Math.min(range.last ?? size - 1, size - 1) } : { status: 416 };
}

type Seen = { status: number; body: string; contentRange: string | null; acceptRanges: string | null; cacheControl?: string | null; inert?: { type: string | null; nosniff: string | null; csp: string | null; etag: boolean } };
function model(h: History): Observation[] {
  const bytes = readBytes(h), size = bytes.length;
  return h.requests.map((request, index) => {
    const a = answer(size, request);
    const body = a.status === 200 ? latin1(bytes) : a.status === 206 ? latin1(bytes.subarray(a.first!, a.last! + 1)) : '';
    const contentRange = a.status === 206 ? `bytes ${a.first}-${a.last}/${size}` : a.status === 416 ? `bytes */${size}` : null;
    const served = a.status === 200 || a.status === 206;
    const value: Seen = {
      status: a.status, body, contentRange, acceptRanges: 'bytes',
      ...(a.status === 416 ? { cacheControl: 'no-store' } : {}),
      ...(served ? { inert: { type: posterOf(h) ? 'image/jpeg' : h.mime, nosniff: 'nosniff', csp: "sandbox; script-src 'none'", etag: true } } : {}),
    };
    return { checkpoint: `request ${index}`, value };
  });
}

async function driver(h: History, observe: (checkpoint: string, value: unknown) => void) {
  await withOracleStorage(async () => {
    const app = makeApp('/blyg'), origin = 'https://media-range.example.test';
    const receive = async (path: string, init: RequestInit = {}) => {
      const ctx = createExecutionContext();
      const response = await app.fetch(new Request(origin + path, init), env, ctx);
      await waitOnExecutionContext(ctx); return response;
    };
    const login = await receive('/blyg/studio/login', { method: 'POST', headers: { 'CF-Connecting-IP': 'fd00:' + crypto.randomUUID().replaceAll('-', '').match(/.{4}/g)!.slice(0, 7).join(':') }, body: new URLSearchParams({ password: env.OWNER_PASSWORD }) });
    const cookie = login.headers.get('set-cookie')?.split(';')[0];
    if (!cookie) throw new Error('media-range fixture: login gave no owner cookie');
    const owner = async (path: string, method: string, body?: unknown) => {
      body = await testRevisionBody(method, path, body);
      const response = await receive(path, { method, headers: { cookie, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      if (!response.ok) throw new Error(`media-range fixture: ${method} ${path} answered ${response.status}`);
      return response.json() as Promise<{ id: string; revision?: number }>;
    };
    const ext = { 'image/png': 'png', 'image/svg+xml': 'svg', 'video/mp4': 'mp4' }[h.mime];
    const form = new FormData(); form.set('file', new File([fileText(h)], 'file.' + ext, { type: h.mime }));
    if (posterOf(h)) form.set('poster', new File([posterBytes(h)], 'poster.jpg', { type: 'image/jpeg' }));
    let itemId: string | undefined;
    if (h.published) {
      itemId = (await owner('/blyg/api/items', 'POST', { contentMd: 'Range fixture' })).id;
      form.set('itemId', itemId); form.set('expectedRevision', String((await env.DB.prepare('SELECT revision FROM items WHERE id = ?').bind(itemId).first<{ revision: number }>())!.revision));
      form.set('inline', 'true');
    }
    const uploaded = await receive('/blyg/api/media', { method: 'POST', headers: { cookie }, body: form });
    if (uploaded.status !== 201) throw new Error(`media-range fixture: upload answered ${uploaded.status}`);
    const clipUrl = new URL((await uploaded.json() as { url: string }).url).pathname;
    if (posterOf(h) && !/\.p\.mp4$/.test(clipUrl)) throw new Error('media-range fixture: a clip uploaded with a poster was not stored as a poster clip');
    // A poster is read at its own URL beside the clip; the clip is what the text places.
    const url = posterOf(h) ? clipUrl.replace(/\.p\.mp4$/, '.p.jpg') : clipUrl;
    if (itemId) {
      await owner('/blyg/api/items/' + itemId, 'PATCH', { contentMd: `Range fixture ![clip](${clipUrl})` });
      await owner('/blyg/api/items/' + itemId + '/publish', 'POST');
    }
    // The stored ETag spells the validators; it is never a model input.
    const stored = await env.MEDIA.head(url.replace(/^\/blyg\//, ''));
    if (!stored) throw new Error('media-range fixture: the upload stored no object');
    const etag = stored.httpEtag;
    const ifRange = { same: etag, weak: 'W/' + etag, other: '"another"', date: 'Tue, 01 Dec 2026 00:00:00 GMT' };
    const ifNoneMatch = { same: etag, star: '*', other: '"another"' };
    for (let index = 0; index < h.requests.length; index++) {
      const request = h.requests[index], range = rangeHeader(request.range);
      const headers: Record<string, string> = {
        ...(h.published ? {} : { cookie }),
        ...(range === undefined ? {} : { Range: range }),
        ...(request.ifRange ? { 'If-Range': ifRange[request.ifRange] } : {}),
        ...(request.ifNoneMatch ? { 'If-None-Match': ifNoneMatch[request.ifNoneMatch] } : {}),
      };
      const response = await receive(url, { headers });
      const served = response.status === 200 || response.status === 206;
      const seen: Seen = {
        status: response.status, body: latin1(new Uint8Array(await response.arrayBuffer())),
        contentRange: response.headers.get('content-range'), acceptRanges: response.headers.get('accept-ranges'),
        ...(response.status === 416 ? { cacheControl: response.headers.get('cache-control') } : {}),
        ...(served ? { inert: { type: response.headers.get('content-type'), nosniff: response.headers.get('x-content-type-options'), csp: response.headers.get('content-security-policy'), etag: response.headers.get('etag') === etag } } : {}),
      };
      observe(`request ${index}`, seen);
    }
  });
}

/** Which of the plan's requests fall in each named state; computed from the plan, as the model is. */
function reached(h: History): string[] {
  const out = new Set<string>(), size = readBytes(h).length;
  out.add(h.published ? 'a published file' : 'a private file');
  if (size === 0) out.add('an empty file');
  if (posterOf(h)) out.add(h.published ? 'a published poster' : 'a private poster');
  if (h.mime === 'video/mp4') out.add('a clip'); if (h.mime === 'image/svg+xml') out.add('an svg');
  for (const r of h.requests) {
    const range = r.range;
    if (r.ifNoneMatch === 'same' || r.ifNoneMatch === 'star') out.add(range.kind === 'none' ? 'a matching If-None-Match' : 'a matching If-None-Match with a range');
    if (r.ifNoneMatch === 'other' && range.kind !== 'none') out.add('another If-None-Match with a range');
    if (r.ifNoneMatch) continue;
    if (r.ifRange && range.kind !== 'none') out.add(`If-Range ${r.ifRange}`);
    if (r.ifRange && r.ifRange !== 'same') continue;
    if (range.kind === 'raw') out.add('a range set to ignore');
    if (range.kind === 'suffix') out.add(range.n === 0 ? 'a zero suffix' : range.n >= size ? 'a suffix covering the file' : 'a suffix');
    if (range.kind === 'span') {
      if (range.last !== null && range.last < range.first) out.add(range.first >= size ? 'a reversed range past the end' : 'a reversed range');
      else if (range.first >= size) out.add('a span past the end');
      else if (range.last === null) out.add('an open span');
      else out.add(range.last >= size ? 'a span clamped at the end' : range.last === range.first ? 'a one-byte span' : 'a span inside the file');
    }
  }
  return [...out];
}
const STATES = [
  'a private file', 'a published file', 'an empty file', 'a clip', 'an svg', 'a private poster', 'a published poster',
  'a span inside the file', 'a one-byte span', 'a span clamped at the end', 'an open span', 'a span past the end', 'a reversed range', 'a reversed range past the end',
  'a suffix', 'a suffix covering the file', 'a zero suffix', 'a range set to ignore',
  'If-Range same', 'If-Range weak', 'If-Range other', 'If-Range date',
  'a matching If-None-Match', 'a matching If-None-Match with a range', 'another If-None-Match with a range',
];
const req = (range: Range, ifRange: Request['ifRange'] = null, ifNoneMatch: Request['ifNoneMatch'] = null): Request => ({ range, ifRange, ifNoneMatch });
const constructed = [
  { name: 'spans of a private png', enters: ['a private file', 'a span inside the file', 'a span clamped at the end', 'an open span', 'a span past the end', 'a reversed range', 'a reversed range past the end', 'a one-byte span'],
    build: (base: History): History => ({ ...base, mime: 'image/png', published: false, size: 10, requests: [req({ kind: 'span', first: 2, last: 5 }), req({ kind: 'span', first: 4, last: 4 }), req({ kind: 'span', first: 3, last: 30 }), req({ kind: 'span', first: 7, last: null }), req({ kind: 'span', first: 10, last: null }), req({ kind: 'span', first: 6, last: 1 }), req({ kind: 'span', first: 12, last: 3 })] }) },
  { name: 'suffixes and ignored sets of a published clip', enters: ['a published file', 'a clip', 'a suffix', 'a suffix covering the file', 'a zero suffix', 'a range set to ignore'],
    build: (base: History): History => ({ ...base, mime: 'video/mp4', published: true, size: base.size, requests: [req({ kind: 'suffix', n: 3 }), req({ kind: 'suffix', n: 40 }), req({ kind: 'suffix', n: 0 }), req({ kind: 'raw', text: 'bytes=0-1,3-4' }), req({ kind: 'raw', text: 'items=0-1' })] }) },
  { name: 'validators on an svg', enters: ['an svg', 'If-Range same', 'If-Range weak', 'If-Range other', 'If-Range date', 'a matching If-None-Match', 'a matching If-None-Match with a range'],
    build: (base: History): History => ({ ...base, mime: 'image/svg+xml', size: 8, requests: [req({ kind: 'span', first: 1, last: 2 }, 'same'), req({ kind: 'span', first: 1, last: 2 }, 'weak'), req({ kind: 'span', first: 1, last: 2 }, 'other'), req({ kind: 'span', first: 1, last: 2 }, 'date'), req({ kind: 'none' }, null, 'same'), req({ kind: 'span', first: 0, last: 3 }, null, 'star')] }) },
  { name: 'spans of a published poster', enters: ['a published poster', 'a published file', 'a clip', 'a span inside the file', 'a span past the end', 'a suffix'],
    build: (base: History): History => ({ ...base, mime: 'video/mp4', published: true, poster: true, size: 6, requests: [req({ kind: 'span', first: 0, last: 2 }), req({ kind: 'span', first: 9, last: null }), req({ kind: 'suffix', n: 4 }), req({ kind: 'none' })] }) },
  { name: 'a private poster read whole and past the end', enters: ['a private poster', 'a private file', 'a clip', 'a span past the end'],
    build: (base: History): History => ({ ...base, mime: 'video/mp4', published: false, poster: true, size: 2, requests: [req({ kind: 'none' }), req({ kind: 'span', first: 5, last: null })] }) },
  { name: 'an empty file', enters: ['an empty file', 'another If-None-Match with a range'],
    build: (base: History): History => ({ ...base, mime: 'image/png', size: 0, requests: [req({ kind: 'span', first: 0, last: null }), req({ kind: 'suffix', n: 2 }, null, 'other'), req({ kind: 'none' })] }) },
];

const check = (law: string, field: 'range' | 'inert') => (_h: History, trace: readonly Observation[], expected: Observation[]) => {
  for (let index = 0; index < expected.length; index++) {
    const actual = trace[index] as Observation & { value: Seen } | undefined, want = expected[index] as Observation & { value: Seen };
    if (!actual) return differs(want.checkpoint, law, undefined, want.value) ?? pass;
    // The law says nothing of Accept-Ranges on a 304, so it is not compared there.
    const pick = (s: Seen) => field === 'range' ? { status: s.status, body: s.body, contentRange: s.contentRange, ...(want.value.status === 304 ? {} : { acceptRanges: s.acceptRanges }), ...(want.value.status === 416 ? { cacheControl: s.cacheControl } : {}) } : { status: s.status, inert: s.inert };
    const mismatch = differs(want.checkpoint, law, pick(actual.value), pick(want.value));
    if (mismatch) return mismatch;
  }
  return pass;
};
const histories = { arbitrary: historyArb, runs: 25, fixedSeeds: [20261220], states: STATES, constructed };
const corrupt = (pick: (s: Seen) => Seen) => (trace: readonly Observation[]) => trace.map(o => o.checkpoint === 'request 0' ? { ...o, value: pick(o.value as Seen) } : o);

oracleProperty({
  id: 'media-byte-range', owns: ['src/index.ts#serveMedia', 'src/media-range.ts#byteRange'],
  law: { statement: 'For every media read the reader may make, a satisfiable single bytes range answers 206 with exactly those bytes and Content-Range bytes first-last/size; a valid range that is not satisfiable answers 416 with Content-Range bytes */size and Cache-Control: no-store; every other request answers 200 with the whole file, or 304 when If-None-Match matches; 200, 206 and 416 advertise Accept-Ranges: bytes.', authority: 'RFC 9110 §14 and §13.1.5; ROADMAP row 190; Decision by Venkat Rao (GitHub vgururao), 2026-12-20: the range rules as worded, and Accept-Ranges: bytes on every 200, 206 and 416. Decision by Venkat Rao (GitHub vgururao), 2026-12-21: a 416 carries Cache-Control: no-store, and a clip\'s poster is a media read like the clip.', limits: 'Offsets below 64; one file per history; whether the reader may read at all is media-visibility-security\'s law.' },
  histories, resolve: (h: History) => h, model, driver, reached, check: check(RANGE_LAW, 'range'),
  calibrations: [
    { name: 'a reversed range read as past the end', law: RANGE_LAW, history: { constructed: 'spans of a private png' }, corrupt: (trace: readonly Observation[]) => trace.map(o => o.checkpoint === 'request 5' ? { ...o, value: { ...(o.value as Seen), status: 416, body: '', contentRange: 'bytes */10' } } : o) },
    { name: 'a 416 cached for a year', law: RANGE_LAW, history: { constructed: 'spans of a private png' }, corrupt: (trace: readonly Observation[]) => trace.map(o => o.checkpoint === 'request 4' ? { ...o, value: { ...(o.value as Seen), cacheControl: 'public, max-age=31536000, immutable' } } : o) },
    { name: 'a span one byte long', law: RANGE_LAW, history: { constructed: 'spans of a private png' }, corrupt: corrupt(s => ({ ...s, body: s.body + 'x' })) },
  ],
});
oracleProperty({
  id: 'media-inert', owns: ['src/index.ts#serveMedia'],
  law: { statement: 'For every media response that serves bytes (200 or 206), it carries the stored type, X-Content-Type-Options: nosniff, the CSP sandbox; script-src \'none\', and the file\'s ETag.', authority: 'docs/auth-security-oracles.md (uploaded SVG opened as a document); docs/security-attack-inventory.md SEC-02; Decision by Venkat Rao (GitHub vgururao), 2026-12-20: these headers on every served byte.', limits: 'PNG, SVG and MP4 uploads, and a clip\'s JPEG poster, only; the browser\'s handling of the headers is the e2e suite\'s.' },
  histories, resolve: (h: History) => h, model, driver, reached, check: check(INERT_LAW, 'inert'),
  calibrations: [
    { name: 'a poster served as the clip it stands beside', law: INERT_LAW, history: { constructed: 'spans of a published poster' }, corrupt: corrupt(s => ({ ...s, inert: s.inert && { ...s.inert, type: 'video/mp4' } })) },
    { name: 'an svg served without its sandbox', law: INERT_LAW, history: { constructed: 'validators on an svg' }, corrupt: corrupt(s => ({ ...s, inert: s.inert && { ...s.inert, csp: null } })) },
  ],
});
