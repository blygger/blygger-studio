/** This oracle owns which rendered clips name a poster, checked on the HTML
 * `renderMarkdown('![alt](url)')` returns. It owns
 * `src/media-poster.ts#posterUrl`; the rest of the player (its size, its
 * fallback link) is the renderer's, tested in `test/video-clips.test.ts`.
 *
 * ```ts
 * renderMarkdown('![](https://b.example/blyg/media/k3/<sha256>.p.mp4)') // → <video … poster="https://b.example/blyg/media/k3/<sha256>.p.jpg">
 * renderMarkdown('![](https://b.example/blyg/media/k3/<sha256>.mp4)')   // → <video …> with no poster
 * renderMarkdown('![](https://b.example/blyg/media/k3/<sha256>.p.mp4#t=2)') // → poster="…/<sha256>.p.jpg": the path decides
 * ```
 *
 * Why does `…/<sha256>.P.MP4` play as a clip but get no poster? A clip is any
 * address whose path ends in a video type, in either case (row 190), but only
 * the studio writes a poster clip, and it writes `.p.mp4` or `.p.webm` in lower
 * case under `media/{id}/` with a 64-digit lower-case digest. A poster named
 * for any other spelling would point at a file nobody stored, and a player
 * whose poster fails to load shows nothing at all, which is worse than the
 * first frame.
 *
 * Two parts decide it. The clip test: the path ends `.mp4` or `.webm`, case
 * ignored, or the address draws as an image. The poster form: the path ends
 * `/media/{id}/{sha256}.p.{mp4|webm}`, id in lower-case base32 letters and
 * digits, digest 64 lower-case hex digits. A query or a fragment is not part
 * of the path, so it neither earns nor costs a poster, and is not carried to
 * the poster, which is the `.p.jpg` beside the path.
 *
 * Law `clip poster`: for every clip whose path is in the poster form, the
 * player carries `poster=` the address with its query and fragment dropped
 * and `.p.{ext}` replaced by `.p.jpg`; no other video carries a poster, and an
 * address that is not a clip draws as an image. Decision by Venkat Rao
 * (GitHub vgururao), 2026-12-21, from his report that uploaded clips showed a
 * blank first frame.
 *
 * The model reads only the plan's parts of the address. Histories vary every
 * part on both sides of the form: host, the folder before `media`, the id's
 * case and alphabet, the digest's length and case, the marker (`.p`, none, or
 * `.q`), the extension and its case, and a query or fragment. The driver
 * renders one image line and records the first element's tag, its `src` and
 * its `poster`.
 *
 * Limits: addresses are ASCII with no character markdown-it would percent-
 * encode or escape, so the rendered attribute is the address as written; a
 * relative address is not generated, since uploads insert absolute ones.
 */
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import fc from 'fast-check';
import { renderMarkdown } from '../src/markdown.ts';

type Plan = {
  host: string; folder: 'blyg/media' | 'media' | 'files'; id: 'k3n5q7' | 'K3N5Q7' | 'k3-5q7';
  digest: 'lower' | 'upper' | 'short'; marker: '.p' | '' | '.q'; ext: 'mp4' | 'webm' | 'MP4' | 'png'; tail: '' | '?v=1' | '#t=2';
};
const LAW = 'clip poster';
const DIGEST = { lower: 'ab'.repeat(32), upper: 'AB'.repeat(32), short: 'ab'.repeat(31) + 'a' } as const;
const address = (p: Plan) => `https://${p.host}/${p.folder}/${p.id}/${DIGEST[p.digest]}${p.marker}.${p.ext}${p.tail}`;

const planArb: fc.Arbitrary<Plan> = fc.record({
  host: fc.constantFrom('b.example', 'blyg.c.example'),
  folder: fc.constantFrom('blyg/media' as const, 'media' as const, 'files' as const),
  id: fc.constantFrom('k3n5q7' as const, 'K3N5Q7' as const, 'k3-5q7' as const),
  digest: fc.constantFrom('lower' as const, 'upper' as const, 'short' as const),
  marker: fc.constantFrom('.p' as const, '' as const, '.q' as const),
  ext: fc.constantFrom('mp4' as const, 'webm' as const, 'MP4' as const, 'png' as const),
  tail: fc.constantFrom('' as const, '?v=1' as const, '#t=2' as const),
});

