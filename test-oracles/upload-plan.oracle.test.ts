/** This oracle owns what the studio decides for a file handed to its upload,
 * checked on the plan `planUpload(file, { clipMb, clipsMax })` returns: send
 * it, perhaps renamed, or a message naming it and why. It owns
 * `src/ui/clip-check.ts#planUpload`.
 *
 * ```ts
 * planUpload(photo.png)                       // → sent as it is
 * planUpload(IMG_0042.MOV, H.264 inside)      // → sent as IMG_0042.mp4, video/mp4
 * planUpload(IMG_0043.MOV, HEVC inside)       // → "IMG_0043.MOV is HEVC …": not sent
 * planUpload(long.mp4 of 3 MB, { clipMb: 2 }) // → "long.mp4 is 3 MB; clips may be at most 2 MB …": not sent
 * planUpload(notes.pdf)                       // → "notes.pdf can't be attached (application/pdf) …"
 * ```
 *
 * Why is a `.mov` sent at all, when the studio takes only MP4 and WebM? An
 * iPhone or iPad set to Most Compatible records H.264 in a QuickTime file,
 * which is the MP4 container family and plays everywhere as `video/mp4`; the
 * studio dropped it with no word, which is the report this oracle answers.
 * Only the track's codec tells it from HEVC, which most browsers cannot play,
 * so the codec is read from the file's boxes, not guessed from its name.
 *
 * Three parts decide. The kind: an image type, a clip type (MP4, WebM), or
 * QuickTime (its type, or a `.mov` name the browser gave no type); anything
 * else is refused as a kind the studio does not take. The limits: clips off
 * (`clipsMax` 0) refuses every clip; a clip over `clipMb` megabytes is refused
 * and never sent. The codec: a QuickTime clip with H.264 (`avc1`, `avc3`) is
 * sent renamed `.mp4` as `video/mp4`; HEVC (`hvc1`, `hev1`) is refused with the
 * camera setting that avoids it; any other or none is refused as unreadable.
 *
 * Law `no silent refusal`: for every file handed to the studio's upload, the
 * plan either sends it (images and MP4/WebM clips unchanged, an H.264 QuickTime
 * clip renamed) or carries a message that begins with the file's name ("the
 * file" when it has none) and says which part refused it: the kind it is (its
 * type, else its extension), clips off, its size against the limit in MB, HEVC,
 * or a movie the studio cannot read, naming the codec it found if any; a clip
 * over the size limit is never sent. A movie whose boxes do not add up (a size
 * past its parent's end, or under its own header) names no codec. Decision by Venkat Rao (GitHub vgururao), 2026-12-21:
 * failures must say why (".mov not supported, too big etc"), and an H.264 .mov
 * is accepted.
 *
 * The model reads the plan's type, name, size against the limit, the codec it
 * built into the file, and the two settings. Histories build real ISO BMFF
 * files (a video track's codec, an audio-only movie, or bytes that are no
 * movie), padded with a `free` box to just under, exactly at or just over the
 * limit. The driver calls `planUpload` and records what it would send, or its
 * message; the check compares sent files exactly and messages by their name
 * and the refusing part's words.
 *
 * Limits: images are sent as given (their shrinking and the Worker's own
 * limits are not this oracle's); the count limit past zero is the Worker's,
 * since the studio does not know how many clips a blyg holds; how the studio
 * shows the message is the e2e suite's.
 */
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import fc from 'fast-check';
import { planUpload } from '../src/ui/clip-check.ts';

const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml', 'video/mp4', 'video/webm', 'video/quicktime', '', 'application/pdf', 'image/heic'] as const;
const NAMES = ['IMG_0042.MOV', 'clip.mov', 'clip.mp4', 'notes.pdf', '', 'photo.png'] as const;
const CONTENTS = ['avc1', 'avc3', 'hvc1', 'hev1', 'mp4v', 'audio', 'junk', 'large', 'zero', 'overrun', 'tiny'] as const;
type Content = (typeof CONTENTS)[number];
type Plan = { type: (typeof TYPES)[number]; name: (typeof NAMES)[number]; content: Content; size: 'under' | 'at' | 'over'; clipMb: 1 | 2; clipsMax: 0 | 1 | 100 };
const LAW = 'no silent refusal';
const MB = 1024 * 1024;
/** What each content says its video is: a code, or nothing a reader can trust. */
const CODEC: Record<Content, string | null> = { avc1: 'avc1', avc3: 'avc3', hvc1: 'hvc1', hev1: 'hev1', mp4v: 'mp4v', audio: null, junk: null, large: 'avc1', zero: 'avc1', overrun: null, tiny: null };

