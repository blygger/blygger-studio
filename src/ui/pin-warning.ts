/**
 * What pinning a version commits, when it carries clips (session 106). A pin
 * promises to serve its version forever, media included (spec §8 rule 4), so a
 * pinned clip can never be removed and counts against storage for good. The
 * pin confirmation says how many clips and how much, and lets the owner back
 * out. Sizes come from a one-byte range read of each clip: its 206 states the
 * whole size, and the owner's cookie reads clips that are not yet public.
 */

/**
 * This blyg's own clips that a version's HTML names, each once, in order: the
 * files a pin of it keeps. A clip may be a player or, where a reader can't play
 * it, its fallback link, so any attribute naming one counts; a clip quoted from
 * another blyg is that blyg's to keep, not this one's.
 */
export function clipUrls(html: string, origin: string): string[] {
  const urls = [...html.matchAll(/\s(?:src|href)="([^"]+)"/g)].map((match) => match[1].replaceAll('&amp;', '&')).filter((url) => {
    try {
      const parsed = new URL(url);
      return parsed.origin === origin && /\/media\/[a-z0-9]+\/[0-9a-f]{64}(?:\.p)?\.(?:mp4|webm)$/.test(parsed.pathname);
    } catch {
      return false;
    }
  });
  return [...new Set(urls)];
}

/** A clip's size in bytes, from the Content-Range of a one-byte read; null if the server does not say. */
export async function clipBytes(url: string, fetcher: typeof fetch = fetch): Promise<number | null> {
  try {
    const response = await fetcher(url, { headers: { Range: 'bytes=0-0' }, credentials: 'same-origin' });
    await response.body?.cancel();
    const total = /\/(\d+)$/.exec(response.headers.get('content-range') ?? '');
    return response.status === 206 && total ? Number(total[1]) : null;
  } catch {
    return null;
  }
}

const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, '');

/** What a pin of these clips commits, in a sentence; null when there are none. */
export function pinClipNote(sizes: (number | null)[]): string | null {
  if (!sizes.length) return null;
  const known = sizes.filter((size): size is number => size !== null);
  const total = known.reduce((sum, size) => sum + size, 0);
  const amount = known.length === sizes.length ? ` (${mb(total)} MB)` : known.length ? ` (at least ${mb(total)} MB)` : '';
  const clips = sizes.length === 1 ? 'a clip' : `${sizes.length} clips`;
  return `This version carries ${clips}${amount}. A pin promises to serve ${sizes.length === 1 ? 'it' : 'them'} forever, even after the post is withdrawn: ${sizes.length === 1 ? 'it stays' : 'they stay'} in your storage for good and can never be deleted. If you may not want to keep ${sizes.length === 1 ? 'it' : 'them'}, don't pin this version, or put the video on a video service and link to it.`;
}
