import { test, expect, type Page } from "./fixture";

// Short clips (ROADMAP row 190): a clip goes up through the same attach button
// as an image, lands as `![](…mp4)` where the author is writing, previews as a
// player with the file linked inside, and is served by byte range, which Safari
// and iOS need to play it at all. The serving rules themselves are owned by
// test/media-range.oracle.test.ts; this checks the browser path end to end.
// An MP4 begins with its `ftyp` box; the upload's byte check reads only that.
const CLIP = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.from("clip fixture bytes for e2e")]);
const CLIP_URL = String.raw`http://127\.0\.0\.1:8787/media/[0-9abcdefghjkmnpqrstvwxyz]{8}/[a-f0-9]{64}\.mp4`;

async function login(page: Page) {
  await page.goto("/studio");
  await page.locator('[name="password"]').fill("test-password");
  await page.getByRole("button", { name: "log in", exact: true }).click();
  await expect(page.locator("#composer-text")).toBeVisible();
}

test("a clip attached in the editor previews as a player and is served by range", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await login(page);
  await page.locator("#composer-full").click();
  const box = page.locator("#md-input");
  await box.fill("A clip:\n\n");
  await box.evaluate((el) => { const t = el as HTMLTextAreaElement; t.focus(); t.setSelectionRange(t.value.length, t.value.length); });
  const chooser = page.waitForEvent("filechooser");
  const uploaded = page.waitForResponse((r) => r.url().endsWith("/api/media"));
  await page.keyboard.type("/image");
  await (await chooser).setFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: CLIP });
  expect((await uploaded).status()).toBe(201);
  await expect(box).toHaveValue(new RegExp(`^A clip:\\n\\n!\\[\\]\\((${CLIP_URL})\\)`));
  const url = /!\[\]\(([^)]+)\)/.exec(await box.inputValue())![1];

  // The preview runs the sanitizer, which redraws a usable <video> from checked values.
  const video = page.locator("#preview-body video");
  // On a phone the preview sits behind its tab, so the player is checked in the page, not on screen.
  await expect(video).toHaveCount(1);
  await expect(video).toHaveAttribute("src", url);
  await expect(video).toHaveAttribute("controls", "");
  await expect(video).toHaveAttribute("preload", "metadata");
  await expect(video).not.toHaveAttribute("autoplay", /.*/);
  await expect(video.locator("a")).toHaveAttribute("href", url);

  // The owner's browser reads the unpublished clip by range, as a player would.
  const head = await page.request.get(url, { headers: { Range: "bytes=0-11" } });
  expect(head.status()).toBe(206);
  expect(head.headers()["content-range"]).toBe(`bytes 0-11/${CLIP.length}`);
  expect(head.headers()["content-type"]).toBe("video/mp4");
  expect(Buffer.from(await head.body()).equals(CLIP.subarray(0, 12))).toBe(true);
  // Before publication nobody else can read it, by range or whole.
  const stranger = await page.context().browser()!.newContext();
  try {
    expect((await stranger.request.get(url, { headers: { Range: "bytes=0-11" } })).status()).toBe(404);
  } finally { await stranger.close(); }
  expect(errors).toEqual([]);
});

// Session 106. A clip shows a frame from inside it before it plays: the studio picks one at
// upload and stores it beside the clip, and the address says so (`.p.webm` → `.p.jpg`). The
// fixture is two seconds of WebM (Playwright's Chromium decodes VP9, not H.264) whose first
// half second is black, the frame a player would otherwise show.
test("a clip goes up with a poster picked from inside it, not its black first frame", async ({ page }) => {
  await login(page);
  await page.locator("#composer-full").click();
  const box = page.locator("#md-input");
  await box.fill("A clip:\n\n");
  await box.evaluate((el) => { const t = el as HTMLTextAreaElement; t.focus(); t.setSelectionRange(t.value.length, t.value.length); });
  const chooser = page.waitForEvent("filechooser");
  const uploaded = page.waitForResponse((r) => r.url().endsWith("/api/media"));
  await page.keyboard.type("/image");
  await (await chooser).setFiles("e2e/fixtures/black-start.webm");
  expect((await uploaded).status()).toBe(201);
  await expect(box).toHaveValue(/!\[\]\([^)]+\.p\.webm\)/);
  const url = /!\[\]\(([^)]+)\)/.exec(await box.inputValue())![1];
  const poster = url.replace(/\.p\.webm$/, ".p.jpg");
  // The preview's sanitizer keeps only an https poster, and this server is http, so the
  // poster attribute itself is the renderer oracle's (test/clip-poster.oracle.test.ts).
  const still = await page.request.get(poster);
  expect(still.status()).toBe(200);
  expect(still.headers()["content-type"]).toBe("image/jpeg");
  // The poster is a frame with something in it: its mean brightness is far from black.
  const mean = await page.evaluate(async (src) => {
    const image = new Image(); image.src = src; await image.decode();
    const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext("2d")!; context.drawImage(image, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let sum = 0; for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2];
    return sum / (data.length / 4) / 3;
  }, poster);
  expect(mean).toBeGreaterThan(40);
});