const enc = new TextEncoder();
const join = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) (out.set(p, at), (at += p.length)); return out; };
const u32 = (n: number) => { const out = new Uint8Array(4); new DataView(out.buffer).setUint32(0, n); return out; };
const box = (type: string, ...payload: Uint8Array[]) => { const body = join(...payload); return join(u32(8 + body.length), enc.encode(type), body); };
// Boxes at their least: a handler of 20 bytes and a sample table whose one entry is a bare
// 8-byte header, so a reader that wants a byte more than the format gives refuses them.
const hdlr = (handler: string) => box('hdlr', new Uint8Array(8), enc.encode(handler));
const track = (handler: string, code: string, ...after: Uint8Array[]) => box('trak', box('mdia', hdlr(handler), box('minf', hdlr('alis'), box('stbl', box('stsd', new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]), box(code))))), ...after);
/**
 * The movie a content names: an audio track first (ending in an empty box, which is
 * well formed), then the video track; or the same movie with its moov box sized in a
 * 64-bit field, run to the file's end (size 0), sized past the file, or holding a box
 * whose size is smaller than its own header.
 */
function movie(content: Content): Uint8Array {
  const audio = track('soun', 'mp4a', box('edts'));
  if (content === 'audio') return box('moov', audio);
  const video = track('vide', CODEC[content] ?? 'avc1');
  const children = content === 'tiny' ? join(audio, u32(4), enc.encode('udta'), video) : join(audio, video);
  const moov = box('moov', children), view = new DataView(moov.buffer);
  if (content === 'large') return join(u32(1), enc.encode('moov'), new Uint8Array([0, 0, 0, 0]), u32(16 + children.length), children);
  if (content === 'zero') view.setUint32(0, 0);
  if (content === 'overrun') view.setUint32(0, 0x7ffffff0);
  return moov;
}
const bytesOf = (p: Plan) => p.clipMb * MB + (p.size === 'under' ? -1000 : p.size === 'over' ? 1 : 0);
/** A file of exactly the plan's size: the movie (or bytes that are none), then a free box. */
function fileBytes(p: Plan): Uint8Array<ArrayBuffer> {
  const head = p.content === 'junk' ? enc.encode('not a movie, only bytes') : join(box('ftyp', enc.encode('qt  '), new Uint8Array(4)), movie(p.content));
  const out = new Uint8Array(bytesOf(p)); out.set(head); out.set(join(u32(out.length - head.length), enc.encode('free')), head.length);
  return out;
}

const planArb: fc.Arbitrary<Plan> = fc.record({
  type: fc.constantFrom(...TYPES), name: fc.constantFrom(...NAMES), content: fc.constantFrom(...CONTENTS),
  size: fc.constantFrom('under' as const, 'at' as const, 'over' as const), clipMb: fc.constantFrom(1 as const, 2 as const), clipsMax: fc.constantFrom(0 as const, 1 as const, 100 as const),
});

type Owed = { send: true; name: string; type: string; size: number } | { send: false; label: string; says: string };

