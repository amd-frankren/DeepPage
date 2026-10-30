import { expect, test, type Page } from '@playwright/test';

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

async function mockTranslate(page: Page) {
  await page.route('**/translate.googleapis.com/**', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify([[['机器译文', 'src']]]) });
  });
}

async function mockGateway(page: Page) {
  await page.route('**/v1/chat/completions', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = route.request().postDataJSON();
    const wantsStream = body.stream;
    const isTranslate = String(body.messages[0].content).includes('文档翻译');
    const answer = isTranslate ? 'AI译文' : '这是 AI 的回答【第2页】';
    if (!wantsStream) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ choices: [{ message: { content: answer } }], usage: { prompt_tokens: 100, completion_tokens: 20 } }) });
    const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 300, completion_tokens: 30 } })}\n\ndata: [DONE]\n\n`;
    await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: sse });
  });
}

async function selectAndOpenMenu(page: Page) {
  await page.evaluate(() => {
    const span = document.querySelector('.textLayer span')!;
    const range = document.createRange(); range.selectNodeContents(span);
    const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    span.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
  });
}

async function openGuide(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: '先看看阅读指南' }).click();
  await expect(page.locator('.textLayer span').first()).toBeVisible();
}

test('sidebar shows the outline first and thumbnails second', async ({ page }) => {
  await openGuide(page);
  const tabs = page.locator('.sidebar-tabs button');
  await expect(tabs.nth(0)).toHaveAttribute('aria-label', '文档目录');
  await expect(tabs.nth(1)).toHaveAttribute('aria-label', '缩略图');
  await expect(tabs.nth(0)).toHaveClass(/active/);
  await expect(page.locator('.sidebar-heading')).toContainText('文档目录');
});

test('context menu translates the selected text with the machine engine', async ({ page }) => {
  await mockTranslate(page);
  await openGuide(page);
  await selectAndOpenMenu(page);
  await page.getByRole('menuitem', { name: '翻译选中文字' }).click();
  await expect(page.locator('.result-card')).toContainText('机器译文');
  await expect(page.locator('.quote-card p')).not.toBeEmpty();
});

test('context menu without selection offers page and document translation', async ({ page }) => {
  await mockTranslate(page);
  await openGuide(page);
  await page.locator('.pdf-sheet').first().click({ button: 'right', position: { x: 3, y: 3 } });
  await expect(page.getByRole('menuitem', { name: '翻译当前页' })).toBeVisible();
  await page.getByRole('menuitem', { name: '翻译当前页' }).click();
  await expect(page.locator('.result-card')).toContainText('机器译文');
});

test('document translation shows original and Chinese side by side', async ({ page }) => {
  await mockTranslate(page);
  await openGuide(page);
  await page.getByRole('button', { name: '翻译全文', exact: true }).click();
  await expect(page.getByText('Token 消耗')).toBeVisible();
  await page.getByRole('button', { name: '开始翻译' }).click();
  await expect(page.locator('.translate-pane')).toBeVisible();
  await expect(page.locator('.tpage').first().locator('p').first()).toContainText('机器译文');
  const original = await page.locator('.reader-scroll').boundingBox();
  const translated = await page.locator('.translate-pane').boundingBox();
  expect(translated!.x).toBeGreaterThanOrEqual(original!.x + original!.width - 1);
  await page.getByRole('button', { name: '关闭翻译' }).click();
  await expect(page.locator('.translate-pane')).toHaveCount(0);
});

test('AI translation estimates tokens before starting and reports usage', async ({ page }) => {
  await mockGateway(page);
  await page.addInitScript(() => localStorage.setItem('deeppage.settings', JSON.stringify({ engine: 'ai', ai: { baseUrl: 'http://127.0.0.1:1420/v1', apiKey: 'k', model: 'm' } })));
  await openGuide(page);
  await page.getByRole('button', { name: '翻译全文', exact: true }).click();
  await expect(page.getByText('预计合计')).toBeVisible();
  await expect(page.locator('.estimate')).toContainText('tokens');
  await page.getByRole('button', { name: '确认并开始翻译' }).click();
  await expect(page.locator('.tpage').first().locator('p').first()).toContainText('AI译文');
  await expect(page.locator('.pane-progress')).toContainText('已用');
});

test('AI chat answers with document context and quoted selection', async ({ page }) => {
  await mockGateway(page);
  await page.addInitScript(() => localStorage.setItem('deeppage.settings', JSON.stringify({ engine: 'machine', ai: { baseUrl: 'http://127.0.0.1:1420/v1', apiKey: 'k', model: 'm' } })));
  let sent: { messages: { content: string }[] } | undefined;
  page.on('request', request => { if (request.url().endsWith('/chat/completions') && request.method() === 'POST') sent = request.postDataJSON(); });
  await openGuide(page);
  await selectAndOpenMenu(page);
  await page.getByRole('menuitem', { name: '引用选中内容问 AI' }).click();
  await expect(page.locator('.chat-quote.composing')).toBeVisible();
  await page.getByPlaceholder('针对引用内容提问…').fill('这是什么意思？');
  await page.getByRole('button', { name: '发送' }).click();
  await expect(page.locator('.chat-message.assistant .chat-text')).toContainText('这是 AI 的回答');
  await expect(page.locator('.chat-message.assistant .cite')).toHaveText('第 2 页');
  await expect(page.locator('.token-note')).toContainText('本次用量');
  expect(sent!.messages[0].content).toContain('=== 文档内容 ===');
  expect(sent!.messages.at(-1)!.content).toContain('选中了这段内容');
});

test('AI chat asks for configuration when the gateway is missing', async ({ page }) => {
  await openGuide(page);
  await page.getByRole('button', { name: 'AI 对话', exact: true }).click();
  await expect(page.getByText('先配置 AI 网关')).toBeVisible();
  await page.getByRole('button', { name: '打开设置' }).click();
  await expect(page.getByRole('dialog', { name: '翻译与 AI 设置' })).toBeVisible();
});
