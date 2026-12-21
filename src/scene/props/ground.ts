import * as THREE from 'three';
import { Rng } from '../../data/demo/rng';
import { PIT, RAVINE } from '../geography';
import { toon } from '../models';
import { GROUND } from '../palette';
import { at, flat, label } from './util';

/** Radius of the ground. */
export const GROUND_RADIUS = 80;

type Poly = [number, number][];

/** Clips a polygon (x, z points) to x0 ≤ x ≤ x1. */
function clipX(poly: Poly, x0: number, x1: number): Poly {
  const clip = (pts: Poly, inside: (p: [number, number]) => boolean, edge: number): Poly => {
    const out: Poly = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const ina = inside(a);
      const inb = inside(b);
      if (ina) out.push(a);
      if (ina !== inb) {
        const t = (edge - a[0]) / (b[0] - a[0]);
        out.push([edge, a[1] + (b[1] - a[1]) * t]);
      }
    }
    return out;
  };
  return clip(clip(poly, (p) => p[0] >= x0, x0), (p) => p[0] <= x1, x1);
}

/** The part of the ground disc between two x values, as a shape to lie flat (shape y is −z). */
function slice(x0: number, x1: number): THREE.Shape {
  const disc: Poly = Array.from({ length: 160 }, (_, i) => {
    const a = (i / 160) * Math.PI * 2;
    return [Math.cos(a) * GROUND_RADIUS, Math.sin(a) * GROUND_RADIUS];
  });
  return new THREE.Shape(clipX(disc, x0, x1).map(([x, z]) => new THREE.Vector2(x, -z)));
}

const halfChord = (x: number): number => Math.sqrt(Math.max(0, GROUND_RADIUS ** 2 - x * x));

/** The grassy ground in two halves, the ravine between them, and the pit. */
export function buildGround(): THREE.Group {
  const group = new THREE.Group();
  const { west, east, depth } = RAVINE;

  group.add(flat(new THREE.ShapeGeometry(slice(-GROUND_RADIUS, west), 4), GROUND, 0));
  const eastShape = slice(east, GROUND_RADIUS);
  eastShape.holes.push(new THREE.Path().absarc(PIT.center.x, -PIT.center.z, PIT.radius, 0, Math.PI * 2, true));
  group.add(flat(new THREE.ShapeGeometry(eastShape, 48), GROUND, 0));

  // A darker rim round the edge, in two arcs either side of the ravine.
  const rimR = GROUND_RADIUS + 1;
  const ae = Math.acos(east / rimR);
  const aw = Math.acos(west / rimR);
  group.add(flat(new THREE.RingGeometry(GROUND_RADIUS - 2, GROUND_RADIUS + 4, 48, 1, -ae, 2 * ae), '#a8d08d', -0.01));
  group.add(flat(new THREE.RingGeometry(GROUND_RADIUS - 2, GROUND_RADIUS + 4, 48, 1, aw, 2 * Math.PI - 2 * aw), '#a8d08d', -0.01));

  // Ravine walls, in bands of rock, and a stream along the bottom.
  const bands = ['#b07d52', '#9c6a43', '#87593a'];
  for (const x of [west, east]) {
    const len = 2 * halfChord(x);
    bands.forEach((c, i) => {
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(len, depth / bands.length), toon(c, { side: THREE.DoubleSide }));
      wall.rotation.y = Math.PI / 2;
      wall.position.set(x, -(i + 0.5) * (depth / bands.length), 0);
      group.add(wall);
    });
  }
  group.add(flat(new THREE.ShapeGeometry(slice(west, east), 4), '#7d6148', -depth));
  const mid = (west + east) / 2;
  const stream = flat(new THREE.PlaneGeometry(3.6, 2 * halfChord(mid) - 2), '#79c7e3', -depth + 0.05);
  stream.position.x = mid;
  group.add(stream);
  const rng = new Rng(77);
  const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.7, 0), toon('#8d7b6a'), 60);
  const m = new THREE.Matrix4();
  for (let i = 0; i < rocks.count; i++) {
    let x = west + 0.8 + rng.next() * (east - west - 1.6);
    if (Math.abs(x - mid) < 2.4) x += x < mid ? -2.4 : 2.4;
    const z = (rng.next() * 2 - 1) * (halfChord(x) - 2);
    const s = 0.5 + rng.next() * 1.3;
    m.compose(new THREE.Vector3(x, -depth + 0.2 * s, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rng.next(), rng.next() * 6, 0)), new THREE.Vector3(s, s * 0.7, s));
    rocks.setMatrixAt(i, m);
  }
  group.add(rocks);

  group.add(buildPit());
  return group;
}

/** A round pit, sunk into the ground, with rocks round the edge. */
function buildPit(): THREE.Group {
  const pit = new THREE.Group();
  const { radius, depth } = PIT;
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, depth, 48, 1, true), toon('#6d4c41', { side: THREE.BackSide }));
  wall.position.y = -depth / 2;
  pit.add(wall);
  pit.add(flat(new THREE.CircleGeometry(radius, 48), '#a07a5a', -depth));
  // A few pebbles at the bottom, and rocks round the rim.
  const rng = new Rng(13);
  const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.55, 0), toon('#9e8e80'), 30);
  const m = new THREE.Matrix4();
  for (let i = 0; i < rocks.count; i++) {
    const a = (i / rocks.count) * Math.PI * 2 + rng.next() * 0.1;
    const s = 0.7 + rng.next() * 0.6;
    m.compose(
      new THREE.Vector3(Math.cos(a) * (radius + 0.5), 0.15, Math.sin(a) * (radius + 0.5)),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rng.next(), rng.next() * 6, 0)),
      new THREE.Vector3(s, s * 0.6, s),
    );
    rocks.setMatrixAt(i, m);
  }
  pit.add(rocks);
  // A warning sign on the rim.
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2, 6), toon('#5d4037'));
  post.position.set(-radius - 1.4, 1, -1.5);
  const sign = new THREE.Mesh(new THREE.CircleGeometry(0.6, 3), toon('#ffd166', { side: THREE.DoubleSide }));
  sign.position.set(-radius - 1.4, 2.1, -1.5);
  sign.rotation.z = Math.PI / 2;
  pit.add(post, sign);
  at(pit, PIT.center);
  const l = label('The pit · failed', 'label station');
  l.position.set(0, 1.2, -radius - 0.6);
  pit.add(l);
  return pit;
}
