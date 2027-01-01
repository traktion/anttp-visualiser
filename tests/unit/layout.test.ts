import { describe, expect, it } from 'vitest';
import { normaliseCommand, visualStage } from '../../src/data/normalise';
import type { Entry } from '../../src/model/store';
import { BATCH_FRONT_Z, BATCH_SPACING, HELTER, queueSpot } from '../../src/scene/geography';
import { CAPS, grid, LANE_FRONT_X, LANE_SLOT, layoutLanes, place, STATIONS } from '../../src/scene/layout';

const entry = (id: string, over: Record<string, unknown>): Entry => {
  const cmd = normaliseCommand({ id, name: 'CreateChunkCommand', ...over })!;
  return { cmd, stage: visualStage(cmd), history: [], finishedBeforeSeen: false };
};

describe('layoutLanes', () => {
  it('groups lanes by type, known types first, and centres them', () => {
    const lanes = layoutLanes(
      [
        { type: 'UNORDERED', lane: 0, capacity: 1, waiting: 0, current: [] },
        { type: 'BULK', lane: 1, capacity: 1, waiting: 0, current: [] },
        { type: 'BULK', lane: 0, capacity: 1, waiting: 0, current: [] },
      ],
      [entry('a', { state: 'WAITING', queue: { type: 'SPARKLY', lane: 0 } })],
    );
    expect(lanes.map((l) => l.label)).toEqual(['BULK 0', 'BULK 1', 'UNORDERED 0', 'SPARKLY 0']);
    expect(lanes[0].z + lanes[lanes.length - 1].z).toBeCloseTo(0);
  });

  it('puts commands with no queue in an UNKNOWN lane', () => {
    expect(layoutLanes([], [entry('a', { state: 'WAITING' })]).map((l) => l.key)).toEqual(['UNKNOWN:0']);
  });
});

describe('place', () => {
  it('queues in order, blocked first, and counts what does not fit', () => {
    const entries = Array.from({ length: CAPS.lane + 5 }, (_, i) =>
      entry(`q${i}`, { state: 'WAITING', stage: 'QUEUED', waiting_at: 100 + i, queue: { type: 'BULK', lane: 0 } }),
    );
    entries.push(entry('blocked', { state: 'WAITING', stage: 'BLOCKED', waiting_at: 500, queue: { type: 'BULK', lane: 0 } }));
    const lanes = layoutLanes([], entries);
    const r = place(entries, lanes, []);
    expect(r.placements.get('blocked')!.pos.x).toBe(LANE_FRONT_X);
    expect(r.placements.get('q0')!.pos.x).toBe(LANE_FRONT_X - LANE_SLOT);
    expect(r.placements.has(`q${CAPS.lane + 4}`)).toBe(false);
    expect(r.overflow.get('lane:BULK:0')).toBe(6);
  });

  it('uses the queue order from GET /queues when there is one', () => {
    const entries = [
      entry('a', { state: 'WAITING', stage: 'QUEUED', waiting_at: 1, queue: { type: 'BULK', lane: 0 } }),
      entry('b', { state: 'WAITING', stage: 'QUEUED', waiting_at: 2, queue: { type: 'BULK', lane: 0 } }),
    ];
    const r = place(entries, layoutLanes([], entries), [{ type: 'BULK', lane: 0, capacity: 1, waiting: 2, current: ['b', 'a'] }]);
    expect(r.placements.get('b')!.pos.x).toBeGreaterThan(r.placements.get('a')!.pos.x);
  });

  it('gathers ants by their latest payment batch, and puts failures on their backs', () => {
    const entries = [
      entry('x', { state: 'RUNNING', stage: 'BATCHING', batch_ids: ['batch-1', 'batch-2'] }),
      entry('y', { state: 'RUNNING', stage: 'BATCHING', batch_ids: ['batch-2'] }),
      entry('z', { state: 'RUNNING', stage: 'BATCHING', batch_ids: ['batch-1'] }),
      entry('f', { state: 'FAILED', error: { kind: 'UNRESOLVED' } }),
      entry('done', { state: 'COMPLETED' }),
    ];
    const r = place(entries, [], []);
    expect(r.placements.get('x')!.group).toBe('batch:batch-2');
    expect(r.placements.get('y')!.group).toBe('batch:batch-2');
    expect(r.placements.get('z')!.group).toBe('batch:batch-1');
    expect(r.placements.get('f')!.onBack).toBe(true);
    expect(r.placements.has('done')).toBe(false);
  });

  it('lines each batch up behind the stop line, oldest at the front', () => {
    const entries = [
      entry('b', { state: 'RUNNING', stage: 'BATCHING', batch_ids: ['batch-1'], waiting_at: 2 }),
      entry('a', { state: 'RUNNING', stage: 'BATCHING', batch_ids: ['batch-1'], waiting_at: 1 }),
      entry('c', { state: 'RUNNING', stage: 'BATCHING', batch_ids: ['batch-2'], waiting_at: 3 }),
    ];
    const r = place(entries, [], []);
    const [a, b, c] = ['a', 'b', 'c'].map((id) => r.placements.get(id)!.pos);
    expect(a).toEqual({ x: b.x, z: BATCH_FRONT_Z });
    expect(b.z).toBe(BATCH_FRONT_Z + BATCH_SPACING);
    expect(c.x).not.toBe(a.x);
  });

  it('queues retrying ants for the helter skelter', () => {
    const entries = [0, 1, 2].map((i) => entry(`r${i}`, { state: 'WAITING', stage: 'RETRYING', waiting_at: i }));
    const r = place(entries, [], []);
    for (let i = 0; i < 3; i++) {
      const p = r.placements.get(`r${i}`)!;
      expect(p.ride).toBe(true);
      expect(p.pos).toEqual(queueSpot(i * HELTER.spacing));
    }
  });

  it('shows storing progress along the road', () => {
    const r = place(
      [
        entry('slow', { state: 'RUNNING', stage: 'STORING', progress: { stored: 1, total: 10 } }),
        entry('fast', { state: 'RUNNING', stage: 'STORING', progress: { stored: 9, total: 10 } }),
      ],
      [],
      [],
    );
    expect(r.placements.get('fast')!.pos.x).toBeGreaterThan(r.placements.get('slow')!.pos.x);
  });
});

describe('grid', () => {
  it('centres a single item, and short last rows', () => {
    expect(grid(STATIONS.retry, 0, 1, 4, 3)).toEqual(STATIONS.retry);
    const a = grid({ x: 0, z: 0 }, 4, 5, 4, 2);
    expect(a.x).toBe(0);
  });
});
