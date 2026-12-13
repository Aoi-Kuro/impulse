import { expect, test } from './site.mjs';

const theme = (page) => page.evaluate(() => document.documentElement.getAttribute('data-rd-theme') || 'default');

test('a theme picked in Settings stays after a reload, in light and dark', async ({ page, site }) => {
  await site.openAs('Student');
  const start = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.locator('.rd-nav-wide [data-nav="settings"]').click();
  await page.locator('.rd-theme-tile[data-theme-id="paper"]').click();
  await expect.poll(() => theme(page)).toBe('paper');
  await page.locator('[data-theme-mode="light"]').click();
  await expect(page.locator('body')).toHaveClass(/\blight\b/);
  const light = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await site.reload();
  expect(await theme(page)).toBe('paper');
  await expect(page.locator('body')).toHaveClass(/\blight\b/);
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(light);
  expect(light).not.toBe(start);
});

// The themes before the redesign (Nord, Sakura, a custom one…) are gone, but
// browsers and accounts still hold them.
test('a saved theme that no longer exists shows the course\'s own, and sync ignores it', async ({ page, site, backend }) => {
  const palette = { bg: '#112233', text: '#ffffff', accent: '#ff0000', accent2: '#00ff00' };
  await site.openAs('Student');
  await page.evaluate((palette) => {
    localStorage.setItem(STORAGE_PREFIX + '-color-theme', 'custom');
    localStorage.setItem('flux_rd_theme', 'custom');
    localStorage.setItem(STORAGE_PREFIX + '-custom-theme', JSON.stringify({ night: palette, day: palette, radius: 1.5, font: 'mono' }));
    const key = STORAGE_PREFIX + '-settings-sync';
    const meta = JSON.parse(localStorage.getItem(key));
    meta.v['customTheme.night'] = JSON.stringify(palette);
    meta.t['customTheme.night'] = [Date.now(), 'x'];
    meta.dirty['customTheme.night'] = 1;
    meta.at = 0;
    localStorage.setItem(key, JSON.stringify(meta));
  }, palette);
  const before = backend.called('sync-settings').length;
  await site.reload();
  expect(await theme(page)).toBe('default');
  expect(await page.evaluate(() => document.body.style.getPropertyValue('--bg'))).toBe('');
  await expect.poll(() => backend.called('sync-settings').length).toBeGreaterThan(before);
  await expect.poll(() => page.evaluate(() => _ssStatusText())).toBe('Synced.');
  const sent = backend.called('sync-settings').flatMap((c) => Object.keys(c.body.changes || {}));
  expect(sent.filter((code) => code.startsWith('customTheme.'))).toEqual([]);

  // The account's copy, from another device: the theme is taken, the custom one isn't.
  const changed = await page.evaluate((palette) => {
    const meta = _ssReadMeta();
    const t = Date.now() + 5000;
    const changed = _ssMergeServer(meta, {
      'theme.color': { v: 'chalk', t, d: 'other' },
      'customTheme.day': { v: palette, t, d: 'other' },
    });
    _ssWriteMeta(meta);
    _ssApplyToPage(changed);
    return changed;
  }, palette);
  expect(changed).toEqual(['theme.color']);
  expect(await theme(page)).toBe('chalk');
});
