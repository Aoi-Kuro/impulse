import { expect, test } from './site.mjs';

async function openForum(page) {
  await page.locator('.rd-nav-wide [data-nav="forum"]').click();
  await expect(page.locator('#forumScreen')).toHaveClass(/\bvisible\b/);
}

test('messages load, and a new post appears exactly once', async ({ page, site, backend }) => {
  backend.addMessage('Somebody', 'First message');
  backend.addMessage('Somebody', 'How do I start problem 5?');
  await site.openAs('Student');
  await openForum(page);
  await expect(page.locator('#forumMessageList')).toContainText('How do I start problem 5?');

  await page.locator('#forumBodyInput').fill('Draw the forces first.');
  await page.locator('#forumSendBtn').click();
  const mine = page.locator('#forumMessageList [data-msg-id]', { hasText: 'Draw the forces first.' });
  await expect(mine).toHaveAttribute('data-msg-id', '1003'); // the placeholder became the real row
  await expect(mine).toHaveCount(1);
  await expect(page.locator('#forumBodyInput')).toHaveValue('');
  expect(backend.messages.map((m) => m.author_name)).toEqual(['Somebody', 'Somebody', 'Student']);
});

test('a post that fails goes back into the box', async ({ page, site, backend }) => {
  backend.addMessage('Somebody', 'First message');
  backend.failing.add('post-message');
  await site.openAs('Student');
  await openForum(page);
  await page.locator('#forumBodyInput').fill('A long message I would hate to lose');
  await page.locator('#forumSendBtn').click();
  await expect(page.locator('#forumComposerStatus')).not.toBeEmpty();
  await expect(page.locator('#forumBodyInput')).toHaveValue('A long message I would hate to lose');
  await expect(page.locator('#forumMessageList [data-msg-id^="pending-"]')).toHaveCount(0);
});

test('my own message can be edited, somebody else\'s cannot', async ({ page, site, backend }) => {
  backend.addMessage('Somebody', 'Not mine');
  await site.openAs('Student');
  await openForum(page);
  await page.locator('#forumBodyInput').fill('A mistke');
  await page.locator('#forumSendBtn').click();
  const mine = page.locator('#forumMessageList [data-msg-id="1002"]');
  await expect(mine).toContainText('A mistke');
  await expect(page.locator('#forumMessageList [data-msg-id="1001"] .forum-edit-btn')).toHaveCount(0);

  await mine.locator('.forum-edit-btn').click();
  const save = page.locator('[onclick="submitForumEditMessage()"]');
  await page.locator('#forumEditBodyInput').fill('');
  await save.click();
  await expect(page.locator('#forumEditMessageStatus')).toHaveText("Message can't be empty.");
  await page.locator('#forumEditBodyInput').fill('A mistake');
  await save.click();
  await expect(page.locator('#forumEditMessageModalBackdrop')).not.toHaveClass(/\bvisible\b/);
  await expect(mine).toContainText('A mistake');
  expect(backend.messages[1].body).toBe('A mistake');
});

test('the search finds messages of every set, and closing it brings the list back', async ({ page, site, backend }) => {
  backend.addMessage('Somebody', 'About torque in general');
  backend.addMessage('Somebody', 'Is 50% of the TORQUE lost?', { scope: 'problem', problem_key: 'q2_P5' });
  backend.addMessage('Somebody', 'Something else');
  const shown = () => page.locator('#forumMessageList [data-msg-id]').evaluateAll((all) => all.map((m) => Number(m.dataset.msgId)).sort());
  await site.openAs('Student');
  await openForum(page);
  await page.locator('#forumSearchToggleBtn').click();
  await page.locator('#forumSearchInput').fill('torque');
  await expect.poll(shown).toEqual([1001, 1002]);
  await page.locator('#forumSearchInput').fill('50%');
  await expect.poll(shown).toEqual([1002]);
  await page.locator('#forumSearchInput').fill('nothing like this');
  await expect(page.locator('#forumScreen')).toContainText('No messages match');
  await page.locator('#forumSearchToggleBtn').click();
  await expect.poll(shown).toEqual([1001, 1002, 1003]);
});

test('opening the site asks the forum once, and counts only what is unread', async ({ page, site, backend }) => {
  const DAY = 24 * 60 * 60 * 1000;
  for (const body of ['Old one', 'Seen last', 'New one', 'For you, @Student']) {
    backend.addMessage('Somebody', body, { created_at: new Date(Date.now() - 2 * DAY).toISOString() });
  }
  await site.openAs('Student');
  await page.evaluate(() => setForumLastSeenId(1002));
  backend.reads = [];
  await site.reload();
  await expect(page.locator('#forumFabUnreadBadge')).toHaveText('2');
  await expect(page.locator('#forumFabUnreadAtBadge')).toHaveClass(/\bvisible\b/);
  expect(backend.reads.filter((r) => r.path.startsWith('forum_messages'))).toHaveLength(1);
  // Nobody has posted for a day: the forum counts as quiet, known from that one request.
  expect(await page.evaluate(() => _forumIsQuiet())).toBe(true);
});
