import { expect, test, type Page } from '@playwright/test';

const ai = { baseUrl: 'http://127.0.0.1:1420/v1', apiKey: 'test-only', model: 'test-model', reasoning: 'medium' };
async function mockAI(page: Page, incomplete = false) {
  await page.addInitScript(value => localStorage.setItem('deeppage.settings', JSON.stringify({ engine: 'ai', ai: value })), ai);
  await page.route('**/v1/chat/completions', async route => {
    const body = route.request().postDataJSON();
    const ids = [...String(body.messages.at(-1).content).matchAll(/\[\[(\d+)\]\]/g)].map(match => match[1]);
    const content = incomplete ? '模型返回了不完整的译文' : ids.map(id => `[[${id}]] 翻译文字 ${id}`).join('\n\n');
    await route.fulfill({ json: { choices: [{ message: { content } }], usage: { prompt_tokens: 12, completion_tokens: 8 } } });
  });
}

async function guide(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore the reading guide' }).click();
  await expect(page.locator('.pdf-sheet[data-page="1"] .textLayer:not(.pending-text-layer)')).toContainText('A little space.');
}

async function assertCanvas(page: Page, selector: string) {
  await expect.poll(async () => page.locator(selector).evaluate((node: HTMLCanvasElement) => {
    if (!node.width || !node.height || node.style.visibility === 'hidden') return false;
    const data = node.getContext('2d')!.getImageData(0, 0, node.width, node.height).data;
    let ink = 0;
    for (let i = 0; i < data.length; i += 32) if (data[i + 3] > 0 && data[i] + data[i + 1] + data[i + 2] < 500) ink++;
    return ink > 30;
  })).toBe(true);
}

test('compact English home, settings, shortcuts and persistent three-language switching', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('.brand-button,.header-actions,.welcome-heading,.feature-strip,.home-eyebrow,.statusbar')).toHaveCount(0);
  expect(await page.locator('.app-header').evaluate(node => node.clientHeight)).toBeLessThanOrEqual(36);
  expect((await page.getByRole('tab', { name: 'Home', exact: true }).boundingBox())!.x).toBeLessThan(10);
  expect((await page.getByRole('button', { name: 'Settings', exact: true }).boundingBox())!.x).toBeLessThan(50);
  await expect(page.locator('body')).not.toContainText('翻开一页');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('zh-CN');
  await expect(page.getByRole('dialog', { name: '设置', exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: '外观' }).selectOption('dark');
  await page.getByRole('combobox', { name: '界面语言' }).selectOption('zh-TW');
  await expect(page.getByRole('dialog', { name: '設定', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '說明與快速鍵' })).toBeVisible();
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-TW');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: '設定', exact: true }).click();
  await page.getByRole('button', { name: '說明與快速鍵' }).click();
  await expect(page.getByRole('dialog', { name: '說明與快速鍵' })).toBeVisible();
});

test('new documents fit width and AI translation starts directly without mode or engine prompts', async ({ page }) => {
  await mockAI(page);
  await guide(page);
  await expect(page.getByRole('combobox', { name: 'Zoom level' })).toHaveValue('width');
  expect(await page.locator('.reader-toolbar').evaluate(node => node.clientHeight)).toBeLessThanOrEqual(36);
  expect(await page.locator('.document-tab').evaluate(node => node.clientHeight)).toBeLessThanOrEqual(28);
  await expect(page.locator('.statusbar')).toHaveCount(0);
  await page.getByRole('button', { name: 'Translate document', exact: true }).click();
  await expect(page.locator('.translate-pane .tbox').first()).toContainText('翻译文字');
  await expect(page.locator('.pane-progress')).toContainText('pages translated');
  await expect(page.locator('.engine-options,[name="mode"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Translation settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog.locator('select').last()).toBeVisible();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
});

test('concurrent file drops are queued and duplicate files reuse their existing tab', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const bytes = await (await fetch('/guide.pdf')).arrayBuffer();
    for (const name of ['first.pdf', 'second.pdf', 'first.pdf']) {
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], name, { type: 'application/pdf', lastModified: 1 }));
      document.querySelector('.app')!.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }
  });
  await expect(page.getByRole('tab', { name: 'first.pdf', exact: true })).toHaveCount(1);
  await expect(page.getByRole('tab', { name: 'second.pdf', exact: true })).toHaveCount(1);
  await expect(page.locator('.document-tab')).toHaveCount(2);
});

