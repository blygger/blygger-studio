// Small video clips (ROADMAP row 190; Fable's ruling, session 102): upload by
// bytes, serve byte ranges behind the same visibility check, draw as a player
// with a fallback link, and redraw any <video> on the way in.
import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { byteRange } from "../src/media-range.ts";
import { sanitizeHtml } from "../src/importer/sanitize.ts";
import { excerptFromHtml, plainText, renderMarkdown } from "../src/markdown.ts";
import { posterKey, posterUrl } from "../src/media-poster.ts";
import { sniffVideo } from "../src/api.ts";
import { attachmentHtml } from "../src/util.ts";
import { apiJson, BASE, getPublic, login, testItemRevision } from "./helpers.ts";

/** The first bytes of an MP4 (an ISO BMFF `ftyp` box) and of a WebM (EBML's magic). */
const MP4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, ...new TextEncoder().encode("rest of the clip")]);
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 2, 3, 4]);

/** A JPEG's first bytes (SOI, then an APP0 marker), enough for the poster's byte check. */
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3]);

async function upload(cookie: string, file: File, itemId?: string, inline = false, poster?: File) {
  const form = new FormData();
  form.set("file", file);
  if (poster) form.set("poster", poster);
  if (itemId) (form.set("itemId", itemId), form.set("expectedRevision", String(await testItemRevision(itemId))));
  if (inline) form.set("inline", "true");
  const res = await SELF.fetch(`${BASE}/blyg/api/media`, { method: "POST", headers: { cookie }, body: form });
  return { status: res.status, json: (await res.json()) as { url: string; mime: string; message?: string } };
}

describe("byteRange", () => {
  const tag = '"abc"';
  it("reads the three single-range forms", () => {
    expect(byteRange("bytes=0-3", 10, tag)).toEqual({ kind: "partial", offset: 0, length: 4 });
    expect(byteRange("bytes=6-", 10, tag)).toEqual({ kind: "partial", offset: 6, length: 4 });
    expect(byteRange("bytes=-3", 10, tag)).toEqual({ kind: "partial", offset: 7, length: 3 });
    expect(byteRange("bytes=8-100", 10, tag)).toEqual({ kind: "partial", offset: 8, length: 2 });
    expect(byteRange("bytes=-50", 10, tag)).toEqual({ kind: "partial", offset: 0, length: 10 });
  });
  it("is unsatisfiable past the end", () => {
    expect(byteRange("bytes=10-", 10, tag)).toEqual({ kind: "unsatisfiable" });
    expect(byteRange("bytes=-0", 10, tag)).toEqual({ kind: "unsatisfiable" });
  });
  it("serves the whole file for what it does not handle", () => {
    for (const header of ["bytes=0-1,4-5", "items=0-1", "bytes=5-2", "bytes=-", "nonsense"]) expect(byteRange(header, 10, tag)).toEqual({ kind: "full" });
  });
  it("lets If-None-Match and a stale If-Range win over the range", () => {
    expect(byteRange("bytes=0-3", 10, tag, undefined, '"abc"')).toEqual({ kind: "full" });
    expect(byteRange("bytes=0-3", 10, tag, '"other"')).toEqual({ kind: "full" });
    expect(byteRange("bytes=0-3", 10, tag, 'W/"abc"')).toEqual({ kind: "full" });
    expect(byteRange("bytes=0-3", 10, tag, '"abc"')).toEqual({ kind: "partial", offset: 0, length: 4 });
  });
});

