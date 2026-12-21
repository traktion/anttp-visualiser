import { normaliseCommand, normalisePage, normaliseQueue } from '../data/normalise';
import type { CommandSource } from '../data/source';
import type { Command } from '../data/types';
import type { MergeResult, Store } from './store';

const PAGE = 1000;
/** Stops a runaway loop if a source keeps returning full pages. */
const MAX_PAGES = 50;
/** Finished commands fetched when the page starts, to fill the colony and the mishaps patch. */
const INITIAL_HISTORY = 300;

/**
 * Fetches what has changed since the last poll (`updated_since`, traktion/AntTP#314) and merges it
 * into the store. Results come oldest change first, so after a full page it carries on from the
 * last `updated_at`. The boundary is inclusive, so the store ignores repeats.
 */
export class Poller {
  private cursor: number | null = null;
  private busy = false;
  private stopped = false;

  constructor(
    private readonly source: CommandSource,
    private readonly store: Store,
  ) {}

  async poll(): Promise<MergeResult | null> {
    if (this.busy || this.stopped) return null;
    this.busy = true;
    try {
      const now = this.source.now();
      const commands = this.cursor === null ? await this.initial() : await this.changesSince(this.cursor);
      const queues = normalisePage(await this.source.listQueues(), normaliseQueue);
      // A slow live poll may finish after the page has switched source. Drop it.
      if (this.stopped) return null;
      this.store.queues = queues.items;
      const result = this.store.merge(commands, now);
      const latest = this.store.latestUpdate();
      if (latest !== null) this.cursor = Math.max(this.cursor ?? 0, latest);
      // With no commands at all, poll from the start, rather than from this browser's clock,
      // which may be ahead of AntTP's.
      else if (this.cursor === null) this.cursor = 0;
      return result;
    } finally {
      this.busy = false;
    }
  }

  /** Stops this poller for good. A poll already under way changes nothing. */
  stop(): void {
    this.stopped = true;
  }

  reset(): void {
    this.cursor = null;
  }

  /** Every unfinished command, plus the newest finished ones. */
  private async initial(): Promise<Command[]> {
    const active = await this.allPages({ state: ['WAITING', 'RUNNING'] });
    const recent = normalisePage(await this.source.listCommands({ limit: INITIAL_HISTORY, order: 'desc' }), normaliseCommand).items;
    const byId = new Map<string, Command>();
    for (const c of [...recent.reverse(), ...active]) byId.set(c.id, c);
    return [...byId.values()];
  }

  private async allPages(filter: { state: string[] }): Promise<Command[]> {
    const out: Command[] = [];
    for (let offset = 0, i = 0; i < MAX_PAGES; i++) {
      const page = normalisePage(await this.source.listCommands({ ...filter, limit: PAGE, offset, order: 'asc' }), normaliseCommand);
      out.push(...page.items);
      offset += page.received;
      if (page.received === 0 || offset >= page.total) break;
    }
    return out;
  }

  private async changesSince(since: number): Promise<Command[]> {
    const out: Command[] = [];
    let cursor = since;
    let offset = 0;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = normalisePage(await this.source.listCommands({ updated_since: cursor, limit: PAGE, offset }), normaliseCommand);
      out.push(...page.items);
      // Page by what the API sent, as invalid entries are dropped from `items`.
      if (page.received < page.limit || page.received === 0) break;
      const last = page.items[page.items.length - 1]?.updated_at ?? cursor;
      if (last === cursor) offset += page.received;
      else {
        cursor = last;
        offset = 0;
      }
    }
    return out;
  }
}
