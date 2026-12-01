import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';

async function openGuide(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the reading guide', exact: true }).click();
  await expect(page.locator('[data-page="1"] .textLayer')).toContainText('A little space.');
}

async function mockAI(page: Page, delay = 0) {
  const requests: string[] = [];
  await page.addInitScript(() => localStorage.setItem('deeppage.settings', JSON.stringify({
    language: 'en', engine: 'ai', ai: { baseUrl: 'https://llm-api.amd.com', apiKey: 'test-token', model: 'gpt-6.1-sol' },
  })));
  await page.route('https://llm-api.amd.com/**', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
    const body = route.request().postDataJSON();
    const sources: string[] = JSON.parse(body.messages[1].content);
    requests.push(JSON.stringify(sources));
    expect(route.request().headers()['ocp-apim-subscription-key']).toBe('test-token');
    expect(body.reasoning_effort).toBe('low');
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    await route.fulfill({ headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(sources.map((_, i) => `测试中文译文 ${i + 1}`)) } }], usage: { prompt_tokens: 80, completion_tokens: 20 } }) });
  });
  return requests;
}

test('compact chrome, English default and fit width', async ({ page }) => {
  await openGuide(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('.app-header .brand')).toHaveCount(0);
  await expect(page.locator('.app-header > button').first()).toHaveAttribute('aria-label', 'Home');
  await expect(page.locator('.app-header > button').nth(1)).toHaveAttribute('aria-label', 'Settings');
  await expect(page.getByRole('combobox', { name: 'Zoom', exact: true })).toHaveValue('width');
  await expect(page.locator('.statusbar')).toHaveCount(0);
  expect((await page.locator('.app-header').boundingBox())!.height).toBeLessThanOrEqual(36);
  expect((await page.locator('.reader-toolbar').boundingBox())!.height).toBeLessThanOrEqual(36);
  expect((await page.locator('.document-tab').boundingBox())!.height).toBeLessThanOrEqual(28);
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await expect(page.locator('.home-eyebrow,.welcome-heading,.feature-strip')).toHaveCount(0);
});

test('language, appearance and translation defaults persist in unified settings', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByLabel('Translation engine', { exact: true })).toHaveValue('ai');
  await page.getByLabel('Appearance', { exact: true }).selectOption('dark');
  await page.getByLabel('Interface language', { exact: true }).selectOption('zh-CN');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByLabel('界面语言', { exact: true }).selectOption('zh-TW');
  await page.getByLabel('默认翻译方式', { exact: true }).selectOption('machine');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('button', { name: '設定', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-TW');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: '設定', exact: true }).click();
  await expect(page.getByLabel('預設翻譯方式', { exact: true })).toHaveValue('machine');
  await page.getByRole('button', { name: '說明與快捷鍵', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '說明與快捷鍵' })).toBeVisible();
});