type Seen = { tag: string; src: string | null; poster: string | null };
/** From the plan's parts alone: is it a clip, and is its path the studio's poster form. */
function model(p: Plan): Observation[] {
  const clip = /^(mp4|webm)$/i.test(p.ext);
  const form = clip && p.folder !== 'files' && p.id === 'k3n5q7' && p.digest === 'lower' && p.marker === '.p' && (p.ext === 'mp4' || p.ext === 'webm');
  const bare = `https://${p.host}/${p.folder}/${p.id}/${DIGEST[p.digest]}${p.marker}`;
  const value: Seen = { tag: clip ? 'video' : 'img', src: address(p), poster: form ? `${bare}.jpg` : null };
  return [{ checkpoint: 'rendered', value }];
}

function driver(p: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const html = renderMarkdown(`![a clip](${address(p)})`);
  const open = /<(video|img)\b[^>]*>/.exec(html);
  const attribute = (name: string) => {
    const found = open && new RegExp(`\\s${name}="([^"]*)"`).exec(open[0]);
    return found ? found[1].replaceAll('&amp;', '&') : null;
  };
  observe('rendered', { tag: open ? open[1] : html, src: attribute('src'), poster: attribute('poster') } satisfies Seen);
}

function reached(p: Plan): string[] {
  const [seen] = model(p), value = seen.value as Seen, out: string[] = [];
  if (value.poster) out.push(p.tail ? 'a poster clip with a query or fragment' : 'a poster clip');
  else if (value.tag === 'video') out.push(p.marker === '.p' ? 'a clip one part away from the form' : 'a clip without a marker');
  else out.push('an image');
  if (p.ext === 'webm' && value.poster) out.push('a webm poster clip');
  return out;
}
const STATES = ['a poster clip', 'a poster clip with a query or fragment', 'a webm poster clip', 'a clip one part away from the form', 'a clip without a marker', 'an image'];
const form: Plan = { host: 'b.example', folder: 'blyg/media', id: 'k3n5q7', digest: 'lower', marker: '.p', ext: 'mp4', tail: '' };
const constructed = [
  { name: 'the studio poster form', enters: ['a poster clip'], build: (): Plan => form },
  { name: 'a webm poster clip with a fragment', enters: ['a poster clip with a query or fragment', 'a webm poster clip'], build: (): Plan => ({ ...form, ext: 'webm', tail: '#t=2' }) },
  { name: 'an upper-case extension', enters: ['a clip one part away from the form'], build: (): Plan => ({ ...form, ext: 'MP4' }) },
  { name: 'a short digest', enters: ['a clip one part away from the form'], build: (): Plan => ({ ...form, digest: 'short' }) },
  { name: 'an upper-case id', enters: ['a clip one part away from the form'], build: (): Plan => ({ ...form, id: 'K3N5Q7' }) },
  { name: 'outside a media folder', enters: ['a clip one part away from the form'], build: (): Plan => ({ ...form, folder: 'files' }) },
  { name: 'a plain clip', enters: ['a clip without a marker'], build: (): Plan => ({ ...form, marker: '' }) },
  { name: 'an image in the poster form', enters: ['an image'], build: (): Plan => ({ ...form, ext: 'png' }) },
];

oracleProperty({
  id: 'clip-poster', owns: ['src/media-poster.ts#posterUrl'],
  law: { statement: 'For every clip whose path is a studio poster clip (media/{id}/{sha256}.p.mp4 or .p.webm, in lower case), the player carries poster= the .p.jpg beside that path, query and fragment dropped; no other video gets a poster, and an address that is not a clip draws as an image.', authority: 'Decision by Venkat Rao (GitHub vgururao), 2026-12-21: a studio poster clip names its poster, and no other video does. ROADMAP row 190 (a clip is an address whose path ends in a video type).', limits: 'ASCII absolute addresses that markdown-it neither percent-encodes nor escapes; one image line per history.' },
  histories: { arbitrary: planArb, runs: 100, fixedSeeds: [20261221], states: STATES, constructed },
  resolve: (p: Plan) => p, model, driver, reached,
  check: (_p, trace, expected) => {
    const actual = trace.find(o => o.checkpoint === 'rendered'), want = expected[0];
    return differs(want.checkpoint, LAW, actual?.value, want.value) ?? pass;
  },
  calibrations: [
    { name: 'a poster on a plain clip', law: LAW, history: { constructed: 'a plain clip' }, corrupt: (trace: readonly Observation[]) => trace.map(o => ({ ...o, value: { ...(o.value as Seen), poster: 'https://b.example/poster.jpg' } })) },
    { name: 'a fragment carried to the poster', law: LAW, history: { constructed: 'a webm poster clip with a fragment' }, corrupt: (trace: readonly Observation[]) => trace.map(o => ({ ...o, value: { ...(o.value as Seen), poster: `${(o.value as Seen).poster}#t=2` } })) },
  ],
});
