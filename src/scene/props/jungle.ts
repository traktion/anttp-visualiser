import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Rng } from '../../data/demo/rng';
import { EXPRESS_END, HELTER, LANE_BACK_X, LANE_FRONT_X, PIT, RAVINE, STATIONS, type Vec } from '../geography';
import { toon } from '../models';
import { GROUND_RADIUS } from './ground';
import { rod } from './util';

/**
 * The jungle round the activity area: palm trees, big-leafed bushes, ferns and flowers, with tall
 * canopy trees round the edge and vines down the ravine walls. Plants get denser the further they
 * are from where the ants work, and tall ones keep out of the foreground so they don't hide the view.
 */

// ------------------------------------------------------------------ where plants may grow

type Clearing =
  | { kind: 'circle'; c: Vec; r: number }
  | { kind: 'rect'; x0: number; x1: number; z0: number; z1: number }
  | { kind: 'path'; a: Vec; b: Vec; r: number };

const circle = (c: Vec, r: number): Clearing => ({ kind: 'circle', c, r });
const rect = (x0: number, x1: number, z0: number, z1: number): Clearing => ({ kind: 'rect', x0, x1, z0, z1 });
const path = (a: Vec, b: Vec, r: number): Clearing => ({ kind: 'path', a, b, r });

/** Areas the ants use, kept clear of plants. */
const CLEARINGS: Clearing[] = [
  rect(LANE_BACK_X - 8, LANE_FRONT_X + 4, -16, 16), // the bridges and their ends
  rect(STATIONS.entrance.x - 4, LANE_BACK_X, -9, 9), // from the entrance to the lanes
  circle(STATIONS.entrance, 6),
  circle({ x: STATIONS.guard.x, z: STATIONS.guard.z + 3.5 }, 7),
  circle({ x: STATIONS.nest.x, z: STATIONS.nest.z + 1 }, 8),
  path(STATIONS.guard, { x: LANE_BACK_X - 1, z: -6 }, 3),
  path(STATIONS.nest, { x: LANE_BACK_X - 1, z: 6 }, 3),
  rect(-21, 9, -3, 3), // the toll booth queue
  rect(-8, 19, 2, 20), // the batching pen and the scanner
  circle(HELTER.center, HELTER.walkRadius + 2),
  rect(HELTER.center.x, HELTER.center.x + 17, HELTER.center.z - 3, HELTER.center.z + 3), // its queue
  rect(STATIONS.express.x - 15, EXPRESS_END.x + 2, -11, 3), // the red carpet and the way to it
  rect(STATIONS.road.x - 2, 33, -3, 3), // the road
  circle(STATIONS.colony, 14),
  circle(PIT.center, PIT.radius + 3),
  circle(STATIONS.unknown, 7),
];

function distanceTo(c: Clearing, x: number, z: number): number {
  switch (c.kind) {
    case 'circle':
      return Math.hypot(x - c.c.x, z - c.c.z) - c.r;
    case 'rect': {
      const dx = Math.max(c.x0 - x, 0, x - c.x1);
      const dz = Math.max(c.z0 - z, 0, z - c.z1);
      return dx || dz ? Math.hypot(dx, dz) : -Math.min(x - c.x0, c.x1 - x, z - c.z0, c.z1 - z);
    }
    case 'path': {
      const bx = c.b.x - c.a.x;
      const bz = c.b.z - c.a.z;
      const t = Math.max(0, Math.min(1, ((x - c.a.x) * bx + (z - c.a.z) * bz) / (bx * bx + bz * bz)));
      return Math.hypot(x - c.a.x - bx * t, z - c.a.z - bz * t) - c.r;
    }
  }
}

/** How far a point is from anywhere the ants use (negative inside), or −1 if nothing can grow there. */
export function clearance(x: number, z: number): number {
  if (x > RAVINE.west - 1.2 && x < RAVINE.east + 1.2) return -1;
  if (Math.hypot(x, z) > GROUND_RADIUS - 2) return -1;
  let d = Infinity;
  for (const c of CLEARINGS) d = Math.min(d, distanceTo(c, x, z));
  return d;
}

/** In front of the activity area, nearer the camera, where tall plants would hide the view. */
const inForeground = (x: number, z: number): boolean => z > 24 && x > -50 && x < 42;

