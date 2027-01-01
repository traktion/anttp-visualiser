import { Rng } from './rng';

/**
 * A made-up AntTP command executor, for demo mode and tests.
 *
 * It produces commands in the API's JSON format (traktion/AntTP#313), moving them through lanes
 * and stages much as AntTP does. It runs in fixed virtual-time steps and only uses its seeded
 * PRNG, so the same seed and scenario always give the same run.
 */

export const STEP_MS = 100;
/** Virtual start time: 2026-01-01T00:00:00Z. */
export const EPOCH = 1_767_225_600_000;
export const MAX_ATTEMPTS = 6;
/** Seconds to wait before each retry, as in AntTP. */
export const BACKOFF_S = [1, 4, 9, 16, 25];
const CHUNK_SIZE = 4 * 1024 * 1024;
const BATCH_SIZE = 64;

/** Raw command, in the API's JSON format. */
export interface ApiCommand {
  id: string;
  name: string;
  state: string;
  stage: string | null;
  waiting_at: number | null;
  running_at: number | null;
  terminated_at: number | null;
  updated_at: number;
  queue: { type: string; lane: number };
  blocked_by: string[];
  attempt: number;
  max_attempts: number;
  next_attempt_at: number | null;
  error: { kind: string; message: string; at: number } | null;
  restored: boolean;
  payload: { address?: string; target?: string; size?: number; chunks?: number };
  progress: { stored: number; total: number } | null;
  batch_ids: string[];
}

export interface ApiQueue {
  type: string;
  lane: number;
  capacity: number;
  waiting: number;
  /** As in `GET /queues`: a short summary of each command, not just its ID. */
  current: { id: string; name: string; stage: string | null; blocked_by: string[] }[];
}

export type QueueType = 'BULK' | 'KEYED' | 'UNORDERED';

export interface LaneDef {
  type: QueueType;
  lane: number;
  capacity: number;
  /** How many commands may run at once. */
  concurrency: number;
}

export const DEFAULT_LANES: LaneDef[] = [
  { type: 'BULK', lane: 0, capacity: 64, concurrency: 1 },
  { type: 'BULK', lane: 1, capacity: 64, concurrency: 1 },
  { type: 'KEYED', lane: 0, capacity: 128, concurrency: 1 },
  { type: 'KEYED', lane: 1, capacity: 128, concurrency: 1 },
  { type: 'KEYED', lane: 2, capacity: 128, concurrency: 1 },
  { type: 'KEYED', lane: 3, capacity: 128, concurrency: 1 },
  { type: 'UNORDERED', lane: 0, capacity: 256, concurrency: 8 },
];

type Flow = 'upload' | 'paid' | 'simple';

export interface CommandKind {
  name: string;
  queue: QueueType;
  flow: Flow;
  /** Has a pointer-style target rather than just an address. */
  target?: boolean;
  /** Size range in bytes, picked log-uniformly. */
  size?: [number, number];
}

export const KINDS: Record<string, CommandKind> = {
  CreatePublicDataCommand: { name: 'CreatePublicDataCommand', queue: 'BULK', flow: 'upload', size: [20_000, 600_000_000] },
  CreateArchiveCommand: { name: 'CreateArchiveCommand', queue: 'BULK', flow: 'upload', size: [100_000, 300_000_000] },
  CreateChunkCommand: { name: 'CreateChunkCommand', queue: 'UNORDERED', flow: 'upload', size: [1_000, CHUNK_SIZE] },
  CreatePointerCommand: { name: 'CreatePointerCommand', queue: 'KEYED', flow: 'paid', target: true },
  UpdatePointerCommand: { name: 'UpdatePointerCommand', queue: 'KEYED', flow: 'simple', target: true },
};

/** What goes wrong with a command, decided when it is made. */
export type Fault =
  | 'none'
  | 'retry'
  | 'retry-fail'
  | 'unclear-ok'
  | 'unclear-fail'
  | 'fail'
  | 'duplicate'
  | 'cancel';

