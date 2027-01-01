import { expect, test, type Page } from '@playwright/test';

/** The page's test hooks (see the end of src/main.ts). */
interface Hook {
  ready: boolean;
  params: { scenario: string; seed: number; paused: boolean };
  now(): number;
  advance(ms: number): Promise<void>;
  counts(): Record<string, number>;
  ants(): number;
  antIds(stage?: string): string[];
  screenPos(id: string): { x: number; y: number } | null;
  select(id: string | null): void;
  selected: string | null;
  following: string | null;
}

declare global {
  interface Window {
    __antpatrol?: unknown;
  }
}

const hook = <T>(page: Page, fn: (h: Hook, arg: any) => T | Promise<T>, arg?: unknown): Promise<T> =>
  page.evaluate(([f, a]) => new Function('h', 'a', `return (${f})(h, a)`)(window.__antpatrol, a), [fn.toString(), arg] as const) as Promise<T>;

async function open(page: Page, hash: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text());
  });
  await page.goto(`./${hash}`);
  await page.waitForFunction(() => (window.__antpatrol as { ready?: boolean } | undefined)?.ready === true);
  return errors;
}

test('shows the demo, clearly marked, with a legend', async ({ page }) => {
  const errors = await open(page, '#demo&seed=1');
  await expect(page.locator('.demo-badge')).toHaveText('DEMO');
  await page.locator('.legend summary').click();
  for (const label of ['Public data', 'Archive', 'Chunk', 'New pointer', 'Needs approval', 'Blocked', 'Unresolved (unresolved)'])
    await expect(page.locator('.legend')).toContainText(label);
  await expect(page.locator('[data-stat="active"] .stat-n')).not.toHaveText('');
  expect(errors).toEqual([]);
});

test('repeats the same run for the same seed', async ({ page }) => {
  const run = async (): Promise<Record<string, number>> => {
    await open(page, '#demo&scenario=retries&seed=77&paused');
    return hook(page, async (h) => {
      await h.advance(45_000);
      return h.counts();
    });
  };
  const a = await run();
  await page.reload();
  const b = await run();
  expect(Object.keys(a).length).toBeGreaterThan(1);
  expect(b).toEqual(a);
});

test('reaches every stage, and draws the failures on their backs', async ({ page }) => {
  const errors = await open(page, '#demo&scenario=normal&seed=1&paused');
  const seen = new Set<string>();
  for (let i = 0; i < 40; i++) {
    const counts = await hook(page, async (h) => {
      await h.advance(15_000);
      return h.counts();
    });
    Object.keys(counts).forEach((k) => seen.add(k));
  }
  for (const s of ['QUEUED', 'BLOCKED', 'NEEDS_APPROVAL', 'BATCHING', 'QUOTING', 'PAYING', 'STORING', 'EXECUTING', 'CHECKING_PAYMENT', 'RETRYING', 'COMPLETED', 'FAILED', 'DUPLICATE', 'CANCELLED'])
    expect(seen, s).toContain(s);
  expect(await hook(page, (h) => h.antIds('FAILED').length)).toBeGreaterThan(0);
  await expect(page.locator('.label.colony-label')).toContainText('delivered');
  expect(errors).toEqual([]);
});

test('clicking an ant shows its details, and Esc closes them', async ({ page }) => {
  await open(page, '#demo&scenario=normal&seed=3&paused');
  await hook(page, (h) => h.advance(20_000));
  await page.waitForTimeout(5000); // let the ants walk to their places
  const target = await hook(page, (h) => {
    for (const id of h.antIds()) {
      const p = h.screenPos(id);
      if (p && p.x > 300 && p.x < 1000 && p.y > 200 && p.y < 800) return { id, ...p };
    }
    return null;
  });
  expect(target).not.toBeNull();
  await page.mouse.click(target!.x, target!.y);
  const details = page.locator('#details');
  await expect(details).toBeVisible();
  expect(await hook(page, (h) => h.selected)).not.toBeNull();
  for (const field of ['ID', 'State', 'Queue', 'Queued', 'Trail so far']) await expect(details).toContainText(field);
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
});

test('follows a chosen ant', async ({ page }) => {
  await open(page, '#demo&scenario=large-upload&seed=5');
  await hook(page, (h) => h.advance(20_000));
  const id = await hook(page, (h) => h.antIds('STORING')[0] ?? h.antIds()[0]);
  await hook(page, (h, i) => h.select(i), id);
  await page.getByRole('button', { name: 'Follow' }).click();
  expect(await hook(page, (h) => h.following)).toBe(id);
  await expect(page.getByRole('button', { name: 'Stop following' })).toBeVisible();
  await page.keyboard.press('f');
  expect(await hook(page, (h) => h.following)).toBeNull();
});

