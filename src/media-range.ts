/**
 * Byte ranges for media (ROADMAP row 190): Safari and iOS will not play a
 * video served without them. RFC 9110 §14, the single-range subset: one
 * `bytes=` range (`a-b`, `a-`, `-n`); anything else (several ranges, another
 * unit, a malformed header) is ignored and the whole file is served, which the
 * RFC allows. A range is ignored, too, when `If-None-Match` already matches
 * (the 304 wins) or an `If-Range` names another version. Media keys are
 * content-addressed, so the bytes behind one ETag never change: 200 and 206
 * serve the same file (§5.4).
 *
 * This decides only which bytes; whether the requester may have any is
 * decided before it is asked (serveMedia's visibility check).
 */
export type ByteRange = { kind: 'full' } | { kind: 'partial'; offset: number; length: number } | { kind: 'unsatisfiable' };

const sameTag = (a: string, b: string) => a.trim().replace(/^W\//, '') === b.trim().replace(/^W\//, '');

export function byteRange(header: string, size: number, etag: string, ifRange?: string, ifNoneMatch?: string): ByteRange {
  if (ifNoneMatch?.split(',').some((tag) => tag.trim() === '*' || sameTag(tag, etag))) return { kind: 'full' };
  // If-Range takes a strong validator; a date or a weak or different tag means "send it all".
  if (ifRange !== undefined && (ifRange.trim().startsWith('W/') || !sameTag(ifRange, etag))) return { kind: 'full' };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return { kind: 'full' };
  const [first, last] = [match[1], match[2]];
  if (!first) {
    // A suffix: the last n bytes.
    const n = Number(last);
    if (n === 0) return { kind: 'unsatisfiable' };
    const length = Math.min(n, size);
    return size === 0 ? { kind: 'unsatisfiable' } : { kind: 'partial', offset: size - length, length };
  }
  const offset = Number(first);
  // §14.1.1: a last position below the first is an invalid range, ignored like a malformed one,
  // before any test of where it starts.
  if (last && Number(last) < offset) return { kind: 'full' };
  if (offset >= size) return { kind: 'unsatisfiable' };
  const end = last ? Math.min(Number(last), size - 1) : size - 1;
  return { kind: 'partial', offset, length: end - offset + 1 };
}
