import type { CommandQuery } from './types';

/**
 * Where commands come from. The demo simulator and (in phase 2) the live REST client both
 * implement this, and return raw JSON in the API's format, so the same parsing, polling and
 * drawing code is used for both.
 */
export interface CommandSource {
  readonly kind: 'demo' | 'live';
  /** `GET /commands` */
  listCommands(query: CommandQuery): Promise<unknown>;
  /** `GET /commands/{id}`. Resolves to null for a 404. */
  getCommand(id: string): Promise<unknown | null>;
  /** `GET /queues` */
  listQueues(): Promise<unknown>;
  /** The source's current time in ms, used for countdowns. Virtual time in demo mode. */
  now(): number;
}

/** Builds a query string, with repeated keys for several values (as in traktion/AntTP#314). */
export function queryString(q: CommandQuery): string {
  const p = new URLSearchParams();
  for (const [key, value] of Object.entries(q)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) for (const v of value) p.append(key, String(v));
    else p.append(key, String(value));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}
