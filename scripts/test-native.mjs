import { chromium, expect } from '@playwright/test';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { PDFDocument, StandardFonts } from 'pdf-lib';

async function assertPainted(page, selector) {
  await expect.poll(() => page.locator(`${selector} .page-raster > canvas`).evaluateAll(nodes => {
    if (nodes.length !== 1) return false;
    const canvas = nodes[0];
    if (!canvas.width || !canvas.height) return false;
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let ink = 0;
    for (let i = 0; i < data.length; i += 128) if (data[i + 3] && data[i] + data[i + 1] + data[i + 2] < 500) ink++;
    return ink > 20;
  }), { timeout: 30000 }).toBe(true);
}

let browser, gateway;
try {
  const deadline = Date.now() + 20000;
  while (!browser) {
    try { browser = await chromium.connectOverCDP(process.env.DEEPPAGE_CDP_URL || 'http://127.0.0.1:9223', { timeout: 3000 }); }
    catch (error) { if (Date.now() > deadline) throw error; await new Promise(resolve => setTimeout(resolve, 500)); }
  }
  const context = browser.contexts()[0];
  const page = context.pages().find(page => !page.url().startsWith('devtools:')) || await context.waitForEvent('page');
  await page.waitForURL(url => url.href !== 'about:blank', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await expect(page.locator('.app')).toBeVisible({ timeout: 30000 });
  assert(await page.evaluate(() => !!window.__TAURI_INTERNALS__), 'Must test a real Tauri WebView');
  assert(await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:window|is_maximized', { label: 'main' })), 'The app must start maximized');
  await expect(page.getByRole('combobox', { name: 'Zoom level' })).toHaveValue('width');
  await expect(page.locator('.statusbar')).toHaveCount(0);
  await expect(page.locator('.pdf-sheet[data-page="1"] .textLayer:not(.pending-text-layer)')).toContainText('你好，深页阅读器', { timeout: 30000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.screenshot({ path: 'artifacts/native-chinese.png' });
  await page.getByRole('button', { name: 'Document information', exact: true }).click();
  await expect(page.locator('.info-panel')).toContainText(path.resolve('tests/fixtures/chinese.pdf'));
  // The second process must hand the new file to the first instance and exit.
  await new Promise((resolve, reject) => execFile(path.resolve('src-tauri/target/release/deeppage.exe'), [path.resolve('public/guide.pdf')], { windowsHide: true }, error => error ? reject(error) : resolve()));
  await expect(page.getByRole('tab', { name: 'guide.pdf', exact: true })).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.pdf-sheet[data-page="1"] .textLayer:not(.pending-text-layer)')).toContainText('A little space.');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.screenshot({ path: 'artifacts/native-reader.png' });
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Close guide.pdf', exact: true }).click();
  await page.locator('.recent-document').filter({ hasText: 'guide.pdf' }).click();
  await expect(page.locator('.pdf-sheet[data-page="1"] .textLayer:not(.pending-text-layer)')).toContainText('A little space.');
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
  const machineText = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('machine_translate', { requestId: crypto.randomUUID(), text: 'Good morning' }));
  assert(/[\u3400-\u9fff]/.test(machineText), 'Live native machine translation must return Chinese');
  console.log(`PASS: live native machine translation: Good morning -> ${machineText}`);
  // Use an isolated fake gateway so native translation is tested without real tokens or external requests.
  gateway = createServer(async (request, response) => {
    try {
      const chunks = []; for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const ids = [...String(body.messages.at(-1).content).matchAll(/\[\[(\d+)\]\]/g)].map(match => match[1]);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message: { content: ids.map(id => '[[' + id + ']] 原生翻译测试 ' + id).join('\n\n') } }] }));
    } catch { response.writeHead(400); response.end(); }
  });
  await new Promise(resolve => gateway.listen(0, '127.0.0.1', resolve));
  const gatewayUrl = 'http://127.0.0.1:' + gateway.address().port + '/v1';
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.getByLabel('API endpoint', { exact: true }).fill(gatewayUrl);
  await settings.getByLabel('Token', { exact: true }).fill('test-only');
  await settings.getByLabel('Model', { exact: true }).fill('test-model');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Translate document', exact: true }).click();
  await expect(page.locator('.tsheet[data-tpage="1"] .tbox').first()).toContainText('原生翻译测试');
  for (const zoom of ['0.75', 'width', 'page', 'width']) {
    await page.getByRole('button', { name: 'Toggle navigation' }).click();
    await page.getByRole('combobox', { name: 'Zoom level' }).selectOption(zoom);
    await expect.poll(() => page.locator('.pdf-sheet[data-page="1"] .page-raster > canvas').evaluate(canvas => canvas.width > 0 && canvas.height > 0)).toBe(true);
    await expect.poll(() => page.locator('.tsheet[data-tpage="1"] .page-raster > canvas').evaluate(canvas => canvas.width > 0 && canvas.height > 0)).toBe(true);
    await expect(page.locator('.tsheet[data-tpage="1"] .tbox').first()).toBeVisible();
  }
  await page.screenshot({ path: 'artifacts/native-translation.png' });
  const edge = await page.getByRole('separator', { name: 'Resize sidebar' }).boundingBox();
  const sidebarWidth = await page.locator('.document-sidebar').evaluate(element => element.clientWidth);
  await page.mouse.move(edge.x + 3, edge.y + 200); await page.mouse.down();
  await page.mouse.move(edge.x + 80, edge.y + 200, { steps: 10 }); await page.mouse.up();
  await expect.poll(() => page.locator('.document-sidebar').evaluate(element => element.clientWidth)).toBeGreaterThan(sidebarWidth + 50);
  const originalWidth = await page.locator('[data-page="1"]').evaluate(element => element.clientWidth);
  const area = await page.locator('.reader-scroll').boundingBox();
  await page.mouse.move(area.x + 150, area.y + 200);
  await page.keyboard.down('Control'); await page.mouse.wheel(0, -100); await page.keyboard.up('Control');
  await expect.poll(() => page.locator('[data-page="1"]').evaluate(element => element.clientWidth)).toBeGreaterThan(originalWidth);
  const font = await page.locator('.outline-item').first().evaluate(element => parseFloat(getComputedStyle(element).fontSize));
  const navigation = await page.locator('.sidebar-content').boundingBox();
  await page.mouse.move(navigation.x + 60, navigation.y + 100);
  await page.keyboard.down('Control'); await page.mouse.wheel(0, -100); await page.keyboard.up('Control');
  await expect.poll(() => page.locator('.outline-item').first().evaluate(element => parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThan(font);
  await expect.poll(() => page.locator('.tsheet[data-tpage="1"] .page-raster > canvas').evaluate(canvas => canvas.width > 0 && canvas.height > 0)).toBe(true);
  console.log('PASS: native WebView PDF rendering, Chinese CMaps, startup arguments, single-instance forwarding, recent path reopen, binary IPC and file-type validation.');
  console.log('PASS: maximized startup, fit-width default, compact layout and native AI translation through navigation collapse and zoom changes.');
  console.log('PASS: native sidebar edge resizing and separate Ctrl+wheel zoom for PDF and outline.');
  const pdf = await PDFDocument.create();
  const fontFace = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 426; i++) {
    const sheet = pdf.addPage(i % 13 ? [595, 842] : [842, 595]);
    for (let row = 0; row < 20; row++) sheet.drawText(`Technical page ${i}, section ${row + 1}: rendering content.`, { x: 40, y: sheet.getHeight() - 50 - row * 20, font: fontFace, size: 12 });
  }
  const fixture = path.resolve('artifacts/native-426.pdf');
  await writeFile(fixture, await pdf.save());
  await new Promise((resolve, reject) => execFile(path.resolve('src-tauri/target/release/deeppage.exe'), [fixture], { windowsHide: true }, error => error ? reject(error) : resolve()));
  const number = page.getByRole('textbox', { name: 'Page number' });
  await expect(page.getByRole('tab', { name: 'native-426.pdf', exact: true })).toBeVisible({ timeout: 30000 });
  await number.fill('151'); await number.press('Enter');
  if (!await page.locator('.translate-pane').count()) await page.getByRole('button', { name: 'Translate document', exact: true }).click();
  await assertPainted(page, '[data-page="151"]'); await assertPainted(page, '[data-tpage="151"]');
  for (let i = 0; i < 12; i++) {
    await page.getByRole('combobox', { name: 'Zoom level' }).selectOption(i % 2 ? '1' : '1.25');
    await page.getByRole('button', { name: 'Toggle navigation' }).click();
  }
  await expect(number).toHaveValue('151');
  await assertPainted(page, '[data-page="151"]'); await assertPainted(page, '[data-tpage="151"]');
  await page.locator('[data-page="151"] .page-raster > canvas').evaluate(canvas => { canvas.width = 0; canvas.dispatchEvent(new Event('contextlost', { cancelable: true })); });
  await assertPainted(page, '[data-page="151"]');
  await page.locator('[data-tpage="151"] .page-raster > canvas').evaluate(canvas => { canvas.width = 0; });
  await assertPainted(page, '[data-tpage="151"]');
  await expect(page.locator('[data-tpage="151"] .tbox').first()).toBeVisible({ timeout: 30000 });
  await page.screenshot({ path: 'artifacts/native-page-151-recovered.png' });
  console.log('PASS: native 426-page PDF at page 151, repeated zoom/sidebar collapse, both original and translated pixels, and automatic lost-canvas recovery.');
} finally { await browser?.close(); if (gateway) await new Promise(resolve => { gateway.close(resolve); gateway.closeAllConnections(); }); }
