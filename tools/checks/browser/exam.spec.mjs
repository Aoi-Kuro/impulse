import { expect, test } from './site.mjs';

test('all correct answers get the full score, and the attempt reaches the database', async ({ page, site, backend }) => {
  await site.openAs('Student');
  await site.startExam();
  await expect(page.locator('#card-0')).toBeVisible();
  const answers = await site.correctAnswers();
  expect(answers.length).toBeGreaterThan(0);
  for (const [i, text] of answers.entries()) await page.locator(`#ans-${i}`).fill(text);
  await page.locator('#checkBtn').click();

  await expect(page.locator('#resultScore')).toHaveText(`${answers.length} / ${answers.length}`);
  await expect.poll(() => backend.attempts.length).toBe(1);
  const [sent] = backend.attempts;
  expect(sent).toMatchObject({ quiz_num: await page.evaluate(() => selectedQuizNum), score: answers.length, max_score: answers.length });
  expect(sent.answers.map((a) => a.points)).toEqual(answers.map(() => 1));
  await expect.poll(async () => (await site.attempts()).map((a) => a.synced)).toEqual([true]);
});

test('a wrong unit gets 0.9, wrong and empty answers get 0', async ({ page, site }) => {
  await site.openAs('Student');
  await site.startExam();
  await expect(page.locator('#card-0')).toBeVisible();
  // Problems that have a unit, so that one can be wrong.
  const answers = await page.evaluate(() => {
    const pool = ACTIVE_PROBLEMS.filter((p) => p.units?.[0] && p.units[0] !== '(none)' && p.units[0] !== 'kg' && Math.abs(p.answer) > 1e-3);
    quiz = pool.slice(0, 4);
    render();
    return quiz.map((p) => ({ right: expectedAnswerText(p), number: splitAnswer(expectedAnswerText(p)).value }));
  });
  await page.locator('#ans-0').fill(answers[0].right);
  await page.locator('#ans-1').fill(`${answers[1].number} kg`);
  await page.locator('#ans-2').fill('123456789 kg');
  await page.locator('#checkBtn').click(); // the fourth stays empty

  await expect(page.locator('#resultScore')).toHaveText('1.9 / 4');
  expect((await site.attempts())[0].answers.map((a) => a.points)).toEqual([1, 0.9, 0, 0]);
});

test('an attempt made while the database fails is kept and sent once, later', async ({ page, site, backend }) => {
  await site.openAs('Student');
  backend.failing.add('sync-quiz-attempts');
  await site.startExam();
  await page.locator('#ans-0').fill('1');
  await page.locator('#checkBtn').click();
  await expect.poll(async () => (await site.attempts()).map((a) => a.synced === true)).toEqual([false]);

  await site.reload();
  expect(await site.attempts()).toHaveLength(1);
  backend.failing.clear();
  await page.evaluate(() => syncAttempts());
  await page.evaluate(() => syncAttempts());
  await expect.poll(async () => (await site.attempts()).map((a) => a.synced)).toEqual([true]);
  expect(backend.attempts).toHaveLength(1);
});

test('an attempt finished while a sync is on its way is not lost when the answer arrives', async ({ page, site, backend }) => {
  await site.openAs('Student');
  await site.startExam();
  await page.locator('#ans-0').fill('1');
  const maxScore = await page.evaluate(() => quiz.length);
  // Another device's attempt, so the answer brings a list that replaces this one's.
  backend.attempts.push({
    attempt_hash: 'other-device-attempt', quiz_num: 1, mode: 'single', duration_seconds: 600, score: 0, max_score: maxScore,
    answers: await page.evaluate(() => quiz.map((p) => ({ problem_id: p.id, quiz_num: 1, entered_value: '', entered_unit: '', points: 0 }))),
    locked: false, attempted_at: new Date(Date.now() - 86400000).toISOString(),
  });
  await page.waitForFunction(() => !_attemptsSyncing);
  backend.delays.set('sync-quiz-attempts', 2000);
  const syncing = page.evaluate(() => syncAttempts());
  await page.waitForFunction(() => _attemptsSyncing);
  await page.locator('#checkBtn').click();
  await expect.poll(async () => (await site.attempts()).length).toBe(1);
  const [here] = await site.attempts();
  await syncing;
  expect((await site.attempts()).map((a) => a.hash).sort()).toEqual([here.hash, 'other-device-attempt'].sort());

  backend.delays.clear();
  await page.waitForFunction(() => !_attemptsSyncing);
  await page.evaluate(() => syncAttempts());
  await expect.poll(() => backend.attempts.length).toBe(2);
});
