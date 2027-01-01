import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ApiError, LiveSource } from '../../src/data/live/liveSource';
import { normaliseCommand, normalisePage, normaliseQueue } from '../../src/data/normalise';
import { Poller } from '../../src/model/poller';
import { Store } from '../../src/model/store';
import { pageOrigin } from '../../src/ui/connection';

/** Responses recorded from AntTP (traktion/AntTP#312–#314) on a dev network. */
const fixture = (name: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));
const recorded = fixture('commands.json') as { items: Record<string, unknown>[] };

type Handler = (url: URL) => { status?: number; body?: unknown; text?: string } | Error;

/** A `fetch` that answers like AntTP, and records the URLs asked for. */
function fakeFetch(handler: Handler) {
  const urls: string[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = String(input);
    urls.push(raw);
    expect(init?.credentials).toBe('omit');
    const out = handler(new URL(raw, 'http://page.test'));
    if (out instanceof Error) throw out;
    const text = out.text ?? JSON.stringify(out.body ?? null);
    return new Response(text, { status: out.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { fn, urls };
}

/**
 * Serves a list of commands with AntTP's query rules: `updated_since` is inclusive and oldest
 * change first, `limit` is capped, and filters use repeated keys.
 */
function fakeApi(all: Record<string, unknown>[], cap = 1000): Handler {
  return (url) => {
    if (url.hostname !== 'v1.rest.api') return { status: 404 };
    if (url.pathname === '/queues') return { body: fixture('queues.json') };
    const one = url.pathname.match(/^\/commands\/(.+)$/);
    if (one) {
      const c = all.find((x) => x.id === decodeURIComponent(one[1]));
      return c ? { body: c } : { status: 404 };
    }
    if (url.pathname !== '/commands') return { status: 404 };
    const q = url.searchParams;
    let list = [...all];
    const states = q.getAll('state');
    if (states.length) list = list.filter((c) => states.includes(c.state as string));
    const since = q.get('updated_since');
    if (since !== null) list = list.filter((c) => (c.updated_at as number) >= Number(since)).sort((a, b) => (a.updated_at as number) - (b.updated_at as number));
    else if (q.get('order') !== 'asc') list.reverse();
    const limit = Math.min(Number(q.get('limit') ?? 100), cap);
    const offset = Number(q.get('offset') ?? 0);
    return { body: { items: list.slice(offset, offset + limit), total: list.length, limit, offset } };
  };
}

const cmd = (id: string, updated: number, extra: Record<string, unknown> = {}) => ({
  id,
  name: 'CreateChunkCommand',
  state: 'WAITING',
  stage: 'QUEUED',
  queue: { type: 'UNORDERED', lane: 0 },
  waiting_at: updated,
  updated_at: updated,
  ...extra,
});

describe('LiveSource', () => {
  it('calls the API host with scheme-relative URLs and repeated keys', async () => {
    const { fn, urls } = fakeFetch(fakeApi([]));
    const s = new LiveSource({ fetch: fn });
    await s.listCommands({ state: ['FAILED', 'ABORTED'], limit: 5, updated_since: 12 });
    await s.listQueues();
    expect(urls[0]).toBe('//v1.rest.api/commands?state=FAILED&state=ABORTED&limit=5&updated_since=12');
    expect(urls[1]).toBe('//v1.rest.api/queues');
  });

  it('looks up a command by its string ID, and gives null for a 404', async () => {
    const big = '340282366920938463463374607431768211455';
    const { fn, urls } = fakeFetch(fakeApi([cmd(big, 1)]));
    const s = new LiveSource({ fetch: fn });
    const found = normaliseCommand(await s.getCommand(big));
    expect(found?.id).toBe(big);
    expect(await s.getCommand('missing')).toBeNull();
    expect(urls[0]).toBe(`//v1.rest.api/commands/${big}`);
  });

  it('tells a blocked call (CORS or no AntTP) from an error answer', async () => {
    const blocked = new LiveSource({ fetch: fakeFetch(() => new TypeError('Failed to fetch')).fn });
    await expect(blocked.listQueues()).rejects.toMatchObject({ failure: 'blocked' });

    const old = new LiveSource({ fetch: fakeFetch(() => ({ status: 400, body: { BadRequest: 'unknown field' } })).fn });
    const err = await old.listCommands({ updated_since: 1 }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ failure: 'http', status: 400 });

    const html = new LiveSource({ fetch: fakeFetch(() => ({ text: '<html>' })).fn });
    await expect(html.listQueues()).rejects.toMatchObject({ failure: 'parse' });

    // A 404 is only allowed when looking up one command.
    const gone = new LiveSource({ fetch: fakeFetch(() => ({ status: 404 })).fn });
    await expect(gone.listQueues()).rejects.toMatchObject({ failure: 'http', status: 404 });
  });

  it('gives up on a call that takes too long', async () => {
    const hang = ((_: unknown, init?: RequestInit) =>
      new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))) as typeof fetch;
    const s = new LiveSource({ fetch: hang, timeoutMs: 20 });
    await expect(s.listQueues()).rejects.toMatchObject({ failure: 'timeout' });
  });
});