/** One decimal, a whole number without it: how a size reads to the writer. */
const megabytes = (bytes: number) => String(Math.round(bytes / MB * 10) / 10);
/** What the plan owes: the file it sends, or whose file it refuses and the words that say why. */
function owed(p: Plan): Owed {
  const size = bytesOf(p), label = p.name || 'the file';
  const refuse = (says: string): Owed => ({ send: false, label, says });
  if (p.type.startsWith('image/') && p.type !== 'image/heic') return { send: true, name: p.name, type: p.type, size };
  const quickTime = p.type === 'video/quicktime' || (p.type === '' && /\.mov$/i.test(p.name));
  if (p.type !== 'video/mp4' && p.type !== 'video/webm' && !quickTime) return refuse(`can't be attached (${p.type || /\.[^.]+$/.exec(p.name)?.[0] || 'this kind of file'})`);
  if (p.clipsMax === 0) return refuse("can't be attached: video clips are turned off");
  if (p.size === 'over') return refuse(`is ${megabytes(size)} MB; clips may be at most ${p.clipMb} MB`);
  if (!quickTime) return { send: true, name: p.name, type: p.type, size };
  const codec = CODEC[p.content];
  if (codec === 'avc1' || codec === 'avc3') return { send: true, name: p.name.replace(/\.mov$/i, '') + '.mp4', type: 'video/mp4', size };
  if (codec === 'hvc1' || codec === 'hev1') return refuse('is HEVC');
  return refuse(`video the studio can't read${codec === null ? '' : ` (${codec})`}.`);
}
const model = (p: Plan): Observation[] => [{ checkpoint: 'plan', value: owed(p) }];

async function driver(p: Plan, observe: (checkpoint: string, value: unknown) => void) {
  try {
    const plan = await planUpload(new File([fileBytes(p)], p.name, { type: p.type }), { clipMb: p.clipMb, clipsMax: p.clipsMax });
    observe('plan', plan.send === true ? { send: true, name: plan.file.name, type: plan.file.type, size: plan.file.size } : { send: plan.send, message: plan.message });
  } catch (error) {
    observe('plan', { threw: String(error) });
  }
}

function reached(p: Plan): string[] {
  const o = owed(p);
  const boxes = p.type === 'video/quicktime' || (p.type === '' && /\.mov$/i.test(p.name)) ? [`a movie read: ${p.content}`] : [];
  if (o.send) return [o.type === 'video/mp4' && /\.mov$/i.test(p.name) ? 'an H.264 movie sent as mp4' : o.type.startsWith('image/') ? 'an image sent' : 'a clip sent', ...(p.size === 'at' && o.type.startsWith('video/') ? ['a clip exactly at the limit'] : []), ...boxes];
  const refusal = o.says.startsWith("can't be attached (") ? 'kind' : o.says.includes('turned off') ? 'off' : o.says.includes('at most') ? 'size' : o.says === 'is HEVC' ? 'hevc' : 'unreadable';
  return [`refused: ${refusal}`, ...(o.label === 'the file' ? ['a refusal of a nameless file'] : []), ...(refusal === 'unreadable' || refusal === 'hevc' ? boxes : [])];
}
const STATES = ['an image sent', 'a clip sent', 'an H.264 movie sent as mp4', 'a clip exactly at the limit', 'refused: kind', 'refused: off', 'refused: size', 'refused: hevc', 'refused: unreadable', 'a refusal of a nameless file', ...CONTENTS.filter(c => c !== 'junk').map(c => `a movie read: ${c}`), 'a movie read: junk'];
const base: Plan = { type: 'video/quicktime', name: 'IMG_0042.MOV', content: 'avc1', size: 'under', clipMb: 1, clipsMax: 100 };
const constructed = [
  { name: 'an H.264 movie at the limit', enters: ['an H.264 movie sent as mp4', 'a clip exactly at the limit', 'a movie read: avc1'], build: (): Plan => ({ ...base, size: 'at' }) },
  { name: 'a movie sized in 64 bits', enters: ['a movie read: large'], build: (): Plan => ({ ...base, content: 'large' }) },
  { name: 'a movie running to the end', enters: ['a movie read: zero'], build: (): Plan => ({ ...base, content: 'zero' }) },
  { name: 'a movie sized past the file', enters: ['a movie read: overrun'], build: (): Plan => ({ ...base, content: 'overrun' }) },
  { name: 'a box smaller than its header', enters: ['a movie read: tiny'], build: (): Plan => ({ ...base, content: 'tiny' }) },
  { name: 'an MPEG-4 Part 2 movie', enters: ['a movie read: mp4v'], build: (): Plan => ({ ...base, content: 'mp4v' }) },
  { name: 'an hvc1 movie', enters: ['a movie read: hvc1'], build: (): Plan => ({ ...base, content: 'hvc1' }) },
  { name: 'a typeless nameless file', enters: ['refused: kind', 'a refusal of a nameless file'], build: (): Plan => ({ ...base, type: '', name: '' }) },
  { name: 'a typeless pdf', enters: ['refused: kind'], build: (): Plan => ({ ...base, type: '', name: 'notes.pdf' }) },
  { name: 'a typeless .mov with avc3', enters: ['an H.264 movie sent as mp4', 'a movie read: avc3'], build: (): Plan => ({ ...base, type: '', name: 'clip.mov', content: 'avc3' }) },
  { name: 'an HEVC movie', enters: ['refused: hevc', 'a movie read: hev1'], build: (): Plan => ({ ...base, content: 'hev1' }) },
  { name: 'an audio-only movie', enters: ['refused: unreadable', 'a movie read: audio'], build: (): Plan => ({ ...base, content: 'audio' }) },
  { name: 'a movie of no boxes', enters: ['refused: unreadable', 'a movie read: junk'], build: (): Plan => ({ ...base, content: 'junk' }) },
  { name: 'an mp4 one byte over', enters: ['refused: size'], build: (): Plan => ({ ...base, type: 'video/mp4', name: 'clip.mp4', size: 'over', clipMb: 2 }) },
  { name: 'clips turned off', enters: ['refused: off'], build: (): Plan => ({ ...base, type: 'video/webm', name: 'clip.mp4', clipsMax: 0 }) },
  { name: 'a nameless pdf', enters: ['refused: kind', 'a refusal of a nameless file'], build: (): Plan => ({ ...base, type: 'application/pdf', name: '' }) },
  { name: 'a heic photo', enters: ['refused: kind'], build: (): Plan => ({ ...base, type: 'image/heic', name: 'photo.png' }) },
  { name: 'a png', enters: ['an image sent'], build: (): Plan => ({ ...base, type: 'image/png', name: 'photo.png', size: 'over' }) },
  { name: 'a webm under the limit', enters: ['a clip sent'], build: (): Plan => ({ ...base, type: 'video/webm', name: 'clip.mp4' }) },
];

