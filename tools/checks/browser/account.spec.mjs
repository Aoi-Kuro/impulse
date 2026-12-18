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

// The server links this device to no account: it asks once, not for ever.
async function openSignedOut({ page, site, backend }, accountExists) {
  backend.attempts.push({
    attempt_hash: 'a'.repeat(64), quiz_num: 1, mode: 'single', duration_seconds: 60, score: 1, max_score: 1, locked: false,
    answers: [{ problem_id: 'P1', quiz_num: 1, entered_value: '11', entered_unit: 'm', points: 1 }], attempted_at: '2026-10-05T09:30:00.000Z',
  });
  await site.openAs('Student');
  await page.evaluate(() => syncAttempts());
  await expect.poll(async () => (await site.attempts()).length).toBe(1);
  backend.unlinked = true;
  backend.nickname = null;
  if (!accountExists) { backend.accounts.clear(); backend.attempts = []; }
  await site.reload();
  await page.evaluate(() => syncAttempts());
  await expect(page.locator('#accountSignedOutModalBackdrop')).toHaveClass(/\bvisible\b/);

  await page.waitForTimeout(500);
  backend.calls = [];
  await page.evaluate(async () => { await syncAttempts(); await syncSettingsNow(); await accountDeletionCheck(); });
  await site.reload();
  await page.evaluate(() => syncAttempts());
  expect(backend.calls.map((c) => c.name).filter((n) => n !== 'record-visit' && n !== 'check-ban')).toEqual([]);
  await expect(page.locator('#accountSignedOutModalBackdrop')).toHaveClass(/\bvisible\b/);
  expect(await site.attempts()).toHaveLength(1);
}

test('signed out by the server: syncing stops, and one tap logs back in', async ({ page, site, backend }) => {
  await openSignedOut({ page, site, backend }, true);
  await page.locator('#accountSignedOutLogin').click();
  await expect(page.locator('#accountSignedOutModalBackdrop')).not.toHaveClass(/\bvisible\b/);
  await expect.poll(() => backend.called('sync-quiz-attempts').length).toBeGreaterThan(0);
  await expect.poll(() => backend.called('sync-settings').length).toBeGreaterThan(0);
  expect(await site.attempts()).toHaveLength(1);
});

test('the account is gone from the server: made again, it gets this device\'s attempts', async ({ page, site, backend }) => {
  await openSignedOut({ page, site, backend }, false);
  await page.locator('#accountSignedOutLogin').click();
  await expect(page.locator('#forumClaimModalTitle')).toHaveText('Choose a nickname');
  await expect(page.locator('#forumClaimNicknameInput')).toHaveValue('Student');
  await page.locator('#forumClaimModalSubmit').click();
  await expect(page.locator('#forumPinModalDisplay')).toHaveAttribute('data-pin', '24680');
  await page.getByRole('button', { name: 'I’ve saved it' }).click();
  await expect.poll(() => backend.attempts.length).toBe(1);
  await expect.poll(async () => (await site.attempts()).map((a) => a.synced)).toEqual([true]);
  expect(await page.evaluate(() => getForumPin())).toBe('24680');
});

test('a pressed button waits with a spinner, and only once', async ({ page, site }) => {
  await site.openAs('Student');
  const runs = await page.evaluate(async () => {
    const btn = document.getElementById('forumExitDeviceSubmit');
    let count = 0, finish;
    const first = rdBusy(btn, 'Signing out', () => { count++; return new Promise((r) => { finish = r; }); });
    const during = [btn.disabled, btn.classList.contains('rd-busy'), btn.getAttribute('aria-label')];
    await rdBusy(btn, 'Signing out', () => { count++; });
    finish();
    await first;
    return { count, during, after: [btn.disabled, btn.classList.contains('rd-busy'), btn.textContent] };
  });
  expect(runs).toEqual({ count: 1, during: [true, true, 'Signing out'], after: [false, false, 'Yes, exit'] });
});