describe('LiveSource timeouts', () => {
  it('gives up on an answer whose body stalls after the headers', async () => {
    // Headers arrive at once, then the body never finishes.
    const stalled = (async () =>
      new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('{"items":')) }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    const s = new LiveSource({ fetch: stalled, timeoutMs: 20 });
    await expect(s.listQueues()).rejects.toMatchObject({ failure: 'timeout' });
  });

  it('lets polling carry on after a stalled answer', async () => {
    let stall = true;
    const answer = fakeApi([cmd('a', 1)]);
    const fn = (async (input: RequestInfo | URL) => {
      if (stall) return new Response(new ReadableStream({ start: () => undefined }), { status: 200 });
      const out = answer(new URL(String(input), 'http://page.test')) as { body?: unknown };
      return new Response(JSON.stringify(out.body ?? null), { status: 200 });
    }) as typeof fetch;
    const store = new Store();
    const poller = new Poller(new LiveSource({ fetch: fn, timeoutMs: 20 }), store);
    await expect(poller.poll()).rejects.toMatchObject({ failure: 'timeout' });
    stall = false;
    await poller.poll();
    expect(store.get('a')).toBeDefined();
  });
});

describe('Recorded AntTP responses', () => {
  it('parse every command and keep their IDs as strings', () => {
    const page = normalisePage(recorded, normaliseCommand);
    expect(page.items.length).toBe(recorded.items.length);
    for (const c of page.items) {
      expect(typeof c.id).toBe('string');
      expect(c.id).toMatch(/^\d+$/);
    }
    const dup = page.items.find((c) => c.stage === 'DUPLICATE');
    expect(dup?.state).toBe('ABORTED');
    const chunk = page.items.find((c) => c.name === 'CreateChunkCommand' && c.batch_ids.length);
    expect(chunk?.progress).toEqual({ stored: 1, total: 1 });
  });

  it('read the IDs from the command summaries in `current`', () => {
    const q = normaliseQueue({ type: 'KEYED', lane: 1, capacity: 128, waiting: 2, current: [{ id: '2161', name: 'UpdatePointerCommand', stage: 'BLOCKED', blocked_by: ['2160'] }] });
    expect(q?.current).toEqual(['2161']);
    const all = normalisePage(fixture('queues.json'), normaliseQueue).items;
    expect(all.map((x) => `${x.type}:${x.lane}`)).toContain('UNORDERED:0');
  });
});

