import { test, expect, type Page } from './fixture.ts';

// Typed data blocks shown as cards on public pages (src/data-cards.ts, run by
// EMBED_SCRIPT). The served bytes stay a code block; the card is drawn on
// screen, with the published block folded underneath it.

async function login(page: Page) {
  await page.goto('/studio/login'); await page.locator('[name=password]').fill('test-password');
  await page.getByRole('button', { name: 'log in', exact: true }).click();
  await expect(page.locator('#composer-text')).toBeVisible();
}
async function publish(page: Page, md: string, kind = 'fragment'): Promise<string> {
  return page.evaluate(async ({ md, kind }) => {
    const json = { 'content-type': 'application/json' };
    const item = await (await fetch('/api/items', { method: 'POST', headers: json, body: JSON.stringify({ contentMd: md, kind }) })).json();
    await fetch(`/api/items/${item.id}/publish`, { method: 'POST', headers: json, body: JSON.stringify({ expectedRevision: item.revision }) });
    return item.id as string;
  }, { md, kind });
}

const CLAIM = '{"claim": "The sun will rise tomorrow.", "probability": 0.99, "resolves_by": "2026-12-01", "tags": ["sure things"]}';

test('a typed data block becomes a card; the published block stays inside it', async ({ page }) => {
  await login(page);
  const id = await publish(page, `A forecast.\n\n\`\`\`claim\n${CLAIM}\n\`\`\`\n\n\`\`\`json\n{"plain": "json stays code"}\n\`\`\``);
  await page.goto(`/f/${id}/`);

  const card = page.locator('article figure.data-card');
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute('data-type', 'claim');
  await expect(card.locator('.data-card-type')).toHaveText('claim');
  await expect(card.locator('.data-card-title')).toHaveText('The sun will rise tomorrow.');
  await expect(card.locator('dt')).toHaveText(['probability', 'resolves by', 'tags']);
  await expect(card.locator('dd')).toHaveText(['0.99', '2026-12-01', 'sure things']);

  // The published block is moved into the fold, closed, and still selectable.
  const source = card.locator('details.data-card-source');
  await expect(source.locator('code.language-claim')).toBeHidden();
  await source.locator('summary').click();
  await expect(source.locator('code.language-claim')).toHaveText(CLAIM);

  // A json fence is the author showing JSON: no card.
  await expect(page.locator('article pre code.language-json')).toBeVisible();

  // The wire is untouched.
  const doc = await (await page.request.get(`/items/${id}.json`)).json() as { content_html: string };
  expect(doc.content_html).toContain('<pre><code class="language-claim">');
  expect(doc.content_html).not.toContain('data-card');
});

test('display hints, on a thread page, with markup in values shown as text', async ({ page }) => {
  await login(page);
  const block = JSON.stringify({
    status: 'open',
    display: { title: '<b>RSA</b> by year end', fields: [['Odds', '7 in 10'], ['Decides', 'the author']], link: 'https://example.com/rsa' },
  });
  const id = await publish(page, `A thread with a block.\n\n\`\`\`forecast\n${block}\n\`\`\``, 'thread');
  await page.goto(`/t/${id}/`);

  const card = page.locator('article figure.data-card');
  await expect(card.locator('.data-card-title')).toHaveText('<b>RSA</b> by year end');
  await expect(card.locator('b')).toHaveCount(0);
  await expect(card.locator('dt')).toHaveText(['Odds', 'Decides']);
  await expect(card.locator('.data-card-link a')).toHaveAttribute('href', 'https://example.com/rsa');
});

test('with scripts off the block is the code block as published', async ({ page: owner, browser }) => {
  await login(owner);
  const id = await publish(owner, `\`\`\`claim\n${CLAIM}\n\`\`\``);
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  await page.goto(`/f/${id}/`);
  await expect(page.locator('article pre code.language-claim')).toBeVisible();
  await expect(page.locator('figure.data-card')).toHaveCount(0);
  await ctx.close();
});
