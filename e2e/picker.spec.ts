import { test, expect, type Page } from './fixture';

// The [[ / ![[ picker panel (0.29): a non-modal panel at the right (bottom on
// a phone) with source and sort, and a per-device choice of where you type.
async function login(page: Page) {
  await page.goto('/studio/login');
  await page.locator('[name=password]').fill('test-password');
  await page.getByRole('button', { name: 'log in', exact: true }).click();
  await expect(page.locator('#composer-text')).toBeVisible();
}
async function publish(page: Page, texts: string[]) {
  return page.evaluate(async (texts) => {
    const ids: string[] = [];
    for (const content_md of texts) {
      const item = await (await fetch('/api/items', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contentMd: content_md }) })).json();
      await fetch(`/api/items/${item.id}/publish`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ expectedRevision: item.revision }) });
      ids.push(item.id);
      // Distinct publish times, so newest/oldest has an order to show.
      await new Promise((r) => setTimeout(r, 1100));
    }
    return ids;
  }, texts);
}
const options = (page: Page) => page.getByRole('listbox', { name: 'items' }).getByRole('option');
const typing = (page: Page, picker_typing: 'auto' | 'editor' | 'panel') =>
  page.evaluate(async (v) => (await fetch('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pickerTyping: v }) })).status, picker_typing);

test('typing [[ opens the panel; source, sort, Escape and Enter work from the editor', async ({ page }, info) => {
  await login(page);
  await page.evaluate(() => localStorage.clear());
  await typing(page, 'editor');
  const token = `${info.project.name}pickertoken`;
  // The word sits past the old 70-character excerpt: the old search could not find it.
  const [first, second] = await publish(page, [
    `First of two, with an opening long enough to push the token well past any excerpt the old picker searched. ${token}`,
    `Second of two, equally long, so that only the full-text search finds the token that follows here. ${token}`,
  ]);
  await page.reload();
  const editor = page.locator('#composer-text');
  await editor.fill(`see [[${token}`);
  const panel = page.getByRole('complementary', { name: 'link picker' });
  await expect(panel).toBeVisible();
  await expect(options(page)).toHaveCount(2);
  await expect(options(page).first()).toContainText('mine');
  // Newest first by default; oldest first reverses.
  await expect(options(page).first()).toContainText('Second of two');
  await panel.getByRole('combobox', { name: 'sort' }).selectOption('oldest');
  await expect(options(page).first()).toContainText('First of two');
  // Imported only: these are both ours, so nothing.
  await panel.getByRole('button', { name: 'imported' }).click();
  await expect(panel.getByText('0 items')).toBeVisible();
  await panel.getByRole('button', { name: 'both' }).click();
  await expect(options(page)).toHaveCount(2);
  await page.screenshot({ path: info.outputPath(`picker-${info.project.name}.png`) });
  // The keyboard never left the editor: arrows and Enter pick.
  await editor.focus();
  await editor.press('End');
  await editor.press('ArrowDown');
  await editor.press('Enter');
  // The long form (#70): the label is the text the link would show anyway.
  await expect(editor).toHaveValue(new RegExp(`^see \\[\\[${second} \\| “Second of two[^\\]]*”\\]\\]$`));
  await expect(panel).toHaveCount(0);
  // Escape closes without touching the text.
  await editor.fill(`again [[${token}`);
  await expect(page.getByRole('complementary', { name: 'link picker' })).toBeVisible();
  await editor.press('Escape');
  await expect(page.getByRole('complementary', { name: 'link picker' })).toHaveCount(0);
  await expect(editor).toHaveValue(`again [[${token}`);
  expect(first).toBeTruthy();
  await typing(page, 'auto');
});

test('the picker setting: panel mode searches in the picker, and automatic follows the device', async ({ page }, info) => {
  await login(page);
  const token = `${info.project.name}panelmode`;
  const [id] = await publish(page, [`Panel mode target ${token}`]);
  try {
    await typing(page, 'panel');
    await page.reload();
    const editor = page.locator('#composer-text');
    await editor.fill('x [[');
    const search = page.getByRole('complementary', { name: 'link picker' }).getByRole('searchbox', { name: 'search items' });
    await expect(search).toBeFocused();
    await search.fill(token);
    await expect(options(page)).toHaveCount(1);
    await search.press('Enter');
    await expect(editor).toHaveValue(new RegExp(`^x \\[\\[${id} \\| “Panel mode target[^\\]]*”\\]\\]$`));
    await expect(editor).toBeFocused();
    // Automatic: the editor with a mouse, the picker's own search on a touch screen.
    await typing(page, 'auto');
    await page.reload();
    await page.locator('#composer-text').fill('y [[');
    await expect(page.getByRole('complementary', { name: 'link picker' })).toBeVisible();
    if (info.project.name === 'mobile') await expect(page.getByRole('searchbox', { name: 'search items' })).toBeFocused();
    else {
      await expect(page.getByRole('searchbox', { name: 'search items' })).toHaveCount(0);
      await expect(page.locator('#composer-text')).toBeFocused();
    }
  } finally {
    await typing(page, 'auto');
  }
});

test('on a phone the picker fills the screen in panel mode and docks at the bottom in editor mode', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'phone layout only');
  await login(page);
  const viewport = page.viewportSize()!;
  const panel = page.getByRole('complementary', { name: 'link picker' });
  const box = async () => { const b = await panel.boundingBox(); return b && { top: Math.round(b.y), bottom: Math.round(b.y + b.height), width: Math.round(b.width) }; };
  try {
    await page.locator('#composer-text').fill('[[');
    await expect.poll(box).toEqual({ top: 0, bottom: viewport.height, width: viewport.width });
    await page.screenshot({ path: info.outputPath('picker-full-mobile.png') });
    await typing(page, 'editor');
    await page.reload();
    await page.locator('#composer-text').fill('[[');
    // Measured once the slide-in animation has finished.
    await expect.poll(async () => (await box())?.bottom).toBe(viewport.height);
    expect((await box())!.top).toBeGreaterThan(viewport.height / 3);
  } finally {
    await typing(page, 'auto');
  }
});

test('Settings → writing sets where the picker search is typed', async ({ page }) => {
  await login(page);
  try {
    await page.goto('/studio/settings');
    const group = page.getByRole('radiogroup', { name: /search by typing in/ });
    await expect(group.getByRole('radio', { name: /Automatic/ })).toBeChecked();
    await group.getByRole('radio', { name: /The picker/ }).check();
    await page.getByRole('button', { name: 'save settings', exact: true }).click();
    await expect.poll(async () => (await page.evaluate(async () => (await fetch('/api/settings')).json())).pickerTyping).toBe('panel');
    expect(await typing(page, 'sideways' as 'auto')).toBe(400);
  } finally {
    await typing(page, 'auto');
  }
});

test('![[ inside a [TK] instruction opens a source picker and inserts the id in place (#44)', async ({ page }, info) => {
  await login(page);
  await typing(page, 'editor');
  const token = `${info.project.name}sourcetoken`;
  const [id] = await publish(page, [`A source for the generator ${token}`]);
  try {
    await page.reload();
    const editor = page.locator('#composer-text');
    await editor.fill(`[TK]summarize ![[${token}`);
    const panel = page.getByRole('complementary', { name: 'source picker' });
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('feeds the item to the generator');
    await expect(options(page)).toHaveCount(1);
    await editor.press('Enter');
    await expect(editor).toHaveValue(new RegExp(`^\\[TK\\]summarize !\\[\\[${id} \\| “A source for the generator[^\\]]*”\\]\\]$`));
    // Outside a scope an inline ![[ still opens nothing.
    await editor.fill(`plain ![[${token}`);
    await expect(page.getByRole('complementary')).toHaveCount(0);
  } finally {
    await typing(page, 'auto');
  }
});

test('several at once: clicks check rows across queries, insert puts them in one per line, Enter still picks one', async ({ page }, info) => {
  await login(page);
  await page.evaluate(() => localStorage.clear());
  await typing(page, 'editor');
  const token = `${info.project.name}multitoken`;
  const [first, second, third] = await publish(page, [`Alpha of three ${token}`, `Beta of three ${token}`, `Gamma of three ${token}`]);
  await page.reload();
  // Links: two checked by click, newest first, inserted in the order checked.
  const editor = page.locator('#composer-text');
  await editor.fill(`see [[${token}`);
  const panel = page.getByRole('complementary', { name: 'link picker' });
  await expect(options(page)).toHaveCount(3);
  const row = (text: string) => options(page).filter({ hasText: text });
  await row('Alpha').click();
  await row('Gamma').click();
  await expect(row('Alpha')).toHaveAttribute('aria-checked', 'true');
  await expect(panel.getByText('2 selected')).toBeVisible();
  await page.screenshot({ path: info.outputPath(`picker-multi-${info.project.name}.png`) });
  // A click again unchecks; clicking it back puts it last.
  await row('Alpha').click();
  await expect(row('Alpha')).toHaveAttribute('aria-checked', 'false');
  await row('Alpha').click();
  await panel.getByRole('button', { name: 'insert 2', exact: true }).click();
  await expect(editor).toHaveValue(new RegExp(`^see \\[\\[${third} \\| [^\\]]+\\]\\]\n\\[\\[${first} \\| [^\\]]+\\]\\]$`));
  await expect(panel).toHaveCount(0);

  // Quotes, in the full editor: checks survive a narrower query, and Enter inserts the checked rows.
  await editor.fill('multi picker thread');
  await page.getByRole('button', { name: 'thread', exact: true }).click();
  await page.locator('#composer-full').click();
  const md = page.locator('#md-input');
  await md.fill(`![[${token}`);
  const quote = page.getByRole('complementary', { name: 'quote picker' });
  await expect(options(page)).toHaveCount(3);
  await row('Beta').click();
  await md.focus();
  await md.press('End');
  await md.pressSequentially(' Gamma');
  await expect(options(page)).toHaveCount(1);
  await row('Gamma').click();
  await expect(quote.getByText('2 selected')).toBeVisible();
  await md.press('Enter');
  await expect(md).toHaveValue(new RegExp(`^!\\[\\[${second} \\| [^\\]]+\\]\\]\n\n!\\[\\[${third} \\| [^\\]]+\\]\\]$`));

  // Nothing checked: Enter inserts the highlighted row, as before.
  await md.press('End');
  await md.pressSequentially(`\n\n![[${token} Alpha`);
  await expect(options(page)).toHaveCount(1);
  await md.press('Enter');
  await expect(md).toHaveValue(new RegExp(`\n\n!\\[\\[${first} \\| [^\\]]+\\]\\]$`));
});