describe("video in the sanitizer: redrawn, never passed through", () => {
  it("keeps a usable src and forces the safe attributes, dropping the rest", async () => {
    const out = await sanitizeHtml('<video src="https://a.example/c.mp4" autoplay loop muted crossorigin="use-credentials" onplay="x()" controlslist="nodownload" poster="https://a.example/p.jpg" width="640" height="abc"><a href="https://a.example/c.mp4">clip</a></video>');
    expect(out).toContain('<video src="https://a.example/c.mp4" poster="https://a.example/p.jpg" width="640" controls="" preload="metadata" playsinline="">');
    for (const gone of ["autoplay", "loop", "muted", "crossorigin", "onplay", "controlslist", 'height="abc"']) expect(out).not.toContain(gone);
    expect(out).toContain('<a href="https://a.example/c.mp4">clip</a></video>');
  });
  it("takes the src from the first usable <source>, and drops source and track", async () => {
    const out = await sanitizeHtml('<video autoplay><source src="http://a.example/c.mp4"><source src="https://a.example/c.webm" type="video/webm"><track src="https://a.example/t.vtt">fallback</video>');
    expect(out).toBe('<video src="https://a.example/c.webm" controls="" preload="metadata" playsinline="">fallback</video>');
  });
  it("unwraps a video with no usable src, keeping its fallback", async () => {
    for (const src of ["http://a.example/c.mp4", "javascript:alert(1)", "data:video/mp4;base64,AAAA", ""]) {
      const out = await sanitizeHtml(`<video src="${src}" autoplay><a href="https://a.example/c.mp4">clip</a></video>`);
      expect(out).toBe('<a href="https://a.example/c.mp4">clip</a>');
    }
  });
  it("keeps a relative src, like an image's, and refuses an http poster", async () => {
    const out = await sanitizeHtml('<video src="/blyg/media/x/y.mp4" poster="http://a.example/p.jpg">clip</video>');
    expect(out).toBe('<video src="/blyg/media/x/y.mp4" controls="" preload="metadata" playsinline="">clip</video>');
  });
  it("does not let input forge the source marker", async () => {
    const out = await sanitizeHtml('<video data-vforged="0"><source src="https://a.example/c.mp4"></video><video data-vforged="0">x</video>', () => "forged");
    expect(out).toBe('<video src="https://a.example/c.mp4" controls="" preload="metadata" playsinline=""></video>x');
  });
  it("leaves audio unwrapped", async () => {
    expect(await sanitizeHtml('<audio src="https://a.example/a.mp3" autoplay>song</audio>')).toBe("song");
  });
});

