import fs from 'node:fs/promises';
import { expect, test } from './site.mjs';

const row = (page, key) => page.locator(`#settingsBody [data-row-key="${key}"]`);
const tab = (page, name) => page.locator('#settingsTabs').getByRole('button', { name }).click();
const setting = (page, tabId, key) => page.evaluate(([t, k]) => getSetting(t, k), [tabId, key]);

test('every section opens with its rows', async ({ page, site }) => {
  await site.openAs('Student');
  await site.go('settings');
  for (const [name, key] of [['Display', 'themeMode'], ['Notifications', 'goSilent'], ['Study', 'redrawnFigures'], ['Sync & Storage', 'backup']]) {
    await tab(page, name);
    await expect(row(page, key)).toBeVisible();
  }
});

test('a switch stays after a reload and reaches the account', async ({ page, site, backend }) => {
  await site.openAs('Student');
  await site.go('settings');
  await expect(page.locator('html')).not.toHaveClass(/\bsettings-hide-splashes\b/);
  await row(page, 'showSplashes').locator('.settings-switch').click();
  await expect(page.locator('html')).toHaveClass(/\bsettings-hide-splashes\b/);
  await expect.poll(() => backend.settings.data['display.showSplashes']?.v).toBe(false);

  await site.reload();
  await expect(page.locator('html')).toHaveClass(/\bsettings-hide-splashes\b/);
  expect(await setting(page, 'display', 'showSplashes')).toBe(false);
});

test('a change made on another device arrives, and a newer one here wins', async ({ page, site, backend }) => {
  backend.settings = { rev: 5, data: { 'display.showSplashes': { v: false, t: Date.now() - 60_000, d: 'other' } } };
  await site.openAs('Student');
  await expect.poll(() => setting(page, 'display', 'showSplashes')).toBe(false);

  await site.go('settings');
  await row(page, 'showSplashes').locator('.settings-switch').click();
  await expect.poll(() => backend.settings.data['display.showSplashes'].v).toBe(true);
  await site.reload();
  expect(await setting(page, 'display', 'showSplashes')).toBe(true);
});

test('the search finds a setting by a word in its name', async ({ page, site }) => {
  await site.openAs('Student');
  await site.go('settings');
  await page.locator('#settingsSideSearch').fill('backup');
  await expect(page.locator('#settingsSearchResults')).toContainText('Export settings');
  await page.locator('#settingsSideSearch').fill('qzxqzx');
  await expect(page.locator('#settingsSearchResults')).not.toContainText('Export settings');
});

test('an exported backup brings the settings back', async ({ page, site }, info) => {
  await site.openAs('Student');
  await page.evaluate(() => setSetting('display', 'showSplashes', false));
  await site.go('settings');
  await tab(page, 'Sync & Storage');
  const download = page.waitForEvent('download');
  await page.getByText('Export settings').click();
  const file = info.outputPath('backup.json');
  await (await download).saveAs(file);
  expect(JSON.parse(await fs.readFile(file, 'utf8')).settings['display.showSplashes']).toBe(false);

  await page.evaluate(() => setSetting('display', 'showSplashes', true));
  page.on('dialog', (d) => d.accept());
  const reloaded = page.waitForEvent('load');
  await page.locator('#settingsImportFileInput').setInputFiles(file);
  await reloaded;
  await site.ready();
  expect(await setting(page, 'display', 'showSplashes')).toBe(false);
});