// ------------------------------------------------------------------ geometry

/** Gives a geometry one colour, as a vertex colour, so different parts can be merged into one mesh. */
function paint(g: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const n = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(n.attributes)) if (name !== 'position' && name !== 'normal') n.deleteAttribute(name);
  const c = new THREE.Color(color);
  const count = n.attributes.position.count;
  const colours = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) colours.set([c.r, c.g, c.b], i * 3);
  n.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  return n;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts, false);
  if (!g) throw new Error('could not merge plant geometry');
  return g;
}

/**
 * A leaf or frond along +x from the origin: it rises at `lift` radians, then droops. The spine is
 * raised a little, so it catches the light like a folded leaf.
 */
function leaf(length: number, width: number, droop: number, lift: number, segments = 10): THREE.BufferGeometry {
  const positions: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const x = t * length * Math.cos(lift * 0.5);
    const y = t * length * Math.sin(lift) - droop * t * t;
    const w = width * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.08)), 0.7);
    positions.push(x, y, -w, x, y + w * 0.25, 0, x, y, w);
    if (i < segments) {
      const k = i * 3;
      index.push(k, k + 3, k + 1, k + 1, k + 3, k + 4, k + 1, k + 4, k + 2, k + 2, k + 4, k + 5);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

const turned = (g: THREE.BufferGeometry, yaw: number, at: THREE.Vector3): THREE.BufferGeometry => g.rotateY(yaw).translate(at.x, at.y, at.z);

const FROND_GREENS = ['#3f9142', '#4caf50', '#2e7d32', '#56b35a'];

function palm(height: number, bend: number, rng: Rng): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const at = (t: number): THREE.Vector3 => new THREE.Vector3(bend * t * t, height * t, 0);
  const segments = 9;
  for (let i = 0; i < segments; i++) {
    const t0 = i / segments;
    const t1 = (i + 1) / segments;
    const r = 0.36 - 0.13 * t0;
    parts.push(paint(rod(at(t0), at(t1), r, 7), i % 2 ? '#8a6a48' : '#a0784f'));
  }
  const top = at(1);
  const fronds = 9;
  for (let k = 0; k < fronds; k++) {
    const yaw = (k / fronds) * Math.PI * 2 + rng.range(-0.15, 0.15);
    const g = leaf(rng.range(3, 3.8), 0.55, rng.range(1.5, 2.3), rng.range(0.35, 0.65), 12);
    parts.push(paint(turned(g, yaw, top), FROND_GREENS[k % FROND_GREENS.length]));
  }
  for (let k = 0; k < 4; k++) {
    const g = leaf(1.8, 0.35, 0.4, 1.1, 8);
    parts.push(paint(turned(g, (k / 4) * Math.PI * 2 + 0.4, top), '#7cc96b'));
  }
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    parts.push(paint(new THREE.IcosahedronGeometry(0.22, 0).translate(top.x + Math.cos(a) * 0.32, top.y - 0.35, Math.sin(a) * 0.32), '#6d4c2f'));
  }
  return merge(parts);
}

const BUSH_GREENS = ['#2f7d3a', '#3a8f45', '#25693a', '#43a047'];

function bush(rng: Rng, leaves: number, size: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < leaves; k++) {
    const yaw = (k / leaves) * Math.PI * 2 + rng.range(-0.3, 0.3);
    const g = leaf(size * rng.range(0.8, 1.2), size * 0.42, size * 0.5, rng.range(0.7, 1.2), 8);
    parts.push(paint(turned(g, yaw, new THREE.Vector3(0, 0.05, 0)), BUSH_GREENS[k % BUSH_GREENS.length]));
  }
  return merge(parts);
}

function fern(rng: Rng): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 12; k++) {
    const g = leaf(rng.range(1.3, 1.9), 0.2, 0.9, rng.range(0.6, 1.0), 6);
    parts.push(paint(turned(g, (k / 12) * Math.PI * 2, new THREE.Vector3(0, 0.05, 0)), k % 2 ? '#6abf4b' : '#5aa83f'));
  }
  return merge(parts);
}

