import type { Rng } from './rng';
import { DEFAULT_LANES, KINDS, type Fault, type LaneDef, type Simulator, type SpawnOptions } from './simulator';

export interface Scenario {
  id: string;
  label: string;
  description: string;
  /** Lanes, if not the usual ones. */
  lanes?: LaneDef[];
  /** Runs once, before the first step, and returns what to run every step (with the step's length in seconds). */
  start(sim: Simulator): (sim: Simulator, dt: number) => void;
}

type Weights<K extends string> = Partial<Record<K, number>>;

const NORMAL_KINDS: Weights<string> = {
  CreatePublicDataCommand: 3,
  CreateArchiveCommand: 1,
  CreateChunkCommand: 4,
  CreatePointerCommand: 2.5,
  UpdatePointerCommand: 4,
};

const NORMAL_FAULTS: Weights<Fault> = {
  none: 80,
  retry: 6,
  'retry-fail': 1.5,
  'unclear-ok': 2,
  'unclear-fail': 1,
  fail: 2.5,
  duplicate: 3,
  cancel: 1.5,
};

interface MixOptions {
  rate: number;
  kinds?: Weights<string>;
  faults?: Weights<Fault>;
  /** Chance that a write is held for approval first. */
  approval?: number;
  /** Chance that a held write is rejected. */
  reject?: number;
  /** Cap on unfinished commands, so a demo never runs away. */
  maxActive?: number;
  /** Chance that a keyed write reuses a recent address, so that some get blocked. */
  sameAddress?: number;
  slowness?: number;
}

function randomSpawn(rng: Rng, o: MixOptions, recent: string[]): SpawnOptions {
  const kind = rng.weighted(o.kinds ?? NORMAL_KINDS);
  const opts: SpawnOptions = { kind, fault: rng.weighted(o.faults ?? NORMAL_FAULTS), slowness: o.slowness };
  if (o.approval && rng.chance(o.approval)) opts.approval = rng.chance(o.reject ?? 0.3) ? 'reject' : 'approve';
  if (KINDS[kind]?.queue !== 'KEYED' && recent.length > 0 && rng.chance(o.sameAddress ?? 0.04)) {
    // e.g. an archive written while its pointer is still being updated
    opts.address = rng.pick(recent);
  }
  return opts;
}

/** A driver that spawns a random mix of commands at a steady rate. */
function mix(o: MixOptions): (sim: Simulator, dt: number) => void {
  const recent: string[] = [];
  return (sim, dt) => {
    if (sim.active >= (o.maxActive ?? 400)) return;
    const n = sim.rng.poisson(o.rate, dt);
    for (let i = 0; i < n; i++) {
      const rec = sim.spawn(randomSpawn(sim.rng, o, recent));
      if (rec.queue.type === 'KEYED' && rec.payload.address) {
        recent.push(rec.payload.address);
        if (recent.length > 8) recent.shift();
      }
    }
  };
}

function restoreSome(sim: Simulator, count: number, offlineMs: number): void {
  sim.online = false;
  const back = sim.now + offlineMs;
  const kinds = ['CreatePublicDataCommand', 'CreateChunkCommand', 'CreatePointerCommand', 'CreateArchiveCommand'];
  for (let i = 0; i < count; i++) {
    sim.spawn({
      kind: sim.rng.pick(kinds),
      restored: true,
      fault: sim.rng.weighted<Fault>({ none: 8, 'unclear-ok': 1, 'unclear-fail': 0.5, retry: 1 }),
    });
  }
  // A driver can't easily schedule events, so piggyback on a step check.
  const check = (s: Simulator): void => {
    if (!s.online && s.now >= back) s.online = true;
  };
  pendingChecks.set(sim, check);
}

const pendingChecks = new WeakMap<Simulator, (sim: Simulator) => void>();

const withChecks =
  (drive: (sim: Simulator, dt: number) => void) =>
  (sim: Simulator, dt: number): void => {
    pendingChecks.get(sim)?.(sim);
    drive(sim, dt);
  };

