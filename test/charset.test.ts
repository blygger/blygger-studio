// Imported bytes are decoded by their declared or sniffed charset, not as
// UTF-8 unconditionally (studio#15 part 1). workerd's Response.text() ignores
// Content-Type's charset, so the transports decode the bounded bytes
// themselves; decodeBody is the one place that picks the label.
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeBody } from "../src/charset.ts";
import { platformFetch } from "../src/importer/http.ts";
import { boundedText, mentionFetch } from "../src/mentions/http.ts";

const bytes = (...values: number[]) => new Uint8Array(values);
const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

describe("decodeBody", () => {
  it("honours an ISO-8859-1 charset in Content-Type", () => {
    expect(decodeBody(bytes(0x63, 0x61, 0x66, 0xe9), "text/html; charset=iso-8859-1")).toBe("café");
  });

  it("decodes windows-1252 smart quotes", () => {
    expect(decodeBody(bytes(0x93, 0x68, 0x69, 0x94, 0x20, 0x92), "text/plain; charset=\"windows-1252\"")).toBe("\u201chi\u201d \u2019");
  });

  it("reads the XML declaration's encoding when the header names no charset", () => {
    const body = join(ascii('<?xml version="1.0" encoding="ISO-8859-1"?><rss><title>caf'), bytes(0xe9), ascii("</title></rss>"));
    expect(decodeBody(body, "application/rss+xml")).toContain("<title>café</title>");
  });

  it("reads <meta charset> in an HTML page", () => {
    // 日本 in Shift_JIS
    const body = join(ascii('<html><head><meta charset="shift_jis"></head><body>'), bytes(0x93, 0xfa, 0x96, 0x7b), ascii("</body></html>"));
    expect(decodeBody(body, "text/html")).toContain("<body>日本</body>");
  });

  it("reads charset from <meta http-equiv content>", () => {
    // 中文 in GB18030
    const body = join(ascii('<meta http-equiv="Content-Type" content="text/html; charset=gb18030"><p>'), bytes(0xd6, 0xd0, 0xce, 0xc4), ascii("</p>"));
    expect(decodeBody(body, null)).toContain("<p>中文</p>");
  });

  it("the header wins over a meta tag", () => {
    const body = join(ascii('<meta charset="shift_jis"><p>caf'), bytes(0xe9), ascii("</p>"));
    expect(decodeBody(body, "text/html; charset=iso-8859-1")).toContain("<p>café</p>");
  });

  it("JSON is UTF-8 whatever its header says (RFC 8259 §8.1)", () => {
    // Response.json() ignores the label; text() must not garble what json() reads.
    const body = new TextEncoder().encode('{"t":"café 日本"}');
    expect(decodeBody(body, "application/json; charset=iso-8859-1")).toBe('{"t":"café 日本"}');
    expect(decodeBody(body, "Application/Feed+JSON; charset=windows-1252")).toBe('{"t":"café 日本"}');
    expect(decodeBody(body, "application/json")).toBe('{"t":"café 日本"}');
  });

  it("an XML document with no encoding declaration is UTF-8, not sniffed by <meta> (XML 1.0 §4.3.3)", () => {
    const body = new TextEncoder().encode('<?xml version="1.0"?><rss><description><![CDATA[<meta charset="iso-8859-1">]]>café</description></rss>');
    expect(decodeBody(body, "application/rss+xml")).toContain("]]>café</description>");
    expect(decodeBody(body, null)).toContain("]]>café</description>");
    const undeclared = new TextEncoder().encode('<rss><description><![CDATA[<meta charset="iso-8859-1">]]>café</description></rss>');
    expect(decodeBody(undeclared, "text/xml")).toContain("]]>café</description>");
  });

  it("a BOM wins over a wrong header", () => {
    expect(decodeBody(bytes(0xef, 0xbb, 0xbf, 0x63, 0x61, 0x66, 0xc3, 0xa9), "text/html; charset=iso-8859-1")).toBe("café");
    expect(decodeBody(bytes(0xff, 0xfe, 0x68, 0x00, 0x69, 0x00), "text/plain; charset=iso-8859-1")).toBe("hi");
    expect(decodeBody(bytes(0xfe, 0xff, 0x00, 0x68, 0x00, 0x69), null)).toBe("hi");
  });

  it("an unknown label falls back to the next source, then UTF-8", () => {
    const utf8 = new TextEncoder().encode("café");
    expect(decodeBody(utf8, "text/html; charset=x-no-such-charset")).toBe("café");
    const latin = join(ascii('<meta charset="latin1"><p>caf'), bytes(0xe9), ascii("</p>"));
    expect(decodeBody(latin, "text/html; charset=bogus")).toContain("<p>café</p>");
  });

  it("ignores a sniffed UTF-16 label (WHATWG reads it as UTF-8)", () => {
    const body = new TextEncoder().encode('<meta charset="utf-16"><p>café</p>');
    expect(decodeBody(body, "text/html")).toContain("<p>café</p>");
  });

  it("looks for meta only in the first 1024 bytes", () => {
    const body = join(ascii(" ".repeat(1100) + '<meta charset="iso-8859-1"><p>caf'), bytes(0xe9));
    expect(decodeBody(body, "text/html")).toMatch(/caf\uFFFD$/);
  });

  it("defaults to UTF-8 and stays non-fatal", () => {
    expect(decodeBody(new TextEncoder().encode("日本 café"), null)).toBe("日本 café");
    expect(decodeBody(bytes(0x61, 0xff, 0x62), "application/json")).toBe("a\uFFFDb");
  });
});

