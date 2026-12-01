import { expect, test, type Page } from '@playwright/test';
import { PDFDocument, PDFName, PDFString, StandardFonts } from 'pdf-lib';

async function openGuide(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore the reading guide' }).click();
  await expect(page.locator('[data-page="1"] .textLayer:not(.pending-text-layer)')).toContainText('A little space.');
}

async function ctrlWheel(page: Page, selector: string, delta = -100) {
  const box = await page.locator(selector).boundingBox();
  await page.mouse.move(box!.x + Math.min(80, box!.width / 2), box!.y + Math.min(150, box!.height / 2));
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, delta);
  await page.keyboard.up('Control');
}

async function nestedOutline() {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  page.drawText('Nested outline test', { x: 50, y: 700, size: 20, font });
  const root = pdf.context.obj({ Type: 'Outlines', Count: 3 });
  const rootRef = pdf.context.register(root);
  const entries = ['Chapter', 'Section', 'Detail'].map(title => pdf.context.obj({ Title: PDFString.of(title), Dest: [page.ref, PDFName.of('Fit')] }));
  const refs = entries.map(entry => pdf.context.register(entry));
  root.set(PDFName.of('First'), refs[0]); root.set(PDFName.of('Last'), refs[0]);
  entries.forEach((entry, index) => {
    entry.set(PDFName.of('Parent'), index ? refs[index - 1] : rootRef);
    if (index < 2) { entry.set(PDFName.of('First'), refs[index + 1]); entry.set(PDFName.of('Last'), refs[index + 1]); entry.set(PDFName.of('Count'), pdf.context.obj(2 - index)); }
  });
  pdf.catalog.set(PDFName.of('Outlines'), rootRef);
  return Buffer.from(await pdf.save());
}

