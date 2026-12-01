import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem('deeppage.language', JSON.stringify('zh-CN'))); });

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

async function mockTranslate(page: Page) {
  await page.addInitScript(() => { if (!localStorage.getItem('deeppage.settings')) localStorage.setItem('deeppage.settings', JSON.stringify({ engine: 'machine', ai: {} })); });
  await page.route('**/translate.googleapis.com/**', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify([[['机器译文', 'src']]]) });
  });
}

async function mockGateway(page: Page) {
  await page.route(/\/(v1\/chat\/completions|openai\/deployments\/[^/]+\/chat\/completions)/, async route => {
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
    const span = document.querySelector('.textLayer:not(.pending-text-layer) span')!;
    const range = document.createRange(); range.selectNodeContents(span);
    const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    span.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
  });
}

async function openGuide(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: '先看看阅读指南' }).click();
  await expect(page.locator('.textLayer:not(.pending-text-layer) span').first()).toBeVisible();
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
  await expect(page.locator('.translate-pane')).toBeVisible();
  await expect(page.locator('.tbox').first()).toContainText('机器译文');
  await expect(page.locator('.engine-options')).toHaveCount(0);
  const original = await page.locator('.reader-scroll').boundingBox();
  const translated = await page.locator('.translate-pane').boundingBox();
  expect(translated!.x).toBeGreaterThanOrEqual(original!.x + original!.width - 1);
  await page.getByRole('button', { name: '关闭翻译' }).click();
  await expect(page.locator('.translate-pane')).toHaveCount(0);
});

test('paragraphs are split and linked both ways between original and translation', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('deeppage.settings', JSON.stringify({ engine: 'machine', ai: {} })));
  await page.route('**/translate.googleapis.com/**', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const q = new URLSearchParams(route.request().postData() || '').get('q') || '';
    const parts = q.split('\n').map(line => ['译:' + line.slice(0, 12) + '\n', line]);
    await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify([parts]) });
  });
  await openGuide(page);
  await page.getByRole('button', { name: '翻译全文', exact: true }).click();
  const first = page.locator('.tsheet[data-tpage="1"] .tbox');
  await expect(first.first()).toContainText('译:');
  expect(await first.count()).toBeGreaterThan(1);
  await first.nth(1).click();
  await expect(page.locator('.link-highlight').first()).toBeVisible();
  await expect(first.nth(1)).toHaveClass(/linked/);
  await page.evaluate(() => {
    const span = document.querySelectorAll('.reader-scroll .textLayer:not(.pending-text-layer) span')[3]!;
    const range = document.createRange(); range.selectNodeContents(span);
    const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    span.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 200, clientY: 200 }));
  });
  await expect(page.locator('.tbox.linked')).toHaveCount(1);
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

test('first AI use asks for a token, then chat works and the token is visible in settings', async ({ page }) => {
  await mockGateway(page);
  await openGuide(page);
  await page.getByRole('button', { name: 'AI 对话', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '配置 AI Token' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: '保存并继续' })).toBeDisabled();
  await dialog.locator('input[aria-label="Token"]').fill('ak-test-token');
  await dialog.getByRole('button', { name: '保存并继续' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByPlaceholder('询问关于这份文档的任何问题…').fill('总结');
  await page.getByRole('button', { name: '发送' }).click();
  await expect(page.locator('.chat-message.assistant .chat-text')).toContainText('这是 AI 的回答');
  await page.getByRole('button', { name: '翻译与 AI 设置' }).first().click();
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await expect(settings.locator('input[aria-label="Token"]')).toHaveAttribute('type', 'password');
  await settings.getByRole('button', { name: '显示 Token' }).click();
  await expect(settings.locator('input[aria-label="Token"]')).toHaveValue('ak-test-token');
  await expect(settings.getByPlaceholder('https://llm-api.amd.com')).toHaveValue('https://llm-api.amd.com');
});

test('choosing AI translation without a token opens the token dialog', async ({ page }) => {
  await openGuide(page);
  await page.getByRole('button', { name: '翻译全文', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '配置 AI Token' })).toBeVisible();
});
test('selecting text shows a quick action bar with copy, translate and AI', async ({ page }) => {
  await mockTranslate(page);
  await openGuide(page);
  const box = await page.locator('.textLayer:not(.pending-text-layer) span').first().boundingBox();
  await page.mouse.move(box!.x + 1, box!.y + box!.height / 2);
  await page.mouse.down(); await page.mouse.move(box!.x + box!.width - 1, box!.y + box!.height / 2, { steps: 5 }); await page.mouse.up();
  const bar = page.getByRole('toolbar', { name: '选中文字快捷操作' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: '翻译选中文字' }).click();
  await expect(page.locator('.result-card')).toContainText('机器译文');
  await expect(bar).toHaveCount(0);
});