/** An ISO BMFF box, and a QuickTime movie whose one video track has the given codec. */
const box = (type: string, ...payload: Buffer[]) => {
  const body = Buffer.concat(payload), head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0); head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
};
const movie = (codec: string) => {
  const hdlr = (h: string) => box("hdlr", Buffer.alloc(8), Buffer.from(h, "latin1"), Buffer.alloc(12));
  const stsd = box("stsd", Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]), box(codec, Buffer.alloc(16)));
  return Buffer.concat([box("ftyp", Buffer.from("qt  "), Buffer.alloc(4)), box("mdat", Buffer.from("frames")), box("moov", box("trak", box("mdia", hdlr("vide"), box("minf", hdlr("alis"), box("stbl", stsd)))))]);
};

// Session 106: an iPad clip was dropped with no word. A file the studio does not take is named
// with the reason, and nothing is sent for it; an H.264 .mov (Most Compatible) goes up as MP4.
test("a refused file says why, and an H.264 .mov goes up as an MP4", async ({ page }) => {
  await login(page);
  await page.locator("#composer-full").click();
  const box_ = page.locator("#md-input");
  await box_.fill("Files:\n\n");
  const uploads: string[] = [];
  page.on("request", (r) => { if (r.url().endsWith("/api/media")) uploads.push(r.url()); });
  const pick = async (file: { name: string; mimeType: string; buffer: Buffer }) => {
    await box_.evaluate((el) => { const t = el as HTMLTextAreaElement; t.focus(); t.setSelectionRange(t.value.length, t.value.length); });
    const chooser = page.waitForEvent("filechooser");
    await page.keyboard.type("/image");
    await (await chooser).setFiles(file);
  };
  await pick({ name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await expect(page.getByText(/notes\.pdf can't be attached \(application\/pdf\)/)).toBeVisible();
  await pick({ name: "IMG_0043.MOV", mimeType: "video/quicktime", buffer: movie("hvc1") });
  await expect(page.getByText(/IMG_0043\.MOV is HEVC/)).toBeVisible();
  expect(uploads).toEqual([]);

  const uploaded = page.waitForResponse((r) => r.url().endsWith("/api/media"));
  await pick({ name: "IMG_0042.MOV", mimeType: "video/quicktime", buffer: movie("avc1") });
  const response = await uploaded;
  expect(response.status()).toBe(201);
  expect(((await response.json()) as { mime: string }).mime).toBe("video/mp4");
  await expect(box_).toHaveValue(/!\[\]\([^)]+\.mp4\)/);
});

// Session 106: in the item list a clip drew as a full player inside the row's button. It is a
// still the size an image is there, and the row, not the clip, takes the click.
test("a clip in the item list is a still the size of a line, and the row takes the click", async ({ page }) => {
  await login(page);
  const text = page.locator("#composer-text"), title = `Listed clip ${crypto.randomUUID().slice(0, 8)}`;
  await text.fill(`${title}\n\n`);
  await text.evaluate((el) => { const t = el as HTMLTextAreaElement; t.focus(); t.setSelectionRange(t.value.length, t.value.length); });
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.type("/image");
  await (await chooser).setFiles("e2e/fixtures/black-start.webm");
  await expect(text).toHaveValue(/\.p\.webm\)/);
  const row = page.locator("li.item-row", { hasText: title });
  const clip = row.locator(".item-title video");
  await expect(clip).toHaveCount(1);
  const height = await clip.evaluate((el) => el.getBoundingClientRect().height);
  const line = await row.locator(".item-title").evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(height).toBeLessThanOrEqual(line * 1.25);
  expect(await clip.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
});

// Session 106: a pin keeps its version's clips forever (spec §8 rule 4), so pinning a version
// with a clip says how many and how much, and "don't pin" backs out with nothing sent.
test("pinning a version with a clip warns what it keeps forever, and can be backed out of", async ({ page }) => {
  await login(page);
  await page.locator("#composer-full").click();
  const box = page.locator("#md-input");
  await box.fill(`Pinned clip ${crypto.randomUUID().slice(0, 8)}\n\n`);
  await box.evaluate((el) => { const t = el as HTMLTextAreaElement; t.focus(); t.setSelectionRange(t.value.length, t.value.length); });
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.type("/image");
  await (await chooser).setFiles("e2e/fixtures/black-start.webm");
  await expect(box).toHaveValue(/\.p\.webm\)/);
  await page.locator("#publish-btn").click();
  await expect(page.locator("#published-banner")).toContainText("published v1");
  const pins: string[] = [];
  page.on("request", (r) => { if (r.url().endsWith("/versions/1/pin")) pins.push(r.url()); });
  const openPin = async () => {
    await page.getByRole("button", { name: "more actions" }).click();
    await page.getByRole("dialog", { name: "actions" }).getByRole("button", { name: /^pin v1…/ }).click();
    const sheet = page.getByRole("dialog", { name: /^Pin v1\? This is irrevocable/ });
    await expect(sheet).toContainText(/This version carries a clip \(\d+(\.\d)? MB\)\. A pin promises to serve it forever/);
    return sheet;
  };
  const sheet = await openPin();
  await sheet.getByRole("button", { name: "don't pin" }).click();
  await expect(sheet).toHaveCount(0);
  expect(pins).toEqual([]);
  const again = await openPin();
  const pinned = page.waitForResponse((r) => r.url().endsWith("/versions/1/pin"));
  await again.getByRole("button", { name: "pin with clips" }).click();
  expect((await pinned).ok()).toBe(true);
});