describe("rendering and serving a clip", () => {
  it("draws ![alt](clip.mp4) as a player with the link inside, and images as images", () => {
    const html = renderMarkdown("![The lidar sweep](/blyg/media/abc/def.mp4)\n\n![a photo](/blyg/media/abc/def.png)");
    expect(html).toContain('<video src="/blyg/media/abc/def.mp4" controls preload="metadata" playsinline><a href="/blyg/media/abc/def.mp4">The lidar sweep</a></video>');
    expect(html).toContain('<img src="/blyg/media/abc/def.png" alt="a photo">');
    expect(renderMarkdown("![](https://a.example/x.webm?t=1)")).toContain('<video src="https://a.example/x.webm?t=1"');
  });
  it("draws an unplaced clip attachment as a player", () => {
    expect(attachmentHtml("https://a.example/m/x.mp4", "clip")).toBe('<p><video src="https://a.example/m/x.mp4" controls preload="metadata" playsinline><a href="https://a.example/m/x.mp4">clip</a></video></p>');
    expect(attachmentHtml("https://a.example/m/x.png", "pic")).toBe('<p><img src="https://a.example/m/x.png" alt="pic"></p>');
  });
  it("sniffs the type from the bytes", () => {
    expect(sniffVideo(MP4)).toBe("video/mp4");
    expect(sniffVideo(WEBM)).toBe("video/webm");
    expect(sniffVideo(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });

  it("uploads an mp4, refuses a mislabelled or oversized one, and serves ranges of a published clip", async () => {
    const cookie = await login();
    expect((await upload(cookie, new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6, 7, 8])], "fake.mp4", { type: "video/mp4" }))).status).toBe(415);
    const big = new Uint8Array(7 * 1024 * 1024 + 1); // over the 7 MB default
    big.set(MP4.subarray(0, 12));
    expect((await upload(cookie, new File([big], "big.mp4", { type: "video/mp4" }))).status).toBe(413);
    const id = (await apiJson(cookie, "POST", "/blyg/api/items", { contentMd: "draft" })).json.id as string;
    const { status, json } = await upload(cookie, new File([MP4], "clip.mp4", { type: "video/mp4" }), id, true);
    expect(status).toBe(201);
    expect(json.mime).toBe("video/mp4");
    expect(json.url).toMatch(/\.mp4$/);
    const path = new URL(json.url).pathname;
    // Unpublished: a range is refused like a whole read.
    expect((await SELF.fetch(`${BASE}${path}`, { headers: { Range: "bytes=0-3" } })).status).toBe(404);
    await apiJson(cookie, "PATCH", `/blyg/api/items/${id}`, { contentMd: `![the clip](${json.url})` });
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${id}/publish`, {})).status).toBe(200);
    const whole = await SELF.fetch(`${BASE}${path}`);
    expect(whole.status).toBe(200);
    expect(whole.headers.get("accept-ranges")).toBe("bytes");
    expect(whole.headers.get("content-type")).toBe("video/mp4");
    expect(whole.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(MP4);
    const part = await SELF.fetch(`${BASE}${path}`, { headers: { Range: "bytes=4-7" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 4-7/${MP4.length}`);
    expect(part.headers.get("etag")).toBe(whole.headers.get("etag"));
    expect(new TextDecoder().decode(await part.arrayBuffer())).toBe("ftyp");
    const past = await SELF.fetch(`${BASE}${path}`, { headers: { Range: `bytes=${MP4.length}-` } });
    expect(past.status).toBe(416);
    expect(past.headers.get("content-range")).toBe(`bytes */${MP4.length}`);
    // An answer to this request's range, not the file: never cached (session 106).
    expect(past.headers.get("cache-control")).toBe("no-store");
    // The published page draws it as a player, and the item document lists it with its sniffed type.
    const page = await (await getPublic(`/blyg/f/${id}/`)).text();
    expect(page).toMatch(/<video src="[^"]+\.mp4" controls preload="metadata" playsinline><a href="[^"]+\.mp4">the clip<\/a><\/video>/);
    const doc = (await (await getPublic(`/blyg/items/${id}.json`)).json()) as { media: { url: string; mime: string }[] };
    expect(doc.media.map((m) => m.mime)).toEqual(["video/mp4"]);
  });

  it("an attachment clip not placed in the text is appended as a player on the page and in the feed", async () => {
    const cookie = await login();
    const id = (await apiJson(cookie, "POST", "/blyg/api/items", { contentMd: "draft" })).json.id as string;
    const clip = await upload(cookie, new File([WEBM], "tool.webm", { type: "video/webm" }), id);
    expect(clip.status).toBe(201);
    await apiJson(cookie, "PATCH", `/blyg/api/items/${id}`, { contentMd: "A clip from a tool." });
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${id}/publish`, {})).status).toBe(200);
    const key = new URL(clip.json.url).pathname.split("/media/")[1];
    for (const html of [await (await getPublic(`/blyg/f/${id}/`)).text(), await (await getPublic("/blyg/feed.xml")).text()]) {
      expect(html).toMatch(new RegExp(`<video src="[^"]*${key.replace(".", "\\.")}" controls preload="metadata" playsinline>`));
      expect(html).not.toMatch(new RegExp(`<img[^>]*${key.replace(".", "\\.")}`));
    }
  });

  it("the clip limits are settings: free-tier defaults, raised or lowered by the owner, bounded by the body limit", async () => {
    const cookie = await login();
    const settings = async () => (await apiJson(cookie, "GET", "/blyg/api/settings")).json as { videoClipMb: number; videoClipsMax: number; videoClipMbCeiling: number };
    // The ceiling is what one upload carries: 50 MB of body, less a poster and the form, in whole MB.
    expect(await settings()).toMatchObject({ videoClipMb: 7, videoClipsMax: 100, videoClipMbCeiling: 49 });
    for (const bad of [{ videoClipMb: 0 }, { videoClipMb: 1.5 }, { videoClipsMax: -1 }, { videoClipMb: "9" }]) expect((await apiJson(cookie, "PATCH", "/blyg/api/settings", bad)).status).toBe(400);
    try {
      // Lowered: a 1 MB cap refuses a 2 MB clip.
      expect((await apiJson(cookie, "PATCH", "/blyg/api/settings", { videoClipMb: 1 })).status).toBe(200);
      const two = new Uint8Array(2 * 1024 * 1024);
      two.set(MP4.subarray(0, 12));
      const refused = await upload(cookie, new File([two], "two.mp4", { type: "video/mp4" }));
      expect(refused.status).toBe(413);
      expect(refused.json.message).toBe("a clip may be at most 1 MB");
      // Never above the ceiling: a save past it is refused, and says how far it may go.
      const past = await apiJson(cookie, "PATCH", "/blyg/api/settings", { videoClipMb: 50 });
      expect(past.status).toBe(400);
      expect(JSON.stringify(past.json)).toContain("videoClipMb must be a whole number from 1 to 49");
      expect((await apiJson(cookie, "PATCH", "/blyg/api/settings", { videoClipMb: 49 })).status).toBe(200);
      // An upload has its own 50 MB budget: a 9 MB clip goes up, past the 8 MB every other write keeps.
      const nine = new Uint8Array(9 * 1024 * 1024);
      nine.set(MP4.subarray(0, 12));
      expect((await upload(cookie, new File([nine], "nine.mp4", { type: "video/mp4" }))).status).toBe(201);
      const json = await apiJson(cookie, "POST", "/blyg/api/items", { contentMd: "x".repeat(9 * 1024 * 1024) });
      expect(json.status).toBe(413);
      // A value stored before the ceiling (or under a larger upload limit) is served as it applies.
      await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('video_clip_mb', '60')").run();
      expect(await settings()).toMatchObject({ videoClipMb: 49, videoClipMbCeiling: 49 });
      // The upload itself still holds to the body limit, whatever is stored.
      const over = new Uint8Array(50 * 1024 * 1024 - 32 * 1024);
      over.set(MP4.subarray(0, 12));
      expect((await upload(cookie, new File([over], "over.mp4", { type: "video/mp4" }))).json.message).toBe("a clip may be at most 49.9 MB");
      // Off: no clip uploads at all, while images still upload.
      expect((await apiJson(cookie, "PATCH", "/blyg/api/settings", { videoClipsMax: 0 })).status).toBe(200);
      const off = await upload(cookie, new File([MP4], "c.mp4", { type: "video/mp4" }));
      expect(off.status).toBe(413);
      expect(off.json.message).toBe("video clips are turned off in Settings");
      expect((await upload(cookie, new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2])], "p.png", { type: "image/png" }))).status).toBe(201);
    } finally {
      await apiJson(cookie, "PATCH", "/blyg/api/settings", { videoClipMb: 7, videoClipsMax: 100 });
    }
  });
});

