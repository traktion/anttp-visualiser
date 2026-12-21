import * as THREE from 'three';
import { EXPRESS_END, STATIONS } from '../geography';
import { toon } from '../models';
import { label, merge, part, rod } from './util';

const WIDTH = 2.4;
const ROPE_Z = 1.75;
const POSTS = 9;
const CAMERAS = 5;

interface Flash {
  bulb: THREE.Mesh;
  burst: THREE.Mesh;
  next: number;
  glow: number;
}

/** The express path, as a red carpet between velvet ropes, with cameras flashing as ants go by. */
export class RedCarpet {
  readonly group = new THREE.Group();
  private readonly flashes: Flash[] = [];

  constructor() {
    const from = STATIONS.express;
    const to = EXPRESS_END;
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    // Build along +x from the start, then turn to face the end.
    const g = new THREE.Group();
    g.position.set(from.x, 0, from.z);
    g.rotation.y = Math.atan2(-(to.z - from.z), to.x - from.x);
    this.group.add(g);

    const carpet = new THREE.Mesh(new THREE.PlaneGeometry(length + 1, WIDTH), toon('#c1121f'));
    carpet.rotation.x = -Math.PI / 2;
    carpet.position.set(length / 2, 0.035, 0);
    g.add(carpet);
    for (const s of [-1, 1]) {
      const trim = new THREE.Mesh(new THREE.PlaneGeometry(length + 1, 0.14), toon('#f4c430'));
      trim.rotation.x = -Math.PI / 2;
      trim.position.set(length / 2, 0.04, s * (WIDTH / 2 - 0.07));
      g.add(trim);
    }

    // Gold posts with velvet ropes swinging between them.
    const posts: THREE.BufferGeometry[] = [];
    const ropes: THREE.BufferGeometry[] = [];
    for (const s of [-1, 1]) {
      for (let i = 0; i < POSTS; i++) {
        const x = (length * i) / (POSTS - 1);
        const z = s * ROPE_Z;
        posts.push(new THREE.CylinderGeometry(0.24, 0.28, 0.08, 14).translate(x, 0.04, z));
        posts.push(rod(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, 1.05, z), 0.06, 10));
        posts.push(new THREE.SphereGeometry(0.13, 12, 8).translate(x, 1.12, z));
        if (i < POSTS - 1) {
          const x2 = (length * (i + 1)) / (POSTS - 1);
          const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(x, 0.98, z), new THREE.Vector3((x + x2) / 2, 0.45, z), new THREE.Vector3(x2, 0.98, z));
          ropes.push(new THREE.TubeGeometry(curve, 16, 0.055, 6));
        }
      }
    }
    g.add(new THREE.Mesh(merge(posts), toon('#e0b04a')));
    g.add(new THREE.Mesh(merge(ropes), toon('#8d0b13')));

    // Photographers' cameras on tripods along the far side, flashing now and then.
    const tripods: THREE.BufferGeometry[] = [];
    const bulbMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0 });
    for (let i = 0; i < CAMERAS; i++) {
      const x = (length * (i + 0.5)) / CAMERAS;
      const z = -ROPE_Z - 1.5 - (i % 2) * 0.6;
      const top = new THREE.Vector3(x, 1.25, z);
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2;
        tripods.push(rod(top, new THREE.Vector3(x + Math.cos(a) * 0.4, 0, z + Math.sin(a) * 0.4), 0.035, 5));
      }
      const body = part(new THREE.BoxGeometry(0.5, 0.36, 0.34), '#37474f', x, 1.45, z);
      const lens = part(new THREE.CylinderGeometry(0.11, 0.13, 0.25, 12), '#263238', x, 1.45, z + 0.28);
      lens.rotation.x = Math.PI / 2;
      const flashGun = part(new THREE.BoxGeometry(0.26, 0.2, 0.18), '#eceff1', x, 1.76, z + 0.02);
      const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.02), bulbMat.clone());
      bulb.position.set(x, 1.77, z + 0.12);
      const burst = new THREE.Mesh(
        new THREE.SphereGeometry(1, 16, 12),
        new THREE.MeshBasicMaterial({ color: '#fffbe6', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      burst.position.copy(bulb.position);
      burst.visible = false;
      g.add(body, lens, flashGun, bulb, burst);
      this.flashes.push({ bulb, burst, next: 0.5 + i * 0.7, glow: 0 });
    }
    g.add(new THREE.Mesh(merge(tripods), toon('#455a64')));

    const l = label('Red carpet · executing', 'label station');
    l.position.set(length * 0.55, 1.6, -ROPE_Z - 2.6);
    g.add(l);
  }

  /** Flashes the cameras now and then, more often while ants are on the carpet. */
  update(dt: number, reduced: boolean, busy: boolean): void {
    for (const f of this.flashes) {
      if (reduced) {
        f.glow = 0;
      } else {
        f.next -= dt * (busy ? 1 : 0.25);
        if (f.next <= 0) {
          f.glow = 1;
          f.next = 0.6 + Math.random() * 2.4;
        }
        f.glow = Math.max(0, f.glow - dt * 6);
      }
      (f.bulb.material as THREE.MeshBasicMaterial).opacity = f.glow;
      const burstMat = f.burst.material as THREE.MeshBasicMaterial;
      burstMat.opacity = f.glow * 0.55;
      f.burst.visible = f.glow > 0.01;
      f.burst.scale.setScalar(0.4 + (1 - f.glow) * 1.4);
    }
  }
}
