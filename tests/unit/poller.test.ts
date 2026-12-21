import { describe, expect, it } from 'vitest';
import type { CommandSource } from '../../src/data/source';
import type { CommandQuery } from '../../src/data/types';
import { Poller } from '../../src/model/poller';
import { Store } from '../../src/model/store';

const raw = (id: string, at: number) => ({ id, name: 'CreateChunkCommand', state: 'WAITING', stage: 'QUEUED', waiting_at: at, updated_at: at });

/** A source with a fixed list of commands, paged like the API, oldest change first. */
function source(all: Record<string, unknown>[], limitCap: number): CommandSource {
  return {
    kind: 'live',
    async listCommands(q: CommandQuery) {
      let list = all.filter((c) => typeof c.updated_at !== 'number' || q.updated_since === undefined || (c.updated_at as number) >= (q.updated_since as number));
      if (q.state) list = list.filter((c) => (q.state as string[]).includes(c.state as string));
      if (q.order === 'desc') list = [...list].reverse();
      const limit = Math.min((q.limit as number) ?? limitCap, limitCap);
      const offset = (q.offset as number) ?? 0;
      return { items: list.slice(offset, offset + limit), total: list.length, limit, offset };
    },
    async getCommand() {
      return null;
    },
    async listQueues() {
      return [];
    },
    now: () => 0,
  };
}

describe('Poller', () => {
  it('keeps paging past a full page that has an invalid entry', async () => {
    const store = new Store();
    const all: Record<string, unknown>[] = [];
    const s = source(all, 4);
    const poller = new Poller(s, store);
    await poller.poll();

    // One full page with a broken entry, then a second page.
    all.push(raw('a', 10), { name: 'no id', updated_at: 11 }, raw('b', 12), raw('c', 13), raw('d', 14), raw('e', 15));
    await poller.poll();
    expect([...store.entries.keys()].sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});
