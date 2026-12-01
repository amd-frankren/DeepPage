import { expect, test, type Page } from '@playwright/test';

async function guide(page: Page) {
  await page.addInitScript(() => localStorage.setItem('deeppage.settings', JSON.stringify({ engine: 'ai', ai: { baseUrl: 'http://127.0.0.1:1420/v1', apiKey: 'test-only', model: 'test' } })));
  await page.route('**/v1/chat/completions', async route => {
    const body = route.request().postDataJSON();
    const ids = [...String(body.messages.at(-1).content).matchAll(/\[\[(\d+)\]\]/g)].map(match => match[1]);
    await route.fulfill({ json: { choices: [{ message: { content: ids.map(id => `[[${id}]] 测试译文 ${id}`).join('\n\n') } }] } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore the reading guide' }).click();
  await expect(page.locator('[data-page="1"] .textLayer:not(.pending-text-layer)')).toContainText('A little space.', { timeout: 20000 });
}
async function openCrop(page: Page) {
  await page.getByRole('button', { name: 'Display area', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Display area', exact: true });
  await expect(dialog.getByRole('button', { name: 'Apply display area' })).toBeEnabled({ timeout: 20000 });
  return dialog;
}
async function frame(page: Page, selector: string, wanted: number[]) {
  await expect.poll(() => page.locator(selector).evaluate(element => {
    const outer = element.getBoundingClientRect(), inner = element.querySelector('.page-content')!.getBoundingClientRect();
    return [(outer.left - inner.left) / inner.width, (outer.top - inner.top) / inner.height, outer.width / inner.width, outer.height / inner.height].map(n => Math.round(n * 100));
  })).toEqual(wanted);
}
async function painted(page: Page, selector: string) {
  await expect.poll(() => page.locator(`${selector} .page-raster > canvas`).evaluateAll(nodes => {
    if (nodes.length !== 1) return false;
    const canvas = nodes[0] as HTMLCanvasElement;
    if (!canvas.width || !canvas.height) return false;
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let ink = 0; for (let i = 0; i < data.length; i += 128) if (data[i] + data[i + 1] + data[i + 2] < 500) ink++;
    return ink > 20;
  }), { timeout: 15000 }).toBe(true);
}

test('drag a display area, link all original/translated pages, preserve progress and restore the full page', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await guide(page);
  await page.getByRole('button', { name: 'Translate document', exact: true }).click();
  await expect(page.locator('[data-tpage="1"] .tbox').first()).toBeVisible({ timeout: 15000 });
  await page.getByRole('textbox', { name: 'Page number' }).fill('3');
  await page.getByRole('textbox', { name: 'Page number' }).press('Enter');
  const dialog = await openCrop(page);
  const paper = await dialog.locator('.crop-paper').boundingBox();
  await page.mouse.move(paper!.x + paper!.width * .1, paper!.y + paper!.height * .05); await page.mouse.down();
  await page.mouse.move(paper!.x + paper!.width * .9, paper!.y + paper!.height * .85, { steps: 8 }); await page.mouse.up();
  await page.screenshot({ path: 'artifacts/display-area-selection.png' });
  await dialog.getByRole('button', { name: 'Apply display area' }).click();
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('3');
  for (const selector of ['[data-page="1"]', '[data-page="3"]', '[data-tpage="3"]']) await frame(page, selector, [10, 5, 80, 80]);
  await painted(page, '[data-page="3"]'); await painted(page, '[data-tpage="3"]');
  for (const zoom of ['1.25', 'width', 'page', 'width']) {
    await page.getByRole('combobox', { name: 'Zoom level' }).selectOption(zoom);
    await page.getByRole('button', { name: 'Toggle navigation' }).click();
    await painted(page, '[data-page="3"]'); await painted(page, '[data-tpage="3"]');
    await frame(page, '[data-tpage="3"]', [10, 5, 80, 80]);
  }
  const hit = await page.locator('[data-tpage="3"]').evaluate(element => {
    const sheet = element.getBoundingClientRect(), pane = element.closest('.pane-scroll')!.getBoundingClientRect();
    for (const box of element.querySelectorAll<HTMLElement>('.tbox')) {
      const rect = box.getBoundingClientRect();
      const left = Math.max(rect.left, sheet.left, pane.left), right = Math.min(rect.right, sheet.right, pane.right);
      const top = Math.max(rect.top, sheet.top, pane.top + 45), bottom = Math.min(rect.bottom, sheet.bottom, pane.bottom);
      if (right - left > 30 && bottom - top > 10) return { x: (left + right) / 2, y: (top + bottom) / 2, index: box.dataset.tpara };
    }
    return null;
  });
  expect(hit).not.toBeNull(); await page.mouse.click(hit!.x, hit!.y);
  await expect(page.locator('[data-page="3"] .link-highlight')).toHaveCount(1);
  await expect.poll(() => page.evaluate(index => {
    const original = document.querySelector('[data-page="3"] .link-highlight')!.getBoundingClientRect();
    const translated = document.querySelector(`[data-tpage="3"] [data-tpara="${index}"]`)!.getBoundingClientRect();
    const a = document.querySelector('.reader-scroll')!.getBoundingClientRect(), b = document.querySelector('.pane-scroll')!.getBoundingClientRect();
    return Math.abs((original.top - a.top) - (translated.top - b.top) - 2);
  }, hit!.index)).toBeLessThan(3);
  await page.screenshot({ path: 'artifacts/cropped-bilingual.png' });
  await (await openCrop(page)).getByRole('button', { name: 'Restore full page' }).click();
  await frame(page, '[data-page="3"]', [0, 0, 100, 100]); await frame(page, '[data-tpage="3"]', [0, 0, 100, 100]);
  await expect(page.getByRole('button', { name: 'Display area', exact: true })).toHaveAttribute('aria-pressed', 'false');
  expect(errors).toEqual([]);
});

test('asymmetric crop rotates with page content, cancellation preserves it, and the document remembers it after reopening', async ({ page }) => {
  await guide(page);
  const dialog = await openCrop(page);
  await dialog.getByLabel('Hide left (%)').fill('10'); await dialog.getByLabel('Hide top (%)').fill('5');
  await dialog.getByLabel('Hide right (%)').fill('20'); await dialog.getByLabel('Hide bottom (%)').fill('15');
  await dialog.getByRole('button', { name: 'Apply display area' }).click();
  await frame(page, '[data-page="1"]', [10, 5, 70, 80]);
  const cancelled = await openCrop(page);
  await cancelled.getByLabel('Hide left (%)').fill('25'); await cancelled.press('Escape');
  await frame(page, '[data-page="1"]', [10, 5, 70, 80]);
  await page.getByRole('button', { name: 'Rotate page', exact: true }).click();
  await frame(page, '[data-page="1"]', [15, 10, 80, 70]);
  const rotated = await openCrop(page);
  await expect(rotated.getByLabel('Hide left (%)')).toHaveValue('15');
  await expect(rotated.getByLabel('Hide top (%)')).toHaveValue('10');
  await rotated.getByRole('button', { name: 'Apply display area' }).click();
  await page.reload(); await page.getByRole('button', { name: 'Reading guide', exact: true }).click();
  await frame(page, '[data-page="1"]', [10, 5, 70, 80]); await painted(page, '[data-page="1"]');
});

test('malformed saved crop is ignored and display-area dialog supports keyboard focus', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('deeppage.crop:deeppage-guide', JSON.stringify([.8, 0, .2, 1])));
  await guide(page); await frame(page, '[data-page="1"]', [0, 0, 100, 100]);
  const dialog = await openCrop(page);
  await dialog.press('Shift+Tab'); await expect(dialog.getByRole('button', { name: 'Apply display area' })).toBeFocused();
  await page.keyboard.press('Tab'); await expect(dialog.getByRole('button', { name: 'Cancel', exact: true }).first()).toBeFocused();
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
});
