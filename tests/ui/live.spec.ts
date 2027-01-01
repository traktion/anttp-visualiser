import { readFileSync } from 'node:fs';
import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Live mode against a stubbed API: the page calls `//v1.rest.api`, which Playwright answers
 * with responses recorded from AntTP. For a real AntTP, see live-anttp.spec.ts.
 */

const fixture = (name: string): string => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const API = /^https?:\/\/v1\.rest\.api\//;

interface Hook {
  ready: boolean;
  mode: string;
  connection: string | null;
  counts(): Record<string, number>;
  antIds(stage?: string): string[];
  select(id: string | null): void;
}

const hook = <T>(page: Page, fn: (h: Hook) => T): Promise<T> =>
  page.evaluate((f) => new Function('h', `return (${f})(h)`)((window as unknown as { __antpatrol: unknown }).__antpatrol), fn.toString()) as Promise<T>;

/** Answers like AntTP, with the recorded commands, and CORS allowing the page. */
async function serveRecorded(page: Page, extra: Record<string, unknown>[] = []): Promise<void> {
  const recorded = JSON.parse(fixture('commands.json')) as { items: Record<string, unknown>[] };
  const all = [...recorded.items, ...extra];
  await page.route(API, (route: Route) => {
    const url = new URL(route.request().url());
    const cors = { 'access-control-allow-origin': new URL(page.url()).origin };
    if (url.pathname === '/queues') return route.fulfill({ body: fixture('queues.json'), contentType: 'application/json', headers: cors });
    const one = url.pathname.match(/^\/commands\/(.+)$/);
    if (one) {
      const c = all.find((x) => x.id === decodeURIComponent(one[1]));
      return route.fulfill({ status: c ? 200 : 404, body: JSON.stringify(c ?? {}), contentType: 'application/json', headers: cors });
    }
    if (url.pathname !== '/commands') return route.fulfill({ status: 404, body: '{}', contentType: 'application/json', headers: cors });
    const states = url.searchParams.getAll('state');
    let items = states.length ? all.filter((c) => states.includes(c.state as string)) : all;
    const since = url.searchParams.get('updated_since');
    if (since !== null) items = items.filter((c) => (c.updated_at as number) >= Number(since));
    return route.fulfill({ body: JSON.stringify({ items, total: items.length, limit: 1000, offset: 0 }), contentType: 'application/json', headers: cors });
  });
}

test('explains how to allow the page when AntTP blocks it, and offers the demo', async ({ page }) => {
  // A CORS block reaches the page as a failed fetch. Playwright adds CORS headers to the answers
  // it makes up, so abort instead.
  await page.route(API, (route) => route.abort('failed'));
  await page.goto('./');

  const panel = page.locator('#connection');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading')).toHaveText(/can’t read AntTP’s commands/);
  await expect(panel.locator('.origin-box')).toHaveValue('http://localhost:4173');
  await expect(panel.locator('.code')).toHaveText('--cors-allowed-origins http://localhost:4173');
  await expect(page.locator('#mode-badge')).toHaveText('LIVE');
  await expect(page.locator('#status')).toHaveText('Not connected');
  // Demo controls are hidden in live mode.
  await expect(page.locator('#scenario')).toBeHidden();

  await panel.getByRole('button', { name: 'Show the demo instead' }).click();
  await expect(panel).toBeHidden();
  await expect(page.locator('#mode-badge')).toHaveText('DEMO');
  await expect(page.locator('#scenario')).toBeVisible();
  await page.waitForFunction(() => (window as unknown as { __antpatrol: Hook }).__antpatrol.ready);
  expect(await hook(page, (h) => h.mode)).toBe('demo');
  expect(page.url()).toContain('#demo');
});

test('connects once AntTP allows the page', async ({ page }) => {
  let allowed = false;
  const recorded = fixture('commands.json');
  await page.route(API, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!allowed) return route.abort('failed');
    if (path !== '/queues' && path !== '/commands') return route.fulfill({ status: 404, body: '{}', contentType: 'application/json', headers: { 'access-control-allow-origin': 'http://localhost:4173' } });
    const body = path === '/queues' ? fixture('queues.json') : recorded;
    return route.fulfill({ body, contentType: 'application/json', headers: { 'access-control-allow-origin': 'http://localhost:4173' } });
  });
  await page.goto('./');
  await expect(page.locator('#connection')).toBeVisible();

  allowed = true;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#connection')).toBeHidden();
  await expect(page.locator('#status')).toHaveText(/^Updated \d\d:\d\d:\d\d$/);
});

test('Space presses a focused button rather than pausing', async ({ page }) => {
  let allowed = false;
  await page.route(API, (route) => {
    if (!allowed) return route.abort('failed');
    const path = new URL(route.request().url()).pathname;
    if (path !== '/queues' && path !== '/commands') return route.fulfill({ status: 404, body: '{}', contentType: 'application/json', headers: { 'access-control-allow-origin': 'http://localhost:4173' } });
    const body = path === '/queues' ? fixture('queues.json') : fixture('commands.json');
    return route.fulfill({ body, contentType: 'application/json', headers: { 'access-control-allow-origin': 'http://localhost:4173' } });
  });
  await page.goto('./');
  await expect(page.locator('#connection')).toBeVisible();

  allowed = true;
  await page.getByRole('button', { name: 'Try again' }).focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#connection')).toBeHidden({ timeout: 15_000 });
  await expect(page.locator('#pause')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#status')).toHaveText(/^Updated /);

  // Elsewhere on the page, Space still pauses.
  await page.locator('#scene canvas').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Space');
  await expect(page.locator('#pause')).toHaveAttribute('aria-pressed', 'true');
});

test('says when AntTP answers with an error, e.g. an older AntTP', async ({ page }) => {
  await page.route(API, (route) =>
    route.fulfill({ status: 400, body: '{"BadRequest":"unknown field"}', contentType: 'application/json', headers: { 'access-control-allow-origin': '*' } }),
  );
  await page.goto('./');
  await expect(page.locator('#connection')).toContainText('older than AntPatrol needs');
});

test('shows live commands as ants, with their details as plain text', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const waiting = {
    id: '340282366920938463463374607431768211455',
    name: 'CreatePublicDataCommand',
    state: 'WAITING',
    stage: 'QUEUED',
    queue: { type: 'BULK', lane: 0 },
    blocked_by: [],
    attempt: 0,
    max_attempts: 6,
    error: { kind: 'RECOVERABLE', message: '<img src=x onerror=alert(1)>', at: 1797854885000 },
    payload: { address: 'ab'.repeat(32), size: 1000, chunks: 3 },
    batch_ids: [],
    waiting_at: 1797854885000,
    updated_at: 1797854885000,
  };
  await serveRecorded(page, [waiting]);
  await page.goto('./');
  await page.waitForFunction(() => (window as unknown as { __antpatrol: Hook }).__antpatrol.ready);

  const counts = await hook(page, (h) => h.counts());
  expect(counts.COMPLETED).toBeGreaterThan(0);
  expect(counts.QUEUED).toBe(1);
  // The 39-digit ID is kept exactly.
  expect(await hook(page, (h) => h.antIds('QUEUED'))).toEqual([waiting.id]);

  await page.evaluate((id) => (window as unknown as { __antpatrol: Hook }).__antpatrol.select(id), waiting.id);
  const details = page.locator('#details');
  await expect(details).toBeVisible();
  await expect(details).toContainText(waiting.id);
  await expect(details).toContainText('<img src=x onerror=alert(1)>');
  expect(await details.locator('img').count()).toBe(0);
  expect(errors).toEqual([]);
});
