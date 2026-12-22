// What the studio does with a file handed to its upload (session 106): send it,
// perhaps renamed, or say why not. iPad clips were dropped with no word.
import { expect, test } from 'vitest';
import { planUpload, videoCodec } from '../src/ui/clip-check.ts';
import { frameDetail } from '../src/ui/poster-frame.ts';

const enc = new TextEncoder();
/** An ISO BMFF box: 32-bit size, four-character type, payload. */
function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const size = 8 + payload.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, size);
  out.set(enc.encode(type), 4);
  let at = 8;
  for (const p of payload) (out.set(p, at), (at += p.length));
  return out;
}
const bytes = (...n: number[]) => new Uint8Array(n);
/** hdlr: version/flags, pre_defined, handler type, reserved. */
const hdlr = (handler: string) => box('hdlr', bytes(0, 0, 0, 0), bytes(0, 0, 0, 0), enc.encode(handler), new Uint8Array(12));
/** stsd: version/flags, one entry, whose size and code are what the codec is read from. */
const stsd = (code: string) => box('stsd', bytes(0, 0, 0, 0), bytes(0, 0, 0, 1), box(code, new Uint8Array(16)));
const track = (handler: string, code: string, dataHandler = false) =>
  box('trak', box('tkhd', new Uint8Array(8)), box('mdia', hdlr(handler), box('minf', ...(dataHandler ? [hdlr('alis')] : []), box('stbl', stsd(code)))));
/** A QuickTime file: ftyp, media data (which may contain anything), then moov at the end, as phones write it. */
const movie = (...tracks: Uint8Array[]) => {
  const parts = [box('ftyp', enc.encode('qt  '), new Uint8Array(4)), box('mdat', enc.encode('hvc1 avc1 noise')), box('moov', box('mvhd', new Uint8Array(8)), ...tracks)];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) (out.set(p, at), (at += p.length));
  return out;
};

test('videoCodec reads the video track, past an audio track and QuickTime data handlers, never the media data', () => {
  expect(videoCodec(movie(track('soun', 'mp4a'), track('vide', 'avc1', true)))).toBe('avc1');
  expect(videoCodec(movie(track('vide', 'hvc1', true)))).toBe('hvc1');
  expect(videoCodec(movie(track('soun', 'mp4a')))).toBeNull();
  expect(videoCodec(enc.encode('not a movie at all'))).toBeNull();
  // A box that claims more than the file holds ends the walk.
  const broken = movie(track('vide', 'avc1'));
  new DataView(broken.buffer).setUint32(0, broken.length * 2);
  expect(videoCodec(broken)).toBeNull();
});

const limits = { clipMb: 7, clipsMax: 100 };

test('planUpload sends images and clips, renames an H.264 .mov, and names every refusal', async () => {
  const png = new File([bytes(0x89, 0x50)], 'a.png', { type: 'image/png' });
  expect(await planUpload(png, limits)).toEqual({ send: true, file: png });
  const mp4 = new File([bytes(0)], 'c.mp4', { type: 'video/mp4' });
  expect(await planUpload(mp4, limits)).toEqual({ send: true, file: mp4 });

  const h264 = await planUpload(new File([movie(track('vide', 'avc1', true))], 'IMG_0042.MOV', { type: 'video/quicktime' }), limits);
  expect(h264.send && h264.file.name).toBe('IMG_0042.mp4');
  expect(h264.send && h264.file.type).toBe('video/mp4');
  // Some browsers give a picked .mov no type.
  expect((await planUpload(new File([movie(track('vide', 'avc1'))], 'clip.mov'), limits)).send).toBe(true);

  const refused = async (file: File, clipMb = 7, clipsMax = 100) => {
    const plan = await planUpload(file, { clipMb, clipsMax });
    if (plan.send) throw new Error(`${file.name} was sent`);
    return plan.message;
  };
  expect(await refused(new File([movie(track('vide', 'hvc1'))], 'IMG_0043.MOV', { type: 'video/quicktime' }))).toMatch(/^IMG_0043\.MOV is HEVC .*Most Compatible/);
  expect(await refused(new File([movie(track('soun', 'mp4a'))], 'voice.mov', { type: 'video/quicktime' }))).toMatch(/^voice\.mov is a QuickTime file whose video the studio can't read/);
  expect(await refused(new File([bytes(1)], 'notes.pdf', { type: 'application/pdf' }))).toMatch(/^notes\.pdf can't be attached \(application\/pdf\)/);
  expect(await refused(new File([new Uint8Array(3 * 1024 * 1024)], 'long.mp4', { type: 'video/mp4' }), 2)).toBe('long.mp4 is 3 MB; clips may be at most 2 MB. Trim it, or put it on a video service like YouTube and link to it.');
  expect(await refused(new File([bytes(0)], 'c.webm', { type: 'video/webm' }), 7, 0)).toMatch(/turned off in Settings/);
});

test('frameDetail is zero for a flat frame and higher for one with something in it', () => {
  const frame = (pick: (i: number) => number) => {
    const px = new Uint8ClampedArray(32 * 32 * 4);
    for (let i = 0; i < 32 * 32; i++) px.set([pick(i), pick(i), pick(i), 255], i * 4);
    return px;
  };
  expect(frameDetail(frame(() => 0))).toBe(0);
  expect(frameDetail(frame(() => 255))).toBe(0);
  expect(frameDetail(frame((i) => (i % 2 ? 200 : 40)))).toBeGreaterThan(frameDetail(frame((i) => (i % 2 ? 30 : 10))));
});
