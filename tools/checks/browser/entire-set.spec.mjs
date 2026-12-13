import { expect, test } from './site.mjs';

// Opens Set #1 in order and returns its problems: [{ id, answer }].
async function openSet(page) {
  await expect(page.locator('#sa-card-0')).toBeVisible({ timeout: 20_000 });
  return page.evaluate(() => solveAllProblems.map((p) => ({ id: p.id, answer: expectedAnswerText(p) })));
}
const SET = '/#entire/1/ordered';

async function solve(page, i, answer) {
  await page.locator(`#sa-ans-${i}`).fill(answer);
  await page.locator(`#sa-check-btn-${i}`).click();
  await expect(page.locator(`#sa-card-${i}`)).toHaveClass(/\bcorrect\b/);
}
const statusOf = (page, id) => page.evaluate((x) => buildSolveAllSnapshot()?.checkedById[x], id);

test('a solved problem is saved here and in the database, and survives a reload', async ({ page, site, backend }) => {
  await site.openAs('Student', SET);
  const problems = await openSet(page);
  await solve(page, 0, problems[0].answer);
  await page.locator('#sa-ans-1').fill('123456789');
  await page.locator('#sa-check-btn-1').click();
  await expect(page.locator('#sa-card-1')).toHaveClass(/\bwrong\b/);

  await site.reload();
  await openSet(page);
  expect(await statusOf(page, problems[0].id)).toBe('correct');
  expect(await statusOf(page, problems[1].id)).toBe('wrong');
  await expect.poll(() => backend.solveAll.get('1_s')?.data?.checkedById?.[problems[0].id]).toBe('correct');
});

test('progress from another device is added to this one', async ({ page, site, backend }) => {
  await site.openAs('Student', SET);
  const problems = await openSet(page);
  await solve(page, 0, problems[0].answer);
  backend.solveAll.set('1_s', { data: { checkedById: { [problems[2].id]: 'correct' }, lockedIds: [problems[2].id], answersById: {} } });

  await site.reload();
  await openSet(page);
  await expect.poll(() => statusOf(page, problems[2].id)).toBe('correct');
  expect(await statusOf(page, problems[0].id)).toBe('correct');
  await expect.poll(() => Object.keys(backend.solveAll.get('1_s').data.checkedById).sort()).toEqual([problems[0].id, problems[2].id].sort());
});

// 2026-11-22: a sync that finished after the set was closed wrote an empty
// copy over the real progress, here and in the database.
test('closing the set while a sync is on its way loses nothing', async ({ page, site, backend }) => {
  await site.openAs('Student', SET);
  const problems = await openSet(page);
  await solve(page, 0, problems[0].answer);
  await site.reload();
  backend.delays.set('sync-solve-all', 1500);
  await site.reload();
  await openSet(page);
  const before = backend.called('sync-solve-all').length;
  expect(before).toBeGreaterThan(0);
  await page.evaluate(() => exitSolveAll());
  await page.waitForTimeout(3500); // both round trips would be over by now

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}_sa_q1_s`)));
  expect(saved.checkedById[problems[0].id]).toBe('correct');
  expect(backend.solveAll.get('1_s').data.checkedById[problems[0].id]).toBe('correct');
});

test('Reset clears the progress here and in the database', async ({ page, site, backend }) => {
  await site.openAs('Student', SET);
  const problems = await openSet(page);
  await solve(page, 0, problems[0].answer);
  await site.reload(); // opening the set sends what the database is missing
  await openSet(page);
  await expect.poll(() => backend.solveAll.get('1_s')?.data?.checkedById?.[problems[0].id]).toBe('correct');
  page.on('dialog', (d) => d.accept());
  await page.evaluate(() => resetSolveAll());
  await expect.poll(() => backend.solveAll.get('1_s').data).toBeNull();

  await page.goto('about:blank');
  await site.open(SET);
  await openSet(page);
  expect(await statusOf(page, problems[0].id)).toBeUndefined();
});
