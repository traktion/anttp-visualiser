import { QUEUE_TYPES, type Queue, type VisualStage } from '../data/types';
import type { Entry } from '../model/store';

/**
 * Where everything goes on the ground. Pure functions with no Three.js, so they can be tested.
 * See geography.ts for the lie of the land.
 */

import {
  BATCH_FRONT_Z,
  BATCH_LINE_LENGTH,
  BATCH_LINES_X,
  BATCH_SPACING,
  COLONY_DOOR,
  EXPRESS_END,
  HELTER,
  LANE_BACK_X,
  LANE_FRONT_X,
  LANE_SLOT,
  LANE_SLOTS,
  queueSpot,
  RIDE_CAP,
  ROAD_END,
  STATIONS,
  type Vec,
} from './geography';

export {
  COLONY_DOOR,
  EXPRESS_END,
  LANE_BACK_X,
  LANE_FRONT_X,
  LANE_SLOT,
  LANE_SLOTS,
  ROAD_END,
  STATIONS,
  type StationName,
  type Vec,
} from './geography';

const LANE_GAP = 3.4;
const ZONE_GAP = 2;

export interface LaneInfo {
  key: string;
  type: string;
  lane: number;
  z: number;
  label: string;
  capacity: number | null;
}

export const laneKeyOf = (type: string, lane: number): string => `${type}:${lane}`;

/** Lays out one trail per queue, grouped by type (known types first). */
export function layoutLanes(queues: Queue[], entries: Iterable<Entry>): LaneInfo[] {
  const found = new Map<string, { type: string; lane: number; capacity: number | null }>();
  for (const q of queues) found.set(laneKeyOf(q.type, q.lane), { type: q.type, lane: q.lane, capacity: q.capacity });
  for (const e of entries) {
    const q = e.cmd.queue ?? { type: 'UNKNOWN', lane: 0 };
    const key = laneKeyOf(q.type, q.lane);
    if (!found.has(key)) found.set(key, { type: q.type, lane: q.lane, capacity: null });
  }
  const typeRank = (t: string): number => {
    const i = (QUEUE_TYPES as readonly string[]).indexOf(t);
    return i >= 0 ? i : QUEUE_TYPES.length;
  };
  const sorted = [...found.entries()].sort(
    ([, a], [, b]) => typeRank(a.type) - typeRank(b.type) || a.type.localeCompare(b.type) || a.lane - b.lane,
  );
  const lanes: LaneInfo[] = [];
  let z = 0;
  let prevType: string | null = null;
  for (const [key, q] of sorted) {
    if (prevType !== null) z += LANE_GAP + (q.type !== prevType ? ZONE_GAP : 0);
    lanes.push({ key, type: q.type, lane: q.lane, z, label: `${q.type} ${q.lane}`, capacity: q.capacity });
    prevType = q.type;
  }
  const middle = lanes.length ? (lanes[0].z + lanes[lanes.length - 1].z) / 2 : 0;
  for (const l of lanes) l.z -= middle;
  return lanes;
}

export interface Placement {
  /** Station, or `lane:<key>`. */
  group: string;
  pos: Vec;
  /** Rides the helter skelter. */
  ride?: boolean;
  /** Which way to face once there. */
  heading?: number;
  onBack?: boolean;
  /** Shown asleep (in the nest). */
  asleep?: boolean;
}

export interface LayoutResult {
  placements: Map<string, Placement>;
  /** Commands not drawn because their group is full, by group. */
  overflow: Map<string, number>;
  /** Where each group's "+N more" label goes. */
  overflowAt: Map<string, Vec>;
}

/** How many ants to draw in each group, so a long history stays smooth. */
export const CAPS = {
  lane: LANE_SLOTS,
  guard: 24,
  nest: 30,
  batch: BATCH_LINE_LENGTH,
  batches: BATCH_LINES_X.length,
  booth: 14,
  checking: 16,
  retry: RIDE_CAP,
  road: 50,
  express: 40,
  mishaps: 30,
  unknown: 20,
};

const hash01 = (id: string, salt = 0): number => {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
};

/** Position `index` of `count` in a grid of up to `maxCols` columns, centred on `anchor`. */
export function grid(anchor: Vec, index: number, count: number, maxCols: number, spacing: number): Vec {
  const cols = Math.max(1, Math.min(count, maxCols));
  const rows = Math.ceil(count / cols);
  const col = index % cols;
  const row = Math.floor(index / cols);
  // The last row may be short; centre it too.
  const inRow = row === rows - 1 ? count - row * cols : cols;
  return {
    x: anchor.x + (col - (inRow - 1) / 2) * spacing,
    z: anchor.z + (row - (rows - 1) / 2) * spacing,
  };
}

const byTime = (a: Entry, b: Entry): number =>
  (a.cmd.waiting_at ?? 0) - (b.cmd.waiting_at ?? 0) || (a.cmd.id < b.cmd.id ? -1 : a.cmd.id > b.cmd.id ? 1 : 0);

