import { test, expect, type Page } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { publish } from '../scripts/package-local.mjs';

async function nativeMock(page: Page, enabled = true) {
  await page.addInitScript(({ enabled }) => {
    const state = { config: { enabled, directory: 'C:\\LocalUpdates' }, checks: 0, installs: [] as string[] };
    Object.assign(window, { updateTest: state, isTauri: true, __TAURI_INTERNALS__: {
      invoke: async (command: string, args: any) => {
        if (command === 'local_update_config') return state.config;
        if (command === 'save_local_update_config') { state.config = args.config; return state.config; }
        if (command === 'local_update_status') { state.checks++; return { config: state.config, currentVersion: '0.5.0', currentBuild: { id: 'old', timestamp: 10 }, available: { version: '0.5.0', build: { id: 'new-build', timestamp: 20 } } }; }
        if (command === 'install_local_update') { state.installs.push(args.expectedBuild); throw new Error('checksum mismatch'); }
        if (command === 'choose_update_directory') return 'C:\\AnotherFolder';
        if (command === 'startup_files') return [];
        if (command === 'plugin:event|listen') return 1;
        if (command === 'plugin:event|unlisten' || command === 'plugin:window|set_title') return;
        throw new Error(`Unexpected native command: ${command}`);
      }, transformCallback: () => 1, metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    } });
  }, { enabled });
}
test('automatic check prompts for same-version rebuild, Later dismisses it, and manual check can show it again', async ({ page }) => {
  await nativeMock(page); await page.clock.install(); await page.goto('/');
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
  await page.clock.fastForward(4000);
  const notice = page.locator('.local-update-notice');
  await expect(notice).toContainText('Local update available');
  await notice.getByRole('button', { name: 'Later', exact: true }).click();
  await page.clock.fastForward(60000); await expect(notice).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Check for updates', exact: true }).click();
  await expect(notice).toBeVisible();
  await page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('button', { name: 'Cancel', exact: true }).click();
  await notice.getByRole('button', { name: 'Install update and exit', exact: true }).click();
  await expect(notice.getByRole('alert')).toContainText('checksum mismatch');
  expect(await page.evaluate(() => (window as any).updateTest.installs)).toEqual(['new-build']);
});
test('disabled automatic checks remain idle, directory edits must be saved and manual checking still works', async ({ page }) => {
  await nativeMock(page, false); await page.clock.install(); await page.goto('/');
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
  await page.clock.fastForward(125000);
  expect(await page.evaluate(() => (window as any).updateTest.checks)).toBe(0);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const folder = page.getByLabel('Local update folder', { exact: true });
  await folder.fill('C:\\OtherFolder');
  await expect(page.getByRole('button', { name: 'Check for updates', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Save update settings' }).click();
  await page.getByRole('button', { name: 'Check for updates', exact: true }).click();
  await expect(page.locator('.local-update-settings')).toContainText('Local update available');
  await expect(page.locator('.local-update-notice')).toHaveCount(0);
});
test('publishing writes an intact installer before its manifest, replaces the feed, and rejects stale installers', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'deeppage-publish-'));
  const bundle = path.join(root, 'src-tauri/target/release/bundle/nsis'); await mkdir(bundle, { recursive: true });
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '0.5.0' }));
  await writeFile(path.join(root, 'src-tauri/build-info.json'), JSON.stringify({ id: 'a'.repeat(64), timestamp: Date.now() - 5000 }));
  const bytes = Buffer.from('test installer'), source = path.join(bundle, 'DeepPage_0.5.0_x64-setup.exe'); await writeFile(source, bytes);
  const feed = path.join(root, 'feed'); await publish(root, feed); const manifest = await publish(root, feed);
  expect(JSON.parse(await readFile(path.join(feed, 'latest.json'), 'utf8'))).toEqual(manifest);
  expect(manifest.sha256).toBe(createHash('sha256').update(await readFile(path.join(feed, manifest.installer))).digest('hex'));
  await writeFile(path.join(root, 'src-tauri/build-info.json'), JSON.stringify({ id: 'b'.repeat(64), timestamp: (await stat(source)).mtimeMs + 60000 }));
  await expect(publish(root, feed)).rejects.toThrow('predates');
  expect(JSON.parse(await readFile(path.join(feed, 'latest.json'), 'utf8'))).toEqual(manifest);
});
