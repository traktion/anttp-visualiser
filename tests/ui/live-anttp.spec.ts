import { expect, test } from '@playwright/test';

/**
 * Against a real AntTP, with Chromium using it as its proxy. Only runs in the `anttp` project:
 *
 *   ANTTP_PROXY=localhost:18888 npx playwright test --project anttp
 *
 * AntTP must list http://localhost:4173 in --cors-allowed-origins. Set ANTPATROL_URL to test a
 * published copy instead, e.g. http://antpatrol/ (its origin must be allowed too).
 */
test('reads commands and queues from AntTP', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(process.env.ANTPATROL_URL ?? './');
  await expect(page.locator('#mode-badge')).toHaveText('LIVE');
  await expect(page.locator('#status')).toHaveText(/^Updated /, { timeout: 15_000 });
  await expect(page.locator('#connection')).toBeHidden();

  const queues = await page.evaluate(async () => (await fetch('//v1.rest.api/queues')).json());
  expect(Array.isArray(queues.items)).toBe(true);
  expect(errors).toEqual([]);
});
