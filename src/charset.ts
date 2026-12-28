// Decode fetched bytes by their charset (studio#15 part 1). workerd's
// Response.text() ignores Content-Type's charset, so an ISO-8859-1 feed or a
// Shift_JIS page used to arrive mojibaked, and a transclusion bakes that damage
// into the quoting thread for good (§10.2, §10.4). Precedence follows WHATWG
// encoding sniffing: a BOM, then the header's charset, then an XML document's
// encoding declaration or an HTML page's <meta> in the first 1024 bytes, then
// UTF-8. JSON is always UTF-8 after a BOM. An unknown label is skipped.
// Decoding stays non-fatal: bad bytes become U+FFFD.

const PRESCAN_BYTES = 1024;
const HEADER_CHARSET = /;\s*charset\s*=\s*["']?([^"';\s]+)/i;
const XML_DECLARATION = /^\s*<\?xml\s/;
const XML_ENCODING =/^\s*<\?xml[^>]*?\sencoding\s*=\s*["']([^"']+)["']/;
const META_CHARSET = /<meta\b[^>]*?charset\s*=\s*["']?\s*([^"'\s;>/]+)/i;

function bomEncoding(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return "utf-8";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  return null;
}

/** A decoder for `label`, or null when TextDecoder does not know it. */
function decoderFor(label: string | undefined, sniffed: boolean): TextDecoder | null {
  if (!label) return null;
  try {
    const decoder = new TextDecoder(label);
    // A document that says it is UTF-16 in its own ASCII-compatible bytes
    // cannot be; WHATWG reads it as UTF-8.
    return sniffed && decoder.encoding.startsWith("utf-16") ? new TextDecoder() : decoder;
  } catch {
    return null;
  }
}

export function decodeBody(bytes: Uint8Array, contentType: string | null): string {
  const bom = bomEncoding(bytes);
  if (bom) return new TextDecoder(bom).decode(bytes);
  const mime = contentType?.split(";")[0].trim().toLowerCase() ?? "";
  // JSON is UTF-8 (RFC 8259 §8.1), and Response.json() ignores the label, so a
  // manifest or item document mislabelled charset=iso-8859-1 must not decode
  // differently through text() than it would through json().
  if (mime === "application/json" || mime.endsWith("+json")) return new TextDecoder().decode(bytes);
  const prefix = String.fromCharCode(...bytes.subarray(0, PRESCAN_BYTES));
  // An XML document without an encoding declaration is UTF-8 (XML 1.0
  // §4.3.3); <meta> is HTML's, and a feed may carry one inside CDATA.
  const xml = mime.endsWith("/xml") || mime.endsWith("+xml") || XML_DECLARATION.test(prefix);
  const decoder = decoderFor(contentType?.match(HEADER_CHARSET)?.[1], false)
    ?? decoderFor(prefix.match(xml ? XML_ENCODING : META_CHARSET)?.[1], true)
    ?? new TextDecoder();
  return decoder.decode(bytes);
}

/** Read a stream to the end, refusing past `cap` bytes; null means refused (the stream is cancelled). */
export async function readBounded(body: ReadableStream<Uint8Array>, cap: number): Promise<Uint8Array | null> {
  const reader = body.getReader(), chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > cap) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.byteLength; }
  return bytes;
}
