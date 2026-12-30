import { test, expect, type Page } from './fixture';

// ROADMAP row 183: a stub's card and full view say what it answers, and every
// entry, however short, opens its full view from the ⋯ sheet. A reply that
// quotes nothing also shows the opening of what it answers: from the node's
// copy when held, else read from the target's own blyg (peekItem). The
// Reading response is passed through with three entries made stubs: the
// seeded sources are shared, and e2e cannot import a remote stub without the
// network (test/in-response-to.test.ts covers the server).
async function login(page: Page) {
  await page.goto('/studio/login');
  await page.locator('[name=password]').fill('test-password');
  await page.getByRole('button', { name: 'log in', exact: true }).click();
  await expect(page.locator('#composer-text')).toBeVisible();
}

const UNHELD = '1ykjr855j5y7bzd6fqvxxz7004';
const stubs = [
  // Held, unquoted: the server's excerpt.
  { origin: 'https://florian.example/', id: '0aaaaaaaaaaaaaaaaaaaaaaaaa', version: 3, url: null, label: 'Team editorial life', sub: 'held-sub', quoted: false, excerpt: 'The long post, opening.' },
  // Unheld, unquoted: read from its own blyg.
  { origin: 'https://florian.example/', id: UNHELD, version: 3, url: null, label: null, sub: null, quoted: false, excerpt: null },
  // Quoted: the link alone.
  { origin: 'https://florian.example/', id: '0bbbbbbbbbbbbbbbbbbbbbbbbb', version: 1, url: null, label: '“Quoted words”', sub: null, quoted: true, excerpt: null },
];

test('a stub says what it answers, with the opening when it quotes nothing', async ({ page }) => {
  const keys: string[] = [];
  const peeks: string[] = [];
  await page.route(/\/api\/reading(\?|$)/, async (route) => {
    // Only the raw view's pages: another lens's first entries may not be on the raw page the test opens.
    if (route.request().method() !== 'GET' || !route.request().url().includes('raw=true')) return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    for (const e of (body.items ?? []) as { key: string; source: string; withdrawn: boolean; inResponseTo?: unknown }[]) {
      if (e.source !== 'imported' || e.withdrawn) continue;
      if (!keys.includes(e.key) && keys.length < stubs.length) keys.push(e.key);
      const at = keys.indexOf(e.key);
      if (at >= 0) e.inResponseTo = stubs[at];
    }
    const headers = { ...response.headers() };
    delete headers.etag;
    delete headers['content-length'];
    return route.fulfill({ response, headers, json: body });
  });
  await page.route(/\/api\/peek\?/, (route) => {
    peeks.push(new URL(route.request().url()).searchParams.get('id') ?? '');
    return route.fulfill({ json: { origin: 'https://florian.example/', id: UNHELD, kind: 'thread', version: 3, contentHtml: '<h1>Florian heading</h1><p>Opening words from the origin.</p>', page: null, url: 'https://florian.example/t/x/', stubOf: null, forkedFrom: null, subscriptionId: null } });
  });
  await login(page);
  await page.goto('/studio/reading?lens=raw');
  await expect.poll(() => keys.length).toBe(3);
  const card = (i: number) => page.locator(`.reading-entry[data-key="${keys[i].replace(/"/g, '\\"')}"]`);

  await expect(card(0).locator('[data-in-response-to]')).toContainText('in response to Team editorial life · florian.example');
  await expect(card(0).locator('[data-irt-excerpt]')).toHaveText('The long post, opening.');

  await expect(card(1).locator('[data-in-response-to]')).toContainText(`in response to ${UNHELD.slice(0, 8)}… · florian.example`);
  await expect(card(1).locator('[data-irt-excerpt][data-irt-peeked]')).toHaveText('Opening words from the origin.');
  expect(peeks).toContain(UNHELD);

  await expect(card(2).locator('[data-in-response-to]')).toContainText('in response to “Quoted words”');
  await expect(card(2).locator('[data-irt-excerpt]')).toHaveCount(0);
  // Only these three answer anything, and only the unheld one was read from its origin.
  await expect(page.locator('[data-in-response-to]')).toHaveCount(3);
  expect(new Set(peeks)).toEqual(new Set([UNHELD]));

  await card(0).getByRole('button', { name: 'more actions' }).click();
  await page.getByRole('dialog', { name: 'actions' }).getByRole('button', { name: /^⤢?\s*open\b/ }).click();
  await expect(page).toHaveURL(/\/studio\/reading\/[^/]+\/[^/?]+$/);
  await expect(page.locator('.reading-article [data-in-response-to]')).toContainText('in response to Team editorial life');
  await expect(page.locator('.reading-article [data-irt-excerpt]')).toHaveText('The long post, opening.');
  // The full view does not offer itself again.
  await page.locator('.reading-article .entry-bar:not(.end)').getByRole('button', { name: 'more actions' }).click();
  const sheet = page.getByRole('dialog', { name: 'actions' });
  await expect(sheet.getByRole('button', { name: /^copy \[\[id\]\]/ })).toBeVisible();
  await expect(sheet.getByRole('button', { name: /^⤢?\s*open\b/ })).toHaveCount(0);
});
