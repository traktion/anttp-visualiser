import { queryString, type CommandSource } from '../source';
import type { CommandQuery } from '../types';

/**
 * Why a call to the API failed.
 *
 * - `blocked`: no response could be read. The browser hides the reason, so this is either CORS
 *   (the page's origin isn't in `--cors-allowed-origins`) or AntTP not being reachable at all.
 * - `http`: AntTP answered with an error status.
 * - `parse`: the response wasn't JSON.
 * - `timeout`: no answer in time.
 */
export type ApiFailure = 'blocked' | 'http' | 'parse' | 'timeout';

export class ApiError extends Error {
  constructor(
    readonly failure: ApiFailure,
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface LiveOptions {
  /** Where the API is served. Scheme-relative, so it works at both `anttp://` and `http://`. */
  base?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}

/**
 * Reads AntTP's commands API (traktion/AntTP#312, #313, #314). It returns the raw JSON, which
 * goes through the same parsing as the demo's. It only ever reads: cancelling, retrying and
 * approving are done in `chrome://queue`.
 */
export class LiveSource implements CommandSource {
  readonly kind = 'live' as const;
  readonly base: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly clock: () => number;

  constructor(opts: LiveOptions = {}) {
    this.base = (opts.base ?? '//v1.rest.api').replace(/\/+$/, '');
    // Bound, as some browsers refuse a `fetch` called on another object.
    this.fetchFn = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.clock = opts.now ?? Date.now;
  }

  now(): number {
    return this.clock();
  }

  listCommands(query: CommandQuery): Promise<unknown> {
    return this.get(`/commands${queryString(query)}`);
  }

  getCommand(id: string): Promise<unknown | null> {
    return this.get(`/commands/${encodeURIComponent(id)}`, true);
  }

  listQueues(): Promise<unknown> {
    return this.get('/queues');
  }

  private async get(path: string, allow404 = false): Promise<unknown> {
    const controller = new AbortController();
    // The timeout covers reading the body too, so a stalled answer can't hold up polling for good.
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const timedOut = (): ApiError => new ApiError('timeout', `No answer from ${this.base} in ${this.timeoutMs / 1000}s`);
    try {
      let res: Response;
      try {
        res = await this.fetchFn(this.base + path, {
          headers: { Accept: 'application/json' },
          // The page never sends cookies or other credentials to the API.
          credentials: 'omit',
          cache: 'no-store',
          signal: controller.signal,
        });
      } catch (e) {
        if (controller.signal.aborted) throw timedOut();
        throw new ApiError('blocked', `Couldn’t read ${this.base}: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (allow404 && res.status === 404) return null;
      if (!res.ok) throw new ApiError('http', `${this.base}${path.split('?')[0]} answered ${res.status}`, res.status);
      const aborted = new Promise<never>((_, reject) => {
        if (controller.signal.aborted) reject(timedOut());
        controller.signal.addEventListener('abort', () => reject(timedOut()), { once: true });
      });
      try {
        // Racing the abort as well, in case a body stream ignores the signal.
        return await Promise.race([res.json(), aborted]);
      } catch (e) {
        if (e instanceof ApiError) throw e;
        if (controller.signal.aborted) throw timedOut();
        throw new ApiError('parse', `${this.base}${path.split('?')[0]} didn’t answer with JSON`, res.status);
      }
    } finally {
      clearTimeout(timer);
    }
  }
}
