import type { CommandSource } from '../source';
import type { CommandQuery } from '../types';
import { findScenario, type Scenario } from './scenarios';
import { Simulator, type ApiCommand } from './simulator';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1000;

export interface DemoOptions {
  seed: number;
  scenario: string;
  speed?: number;
  paused?: boolean;
  /** Virtual ms to run before the page shows anything, so the scene isn't empty at first. */
  warmUp?: number;
}

/**
 * Serves made-up commands with the same query rules as `GET /commands` (traktion/AntTP#314).
 * It never calls the network.
 */
export class DemoSource implements CommandSource {
  readonly kind = 'demo' as const;
  readonly sim: Simulator;
  readonly scenario: Scenario;
  readonly seed: number;
  speed: number;
  paused: boolean;
  /** Wall-clock time not yet run, as the simulator moves in whole steps. */
  private carry = 0;

  constructor(opts: DemoOptions) {
    this.seed = opts.seed;
    this.scenario = findScenario(opts.scenario);
    this.sim = new Simulator(opts.seed, this.scenario.lanes);
    this.sim.setDriver(this.scenario.start(this.sim));
    this.speed = opts.speed ?? 1;
    this.paused = opts.paused ?? false;
    if (opts.warmUp) this.sim.advance(opts.warmUp);
  }

  /** Moves the demo on by `realMs` of wall-clock time, at the current speed. */
  tick(realMs: number): void {
    if (this.paused) return;
    this.carry += Math.min(realMs, 1000) * this.speed;
    const whole = Math.floor(this.carry / 100) * 100;
    if (whole > 0) {
      this.sim.advance(whole);
      this.carry -= whole;
    }
  }

  now(): number {
    return this.sim.now;
  }

  async listCommands(q: CommandQuery): Promise<unknown> {
    let items = this.sim.list();
    const match = (values: string[] | undefined, value: string | null): boolean =>
      !values || values.length === 0 || (value !== null && values.includes(value));
    items = items.filter(
      (c) =>
        match(q.state, c.state) &&
        match(q.stage, c.stage) &&
        match(q.queue, c.queue.type) &&
        match(q.name, c.name) &&
        (q.address === undefined || c.payload.address === q.address) &&
        (q.batch_id === undefined || c.batch_ids.includes(q.batch_id)) &&
        (q.from === undefined || (c.waiting_at ?? 0) >= q.from) &&
        (q.to === undefined || (c.waiting_at ?? 0) <= q.to) &&
        (q.updated_since === undefined || c.updated_at >= q.updated_since),
    );
    if (q.updated_since !== undefined) {
      // Polling results are oldest change first, so a client can carry on after a full page.
      items.sort((a, b) => a.updated_at - b.updated_at || cmpId(a, b));
    } else {
      const dir = q.order === 'asc' ? 1 : -1;
      items.sort((a, b) => dir * ((a.waiting_at ?? 0) - (b.waiting_at ?? 0) || cmpId(a, b)));
    }
    const limit = Math.min(Math.max(1, q.limit ?? DEFAULT_LIMIT), MAX_LIMIT);
    const offset = Math.max(0, q.offset ?? 0);
    return clone({ items: items.slice(offset, offset + limit), total: items.length, limit, offset });
  }

  async getCommand(id: string): Promise<unknown | null> {
    const c = this.sim.get(id);
    return c ? clone(c) : null;
  }

  async listQueues(): Promise<unknown> {
    const items = this.sim.queues();
    return clone({ items, total: items.length, limit: items.length, offset: 0 });
  }
}

const cmpId = (a: ApiCommand, b: ApiCommand): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Copies, as a network response would, so the page can never change the simulator's state. */
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
