import { defineConfig } from '@playwright/test';
import { COURSES, ROOT } from './pages.mjs';

// Every test runs for every course, each on its own server (serve.py).
// One course: npx playwright test --project=phys161
const PORTS = Object.fromEntries(COURSES.map((course, i) => [course, 8461 + i]));
const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

export default defineConfig({
  testDir: './browser',
  outputDir: './test-results',
  timeout: 30_000,
  expect: { timeout: 8_000 },
  globalTimeout: process.env.CI ? 12 * 60_000 : 4.5 * 60_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  // On GitHub each failure is also shown by name on the commit's page.
  reporter: process.env.GITHUB_ACTIONS ? [['list'], ['github']] : 'list',
  projects: COURSES.map((course) => ({ name: course, use: { baseURL: `http://127.0.0.1:${PORTS[course]}` } })),
  use: {
    // Browsers already installed: Edge on Windows, Chrome on GitHub's machines.
    channel: process.env.CHECKS_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome'),
    // A second lock after browser/backend.mjs: no address but this computer
    // resolves, so not even a service worker can reach the live database.
    launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] },
    viewport: { width: 1486, height: 744 },
    serviceWorkers: 'block', // an old worker could answer instead of the files on disk
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: COURSES.map((course) => ({
    command: `${python} serve.py ${course} --port ${PORTS[course]}`,
    cwd: ROOT,
    url: `http://127.0.0.1:${PORTS[course]}/site-version.json`,
    reuseExistingServer: false,
    timeout: 15_000,
  })),
});