function canopyTree(rng: Rng): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const h = rng.range(6, 8);
  parts.push(paint(rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.3, h, 0.2), 0.5, 8), '#6d4c41'));
  parts.push(paint(rod(new THREE.Vector3(0.1, h * 0.6, 0), new THREE.Vector3(1.6, h * 0.85, 0.4), 0.2, 6), '#6d4c41'));
  const greens = ['#2e7d32', '#388e3c', '#1b5e20', '#43a047'];
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    const r = k === 0 ? 0 : rng.range(1.4, 2.2);
    const s = rng.range(1.8, 2.7);
    parts.push(paint(new THREE.IcosahedronGeometry(s, 1).translate(Math.cos(a) * r, h + rng.range(0, 1.6), Math.sin(a) * r), greens[k % greens.length]));
  }
  return merge(parts);
}

/** A clump of grass blades. */
function tuft(rng: Rng): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const blades = 6;
  for (let k = 0; k < blades; k++) {
    const g = leaf(rng.range(0.6, 1.1), 0.07, rng.range(0.15, 0.4), rng.range(1.1, 1.4), 3);
    parts.push(paint(turned(g, (k / blades) * Math.PI * 2 + rng.range(-0.3, 0.3), new THREE.Vector3(0, 0, 0)), k % 2 ? '#5fa84a' : '#4e9a3c'));
  }
  return merge(parts);
}

function flower(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [paint(rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.5, 0), 0.03, 4), '#3f7d3a')];
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    parts.push(paint(new THREE.IcosahedronGeometry(0.16, 0).scale(1, 0.35, 0.7).translate(Math.cos(a) * 0.16, 0.55, Math.sin(a) * 0.16), '#ffffff'));
  }
  parts.push(paint(new THREE.IcosahedronGeometry(0.08, 0).translate(0, 0.6, 0), '#fff3b0'));
  return merge(parts);
}

/** Vines hanging down the ravine walls, with leaves along them. */
function vines(rng: Rng): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const [x, out] of [
    [RAVINE.west, 1],
    [RAVINE.east, -1],
  ] as const) {
    const half = Math.sqrt(GROUND_RADIUS ** 2 - x * x) - 3;
    for (let i = 0; i < 45; i++) {
      const z = rng.range(-half, half);
      const len = rng.range(2, RAVINE.depth * 0.75);
      const pts: THREE.Vector3[] = [];
      const steps = 8;
      const phase = rng.range(0, 6);
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        pts.push(new THREE.Vector3(x + out * (0.08 + 0.25 * Math.sin(t * Math.PI)), 0.05 - len * t, z + Math.sin(phase + t * 5) * 0.35));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      parts.push(paint(new THREE.TubeGeometry(curve, 10, 0.05, 4), '#3b6e2a'));
      for (let k = 1; k < 7; k++) {
        const p = curve.getPoint(k / 7);
        parts.push(paint(new THREE.IcosahedronGeometry(0.22, 0).scale(1, 0.6, 1.3).translate(p.x + out * 0.1, p.y, p.z), k % 2 ? '#4caf50' : '#2e7d32'));
      }
    }
  }
  return merge(parts);
}

// ------------------------------------------------------------------ planting

