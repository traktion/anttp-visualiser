import * as THREE from 'three';
import { BRIDGE_HALF_WIDTH, bridgeY, LANE_BACK_X, LANE_FRONT_X, RAVINE } from '../geography';
import type { LaneInfo } from '../layout';
import { toon } from '../models';
import { merge, rod } from './util';

const PLANK_GAP = 0.62;
const DECK_FROM = LANE_BACK_X - 1.8;
const DECK_TO = LANE_FRONT_X + 1.2;
const POST_HEIGHT = 1.6;
const RAIL_HEIGHT = 1.4;
const PLANK_COLOURS = ['#b5835a', '#a87447', '#c4935f', '#9b6b42'].map((c) => new THREE.Color(c));

/** Height of the hand ropes, following the deck's sag. */
const railY = (x: number): number => RAIL_HEIGHT + bridgeY(x) * 1.05;

/** A rope bridge over the ravine for each lane. Rebuilt when the lanes change. */
export class Bridges {
  readonly group = new THREE.Group();
  private readonly materials = {
    plank: toon('#ffffff'),
    rope: toon('#d9b779'),
    post: toon('#7a5236'),
  };

  setLanes(lanes: LaneInfo[]): void {
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) child.geometry.dispose();
    }
    if (!lanes.length) return;

    const perBridge = Math.floor((DECK_TO - DECK_FROM) / PLANK_GAP);
    const planks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.46, 0.12, BRIDGE_HALF_WIDTH * 2), this.materials.plank, perBridge * lanes.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const one = new THREE.Vector3(1, 1, 1);
    let n = 0;
    const ropes: THREE.BufferGeometry[] = [];
    const posts: THREE.BufferGeometry[] = [];
    const hangers: number[] = [];

    for (const lane of lanes) {
      for (let i = 0; i < perBridge; i++) {
        const x = DECK_FROM + (i + 0.5) * PLANK_GAP;
        // Tilt each plank to follow the sag, with a little wobble so it looks hand-made.
        const slope = (bridgeY(x + 0.05) - bridgeY(x - 0.05)) / 0.1;
        const wobble = Math.sin(i * 12.9898 + lane.z * 78.233) * 0.04;
        e.set(wobble, wobble * 2, Math.atan(slope));
        m.compose(new THREE.Vector3(x, bridgeY(x) - 0.07, lane.z), q.setFromEuler(e), one);
        planks.setMatrixAt(n, m);
        const shade = (i * 7 + Math.round(Math.abs(lane.z) * 3)) % PLANK_COLOURS.length;
        planks.setColorAt(n, PLANK_COLOURS[shade]);
        n++;
      }
      const postXs = [RAVINE.west - 0.9, RAVINE.east + 0.9];
      for (const side of [-1, 1]) {
        const z = lane.z + side * (BRIDGE_HALF_WIDTH + 0.08);
        for (const px of postXs) posts.push(rod(new THREE.Vector3(px, -0.2, z), new THREE.Vector3(px, POST_HEIGHT, z), 0.12, 8));
        // Hand rope, from post to post, and a lower rope along the deck edge.
        const top: THREE.Vector3[] = [];
        const low: THREE.Vector3[] = [];
        for (let k = 0; k <= 24; k++) {
          const x = postXs[0] + ((postXs[1] - postXs[0]) * k) / 24;
          top.push(new THREE.Vector3(x, k === 0 || k === 24 ? POST_HEIGHT - 0.15 : railY(x), z));
          low.push(new THREE.Vector3(x, bridgeY(x) + 0.12, z));
        }
        ropes.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(top), 48, 0.06, 5));
        ropes.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(low), 48, 0.045, 5));
        // Little ropes tying the hand rope to the deck.
        for (let x = RAVINE.west + 1; x < RAVINE.east; x += 1.25) hangers.push(x, bridgeY(x) + 0.1, z, x, railY(x), z);
      }
    }
    planks.count = n;
    if (planks.instanceColor) planks.instanceColor.needsUpdate = true;
    this.group.add(planks);
    this.group.add(new THREE.Mesh(merge(ropes), this.materials.rope));
    this.group.add(new THREE.Mesh(merge(posts), this.materials.post));
    const hangerGeom = new THREE.BufferGeometry();
    hangerGeom.setAttribute('position', new THREE.Float32BufferAttribute(hangers, 3));
    this.group.add(new THREE.LineSegments(hangerGeom, new THREE.LineBasicMaterial({ color: '#a0804f' })));
  }
}
