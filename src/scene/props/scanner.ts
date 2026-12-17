import * as THREE from 'three';
import type { AntSwarm } from '../ants';
import { STATIONS } from '../geography';
import { toon } from '../models';
import { at, flat, label, merge, rod } from './util';

const MAX_SCANS = 32;
const HALF = 4.4;
const TOP = 3.9;
/** Where the beam starts, under each scanner head. */
const HEAD_Y = 3.25;
const LOW = 0.12;
const HIGH = 1.75;

/**
 * A gantry over the ants whose payments are being checked. A scanner head slides over each one, and
 * a red laser line sweeps up and down it, like a barcode scanner.
 */
export class Scanner {
  readonly group = new THREE.Group();
  private readonly heads: THREE.InstancedMesh;
  private readonly lenses: THREE.InstancedMesh;
  private readonly fans: THREE.InstancedMesh;
  private readonly beams: THREE.InstancedMesh;
  private readonly glows: THREE.InstancedMesh;
  private time = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor() {
    const g = new THREE.Group();
    g.add(flat(new THREE.PlaneGeometry(HALF * 2 + 1, HALF * 2 + 1), '#ffe0b2', 0.03));
    // Hazard stripes along the front edge.
    for (let i = 0; i < 9; i++) {
      const stripe = flat(new THREE.PlaneGeometry(0.5, 0.5), i % 2 ? '#212121' : '#ffd166', 0.04);
      stripe.position.set(-HALF + 0.5 + i * ((HALF * 2 - 1) / 8), 0.04, HALF + 0.25);
      g.add(stripe);
    }
    const frame: THREE.BufferGeometry[] = [];
    const corners = [
      [-HALF, -HALF],
      [HALF, -HALF],
      [HALF, HALF],
      [-HALF, HALF],
    ];
    for (const [x, z] of corners) frame.push(new THREE.BoxGeometry(0.32, TOP, 0.32).translate(x, TOP / 2, z));
    for (let i = 0; i < 4; i++) {
      const [x1, z1] = corners[i];
      const [x2, z2] = corners[(i + 1) % 4];
      frame.push(rod(new THREE.Vector3(x1, TOP, z1), new THREE.Vector3(x2, TOP, z2), 0.16, 4));
    }
    // Rails the heads slide along.
    for (let z = -HALF + 2.2; z < HALF; z += 2.2) frame.push(rod(new THREE.Vector3(-HALF, TOP, z), new THREE.Vector3(HALF, TOP, z), 0.07, 4));
    g.add(new THREE.Mesh(merge(frame), toon('#607d8b')));
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 8), new THREE.MeshBasicMaterial({ color: '#ff5252' }));
    lamp.position.set(-HALF, TOP + 0.25, -HALF);
    g.add(lamp);
    at(g, STATIONS.checking);
    this.group.add(g);
    const l = label('Checking payment · scanner', 'label station');
    l.position.set(STATIONS.checking.x, 0.3, STATIONS.checking.z + HALF + 1.2);
    l.center.set(0.5, 0);
    this.group.add(l);

    const mesh = (geom: THREE.BufferGeometry, mat: THREE.Material): THREE.InstancedMesh => {
      const im = new THREE.InstancedMesh(geom, mat, MAX_SCANS);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.count = 0;
      im.frustumCulled = false;
      this.group.add(im);
      return im;
    };
    this.heads = mesh(new THREE.BoxGeometry(0.7, TOP - HEAD_Y, 0.5).translate(0, (TOP - HEAD_Y) / 2, 0), toon('#37474f'));
    this.lenses = mesh(new THREE.BoxGeometry(0.5, 0.06, 0.2), new THREE.MeshBasicMaterial({ color: '#ff1744' }));
    // A fan of light from the head down to the line: a triangle with its point at the origin and its base at y = −1.
    const fan = new THREE.BufferGeometry();
    fan.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, -1.05, -1, 0, 1.05, -1, 0], 3));
    this.fans = mesh(
      fan,
      new THREE.MeshBasicMaterial({ color: '#ff1744', transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    this.beams = mesh(new THREE.BoxGeometry(2.1, 0.08, 0.08), new THREE.MeshBasicMaterial({ color: '#ff1744' }));
    this.glows = mesh(
      new THREE.BoxGeometry(2.2, 0.22, 0.22),
      new THREE.MeshBasicMaterial({ color: '#ff5252', transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
  }

  update(dt: number, swarm: AntSwarm): void {
    this.time += dt;
    const reduced = swarm.reducedMotion;
    let n = 0;
    for (const ant of swarm.ants.values()) {
      if (n >= MAX_SCANS) break;
      if (!ant.scanning || ant.exit || ant.waypoints.length) continue;
      const sweep = reduced ? 0.5 : 0.5 + 0.5 * Math.sin(this.time * 2.4 + ant.slot * 1.7);
      const y = ant.pos.y + LOW + sweep * (HIGH - LOW);
      this.q.setFromAxisAngle(this.up, ant.heading);
      this.s.set(1, 1, 1);
      this.heads.setMatrixAt(n, this.m.compose(this.v.set(ant.pos.x, HEAD_Y, ant.pos.z), this.q, this.s));
      this.lenses.setMatrixAt(n, this.m.compose(this.v.set(ant.pos.x, HEAD_Y - 0.02, ant.pos.z), this.q, this.s));
      this.beams.setMatrixAt(n, this.m.compose(this.v.set(ant.pos.x, y, ant.pos.z), this.q, this.s));
      this.glows.setMatrixAt(n, this.m);
      this.s.set(1, HEAD_Y - y, 1);
      this.fans.setMatrixAt(n, this.m.compose(this.v.set(ant.pos.x, HEAD_Y, ant.pos.z), this.q, this.s));
      n++;
    }
    for (const im of [this.heads, this.lenses, this.fans, this.beams, this.glows]) {
      im.count = n;
      im.instanceMatrix.needsUpdate = true;
    }
  }
}
