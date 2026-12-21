import * as THREE from 'three';
import type { AntSwarm } from '../ants';
import { BATCH_FRONT_Z, BATCH_LINE_LENGTH, BATCH_LINES_X, BATCH_SPACING, COP, STOP_LINE_Z } from '../geography';
import { toon } from '../models';
import { at, flat, label, part, rod, signTexture } from './util';

/** Seconds the cop keeps saying GO after the last ant goes by. */
const GO_HOLD = 0.5;

/**
 * The batching pen: ants in the same payment batch wait in a line behind the stop line, and a
 * traffic cop holds them there until the batch is ready, then waves them through one at a time.
 */
export class TrafficCop {
  readonly group = new THREE.Group();
  private readonly paddle: THREE.Group;
  private readonly faces: THREE.Mesh[] = [];
  private readonly stop = signTexture('STOP', '#d62828');
  private readonly go = signTexture('GO', '#2a9d8f');
  private readonly waveArm: THREE.Group;
  private showingGo = false;
  private hold = 0;
  private time = 0;

  constructor() {
    const back = BATCH_FRONT_Z + BATCH_LINE_LENGTH * BATCH_SPACING;
    const width = Math.max(...BATCH_LINES_X.map(Math.abs)) * 2 + 3;

    // The pen, painted lanes for each line, and the stop line.
    const pen = flat(new THREE.PlaneGeometry(width, back - STOP_LINE_Z + 1), '#fff1b8', 0.03);
    pen.position.set(0, 0.03, (back + STOP_LINE_Z) / 2);
    this.group.add(pen);
    for (const x of BATCH_LINES_X) {
      for (let z = BATCH_FRONT_Z + 0.6; z < back - 0.5; z += 1.4) {
        const dash = flat(new THREE.PlaneGeometry(0.12, 0.7), '#e8cf7a', 0.04);
        dash.position.set(x + 1.15, 0.04, z);
        this.group.add(dash);
      }
    }
    const line = flat(new THREE.PlaneGeometry(width, 0.3), '#ffffff', 0.045);
    line.position.set(0, 0.045, STOP_LINE_Z);
    this.group.add(line);
    for (const s of [-1, 1]) {
      const cone = new THREE.Group();
      cone.add(part(new THREE.ConeGeometry(0.35, 0.9, 14), '#f77f00', 0, 0.45));
      cone.add(part(new THREE.CylinderGeometry(0.2, 0.25, 0.14, 14), '#ffffff', 0, 0.5));
      cone.add(part(new THREE.BoxGeometry(0.8, 0.06, 0.8), '#f77f00', 0, 0.03));
      at(cone, { x: (s * width) / 2, z: STOP_LINE_Z });
      this.group.add(cone);
    }
    const l = label('Batching · waiting for the cop', 'label station');
    l.position.set(0, 0.5, back + 2.2);
    l.center.set(0.5, 0);
    this.group.add(l);

    // The cop: a smart blue ant standing upright, facing the lines (+z).
    const cop = new THREE.Group();
    const navy = '#22577a';
    for (const s of [-1, 1]) cop.add(new THREE.Mesh(rod(new THREE.Vector3(s * 0.2, 0, 0), new THREE.Vector3(s * 0.18, 0.7, 0), 0.08), toon('#3e2723')));
    const body = part(new THREE.SphereGeometry(0.5, 18, 14), navy, 0, 1.05, 0);
    body.scale.set(1, 1.2, 0.85);
    cop.add(body);
    cop.add(part(new THREE.SphereGeometry(0.3, 14, 10), navy, 0, 1.68, 0));
    cop.add(part(new THREE.BoxGeometry(0.16, 0.2, 0.06), '#f4c430', -0.18, 1.35, 0.42));
    cop.add(part(new THREE.CylinderGeometry(0.52, 0.5, 0.1, 18), '#1b1b1b', 0, 0.86, 0));
    cop.add(part(new THREE.SphereGeometry(0.42, 18, 14), '#8d6e63', 0, 2.1, 0));
    for (const s of [-1, 1]) {
      cop.add(part(new THREE.SphereGeometry(0.14, 12, 10), '#ffffff', s * 0.16, 2.16, 0.32));
      cop.add(new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), new THREE.MeshBasicMaterial({ color: '#1d1d1d' })).translateX(s * 0.16).translateY(2.16).translateZ(0.44));
      cop.add(new THREE.Mesh(rod(new THREE.Vector3(s * 0.2, 2.45, 0), new THREE.Vector3(s * 0.5, 2.95, 0.1), 0.025), toon('#4a3b33')));
      cop.add(part(new THREE.SphereGeometry(0.06, 8, 6), '#4a3b33', s * 0.5, 2.97, 0.1));
    }
    cop.add(part(new THREE.CylinderGeometry(0.36, 0.4, 0.3, 18), navy, 0, 2.55, 0));
    cop.add(part(new THREE.CylinderGeometry(0.46, 0.46, 0.05, 18), '#1b1b1b', 0, 2.41, 0.06));
    cop.add(part(new THREE.BoxGeometry(0.14, 0.14, 0.04), '#f4c430', 0, 2.56, 0.37));

    // Right arm holds the STOP/GO paddle up; the left arm waves ants on.
    const holdArm = new THREE.Group();
    holdArm.position.set(0.42, 1.5, 0);
    holdArm.add(new THREE.Mesh(rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.45, 0.1, 0.25), 0.07), toon(navy)));
    this.paddle = new THREE.Group();
    this.paddle.position.set(0.5, 0.1, 0.3);
    this.paddle.add(new THREE.Mesh(rod(new THREE.Vector3(0, -0.2, 0), new THREE.Vector3(0, 1.1, 0), 0.04), toon('#bdbdbd')));
    for (const facing of [0, Math.PI]) {
      const face = new THREE.Mesh(new THREE.CircleGeometry(0.55, 28), new THREE.MeshBasicMaterial({ map: this.stop }));
      face.position.set(0, 1.55, facing ? -0.011 : 0.011);
      face.rotation.y = facing;
      this.paddle.add(face);
      this.faces.push(face);
    }
    holdArm.add(this.paddle);
    cop.add(holdArm);
    this.waveArm = new THREE.Group();
    this.waveArm.position.set(-0.42, 1.5, 0);
    this.waveArm.add(new THREE.Mesh(rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(-0.15, -0.6, 0.1), 0.07), toon(navy)));
    this.waveArm.add(part(new THREE.SphereGeometry(0.1, 10, 8), '#ffffff', -0.15, -0.65, 0.1));
    cop.add(this.waveArm);
    at(cop, COP);
    this.group.add(cop);
  }

  update(dt: number, swarm: AntSwarm): void {
    this.time += dt;
    let passing = false;
    for (const ant of swarm.ants.values()) {
      if (ant.released && ant.waypoints.length && !ant.exit) {
        passing = true;
        break;
      }
    }
    this.hold = passing ? GO_HOLD : Math.max(0, this.hold - dt);
    const go = this.hold > 0;
    if (go !== this.showingGo) {
      this.showingGo = go;
      for (const f of this.faces) (f.material as THREE.MeshBasicMaterial).map = go ? this.go : this.stop;
    }
    const reduced = swarm.reducedMotion;
    // Waving: swing the free arm up and round, towards the booth.
    const target = go ? (reduced ? 2.2 : 2.2 + Math.sin(this.time * 9) * 0.5) : 0;
    this.waveArm.rotation.z += (-target - this.waveArm.rotation.z) * (reduced ? 1 : Math.min(1, dt * 10));
    this.paddle.rotation.y += ((go ? Math.PI * 2 : 0) - this.paddle.rotation.y) * (reduced ? 1 : Math.min(1, dt * 8));
  }
}
