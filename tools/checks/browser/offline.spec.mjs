import { expect, test } from './site.mjs';

// The only tests with the service worker (sw.js) on.
test.use({ serviceWorkers: 'allow' });

const workerReady = (page) => page.evaluate(() => navigator.serviceWorker.ready.then(() => navigator.serviceWorker.controller
  || new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }))).then(() => {}));

// No connection: nothing gets out, neither from the page nor from the worker.
async function cutConnection(context) {
  await context.unrouteAll({ behavior: 'ignoreErrors' });
  await context.route('**/*', (route) => route.abort('internetdisconnected'));
  await context.setOffline(true);
}

test('Go offline: without a connection the site opens, an exam is graded, a solution is there', async ({ page, site, backend, context }) => {
  test.setTimeout(90_000);
  backend.addSolution('q1_P1', { solution: 'Kept for the trip.' });
  await site.openAs('Student');
  await workerReady(page);
  await site.go('settings');
  await page.locator('#settingsTabs').getByRole('button', { name: 'Sync & Storage' }).click();
  await page.locator('#goOfflineBtn').click();
  await page.locator('#goOfflineBtn').click(); // again, to confirm
  await expect(page.getByText('Offline mode is active')).toBeVisible({ timeout: 60_000 });

  await cutConnection(context);
  await page.goto('/');
  await site.ready();
  await site.startExam();
  await expect(page.locator('#card-0')).toBeVisible();
  const answers = await site.correctAnswers();
  await page.locator('#ans-0').fill(answers[0]);
  await page.locator('#checkBtn').click();
  await expect(page.locator('#resultScore')).toHaveText(`1 / ${answers.length}`);
  await expect.poll(async () => (await site.attempts()).length).toBe(1);
  await page.evaluate(() => openSolution(1, 'P1'));
  await expect(page.locator('#solutionBody')).toContainText('Kept for the trip.');
});

test('a page opened without a connection shows the offline page', async ({ page, site, context }) => {
  await site.openAs('Student');
  await workerReady(page);
  await cutConnection(context);
  await page.goto('/');
  await expect(page.locator('#lawName')).toHaveText(/\w{3}/); // offline.html with its laws, not sw.js's bare last resort
});
