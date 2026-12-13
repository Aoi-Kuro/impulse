// What every browser test starts from: the site with the stand-in database,
// and a failure if anything on the page threw.
import { test as base, expect } from '@playwright/test';
import { Backend } from './backend.mjs';

export { expect };

export const test = base.extend({
  backend: async ({ context, baseURL }, use) => {
    const backend = new Backend();
    await backend.install(context, baseURL);
    await use(backend);
    expect(backend.unknown, 'requests the stand-in database has no answer for (browser/backend.mjs)').toEqual([]);
  },
  site: async ({ page, backend }, use) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.stack || String(e)));
    await use(new Site(page, backend));
    expect(errors, 'uncaught errors on the page').toEqual([]);
  },
});

class Site {
  constructor(page, backend) { this.page = page; this.backend = backend; }

  async open(address = '/') {
    await this.page.goto(address);
    await this.ready();
  }

  async reload() {
    await this.page.reload();
    await this.ready();
  }

  // Every script has loaded, the late ones (js/forum/forum-screen.js…) too.
  ready() { return this.page.waitForFunction(() => window.tier2Loaded === true); }

  // Opens the site already logged in, as a returning student.
  async openAs(nickname, address = '/') {
    this.backend.accounts.set(nickname, '13579');
    this.backend.nickname = nickname;
    await this.page.goto('/site-version.json');
    const prefix = await this.page.evaluate(async () => {
      const course = /<head data-course="(\w+)"/.exec(await (await fetch('/index.html')).text())[1];
      return new RegExp(`${course}: \\{\\s*storagePrefix: '(\\w+)'`).exec(await (await fetch('/js/core/course-config.js')).text())[1];
    });
    await this.page.evaluate(([p, name]) => {
      localStorage.setItem(p + '_forum_nickname', name);
      localStorage.setItem(p + '_forum_pin', '13579');
    }, [prefix, nickname]);
    await this.open(address);
  }

  // Home > Practice exam > Start.
  async startExam() {
    await this.page.locator('.home-start-btn').click();
    await this.page.locator('#examSetup').getByRole('button', { name: 'Start', exact: true }).click();
  }

  // A screen from the top bar: 'forum', 'stats', 'manual' or 'settings'.
  async go(name) {
    await this.page.locator(`.rd-nav-wide [data-nav="${name}"]`).click();
    await expect(this.page.locator(`#${name}Screen`)).toHaveClass(/\bvisible\b/);
  }

  // The answers the site itself would show as correct, for the problems on screen.
  correctAnswers() { return this.page.evaluate(() => quiz.map((p) => expectedAnswerText(p))); }

  attempts() { return this.page.evaluate(() => loadStats()); }
}
