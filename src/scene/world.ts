import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { Rng } from '../data/demo/rng';
import type { AntSwarm } from './ants';
import {
  CARPET_APPROACH,
  COLONY_DOOR,
  EXPRESS_END,
  HELTER,
  LANE_BACK_X,
  LANE_FRONT_X,
  PIT,
  RAVINE,
  ROAD_END,
  STATIONS,
  type Vec,
} from './geography';
import type { LaneInfo } from './layout';
import { toon } from './models';
import { Bridges } from './props/bridges';
import { TollBooth } from './props/booth';
import { RedCarpet } from './props/carpet';
import { TrafficCop } from './props/cop';
import { buildGround, GROUND_RADIUS } from './props/ground';
import { buildHelterSkelter } from './props/helter';
import { Scanner } from './props/scanner';
import { at, flat, label } from './props/util';

const TYPE_TINTS: Record<string, string> = { BULK: '#f08a5d', KEYED: '#3bb273', UNORDERED: '#5fa8d3' };

/** The ground, stations, colony and trails. Trails are rebuilt when the queues change. */
export class World {
  readonly group = new THREE.Group();
  private readonly lanesGroup = new THREE.Group();
  private readonly bridges = new Bridges();
  private readonly booth = new TollBooth();
  private readonly carpet = new RedCarpet();
  private readonly scanner = new Scanner();
  private readonly cop = new TrafficCop();
  private laneSignature = '';
  private readonly colony: THREE.Group;
  private readonly colonyLabel: CSS2DObject;
  readonly overflowLabels = new Map<string, CSS2DObject>();

  constructor() {
    this.group.add(this.lanesGroup, this.bridges.group, this.booth.group, this.carpet.group, this.scanner.group, this.cop.group);
    this.group.add(buildGround(), buildHelterSkelter());
    this.buildStations();
    this.colony = this.buildColony();
    this.colonyLabel = label('Colony', 'label station colony-label');
    at(this.colonyLabel, STATIONS.colony, 9);
    this.group.add(this.colonyLabel);
    this.buildPaths();
    this.buildGrass();
  }

  setDelivered(count: number): void {
    const s = 1 + Math.log10(1 + count) * 0.22;
    this.colony.scale.set(s, s, s);
    this.colonyLabel.element.textContent = `Colony · ${count.toLocaleString()} delivered`;
  }

  /** Moves the animated parts: the barrier, the cop, the scanners and the cameras. */
  update(dt: number, swarm: AntSwarm): void {
    this.booth.update(dt, swarm);
    this.cop.update(dt, swarm);
    this.scanner.update(dt, swarm);
    let busy = false;
    for (const ant of swarm.ants.values()) {
      if (ant.pos.x > STATIONS.express.x && ant.pos.x < EXPRESS_END.x && ant.pos.z < -3 && ant.pos.z > -7) {
        busy = true;
        break;
      }
    }
    this.carpet.update(dt, swarm.reducedMotion, busy);
  }

