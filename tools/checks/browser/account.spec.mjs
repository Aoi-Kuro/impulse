import { expect, test } from './site.mjs';

test('a new student makes an account on the way to the first exam', async ({ page, site }) => {
  await site.open();
  await site.startExam();
  await page.getByRole('button', { name: 'I’m new' }).click();
  await page.locator('#forumClaimNicknameInput').fill('New_Student');
  await page.locator('#forumClaimModalSubmit').click();

  await expect(page.locator('#forumPinModalDisplay')).toHaveAttribute('data-pin', '24680');
  await page.getByRole('button', { name: 'I’ve saved it' }).click();

  await expect(page.locator('#card-0')).toBeVisible(); // the exam they asked for
  await site.reload();
  expect(await page.evaluate(() => [getForumNickname(), getForumPin()])).toEqual(['New_Student', '24680']);
});

test('logging in: a wrong PIN is refused, the right one works', async ({ page, site, backend }) => {
  backend.accounts.set('Returning', '13579');
  await site.open();
  await page.locator('#topLoginBtn').click();
  await page.getByRole('button', { name: 'I have an account' }).click();
  await page.locator('#forumClaimNicknameInput').fill('Returning');
  await page.locator('#forumClaimPinInput').fill('11111');
  await page.locator('#forumClaimModalSubmit').click();
  await expect(page.locator('#forumClaimModalStatus')).toHaveText('Incorrect PIN.');
  expect(await page.evaluate(() => getForumNickname())).toBe('');

  await page.locator('#forumClaimPinInput').fill('13579');
  await page.locator('#forumClaimModalSubmit').click();
  await expect.poll(() => page.evaluate(() => getForumNickname())).toBe('Returning');
  await expect(page.locator('#topLoginBtn')).toBeHidden();
});

test('a new student who picks a taken nickname is asked for its PIN', async ({ page, site, backend }) => {
  backend.accounts.set('Taken_Name', '13579');
  await site.open();
  await page.locator('#topLoginBtn').click();
  await page.getByRole('button', { name: 'I’m new' }).click();
  await page.locator('#forumClaimNicknameInput').fill('Taken_Name');
  await page.locator('#forumClaimModalSubmit').click();
  await expect(page.locator('#forumClaimModalTitle')).toHaveText('That name is taken');
  await expect(page.locator('#forumClaimPinInput')).toBeVisible();
  expect(await page.evaluate(() => getForumNickname())).toBe('');
});

test('the account menu: the PIN, a new nickname, and signing out', async ({ page, site, backend }) => {
  backend.accounts.set('Taken_Name', '11111');
  backend.addMessage('Student', 'Written before the change');
  await site.openAs('Student');
  await page.evaluate(() => localStorage.setItem(`${STORAGE_PREFIX}_sa_q1_s`, '{"checkedById":{"P1":"correct"}}'));
  await site.go('stats');
  const choose = async (item) => { await page.locator('#sfpSettingsBtn').click(); await page.locator(item).click(); };

  await choose('#sfpSettingsPinItem');
  await expect(page.locator('#forumPinModalDisplay')).toHaveAttribute('data-pin', '13579');
  await page.locator('#forumPinModalBackdrop').getByRole('button', { name: 'Close' }).click();

  await page.evaluate(() => { const start = settingsSyncStartAccount; window.startedOver = 0; window.settingsSyncStartAccount = (...a) => { window.startedOver++; start(...a); }; });
  await choose('#sfpSettingsChangeItem');
  await expect(page.locator('#forumClaimModalTitle')).toHaveText('Rename');
  await page.locator('#forumClaimNicknameInput').fill('Taken_Name');
  await page.locator('#forumClaimPinInput').fill('13579');
  await page.locator('#forumClaimModalSubmit').click();
  await expect(page.locator('#forumClaimModalStatus')).toHaveText('That nickname is already taken.');
  await page.locator('#forumClaimNicknameInput').fill('Better_Name');
  await page.locator('#forumClaimPinInput').fill('99999');
  await page.locator('#forumClaimModalSubmit').click();
  await expect(page.locator('#forumClaimModalStatus')).toHaveText('Incorrect PIN.');
  await page.locator('#forumClaimPinInput').fill('13579');
  await page.locator('#forumClaimModalSubmit').click();
  await expect(page.locator('#sfpNickname')).toContainText('Better_Name');
  expect(await page.evaluate(() => [getForumNickname(), getForumPin()])).toEqual(['Better_Name', '13579']);
  expect(backend.messages[0].author_name).toBe('Better_Name');
  // Still the same account: settings sync goes on where it was.
  expect(await page.evaluate(() => startedOver)).toBe(0);

  await choose('#sfpSettingsExitItem');
  await page.locator('[onclick="submitForumExitDevice()"]').click();
  await expect.poll(() => page.evaluate(() => getForumNickname())).toBe('');
  // Nothing of the account stays on the device.
  expect(await page.evaluate(() => [getForumPin(), loadStats().length, localStorage.getItem(`${STORAGE_PREFIX}_sa_q1_s`)])).toEqual(['', 0, null]);
  expect(backend.nickname).toBeNull();
});
