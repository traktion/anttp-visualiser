import { describe, expect, it } from 'vitest';
import { normaliseCommand } from '../../src/data/normalise';
import { Store } from '../../src/model/store';

const c = (id: string, over: Record<string, unknown>) => normaliseCommand({ id, name: 'CreateChunkCommand', running_at: null, ...over })!;

describe('Store', () => {
  it('reports new commands and stage changes, with inferred steps in the history', () => {
    const s = new Store();
    const first = s.merge([c('a', { state: 'WAITING', stage: 'QUEUED', updated_at: 100, waiting_at: 100 })], 100);
    expect(first.transitions).toEqual([{ id: 'a', from: null, to: 'QUEUED', path: [] }]);

    const second = s.merge([c('a', { state: 'COMPLETED', updated_at: 400, running_at: 200, terminated_at: 400 })], 400);
    expect(second.transitions[0]).toMatchObject({ from: 'QUEUED', to: 'COMPLETED', path: ['EXECUTING'] });
    const h = s.get('a')!.history;
    expect(h.map((x) => [x.stage, x.inferred])).toEqual([
      ['QUEUED', false],
      ['EXECUTING', true],
      ['COMPLETED', false],
    ]);
    expect(h[1].at).toBeGreaterThan(100);
    expect(h[1].at).toBeLessThan(400);
  });

  it('ignores repeats and older copies', () => {
    const s = new Store();
    s.merge([c('a', { state: 'RUNNING', stage: 'PAYING', updated_at: 200 })], 200);
    expect(s.merge([c('a', { state: 'RUNNING', stage: 'PAYING', updated_at: 200 })], 200).changed).toEqual([]);
    expect(s.merge([c('a', { state: 'WAITING', stage: 'QUEUED', updated_at: 100 })], 200).changed).toEqual([]);
    expect(s.get('a')!.stage).toBe('PAYING');
  });

  it('marks commands that had finished before they were seen', () => {
    const s = new Store();
    s.merge([c('a', { state: 'COMPLETED', updated_at: 1 })], 1);
    expect(s.get('a')!.finishedBeforeSeen).toBe(true);
  });

  it('forgets the oldest finished commands', () => {
    const s = new Store();
    s.maxFinished = 2;
    s.merge(
      [1, 2, 3].map((n) => c(`f${n}`, { state: 'FAILED', updated_at: n, terminated_at: n })).concat(c('w', { state: 'WAITING', updated_at: 0 })),
      4,
    );
    expect([...s.entries.keys()].sort()).toEqual(['f2', 'f3', 'w']);
  });
});