oracleProperty({
  id: 'upload-plan', owns: ['src/ui/clip-check.ts#planUpload'],
  law: { statement: 'For every file handed to the studio\'s upload, the plan sends it (images and MP4/WebM clips unchanged, an H.264 QuickTime clip renamed .mp4 as video/mp4) or carries a message that begins with the file\'s name and says which part refused it: its kind (its type, else its extension), clips off, its size against the limit in MB, HEVC, or a movie the studio cannot read (naming the codec it found, if any; boxes that do not add up say none); a clip over the size limit is never sent.', authority: 'Decision by Venkat Rao (GitHub vgururao), 2026-12-21: failures must show why (.mov not supported, too big), and an H.264 .mov from an iPad set to Most Compatible is accepted.', limits: 'Image shrinking and the Worker\'s own limits are other contracts; the clip count past zero is the Worker\'s; how the message is shown is the e2e suite\'s.' },
  histories: { arbitrary: planArb, runs: 60, fixedSeeds: [20261221], states: STATES, constructed },
  resolve: (p: Plan) => p, model, driver, reached,
  check: (_p, trace, expected) => {
    const actual = trace.find(o => o.checkpoint === 'plan')?.value as { send?: unknown; message?: unknown } | undefined, want = expected[0].value as Owed;
    if (want.send) return differs('plan', LAW, actual, want) ?? pass;
    // A refusal is judged by what it tells the writer: whose file, and the words that say why.
    const message = typeof actual?.message === 'string' ? actual.message : '';
    return differs('plan', LAW, { send: actual?.send, name: message.startsWith(want.label + ' '), says: message.includes(want.says) }, { send: false, name: true, says: true }) ?? pass;
  },
  calibrations: [
    { name: 'a refusal that does not name the file', law: LAW, history: { constructed: 'an HEVC movie' }, corrupt: (trace: readonly Observation[]) => trace.map(o => ({ ...o, value: { send: false, message: 'This clip is HEVC video.' } })) },
    { name: 'an over-limit clip sent', law: LAW, history: { constructed: 'an mp4 one byte over' }, corrupt: (trace: readonly Observation[]) => trace.map(o => ({ ...o, value: { send: true, name: 'clip.mp4', type: 'video/mp4', size: 2 * MB + 1 } })) },
  ],
});