const newestFirst = (a: Entry, b: Entry): number =>
  (b.cmd.terminated_at ?? b.cmd.updated_at ?? 0) - (a.cmd.terminated_at ?? a.cmd.updated_at ?? 0) || (a.cmd.id < b.cmd.id ? -1 : 1);

/** Works out where each command's ant should be. Finished commands other than failures aren't placed. */
export function place(entries: Iterable<Entry>, lanes: LaneInfo[], queues: Queue[]): LayoutResult {
  const groups = new Map<string, Entry[]>();
  const add = (g: string, e: Entry): void => {
    const list = groups.get(g);
    if (list) list.push(e);
    else groups.set(g, [e]);
  };
  for (const e of entries) {
    const g = groupOf(e.stage, e);
    if (g) add(g, e);
  }

  const placements = new Map<string, Placement>();
  const overflow = new Map<string, number>();
  const overflowAt = new Map<string, Vec>();
  const take = (g: string, list: Entry[], cap: number, at: Vec): Entry[] => {
    if (list.length > cap) {
      overflow.set(g, list.length - cap);
      overflowAt.set(g, at);
    }
    return list.slice(0, cap);
  };
  const laneByKey = new Map(lanes.map((l) => [l.key, l]));
  const queueOrder = new Map<string, number>();
  for (const q of queues) q.current.forEach((id, i) => queueOrder.set(id, i));

  for (const [g, list] of groups) {
    if (g.startsWith('lane:')) {
      const lane = laneByKey.get(g.slice(5));
      if (!lane) continue;
      list.sort(
        (a, b) =>
          Number(b.stage === 'BLOCKED') - Number(a.stage === 'BLOCKED') ||
          (queueOrder.get(a.cmd.id) ?? Infinity) - (queueOrder.get(b.cmd.id) ?? Infinity) ||
          Number(b.cmd.restored) - Number(a.cmd.restored) ||
          byTime(a, b),
      );
      take(g, list, CAPS.lane, { x: LANE_BACK_X - 1.5, z: lane.z }).forEach((e, i) =>
        placements.set(e.cmd.id, { group: g, pos: { x: LANE_FRONT_X - i * LANE_SLOT, z: lane.z } }),
      );
      continue;
    }
    switch (g) {
      case 'guard':
        list.sort(byTime);
        take(g, list, CAPS.guard, offset(STATIONS.guard, 0, 6)).forEach((e, i, shown) =>
          placements.set(e.cmd.id, { group: g, pos: grid(offset(STATIONS.guard, 0, 3.5), i, shown.length, 6, 2.1) }),
        );
        break;
      case 'nest':
        list.sort(byTime);
        take(g, list, CAPS.nest, offset(STATIONS.nest, 0, -6)).forEach((e, i, shown) =>
          placements.set(e.cmd.id, { group: g, pos: grid(offset(STATIONS.nest, 0, -1), i, shown.length, 6, 1.9), asleep: true }),
        );
        break;
      case 'booth': {
        list.sort((a, b) => Number(b.stage === 'PAYING') - Number(a.stage === 'PAYING') || (a.cmd.running_at ?? 0) - (b.cmd.running_at ?? 0) || byTime(a, b));
        take(g, list, CAPS.booth, offset(STATIONS.booth, -14, 0)).forEach((e, i) =>
          placements.set(e.cmd.id, { group: g, pos: { x: STATIONS.booth.x - 2 - i * 1.9, z: STATIONS.booth.z + (i % 2 ? 0.8 : -0.8) }, heading: 0 }),
        );
        break;
      }
      case 'checking':
        list.sort(byTime);
        take(g, list, CAPS.checking, offset(STATIONS.checking, 0, 4)).forEach((e, i, shown) =>
          placements.set(e.cmd.id, { group: g, pos: grid(STATIONS.checking, i, shown.length, 4, 2) }),
        );
        break;
      case 'retry':
        list.sort(byTime);
        take(g, list, CAPS.retry, queueSpot(RIDE_CAP * HELTER.spacing + 1)).forEach((e, i) =>
          placements.set(e.cmd.id, { group: g, pos: queueSpot(i * HELTER.spacing), ride: true }),
        );
        break;
      case 'road':
        list.sort((a, b) => fraction(b) - fraction(a) || byTime(a, b));
        take(g, list, CAPS.road, offset(STATIONS.road, 8, 3)).forEach((e) => {
          const f = fraction(e);
          placements.set(e.cmd.id, {
            group: g,
            pos: { x: STATIONS.road.x + (ROAD_END.x - STATIONS.road.x) * f, z: STATIONS.road.z + (hash01(e.cmd.id) - 0.5) * 2.2 },
          });
        });
        break;
      case 'express':
        list.sort(byTime);
        take(g, list, CAPS.express, offset(STATIONS.express, 10, -3)).forEach((e) => {
          const f = 0.15 + hash01(e.cmd.id, 7) * 0.7;
          placements.set(e.cmd.id, {
            group: g,
            pos: {
              x: STATIONS.express.x + (EXPRESS_END.x - STATIONS.express.x) * f,
              z: STATIONS.express.z + (EXPRESS_END.z - STATIONS.express.z) * f + (hash01(e.cmd.id, 3) - 0.5) * 1.6,
            },
          });
        });
        break;
      case 'mishaps':
        list.sort(newestFirst);
        take(g, list, CAPS.mishaps, offset(STATIONS.mishaps, 0, 6)).forEach((e, i, shown) =>
          placements.set(e.cmd.id, { group: g, pos: grid(STATIONS.mishaps, i, shown.length, 6, 2.05), onBack: true }),
        );
        break;
      case 'unknown':
        list.sort(byTime);
        take(g, list, CAPS.unknown, offset(STATIONS.unknown, 0, -5)).forEach((e, i, shown) =>
          placements.set(e.cmd.id, { group: g, pos: grid(STATIONS.unknown, i, shown.length, 5, 2.1) }),
        );
        break;
      default:
        if (g.startsWith('batch:')) break;
    }
  }

  // Each payment batch waits in its own line behind the stop line, front first.
  const batchGroups = [...groups.keys()].filter((g) => g.startsWith('batch:')).sort(batchOrder);
  const backOfLines = BATCH_FRONT_Z + BATCH_LINE_LENGTH * BATCH_SPACING;
  batchGroups.forEach((g, bi) => {
    const list = groups.get(g)!;
    list.sort(byTime);
    if (bi >= CAPS.batches) {
      overflow.set('batching', (overflow.get('batching') ?? 0) + list.length);
      overflowAt.set('batching', { x: 0, z: backOfLines + 1 });
      return;
    }
    const x = BATCH_LINES_X[bi];
    take(g, list, CAPS.batch, { x, z: backOfLines }).forEach((e, i) =>
      placements.set(e.cmd.id, { group: g, pos: { x, z: BATCH_FRONT_Z + i * BATCH_SPACING }, heading: Math.PI / 2 }),
    );
  });

  return { placements, overflow, overflowAt };
}