describe("transports decode by charset", () => {
  afterEach(() => vi.restoreAllMocks());

  // Public DNS for the destination check; every other fetch answers with `make()`.
  function serve(make: () => Response) {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      String(input).startsWith("https://cloudflare-dns.com/")
        ? Response.json({ Status: 0, Answer: [{ type: 1, data: "93.184.216.34" }] })
        : make());
  }
  const chunked = (chunks: Uint8Array[], onCancel?: () => void) => {
    let i = 0;
    return new ReadableStream<Uint8Array>({
      pull(c) { if (i < chunks.length) c.enqueue(chunks[i++]); else c.close(); },
      cancel() { onCancel?.(); },
    }, { highWaterMark: 0 });
  };
  const latin1 = () => new Response(bytes(0x63, 0x61, 0x66, 0xe9), { headers: { "content-type": "application/rss+xml; charset=ISO-8859-1" } });

  it("importer text() decodes an ISO-8859-1 feed", async () => {
    serve(latin1);
    expect(await (await platformFetch("https://publisher.example/feed")).text()).toBe("café");
  });

  it("boundedText decodes an ISO-8859-1 page", async () => {
    serve(latin1);
    expect(await boundedText(await mentionFetch("https://publisher.example/post"))).toBe("café");
  });

  it("mention text() decodes an ISO-8859-1 page", async () => {
    serve(latin1);
    expect(await (await mentionFetch("https://publisher.example/post")).text()).toBe("café");
  });

  it("UTF-8 multibyte characters split across chunks survive both transports", async () => {
    const whole = new TextEncoder().encode("日本 café");
    const parts = () => Array.from(whole, (b) => bytes(b)); // one byte per chunk
    serve(() => new Response(chunked(parts())));
    expect(await (await platformFetch("https://publisher.example/feed")).text()).toBe("日本 café");
    expect(await boundedText(await mentionFetch("https://publisher.example/post"))).toBe("日本 café");
  });

  it("a Shift_JIS page split across chunks decodes once whole", async () => {
    const body = join(ascii('<meta charset="shift_jis">'), bytes(0x93, 0xfa, 0x96, 0x7b));
    serve(() => new Response(chunked(Array.from(body, (b) => bytes(b)))));
    expect(await (await platformFetch("https://publisher.example/page")).text()).toBe('<meta charset="shift_jis">日本');
  });

  it("the byte caps still refuse oversized bodies and cancel the stream", async () => {
    let cancelled = 0;
    const big = new Uint8Array(512 * 1024).fill(0xe9);
    serve(() => new Response(chunked(Array(3).fill(big), () => cancelled++), { headers: { "content-type": "text/html; charset=iso-8859-1" } }));
    expect(await boundedText(await mentionFetch("https://publisher.example/post"))).toBeNull();
    await expect((await mentionFetch("https://publisher.example/post")).text()).rejects.toThrow(/exceeds 1 MiB/);
    const huge = new Uint8Array(1024 * 1024).fill(0x61);
    serve(() => new Response(chunked(Array(5).fill(huge), () => cancelled++)));
    await expect((await platformFetch("https://publisher.example/feed")).text()).rejects.toThrow(/exceeds 4 MiB/);
    expect(cancelled).toBe(3);
  });
});
