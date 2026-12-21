import * as THREE from 'three';
import { antBodyGeometry, antEyesGeometry, antLegsGeometry, antPupilsGeometry, ITEM_OFFSET, itemGeometry, toon } from './models';
import { bridgeY, heightAt, HELTER, queuePose, queueSpot, RAVINE, RIDE_TIME, ridePose, type Pose } from './geography';
import { ITEM_SHAPES, type ItemShape } from './palette';

export interface Ant {
  id: string;
  slot: number;
  shape: number;
  color: THREE.Color;
  pos: THREE.Vector3;
  heading: number;
  waypoints: THREE.Vector3[];
  speed: number;
  /** On the helter skelter. See AntSwarm.ride. */
  ride: Ride | null;
  /** Nose up, in radians, e.g. on a ladder. */
  pitch: number;
  /** Which way to face once it stops walking. */
  face: number | null;
  /** Seconds to wait before setting off on its walk. */
  delay: number;
  /** Let through by the traffic cop, and still walking off. */
  released: boolean;
  /** Being scanned while its payment is checked. */
  scanning: boolean;
  onBack: boolean;
  flip: number;
  asleep: boolean;
  /** Item size, 0.5–1, e.g. to show storing progress. */
  fill: number;
  dropped: { pos: THREE.Vector3; heading: number } | null;
  /** How the ant leaves the scene, once it runs out of waypoints. */
  exit: 'colony' | 'wander' | 'fade' | null;
  fade: number;
  walkPhase: number;
  walking: boolean;
  /** Where the ant was last sent, to avoid resending it to the same place. */
  goal: THREE.Vector3 | null;
  /** Which colour it was last given for its stage, e.g. grey when unknown. Set by the director. */
  tint: string | null;
}

/**
 * An ant's place on the helter skelter. `t` is the seconds until it starts to climb (> 0 while it
 * waits in the queue), or minus the seconds since (≤ 0); NaN until it reaches the queue and gets a
 * place. `rejoin` is where it will join the back of the queue, once it is off the slide.
 */
export interface Ride {
  t: number;
  rejoin: number | null;
}

/** A ride for an ant that hasn't reached the queue yet. */
export const newRide = (): Ride => ({ t: NaN, rejoin: null });

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
/** Ants are drawn a bit larger than their 1.3-unit model, so they read well from afar. */
export const ANT_SCALE = 1.4;
const BASE_SPEED = 6;
/** Longest a walk should take, in seconds; ants walk faster over long distances. */
const MAX_TRIP = 4.5;

/**
 * All the ants, drawn with instanced meshes: one per body part and one per item shape. Each ant has
 * a slot, the same in every mesh. Slots are reused, so the number of ants on screen is capped.
 */
export class AntSwarm {
  readonly group = new THREE.Group();
  readonly ants = new Map<string, Ant>();
  reducedMotion = false;
  /** Where the lane bridges are (their z), so ants can walk over the ravine. */
  laneZs: number[] = [];
  /** Called when an ant walks into the colony. */
  onDelivered: (id: string) => void = () => {};

  private readonly body: THREE.InstancedMesh;
  private readonly legs: THREE.InstancedMesh[];
  private readonly eyes: THREE.InstancedMesh;
  private readonly pupils: THREE.InstancedMesh;
  private readonly items: THREE.InstancedMesh[];
  private readonly free: number[] = [];
  private readonly bySlot: (Ant | null)[];
  private highWater = 0;

  // scratch objects
  private readonly m = new THREE.Matrix4();
  private readonly m2 = new THREE.Matrix4();
  private readonly rot = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();