test('keeps following when another ant is chosen, and says so', async ({ page }) => {
  await open(page, '#demo&scenario=large-upload&seed=5');
  await hook(page, (h) => h.advance(20_000));
  const [a, b] = await hook(page, (h) => h.antIds());
  await hook(page, (h, i) => h.select(i), a);
  await page.getByRole('button', { name: 'Follow' }).click();
  await hook(page, (h, i) => h.select(i), b);
  expect(await hook(page, (h) => h.following)).toBe(b);
  await expect(page.getByRole('button', { name: 'Stop following' })).toBeVisible();
  await page.keyboard.press('f');
  expect(await hook(page, (h) => h.following)).toBeNull();
  await expect(page.getByRole('button', { name: 'Follow', exact: true })).toBeVisible();
});

test('keeps keyboard focus in the details panel while it updates', async ({ page }) => {
  await open(page, '#demo&scenario=large-upload&seed=5');
  await hook(page, (h) => h.advance(5_000));
  const id = await hook(page, (h) => h.antIds('STORING')[0] ?? h.antIds()[0]);
  await hook(page, (h, i) => h.select(i), id);
  const follow = page.getByRole('button', { name: 'Follow', exact: true });
  await follow.focus();
  const button = await follow.elementHandle();
  // Long enough for several ticks and polls.
  await page.waitForTimeout(2_500);
  await expect(follow).toBeFocused();
  // The same button, not a rebuilt one, so a click spanning an update isn't lost.
  expect(await button!.evaluate((el) => el.isConnected)).toBe(true);
});

test('shows payment batches and what a blocked command waits for', async ({ page }) => {
  await open(page, '#demo&scenario=blocked&seed=5&paused');
  let blocked: string | undefined;
  for (let i = 0; i < 30 && !blocked; i++) blocked = await hook(page, async (h) => (await h.advance(2000), h.antIds('BLOCKED')[0]));
  expect(blocked).toBeDefined();
  await hook(page, (h, i) => h.select(i), blocked);
  await expect(page.locator('#details')).toContainText('Waiting for');
  await page.locator('#details .chips .chip').first().click();
  const next = await hook(page, (h) => h.selected);
  expect(next).not.toBe(blocked);
});

test('respects the reduced motion setting', async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  await open(page, '#demo&seed=2');
  await expect(page.locator('#motion')).toBeChecked();
  await expect(page.locator('body')).toHaveClass(/reduced-motion/);
  await context.close();
});

test('runs every scenario without errors, and keeps the settings in the URL', async ({ page }) => {
  const errors = await open(page, '#demo&seed=9');
  const options = await page.locator('#scenario option').evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));
  expect(options.length).toBeGreaterThanOrEqual(8);
  for (const id of options) {
    await page.selectOption('#scenario', id);
    await expect(page).toHaveURL(new RegExp(`scenario=${id}`));
    await hook(page, (h) => h.advance(30_000));
    await page.waitForTimeout(300);
    expect(await hook(page, (h) => h.params.scenario)).toBe(id);
  }
  expect(errors).toEqual([]);
});

test('never calls the network in demo mode', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await open(page, '#demo&scenario=thousands&seed=4');
  await hook(page, (h) => h.advance(20_000));
  await page.waitForTimeout(2500);
  const origin = new URL(page.url()).origin;
  expect(requests.filter((u) => !u.startsWith(origin) && !u.startsWith('data:'))).toEqual([]);
  expect(requests.filter((u) => /\/commands?|\/queues?|rest\.api/.test(u))).toEqual([]);
});

test('caps the number of ants with thousands of commands', async ({ page }) => {
  await open(page, '#demo&scenario=thousands&seed=4&paused');
  for (let i = 0; i < 6; i++) await hook(page, (h) => h.advance(10_000));
  const { ants, total } = await hook(page, (h) => ({ ants: h.ants(), total: Object.values(h.counts()).reduce((a, b) => a + b, 0) }));
  expect(total).toBeGreaterThan(1000);
  // Well under the 2,500 slots. Fast-forwarding leaves ants that are still walking home, so this isn't a tight bound.
  expect(ants).toBeLessThan(1250);
});
