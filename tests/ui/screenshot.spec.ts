import { test } from '@playwright/test';

// Not a test as such: takes screenshots for a look at the scene. Run with SHOTS=1.
test.skip(!process.env.SHOTS, 'set SHOTS=1 to take screenshots');

test('screenshots', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`./#demo&scenario=${process.env.SCENARIO ?? 'normal'}&seed=42`);
  await page.waitForFunction(() => (window as any).__antpatrol?.ready);
  await page.waitForTimeout(Number(process.env.WAIT ?? 6000));
  await page.screenshot({ path: `${process.env.SHOTS}/overview.png` });
  const id = await page.evaluate(() => {
    const h = (window as any).__antpatrol;
    return h.antIds('RETRYING')[0] ?? h.antIds('BLOCKED')[0] ?? h.antIds('STORING')[0] ?? h.antIds()[0];
  });
  if (id) {
    await page.evaluate((i) => (window as any).__antpatrol.select(i), id);
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${process.env.SHOTS}/selected.png` });
  }
  console.log('errors:', JSON.stringify(errors));
  console.log('counts:', JSON.stringify(await page.evaluate(() => (window as any).__antpatrol.counts())));
});