test('outline starts collapsed, expands one level and does not reopen previously expanded descendants', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Choose PDF files').setInputFiles({ name: 'nested.pdf', mimeType: 'application/pdf', buffer: await nestedOutline() });
  await expect(page.getByRole('button', { name: 'Chapter', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Section', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Expand Chapter', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Section', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Detail', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Expand Section', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Detail', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Collapse Chapter', exact: true }).click();
  await page.getByRole('button', { name: 'Expand Chapter', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Detail', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('combobox', { name: 'Initial outline expansion depth' }).selectOption('2');
  await page.getByRole('combobox', { name: 'When clicking an outline arrow' }).selectOption('subtree');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Detail', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Collapse Chapter', exact: true }).click();
  await page.getByRole('button', { name: 'Expand Chapter', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Detail', exact: true })).toBeVisible();
});

test('Ctrl+wheel zooms PDF and sidebar separately; plain wheel continues scrolling', async ({ page }) => {
  await openGuide(page);
  const before = await page.locator('[data-page="1"]').evaluate(element => element.clientWidth);
  await ctrlWheel(page, '.reader-scroll');
  await expect.poll(() => page.locator('[data-page="1"]').evaluate(element => element.clientWidth)).toBeGreaterThan(before);
  const zoom = await page.getByRole('combobox', { name: 'Zoom level' }).inputValue();
  const initialFont = await page.locator('.outline-item').first().evaluate(element => parseFloat(getComputedStyle(element).fontSize));
  await ctrlWheel(page, '.sidebar-content');
  await expect.poll(() => page.locator('.outline-item').first().evaluate(element => parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThan(initialFont);
  await expect(page.getByRole('combobox', { name: 'Zoom level' })).toHaveValue(zoom);
  await page.getByRole('button', { name: 'Thumbnails', exact: true }).click();
  const thumbnail = page.locator('.thumbnail canvas').first();
  const thumbnailWidth = await thumbnail.evaluate(element => element.clientWidth);
  await ctrlWheel(page, '.sidebar-content');
  await expect.poll(() => thumbnail.evaluate(element => element.clientWidth)).toBeGreaterThan(thumbnailWidth);
  const viewport = await page.locator('.reader-scroll').boundingBox();
  await page.mouse.move(viewport!.x + viewport!.width / 2, viewport!.y + 300);
  const top = await page.locator('.reader-scroll').evaluate(element => element.scrollTop);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.locator('.reader-scroll').evaluate(element => element.scrollTop)).toBeGreaterThan(top);
  await expect(page.getByRole('combobox', { name: 'Zoom level' })).toHaveValue(zoom);
});

test('sidebar border drag persists, keyboard resizes and double-click restores its width', async ({ page }) => {
  await openGuide(page);
  const sidebar = page.locator('.document-sidebar');
  const start = await sidebar.evaluate(element => element.clientWidth);
  const edge = page.getByRole('separator', { name: 'Resize sidebar' });
  const box = await edge.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + 200);
  await page.mouse.down(); await page.mouse.move(box!.x + 110, box!.y + 200, { steps: 12 }); await page.mouse.up();
  await expect.poll(() => sidebar.evaluate(element => element.clientWidth)).toBeGreaterThan(start + 90);
  const resized = await sidebar.evaluate(element => element.clientWidth);
  await page.reload();
  await page.getByRole('button', { name: 'Reading guide', exact: true }).click();
  await expect(sidebar).toBeVisible();
  expect(await sidebar.evaluate(element => element.clientWidth)).toBe(resized);
  await edge.focus(); await edge.press('ArrowLeft');
  await expect.poll(() => sidebar.evaluate(element => element.clientWidth)).toBe(resized - 10);
  await edge.dblclick();
  await expect.poll(() => sidebar.evaluate(element => element.clientWidth)).toBe(259);
  await expect(page.locator('[data-page="1"] .page-placeholder')).toHaveCount(0);
});

test('reading preferences persist across restart and wheel-only/disabled modes are applied', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('combobox', { name: 'Default document zoom' }).selectOption('actual');
  await page.getByRole('combobox', { name: 'Mouse wheel zoom' }).selectOption('always');
  await page.getByRole('combobox', { name: 'Default navigation panel' }).selectOption('thumbnails');
  await page.getByRole('combobox', { name: 'Zoom increment' }).selectOption('20');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Explore the reading guide' }).click();
  await expect(page.getByRole('combobox', { name: 'Zoom level' })).toHaveValue('1');
  await expect(page.locator('.sidebar-tabs button').nth(1)).toHaveClass(/active/);
  const area = await page.locator('.reader-scroll').boundingBox();
  await page.mouse.move(area!.x + 200, area!.y + 250); await page.mouse.wheel(0, -100);
  await expect(page.getByRole('combobox', { name: 'Zoom level' })).toHaveValue('1.2');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('combobox', { name: 'Mouse wheel zoom' }).selectOption('off');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.mouse.move(area!.x + 200, area!.y + 250); await page.mouse.wheel(0, -100);
  await expect(page.getByRole('combobox', { name: 'Zoom level' })).toHaveValue('1.2');
  const viewportWidth = await page.evaluate(() => window.innerWidth);
  await ctrlWheel(page, '.reader-scroll');
  expect(await page.evaluate(() => window.innerWidth)).toBe(viewportWidth);
  await expect(page.getByRole('combobox', { name: 'Zoom level' })).toHaveValue('1.2');
});

test('browser machine translation falls back on rate limiting and reports both service failures honestly', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('deeppage.settings', JSON.stringify({ engine: 'machine', ai: {} })));
  const headers = { 'access-control-allow-origin': '*' };
  await page.route('**/translate.googleapis.com/**', route => route.fulfill({ status: 429, headers, body: 'rate limited' }));
  await page.route('**/api.mymemory.translated.net/**', route => route.fulfill({ headers, json: { responseStatus: 200, responseData: { translatedText: '备用服务译文' } } }));
  await openGuide(page);
  await page.locator('[data-page="1"]').click({ button: 'right', position: { x: 3, y: 3 } });
  await page.getByRole('menuitem', { name: 'Translate current page' }).click();
  await expect(page.locator('.result-card')).toContainText('备用服务译文');
  await page.unroute('**/api.mymemory.translated.net/**');
  await page.route('**/api.mymemory.translated.net/**', route => route.fulfill({ status: 429, headers, body: 'quota exceeded' }));
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.locator('[data-page="1"]').click({ button: 'right', position: { x: 3, y: 3 } });
  await page.getByRole('menuitem', { name: 'Translate current page' }).click();
  await expect(page.locator('.result-card')).toContainText('Google HTTP 429');
  await expect(page.locator('.result-card')).toContainText('MyMemory HTTP 429');
});
