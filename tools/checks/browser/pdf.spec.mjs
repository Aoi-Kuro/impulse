import fs from 'node:fs/promises';
import { expect, test } from './site.mjs';

test('the set exports to a PDF, and its check link tells whether it is up to date', async ({ page, site }) => {
  test.setTimeout(60_000);
  await site.openAs('Student', '/#entire/1');
  await page.locator('.entire-pdf').click();
  await page.locator('#pdfExportModal').getByText('Numbers', { exact: true }).click();
  await page.locator('#pdfxNumbers').fill('1-3');
  // The code of the check link is only inside the PDF: noted as it is made.
  await page.evaluate(() => { const make = pdfxCheckLink; window.pdfxCheckLink = (code) => { window.checkCode = code; return make(code); }; });
  const download = page.waitForEvent('download', { timeout: 40_000 });
  await page.locator('#pdfxGoBtn').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/_set1_.*\.pdf$/);
  const pdf = await fs.readFile(await file.path());
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.length).toBeGreaterThan(20_000);
  await expect(page.locator('#pdfExportModal')).not.toHaveClass(/\bvisible\b/);

  const code = await page.evaluate(() => window.checkCode);
  await page.goto('about:blank');
  await site.open(`/#check=${code}`);
  const result = page.locator('#pdfcResult');
  await expect(result).toContainText('Up to date');
  await expect(result).toContainText('All 3 problems');

  await page.evaluate((c) => { getQuizProblem(1, 'P2').text += ' (edited)'; return pdfCheckCode(c); }, code);
  await expect(result).toContainText('Out of date');
  await expect(result).toContainText('1 changed');
  await page.evaluate((c) => pdfCheckCode(c.slice(0, -4)), code);
  await expect(result).toContainText('damaged');
});
