import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem('deeppage.language', JSON.stringify('zh-CN'))); });
import path from 'node:path';
import { mkdirSync } from 'node:fs';

test('real PDF: render, search, outline, navigation, zoom and rotation', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: '先看看阅读指南' }).click();
  const sheet = page.locator('.pdf-sheet[data-page="1"]');
  await expect(sheet.locator('.textLayer:not(.pending-text-layer)')).toContainText('A little space.');
  await expect(sheet.locator('.page-placeholder')).toHaveCount(0);
  expect(await sheet.locator('canvas').evaluate((node: HTMLCanvasElement) => node.width)).toBeGreaterThan(300);
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '当前页码' })).toHaveValue('2');
  await expect(page.locator('.pdf-sheet[data-page="2"] .textLayer:not(.pending-text-layer)')).toContainText('reading rhythm.');
  await page.getByRole('button', { name: '文档目录', exact: true }).click();
  await page.getByRole('button', { name: 'Your files stay yours' }).click();
  await expect(page.getByRole('textbox', { name: '当前页码' })).toHaveValue('4');
  await page.keyboard.press('Control+f');
  await expect(page.getByRole('textbox', { name: '搜索关键词' })).toBeFocused();
  await page.getByRole('textbox', { name: '搜索关键词' }).fill('DeepPage');
  await expect(page.locator('.search-summary')).toContainText('找到');
  await expect(page.locator('.search-result')).toHaveCount(4);
  await page.locator('.search-result').first().click();
  await expect(sheet.locator('.search-hit').first()).toBeVisible();
  await page.getByRole('combobox', { name: '缩放比例' }).selectOption('1.25');
  await expect(page.getByRole('combobox', { name: '缩放比例' })).toHaveValue('1.25');
  await page.getByRole('button', { name: '旋转页面', exact: true }).click();
  await expect.poll(() => sheet.evaluate(node => node.clientWidth > node.clientHeight)).toBe(true);
  await expect(sheet.locator('.page-placeholder')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('local upload, tabs, theme and reading progress survive reopen', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('选择 PDF 文件').setInputFiles(path.resolve('public/guide.pdf'));
  await expect(page.locator('.pdf-sheet[data-page="1"] .textLayer:not(.pending-text-layer)')).toContainText('DeepPage');
  await page.getByRole('textbox', { name: '当前页码' }).fill('3');
  await page.getByRole('textbox', { name: '当前页码' }).press('Enter');
  await expect(page.getByRole('textbox', { name: '当前页码' })).toHaveValue('3');
  await page.getByRole('tab', { name: '首页', exact: true }).click();
  await page.getByRole('button', { name: '阅读指南', exact: true }).click();
  await expect(page.getByRole('tab')).toHaveCount(3);
  await page.getByRole('tab', { name: 'guide.pdf', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '当前页码' })).toHaveValue('3');
  await page.keyboard.press('Control+w');
  await page.getByRole('tab', { name: '首页', exact: true }).click();
  await expect(page.locator('.recent-row').filter({ hasText: 'guide.pdf' })).toContainText('第 3 / 4 页');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('combobox', { name: '外观' }).selectOption('dark');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByLabel('选择 PDF 文件').setInputFiles(path.resolve('public/guide.pdf'));
  await expect(page.getByRole('textbox', { name: '当前页码' })).toHaveValue('3');
  await expect(page.locator('.pdf-sheet[data-page="3"] .textLayer:not(.pending-text-layer)')).toContainText('More reading.');
});

test('invalid PDF reports an error, then a valid file still opens', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('选择 PDF 文件').setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF document') });
  await expect(page.getByRole('alert')).toContainText('无法打开文档');
  await expect(page.locator('.loading-indicator')).toHaveCount(0);
  await page.getByRole('button', { name: '先看看阅读指南' }).click();
  await expect(page.locator('.pdf-sheet[data-page="1"] .textLayer:not(.pending-text-layer)')).toContainText('A little space.');
});

