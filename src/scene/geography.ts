/**
 * The lie of the land: where the stations are, the ravine that the lanes bridge, the pit for
 * failures and the helter skelter for retries. Pure functions with no Three.js, so they can be tested.
 * The ground is the x/z plane: commands arrive from the left (−x), cross the ravine on the lane
 * bridges, and end up in the colony on the right (+x).
 */

export interface Vec {
  x: number;
  z: number;
}

export type StationName =
  | 'entrance'
  | 'guard'
  | 'nest'
  | 'batching'
  | 'booth'
  | 'checking'
  | 'retry'
  | 'road'
  | 'express'
  | 'colony'
  | 'mishaps'
  | 'unknown';

export const STATIONS: Record<StationName, Vec> = {
  entrance: { x: -52, z: 0 },
  guard: { x: -45, z: -20 },
  nest: { x: -45, z: 20 },
  batching: { x: 0, z: 9.9 },
  booth: { x: 8, z: 0 },
  checking: { x: 12, z: 9 },
  retry: { x: -1, z: -14 },
  road: { x: 12, z: 0 },
  express: { x: 8, z: -5.5 },
  colony: { x: 38, z: 0 },
  mishaps: { x: 24, z: 18 },
  unknown: { x: 20, z: -16 },
};

/** Where ants go in and out of the colony. */
export const COLONY_DOOR: Vec = { x: 31, z: 0 };
export const ROAD_END: Vec = { x: 29, z: 0 };
export const EXPRESS_END: Vec = { x: 29, z: -4.5 };

export const LANE_BACK_X = -36;
export const LANE_FRONT_X = -8;
export const LANE_SLOT = 2.3;
export const LANE_SLOTS = 12;

// ------------------------------------------------------------------ the ravine and its bridges

/** A ravine runs across the whole ground, so every ant has to cross it on a lane's rope bridge. */
export const RAVINE = { west: -34.5, east: -10, depth: 9, sag: 1.2 };
/** Half the width of a bridge deck. */
export const BRIDGE_HALF_WIDTH = 1.1;
/** How far from the edge paths join a bridge. */
const LIP = 1.2;

/** Height of a bridge deck: it sags in the middle and meets the ground at each edge. */
export function bridgeY(x: number): number {
  const mid = (RAVINE.west + RAVINE.east) / 2;
  const half = (RAVINE.east - RAVINE.west) / 2;
  const t = (x - mid) / half;
  return Math.abs(t) >= 1 ? 0 : -RAVINE.sag * (1 - t * t);
}

/** Which side of the ravine a point is on: −1 west, 1 east, 0 over it. */
export function ravineSide(p: Vec): -1 | 0 | 1 {
  return p.x <= RAVINE.west ? -1 : p.x >= RAVINE.east ? 1 : 0;
}

const nearest = (z: number, zs: readonly number[]): number =>
  zs.reduce((best, lz) => (Math.abs(lz - z) < Math.abs(best - z) ? lz : best), zs[0]);

const lip = (side: -1 | 1, z: number): Vec => ({ x: side < 0 ? RAVINE.west - LIP : RAVINE.east + LIP, z });

/** Extra points so that a walk from `a` to `b` goes over a bridge, if it crosses the ravine. */
export function bridgeCrossing(a: Vec, b: Vec, laneZs: readonly number[]): Vec[] {
  if (!laneZs.length) return [];
  const sa = ravineSide(a);
  const sb = ravineSide(b);
  if (sa === sb && sa !== 0) return [];
  if (sa === 0 && sb === 0) {
    const la = nearest(a.z, laneZs);
    const lb = nearest(b.z, laneZs);
    return la === lb ? [] : [lip(1, la), lip(1, lb)];
  }
  if (sa === 0) return [lip(sb as -1 | 1, nearest(a.z, laneZs))];
  if (sb === 0) return [lip(sa, nearest(b.z, laneZs))];
  // Right across: take the bridge nearest to where a straight line would cross.
  const mid = (RAVINE.west + RAVINE.east) / 2;
  const z = nearest(a.z + ((b.z - a.z) * (mid - a.x)) / (b.x - a.x), laneZs);
  return [lip(sa, z), lip(sb as -1 | 1, z)];
}

