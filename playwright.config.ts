import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  timeout: 45000,
  use: { baseURL: 'http://127.0.0.1:1420', channel: 'msedge', headless: true, viewport: { width: 1380, height: 900 }, trace: 'retain-on-failure' },
  webServer: { command: 'npm run preview -- --port 1420 --strictPort', url: 'http://127.0.0.1:1420', reuseExistingServer: !process.env.CI },
});