  constructor(readonly capacity: number) {
    const mesh = (g: THREE.BufferGeometry, mat: THREE.Material): THREE.InstancedMesh => {
      const im = new THREE.InstancedMesh(g, mat, capacity);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.count = 0;
      im.frustumCulled = false;
      for (let i = 0; i < capacity; i++) im.setMatrixAt(i, ZERO);
      this.group.add(im);
      return im;
    };
    this.body = mesh(antBodyGeometry(), toon('#ffffff'));
    this.body.setColorAt(0, new THREE.Color());
    this.legs = [mesh(antLegsGeometry(0), toon('#4a3b33')), mesh(antLegsGeometry(1), toon('#4a3b33'))];
    this.eyes = mesh(antEyesGeometry(), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    this.pupils = mesh(antPupilsGeometry(), new THREE.MeshBasicMaterial({ color: '#1d1d1d' }));
    this.items = ITEM_SHAPES.map((shape) => {
      const im = mesh(itemGeometry(shape), toon('#ffffff'));
      im.setColorAt(0, new THREE.Color());
      return im;
    });
    this.bySlot = new Array(capacity).fill(null);
    for (let i = capacity - 1; i >= 0; i--) this.free.push(i);
  }

  get size(): number {
    return this.ants.size;
  }

  get(id: string): Ant | undefined {
    return this.ants.get(id);
  }

  /** Adds an ant, or returns null if every slot is in use. */
  spawn(id: string, color: string, shape: ItemShape, at: THREE.Vector3, heading = 0): Ant | null {
    const slot = this.free.pop();
    if (slot === undefined) return null;
    const ant: Ant = {
      id,
      slot,
      shape: Math.max(0, ITEM_SHAPES.indexOf(shape)),
      color: new THREE.Color(color),
      pos: at.clone(),
      heading,
      waypoints: [],
      speed: BASE_SPEED,
      ride: null,
      pitch: 0,
      face: null,
      delay: 0,
      released: false,
      scanning: false,
      onBack: false,
      flip: 0,
      asleep: false,
      fill: 1,
      dropped: null,
      exit: null,
      fade: 1,
      walkPhase: Math.random() * 6,
      walking: false,
      goal: null,
      tint: null,
    };
    this.ants.set(id, ant);
    this.bySlot[slot] = ant;
    this.highWater = Math.max(this.highWater, slot + 1);
    this.setColour(ant, ant.color);
    return ant;
  }

  setColour(ant: Ant, color: THREE.Color): void {
    this.body.setColorAt(ant.slot, color);
    this.tmpColor.copy(color).lerp(new THREE.Color('#ffffff'), 0.35);
    this.items[ant.shape].setColorAt(ant.slot, this.tmpColor);
    if (this.body.instanceColor) this.body.instanceColor.needsUpdate = true;
    const ic = this.items[ant.shape].instanceColor;
    if (ic) ic.needsUpdate = true;
  }

  /** Sends an ant along a path. Speeds it up if the walk is long. */
  walk(ant: Ant, points: THREE.Vector3[]): void {
    ant.ride = null;
    ant.face = null;
    ant.delay = 0;
    ant.released = false;
    ant.waypoints = points.map((p) => p.clone());
    ant.goal = points.length ? points[points.length - 1].clone() : null;
    let dist = 0;
    let prev = ant.pos;
    for (const p of ant.waypoints) {
      dist += prev.distanceTo(p);
      prev = p;
    }
    ant.speed = Math.max(BASE_SPEED, dist / MAX_TRIP);
    if (this.reducedMotion && ant.waypoints.length) {
      ant.pos.copy(ant.waypoints[ant.waypoints.length - 1]);
      ant.waypoints = [];
    }
  }

  remove(ant: Ant): void {
    this.ants.delete(ant.id);
    this.bySlot[ant.slot] = null;
    this.body.setMatrixAt(ant.slot, ZERO);
    for (const l of this.legs) l.setMatrixAt(ant.slot, ZERO);
    this.eyes.setMatrixAt(ant.slot, ZERO);
    this.pupils.setMatrixAt(ant.slot, ZERO);
    this.items[ant.shape].setMatrixAt(ant.slot, ZERO);
    this.free.push(ant.slot);
  }

  /** Moves every ant on by `dt` seconds and updates the meshes. */
  update(dt: number): void {
    const reduced = this.reducedMotion;
    for (const ant of [...this.ants.values()]) {
      this.move(ant, dt, reduced);
      if (!this.ants.has(ant.id)) continue;
      this.draw(ant, reduced);
    }
    for (const im of [this.body, ...this.legs, this.eyes, this.pupils, ...this.items]) {
      im.count = this.highWater;
      im.instanceMatrix.needsUpdate = true;
    }
  }

  private move(ant: Ant, dt: number, reduced: boolean): void {
    ant.walking = false;
    ant.pitch = 0;
    let pose: Pose | null = null;
    if (ant.waypoints.length && ant.delay > 0 && !reduced) {
      ant.delay -= dt;
    } else if (ant.waypoints.length) {
      const target = ant.waypoints[0];
      this.v.subVectors(target, ant.pos).setY(0);
      const dist = this.v.length();
      const step = ant.speed * dt;
      if (reduced || dist <= Math.max(step, 1e-4)) {
        ant.pos.x = target.x;
        ant.pos.z = target.z;
        ant.waypoints.shift();
        if (!ant.waypoints.length) ant.released = false;
      } else {
        ant.pos.addScaledVector(this.v, step / dist);
        this.turnTo(ant, Math.atan2(-this.v.z, this.v.x), dt);
        ant.walking = true;
      }
    } else if (ant.ride) {
      pose = this.ride(ant, dt, reduced);
    } else if (ant.exit) {
      ant.fade -= dt / (reduced ? 0.001 : ant.exit === 'colony' ? 0.35 : 1.4);
      if (ant.exit === 'wander' && !reduced) {
        ant.pos.x += Math.cos(ant.heading) * dt * 2.5;
        ant.pos.z -= Math.sin(ant.heading) * dt * 2.5;
        ant.walking = true;
      }
      if (ant.fade <= 0) {
        if (ant.exit === 'colony') this.onDelivered(ant.id);
        this.remove(ant);
        return;
      }
    } else if (ant.face !== null) {
      this.turnTo(ant, ant.face, reduced ? 1 : dt);
    }

    if (pose) {
      ant.pos.set(pose.x, pose.y, pose.z);
      ant.heading = pose.heading;
      ant.pitch = pose.pitch;
      ant.walking = pose.walking && !reduced;
    } else {
      // Follow the ground: over bridges, and down into the pit. Ants that wander off a bridge fall.
      const ground = heightAt(ant.pos.x, ant.pos.z, this.laneZs);
      const h = ground ?? (ant.exit === 'wander' ? -RAVINE.depth : bridgeY(ant.pos.x));
      ant.pos.y = reduced ? h : ant.pos.y + (h - ant.pos.y) * Math.min(1, dt * (ground === null ? 3 : 8));
    }

    const flipTarget = ant.onBack ? 1 : 0;
    ant.flip = reduced ? flipTarget : ant.flip + (flipTarget - ant.flip) * Math.min(1, dt * 5);
    if (ant.walking || (ant.onBack && !reduced)) ant.walkPhase += dt * (ant.onBack ? 7 : 13);
  }

  /** Moves an ant round the helter skelter: queue, climb, slide, walk back to the end of the queue. */
  private ride(ant: Ant, dt: number, reduced: boolean): Pose | null {
    const r = ant.ride!;
    if (Number.isNaN(r.t)) {
      // Just arrived: take the next place in the queue, and step into it.
      r.t = this.nextPlace(ant);
      const spot = queueSpot(r.t);
      if (Math.hypot(spot.x - ant.pos.x, spot.z - ant.pos.z) > 0.2) {
        ant.waypoints = [new THREE.Vector3(spot.x, 0, spot.z)];
        ant.speed = BASE_SPEED;
        return null;
      }
    }
    if (!reduced) {
      r.t -= dt;
      const c = -r.t;
      if (r.rejoin === null && c >= RIDE_TIME - HELTER.back) {
        // Off the slide: aim for the back of the queue as it will be by the time it gets there.
        r.rejoin = Math.max(HELTER.spacing, this.nextPlace(ant) - (RIDE_TIME - c));
      }
      if (c >= RIDE_TIME) {
        r.t = r.rejoin ?? HELTER.spacing;
        r.rejoin = null;
      }
    }
    return r.t > 0 ? queuePose(r.t) : ridePose(-r.t, r.rejoin ?? HELTER.spacing);
  }

  /** Seconds until the next free turn on the ladder, so that ants climb one at a time. */
  private nextPlace(except: Ant): number {
    let latest = -Infinity;
    for (const a of this.ants.values()) {
      const r = a.ride;
      if (a === except || !r || Number.isNaN(r.t)) continue;
      // When this ant will next be at the foot of the ladder (or was last, if it hasn't landed yet).
      const turn = r.t > 0 ? r.t : r.rejoin !== null ? r.rejoin + RIDE_TIME + r.t : r.t;
      latest = Math.max(latest, turn);
    }
    return Math.max(0, latest + HELTER.spacing);
  }

  private turnTo(ant: Ant, heading: number, dt: number): void {
    let d = heading - ant.heading;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    ant.heading += d * Math.min(1, dt * 10);
  }

  private draw(ant: Ant, reduced: boolean): void {
    const s = Math.max(0, Math.min(1, ant.fade)) * ANT_SCALE;
    const bob = ant.walking && !reduced ? Math.abs(Math.sin(ant.walkPhase)) * 0.06 : 0;
    this.e.set(ant.flip * Math.PI, ant.heading, ant.pitch, 'YXZ');
    this.q.setFromEuler(this.e);
    this.v.set(ant.pos.x, ant.pos.y + bob + ant.flip * 0.95 * ANT_SCALE, ant.pos.z);
    this.s.set(s, s, s);
    this.m.compose(this.v, this.q, this.s);
    this.body.setMatrixAt(ant.slot, this.m);

    const swing = ant.walking || (ant.onBack && !reduced) ? Math.sin(ant.walkPhase) * 0.35 : 0;
    this.legs[0].setMatrixAt(ant.slot, this.m2.copy(this.m).multiply(this.rot.makeRotationY(swing)));
    this.legs[1].setMatrixAt(ant.slot, this.m2.copy(this.m).multiply(this.rot.makeRotationY(-swing)));

    if (ant.asleep) {
      this.eyes.setMatrixAt(ant.slot, ZERO);
      this.pupils.setMatrixAt(ant.slot, ZERO);
    } else {
      this.eyes.setMatrixAt(ant.slot, this.m);
      this.pupils.setMatrixAt(ant.slot, this.m);
    }

    const items = this.items[ant.shape];
    if (ant.dropped) {
      // The item stays where it was dropped, and fades with the ant.
      this.e.set(0, ant.dropped.heading, 0);
      this.q.setFromEuler(this.e);
      this.v.copy(ant.dropped.pos).setY(ant.dropped.pos.y + 0.2);
      this.s.setScalar(s * 0.9);
      items.setMatrixAt(ant.slot, this.m2.compose(this.v, this.q, this.s));
    } else if (ant.onBack) {
      // Spilled next to the ant.
      this.e.set(0.3, ant.heading + 1, 0.2);
      this.q.setFromEuler(this.e);
      this.v.set(ant.pos.x + 1, ant.pos.y + 0.25, ant.pos.z + 0.7);
      this.s.setScalar(s * 0.8);
      items.setMatrixAt(ant.slot, this.m2.compose(this.v, this.q, this.s));
    } else {
      const f = ant.fill;
      this.m2.makeTranslation(ITEM_OFFSET.x, ITEM_OFFSET.y + bob * 0.5, ITEM_OFFSET.z).scale(this.s.set(f, f, f));
      items.setMatrixAt(ant.slot, this.m2.premultiply(this.m));
    }
  }

  /** The ant nearest to a ray (e.g. from a click), or null. */
  pick(ray: THREE.Ray, maxDistance = 0.9): Ant | null {
    let best: Ant | null = null;
    let bestAlong = Infinity;
    const p = this.v;
    for (const ant of this.ants.values()) {
      if (ant.exit) continue;
      p.set(ant.pos.x, ant.pos.y + 0.7 + ant.flip * 0.5, ant.pos.z);
      if (ray.distanceSqToPoint(p) > maxDistance * maxDistance) continue;
      const along = p.sub(ray.origin).dot(ray.direction);
      if (along > 0 && along < bestAlong) {
        bestAlong = along;
        best = ant;
      }
    }
    return best;
  }
}
