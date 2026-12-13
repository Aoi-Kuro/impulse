import { defineConfig } from '@playwright/test';

const PORT = 8461;

export default defineConfig({
  testDir: './browser',
  outputDir: './test-results',
  timeout: 30_000,
  expect: { timeout: 8_000 },
  globalTimeout: process.env.CI ? 8 * 60_000 : 4 * 60_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  // On GitHub each failure is also shown by name on the commit's page.
  reporter: process.env.GITHUB_ACTIONS ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    // Browsers already installed: Edge on Windows, Chrome on GitHub's machines.
    channel: process.env.CHECKS_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome'),
    viewport: { width: 1486, height: 744 },
    serviceWorkers: 'block', // an old worker could answer instead of the files on disk
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `node server.mjs ${PORT}`,
    url: `http://127.0.0.1:${PORT}/site-version.json`,
    reuseExistingServer: false,
    timeout: 15_000,
  },
});
