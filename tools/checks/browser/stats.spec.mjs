import fs from 'node:fs/promises';
import { expect, test } from './site.mjs';

// One attempt at P1 (right), P2 (wrong unit) and P3 (wrong) of Set #1, as the
// database gives it back.
function attempt(extra = {}) {
  const answer = (problem_id, entered_value, entered_unit, points) => ({ problem_id, quiz_num: 1, entered_value, entered_unit, points });
  return {
    attempt_hash: 'a'.repeat(64), quiz_num: 1, mode: 'single', duration_seconds: 754, score: 1.9, max_score: 3, locked: false,
    answers: [answer('P1', '11', 'm', 1), answer('P2', '22', 'kg', 0.9), answer('P3', '33', 's', 0)],
    attempted_at: '2026-10-05T09:30:00.000Z', ...extra,
  };
}

test('the attempt log, the numbers and the problem grid show what was solved', async ({ page, site, backend }) => {
  backend.attempts.push(attempt());
  await site.openAs('Student');
  await site.go('stats');
  await expect(page.locator('#statsTableWrap .al-row')).toHaveCount(1);
  await expect(page.locator('.al-row')).toContainText('1.9 / 3');
  await expect(page.locator('.al-row')).toContainText('Set #1');
  await expect(page.locator('#sfpDialVisits')).toContainText('321');
  const box = (id) => page.locator(`#poGroups [data-quiz="1"][data-pid="${id}"]`);
  await expect(box('P1')).toHaveClass(/score-box-correct/);
  await expect(box('P2')).toHaveClass(/score-box-partial/);
  await expect(box('P3')).toHaveClass(/score-box-wrong/);
  await expect(box('P4')).toHaveClass(/score-box-unattempted/);
});

test('Review shows each answer as it was typed, with its points', async ({ page, site, backend }) => {
  backend.attempts.push(attempt());
  await site.openAs('Student');
  await site.go('stats');
  await page.locator('.al-review').click();
  await expect(page.locator('#reviewScreen')).toHaveClass(/\bvisible\b/);
  await expect(page.locator('#rv-ans-0')).toHaveValue('11 m');
  await expect(page.locator('#rv-ans-1')).toHaveValue('22 kg');
  await expect(page.locator('#reviewCard-0')).toHaveClass(/\bcorrect\b/);
  await expect(page.locator('#reviewCard-1')).toHaveClass(/\bpartial\b/);
  await expect(page.locator('#reviewCard-2')).toHaveClass(/\bwrong\b/);
  await page.evaluate(() => closeAttemptReview());
  await expect(page.locator('#statsScreen')).toHaveClass(/\bvisible\b/);
});

test('a deleted attempt is gone here and in the database', async ({ page, site, backend }) => {
  backend.attempts.push(attempt(), attempt({ attempt_hash: 'b'.repeat(64), attempted_at: '2026-10-06T09:30:00.000Z' }));
  await site.openAs('Student');
  await site.go('stats');
  await expect(page.locator('.al-row')).toHaveCount(2);

  page.once('dialog', (d) => d.dismiss());
  await page.locator('.al-del').first().click();
  await expect(page.locator('.al-row')).toHaveCount(2); // it asks first, and the answer was no

  page.once('dialog', (d) => d.accept());
  await page.locator('.al-del').first().click(); // the newest
  await expect(page.locator('.al-row')).toHaveCount(1);
  await expect.poll(() => backend.attempts.map((a) => a.attempt_hash[0])).toEqual(['a']);
  await site.reload();
  await page.evaluate(() => syncAttempts());
  expect((await site.attempts()).map((a) => a.hash[0])).toEqual(['a']);
});

test('the attempts export to each kind of file', async ({ page, site, backend }) => {
  backend.attempts.push(attempt());
  await site.openAs('Student');
  await site.go('stats');
  await expect(page.locator('.al-row')).toHaveCount(1);
  for (const [format, start] of [['csv', 'Set,Mode,Date & Time,Duration,Score'], ['txt', 'examphys'], ['xlsx', 'PK'], ['pdf', '%PDF-']]) {
    await page.locator('#statsExportBtn').click();
    const download = page.waitForEvent('download');
    await page.locator(`#exportFormatModal [onclick="runExport('${format}')"]`).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(new RegExp(`\\.${format}$`));
    const bytes = await fs.readFile(await file.path());
    expect(bytes.subarray(0, start.length).toString()).toBe(start);
    if (format === 'csv') expect(bytes.toString()).toContain('1.9/3');
    await expect(page.locator('#statsExportBtn')).toBeEnabled();
  }
});

for (const old of [false, true]) {
  test(`the panel's numbers come in ${old ? 'three requests from a database without migration 023' : 'one request'}`, async ({ page, site, backend }) => {
    backend.oldStatsPanel = old;
    backend.attempts.push(attempt(), attempt({ attempt_hash: 'b'.repeat(64) }));
    await site.openAs('Student');
    const counts = () => backend.reads.filter((r) => /^rpc\/get_(my_)?total_quiz_attempts$/.test(r.path)).length;
    await site.go('stats');
    await expect(page.locator('#sfpDialVisits')).toContainText('321');
    await expect(page.locator('#sfpDialQuizzes')).toContainText('2');
    await expect(page.locator('#sfpMyQuizzes')).toContainText('2');
    if (old) expect(counts()).toBeGreaterThan(0);
    else expect(counts()).toBe(0);
  });
}