for (const type of ['unterminated SSE', 'JSON fallback']) {
  test(`AI chat accepts ${type} responses`, async ({ page }) => {
    await mockAI(page);
    await page.unroute('**/v1/chat/completions');
    await page.route('**/v1/chat/completions', async route => {
      if (type === 'JSON fallback') return route.fulfill({ json: { choices: [{ message: { content: 'Complete answer' } }] } });
      return route.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify({ choices: [{ delta: { content: 'Complete answer' } }] })}` });
    });
    await guide(page);
    await page.getByRole('button', { name: 'AI chat', exact: true }).click();
    await page.getByPlaceholder('Ask anything about this document…').fill('hello');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.locator('.chat-message.assistant .chat-text')).toContainText('Complete answer');
  });
}

test('both PDF canvases and translated text survive repeated navigation collapse, zoom, rotation and resize', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockAI(page);
  await guide(page);
  await page.getByRole('button', { name: 'Translate document', exact: true }).click();
  const original = '.pdf-sheet[data-page="1"] .page-raster > canvas';
  const translated = '.tsheet[data-tpage="1"] .page-raster > canvas';
  const boxes = page.locator('.tsheet[data-tpage="1"] .tbox');
  await expect(boxes.first()).toContainText('翻译文字');
  for (const zoom of ['1.25', '.75', 'width', 'page', 'width']) {
    await page.getByRole('button', { name: 'Toggle navigation' }).click();
    await page.getByRole('combobox', { name: 'Zoom level' }).selectOption(zoom === '.75' ? '0.75' : zoom);
    await assertCanvas(page, original);
    await assertCanvas(page, translated);
    await expect(boxes.first()).toBeVisible();
    expect(await boxes.evaluateAll(nodes => nodes.every(node => !!node.textContent?.trim()))).toBe(true);
  }
  for (const viewport of [{ width: 1050, height: 720 }, { width: 1600, height: 950 }, { width: 900, height: 650 }, { width: 1380, height: 900 }]) {
    await page.setViewportSize(viewport);
    await assertCanvas(page, original); await assertCanvas(page, translated);
    await expect(boxes.first()).toBeVisible();
  }
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Rotate page', exact: true }).click();
  await assertCanvas(page, original); await assertCanvas(page, translated);
  await page.getByRole('textbox', { name: 'Page number' }).fill('3');
  await page.getByRole('textbox', { name: 'Page number' }).press('Enter');
  await expect(page.locator('.tsheet[data-tpage="3"] .tbox').first()).toBeVisible();
  await assertCanvas(page, '.pdf-sheet[data-page="3"] .page-raster > canvas');
  await assertCanvas(page, '.tsheet[data-tpage="3"] .page-raster > canvas');
  expect(errors).toEqual([]);
  await page.screenshot({ path: 'artifacts/translation-compact.png' });
});

test('incomplete model output preserves every paragraph instead of producing blank translation blocks', async ({ page }) => {
  await mockAI(page, true);
  await guide(page);
  await page.getByRole('button', { name: 'Translate document', exact: true }).click();
  await expect(page.locator('.tbox').first()).toContainText('不完整');
  const boxes = page.locator('.tsheet[data-tpage="1"] .tbox');
  expect(await boxes.count()).toBeGreaterThan(2);
  expect(await boxes.evaluateAll(nodes => nodes.every(node => !!node.textContent?.trim()))).toBe(true);
});

test('resizing the sidebar and wheel zooming over translation keep both panes painted', async ({ page }) => {
  await mockAI(page); await guide(page);
  await page.getByRole('button', { name: 'Translate document', exact: true }).click();
  await expect(page.locator('.tsheet[data-tpage="1"] .tbox').first()).toBeVisible();
  const edge = await page.getByRole('separator', { name: 'Resize sidebar' }).boundingBox();
  await page.mouse.move(edge!.x + 3, edge!.y + 200); await page.mouse.down();
  await page.mouse.move(edge!.x + 100, edge!.y + 200, { steps: 10 }); await page.mouse.up();
  await assertCanvas(page, '.pdf-sheet[data-page="1"] .page-raster > canvas');
  await assertCanvas(page, '.tsheet[data-tpage="1"] .page-raster > canvas');
  const width = await page.locator('.tsheet[data-tpage="1"]').evaluate(element => element.clientWidth);
  const pane = await page.locator('.pane-scroll').boundingBox();
  await page.mouse.move(pane!.x + 150, pane!.y + 180);
  await page.keyboard.down('Control'); await page.mouse.wheel(0, -100); await page.keyboard.up('Control');
  await expect.poll(() => page.locator('.tsheet[data-tpage="1"]').evaluate(element => element.clientWidth)).toBeGreaterThan(width);
  await assertCanvas(page, '.pdf-sheet[data-page="1"] .page-raster > canvas');
  await assertCanvas(page, '.tsheet[data-tpage="1"] .page-raster > canvas');
  await expect(page.locator('.tsheet[data-tpage="1"] .tbox').first()).toBeVisible();
});

test('malformed persisted settings and recent files do not crash startup', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('deeppage.settings', JSON.stringify({ ai: { apiKey: 4, baseUrl: [], model: {} } }));
    localStorage.setItem('deeppage.recents', JSON.stringify([{ id: 'bad', name: 'bad.pdf', page: 0, pages: 0, opened: 1e50 }]));
  });
  await guide(page);
  await page.getByRole('button', { name: 'AI chat', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Configure AI token' })).toBeVisible();
});
