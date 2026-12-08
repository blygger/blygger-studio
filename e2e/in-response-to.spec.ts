import { test, expect, type Page } from './fixture';

// ROADMAP row 183: a stub's card and full view say what it answers, and every
// entry, however short, opens its full view from the ⋯ sheet. The Reading
// response is passed through with one entry made a stub: the seeded sources
// are shared, and e2e cannot import a remote stub without the network
// (test/in-response-to.test.ts covers the server).
async function login(page: Page) {
  await page.goto('/studio/login');
  await page.locator('[name=password]').fill('test-password');
  await page.getByRole('button', { name: 'log in', exact: true }).click();
  await expect(page.locator('#composer-text')).toBeVisible();
}

test('a stub says what it answers, on its card and in its full view', async ({ page }) => {
  let stubKey: string | null = null;
  await page.route(/\/api\/reading(\?|$)/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    const first = (body.items ?? []).find((e: { source: string; withdrawn: boolean }) => e.source === 'imported' && !e.withdrawn);
    if (first) {
      stubKey ??= first.key;
      if (first.key === stubKey) first.inResponseTo = { origin: 'https://florian.example/', id: '1ykjr855j5y7bzd6fqvxxz7004', version: 3, url: null, label: 'Team editorial life', sub: null };
    }
    const headers = { ...response.headers() };
    delete headers.etag;
    delete headers['content-length'];
    return route.fulfill({ response, headers, json: body });
  });
  await login(page);
  await page.goto('/studio/reading?view=raw');
  await expect.poll(() => stubKey).not.toBeNull();
  const card = page.locator(`.reading-entry[data-key="${stubKey!.replace(/"/g, '\\"')}"]`);
  const line = card.locator('[data-in-response-to]');
  await expect(line).toContainText('in response to Team editorial life · florian.example');
  // Unheld here: the link opens the peek page, read from its own blyg.
  await expect(line.getByRole('link', { name: 'Team editorial life' })).toHaveAttribute('href', /peek|florian/);
  // Other entries answer nothing.
  await expect(page.locator('[data-in-response-to]')).toHaveCount(1);

  await card.getByRole('button', { name: 'more actions' }).click();
  await page.getByRole('dialog', { name: 'actions' }).getByRole('button', { name: /^open/ }).click();
  await expect(page).toHaveURL(/\/studio\/reading\/[^/]+\/[^/?]+$/);
  await expect(page.locator('.reading-article [data-in-response-to]')).toContainText('in response to Team editorial life');
  // The full view does not offer itself again.
  await page.locator('.reading-article').getByRole('button', { name: 'more actions' }).click();
  const sheet = page.getByRole('dialog', { name: 'actions' });
  await expect(sheet.getByRole('button', { name: /^copy \[\[id\]\]/ })).toBeVisible();
  await expect(sheet.getByRole('button', { name: /^open/ })).toHaveCount(0);
});
