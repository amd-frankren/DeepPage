import { chromium, expect } from '@playwright/test';
import { execFile } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';

let browser;
try {
  const deadline = Date.now() + 20000;
  while (!browser) {
    try { browser = await chromium.connectOverCDP('http://127.0.0.1:9223', { timeout: 3000 }); }
    catch (error) { if (Date.now() > deadline) throw error; await new Promise(resolve => setTimeout(resolve, 500)); }
  }
  const context = browser.contexts()[0];
  const page = context.pages().find(page => !page.url().startsWith('devtools:')) || await context.waitForEvent('page');
  await page.waitForLoadState('domcontentloaded');
  assert(await page.evaluate(() => !!window.__TAURI_INTERNALS__), 'Must test a real Tauri WebView');
  await expect(page.locator('.pdf-sheet[data-page="1"] .textLayer')).toContainText('你好，深页阅读器', { timeout: 30000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.screenshot({ path: 'artifacts/native-chinese.png' });
  await page.getByRole('button', { name: '文档信息', exact: true }).click();
  await expect(page.locator('.info-panel')).toContainText(path.resolve('tests/fixtures/chinese.pdf'));
  // The second process must hand the new file to the first instance and exit.
  await new Promise((resolve, reject) => execFile(path.resolve('src-tauri/target/release/deeppage.exe'), [path.resolve('public/guide.pdf')], { windowsHide: true }, error => error ? reject(error) : resolve()));
  await expect(page.getByRole('tab', { name: 'guide.pdf', exact: true })).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.pdf-sheet[data-page="1"] .textLayer')).toContainText('A little space.');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.screenshot({ path: 'artifacts/native-reader.png' });
  await page.getByRole('tab', { name: '首页', exact: true }).click();
  await page.getByRole('button', { name: '关闭 guide.pdf', exact: true }).click();
  await page.locator('.recent-document').filter({ hasText: 'guide.pdf' }).click();
  await expect(page.locator('.pdf-sheet[data-page="1"] .textLayer')).toContainText('A little space.');
  // Exercise the real binary IPC response and the file-type guard.
  const bytes = await page.evaluate(async file => {
    const data = await window.__TAURI_INTERNALS__.invoke('read_pdf', { path: file });
    return { length: data.byteLength, signature: new TextDecoder().decode(new Uint8Array(data).slice(0, 5)) };
  }, path.resolve('public/guide.pdf'));
  assert.equal(bytes.signature, '%PDF-'); assert(bytes.length > 1000);
  const rejected = await page.evaluate(async file => {
    try { await window.__TAURI_INTERNALS__.invoke('read_pdf', { path: file }); return false; }
    catch { return true; }
  }, path.resolve('README.md'));
  assert(rejected, 'Native reader must reject non-PDF files');
  console.log('PASS: native WebView PDF rendering, Chinese CMaps, startup arguments, single-instance forwarding, recent path reopen, binary IPC and file-type validation.');
} finally { await browser?.close(); }