export interface SpawnOptions {
  kind: string;
  fault?: Fault;
  /** Held with NEEDS_APPROVAL first; `approve` decides what happens to it. */
  approval?: 'approve' | 'reject';
  size?: number;
  /** Writes to this address. Commands to the same address in other lanes wait for earlier ones. */
  address?: string;
  /** Restored from disk after a restart: starts OFFLINE at the front of its lane. */
  restored?: boolean;
  /** Pick this lane rather than one chosen from the address. */
  lane?: number;
  /** Scales how long each stage takes. */
  slowness?: number;
}

interface Sim {
  rec: ApiCommand;
  seq: number;
  kind: CommandKind;
  fault: Fault;
  approval: 'approve' | 'reject' | null;
  phases: string[];
  phase: number;
  faultPhase: number;
  retriesLeft: number;
  phaseStart: number;
  phaseEnd: number;
  cancelAt: number;
  dependsOn: string | null;
  laneKey: string;
  slowness: number;
}

interface LaneState {
  def: LaneDef;
  waiting: string[];
  running: Set<string>;
}

const ERRORS = {
  RECOVERABLE: ['12 chunks not stored yet', 'not enough peers responded', 'quote expired, asking again', 'network timeout after 30s', 'close group disagreed on the record'],
  UNRECOVERABLE: ['pointer was changed by another client', 'payload too large for one record', 'invalid signature on the record', 'wallet has no funds left'],
  UNRESOLVED: ['payment sent, but its outcome is unclear', 'transaction not seen after an hour'],
} as const;

export class Simulator {
  readonly rng: Rng;
  now = EPOCH;
  /** While false (after a restart), lanes don't run and restored commands stay OFFLINE. */
  online = true;
  maxHistory = 5000;

  private readonly commands = new Map<string, Sim>();
  private readonly lanes = new Map<string, LaneState>();
  private readonly laneList: LaneState[] = [];
  private seq = 0;
  private batchSeq = 0;
  private currentBatch: { id: string; until: number; count: number } | null = null;
  private onStep: ((sim: Simulator, dtS: number) => void) | null = null;

  constructor(seed: number, lanes: LaneDef[] = DEFAULT_LANES) {
    this.rng = new Rng(seed);
    for (const def of lanes) {
      const lane: LaneState = { def, waiting: [], running: new Set() };
      this.lanes.set(laneKey(def.type, def.lane), lane);
      this.laneList.push(lane);
    }
  }

  /** Called every step, e.g. by a scenario to spawn commands. */
  setDriver(fn: (sim: Simulator, dtS: number) => void): void {
    this.onStep = fn;
  }

  /** Advances virtual time by `ms`, in fixed steps. */
  advance(ms: number): void {
    const end = this.now + ms;
    while (this.now + STEP_MS <= end) this.step();
  }

  step(): void {
    this.now += STEP_MS;
    this.onStep?.(this, STEP_MS / 1000);
    for (const sim of [...this.commands.values()]) this.process(sim);
    this.trimHistory();
  }

  // ---------------------------------------------------------------- API views

  list(): ApiCommand[] {
    return [...this.commands.values()].map((s) => s.rec);
  }

  get(id: string): ApiCommand | null {
    return this.commands.get(id)?.rec ?? null;
  }

  queues(): ApiQueue[] {
    return this.laneList.map((l) => ({
      type: l.def.type,
      lane: l.def.lane,
      capacity: l.def.capacity,
      waiting: l.waiting.length,
      current: [...l.waiting, ...l.running].map((id) => {
        const rec = this.commands.get(id)?.rec;
        return { id, name: rec?.name ?? '', stage: rec?.stage ?? null, blocked_by: rec?.blocked_by ?? [] };
      }),
    }));
  }

  get laneDefs(): LaneDef[] {
    return this.laneList.map((l) => l.def);
  }

  // ---------------------------------------------------------------- spawning

