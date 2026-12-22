// Session 106: a pin keeps its version's clips forever, so its confirmation says how many and how much.
import { expect, test } from 'vitest';
import { clipBytes, clipUrls, pinClipNote } from '../src/ui/pin-warning.ts';

test('clipUrls finds each of this blyg\'s own clips once, as a player or a fallback link, and nothing else', () => {
  const sha = 'ab'.repeat(32), own = 'https://b.example';
  const html = `<p>a</p><video src="${own}/blyg/media/k3/${sha}.p.mp4" poster="${own}/blyg/media/k3/${sha}.p.jpg" controls><a href="${own}/blyg/media/k3/${sha}.p.mp4">video</a></video>`
    + `<img src="${own}/blyg/media/k3/${sha}.png"><p><a href="${own}/media/q9/${sha}.webm">video</a></p>`
    + `<blockquote><video src="https://other.example/media/k3/${sha}.mp4"></video></blockquote><a href="${own}/notes/clip.mp4">a link</a>`;
  expect(clipUrls(html, own)).toEqual([`${own}/blyg/media/k3/${sha}.p.mp4`, `${own}/media/q9/${sha}.webm`]);
  expect(clipUrls('<p>no clips</p>', own)).toEqual([]);
});

test('clipBytes reads the whole size from a one-byte range, and says nothing it was not told', async () => {
  const answer = (status: number, headers: Record<string, string>) => (async () => new Response(status === 206 ? 'x' : 'whole', { status, headers })) as unknown as typeof fetch;
  expect(await clipBytes('u', answer(206, { 'content-range': 'bytes 0-0/39845888' }))).toBe(39845888);
  expect(await clipBytes('u', answer(200, { 'content-length': '5' }))).toBeNull();
  expect(await clipBytes('u', answer(404, {}))).toBeNull();
  expect(await clipBytes('u', (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch)).toBeNull();
});

test('pinClipNote says how many clips and how much, and nothing when there are none', () => {
  expect(pinClipNote([])).toBeNull();
  expect(pinClipNote([3 * 1024 * 1024])).toMatch(/^This version carries a clip \(3 MB\)\. A pin promises to serve it forever, even after the post is withdrawn: it stays in your storage for good and can never be deleted\./);
  expect(pinClipNote([30 * 1024 * 1024, 8.5 * 1024 * 1024])).toMatch(/^This version carries 2 clips \(38\.5 MB\)\. A pin promises to serve them forever/);
  expect(pinClipNote([2 * 1024 * 1024, null])).toMatch(/^This version carries 2 clips \(at least 2 MB\)\./);
  expect(pinClipNote([null])).toMatch(/^This version carries a clip\. /);
});
