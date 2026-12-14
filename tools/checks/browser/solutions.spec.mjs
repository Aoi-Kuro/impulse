import { expect, test } from './site.mjs';

const SVG = (id) => `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60" viewBox="0 0 100 60"><rect id="${id}" x="10" y="10" width="80" height="40" fill="none" stroke="#000"/></svg>`;
const body = (page) => page.locator('#solutionBody');

test('a solution opens from its link: text, formulas, figure steps', async ({ page, site, backend }) => {
  backend.addSolution('q1_P1', {
    solution: 'Energy is kept, so $v = \\sqrt{2gh}$.', author: 'writer',
    figure: { steps: [{ svg: SVG('one'), caption: 'The block at rest' }, { svg: SVG('two'), caption: 'The block moving' }] },
  });
  await site.openAs('Student', '/?solution=q1_p1'); // a link can arrive in small letters
  await expect(body(page)).toContainText('Energy is kept');
  await expect(body(page).locator('mjx-container')).toHaveCount(1);
  await expect(page.locator('#solutionTitle')).toHaveText('Solution | P1 Set #1');
  await expect(page.locator('#solutionCredit')).toContainText('@writer');
  await expect(page.locator('#solutionStale')).toBeHidden();

  await page.locator('#solutionDots i').first().click(); // stops the steps from playing by themselves
  await expect(page.locator('#solutionStepNo')).toHaveText('Step 1 of 2');
  await page.locator('#solutionNext').click();
  await expect(page.locator('#solutionStepNo')).toHaveText('Step 2 of 2');
  await expect(page.locator('#solutionFigure .fig-step.on #two')).toHaveCount(1);
  await expect(page.locator('#solutionCaption')).toContainText('The block moving');
});

test('more than one solution: the default first, the others in tabs', async ({ page, site, backend }) => {
  backend.addSolution('q1_P1', { solution: 'The usual way.' });
  backend.addSolution('q1_P1', { solution: 'A shorter way.', is_default: false, author: 'writer' });
  await site.openAs('Student', '/?solution=q1_P1');
  await expect(body(page)).toContainText('The usual way.');
  await page.getByRole('tab', { name: 'By @writer' }).click();
  await expect(body(page)).toContainText('A shorter way.');
});

test('a problem edited after its solution says so', async ({ page, site, backend }) => {
  backend.addSolution('q1_P1', { problem_hash: '0'.repeat(32) });
  await site.openAs('Student', '/?solution=q1_P1');
  await expect(body(page)).toContainText('The solution of q1_P1.');
  await expect(page.locator('#solutionStale')).toBeVisible();
});

test('code hidden in a solution never runs', async ({ page, site, backend }) => {
  backend.addSolution('q1_P1', {
    solution: 'Text <img src=x onerror="window.hacked = 1"> <script>window.hacked = 2</script>',
    author: 'writer', author_link: 'javascript:window.hacked=3',
    figure: { steps: [{
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onload="window.hacked = 4"><script>window.hacked = 5</script><image href="x" onerror="window.hacked = 6"/><rect id="kept" width="10" height="10"/></svg>',
      caption: '<img src=x onerror="window.hacked = 7">',
    }] },
  });
  await site.openAs('Student', '/?solution=q1_P1');
  await expect(body(page)).toContainText('Text <img'); // shown as plain text
  await expect(page.locator('#solutionFigure #kept')).toHaveCount(1);
  await expect(page.locator('#solutionCredit a')).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.hacked)).toBeUndefined();
});

test('in an exam the Solution button works only after Check answers, and only where there is one', async ({ page, site, backend }) => {
  for (const set of [1, 2, 3, 4]) backend.addSolution(`q${set}_P1`);
  await site.openAs('Student');
  await site.startExam();
  await expect(page.locator('#card-0')).toBeVisible();
  const set = await page.evaluate(() => {
    quiz = ['P1', 'P2'].map((id) => getQuizProblem(selectedQuizNum, id));
    render();
    return selectedQuizNum;
  });
  const button = (i) => page.locator(`#card-${i} .solution-btn`);
  await expect(button(0)).toBeDisabled();
  await page.locator('#checkBtn').click();
  await page.locator('#reviewTabBtn').click();
  await expect(button(1)).toBeHidden();
  await button(0).click();
  await expect(body(page)).toContainText(`The solution of q${set}_P1.`);
  await page.locator('#solutionCloseBtn').click();
  await expect(page.locator('#card-0')).toBeVisible();
});