  spawn(opts: SpawnOptions): ApiCommand {
    const rng = this.rng;
    const kind = KINDS[opts.kind] ?? KINDS.CreateChunkCommand;
    let fault = opts.fault ?? 'none';
    // Only paid writes can have an unclear payment.
    if ((fault === 'unclear-ok' || fault === 'unclear-fail') && kind.flow === 'simple') fault = 'retry';
    const address = opts.address ?? rng.hex(64);
    const lanesOfType = this.laneList.filter((l) => l.def.type === kind.queue);
    const lane =
      opts.lane !== undefined
        ? lanesOfType.find((l) => l.def.lane === opts.lane) ?? lanesOfType[0]
        : kind.queue === 'KEYED'
          ? lanesOfType[hashToIndex(address, lanesOfType.length)]
          : kind.queue === 'BULK'
            ? lanesOfType.reduce((a, b) => (laneLoad(a) <= laneLoad(b) ? a : b))
            : lanesOfType[0];

    const size =
      opts.size ?? (kind.size ? Math.round(Math.exp(rng.range(Math.log(kind.size[0]), Math.log(kind.size[1])))) : undefined);
    const chunks = kind.flow === 'upload' && size !== undefined ? Math.max(1, Math.ceil(size / CHUNK_SIZE)) : undefined;

    const seq = ++this.seq;
    const id = (BigInt('0x' + rng.hex(20)) * 1000n + BigInt(seq)).toString();
    const t = this.now;
    const rec: ApiCommand = {
      id,
      name: kind.name,
      state: 'WAITING',
      stage: 'QUEUED',
      waiting_at: t,
      running_at: null,
      terminated_at: null,
      updated_at: t,
      queue: { type: lane.def.type, lane: lane.def.lane },
      blocked_by: [],
      attempt: 0,
      max_attempts: MAX_ATTEMPTS,
      next_attempt_at: null,
      error: null,
      restored: opts.restored === true,
      payload: kind.target
        ? { address, target: rng.hex(64) }
        : { address, ...(size !== undefined ? { size } : {}), ...(chunks !== undefined ? { chunks } : {}) },
      progress: chunks !== undefined ? { stored: 0, total: chunks } : null,
      batch_ids: [],
    };
    const phases =
      kind.flow === 'upload' ? ['BATCHING', 'QUOTING', 'PAYING', 'STORING'] : kind.flow === 'paid' ? ['QUOTING', 'PAYING', 'STORING'] : ['EXECUTING'];
    const sim: Sim = {
      rec,
      seq,
      kind,
      fault,
      approval: opts.approval ?? null,
      phases,
      phase: -1,
      faultPhase: fault === 'unclear-ok' || fault === 'unclear-fail' ? phases.indexOf('PAYING') : rng.int(0, phases.length - 1),
      retriesLeft: fault === 'retry' ? rng.int(1, 3) : 0,
      phaseStart: 0,
      phaseEnd: 0,
      cancelAt: fault === 'cancel' ? t + rng.range(2000, 8000) : Infinity,
      dependsOn: null,
      laneKey: laneKey(lane.def.type, lane.def.lane),
      slowness: opts.slowness ?? 1,
    };
    if (sim.faultPhase < 0) sim.faultPhase = 0;

    // Wait for an unfinished earlier write to the same address in another lane.
    for (const other of this.commands.values()) {
      if (other.laneKey !== sim.laneKey && other.rec.payload.address === address && !isTerminal(other.rec)) {
        sim.dependsOn = other.rec.id;
      }
    }

    this.commands.set(id, sim);
    if (opts.approval) {
      this.set(sim, 'WAITING', 'NEEDS_APPROVAL');
      sim.phaseEnd = t + rng.range(4000, 12000);
    } else if (opts.restored) {
      rec.waiting_at = t - rng.range(60_000, 3_600_000);
      this.set(sim, 'WAITING', this.online ? 'QUEUED' : 'OFFLINE');
      // Restored writes run before new ones.
      const restoredAhead = lane.waiting.filter((wid) => this.commands.get(wid)?.rec.restored).length;
      lane.waiting.splice(restoredAhead, 0, id);
    } else {
      lane.waiting.push(id);
    }
    return rec;
  }

  // ---------------------------------------------------------------- stepping

