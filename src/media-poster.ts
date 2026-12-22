/**
 * A clip's poster (session 106): the still a player shows before it plays.
 * Phone clips often open on a black or blank frame, so the studio picks an
 * interior frame in the browser at upload and stores it beside the clip.
 *
 * The clip's own key says it has one: a clip uploaded with a poster is stored
 * as `media/{id}/{sha256}.p.{mp4|webm}`, and its poster at
 * `media/{id}/{sha256}.p.jpg`. Because the address carries the fact, the
 * renderer adds `poster=` with no lookup, the same in a preview, a bake, a
 * feed and an import, and the poster is served with exactly its clip's
 * visibility (serveMedia). A clip stored without one keeps the plain
 * `{sha256}.{ext}` key and plays from its first frame, as before.
 *
 * Pure, and shared by the Worker and the browser bundle.
 */

/** The largest poster an upload may carry: a frame at player size, as JPEG. */
export const POSTER_MAX_BYTES = 256 * 1024;

const POSTER_CLIP_KEY = /\.p\.(mp4|webm)$/;
/** The path of a studio clip that has a poster: `…/media/{id}/{sha256}.p.{mp4|webm}`. */
const POSTER_CLIP_PATH = /\/media\/[a-z0-9]+\/[0-9a-f]{64}\.p\.(mp4|webm)$/;

/** The R2 key of a clip's poster, or null when the clip was stored without one. */
export function posterKey(clipKey: string): string | null {
  return POSTER_CLIP_KEY.test(clipKey) ? clipKey.replace(POSTER_CLIP_KEY, ".p.jpg") : null;
}

/**
 * The poster URL for a clip's address, or null. Only a path in the studio's
 * own poster form qualifies; the poster is the `.p.jpg` beside that path, so a
 * query or fragment on the clip's address is not carried to it. Any other
 * video, here or on another blyg, plays from its first frame.
 */
export function posterUrl(src: string): string | null {
  const path = src.replace(/[?#][\s\S]*$/, "");
  return POSTER_CLIP_PATH.test(path) ? path.replace(POSTER_CLIP_KEY, ".p.jpg") : null;
}

/** True when the bytes open as a JPEG (SOI marker, then a marker byte). */
export function isJpeg(bytes: Uint8Array): boolean {
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}