test('without an account, five solutions open and the sixth asks to join', async ({ page, site, backend }) => {
  for (let n = 1; n <= 6; n++) backend.addSolution(`q1_P${n}`);
  await site.open();
  for (let n = 1; n <= 5; n++) {
    await page.evaluate((id) => openSolution(1, id), `P${n}`);
    await expect(body(page)).toContainText(`The solution of q1_P${n}.`);
  }
  await page.evaluate(() => openSolution(1, 'P6'));
  await expect(page.locator('#gettingStartedModalBackdrop')).toHaveClass(/\bvisible\b/);
  await expect(page.locator('#gsSolutionsNote')).toBeVisible();
  await page.evaluate(() => { closeGettingStartedModal(); openSolution(1, 'P2'); }); // seen before: still opens
  await expect(body(page)).toContainText('The solution of q1_P2.');
});

test('Stats opens a problem with its solution folded', async ({ page, site, backend }) => {
  backend.addSolution('q1_P1');
  await site.openAs('Student');
  await site.go('stats');
  await page.locator('#poGroups [data-quiz="1"][data-pid="P1"]').click();
  await expect(page.locator('#solutionTitle')).toHaveText('Problem | P1 Set #1');
  await expect(body(page)).toBeHidden();
  await page.locator('#solutionFoldBar').click();
  await expect(body(page)).toContainText('The solution of q1_P1.');
});

// The second solution's card is from before 4K posters: its small picture.
test('Poster downloads the poster of the solution on screen', async ({ page, site, backend }) => {
  backend.addSolution('q1_P1', { share: { image: 'q1_P1-1.jpg', poster: 'q1_P1-1.webp', design: 5 } });
  backend.addSolution('q1_P1', { is_default: false, author: 'writer', share: { image: 'q1_P1-2.jpg', design: 5, by: 'writer' } });
  await site.openAs('Student', '/?solution=q1_P1');
  const poster = page.locator('#solutionPosterBtn');
  const save = async () => (await Promise.all([page.waitForEvent('download'), poster.click()]))[0].suggestedFilename();
  expect(await save()).toMatch(/^(Impulse|Lumen) Set 1 Problem 1\.webp$/);
  await expect(page.locator('#solutionPosterNote')).toHaveText('Download started');
  await expect(page.locator('#solutionPosterNote')).toBeVisible();
  await expect(page.locator('#solutionPosterNote')).toBeHidden({ timeout: 5000 });
  await page.getByRole('tab', { name: 'By @writer' }).click();
  expect(await save()).toMatch(/ Set 1 Problem 1 by writer\.jpg$/);
});

test('Poster falls back to the small picture when its file is gone', async ({ page, site, backend }) => {
  backend.addSolution('q1_P1', { share: { image: 'q1_P1-1.jpg', poster: 'missing.webp', design: 5 } });
  backend.addSolution('q1_P1', { is_default: false, author: 'writer', share: { image: 'missing.jpg', poster: 'missing.webp', design: 5, by: 'writer' } });
  await site.openAs('Student', '/?solution=q1_P1');
  const poster = page.locator('#solutionPosterBtn');
  const [file] = await Promise.all([page.waitForEvent('download'), poster.click()]);
  expect(file.suggestedFilename()).toMatch(/ Set 1 Problem 1\.jpg$/);
  await page.getByRole('tab', { name: 'By @writer' }).click();
  await poster.click();
  await expect(page.locator('#solutionPosterNote')).toHaveText('No poster yet');
});

test('Poster says so when there is none, and fits a small phone', async ({ page, site, backend }) => {
  backend.addSolution('q1_P1');
  await page.setViewportSize({ width: 320, height: 640 });
  await site.openAs('Student', '/?solution=q1_P1');
  await expect(body(page)).toContainText('The solution of q1_P1.');
  await page.locator('#solutionPosterBtn').click();
  const note = page.locator('#solutionPosterNote');
  await expect(note).toHaveText('No poster yet');
  for (const id of ['#solutionTitle', '#solutionPosterBtn', '#solutionShareBtn', '#solutionPosterNote']) {
    const box = await page.locator(id).boundingBox();
    expect(box.x, id).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, id).toBeLessThanOrEqual(320);
  }
});