interface Kind {
  geoms: THREE.BufferGeometry[];
  count: number;
  /** Starts appearing this far from the clearings, and is at its thickest this far out. */
  from: number;
  full: number;
  /** Keeps this far from other tall plants (0 for small ones). */
  spacing: number;
  tall: boolean;
  scale: [number, number];
  /** Each one gets a bright colour. */
  flower?: boolean;
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function buildJungle(): THREE.Group {
  const group = new THREE.Group();
  const rng = new Rng(4242);
  const material = toon('#ffffff', { vertexColors: true, side: THREE.DoubleSide });

  // Darker patches of undergrowth, so the ground isn't one flat colour.
  const patches = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 18).rotateX(-Math.PI / 2), toon('#ffffff'), 140);
  const patchColours = ['#a9d98e', '#9ccf80', '#b4df9b', '#93c977'].map((c) => new THREE.Color(c));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  let n = 0;
  for (let tries = 0; tries < 3000 && n < patches.count; tries++) {
    const x = rng.range(-GROUND_RADIUS, GROUND_RADIUS);
    const z = rng.range(-GROUND_RADIUS, GROUND_RADIUS);
    const c = clearance(x, z);
    const r = rng.range(1.5, 5);
    if (c < r + 0.5) continue;
    m.compose(new THREE.Vector3(x, 0.01 + n * 0.00005, z), q.setFromAxisAngle(up, rng.next() * 6), new THREE.Vector3(r, 1, r * rng.range(0.6, 1)));
    patches.setMatrixAt(n, m);
    patches.setColorAt(n++, rng.pick(patchColours));
  }
  patches.count = n;
  group.add(patches);

  const kinds: Kind[] = [
    { geoms: [canopyTree(rng), canopyTree(rng), canopyTree(rng)], count: 45, from: 9, full: 22, spacing: 5.5, tall: true, scale: [0.9, 1.35] },
    { geoms: [palm(6.5, 0.6, rng), palm(8, 1.6, rng), palm(9.5, 2.6, rng)], count: 85, from: 2.5, full: 12, spacing: 3.6, tall: true, scale: [0.8, 1.2] },
    { geoms: [bush(rng, 7, 1.9), bush(rng, 9, 2.3), bush(rng, 6, 1.5)], count: 300, from: 1, full: 8, spacing: 0, tall: false, scale: [0.7, 1.3] },
    { geoms: [fern(rng), fern(rng)], count: 280, from: 0.5, full: 6, spacing: 0, tall: false, scale: [0.7, 1.3] },
    { geoms: [flower()], count: 170, from: 0.5, full: 4, spacing: 0, tall: false, scale: [0.8, 1.3], flower: true },
    { geoms: [tuft(rng), tuft(rng), tuft(rng)], count: 800, from: 0.3, full: 3, spacing: 0, tall: false, scale: [0.7, 1.4] },
  ];
  const trunks: Vec[] = [];
  const flowerColours = ['#ff4d6d', '#ff9f1c', '#ffd60a', '#c77dff', '#ff70a6', '#ffffff'].map((c) => new THREE.Color(c));

  for (const kind of kinds) {
    const meshes = kind.geoms.map((g) => {
      const im = new THREE.InstancedMesh(g, material, kind.count);
      im.count = 0;
      group.add(im);
      return im;
    });
    let placed = 0;
    for (let tries = 0; tries < kind.count * 40 && placed < kind.count; tries++) {
      const r = Math.sqrt(rng.next()) * (GROUND_RADIUS - 2);
      const a = rng.next() * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const c = clearance(x, z);
      if (c < kind.from || rng.next() > 0.15 + 0.85 * smoothstep(kind.from, kind.full, c)) continue;
      if (kind.tall && inForeground(x, z)) continue;
      if (kind.spacing && trunks.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < kind.spacing ** 2)) continue;
      if (kind.tall) trunks.push({ x, z });
      const im = meshes[placed % meshes.length];
      const s = rng.range(kind.scale[0], kind.scale[1]);
      m.compose(new THREE.Vector3(x, 0, z), q.setFromAxisAngle(up, rng.next() * Math.PI * 2), new THREE.Vector3(s, s, s));
      im.setMatrixAt(im.count, m);
      const tint = kind.flower ? rng.pick(flowerColours) : new THREE.Color().setHSL(0, 0, rng.range(0.85, 1.05));
      im.setColorAt(im.count, tint);
      im.count++;
      placed++;
    }
    for (const im of meshes) if (im.instanceColor) im.instanceColor.needsUpdate = true;
  }

  // A few plants down on the ravine floor, either side of the stream.
  const floorPlants = [fern(rng), bush(rng, 6, 1.6)].map((geom) => {
    const im = new THREE.InstancedMesh(geom, material, 40);
    im.count = 0;
    group.add(im);
    return im;
  });
  const mid = (RAVINE.west + RAVINE.east) / 2;
  for (let i = 0; i < 80; i++) {
    let x = rng.range(RAVINE.west + 1, RAVINE.east - 1);
    if (Math.abs(x - mid) < 2.6) x += x < mid ? -2.6 : 2.6;
    const half = Math.sqrt(GROUND_RADIUS ** 2 - x * x) - 3;
    const z = rng.range(-half, half);
    const im = floorPlants[i % 2];
    const s = rng.range(0.7, 1.2);
    im.setMatrixAt(im.count++, m.compose(new THREE.Vector3(x, -RAVINE.depth, z), q.setFromAxisAngle(up, rng.next() * 6), new THREE.Vector3(s, s, s)));
  }

  group.add(new THREE.Mesh(vines(rng), material));
  return group;
}