test('AMD gateway requests use the deployment URL, subscription key header and reasoning effort', async ({ page }) => {
  let seen: { url: string; key?: string; body: Record<string, unknown> } | undefined;
  await page.route('**/llm-api.amd.com/**', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    seen = { url: route.request().url(), key: route.request().headers()['ocp-apim-subscription-key'], body: route.request().postDataJSON() };
    const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\ndata: [DONE]\n\n`;
    await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: sse });
  });
  await page.addInitScript(() => localStorage.setItem('deeppage.settings', JSON.stringify({ engine: 'machine', ai: { baseUrl: 'https://llm-api.amd.com/v1', apiKey: 'tok', model: 'gpt-4o' } })));
  await openGuide(page);
  await page.getByRole('button', { name: 'AI 对话', exact: true }).click();
  await page.getByPlaceholder('询问关于这份文档的任何问题…').fill('hi');
  await page.getByRole('button', { name: '发送' }).click();
  await expect(page.locator('.chat-message.assistant .chat-text')).toContainText('ok');
  expect(seen!.url).toBe('https://llm-api.amd.com/openai/deployments/gpt-6.1-sol/chat/completions?api-version=2024-10-21');
  expect(seen!.key).toBe('tok');
  expect(seen!.body.reasoning_effort).toBe('medium');
});
test('AI answers render Markdown: headings, lists, tables, code, math and page citations', async ({ page }) => {
  const md = '### 1.3.3 Switch\n\n- **不允许拆分数据包**\n- 轮询仲裁 【第3页】\n\n| 名称 | 值 |\n|---|---|\n| A | 1 |\n\n```c\nint x = 1;\n```\n\n行内公式 \\(a^2+b^2\\) 与 $$E=mc^2$$\n';
  await page.route(/\/v1\/chat\/completions/, async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: md } }] })}\n\ndata: [DONE]\n\n`;
    await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: sse });
  });
  await page.addInitScript(() => localStorage.setItem('deeppage.settings', JSON.stringify({ engine: 'machine', ai: { baseUrl: 'http://127.0.0.1:1420/v1', apiKey: 'k', model: 'm' } })));
  await openGuide(page);
  await page.getByRole('button', { name: 'AI 对话', exact: true }).click();
  await page.getByPlaceholder('询问关于这份文档的任何问题…').fill('总结');
  await page.getByRole('button', { name: '发送' }).click();
  const answer = page.locator('.chat-message.assistant .markdown');
  await expect(answer.locator('h3')).toHaveText('1.3.3 Switch');
  await expect(answer.locator('strong')).toHaveText('不允许拆分数据包');
  await expect(answer.locator('li')).toHaveCount(2);
  await expect(answer.locator('table td').first()).toHaveText('A');
  await expect(answer.locator('pre code')).toContainText('int x = 1;');
  await expect(answer.locator('.katex')).toHaveCount(2);
  await expect(answer.locator('.cite')).toHaveText('第 3 页');
  await expect(answer).not.toContainText('###');
});
