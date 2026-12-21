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