test('first translation asks for a token and starts after saving without a mode dialog', async ({ page }) => {
  await openGuide(page);
  await page.getByRole('button', { name: 'Translate document', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toBeVisible();
  await page.getByLabel('Translation engine', { exact: true }).selectOption('machine');
  await page.route('**/translate.googleapis.com/**', route => route.fulfill({
    headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify([[['机器译文', 'source']]]),
  }));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.tbox').first()).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('实时预览', { exact: true })).toHaveCount(0);
});

test('translated content survives zoom, sidebar toggles and window resizing without new requests', async ({ page }) => {
  const requests = await mockAI(page);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openGuide(page);
  await page.getByRole('button', { name: 'Translate document', exact: true }).click();
  await expect(page.locator('[data-tpage="1"] .tbox').first()).toBeVisible();
  await expect(page.locator('.pane-progress')).toContainText('2 / 4');
  const source = requests[0];
  const before = await page.locator('[data-tpage="1"] .tbox').allTextContents();
  await page.evaluate(() => {
    const original = document.querySelector('[data-page="1"] > canvas') as HTMLCanvasElement;
    const translated = document.querySelector('[data-tpage="1"] > canvas') as HTMLCanvasElement;
    const failures: string[] = [];
    Object.assign(window, { resizeFailures: failures });
    const check = () => {
      for (const [name, canvas] of [['original', original], ['translated', translated]] as const) {
        if (!canvas.width || getComputedStyle(canvas).visibility !== 'visible') failures.push(name);
      }
      if (!document.querySelector('[data-tpage="1"] .tbox')) failures.push('overlay');
    };
    const observer = new MutationObserver(check);
    observer.observe(document.querySelector('.reader-body')!, { attributes: true, childList: true, subtree: true });
    Object.assign(window, { resizeObserver: observer });
  });
  for (const zoom of ['1', '1.25', '.75', 'width']) {
    await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption(zoom === '.75' ? '0.75' : zoom);
    await page.getByRole('button', { name: 'Toggle sidebar', exact: true }).click();
    await expect(page.locator('[data-page="1"] > canvas')).toBeVisible();
    await expect(page.locator('[data-tpage="1"] .tbox').first()).toBeVisible();
  }
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await expect(page.locator('[data-page="1"] .page-placeholder')).toHaveCount(0);
  expect(await page.locator('[data-tpage="1"] .tbox').allTextContents()).toEqual(before);
  expect(requests.filter(request => request === source)).toHaveLength(1);
  const failures = await page.evaluate(() => {
    const state = window as Window & { resizeFailures?: string[]; resizeObserver?: MutationObserver };
    state.resizeObserver?.disconnect();
    return state.resizeFailures;
  });
  expect(failures).toEqual([]);
  expect(errors).toEqual([]);
});

test('mixed page sizes align in both directions and cached translation reopens', async ({ page }) => {
  const requests = await mockAI(page);
  await page.goto('/');
  await page.getByLabel('Choose PDF files').setInputFiles(path.resolve('tests/fixtures/chinese.pdf'));
  await expect(page.locator('[data-page="1"] .textLayer')).toContainText('你好');
  await page.getByRole('button', { name: 'Translate document', exact: true }).click();
  await expect(page.locator('[data-tpage="1"] .tbox').first()).toBeVisible();
  for (const side of ['.reader-scroll', '.pane-scroll']) {
    await page.locator(side).evaluate(element => { element.scrollTop = 500; });
    await expect.poll(() => page.evaluate(() => {
      const source = document.querySelector('[data-page="2"]')!.getBoundingClientRect();
      const target = document.querySelector('[data-tpage="2"]')!.getBoundingClientRect();
      return Math.abs(source.top - target.top) + Math.abs(source.height - target.height);
    })).toBeLessThan(2);
  }
  const source = requests[0];
  await page.getByRole('button', { name: 'Close translation', exact: true }).click();
  await page.getByRole('button', { name: 'Translate document', exact: true }).click();
  await expect(page.locator('[data-tpage="1"] .tbox').first()).toBeVisible();
  expect(requests.filter(request => request === source)).toHaveLength(1);
});

test('distant translated page stays rendered and aligned while resizing a long PDF', async ({ page }) => {
  const requests = await mockAI(page);
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let index = 1; index <= 80; index++) {
    const sheet = pdf.addPage(index % 7 === 0 ? [792, 612] : [612, 792]);
    sheet.drawText(`Page ${index}: resizing must not clear a completed translation.`, { x: 45, y: sheet.getHeight() - 70, size: 12, font });
    sheet.drawRectangle({ x: 55, y: 120, width: 150, height: 80, borderWidth: 2 });
  }
  await page.goto('/');
  await page.getByLabel('Choose PDF files').setInputFiles({ name: 'long.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) });
  const input = page.getByRole('textbox', { name: 'Current page', exact: true });
  await input.fill('36'); await input.press('Enter');
  await expect(page.locator('[data-page="36"] .textLayer')).toContainText('Page 36');
  await page.getByRole('button', { name: 'Translate document', exact: true }).click();
  await expect(page.locator('[data-tpage="36"] .tbox')).toContainText('测试中文译文');
  const source = requests[0];
  for (const zoom of ['1', '0.75', 'width', '1.25', 'width']) {
    await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption(zoom);
    await page.getByRole('button', { name: 'Toggle sidebar', exact: true }).click();
    await expect(input).toHaveValue('36');
    await expect(page.locator('[data-page="36"] .page-placeholder')).toHaveCount(0);
    await expect(page.locator('[data-tpage="36"] .tbox')).toContainText('测试中文译文');
    await expect.poll(() => page.evaluate(() => {
      const a = document.querySelector('[data-page="36"]')!.getBoundingClientRect();
      const b = document.querySelector('[data-tpage="36"]')!.getBoundingClientRect();
      return Math.abs(a.top - b.top) + Math.abs(a.height - b.height);
    })).toBeLessThan(2);
  }
  expect(requests.filter(request => request === source)).toHaveLength(1);
});

test('invalid saved settings and history do not crash the reader', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('deeppage.settings', JSON.stringify({ ai: { apiKey: 123, model: false }, language: 'invalid' }));
    localStorage.setItem('deeppage.recents', JSON.stringify([{ id: 'bad', name: 'bad.pdf', page: 1, pages: 2, opened: 'invalid' }]));
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openGuide(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByLabel('Interface language', { exact: true })).toHaveValue('en');
  await expect(page.getByLabel('Model', { exact: true })).toHaveValue('gpt-6.1-sol');
  await expect(page.getByLabel('API Key', { exact: true })).toHaveValue('');
  expect(errors).toEqual([]);
});

test('switching engines keeps scroll sync and modal shortcuts do not change the document', async ({ page }) => {
  await mockAI(page);
  await openGuide(page);
  await page.getByRole('button', { name: 'Translate document', exact: true }).click();
  await expect(page.locator('.tbox').first()).toBeVisible();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.keyboard.press('Control+Equal');
  await expect(page.getByRole('combobox', { name: 'Zoom', exact: true })).toHaveValue('width');
  await page.getByLabel('Translation engine', { exact: true }).selectOption('machine');
  await page.route('**/translate.googleapis.com/**', route => route.fulfill({
    headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify([[['机器译文', 'source']]]),
  }));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.tbox').first()).toContainText('机器译文');
  await page.locator('.pane-scroll').evaluate(element => { element.scrollTop = 350; });
  await expect.poll(() => page.locator('.reader-scroll').evaluate(element => element.scrollTop)).toBeCloseTo(350, 0);
  await page.locator('.reader-scroll').evaluate(element => { element.scrollTop = 150; });
  await expect.poll(() => page.locator('.pane-scroll').evaluate(element => element.scrollTop)).toBeCloseTo(150, 0);
});
