import { expect, test } from './site.mjs';

test('sent by the old address: "We moved" once, with the new address to copy', async ({ page, site, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await site.open('/?moved=1#entire/2');
  const dialog = page.locator('#movedBackdrop');
  await expect(dialog).toHaveClass(/\bvisible\b/);
  await expect(page.locator('.moved-to')).toHaveText(/^(impulsus|lumenus)\.pages\.dev$/);
  await expect(page.locator('#movedFrom')).toHaveText(/^phys16[12]\.netlify\.app$/);
  // The mark is gone, the rest of the link works.
  expect(new URL(page.url()).search).toBe('');
  await expect(page.locator('#landingScreen')).toHaveAttribute('data-view', 'entire');

  await page.locator('#movedCopyBtn').click();
  await expect(page.locator('#movedCopyLabel')).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^https:\/\/(impulsus|lumenus)\.pages\.dev\/$/);
  await expect(page.locator('#movedCopyLabel')).toHaveText('Copy');

  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  await site.reload();
  await page.waitForTimeout(800);
  await expect(dialog).toBeHidden();
});

test('"We moved": Esc closes it, other marks in the address stay, others never see it', async ({ page, site, backend }) => {
  backend.addSolution('q1_P1', { solution: 'Still here.' });
  await site.open('/?solution=q1_P1&moved=1');
  await expect(page.locator('#movedBackdrop')).toBeVisible();
  await expect(page.locator('#solutionBody')).toContainText('Still here.');
  await page.keyboard.press('Escape');
  await expect(page.locator('#movedBackdrop')).toBeHidden();
  await expect(page.locator('#solutionBody')).toBeVisible();

  await site.open('/');
  await page.waitForTimeout(800);
  await expect(page.locator('#movedBackdrop')).toBeHidden();
});