export const SCENARIOS: Scenario[] = [
  {
    id: 'normal',
    label: 'A normal day',
    description: 'A steady mix of writes, with the odd retry, failure, duplicate and write waiting for approval.',
    start: (sim) => {
      restoreSome(sim, 4, 6000);
      return withChecks(mix({ rate: 0.9, approval: 0.04, sameAddress: 0.06 }));
    },
  },
  {
    id: 'large-upload',
    label: 'A large upload',
    description: 'One 8 GB upload storing about 2,000 chunks in many payment batches, with light traffic alongside.',
    start: (sim) => {
      sim.spawn({ kind: 'CreatePublicDataCommand', size: 8 * 1024 ** 3, lane: 0 });
      return mix({ rate: 0.3, kinds: { CreatePointerCommand: 1, UpdatePointerCommand: 2, CreateChunkCommand: 2, CreateArchiveCommand: 0.5 }, faults: { none: 1 } });
    },
  },
  {
    id: 'blocked',
    label: 'A blocked queue',
    description: 'A slow pointer write holds up later writes to the same address, which wait in other lanes with lines to it.',
    start: (sim) => {
      const shared = sim.rng.hex(64);
      sim.spawn({ kind: 'CreatePointerCommand', address: shared, fault: 'unclear-ok', slowness: 4 });
      let made = 0;
      pendingChecks.set(sim, (s) => {
        // Every few seconds, another write to the same address arrives in a bulk lane.
        if (made < 6 && s.now % 4000 === 0) {
          s.spawn({ kind: s.rng.pick(['CreatePublicDataCommand', 'CreateArchiveCommand']), address: shared, lane: made % 2 });
          made++;
        }
      });
      return withChecks(mix({ rate: 0.6, kinds: { CreatePublicDataCommand: 2, CreateArchiveCommand: 1, UpdatePointerCommand: 2, CreateChunkCommand: 2 }, faults: { none: 1 } }));
    },
  },
  {
    id: 'retries',
    label: 'Retries',
    description: 'A flaky network: many writes retry with growing waits, and some give up after six attempts.',
    start: () => mix({ rate: 0.8, faults: { none: 3, retry: 5, 'retry-fail': 2 } }),
  },
  {
    id: 'payments',
    label: 'Failed and unclear payments',
    description: 'Payments with unclear outcomes are checked at the toll booth; some resolve, some are left UNRESOLVED.',
    start: () =>
      mix({
      rate: 0.7,
      kinds: { CreatePublicDataCommand: 2, CreateChunkCommand: 3, CreatePointerCommand: 2 },
      faults: { none: 3, 'unclear-ok': 3, 'unclear-fail': 2, fail: 2 },
    }),
  },
  {
    id: 'approvals',
    label: 'Writes waiting for approval',
    description: 'Writes from apps that are not on the allow list wait at the guard post until they are allowed or rejected.',
    start: () => mix({ rate: 0.7, approval: 0.5, reject: 0.35, faults: { none: 1 } }),
  },
  {
    id: 'restart',
    label: 'A restart',
    description: 'AntTP restarts with 30 unfinished writes saved on disk. They wake up in the nest and run before new ones.',
    start: (sim) => {
      restoreSome(sim, 30, 12000);
      return withChecks(mix({ rate: 0.5, faults: { none: 1 } }));
    },
  },
  {
    id: 'thousands',
    label: 'Thousands of commands',
    description: 'A flood of small chunk writes, to check that the page stays smooth.',
    lanes: DEFAULT_LANES.map((l) => (l.type === 'UNORDERED' ? { ...l, capacity: 4096, concurrency: 200 } : l)),
    start: () =>
      mix({
      rate: 60,
      maxActive: 4000,
      kinds: { CreateChunkCommand: 20, CreatePublicDataCommand: 0.2, UpdatePointerCommand: 1 },
      faults: { none: 90, retry: 4, fail: 2, duplicate: 3, cancel: 1 },
      slowness: 0.3,
    }),
  },
];

export const DEFAULT_SCENARIO = 'normal';

export function findScenario(id: string | null | undefined): Scenario {
  return SCENARIOS.find((s) => s.id === id) ?? SCENARIOS.find((s) => s.id === DEFAULT_SCENARIO)!;
}