/** A walk through `points`, from `from`, that only crosses the ravine on bridges. */
export function viaBridges(from: Vec, points: readonly Vec[], laneZs: readonly number[]): Vec[] {
  const out: Vec[] = [];
  let a = from;
  for (const b of points) {
    out.push(...bridgeCrossing(a, b, laneZs), b);
    a = b;
  }
  return out;
}

// ------------------------------------------------------------------ the red carpet

/** Half the width between the carpet's ropes. */
export const CARPET_HALF_WIDTH = 1.5;
/** Ants from the west line up here, clear of the toll booth queue and the batching pen, before stepping onto the carpet. */
export const CARPET_APPROACH: Vec = { x: STATIONS.express.x - 13, z: STATIONS.express.z };

/** Is a point on the red carpet, between its ropes? */
export function onCarpet(p: Vec): boolean {
  const s = STATIONS.express;
  const dx = EXPRESS_END.x - s.x;
  const dz = EXPRESS_END.z - s.z;
  const len2 = dx * dx + dz * dz;
  const t = ((p.x - s.x) * dx + (p.z - s.z) * dz) / len2;
  if (t < -0.01 || t > 1.01) return false;
  return Math.abs((p.x - s.x) * dz - (p.z - s.z) * dx) / Math.sqrt(len2) <= CARPET_HALF_WIDTH;
}

/**
 * A walk through `points` that only gets onto the red carpet at its start, and only leaves it at
 * one end, rather than stepping over the ropes.
 */
export function viaCarpet(from: Vec, points: readonly Vec[]): Vec[] {
  const out: Vec[] = [];
  let a = from;
  for (const b of points) {
    const onA = onCarpet(a);
    const onB = onCarpet(b);
    if (!onA && onB) {
      if (a.x < CARPET_APPROACH.x + 4) out.push(CARPET_APPROACH);
      out.push(STATIONS.express);
    } else if (onA && !onB) {
      out.push(b.x >= EXPRESS_END.x - 1 ? EXPRESS_END : STATIONS.express);
    }
    out.push(b);
    a = b;
  }
  // Drop points that repeat the one before, e.g. the start of the carpet when the ant is already there.
  return out.filter((p, i) => {
    const prev = i ? out[i - 1] : from;
    return Math.hypot(p.x - prev.x, p.z - prev.z) > 1e-6;
  });
}

// ------------------------------------------------------------------ the pit

/** Failed commands end up in a pit. */
export const PIT = { center: STATIONS.mishaps, radius: 7, depth: 2.4 };

/**
 * Height of the ground at a point. Over the ravine it is the bridge deck, or null if there is no
 * bridge there (the ant is in mid-air).
 */
export function heightAt(x: number, z: number, laneZs: readonly number[]): number | null {
  if (x > RAVINE.west && x < RAVINE.east) {
    for (const lz of laneZs) if (Math.abs(z - lz) <= BRIDGE_HALF_WIDTH) return bridgeY(x);
    return null;
  }
  const dx = x - PIT.center.x;
  const dz = z - PIT.center.z;
  if (dx * dx + dz * dz < (PIT.radius - 0.3) ** 2) return -PIT.depth;
  return 0;
}

// ------------------------------------------------------------------ the batching pen

/** Ants in a payment batch wait in a line behind the stop line, until the traffic cop lets them go. */
export const BATCH_LINES_X = [-2.3, 2.3, -4.6, 4.6];
export const BATCH_FRONT_Z = 5.4;
export const BATCH_SPACING = 1.8;
export const BATCH_LINE_LENGTH = 6;
export const STOP_LINE_Z = 4.3;
export const COP: Vec = { x: 0, z: 3 };
/** Where released ants step past the cop. */
export const GATE_Z = 2.2;
/** Seconds between ants let through. */
export const RELEASE_GAP = 0.45;

// ------------------------------------------------------------------ the helter skelter

/**
 * Retrying ants queue for the helter skelter, climb its ladder, slide down the spiral and walk back
 * round to the end of the queue, until it is time to try again.
 */
