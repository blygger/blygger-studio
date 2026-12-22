/**
 * What the studio does with a file handed to its upload (session 106): send
 * it, perhaps under another name and type, or say why not. Nothing handed to
 * the picker, a paste or a drop is dropped silently.
 *
 * iPhone and iPad record into QuickTime `.mov`. With the camera set to Most
 * Compatible the video inside is H.264, which every browser plays when served
 * as `video/mp4` (the container is the same ISO BMFF family, and the Worker's
 * byte check already reads it as MP4), so such a clip goes up renamed `.mp4`.
 * HEVC (High Efficiency) plays in Safari but only on some hardware elsewhere,
 * and the studio does not transcode, so it is refused with the way out.
 *
 * Pure apart from reading the file's bytes; the browser bundle only.
 */

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'];
export const CLIP_TYPES = ['video/mp4', 'video/webm'];
/** What the file input offers: the types above, and QuickTime, which is checked once picked. */
export const UPLOAD_ACCEPT = [...IMAGE_TYPES, ...CLIP_TYPES, 'video/quicktime', '.mov'].join(',');

/** A file the studio takes or checks: an image, a clip, or QuickTime to look inside. */
export const mayUpload = (file: File) => IMAGE_TYPES.includes(file.type) || CLIP_TYPES.includes(file.type) || isQuickTime(file);

/** Send `file` (a clip when its type is video/…), or show `message`. */
export type UploadPlan =
  | { send: true; file: File }
  | { send: false; message: string };

const megabytes = (bytes: number) => (bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, '');
const label = (file: File) => file.name || 'the file';

/** A QuickTime file: its type says so, or its name ends `.mov` and the browser gave no type. */
const isQuickTime = (file: File) => file.type === 'video/quicktime' || (!file.type && /\.mov$/i.test(file.name));

/**
 * The sample-entry code of the first video track in an ISO BMFF file
 * (`avc1`, `hvc1`, …), walking moov → trak → mdia → minf → stbl → stsd, or
 * null when the file does not say. Reads boxes, never searches the bytes, so
 * a codec name inside the media data cannot fool it. A file whose boxes do
 * not add up (a size past its parent's end, a header cut short) says nothing.
 */
export function videoCodec(bytes: Uint8Array): string | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = (at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);
  const malformed = () => { throw new RangeError('boxes do not add up'); };
  // A track's handler (mdia's hdlr) names what it carries, and comes before minf, so one walk
  // of mdia's children knows it by the sample table; only a video track's entry is the codec.
  // QuickTime's minf holds a data handler ('alis') too, which is not the track's.
  const walk = (start: number, end: number, parent: string, handler: string | null): string | null => {
    for (let at = start; at < end; ) {
      // Fewer than 8 bytes left can hold no box: any size there undercuts its header or
      // overruns its parent, and a read past the file's end throws, which is the same answer.
      const small = view.getUint32(at), header = small === 1 ? 16 : 8;
      // 1: a 64-bit size follows the type; 0: the box runs to its parent's end.
      const size = small === 1 ? Number(view.getBigUint64(at + 8)) : small === 0 ? end - at : small;
      if (size < header || size > end - at) malformed();
      const name = type(at + 4), body = at + header;
      if (name === 'hdlr' && parent === 'mdia') handler = type(body + 8);
      // Full box (4 bytes), entry count (4), then the first entry: size (4), code (4).
      else if (name === 'stsd' && handler === 'vide') return type(body + 12);
      else if (CONTAINERS.has(name)) {
        const found = walk(body, at + size, name, handler);
        if (found !== null) return found;
      }
      at += size;
    }
    return null;
  };
  try {
    return walk(0, bytes.byteLength, '', null);
  } catch {
    return null; // malformed, or a read past the file's end
  }
}

/**
 * Decide what to send under the blyg's clip settings (Settings → General →
 * video clips): `clipMb`, the largest clip, and `clipsMax`, the most clips, 0
 * turning clip uploads off. Images go up as they are: the browser
 * shrinks large photos before sending, and the Worker refuses what is left.
 */
export async function planUpload(file: File, { clipMb, clipsMax }: { clipMb: number; clipsMax: number }): Promise<UploadPlan> {
  if (IMAGE_TYPES.includes(file.type)) return { send: true, file };
  const quickTime = isQuickTime(file);
  if (!CLIP_TYPES.includes(file.type) && !quickTime) {
    const kind = file.type || file.name.match(/\.[^.]+$/)?.[0] || 'this kind of file';
    return { send: false, message: `${label(file)} can't be attached (${kind}): images (PNG, JPEG, GIF, WebP, SVG) and MP4 or WebM clips can.` };
  }
  if (clipsMax <= 0) return { send: false, message: `${label(file)} can't be attached: video clips are turned off in Settings.` };
  if (file.size > clipMb * 1024 * 1024) {
    return { send: false, message: `${label(file)} is ${megabytes(file.size)} MB; clips may be at most ${clipMb} MB. Trim it, or put it on a video service like YouTube and link to it.` };
  }
  if (!quickTime) return { send: true, file };
  const codec = videoCodec(new Uint8Array(await file.arrayBuffer()));
  if (codec === 'avc1' || codec === 'avc3') {
    return { send: true, file: new File([file], file.name.replace(/\.mov$/i, '') + '.mp4', { type: 'video/mp4' }) };
  }
  if (codec === 'hvc1' || codec === 'hev1') {
    return { send: false, message: `${label(file)} is HEVC ("High Efficiency") video, which most browsers outside Safari can't play. Record with Camera → Formats → Most Compatible, or convert it to MP4 first.` };
  }
  return { send: false, message: `${label(file)} is a QuickTime file whose video the studio can't read${codec === null ? '' : ` (${codec})`}. Convert it to MP4 first.` };
}