  setLanes(lanes: LaneInfo[]): void {
    const sig = lanes.map((l) => `${l.key}@${l.z}`).join('|');
    if (sig === this.laneSignature) return;
    this.laneSignature = sig;
    for (const child of [...this.lanesGroup.children]) {
      this.lanesGroup.remove(child);
      if (child instanceof CSS2DObject) child.element.remove();
    }
    this.bridges.setLanes(lanes);
    for (const lane of lanes) {
      // A little signpost at the back of each trail, coloured by queue type.
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.6, 6), toon('#8d6e63'));
      post.position.set(LANE_BACK_X - 2.2, 0.8, lane.z);
      const sign = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.6, 1.1), toon(TYPE_TINTS[lane.type] ?? '#9e9e9e'));
      sign.position.set(LANE_BACK_X - 2.2, 1.5, lane.z);
      const text = label(lane.label, 'label lane-label');
      text.center.set(1, 0.5);
      text.position.set(LANE_BACK_X - 3, 0.6, lane.z);
      this.lanesGroup.add(post, sign, text);
    }
  }

  /** Shows "+N more" where a group has more commands than it draws. */
  setOverflow(overflow: Map<string, number>, where: Map<string, Vec>): void {
    for (const [group, obj] of this.overflowLabels) {
      if (!overflow.has(group)) {
        this.group.remove(obj);
        obj.element.remove();
        this.overflowLabels.delete(group);
      }
    }
    for (const [group, n] of overflow) {
      let obj = this.overflowLabels.get(group);
      if (!obj) {
        obj = label('', 'label overflow');
        this.overflowLabels.set(group, obj);
        this.group.add(obj);
      }
      const v = where.get(group);
      if (v) obj.position.set(v.x, 0.4, v.z);
      obj.element.textContent = `+${n.toLocaleString()} more`;
    }
  }

  private disc(v: Vec, r: number, color: string, name: string, y = 0.04): void {
    this.group.add(at(flat(new THREE.CircleGeometry(r, 40), color, y), v, y));
    const l = label(name, 'label station');
    at(l, v, 3.2);
    this.group.add(l);
  }

  private buildStations(): void {
    // Entrance arch, where new commands arrive.
    const arch = new THREE.Group();
    for (const dz of [-2.2, 2.2]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.35, 3, 10), toon('#a1887f'));
      post.position.set(0, 1.5, dz);
      arch.add(post);
    }
    const top = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.28, 8, 20, Math.PI), toon('#a1887f'));
    top.position.y = 3;
    top.rotation.y = Math.PI / 2;
    arch.add(top);
    this.group.add(at(arch, STATIONS.entrance));
    const entranceLabel = label('Incoming commands', 'label station');
    this.group.add(at(entranceLabel, STATIONS.entrance, 6));

    // Guard post for writes waiting for approval.
    const guard = new THREE.Group();
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 3.2, 8), toon('#c9b79c'));
    tower.position.y = 1.6;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(1.4, 1.2, 8), toon('#e15a97'));
    roof.position.y = 3.8;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6), toon('#5d4037'));
    pole.position.y = 5;
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.55), toon('#ffd166', { side: THREE.DoubleSide }));
    flag.position.set(0.45, 5.5, 0);
    guard.add(tower, roof, pole, flag);
    this.group.add(at(guard, STATIONS.guard));
    this.disc({ x: STATIONS.guard.x, z: STATIONS.guard.z + 3.5 }, 5, '#d8efc4', 'Guard post · needs approval');

    // Nest, where restored commands sleep until the network is back.
    const nest = new THREE.Mesh(new THREE.SphereGeometry(3.2, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), toon('#b08968'));
    nest.scale.y = 0.6;
    this.group.add(at(nest, { x: STATIONS.nest.x, z: STATIONS.nest.z + 4 }));
    const hole = flat(new THREE.CircleGeometry(0.9, 20), '#4e342e', 0.05);
    hole.rotation.set(-0.2, 0, 0);
    hole.position.set(STATIONS.nest.x, 0.7, STATIONS.nest.z + 1.2);
    this.group.add(hole);
    this.disc({ x: STATIONS.nest.x, z: STATIONS.nest.z - 1 }, 5, '#e6d3b3', 'Nest · restored from disk');

    this.disc(STATIONS.unknown, 5, '#d6d6d6', 'Unknown');

    // Road to the colony, for storing.
    const road = flat(new THREE.PlaneGeometry(ROAD_END.x - STATIONS.road.x + 2, 3.2), '#e2c792', 0.025);
    road.position.set((ROAD_END.x + STATIONS.road.x) / 2, 0.025, STATIONS.road.z);
    this.group.add(road);
    const roadLabel = label('Storing', 'label station');
    this.group.add(at(roadLabel, { x: 20, z: 1.8 }, 1.4));
  }

  private buildColony(): THREE.Group {
    const colony = new THREE.Group();
    const mound = new THREE.Mesh(new THREE.SphereGeometry(6.5, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), toon('#c68b59'));
    mound.scale.y = 0.75;
    colony.add(mound);
    const top = new THREE.Mesh(new THREE.SphereGeometry(2.5, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), toon('#d9a066'));
    top.position.y = 4.2;
    top.scale.y = 0.8;
    colony.add(top);
    const door = new THREE.Mesh(new THREE.CircleGeometry(1.3, 24), toon('#3e2723'));
    door.position.set(COLONY_DOOR.x - STATIONS.colony.x + 0.6, 1.1, 0);
    door.rotation.y = -Math.PI / 2;
    colony.add(door);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.4;
      const pebble = new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 6), toon('#a1887f'));
      pebble.position.set(Math.cos(a) * 6.8, 0.2, Math.sin(a) * 6.8);
      colony.add(pebble);
    }
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 3, 6), toon('#5d4037'));
    pole.position.y = 6.2;
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1), toon('#e15a97', { side: THREE.DoubleSide }));
    flag.position.set(0.8, 7.2, 0);
    colony.add(pole, flag);
    this.group.add(at(colony, STATIONS.colony));
    return colony;
  }

  /** Faint dashed paths between the stations, so the state machine can be traced on the ground. */
  private buildPaths(): void {
    // Paths into the pit stop at its edge.
    const rim = (from: Vec): Vec => {
      const dx = from.x - PIT.center.x;
      const dz = from.z - PIT.center.z;
      const d = Math.hypot(dx, dz);
      return { x: PIT.center.x + (dx / d) * (PIT.radius + 1), z: PIT.center.z + (dz / d) * (PIT.radius + 1) };
    };
    const queueEnd = { x: HELTER.center.x + HELTER.walkRadius + 1, z: HELTER.center.z };
    const pts: [Vec, Vec][] = [
      [STATIONS.entrance, { x: LANE_BACK_X - 1, z: 0 }],
      [STATIONS.entrance, STATIONS.guard],
      [STATIONS.guard, { x: LANE_BACK_X - 1, z: -6 }],
      [STATIONS.nest, { x: LANE_BACK_X - 1, z: 6 }],
      [{ x: LANE_FRONT_X + 1.5, z: 0 }, STATIONS.batching],
      [{ x: LANE_FRONT_X + 1.5, z: 0 }, { x: STATIONS.booth.x - 2, z: 0 }],
      [{ x: LANE_FRONT_X + 1.5, z: 0 }, CARPET_APPROACH],
      [CARPET_APPROACH, STATIONS.express],
      [STATIONS.batching, { x: STATIONS.booth.x - 2, z: 0 }],
      [STATIONS.booth, STATIONS.checking],
      [STATIONS.checking, STATIONS.road],
      [queueEnd, { x: STATIONS.booth.x - 2, z: 0 }],
      [ROAD_END, COLONY_DOOR],
      [EXPRESS_END, COLONY_DOOR],
      [STATIONS.booth, rim(STATIONS.booth)],
      [STATIONS.road, rim(STATIONS.road)],
    ];
    const positions: number[] = [];
    for (const [a, b] of pts) positions.push(a.x, 0.06, a.z, b.x, 0.06, b.z);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const lines = new THREE.LineSegments(geom, new THREE.LineDashedMaterial({ color: '#7a6a4f', dashSize: 0.6, gapSize: 0.5, transparent: true, opacity: 0.45 }));
    lines.computeLineDistances();
    this.group.add(lines);
  }

  private buildGrass(): void {
    const rng = new Rng(2026);
    const busy: [Vec, number][] = [
      ...Object.values(STATIONS).map((v): [Vec, number] => [v, 8]),
      [STATIONS.colony, 11],
    ];
    busy.push([PIT.center, PIT.radius + 2], [HELTER.center, HELTER.walkRadius + 2]);
    const ok = (x: number, z: number): boolean =>
      !(x > LANE_BACK_X - 5 && x < LANE_FRONT_X + 3 && Math.abs(z) < 17) &&
      !(x > RAVINE.west - 1.5 && x < RAVINE.east + 1.5) &&
      !(Math.abs(x) < 8 && z > 2 && z < 18) &&
      !(x > 8 && x < 32 && Math.abs(z) < 6) &&
      busy.every(([v, r]) => (v.x - x) ** 2 + (v.z - z) ** 2 > r * r);
    const tufts = new THREE.InstancedMesh(new THREE.ConeGeometry(0.18, 0.7, 5), toon('#7cbf6a'), 500);
    const flowers = new THREE.InstancedMesh(new THREE.SphereGeometry(0.2, 8, 6), toon('#ffffff'), 120);
    const m = new THREE.Matrix4();
    const colours = ['#ffafcc', '#ffd166', '#bde0fe', '#ffffff', '#cdb4db'].map((c) => new THREE.Color(c));
    let t = 0;
    let f = 0;
    for (let i = 0; i < 3000 && (t < 500 || f < 120); i++) {
      const r = Math.sqrt(rng.next()) * (GROUND_RADIUS - 6);
      const a = rng.next() * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (!ok(x, z)) continue;
      if (t < 500) {
        const h = 0.6 + rng.next() * 0.8;
        tufts.setMatrixAt(t++, m.compose(new THREE.Vector3(x, 0.3 * h, z), new THREE.Quaternion(), new THREE.Vector3(1, h, 1)));
      } else if (f < 120) {
        flowers.setMatrixAt(f, m.makeTranslation(x, 0.25, z));
        flowers.setColorAt(f++, rng.pick(colours));
      }
    }
    tufts.count = t;
    flowers.count = f;
    this.group.add(tufts, flowers);
  }
}
