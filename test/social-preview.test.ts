// Link previews (session 96): a long og:description, the avatar fallback as a
// small card, and the owner's switch that drops the avatar from item previews.
import { SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { apiJson, BASE, createAndPublish, getPublic, login, testItemRevision } from "./helpers.ts";

const meta = (html: string, attr: string, name: string) => new RegExp(`<meta ${attr}="${name}" content="([^"]*)">`).exec(html)?.[1];

async function uploadAvatar(cookie: string, file = new File([new Uint8Array([7, 7])], "me.png", { type: "image/png" })) {
  const form = new FormData();
  form.set("file", file);
  const avatar = (await (await SELF.fetch(`${BASE}/blyg/api/media`, { method: "POST", headers: { cookie }, body: form })).json()) as { id: string; url: string };
  await apiJson(cookie, "PATCH", "/blyg/api/settings", { avatarMediaId: avatar.id });
  return new URL(avatar.url, BASE).pathname;
}

// Settings outlive a test in this pool.
beforeEach(async () => {
  await apiJson(await login(), "PATCH", "/blyg/api/settings", { siteUrl: "https://example.org/blyg/", avatarMediaId: "", socialAvatar: true });
});

describe("og:description", () => {
  const sentence = "Protocols are the thin layer where coordination happens between strangers. ";

  it("carries up to 1,000 characters, cut at a word, while the meta description stays short", async () => {
    // A thread: a fragment is capped at 1,000 characters, so its whole text always fits.
    const cookie = await login();
    const id = (await apiJson(cookie, "POST", "/blyg/api/items", { contentMd: sentence.repeat(30), kind: "thread" })).json.id as string;
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${id}/publish`, {})).status).toBe(200);
    const html = await (await getPublic(`/blyg/t/${id}/`)).text();
    const og = meta(html, "property", "og:description")!;
    expect(og.length).toBeLessThanOrEqual(1001);
    expect(og.length).toBeGreaterThan(800);
    expect(og.endsWith("…")).toBe(true);
    expect(og.slice(0, -1)).toMatch(/[a-z.]$/);
    expect(sentence.repeat(30)).toContain(og.slice(0, -1));
    expect(meta(html, "name", "description")!.length).toBeLessThanOrEqual(201);
  });

  it("is the whole text when it fits", async () => {
    const id = await createAndPublish(await login(), "# Title\n\nA short body.");
    const html = await (await getPublic(`/blyg/f/${id}/`)).text();
    expect(meta(html, "property", "og:description")).toBe("A short body.");
  });
});

describe("the avatar in item previews", () => {
  it("is a small card, not the large banner", async () => {
    const cookie = await login();
    await uploadAvatar(cookie);
    const id = await createAndPublish(cookie, "no picture here");
    const html = await (await getPublic(`/blyg/f/${id}/`)).text();
    expect(meta(html, "property", "og:image")).toBeTruthy();
    expect(meta(html, "name", "twitter:card")).toBe("summary");
  });

  it("is left out when the owner turns it off, on live and pinned pages alike", async () => {
    const cookie = await login();
    await uploadAvatar(cookie);
    await apiJson(cookie, "PATCH", "/blyg/api/settings", { socialAvatar: false });
    expect((await apiJson(cookie, "GET", "/blyg/api/settings")).json.socialAvatar).toBe(false);
    const id = await createAndPublish(cookie, "no picture here either");
    await apiJson(cookie, "PUT", `/blyg/api/items/${id}/versions/1/pin`);
    for (const path of [`/blyg/f/${id}/`, `/blyg/f/${id}/v1/`]) {
      const html = await (await getPublic(path)).text();
      expect(html).not.toContain("og:image");
      expect(meta(html, "name", "twitter:card")).toBe("summary");
    }
    // The archive is the blyg itself: its face stays.
    expect(await (await getPublic("/blyg/archive/")).text()).toContain('property="og:image"');
  });
});

describe("the public favicon", () => {
  it("uses the avatar on mounted public pages independently of social previews", async () => {
    const cookie = await login();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="10"/></svg>';
    const avatarPath = await uploadAvatar(cookie, new File([svg], "avatar.svg", { type: "image/svg+xml" }));
    await apiJson(cookie, "PATCH", "/blyg/api/settings", { socialAvatar: false });
    const id = await createAndPublish(cookie, "a public fragment");
    await apiJson(cookie, "PUT", `/blyg/api/items/${id}/versions/1/pin`);
    for (const path of ["/blyg/", "/blyg/archive/", `/blyg/f/${id}/`, `/blyg/f/${id}/v1/`]) {
      const html = await (await getPublic(path)).text();
      expect(html).toContain(`<link rel="icon" href="${avatarPath}">`);
    }
    const icon = await getPublic(avatarPath);
    expect(icon.status).toBe(200);
    expect(icon.headers.get("Content-Type")).toContain("image/svg+xml");
    await apiJson(cookie, "PATCH", "/blyg/api/settings", { avatarMediaId: "" });
    const html = await (await getPublic(`/blyg/f/${id}/`)).text();
    expect(html).not.toContain('<link rel="icon"');
  });
});

// Session 110: a video post unfurled with the avatar. Its picture is the video's.
describe("the picture of a video post", () => {
  const MP4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, 1, 2, 3]);
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3]);
  async function clip(cookie: string, id: string, poster: boolean) {
    const form = new FormData();
    form.set("file", new File([MP4], "clip.mp4", { type: "video/mp4" }));
    if (poster) form.set("poster", new File([JPEG], "poster.jpg", { type: "image/jpeg" }));
    form.set("itemId", id);
    form.set("expectedRevision", String(await testItemRevision(id)));
    form.set("inline", "true");
    return ((await (await SELF.fetch(`${BASE}/blyg/api/media`, { method: "POST", headers: { cookie }, body: form })).json()) as { url: string }).url;
  }
  async function publishWith(cookie: string, body: (id: string) => Promise<string>) {
    const id = (await apiJson(cookie, "POST", "/blyg/api/items", { contentMd: "draft" })).json.id as string;
    await apiJson(cookie, "PATCH", `/blyg/api/items/${id}`, { contentMd: await body(id) });
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${id}/publish`, {})).status).toBe(200);
    return (await getPublic(`/blyg/f/${id}/`)).text();
  }

  it("is a clip's poster frame, as a large card, not the avatar", async () => {
    const cookie = await login();
    await uploadAvatar(cookie);
    let url = "";
    const html = await publishWith(cookie, async (id) => `a clip\n\n![](${(url = await clip(cookie, id, true))})`);
    expect(new URL(meta(html, "property", "og:image")!).pathname).toBe(new URL(url.replace(/\.p\.mp4$/, ".p.jpg")).pathname);
    expect(meta(html, "name", "twitter:card")).toBe("summary_large_image");
  });

  it("is the avatar for a clip stored without a poster", async () => {
    const cookie = await login();
    const avatar = await uploadAvatar(cookie);
    const html = await publishWith(cookie, async (id) => `a clip\n\n![](${await clip(cookie, id, false)})`);
    expect(new URL(meta(html, "property", "og:image")!).pathname).toBe(avatar);
  });

  it("is a YouTube video's thumbnail when the link stands alone, as the page shows it", async () => {
    const cookie = await login();
    await uploadAvatar(cookie);
    const html = await publishWith(cookie, async () => "watch this\n\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42");
    expect(meta(html, "property", "og:image")).toBe("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
    expect(meta(html, "name", "twitter:card")).toBe("summary_large_image");
    // A titled link in prose is a link, not a player, so not the picture.
    const prose = await publishWith(cookie, async () => "see [this talk](https://youtu.be/dQw4w9WgXcQ) for more");
    expect(meta(prose, "property", "og:image")).not.toContain("ytimg");
  });

  it("gives way to an image in the post", async () => {
    const cookie = await login();
    let pic = "";
    const html = await publishWith(cookie, async (id) => {
      const form = new FormData();
      form.set("file", new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "pic.png", { type: "image/png" }));
      form.set("itemId", id);
      form.set("expectedRevision", String(await testItemRevision(id)));
      pic = ((await (await SELF.fetch(`${BASE}/blyg/api/media`, { method: "POST", headers: { cookie }, body: form })).json()) as { url: string }).url;
      return `![a picture](${pic})\n\n![](${await clip(cookie, id, true)})\n\nhttps://youtu.be/dQw4w9WgXcQ`;
    });
    expect(new URL(meta(html, "property", "og:image")!).pathname).toBe(new URL(pic).pathname);
  });
});