export const HELTER = {
  center: STATIONS.retry,
  /** Direction of the ladder from the centre. */
  angle: 0,
  height: 8,
  towerRadius: 1.3,
  slideRadius: 2.4,
  slideHalfWidth: 0.7,
  ladderRadius: 3.9,
  walkRadius: 4.8,
  turns: 2.5,
  climb: 2.6,
  over: 0.5,
  slide: 2.4,
  back: 2.6,
  /** Seconds between ants. */
  spacing: 0.9,
  queueSpeed: 1.3,
};
const H = HELTER;
/** Seconds from the foot of the ladder back to the end of the queue. */
export const RIDE_TIME = H.climb + H.over + H.slide + H.back;
/** Most ants on the helter skelter at once. */
export const RIDE_CAP = Math.floor((RIDE_TIME + H.spacing) / H.spacing);

export interface Pose {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Nose up, in radians. */
  pitch: number;
  walking: boolean;
}

/** Heading for a direction on the ground, as the ants use it. */
export const headingOf = (dx: number, dz: number): number => Math.atan2(-dz, dx);

const around = (angle: number, r: number): Vec => ({
  x: H.center.x + Math.cos(angle) * r,
  z: H.center.z + Math.sin(angle) * r,
});

/** Height of the slide, `s` of the way down (0 at the top, 1 at the bottom). */
export function slideY(s: number): number {
  return H.height - s * (H.height - 0.15);
}

/** Where an ant waits, `t` seconds before it starts to climb. */
export function queueSpot(t: number): Vec {
  return around(H.angle, H.ladderRadius + 0.8 + Math.max(0, t) * H.queueSpeed);
}

/** How an ant waiting in the queue stands. */
export function queuePose(t: number): Pose {
  const p = queueSpot(t);
  return { x: p.x, y: 0, z: p.z, heading: headingOf(-Math.cos(H.angle), -Math.sin(H.angle)), pitch: 0, walking: t > 0 };
}

/**
 * Where an ant is, `c` seconds after it starts to climb the ladder. It ends up back in the queue,
 * `rejoin` seconds from the front.
 */
export function ridePose(c: number, rejoin = H.spacing): Pose {
  const towards = headingOf(-Math.cos(H.angle), -Math.sin(H.angle));
  if (c < H.climb) {
    const u = c / H.climb;
    const p = around(H.angle, H.ladderRadius + 0.1);
    return { ...p, y: 0.6 + u * (H.height - 1.2), heading: towards, pitch: Math.PI / 2, walking: true };
  }
  c -= H.climb;
  if (c < H.over) {
    const u = c / H.over;
    const k = Math.min(1, u * 2);
    const p = around(H.angle, H.ladderRadius + 0.1 + (H.slideRadius - H.ladderRadius - 0.1) * u);
    return { ...p, y: H.height - 0.6 + 0.65 * k, heading: towards, pitch: (Math.PI / 2) * (1 - k), walking: true };
  }
  c -= H.over;
  const sweep = H.turns * Math.PI * 2;
  if (c < H.slide) {
    const u = c / H.slide;
    const a = H.angle + u * sweep;
    const p = around(a, H.slideRadius);
    const pitch = -Math.atan((H.height - 0.15) / (sweep * H.slideRadius));
    return { ...p, y: slideY(u) + 0.06, heading: headingOf(-Math.sin(a), Math.cos(a)), pitch, walking: false };
  }
  c -= H.slide;
  // Off the end of the slide, round the outside, and back to the end of the queue.
  const u = Math.min(1, c / H.back);
  const start = H.angle + sweep;
  const arcEnd = H.angle + Math.PI * 2 * Math.ceil(H.turns) - 0.35;
  if (u < 0.75) {
    const k = u / 0.75;
    const a = start + k * (arcEnd - start);
    const r = H.slideRadius + (H.walkRadius - H.slideRadius) * Math.min(1, k * 3);
    const p = around(a, r);
    return { ...p, y: 0, heading: headingOf(-Math.sin(a), Math.cos(a)), pitch: 0, walking: true };
  }
  const k = (u - 0.75) / 0.25;
  const from = around(arcEnd, H.walkRadius);
  const to = queueSpot(rejoin);
  return {
    x: from.x + (to.x - from.x) * k,
    y: 0,
    z: from.z + (to.z - from.z) * k,
    heading: headingOf(to.x - from.x, to.z - from.z),
    pitch: 0,
    walking: true,
  };
}
