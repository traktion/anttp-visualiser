import * as THREE from 'three';
import type { AntSwarm } from '../ants';
import { STATIONS } from '../geography';
import { at, label, part } from './util';

const BAR_LENGTH = 3.6;
/** The barrier goes up for ants walking through this far either side of it. */
const ZONE_X = 2.2;
const ZONE_Z = 2.8;

/** The toll booth for quoting and paying, with a barrier that lifts to let ants through. */
export class TollBooth {
  readonly group = new THREE.Group();
  private readonly arm: THREE.Group;
  private lift = 0;

  constructor() {
    const g = new THREE.Group();
    g.add(part(new THREE.BoxGeometry(1.8, 2.2, 1.8), '#90caf9', 0, 1.1, -2.2));
    const roof = part(new THREE.ConeGeometry(1.6, 1, 4), '#1e88e5', 0, 2.7, -2.2);
    roof.rotation.y = Math.PI / 4;
    g.add(roof);
    const window = part(new THREE.BoxGeometry(1.2, 0.7, 0.05), '#e3f2fd', 0, 1.45, -1.28);
    g.add(window);
    g.add(part(new THREE.CylinderGeometry(0.3, 0.3, 0.06, 16), '#ffd166', 0.95, 1.6, -2.2).rotateZ(Math.PI / 2));

    // The barrier: a striped arm on a pivot by the hut, resting on a little stand.
    g.add(part(new THREE.BoxGeometry(0.5, 1.2, 0.5), '#ef5350', 0, 0.6, -1.15));
    g.add(part(new THREE.BoxGeometry(0.12, 0.8, 0.12), '#9e9e9e', 0, 0.4, BAR_LENGTH - 1.3));
    this.arm = new THREE.Group();
    this.arm.position.set(0, 1.15, -1.15);
    for (let i = 0; i < 5; i++) {
      this.arm.add(part(new THREE.BoxGeometry(0.16, 0.16, BAR_LENGTH / 5), i % 2 ? '#ffffff' : '#ef5350', 0, 0, (i + 0.5) * (BAR_LENGTH / 5)));
    }
    this.arm.add(part(new THREE.BoxGeometry(0.3, 0.3, 0.5), '#616161', 0, 0, -0.35));
    g.add(this.arm);
    at(g, STATIONS.booth);
    this.group.add(g);
    const l = label('Toll booth · quoting and paying', 'label station');
    at(l, { x: STATIONS.booth.x, z: STATIONS.booth.z - 2.2 }, 4);
    this.group.add(l);
  }

  update(dt: number, swarm: AntSwarm): void {
    const bx = STATIONS.booth.x;
    const bz = STATIONS.booth.z;
    let open = false;
    for (const ant of swarm.ants.values()) {
      if (!ant.waypoints.length || ant.exit || ant.delay > 0) continue;
      if (Math.abs(ant.pos.z - bz) > ZONE_Z || Math.abs(ant.pos.x - bx) > ZONE_X) continue;
      // Only ants going through, not ones arriving at the queue.
      const next = ant.waypoints[0];
      if (ant.pos.x >= bx || next.x > bx) {
        open = true;
        break;
      }
    }
    const target = open ? 1 : 0;
    this.lift = swarm.reducedMotion ? target : this.lift + (target - this.lift) * Math.min(1, dt * (open ? 12 : 4));
    this.arm.rotation.x = -this.lift * 1.4;
  }
}