describe("a clip's poster (session 106)", () => {
  const SHA = "a".repeat(64);
  it("is named by the clip's own address: only the studio's .p. form has one", () => {
    expect(posterKey(`media/abc/${SHA}.p.mp4`)).toBe(`media/abc/${SHA}.p.jpg`);
    expect(posterKey(`media/abc/${SHA}.p.webm`)).toBe(`media/abc/${SHA}.p.jpg`);
    expect(posterKey(`media/abc/${SHA}.mp4`)).toBeNull();
    expect(posterUrl(`https://b.example/blyg/media/abc/${SHA}.p.mp4`)).toBe(`https://b.example/blyg/media/abc/${SHA}.p.jpg`);
    expect(posterUrl(`https://b.example/media/abc/${SHA}.p.mp4?x=1#t=2`)).toBe(`https://b.example/media/abc/${SHA}.p.jpg`);
    for (const other of [`https://b.example/media/abc/${SHA}.mp4`, "https://b.example/clip.p.mp4", `https://b.example/media/ABC/${SHA}.p.mp4`]) expect(posterUrl(other)).toBeNull();
  });
  it("renders as the player's poster, and nowhere else", () => {
    const src = `https://b.example/blyg/media/abc/${SHA}.p.mp4`;
    expect(renderMarkdown(`![c](${src})`)).toContain(`<video src="${src}" poster="https://b.example/blyg/media/abc/${SHA}.p.jpg" controls preload="metadata" playsinline>`);
    expect(renderMarkdown("![c](https://b.example/c.mp4)")).not.toContain("poster");
  });
  it("is stored beside the clip, served with exactly its visibility, and deleted with it", async () => {
    const cookie = await login();
    const id = (await apiJson(cookie, "POST", "/blyg/api/items", { contentMd: "draft" })).json.id as string;
    const clip = await upload(cookie, new File([MP4], "clip.mp4", { type: "video/mp4" }), id, true, new File([JPEG], "poster.jpg", { type: "image/jpeg" }));
    expect(clip.status).toBe(201);
    expect(clip.json.url).toMatch(/\/[0-9a-f]{64}\.p\.mp4$/);
    const poster = new URL(clip.json.url.replace(/\.p\.mp4$/, ".p.jpg")).pathname;
    expect((await SELF.fetch(`${BASE}${poster}`)).status).toBe(404);
    const owner = await SELF.fetch(`${BASE}${poster}`, { headers: { cookie } });
    expect(owner.status).toBe(200);
    expect(owner.headers.get("content-type")).toBe("image/jpeg");
    expect(owner.headers.get("cache-control")).toBe("no-store");
    expect(new Uint8Array(await owner.arrayBuffer())).toEqual(JPEG);
    await apiJson(cookie, "PATCH", `/blyg/api/items/${id}`, { contentMd: `![](${clip.json.url})` });
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${id}/publish`, {})).status).toBe(200);
    const [still, video] = await Promise.all([SELF.fetch(`${BASE}${poster}`), SELF.fetch(`${BASE}${new URL(clip.json.url).pathname}`)]);
    expect(still.status).toBe(200);
    expect(still.headers.get("cache-control")).toBe(video.headers.get("cache-control"));
    expect(still.headers.get("x-content-type-options")).toBe("nosniff");
    const page = await (await getPublic(`/blyg/f/${id}/`)).text();
    expect(page).toContain(` poster="${clip.json.url.replace(/\.p\.mp4$/, ".p.jpg")}"`);
  });
  it("refuses a poster on an image, a poster that is not a JPEG, and an oversized one", async () => {
    const cookie = await login();
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2])], "p.png", { type: "image/png" });
    expect((await upload(cookie, png, undefined, false, new File([JPEG], "p.jpg", { type: "image/jpeg" }))).status).toBe(400);
    expect((await upload(cookie, new File([MP4], "c.mp4", { type: "video/mp4" }), undefined, false, new File([MP4], "p.jpg", { type: "image/jpeg" }))).status).toBe(415);
    const huge = new Uint8Array(256 * 1024 + 1);
    huge.set(JPEG);
    expect((await upload(cookie, new File([MP4], "c.mp4", { type: "video/mp4" }), undefined, false, new File([huge], "p.jpg", { type: "image/jpeg" }))).status).toBe(413);
  });
  it("a draft's poster leaves with its clip", async () => {
    const cookie = await login();
    const id = (await apiJson(cookie, "POST", "/blyg/api/items", { contentMd: "draft" })).json.id as string;
    const clip = await upload(cookie, new File([MP4], "clip.mp4", { type: "video/mp4" }), id, false, new File([JPEG], "poster.jpg", { type: "image/jpeg" }));
    const mediaId = (clip.json as unknown as { id: string }).id;
    const poster = new URL(clip.json.url.replace(/\.p\.mp4$/, ".p.jpg")).pathname;
    expect((await SELF.fetch(`${BASE}${poster}`, { headers: { cookie } })).status).toBe(200);
    expect((await apiJson(cookie, "DELETE", `/blyg/api/media/${mediaId}`, { expectedRevision: await testItemRevision(id) })).status).toBe(200);
    expect((await SELF.fetch(`${BASE}${poster}`, { headers: { cookie } })).status).toBe(404);
  });
});

describe("a clip in excerpt text (session 106)", () => {
  it("its fallback link is not words of the post", () => {
    expect(plainText("test\n\n![](https://b.example/c.mp4)")).toBe("test");
    expect(excerptFromHtml(renderMarkdown("test\n\n![](https://b.example/c.mp4)"))).toBe("test [video]");
    expect(excerptFromHtml(renderMarkdown("test\n\n![the dog](https://b.example/c.mp4)"))).toBe("test [video: the dog]");
  });
});
