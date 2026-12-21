import { describe, expect, it } from 'vitest';
import { DemoSource } from '../../src/data/demo/demoSource';
import { SCENARIOS } from '../../src/data/demo/scenarios';
import { normaliseCommand, normalisePage, visualStage } from '../../src/data/normalise';
import { Store } from '../../src/model/store';
import { Poller } from '../../src/model/poller';

const snapshot = (d: DemoSource) => JSON.stringify(d.sim.list());

describe('demo simulator', () => {
  it('repeats the same run for the same seed', () => {
    const a = new DemoSource({ seed: 42, scenario: 'normal' });
    const b = new DemoSource({ seed: 42, scenario: 'normal' });
    a.sim.advance(60_000);
    b.sim.advance(60_000);
    expect(snapshot(a)).toBe(snapshot(b));
    const c = new DemoSource({ seed: 43, scenario: 'normal' });
    c.sim.advance(60_000);
    expect(snapshot(c)).not.toBe(snapshot(a));
  });

  it('gives the same run however the time is split into frames', () => {
    const a = new DemoSource({ seed: 7, scenario: 'retries' });
    const b = new DemoSource({ seed: 7, scenario: 'retries' });
    for (let i = 0; i < 1000; i++) b.tick(30 + (i % 7));
    a.sim.advance(b.sim.now - a.sim.now);
    expect(b.sim.now).toBe(a.sim.now);
    expect(snapshot(b)).toBe(snapshot(a));
  });

  it('reaches every stage and error kind on a normal day', () => {
    const seen = new Set<string>();
    const errors = new Set<string>();
    const queues = new Set<string>();
    const d = new DemoSource({ seed: 1, scenario: 'normal' });
    d.sim.maxHistory = 100_000;
    for (let t = 0; t < 600; t++) {
      d.sim.advance(1000);
      for (const c of d.sim.list()) {
        seen.add(visualStage(normaliseCommand(c)!));
        if (c.error) errors.add(c.error.kind);
        queues.add(c.queue.type);
      }
    }
    for (const s of ['NEEDS_APPROVAL', 'OFFLINE', 'QUEUED', 'BLOCKED', 'EXECUTING', 'BATCHING', 'QUOTING', 'PAYING', 'STORING', 'CHECKING_PAYMENT', 'RETRYING', 'COMPLETED', 'FAILED', 'DUPLICATE', 'CANCELLED'])
      expect(seen, s).toContain(s);
    expect([...errors].sort()).toEqual(['RECOVERABLE', 'UNRECOVERABLE', 'UNRESOLVED']);
    expect([...queues].sort()).toEqual(['BULK', 'KEYED', 'UNORDERED']);
  });

  it.each(SCENARIOS.map((s) => s.id))('runs the %s scenario', (id) => {
    const d = new DemoSource({ seed: 3, scenario: id });
    d.sim.advance(90_000);
    expect(d.sim.list().length).toBeGreaterThan(0);
  });

  it('shows blocked commands with lines to what they wait for', () => {
    const d = new DemoSource({ seed: 5, scenario: 'blocked' });
    let blocked = 0;
    for (let i = 0; i < 120 && blocked === 0; i++) {
      d.sim.advance(1000);
      blocked = d.sim.list().filter((c) => c.stage === 'BLOCKED' && c.blocked_by.length > 0).length;
    }
    expect(blocked).toBeGreaterThan(0);
  });

  it('pages and filters like the API', async () => {
    const d = new DemoSource({ seed: 9, scenario: 'thousands' });
    d.sim.advance(20_000);
    const all = d.sim.list().length;
    expect(all).toBeGreaterThan(1000);
    const page = normalisePage(await d.listCommands({}), normaliseCommand);
    expect(page.items).toHaveLength(100);
    expect(page.total).toBe(all);
    const capped = (await d.listCommands({ limit: 5000 })) as { limit: number };
    expect(capped.limit).toBe(1000);
    const failed = normalisePage(await d.listCommands({ state: ['FAILED', 'ABORTED'], limit: 1000 }), normaliseCommand);
    expect(failed.items.every((c) => c.state === 'FAILED' || c.state === 'ABORTED')).toBe(true);
    const since = d.sim.now - 2000;
    const changed = normalisePage(await d.listCommands({ updated_since: since, limit: 1000 }), normaliseCommand).items;
    expect(changed.every((c, i) => c.updated_at! >= since && (i === 0 || c.updated_at! >= changed[i - 1].updated_at!))).toBe(true);
  });

  it('polls every change through the API, across full pages', async () => {
    const d = new DemoSource({ seed: 11, scenario: 'thousands' });
    const store = new Store();
    store.maxFinished = 1_000_000;
    d.sim.maxHistory = 1_000_000;
    const poller = new Poller(d, store);
    await poller.poll();
    for (let i = 0; i < 10; i++) {
      d.sim.advance(2000);
      await poller.poll();
    }
    for (const c of d.sim.list()) {
      const e = store.get(c.id);
      expect(e, c.id).toBeDefined();
      expect(e!.cmd.updated_at).toBe(c.updated_at);
    }
  });
});