  private process(sim: Sim): void {
    const rec = sim.rec;
    if (isTerminal(rec)) return;
    const t = this.now;
    const lane = this.lanes.get(sim.laneKey)!;
    switch (rec.stage) {
      case 'NEEDS_APPROVAL':
        if (t >= sim.phaseEnd) {
          if (sim.approval === 'reject') this.finish(sim, 'ABORTED', 'CANCELLED');
          else {
            lane.waiting.push(rec.id);
            this.set(sim, 'WAITING', 'QUEUED');
          }
        }
        return;
      case 'OFFLINE':
        if (this.online) this.set(sim, 'WAITING', 'QUEUED');
        return;
      case 'QUEUED':
        if (!this.online) return;
        if (t >= sim.cancelAt) {
          remove(lane.waiting, rec.id);
          this.finish(sim, 'ABORTED', 'CANCELLED');
          return;
        }
        if (!this.canStart(lane, rec.id)) return;
        if (sim.fault === 'duplicate') {
          remove(lane.waiting, rec.id);
          this.finish(sim, 'ABORTED', 'DUPLICATE');
          return;
        }
        if (sim.dependsOn && !this.isDone(sim.dependsOn)) {
          rec.blocked_by = [sim.dependsOn];
          this.set(sim, 'WAITING', 'BLOCKED');
          return;
        }
        this.start(sim, lane);
        return;
      case 'BLOCKED':
        if (sim.dependsOn && !this.isDone(sim.dependsOn)) return;
        rec.blocked_by = [];
        this.start(sim, lane);
        return;
      case 'RETRYING':
        if (rec.next_attempt_at !== null && t >= rec.next_attempt_at) {
          rec.next_attempt_at = null;
          this.enterPhase(sim, sim.phase);
        }
        return;
      case 'CHECKING_PAYMENT':
        if (t >= sim.phaseEnd) {
          if (sim.fault === 'unclear-fail') {
            this.fail(sim, 'UNRESOLVED');
          } else {
            sim.fault = 'none';
            rec.error = null;
            this.enterPhase(sim, sim.phases.indexOf('STORING'));
          }
        }
        return;
      case 'STORING':
        this.storeProgress(sim);
        if (t >= sim.phaseEnd) this.endPhase(sim);
        return;
      default:
        if (rec.state === 'RUNNING' && t >= sim.phaseEnd) this.endPhase(sim);
    }
  }

  private canStart(lane: LaneState, id: string): boolean {
    const free = lane.def.concurrency - lane.running.size;
    if (free <= 0) return false;
    const index = lane.waiting.indexOf(id);
    return index >= 0 && index < free;
  }

  private start(sim: Sim, lane: LaneState): void {
    remove(lane.waiting, sim.rec.id);
    lane.running.add(sim.rec.id);
    sim.rec.running_at = this.now;
    sim.rec.attempt = 1;
    this.enterPhase(sim, 0);
  }

  private enterPhase(sim: Sim, index: number): void {
    const rng = this.rng;
    sim.phase = index;
    const stage = sim.phases[index];
    const chunks = sim.rec.progress?.total ?? 1;
    const s = sim.slowness;
    const duration =
      stage === 'BATCHING'
        ? rng.range(1500, 4000)
        : stage === 'QUOTING'
          ? rng.range(800, 2500)
          : stage === 'PAYING'
            ? rng.range(2000, 6000)
            : stage === 'STORING'
              ? Math.min(600_000, 1500 + chunks * rng.range(60, 160))
              : rng.range(800, 3500);
    sim.phaseStart = this.now;
    sim.phaseEnd = this.now + duration * s;
    if (stage === 'BATCHING') this.joinBatch(sim);
    this.set(sim, 'RUNNING', stage);
  }

  private endPhase(sim: Sim): void {
    const rec = sim.rec;
    if (sim.phase === sim.faultPhase) {
      switch (sim.fault) {
        case 'retry':
          if (sim.retriesLeft > 0) {
            sim.retriesLeft--;
            this.retry(sim);
            return;
          }
          sim.fault = 'none';
          rec.error = null;
          break;
        case 'retry-fail':
          if (rec.attempt < rec.max_attempts) this.retry(sim);
          else this.fail(sim, 'RECOVERABLE', `gave up after ${rec.max_attempts} attempts: ${rec.error?.message ?? 'network error'}`);
          return;
        case 'unclear-ok':
        case 'unclear-fail':
          rec.error = { kind: 'UNRESOLVED', message: this.rng.pick(ERRORS.UNRESOLVED), at: this.now };
          sim.phaseEnd = this.now + this.rng.range(10_000, 30_000) * sim.slowness;
          this.set(sim, 'RUNNING', 'CHECKING_PAYMENT');
          return;
        case 'fail':
          this.fail(sim, 'UNRECOVERABLE');
          return;
        default:
          break;
      }
    }
    if (sim.phase + 1 < sim.phases.length) this.enterPhase(sim, sim.phase + 1);
    else {
      if (rec.progress) rec.progress.stored = rec.progress.total;
      this.finish(sim, 'COMPLETED', null);
    }
  }

