import { expect, test } from './site.mjs';

test('every top bar link opens its screen, one at a time', async ({ page, site }) => {
  await site.openAs('Student');
  const open = () => page.evaluate(() => ['forumScreen', 'statsScreen', 'manualScreen', 'settingsScreen']
    .filter((id) => document.getElementById(id).classList.contains('visible')));
  for (const name of ['stats', 'manual', 'settings', 'forum']) {
    await page.locator(`.rd-nav-wide [data-nav="${name}"]`).click();
    await expect.poll(open).toEqual([`${name}Screen`]);
  }
});

test('on a phone, Home fits the screen and an exam starts', async ({ page, site }) => {
  await page.setViewportSize({ width: 375, height: 720 });
  await site.openAs('Student');
  // Inter itself, or the widths below mean nothing (browser/backend.mjs).
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => [...document.fonts].some((f) => /Inter/.test(f.family) && f.status === 'loaded'))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await site.startExam();
  await expect(page.locator('#card-0')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('the solution editor opens', async ({ page, backend }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.stack));
  await page.goto('/editor/');
  await expect.poll(() => page.evaluate(() => typeof SolutionStore)).toBe('object');
  await expect(page.getByText('Enter your access key')).toBeVisible();
  expect(errors).toEqual([]);
  expect(backend.called('post-message')).toEqual([]);
});
