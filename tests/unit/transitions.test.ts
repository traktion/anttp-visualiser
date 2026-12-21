import { describe, expect, it } from 'vitest';
import { normaliseCommand } from '../../src/data/normalise';
import type { Command } from '../../src/data/types';
import { inferPath } from '../../src/model/transitions';

const cmd = (over: Record<string, unknown>): Command => normaliseCommand({ id: '1', running_at: 5, ...over })!;

describe('inferPath', () => {
  it('fills in the running stages of an upload that finished between polls', () => {
    expect(inferPath('QUEUED', 'COMPLETED', cmd({ batch_ids: ['b'], progress: { stored: 3, total: 3 } }))).toEqual([
      'BATCHING',
      'QUOTING',
      'PAYING',
      'STORING',
    ]);
  });

  it('uses EXECUTING for a write with no payment', () => {
    expect(inferPath('QUEUED', 'COMPLETED', cmd({}))).toEqual(['EXECUTING']);
  });

  it('fills in skipped running stages', () => {
    expect(inferPath('BATCHING', 'STORING', cmd({}))).toEqual(['QUOTING', 'PAYING']);
    expect(inferPath('QUOTING', 'PAYING', cmd({}))).toEqual([]);
  });

  it('joins the queue after approval or a restore', () => {
    expect(inferPath('NEEDS_APPROVAL', 'EXECUTING', cmd({}))).toEqual(['QUEUED']);
    expect(inferPath('OFFLINE', 'QUOTING', cmd({}))).toEqual(['QUEUED']);
  });

  it('adds nothing when the command never ran', () => {
    expect(inferPath('QUEUED', 'CANCELLED', cmd({ running_at: null }))).toEqual([]);
    expect(inferPath('NEEDS_APPROVAL', 'CANCELLED', cmd({ running_at: null }))).toEqual([]);
  });
});
