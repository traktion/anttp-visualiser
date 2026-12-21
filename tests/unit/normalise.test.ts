import { describe, expect, it } from 'vitest';
import { normaliseCommand, normalisePage, normaliseQueue, visualStage } from '../../src/data/normalise';

describe('normaliseCommand', () => {
  it('parses the example from traktion/AntTP#313', () => {
    const c = normaliseCommand({
      id: '2170123456789012345678901234567890',
      name: 'CreatePublicDataCommand',
      state: 'RUNNING',
      stage: 'RETRYING',
      waiting_at: 1765650000000,
      running_at: 1765650004000,
      terminated_at: null,
      updated_at: 1765650060000,
      queue: { type: 'BULK', lane: 0 },
      blocked_by: [],
      attempt: 3,
      max_attempts: 6,
      next_attempt_at: 1765650069000,
      error: { kind: 'RECOVERABLE', message: '12 chunks not stored yet', at: 1765650060000 },
      restored: true,
      payload: { address: 'ab12', size: 209715200, chunks: 53 },
      progress: { stored: 41, total: 53 },
      batch_ids: ['b1', 'b2'],
    })!;
    expect(c.id).toBe('2170123456789012345678901234567890');
    expect(c.queue).toEqual({ type: 'BULK', lane: 0 });
    expect(c.error?.kind).toBe('RECOVERABLE');
    expect(c.progress).toEqual({ stored: 41, total: 53 });
    expect(c.batch_ids).toEqual(['b1', 'b2']);
    expect(c.restored).toBe(true);
    expect(visualStage(c)).toBe('RETRYING');
  });

  it('copes with a bare command from before #313', () => {
    const c = normaliseCommand({ id: 12, name: 'X', state: 'waiting', properties: { a: 1 } })!;
    expect(c.id).toBe('12');
    expect(c.state).toBe('WAITING');
    expect(c.stage).toBeNull();
    expect(c.queue).toBeNull();
    expect(c.blocked_by).toEqual([]);
    expect(visualStage(c)).toBe('QUEUED');
  });

  it('keeps unknown states, stages and queue types', () => {
    const c = normaliseCommand({ id: 'a', state: 'HIBERNATING', stage: 'DREAMING', queue: { type: 'SHINY', lane: '2' } })!;
    expect(c.queue).toEqual({ type: 'SHINY', lane: 2 });
    expect(visualStage(c)).toBe('UNKNOWN');
    expect(visualStage({ state: 'RUNNING', stage: 'DREAMING' })).toBe('EXECUTING');
    expect(visualStage({ state: 'ABORTED', stage: 'SOMETHING_NEW' })).toBe('ABORTED');
  });

  it('rejects things without an id, and junk values', () => {
    expect(normaliseCommand(null)).toBeNull();
    expect(normaliseCommand([])).toBeNull();
    expect(normaliseCommand({ name: 'x' })).toBeNull();
    const c = normaliseCommand({ id: 'x', blocked_by: 'nope', progress: { stored: 5, total: 0 }, attempt: 'lots' })!;
    expect(c.blocked_by).toEqual([]);
    expect(c.progress).toBeNull();
    expect(c.attempt).toBeNull();
  });

  it('keeps hostile text as plain strings', () => {
    const c = normaliseCommand({ id: 'x', error: { kind: 'unrecoverable', message: '<img src=x onerror=alert(1)>' } })!;
    expect(c.error).toEqual({ kind: 'UNRECOVERABLE', message: '<img src=x onerror=alert(1)>', at: null });
  });

  it('accepts the singular batch_id from the #298 draft', () => {
    expect(normaliseCommand({ id: 'x', batch_id: 'b9' })!.batch_ids).toEqual(['b9']);
  });
});

describe('normalisePage', () => {
  it('parses a page and drops bad items', () => {
    const p = normalisePage({ items: [{ id: 'a' }, 7, { id: 'b' }], total: 10, limit: 3, offset: 0 }, normaliseCommand);
    expect(p.items.map((c) => c.id)).toEqual(['a', 'b']);
    expect(p.total).toBe(10);
    expect(p.received).toBe(3);
  });

  it('accepts a plain array', () => {
    const p = normalisePage([{ type: 'bulk', lane: 1, current: ['1', 2] }], normaliseQueue);
    expect(p.items[0]).toEqual({ type: 'BULK', lane: 1, capacity: null, waiting: null, current: ['1', '2'] });
  });
});

describe('visualStage for aborted commands', () => {
  it('treats an aborted command as finished, whatever stage it was left at', () => {
    expect(visualStage({ state: 'ABORTED', stage: 'QUEUED' })).toBe('ABORTED');
    expect(visualStage({ state: 'ABORTED', stage: 'BLOCKED' })).toBe('ABORTED');
    expect(visualStage({ state: 'ABORTED', stage: 'CANCELLED' })).toBe('CANCELLED');
    expect(visualStage({ state: 'ABORTED', stage: 'DUPLICATE' })).toBe('DUPLICATE');
  });
});
