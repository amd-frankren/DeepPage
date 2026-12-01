import { expect, test, type Page } from '@playwright/test';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

async function documentWith426Pages() {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let pageNumber = 1; pageNumber <= 426; pageNumber++) {
    const size: [number, number] = pageNumber % 13 === 0 ? [842, 595] : [595, 842];
    const page = pdf.addPage(size);
    page.drawText(`Technical document - page ${pageNumber}`, { x: 45, y: size[1] - 55, size: 20, font });
    for (let row = 0; row < 22; row++) {
      const y = size[1] - 100 - row * 20;
      page.drawText(`Section ${pageNumber}.${row + 1}: rendering and diagram content.`, { x: 45, y, size: 10, font });
      page.drawLine({ start: { x: 45, y: y - 5 }, end: { x: size[0] - 45, y: y - 5 }, thickness: .4, color: rgb(.3, .4, .5) });
    }
    page.drawRectangle({ x: 80, y: 60, width: 220, height: 35, color: rgb(.1, .3, .5) });
  }
  return Buffer.from(await pdf.save());
}

async function painted(page: Page, selector: string) {
  await expect.poll(() => page.locator(`${selector} .page-raster > canvas`).evaluateAll(canvases => {
    if (canvases.length !== 1) return false;
    const canvas = canvases[0] as HTMLCanvasElement;
    if (!canvas.width || !canvas.height) return false;
    const context = canvas.getContext('2d')!;
    if (context.isContextLost?.()) return false;
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let ink = 0;
    for (let i = 0; i < pixels.length; i += 128) if (pixels[i + 3] && pixels[i] + pixels[i + 1] + pixels[i + 2] < 500) ink++;
    return ink > 20;
  }), { timeout: 15000 }).toBe(true);
  await expect(page.locator(`${selector} .page-placeholder`)).toHaveCount(0);
}

test('426-page document stays painted at page 151 during rapid zoom, sidebar collapse and resizing', async ({ page }) => {
  test.setTimeout(120000);
  await page.addInitScript(() => localStorage.setItem('deeppage.settings', JSON.stringify({ engine: 'ai', ai: { baseUrl: 'http://127.0.0.1:1420/v1', apiKey: 'test-only', model: 'test' } })));
  await page.route('**/v1/chat/completions', async route => {
    const body = route.request().postDataJSON();
    const ids = [...String(body.messages.at(-1).content).matchAll(/\[\[(\d+)\]\]/g)].map(match => match[1]);
    await route.fulfill({ json: { choices: [{ message: { content: ids.map(id => `[[${id}]] 测试译文 ${id}`).join('\n\n') } }] } });
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.getByLabel('Choose PDF files').setInputFiles({ name: 'technical-426.pdf', mimeType: 'application/pdf', buffer: await documentWith426Pages() });
  const number = page.getByRole('textbox', { name: 'Page number' });
  await number.fill('151'); await number.press('Enter');
  await page.getByRole('button', { name: 'Translate document', exact: true }).click();
  await painted(page, '[data-page="151"]'); await painted(page, '[data-tpage="151"]');
  await expect(page.locator('[data-tpage="151"] .tbox').first()).toBeVisible({ timeout: 15000 });
  for (let i = 0; i < 16; i++) {
    await page.getByRole('combobox', { name: 'Zoom level' }).selectOption(i % 2 ? '1' : '1.25');
    await page.getByRole('button', { name: 'Toggle navigation' }).click();
  }
  await painted(page, '[data-page="151"]'); await painted(page, '[data-tpage="151"]');
  await expect(number).toHaveValue('151');
  for (const viewport of [{ width: 1000, height: 700 }, { width: 1700, height: 1000 }, { width: 1380, height: 900 }]) {
    await page.setViewportSize(viewport);
    await painted(page, '[data-page="151"]'); await painted(page, '[data-tpage="151"]');
  }
  // Emulate a WebView canvas surface loss, both with and without a contextlost notification.
  await page.locator('[data-page="151"] .page-raster > canvas').evaluate(canvas => {
    (canvas as HTMLCanvasElement).width = 0;
    canvas.dispatchEvent(new Event('contextlost', { cancelable: true }));
  });
  await painted(page, '[data-page="151"]');
  await page.locator('[data-tpage="151"] .page-raster > canvas').evaluate(canvas => { (canvas as HTMLCanvasElement).width = 0; });
  await painted(page, '[data-tpage="151"]');
  await expect(page.locator('[data-tpage="151"] .tbox').first()).toBeVisible();
  expect(errors).toEqual([]);
  await page.screenshot({ path: 'artifacts/page-151-recovered.png' });
});

test('stale IntersectionObserver callbacks cannot clear visible original or translated content', async ({ page }) => {
  await page.addInitScript(() => {
    const NativeObserver = window.IntersectionObserver;
    window.IntersectionObserver = class extends NativeObserver {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super((entries, observer) => callback(entries.map(entry => new Proxy(entry, { get(target, key) { return key === 'isIntersecting' ? false : Reflect.get(target, key, target); } })), observer), options);
      }
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore the reading guide' }).click();
  await painted(page, '[data-page="1"]');
  await page.getByRole('combobox', { name: 'Zoom level' }).selectOption('1.25');
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await painted(page, '[data-page="1"]');
});
