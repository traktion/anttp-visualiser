import { describe, expect, it } from 'vitest';
import {
  bridgeCrossing,
  CARPET_APPROACH,
  EXPRESS_END,
  onCarpet,
  viaCarpet,
  bridgeY,
  heightAt,
  HELTER,
  PIT,
  queuePose,
  queueSpot,
  RAVINE,
  ravineSide,
  RIDE_TIME,
  ridePose,
  STATIONS,
  viaBridges,
  type Vec,
} from '../../src/scene/geography';

const LANES = [-6, 0, 6];

/** Every point along a walk, every 0.1, so we can check none of it is over the ravine off a bridge. */
function sample(from: Vec, points: Vec[]): Vec[] {
  const out: Vec[] = [];
  let a = from;
  for (const b of points) {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.1));
    for (let i = 0; i <= n; i++) out.push({ x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n });
    a = b;
  }
  return out;
}

describe('the ravine', () => {
  it('has bridges that sag in the middle and meet the ground at the edges', () => {
    expect(bridgeY(RAVINE.west)).toBeCloseTo(0);
    expect(bridgeY(RAVINE.east)).toBeCloseTo(0);
    expect(bridgeY((RAVINE.west + RAVINE.east) / 2)).toBeCloseTo(-RAVINE.sag);
    expect(bridgeY(RAVINE.west - 5)).toBe(0);
  });

  it('has ground only where there is a bridge', () => {
    expect(heightAt(-20, 0, LANES)).toBeCloseTo(bridgeY(-20));
    expect(heightAt(-20, 3, LANES)).toBeNull();
    expect(heightAt(-50, 3, LANES)).toBe(0);
  });

  it('sends every walk across it over a bridge', () => {
    const walks: [Vec, Vec[]][] = [
      [STATIONS.entrance, [{ x: 20, z: 15 }]],
      [STATIONS.guard, [{ x: -8, z: 3 }]],
      [{ x: 30, z: -40 }, [STATIONS.nest]],
      [{ x: -20, z: 0 }, [{ x: -20, z: 6 }]],
      [{ x: -20, z: 0 }, [STATIONS.booth, STATIONS.entrance]],
      [STATIONS.nest, [{ x: -25, z: 6 }]],
    ];
    for (const [from, points] of walks) {
      const path = viaBridges(from, points, LANES);
      for (const p of sample(from, path)) {
        if (ravineSide(p) === 0) expect(heightAt(p.x, p.z, LANES), `${JSON.stringify(p)} on the way from ${JSON.stringify(from)}`).not.toBeNull();
      }
      expect(path[path.length - 1]).toEqual(points[points.length - 1]);
    }
  });

  it('leaves walks that do not cross it alone', () => {
    expect(bridgeCrossing({ x: 0, z: 0 }, { x: 20, z: 20 }, LANES)).toEqual([]);
    expect(bridgeCrossing({ x: -20, z: 0 }, { x: -25, z: 0 }, LANES)).toEqual([]);
  });
});

describe('the pit', () => {
  it('is lower than the ground', () => {
    expect(heightAt(PIT.center.x, PIT.center.z, LANES)).toBe(-PIT.depth);
    expect(heightAt(PIT.center.x + PIT.radius + 1, PIT.center.z, LANES)).toBe(0);
  });
});

describe('the helter skelter', () => {
  const dist = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.z - b.z);

  it('goes from the queue, up the ladder, down the slide and back to the queue without jumps', () => {
    expect(dist(queuePose(0), ridePose(0))).toBeLessThan(1);
    let prev = ridePose(0);
    let top = 0;
    for (let c = 0.02; c < RIDE_TIME; c += 0.02) {
      const p = ridePose(c);
      expect(Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z), `at ${c.toFixed(2)}s`).toBeLessThan(0.5);
      top = Math.max(top, p.y);
      prev = p;
    }
    expect(top).toBeGreaterThan(HELTER.height);
    expect(dist(ridePose(RIDE_TIME), queueSpot(HELTER.spacing))).toBeLessThan(0.01);
    expect(ridePose(RIDE_TIME).y).toBe(0);
  });

  it('climbs nose up and slides down with its legs still', () => {
    expect(ridePose(HELTER.climb / 2).pitch).toBeCloseTo(Math.PI / 2);
    const sliding = ridePose(HELTER.climb + HELTER.over + HELTER.slide / 2);
    expect(sliding.pitch).toBeLessThan(0);
    expect(sliding.walking).toBe(false);
  });
});

describe('the red carpet', () => {
  const S = STATIONS.express;
  const middle = { x: (S.x + EXPRESS_END.x) / 2, z: (S.z + EXPRESS_END.z) / 2 };

  it('knows what is on it', () => {
    expect(onCarpet(middle)).toBe(true);
    expect(onCarpet(S)).toBe(true);
    expect(onCarpet(STATIONS.booth)).toBe(false);
    expect(onCarpet({ x: middle.x, z: middle.z + 3 })).toBe(false);
  });

  it('is walked onto from its start, coming round the toll booth from the lanes', () => {
    expect(viaCarpet({ x: -6, z: 8 }, [middle])).toEqual([CARPET_APPROACH, S, middle]);
  });

  it('is walked onto from its start from nearby, without the detour', () => {
    expect(viaCarpet({ x: 6, z: -14 }, [middle])).toEqual([S, middle]);
  });

  it('is left at the far end for the colony, and back at the start for anything else', () => {
    expect(viaCarpet(middle, [{ x: 31, z: 0 }])).toEqual([EXPRESS_END, { x: 31, z: 0 }]);
    expect(viaCarpet(middle, [STATIONS.mishaps])).toEqual([S, STATIONS.mishaps]);
  });

  it('leaves walks along it alone', () => {
    expect(viaCarpet(S, [middle, EXPRESS_END])).toEqual([middle, EXPRESS_END]);
  });
});
