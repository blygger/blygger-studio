import { fixtureJson } from './api-fixture';
import { test, expect, type Page } from './fixture';
import { answerSheet } from './sheets.ts';

// ROADMAP row 184: the Stale Refs tab (was "updates"). Each row refreshes its
// own thread and says what happened; one that needs a person says so and goes
// to the queue. Refresh All states what it will do and asks first. Rows are
// found by this test's own titles: the e2e database is shared.
async function login(page: Page) {
  await page.goto('/studio/login');
  await page.locator('[name=password]').fill('test-password');
  await page.getByRole('button', { name: 'log in', exact: true }).click();
  await expect(page.locator('#composer-text')).toBeVisible();
}

test('a row refreshes its thread, or says it needs your judgment; Refresh All asks first', async ({ page }) => {
  await login(page);
  const api = async (method: string, path: string, data?: unknown) => {
    const res = await page.evaluate(fixtureJson, { method, path: `/api${path}`, body: data });
    expect(res.ok, `${method} ${path}`).toBe(true);
    return res.json;
  };
  const stamp = Date.now();
  const publish = async (contentMd: string, kind?: 'thread') => {
    const id = (await api('POST', '/items', { contentMd, ...(kind ? { kind } : {}) })).id as string;
    await api('POST', `/items/${id}/publish`, {});
    return id;
  };
  const source = await publish(`Stale refs source ${stamp}, first version.`);
  const gone = await publish(`Stale refs source to withdraw ${stamp}.`);
  const titles = { fresh: `Stale refs ready ${stamp}`, edited: `Stale refs edited ${stamp}`, blocked: `Stale refs blocked ${stamp}` };
  await publish(`# ${titles.fresh}\n\n![[${source}]]\n\nMine.`, 'thread');
  const edited = await publish(`# ${titles.edited}\n\n![[${source}]]\n\nMine.`, 'thread');
  await publish(`# ${titles.blocked}\n\n![[${gone}]]\n\nMine.`, 'thread');
  await api('PATCH', `/items/${source}`, { contentMd: `Stale refs source ${stamp}, second version.` });
  await api('POST', `/items/${source}/publish`, {});
  await api('POST', `/items/${gone}/withdraw`, {});
  await api('PATCH', `/items/${edited}`, { contentMd: `# ${titles.edited}\n\n![[${source}]]\n\nHalf-written.` });

  await page.goto('/studio/reading');
  await page.locator('.tabbar').getByRole('link', { name: 'stale refs' }).click();
  await expect(page.getByRole('heading', { name: 'stale refs', exact: true })).toBeVisible();

  // Refresh All says what it would do and asks first; cancelling runs nothing.
  const runs: string[] = [];
  page.on('request', (r) => { if (r.url().endsWith('/api/quote-refresh/run')) runs.push(r.postData() ?? ''); });
  await page.locator('[data-action="refresh-all"]').click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText(/ready to republish, re-baking \d+ stale quote/);
  await expect(sheet).toContainText(/needs? your judgment/);
  await expect(sheet).toContainText('unpublished edits');
  await expect(sheet).toContainText('This can take a while');
  await answerSheet(page, { name: /^Refresh \d+ thread/, accept: false });
  expect(runs).toEqual([]);

  // A ready row: refreshed, and it says so.
  const ready = page.locator('.updates-list li').filter({ hasText: titles.fresh });
  await ready.locator('[data-action="refresh-row"]').click();
  await expect(page.locator('[data-page-outcome]')).toHaveText(`${titles.fresh}: Refreshed: 1 quote re-baked and republished, flagged below for a second look.`);
  await expect(page.locator('.updates-list li').filter({ hasText: titles.fresh })).toHaveCount(0);

  // A row with unpublished edits: nothing republished, and it says why.
  const editedRow = page.locator('.updates-list li').filter({ hasText: titles.edited });
  await editedRow.locator('[data-action="refresh-row"]').click();
  await expect(editedRow.locator('[data-row-outcome]')).toContainText('Needs your judgment: it has unpublished edits');
  expect((await api('GET', `/items/${edited}`)).version).toBe(1);

  // A blocked row: moved to the queue.
  const blockedRow = page.locator('.blocked-list li').filter({ hasText: titles.blocked });
  await blockedRow.locator('[data-action="refresh-row"]').click();
  await expect(blockedRow.locator('[data-row-outcome]')).toContainText('Moved to your queue');
  await expect(blockedRow).toContainText('on the editing backlog');
  expect(runs.map((b) => JSON.parse(b))).toEqual([{ threads: [expect.any(String)] }, { threads: [edited] }, { threads: [expect.any(String)] }]);
});
