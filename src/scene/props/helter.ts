import * as THREE from 'three';
import { HELTER, slideY } from '../geography';
import { toon } from '../models';
import { at, flat, label, merge, part, rod } from './util';

const H = HELTER;

/** A striped helter skelter with a spiral slide and a ladder, for retrying ants. */
export function buildHelterSkelter(): THREE.Group {
  const g = new THREE.Group();
  const dir = new THREE.Vector3(Math.cos(H.angle), 0, Math.sin(H.angle));
  const side = new THREE.Vector3(-dir.z, 0, dir.x);

  g.add(flat(new THREE.CircleGeometry(H.walkRadius + 1, 40), '#ffe8cc', 0.03));

  // The tower, in red and white bands, with a pointed roof and a flag.
  const bands = Math.ceil(H.height);
  for (let i = 0; i < bands; i++) {
    const h = H.height / bands;
    g.add(part(new THREE.CylinderGeometry(H.towerRadius, H.towerRadius, h, 20), i % 2 ? '#fff5e6' : '#e63946', 0, (i + 0.5) * h, 0));
  }
  const door = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1.5), toon('#5d4037'));
  door.position.set(0, 0.75, H.towerRadius + 0.01);
  g.add(door);
  const roofH = 2.4;
  const roofBase = H.height + 1.5;
  g.add(part(new THREE.ConeGeometry(H.towerRadius + 0.7, roofH, 20), '#e63946', 0, roofBase + roofH / 2));
  g.add(part(new THREE.CylinderGeometry(H.towerRadius + 0.75, H.towerRadius + 0.75, 0.25, 20), '#ffd166', 0, roofBase));
  // Posts holding up the roof over the top of the slide.
  for (let k = 0; k < 4; k++) {
    const a = H.angle + Math.PI / 4 + (k * Math.PI) / 2;
    const p = new THREE.Vector3(Math.cos(a) * (H.towerRadius + 0.5), 0, Math.sin(a) * (H.towerRadius + 0.5));
    g.add(new THREE.Mesh(rod(p.clone().setY(H.height), p.clone().setY(roofBase), 0.07), toon('#ffd166')));
  }
  const flagTop = roofBase + roofH + 1.1;
  g.add(new THREE.Mesh(rod(new THREE.Vector3(0, roofBase + roofH - 0.2, 0), new THREE.Vector3(0, flagTop, 0), 0.05), toon('#5d4037')));
  const flag = new THREE.Mesh(new THREE.CircleGeometry(0.5, 3), toon('#ffd166', { side: THREE.DoubleSide }));
  flag.position.set(0.42, flagTop - 0.35, 0);
  g.add(flag);

  // The slide: a spiral ribbon with a rail on each side.
  const steps = 160;
  const sweep = H.turns * Math.PI * 2;
  const r0 = H.slideRadius - H.slideHalfWidth;
  const r1 = H.slideRadius + H.slideHalfWidth;
  const positions: number[] = [];
  const index: number[] = [];
  const inner: THREE.Vector3[] = [];
  const outer: THREE.Vector3[] = [];
  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    const a = H.angle + s * sweep;
    const y = slideY(s);
    const c = Math.cos(a);
    const sn = Math.sin(a);
    positions.push(c * r0, y, sn * r0, c * r1, y, sn * r1);
    inner.push(new THREE.Vector3(c * r0, y + 0.28, sn * r0));
    outer.push(new THREE.Vector3(c * r1, y + 0.32, sn * r1));
    if (i < steps) {
      const k = i * 2;
      index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const ribbon = new THREE.BufferGeometry();
  ribbon.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  ribbon.setIndex(index);
  ribbon.computeVertexNormals();
  g.add(new THREE.Mesh(ribbon, toon('#ffd166', { side: THREE.DoubleSide })));
  g.add(
    new THREE.Mesh(
      merge([
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(inner), 200, 0.08, 5),
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(outer), 200, 0.1, 5),
      ]),
      toon('#f08a5d'),
    ),
  );
  // Poles under the outside of the slide, clear of the ladder.
  const poles: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 6; k++) {
    const a = H.angle + Math.PI / 6 + (k * Math.PI) / 3;
    const s = (((a - H.angle) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) / sweep;
    const p = new THREE.Vector3(Math.cos(a) * (r1 + 0.15), 0, Math.sin(a) * (r1 + 0.15));
    poles.push(rod(p, p.clone().setY(slideY(s)), 0.07));
  }
  g.add(new THREE.Mesh(merge(poles), toon('#c9b79c')));

  // The ladder up to a little platform at the top of the slide.
  const ladder: THREE.BufferGeometry[] = [];
  const foot = dir.clone().multiplyScalar(H.ladderRadius);
  for (const s of [-0.45, 0.45]) {
    const base = foot.clone().addScaledVector(side, s);
    ladder.push(rod(base, base.clone().setY(H.height + 0.9), 0.07));
  }
  for (let y = 0.4; y < H.height; y += 0.5) {
    ladder.push(rod(foot.clone().addScaledVector(side, -0.45).setY(y), foot.clone().addScaledVector(side, 0.45).setY(y), 0.045));
  }
  g.add(new THREE.Mesh(merge(ladder), toon('#8d6e63')));
  const deckLen = H.ladderRadius + 0.3 - H.towerRadius;
  const deck = new THREE.Mesh(new THREE.BoxGeometry(deckLen, 0.16, 1.3), toon('#c9a27e'));
  deck.position.copy(dir.clone().multiplyScalar(H.towerRadius + deckLen / 2)).setY(H.height + 0.02);
  deck.rotation.y = -H.angle;
  g.add(deck);

  at(g, H.center);
  const l = label('Retry loop · helter skelter', 'label station');
  l.position.set(0, roofBase + roofH + 2.2, 0);
  g.add(l);
  return g;
}