  private retry(sim: Sim): void {
    const rec = sim.rec;
    const wait = BACKOFF_S[Math.min(rec.attempt - 1, BACKOFF_S.length - 1)] * 1000;
    rec.attempt += 1;
    rec.next_attempt_at = this.now + wait;
    rec.error = { kind: 'RECOVERABLE', message: this.rng.pick(ERRORS.RECOVERABLE), at: this.now };
    this.set(sim, 'RUNNING', 'RETRYING');
  }

  private fail(sim: Sim, kind: keyof typeof ERRORS, message?: string): void {
    sim.rec.error = { kind, message: message ?? this.rng.pick(ERRORS[kind]), at: this.now };
    sim.rec.next_attempt_at = null;
    this.finish(sim, 'FAILED', null);
  }

  private finish(sim: Sim, state: string, stage: string | null): void {
    const lane = this.lanes.get(sim.laneKey)!;
    lane.running.delete(sim.rec.id);
    remove(lane.waiting, sim.rec.id);
    sim.rec.terminated_at = this.now;
    sim.rec.blocked_by = [];
    this.set(sim, state, stage);
  }

  private storeProgress(sim: Sim): void {
    const p = sim.rec.progress;
    if (!p) return;
    const span = Math.max(1, sim.phaseEnd - sim.phaseStart);
    const stored = Math.min(p.total, Math.floor((p.total * (this.now - sim.phaseStart)) / span));
    if (stored === p.stored) return;
    // Each further batch of 64 chunks is paid for in another payment batch.
    const batchesNeeded = Math.ceil(Math.max(1, stored) / BATCH_SIZE);
    while (sim.rec.batch_ids.length < batchesNeeded) this.joinBatch(sim);
    p.stored = stored;
    sim.rec.updated_at = this.now;
  }

  private joinBatch(sim: Sim): void {
    if (!this.currentBatch || this.now >= this.currentBatch.until || this.currentBatch.count >= BATCH_SIZE) {
      this.batchSeq++;
      this.currentBatch = { id: `batch-${this.batchSeq}`, until: this.now + 5000, count: 0 };
    }
    this.currentBatch.count++;
    const id = this.currentBatch.id;
    if (sim.rec.batch_ids[sim.rec.batch_ids.length - 1] !== id) sim.rec.batch_ids.push(id);
    sim.rec.updated_at = this.now;
  }

  private set(sim: Sim, state: string, stage: string | null): void {
    sim.rec.state = state;
    sim.rec.stage = stage;
    sim.rec.updated_at = this.now;
  }

  private isDone(id: string): boolean {
    const other = this.commands.get(id);
    return !other || isTerminal(other.rec);
  }

  /** Drops the oldest finished commands, as AntTP does when its history is full. */
  private trimHistory(): void {
    if (this.commands.size <= this.maxHistory) return;
    let excess = this.commands.size - this.maxHistory;
    for (const [id, sim] of this.commands) {
      if (excess <= 0) break;
      if (isTerminal(sim.rec)) {
        this.commands.delete(id);
        excess--;
      }
    }
  }

  // ---------------------------------------------------------------- helpers for scenarios

  /** Number of unfinished commands. */
  get active(): number {
    let n = 0;
    for (const s of this.commands.values()) if (!isTerminal(s.rec)) n++;
    return n;
  }

  /** Waiting commands across all lanes of a type. */
  waitingIn(type: QueueType): number {
    return this.laneList.filter((l) => l.def.type === type).reduce((n, l) => n + l.waiting.length, 0);
  }
}

export const laneKey = (type: string, lane: number): string => `${type}:${lane}`;

export const isTerminal = (rec: { state: string }): boolean =>
  rec.state === 'COMPLETED' || rec.state === 'FAILED' || rec.state === 'ABORTED';

const laneLoad = (l: LaneState): number => l.waiting.length + l.running.size;

function remove(list: string[], id: string): void {
  const i = list.indexOf(id);
  if (i >= 0) list.splice(i, 1);
}

function hashToIndex(text: string, n: number): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h % n;
}