describe('Poller with LiveSource', () => {
  it('loads the recorded commands, then only what changes', async () => {
    const all = recorded.items.map((c) => ({ ...c }));
    const { fn, urls } = fakeFetch(fakeApi(all));
    const store = new Store();
    const poller = new Poller(new LiveSource({ fetch: fn }), store);
    await poller.poll();
    expect(store.entries.size).toBe(all.length);

    const latest = Math.max(...all.map((c) => c.updated_at as number));
    all.push(cmd('999999999999999999999999999999999999', latest + 10, { name: 'CreatePublicDataCommand', state: 'RUNNING', stage: 'PAYING' }));
    urls.length = 0;
    const result = await poller.poll();
    expect(urls.some((u) => u.includes(`updated_since=${latest}`))).toBe(true);
    expect(result?.changed).toEqual(['999999999999999999999999999999999999']);
  });

  it('pages past a full page of commands changed in the same millisecond', async () => {
    const all: Record<string, unknown>[] = [];
    const store = new Store();
    const poller = new Poller(new LiveSource({ fetch: fakeFetch(fakeApi(all, 3)).fn }), store);
    await poller.poll();
    for (let i = 0; i < 7; i++) all.push(cmd(`id-${i}`, 100));
    all.push(cmd('later', 101));
    await poller.poll();
    expect(store.entries.size).toBe(8);
  });

  it('animates through steps missed between polls', async () => {
    const all = [cmd('a', 100)];
    const store = new Store();
    const poller = new Poller(new LiveSource({ fetch: fakeFetch(fakeApi(all)).fn }), store);
    await poller.poll();
    // Between polls it was quoted and paid for, and is now storing.
    Object.assign(all[0], { state: 'RUNNING', stage: 'STORING', running_at: 150, updated_at: 200, batch_ids: ['b1'] });
    const result = await poller.poll();
    const t = result?.transitions.find((x) => x.id === 'a');
    expect(t?.from).toBe('QUEUED');
    expect(t?.to).toBe('STORING');
    expect(t?.path.length).toBeGreaterThan(0);
    expect(store.get('a')?.history.some((h) => h.inferred)).toBe(true);
  });

  it('keeps commands with states, stages, queues and fields it doesn’t know', async () => {
    const all = [
      cmd('x', 100, { state: 'HIBERNATING', stage: 'DREAMING', queue: { type: 'SHARED', lane: 0 }, colour: 'blue' }),
      cmd('y', 101, { stage: 'NEEDS_APPROVAL', error: { kind: 'SOMETHING_NEW', message: '<b>hi</b>' } }),
    ];
    const store = new Store();
    await new Poller(new LiveSource({ fetch: fakeFetch(fakeApi(all)).fn }), store).poll();
    expect(store.get('x')?.stage).toBe('UNKNOWN');
    expect(store.get('x')?.cmd.queue?.type).toBe('SHARED');
    expect(store.get('y')?.stage).toBe('NEEDS_APPROVAL');
    expect(store.get('y')?.cmd.error?.message).toBe('<b>hi</b>');
  });

  it('starts from the beginning when AntTP has no commands yet, whatever this clock says', async () => {
    const all: Record<string, unknown>[] = [];
    const { fn, urls } = fakeFetch(fakeApi(all));
    const store = new Store();
    // The browser's clock is far ahead of AntTP's.
    const poller = new Poller(new LiveSource({ fetch: fn, now: () => 10_000_000 }), store);
    await poller.poll();
    all.push(cmd('a', 500));
    await poller.poll();
    expect(urls.at(-2)).toContain('updated_since=0');
    expect(store.get('a')).toBeDefined();
  });

  it('drops a poll that finishes after it was stopped', async () => {
    const store = new Store();
    const poller = new Poller(new LiveSource({ fetch: fakeFetch(fakeApi([cmd('a', 1)])).fn }), store);
    const pending = poller.poll();
    poller.stop();
    expect(await pending).toBeNull();
    expect(store.entries.size).toBe(0);
  });
});

describe('pageOrigin', () => {
  it('gives the http:// form to add to --cors-allowed-origins', () => {
    expect(pageOrigin('anttp://antpatrol')).toBe('http://antpatrol');
    expect(pageOrigin('http://localhost:18888')).toBe('http://localhost:18888');
    expect(pageOrigin('null')).toBeNull();
  });
});
