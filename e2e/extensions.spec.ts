import { test, expect, type Page } from './fixture';

// Studio extensions (docs/extensions.md). The browser suite compiles in every
// extension (playwright.config.ts: BLYG_EXTENSIONS=all), so the rest of the
// suite runs against a Studio whose extensions are compiled in and off. This
// file turns the example extension on, uses each slot, and turns it off again.
async function login(page: Page) {
  await page.goto('/studio/login'); await page.locator('[name=password]').fill('test-password');
  await page.getByRole('button', { name: 'log in', exact: true }).click();
  await expect(page.locator('#composer-text')).toBeVisible();
}
const patchSettings = (page: Page, body: Record<string, unknown>) =>
  page.evaluate(async (patch) => {
    const response = await fetch('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
    if (!response.ok) throw new Error(`settings ${response.status}`);
  }, body);
const setExtensions = (page: Page, extensions: string[]) => patchSettings(page, { extensions });
const timezone = (page: Page) => page.evaluate(async () => ((await (await fetch('/api/settings')).json()) as { timezone: string }).timezone);
// React's useId values (base-ui tooltip ids such as _r_q_) count every component
// mounted so far, so they shift with what ran earlier in the shard; compare the
// markup with them blanked out.
const entries = (page: Page) =>
  page.locator('.reading-entry').evaluateAll((elements) => elements.map((element) => element.outerHTML.replace(/_r_[0-9a-z]+_/g, '_r_')));
async function entryMenu(page: Page, entry: ReturnType<Page['locator']>) {
  await entry.getByRole('button', { name: 'more actions', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'actions' });
  await expect(sheet).toBeVisible();
  return sheet;
}

test('a compiled-in extension starts off, fills its slots once enabled, and leaves no trace when off again', async ({ page }) => {
  await login(page);
  await setExtensions(page, []);
  // Saving the Settings form also stores the browser's timezone when none is
  // set, which changes every date on the page; put it back before comparing.
  const zone = await timezone(page);
  try {
    await page.goto('/studio/reading?sub=parity-native');
    await expect(page.locator('.reading-entry')).toHaveCount(2);
    await expect(page.locator('[data-extension]')).toHaveCount(0);
    const before = await entries(page);
    const native = page.locator('.reading-entry').filter({ hasText: 'Native title' });
    const menu = await entryMenu(page, native);
    await expect(menu.getByRole('button', { name: /^.?example/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.goto('/studio/more');
    await expect(page.getByRole('list', { name: 'extensions' })).toHaveCount(0);

    // Settings lists what this build carries, unchecked; turning it on is a save.
    await page.goto('/studio/settings');
    const toggle = page.locator('#extension-example');
    await expect(toggle).not.toBeChecked();
    await expect(page.locator('#extensions')).toContainText('Example extension');
    await toggle.check();
    await page.getByRole('button', { name: 'save settings' }).click();
    await expect(page.getByRole('status')).toHaveText('saved');

    // The byline slot, and the sheet it opens.
    await page.goto('/studio/reading?sub=parity-native');
    await expect(page.locator('.reading-entry [data-extension=example]')).toHaveCount(2);
    await native.locator('[data-extension=example]').click();
    const sheet = page.getByRole('dialog', { name: 'example extension' });
    await expect(sheet.locator('[data-extension-sheet=example]')).toContainText('parity-native');
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);

    // The ⋯ slot: a row after the Studio's own, opening the same sheet.
    const rows = await entryMenu(page, native);
    await expect(rows.getByRole('button').last()).toContainText('example');
    await rows.getByRole('button').last().click();
    await expect(page.getByRole('dialog', { name: 'example extension' })).toBeVisible();
    await page.keyboard.press('Escape');

    // The page slot, reached from More, reading through the SDK.
    await page.goto('/studio/more');
    await page.getByRole('list', { name: 'extensions' }).getByRole('link').click();
    await expect(page).toHaveURL(/\/studio\/ext\/example$/);
    await expect(page.locator('[data-extension-page=example]')).toContainText('Site title, read through the SDK:');
    await expect(page.locator('[data-extension-page=example]')).not.toContainText('…');

    // Off again: the reading view is exactly what it was.
    await patchSettings(page, { extensions: [], timezone: zone });
    await page.goto('/studio/reading?sub=parity-native');
    await expect(page.locator('.reading-entry')).toHaveCount(2);
    expect(await entries(page)).toEqual(before);
    await page.goto('/studio/ext/example');
    await expect(page.getByText('This extension is not enabled here.')).toBeVisible();
  } finally {
    await patchSettings(page, { extensions: [], timezone: zone });
  }
});

test('an extension page can ask for the main menu, above compose, and leaves when turned off', async ({ page }) => {
  await login(page);
  const zone = await timezone(page);
  const labels = () => page.locator('nav.tabbar .tl').allTextContents();
  const reference = ['reading', 'compose', 'hoppers', 'responses', 'stale refs', 'more'];
  try {
    await page.goto('/studio/reading');
    await expect.poll(labels).toEqual(reference);

    await patchSettings(page, { extensions: ['example', 'menu-example'], timezone: zone });
    await page.goto('/studio/reading');
    await expect.poll(labels).toEqual(['reading', 'menu example', 'compose', 'hoppers', 'responses', 'stale refs', 'more']);

    // The tab opens the page and is the current one there; the page has no way back to More.
    const tab = page.locator('nav.tabbar').getByRole('link', { name: 'menu example' });
    await tab.click();
    await expect(page).toHaveURL(/\/studio\/ext\/menu-example$/);
    await expect(page.locator('[data-extension-page=menu-example]')).toBeVisible();
    await expect(tab).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('nav.tabbar a[aria-current=page]')).toHaveCount(1);
    await expect(page.getByRole('link', { name: '← more' })).toHaveCount(0);

    // The tab fits: seven on a phone, no sideways scroll.
    const fit = await page.evaluate(() => {
      const bar = document.querySelector('nav.tabbar')!.getBoundingClientRect();
      const tabs = [...document.querySelectorAll('nav.tabbar .tab')].map((el) => el.getBoundingClientRect());
      return { overflow: document.documentElement.scrollWidth - innerWidth, inside: tabs.every((t) => t.left >= bar.left - 1 && t.right <= bar.right + 1) };
    });
    expect(fit.overflow).toBeLessThanOrEqual(0);
    expect(fit.inside).toBe(true);

    // It moved rather than doubled: More lists only the page that did not ask.
    await page.goto('/studio/more');
    const listed = page.getByRole('list', { name: 'extensions' }).getByRole('link');
    await expect(listed).toHaveCount(1);
    await expect(listed).toContainText('example');
    await expect(listed).not.toContainText('menu example');
    await listed.click();
    await expect(page.getByRole('link', { name: '← more' })).toBeVisible();

    // Off again: the reference menu, and a bookmark says so.
    await patchSettings(page, { extensions: [], timezone: zone });
    await page.goto('/studio/ext/menu-example');
    await expect(page.getByText('This extension is not enabled here.')).toBeVisible();
    await expect.poll(labels).toEqual(reference);
  } finally {
    await patchSettings(page, { extensions: [], timezone: zone });
  }
});

test('menu zones: a page that asks for the top sits above reading, beside one in the visible zone', async ({ page }) => {
  await login(page);
  const zone = await timezone(page);
  const labels = () => page.locator('nav.tabbar .tl').allTextContents();
  try {
    await patchSettings(page, { extensions: ['example', 'menu-example', 'menu-top-example'], timezone: zone });
    await page.goto('/studio/reading');
    await expect.poll(labels).toEqual(['top example', 'reading', 'menu example', 'compose', 'hoppers', 'responses', 'stale refs', 'more']);

    // The page is told where it was placed, and has no way back to More.
    await page.locator('nav.tabbar').getByRole('link', { name: 'top example' }).click();
    await expect(page).toHaveURL(/\/studio\/ext\/menu-top-example$/);
    await expect(page.locator('[data-extension-page=menu-top-example]')).toHaveAttribute('data-zone', 'top');
    await expect(page.locator('nav.tabbar a[aria-current=page]')).toHaveCount(1);
    await expect(page.getByRole('link', { name: '← more' })).toHaveCount(0);

    // Eight tabs fit on a phone: no sideways scroll.
    const fit = await page.evaluate(() => {
      const bar = document.querySelector('nav.tabbar')!.getBoundingClientRect();
      const tabs = [...document.querySelectorAll('nav.tabbar .tab')].map((el) => el.getBoundingClientRect());
      return { overflow: document.documentElement.scrollWidth - innerWidth, inside: tabs.every((t) => t.left >= bar.left - 1 && t.right <= bar.right + 1) };
    });
    expect(fit.overflow).toBeLessThanOrEqual(0);
    expect(fit.inside).toBe(true);

    // Alone, the top page stays at the top: an empty visible zone does not pull it down.
    await patchSettings(page, { extensions: ['menu-top-example'], timezone: zone });
    await page.goto('/studio/reading');
    await expect.poll(labels).toEqual(['top example', 'reading', 'compose', 'hoppers', 'responses', 'stale refs', 'more']);
  } finally {
    await patchSettings(page, { extensions: [], timezone: zone });
  }
});

test('the extensions releases carry: reading time in the byline, inspect in the ⋯ sheet', async ({ page }) => {
  await login(page);
  const zone = await timezone(page);
  try {
    await setExtensions(page, ['inspect', 'reading-time']);
    await page.goto('/studio/reading?sub=parity-native');
    const native = page.locator('.reading-entry').filter({ hasText: 'Native title' });
    const minutes = native.locator('[data-extension=reading-time]');
    await expect(minutes).toHaveText(/^· (< 1|\d+) min$/);
    await expect(minutes).toHaveAttribute('title', /\d+ words/);

    const rows = await entryMenu(page, native);
    await expect(rows.getByRole('button').last()).toContainText('inspect');
    await rows.getByRole('button').last().click();
    const sheet = page.getByRole('dialog', { name: 'inspect' });
    await expect(sheet.locator('[data-extension-sheet=inspect] dl')).toContainText('version');
    await expect(sheet.locator('.inspect-json')).toContainText('"subscriptionId"');
    await expect(sheet.locator('.inspect-json')).toContainText('characters, not shown');
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  } finally {
    await patchSettings(page, { extensions: [], timezone: zone });
  }
});

// An extension's failures are the owner's to see (Settings → Errors), under its name.
test('an error an extension shows is in the page banner and in the error log under its name', async ({ page }) => {
  await login(page);
  await setExtensions(page, ['example']);
  try {
    await page.goto('/studio/ext/example');
    await expect(page.locator('[data-extension-page=example]')).toBeVisible();
    await page.evaluate(() => localStorage.removeItem('blyg-error-log'));
    await page.getByRole('button', { name: 'show an error', exact: true }).click();
    const banner = page.locator('.error-banner', { hasText: 'this is what an error looks like' });
    await expect(banner).toBeVisible();
    const logged = await page.evaluate(() => JSON.parse(localStorage.getItem('blyg-error-log') ?? '[]'));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ source: 'banner', extension: 'example', slot: 'page' });
    await banner.getByRole('link', { name: 'details', exact: true }).click();
    await page.locator('.error-log li summary').first().click();
    await expect(page.locator('.error-log li pre').first()).toContainText('extension example (page)');
  } finally {
    await page.evaluate(() => localStorage.removeItem('blyg-error-log'));
    await setExtensions(page, []);
  }
});