test('page bounds, search empty state, and native-sized screenshots', async ({ page }) => {
  mkdirSync('artifacts', { recursive: true });
  await page.goto('/');
  await page.screenshot({ path: 'artifacts/home.png' });
  await page.getByRole('button', { name: '先看看阅读指南' }).click();
  await expect(page.locator('.pdf-sheet[data-page="1"] .textLayer:not(.pending-text-layer)')).toContainText('A deeper thought.');
  const pageInput = page.getByRole('textbox', { name: '当前页码' });
  await pageInput.fill('999'); await pageInput.press('Enter');
  await expect(pageInput).toHaveValue('4');
  await pageInput.fill('0'); await pageInput.press('Enter');
  await expect(pageInput).toHaveValue('1');
  await page.keyboard.press('Control+f');
  await page.getByRole('textbox', { name: '搜索关键词' }).fill('missing-text-12345');
  await expect(page.getByText('没有找到匹配内容', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '清空搜索' }).click();
  await page.getByRole('button', { name: '缩略图', exact: true }).click();
  await page.screenshot({ path: 'artifacts/reader.png' });
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('combobox', { name: '外观' }).selectOption('dark');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.screenshot({ path: 'artifacts/reader-dark.png' });
});

test('Chinese text, offline CMaps, different page sizes and distant page rendering', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('选择 PDF 文件').setInputFiles(path.resolve('tests/fixtures/chinese.pdf'));
  await expect(page.locator('.pdf-sheet[data-page="1"] .textLayer:not(.pending-text-layer)')).toContainText('你好，深页阅读器');
  await expect(page.locator('.pdf-sheet[data-page="1"] .page-placeholder')).toHaveCount(0);
  await page.keyboard.press('Control+f');
  await page.getByRole('textbox', { name: '搜索关键词' }).fill('中文');
  await expect(page.locator('.search-summary')).toContainText('找到');
  await expect(page.locator('.search-result')).toHaveCount(1);
  const number = page.getByRole('textbox', { name: '当前页码' });
  await number.fill('2'); await number.press('Enter');
  await expect(page.locator('.pdf-sheet[data-page="2"] .textLayer:not(.pending-text-layer)')).toContainText('A landscape page');
  await expect.poll(() => page.locator('.pdf-sheet[data-page="2"]').evaluate(node => node.clientWidth > node.clientHeight)).toBe(true);
  await number.fill('20'); await number.press('Enter');
  await expect(page.locator('.pdf-sheet[data-page="20"] .textLayer:not(.pending-text-layer)')).toContainText('page 20');
  await expect(page.locator('.pdf-sheet[data-page="1"] .page-placeholder')).toHaveCount(1);
  expect(await page.locator('.pdf-sheet .page-raster > canvas').evaluateAll(nodes => nodes.filter(node => (node as HTMLCanvasElement).width > 0).length)).toBeLessThan(8);
});

test('password prompt handles wrong password, success and cancellation', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('选择 PDF 文件').setInputFiles(path.resolve('tests/fixtures/password.pdf'));
  await expect(page.getByText('这份文档需要密码', { exact: true })).toBeVisible();
  await page.getByLabel('文档密码').fill('wrong');
  await page.getByRole('button', { name: '解锁文档', exact: true }).click();
  await expect(page.getByText('密码不正确，请重新输入。', { exact: true })).toBeVisible();
  await page.getByLabel('文档密码').fill('deeppage-test');
  await page.getByRole('button', { name: '解锁文档', exact: true }).click();
  await expect(page.locator('.pdf-sheet[data-page="1"] .textLayer:not(.pending-text-layer)')).toContainText('A little space.');
  await page.keyboard.press('Control+w');
  await page.getByLabel('选择 PDF 文件').setInputFiles(path.resolve('tests/fixtures/password.pdf'));
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.locator('.password-modal')).toHaveCount(0);
  await expect(page.locator('.loading-indicator')).toHaveCount(0);
  await page.getByRole('button', { name: '阅读指南', exact: true }).click();
  await expect(page.locator('.pdf-sheet[data-page="1"] .textLayer:not(.pending-text-layer)')).toContainText('A little space.');
});