/** Which group a command's ant goes in, or null if it isn't placed. */
export function groupOf(stage: VisualStage, e: Entry): string | null {
  switch (stage) {
    case 'NEEDS_APPROVAL':
      return 'guard';
    case 'OFFLINE':
      return 'nest';
    case 'QUEUED':
    case 'BLOCKED': {
      const q = e.cmd.queue ?? { type: 'UNKNOWN', lane: 0 };
      return `lane:${laneKeyOf(q.type, q.lane)}`;
    }
    case 'BATCHING':
      return `batch:${e.cmd.batch_ids[e.cmd.batch_ids.length - 1] ?? 'none'}`;
    case 'QUOTING':
    case 'PAYING':
      return 'booth';
    case 'CHECKING_PAYMENT':
      return 'checking';
    case 'RETRYING':
      return 'retry';
    case 'STORING':
      return 'road';
    case 'EXECUTING':
      return 'express';
    case 'FAILED':
      return 'mishaps';
    case 'UNKNOWN':
      return 'unknown';
    default:
      return null;
  }
}

/** Where the ant for a stage goes before it gets a slot, e.g. for an inferred step. */
export function anchorFor(stage: VisualStage, e: Entry, lanes: LaneInfo[]): Vec {
  switch (stage) {
    case 'NEEDS_APPROVAL':
      return STATIONS.guard;
    case 'OFFLINE':
      return STATIONS.nest;
    case 'QUEUED':
    case 'BLOCKED': {
      const q = e.cmd.queue ?? { type: 'UNKNOWN', lane: 0 };
      const lane = lanes.find((l) => l.key === laneKeyOf(q.type, q.lane));
      return { x: LANE_FRONT_X, z: lane?.z ?? 0 };
    }
    case 'BATCHING':
      return STATIONS.batching;
    case 'QUOTING':
    case 'PAYING':
      return offset(STATIONS.booth, -2, 0);
    case 'CHECKING_PAYMENT':
      return STATIONS.checking;
    case 'RETRYING':
      return STATIONS.retry;
    case 'STORING':
      return STATIONS.road;
    case 'EXECUTING':
      return STATIONS.express;
    case 'FAILED':
      return STATIONS.mishaps;
    case 'COMPLETED':
      return COLONY_DOOR;
    case 'UNKNOWN':
      return STATIONS.unknown;
    default:
      return STATIONS.booth;
  }
}

function fraction(e: Entry): number {
  const p = e.cmd.progress;
  return p ? Math.max(0.02, Math.min(1, p.stored / p.total)) : 0.5;
}

function offset(v: Vec, dx: number, dz: number): Vec {
  return { x: v.x + dx, z: v.z + dz };
}

/** Sorts `batch:batch-12` after `batch:batch-9`. */
function batchOrder(a: string, b: string): number {
  const na = Number(a.replace(/\D+/g, ''));
  const nb = Number(b.replace(/\D+/g, ''));
  return Number.isFinite(na) && Number.isFinite(nb) && na !== nb ? na - nb : a.localeCompare(b);
}
