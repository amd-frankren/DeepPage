import { test, expect, type Page } from '@playwright/test';

async function guide(page: Page) {
  await page.goto('/'); await page.getByRole('button', { name: 'Explore the reading guide' }).click();
  await expect(page.locator('[data-page="1"] .textLayer:not(.pending-text-layer)')).toContainText('A little space.', { timeout: 20000 });
}
async function jump(page: Page, number: number) {
  const input = page.getByRole('textbox', { name: 'Page number' });
  await input.fill(String(number)); await input.press('Enter');
  await expect(input).toHaveValue(String(number));
}
async function position(page: Page) { return page.locator('.reader-scroll').evaluate(e => e.scrollTop); }
const back = (page: Page) => page.getByRole('button', { name: 'Previous view', exact: true });
const forward = (page: Page) => page.getByRole('button', { name: 'Next view', exact: true });

test('previous/next view restores exact reading offsets, handles branches, and does not record ordinary scrolling or duplicate blur', async ({ page }) => {
  await guide(page); await expect(back(page)).toBeDisabled(); await expect(forward(page)).toBeDisabled();
  const rotate = await page.getByRole('button', { name: 'Rotate page' }).boundingBox(), previous = await back(page).boundingBox();
  expect(previous!.x).toBeGreaterThan(rotate!.x + rotate!.width);
  await page.locator('.reader-scroll').evaluate(e => { e.scrollTop = 260; });
  const start = await position(page); await expect(back(page)).toBeDisabled();
  await jump(page, 3); const third = await position(page); await jump(page, 4);
  await back(page).click(); await expect.poll(() => position(page)).toBeCloseTo(third, 0);
  await back(page).click(); await expect.poll(() => position(page)).toBeCloseTo(start, 0); await expect(back(page)).toBeDisabled();
  await forward(page).click(); await expect.poll(() => position(page)).toBeCloseTo(third, 0);
  await jump(page, 2); await expect(forward(page)).toBeDisabled();
  await back(page).click(); await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('3');
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await page.keyboard.press('Alt+ArrowRight'); await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('2');
  await page.keyboard.press('Alt+ArrowLeft'); await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('3');
});

test('view history restores zoom, rotation and cropped view, and search/outline destinations return correctly', async ({ page }) => {
  await guide(page);
  await page.locator('.outline-item').nth(2).click(); await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('3');
  const zoom = page.getByRole('combobox', { name: 'Zoom level' }), outlineZoom = await zoom.inputValue(); await zoom.selectOption('2');
  await page.getByRole('button', { name: 'Rotate page' }).click();
  await page.getByRole('button', { name: 'Display area', exact: true }).click();
  const crop = page.getByRole('dialog', { name: 'Display area', exact: true });
  await expect(crop.getByRole('button', { name: 'Apply display area' })).toBeEnabled();
  await crop.getByLabel('Hide left (%)').fill('10'); await crop.getByLabel('Hide right (%)').fill('10');
  await crop.getByRole('button', { name: 'Apply display area' }).click();
  await expect(page.getByRole('button', { name: 'Display area', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await back(page).click(); await expect(zoom).toHaveValue('2');
  await expect(page.getByRole('button', { name: 'Display area', exact: true })).toHaveAttribute('aria-pressed', 'false');
  const landscape = await page.locator('[data-page="3"]').boundingBox(); expect(landscape!.width).toBeGreaterThan(landscape!.height);
  await back(page).click(); const portrait = await page.locator('[data-page="3"]').boundingBox(); expect(portrait!.height).toBeGreaterThan(portrait!.width);
  await back(page).click(); await expect(zoom).toHaveValue(outlineZoom);
  await back(page).click(); await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('1');
  await expect(back(page)).toBeDisabled();
  await page.getByRole('button', { name: 'Search document', exact: true }).click();
  await page.getByRole('textbox', { name: 'Search query' }).fill('shortcuts');
  await page.locator('.search-result').filter({ hasText: '3' }).first().click();
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('3');
  await back(page).click(); await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('1');
});

test('each document retains its own history across tabs and a burst of wheel zoom is one view', async ({ page }) => {
  await guide(page);
  const root = page.locator('.reader-scroll'), rect = await root.boundingBox();
  await page.mouse.move(rect!.x + 180, rect!.y + 200); await page.keyboard.down('Control');
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control'); await expect(page.getByRole('combobox', { name: 'Zoom level' })).not.toHaveValue('width');
  await back(page).click(); await expect(page.getByRole('combobox', { name: 'Zoom level' })).toHaveValue('width'); await expect(back(page)).toBeDisabled();
  await jump(page, 3); const location = await position(page);
  await page.getByRole('tab', { name: 'Home', exact: true }).click(); await page.getByRole('button', { name: 'Reading guide', exact: true }).click();
  await expect.poll(() => position(page)).toBeCloseTo(location, 0); await expect(back(page)).toBeEnabled();
  await page.getByLabel('Choose PDF files').setInputFiles('tests/fixtures/chinese.pdf');
  await expect(back(page)).toBeDisabled(); await expect(forward(page)).toBeDisabled();
  await page.getByRole('tab', { name: /Reading guide/ }).click(); await back(page).click();
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('1'); await forward(page).click();
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('3');
});

test('bilingual view history keeps both panes aligned after navigation and layout changes', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('deeppage.settings', JSON.stringify({ engine: 'ai', ai: { baseUrl: 'http://127.0.0.1:1420/v1', apiKey: 'test-only', model: 'test' } })));
  await page.route('**/v1/chat/completions', async route => {
    const ids = [...String(route.request().postDataJSON().messages.at(-1).content).matchAll(/\[\[(\d+)\]\]/g)].map(m => m[1]);
    await route.fulfill({ json: { choices: [{ message: { content: ids.map(id => `[[${id}]] 测试译文`).join('\n\n') } }] } });
  });
  await guide(page); await page.getByRole('button', { name: 'Translate document', exact: true }).click();
  await expect(page.locator('[data-tpage="1"] .tbox').first()).toBeVisible();
  await page.locator('.reader-scroll').evaluate(e => { e.scrollTop = 180; }); const start = await position(page);
  await jump(page, 3); await back(page).click(); await expect.poll(() => position(page)).toBeCloseTo(start, 0);
  await page.getByRole('button', { name: 'Toggle navigation' }).click(); await page.setViewportSize({ width: 1600, height: 950 });
  await expect.poll(() => page.evaluate(() => {
    const a = document.querySelector('[data-page="1"]')!.getBoundingClientRect(), b = document.querySelector('[data-tpage="1"]')!.getBoundingClientRect();
    return Math.abs(a.top - b.top);
  })).toBeLessThan(2);
  for (const prefix of ['data-page', 'data-tpage']) await expect(page.locator(`[${prefix}="1"] .page-raster > canvas`)).toBeVisible();
});
