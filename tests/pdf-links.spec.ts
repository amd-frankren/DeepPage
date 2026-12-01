import { test, expect, type Page } from '@playwright/test';
import { PDFDocument, PDFName, PDFString, degrees, StandardFonts } from 'pdf-lib';

async function fixture() {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = [[600, 800], [600, 1000], [600, 1000], [600, 1000]].map(size => pdf.addPage(size as [number, number]));
  pages[3].setRotation(degrees(90));
  pages.forEach((p, i) => { p.drawText(`Section page ${i + 1}`, { x: 50, y: p.getHeight() - 60, size: 18, font }); p.drawText(`TARGET ${i}`, { x: 60, y: i === 1 ? 420 : 300, size: 18, font }); });
  const xyz = (p: number, y: number, zoom: number | null = null) => [pages[p].ref, PDFName.of('XYZ'), 60, y, zoom];
  const names = pdf.context.obj({ Names: [PDFString.of('TS1'), pdf.context.obj(xyz(2, 300))] });
  pdf.catalog.set(PDFName.of('Names'), pdf.context.obj({ Dests: names }));
  const annotations: any[] = [];
  const link = (label: string, y: number, action: object) => {
    pages[0].drawText(label, { x: 60, y, size: 12, font });
    annotations.push(pdf.context.register(pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [58, y - 3, 260, y + 15], Border: [0, 0, 0], Contents: PDFString.of(label), ...action })));
  };
  link('TS0', 690, { Dest: xyz(1, 420, 1.25) });
  link('TS1', 650, { A: { S: 'GoTo', D: PDFString.of('TS1') } });
  link('FitH', 610, { Dest: [pages[1].ref, PDFName.of('FitH'), 700] });
  link('FitR', 570, { Dest: [pages[1].ref, PDFName.of('FitR'), 50, 200, 550, 500] });
  link('Rotated target', 530, { Dest: xyz(3, 300, 1) });
  link('Broken reference', 490, { Dest: PDFString.of('missing-target') });
  link('Next page action', 450, { A: { S: 'Named', N: 'NextPage' } });
  link('Unsafe script', 410, { A: { S: 'JavaScript', JS: PDFString.of('app.alert("do not run")') } });
  link('Multiple lines', 370, { Dest: xyz(1, 420), Rect: [58, 326, 260, 385], QuadPoints: [58, 385, 160, 385, 58, 367, 160, 367, 58, 344, 160, 344, 58, 326, 160, 326] });
  pages[0].node.set(PDFName.of('Annots'), pdf.context.obj(annotations));
  const outline = pdf.context.obj({ Type: 'Outlines' }), outlineRef = pdf.context.register(outline);
  const item = pdf.context.register(pdf.context.obj({ Title: PDFString.of('Precise TS0'), Parent: outlineRef, Dest: xyz(1, 420, 1.25) }));
  outline.set(PDFName.of('First'), item); outline.set(PDFName.of('Last'), item); outline.set(PDFName.of('Count'), pdf.context.obj(1)); pdf.catalog.set(PDFName.of('Outlines'), outlineRef);
  return Buffer.from(await pdf.save());
}
async function open(page: Page) {
  await page.goto('/'); await page.getByLabel('Choose PDF files').setInputFiles({ name: 'training-sequences.pdf', mimeType: 'application/pdf', buffer: await fixture() });
  await expect(page.getByRole('link', { name: 'TS0', exact: true })).toBeVisible({ timeout: 15000 });
}
async function aligned(page: Page, number: number, x: number, y: number) {
  try {
  await expect.poll(() => page.locator(`[data-page="${number}"] .page-content`).evaluate((element, point) => {
    const r = element.getBoundingClientRect(), container = element.closest('.reader-scroll')!, root = container.getBoundingClientRect();
    const target = r.top + r.height * point.y - root.top;
    // A short final page cannot scroll beyond the end of the document; its target must remain visible.
    if (container.scrollTop >= container.scrollHeight - container.clientHeight - 1 && target >= 0 && target < container.clientHeight) return 0;
    return Math.abs(target - 20);
  }, { x, y })).toBeLessThan(2);
  } catch (error) {
    console.log(await page.locator(`[data-page="${number}"]`).evaluate(e => {
      const root = e.closest('.reader-scroll')!, content = e.querySelector('.page-content')!;
      return { scrollTop: root.scrollTop, max: root.scrollHeight - root.clientHeight, clientHeight: root.clientHeight, page: e.getBoundingClientRect().toJSON(), content: content.getBoundingClientRect().toJSON(), root: root.getBoundingClientRect().toJSON() };
    })); throw error;
  }
}
test('real PDF TS0/TS1 links navigate to precise explicit and named destinations and integrate back/forward', async ({ page }) => {
  await open(page);
  const start = await page.locator('.reader-scroll').evaluate(e => e.scrollTop);
  await page.getByRole('link', { name: 'TS0', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Zoom level' })).toHaveValue('1.25'); await aligned(page, 2, .1, .58);
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('2');
  await page.getByRole('button', { name: 'Previous view', exact: true }).click();
  await expect.poll(() => page.locator('.reader-scroll').evaluate(e => e.scrollTop)).toBeCloseTo(start, 0);
  await page.getByRole('button', { name: 'Next view', exact: true }).click(); await aligned(page, 2, .1, .58);
  await page.getByRole('button', { name: 'Previous view', exact: true }).click();
  await page.getByRole('link', { name: 'TS1', exact: true }).focus(); await page.keyboard.press('Enter'); await aligned(page, 3, .1, .7);
  await page.getByRole('button', { name: 'Previous view', exact: true }).click();
  await page.getByRole('button', { name: 'Precise TS0', exact: true }).click(); await aligned(page, 2, .1, .58);
});
test('fit destinations, rotated targets, multiline link regions, named actions and broken links', async ({ page }) => {
  await open(page);
  const multiline = page.getByRole('link', { name: 'Multiple lines', exact: true }); await expect(multiline).toHaveCount(2);
  await expect(page.getByRole('link', { name: 'Unsafe script', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Broken reference', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('invalid or missing'); await expect(page.getByRole('button', { name: 'Previous view', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Dismiss message', exact: true }).click();
  await page.getByRole('link', { name: 'FitH', exact: true }).click(); await aligned(page, 2, 0, .3);
  await page.getByRole('button', { name: 'Previous view', exact: true }).click();
  await page.getByRole('link', { name: 'FitR', exact: true }).click(); await aligned(page, 2, .0833, .5);
  await page.getByRole('button', { name: 'Previous view', exact: true }).click();
  await page.getByRole('link', { name: 'Rotated target', exact: true }).click(); await aligned(page, 4, .3, .1);
  await page.getByRole('button', { name: 'Previous view', exact: true }).click();
  await page.getByRole('link', { name: 'Next page action', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('2');
});
test('zoomed/rotated/cropped link hit regions remain clickable and hidden destinations are revealed', async ({ page }) => {
  await open(page); await page.getByRole('combobox', { name: 'Zoom level' }).selectOption('1');
  await page.getByRole('button', { name: 'Display area', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Display area', exact: true });
  await dialog.getByLabel('Hide bottom (%)').fill('60');
  await dialog.getByRole('button', { name: 'Apply display area' }).click();
  await page.getByRole('link', { name: 'TS0', exact: true }).click(); await aligned(page, 2, .1, .58);
  await expect(page.getByRole('button', { name: 'Display area', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Previous view', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Display area', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Rotate page', exact: true }).click();
  await page.getByRole('link', { name: 'TS0', exact: true }).click(); await aligned(page, 2, .42, .1);
});

test('original PDF link navigation synchronizes the translated page and does not activate paragraph selection', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('deeppage.settings', JSON.stringify({ engine: 'ai', ai: { baseUrl: 'http://127.0.0.1:1420/v1', apiKey: 'test-only', model: 'test' } })));
  await page.route('**/v1/chat/completions', async route => {
    const ids = [...String(route.request().postDataJSON().messages.at(-1).content).matchAll(/\[\[(\d+)\]\]/g)].map(match => match[1]);
    await route.fulfill({ json: { choices: [{ message: { content: ids.map(id => `[[${id}]] 测试译文`).join('\n\n') } }] } });
  });
  await open(page); await page.getByRole('button', { name: 'Translate document', exact: true }).click();
  await expect(page.locator('[data-tpage="1"] .tbox').first()).toBeVisible();
  await page.getByRole('link', { name: 'TS0', exact: true }).click(); await aligned(page, 2, .1, .58);
  await expect.poll(() => page.evaluate(() => Math.abs(document.querySelector('[data-page="2"]')!.getBoundingClientRect().top - document.querySelector('[data-tpage="2"]')!.getBoundingClientRect().top))).toBeLessThan(2);
  await expect(page.locator('.link-highlight')).toHaveCount(0);
  await page.getByRole('button', { name: 'Previous view', exact: true }).click(); await expect(page.getByRole('link', { name: 'TS0', exact: true })).toBeVisible();
});
