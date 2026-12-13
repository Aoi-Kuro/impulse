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
