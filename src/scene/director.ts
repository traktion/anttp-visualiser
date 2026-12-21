import * as THREE from 'three';
import type { VisualStage } from '../data/types';
import type { Entry, MergeResult, Store, Transition } from '../model/store';
import { inferPath, isTerminal } from '../model/transitions';
import { newRide, type Ant, type AntSwarm } from './ants';
import {
  anchorFor,
  COLONY_DOOR,
  EXPRESS_END,
  LANE_BACK_X,
  LANE_FRONT_X,
  layoutLanes,
  place,
  ROAD_END,
  STATIONS,
  type LaneInfo,
  type Placement,
  type Vec,
} from './layout';
import { BATCH_FRONT_Z, BATCH_SPACING, GATE_Z, RELEASE_GAP, viaBridges, viaCarpet } from './geography';
import { styleFor } from './palette';
import type { World } from './world';

const v3 = (v: Vec): THREE.Vector3 => new THREE.Vector3(v.x, 0, v.z);
const inLane = (s: VisualStage | null): boolean => s === 'QUEUED' || s === 'BLOCKED';
const GREY = new THREE.Color('#9e9e9e');
/** Most ants replaying a trip they made between polls, per poll and in all. Beyond that, they are just counted. */
const MAX_REPLAYS_PER_POLL = 40;
const MAX_LEAVING = 300;

/**
 * Turns the store's commands into ants: where each one stands, and how it walks there when its
 * stage changes. Uses the same code for demo and live data.
 */
export class Director {
  delivered = 0;
  lanes: LaneInfo[] = [];
  private initialised = false;

  constructor(
    private readonly swarm: AntSwarm,
    private readonly world: World,
  ) {
    swarm.onDelivered = () => {
      this.delivered++;
      this.world.setDelivered(this.delivered);
    };
  }

  reset(): void {
    for (const ant of [...this.swarm.ants.values()]) this.swarm.remove(ant);
    this.initialised = false;
    this.delivered = 0;
    this.world.setDelivered(0);
  }

  apply(store: Store, result: MergeResult | null): void {
    const entries = store.entries;
    const active = [...entries.values()].filter((e) => !isTerminal(e.stage));
    this.lanes = layoutLanes(store.queues, active);
    this.swarm.laneZs = this.lanes.map((l) => l.z);
    this.world.setLanes(this.lanes);
    const layout = place(entries.values(), this.lanes, store.queues);
    this.world.setOverflow(layout.overflow, layout.overflowAt);

    const transitions = new Map((result?.transitions ?? []).map((t) => [t.id, t]));
    const initial = !this.initialised;
    this.initialised = true;

    // Ants whose command is no longer placed: finished, or no longer drawn.
    for (const ant of [...this.swarm.ants.values()]) {
      if (ant.exit || layout.placements.has(ant.id)) continue;
      const e = entries.get(ant.id);
      if (!e) {
        ant.ride = null;
        ant.exit = 'fade';
      } else this.leave(ant, e, transitions.get(ant.id));
    }

    for (const [id, p] of layout.placements) {
      const e = entries.get(id)!;
      const t = transitions.get(id);
      let ant = this.swarm.get(id);
      if (ant?.exit) continue;
      const isNew = !ant;
      if (!ant) {
        const fromEntrance = !initial && t?.from === null && e.stage !== 'OFFLINE';
        ant = this.swarm.spawn(id, styleFor(e.cmd.name).color, styleFor(e.cmd.name).item, fromEntrance ? v3(STATIONS.entrance) : v3(p.pos), 0) ?? undefined;
        if (!ant) continue;
        if (fromEntrance) this.route(ant, e, p, { id, from: null, to: e.stage, path: [] }, true);
      }
      this.pose(ant, e, p);
      if (!isNew || initial) this.route(ant, e, p, t, false);
    }

    // Commands that started and finished between polls: play their whole trip, unless there are lots.
    if (!initial) {
      let leaving = 0;
      for (const ant of this.swarm.ants.values()) if (ant.exit) leaving++;
      let replays = 0;
      for (const t of result?.transitions ?? []) {
        if (t.from !== null || !isTerminal(t.to) || t.to === 'FAILED' || this.swarm.get(t.id)) continue;
        if (replays >= MAX_REPLAYS_PER_POLL || leaving >= MAX_LEAVING) break;
        replays++;
        leaving++;
        const e = entries.get(t.id);
        if (!e) continue;
        const style = styleFor(e.cmd.name);
        const ant = this.swarm.spawn(t.id, style.color, style.item, v3(STATIONS.entrance));
        if (!ant) continue; // counted below
        if (t.to === 'COMPLETED') this.leave(ant, e, { ...t, from: 'QUEUED', path: inferPath('QUEUED', t.to, e.cmd) }, this.laneBack(e));
        else this.leave(ant, e, t);
      }
    } else {
      for (const e of entries.values()) if (e.stage === 'COMPLETED') this.delivered++;
    }
    // Completed commands that weren't drawn still count.
    for (const t of result?.transitions ?? []) {
      if (t.to === 'COMPLETED' && !this.swarm.get(t.id) && !initial) this.delivered++;
    }
    this.world.setDelivered(this.delivered);
  }

  /** Sends an ant to its place, through any steps it missed between polls. */
  private route(ant: Ant, e: Entry, p: Placement, t: Transition | undefined, fromEntrance: boolean): void {
    const target = v3(p.pos);
    const changed = t && t.from !== t.to;
    // Riding the helter skelter: stay on it, even as other ants come and go.
    if (p.ride && ant.ride && !changed) return;
    const moved = !ant.goal || ant.goal.distanceToSquared(target) > 0.01;
    if (!moved && !changed) return;
    const points: THREE.Vector3[] = [];
    let release = 0;
    if (fromEntrance) {
      if (e.stage !== 'NEEDS_APPROVAL') points.push(...this.laneBack(e));
      if (!inLane(e.stage) && e.stage !== 'NEEDS_APPROVAL') points.push(this.laneExit(e));
    } else if (changed && t) {
      if (t.from === 'BATCHING') {
        // The traffic cop lets the line through one ant at a time, front first.
        release = Math.max(0, Math.round((ant.pos.z - BATCH_FRONT_Z) / BATCH_SPACING));
        points.push(new THREE.Vector3(ant.pos.x, 0, GATE_Z));
      }
      if (inLane(t.from) && !inLane(t.to)) points.push(new THREE.Vector3(LANE_FRONT_X + 2, 0, ant.pos.z));
      for (const s of t.path) points.push(v3(anchorFor(s, e, this.lanes)));
      if (!inLane(t.from) && inLane(t.to)) points.push(...this.laneBack(e));
    }
    points.push(target);
    this.walk(ant, points);
    if (t?.from === 'BATCHING' && changed) {
      ant.delay = release * RELEASE_GAP;
      ant.released = true;
    }
    if (p.ride) ant.ride = newRide();
    if (p.heading !== undefined) ant.face = p.heading;
  }

  /** Walks an ant through some points, over the bridges and along the red carpet rather than across them. */
  private walk(ant: Ant, points: THREE.Vector3[]): void {
    const path = viaBridges(ant.pos, viaCarpet(ant.pos, points), this.swarm.laneZs).map(v3);
    this.swarm.walk(ant, path);
  }

  /** Sends an ant off: into the colony, wandering off, or just fading away. */
  private leave(ant: Ant, e: Entry, t: Transition | undefined, before: THREE.Vector3[] = []): void {
    ant.onBack = false;
    ant.asleep = false;
    ant.scanning = false;
    // Off the helter skelter, or it would keep riding and never leave.
    ant.ride = null;
    const path = (t?.path ?? []).map((s) => v3(anchorFor(s, e, this.lanes)));
    switch (e.stage) {
      case 'COMPLETED': {
        const lastRunning = t?.path[t.path.length - 1] ?? t?.from;
        const end = lastRunning === 'EXECUTING' ? EXPRESS_END : ROAD_END;
        if (inLane(t?.from ?? null)) before = [...before, this.laneExit(e)];
        this.walk(ant, [...before, ...path, v3(end), v3(COLONY_DOOR)]);
        ant.fill = 1;
        ant.exit = 'colony';
        break;
      }
      case 'DUPLICATE':
      case 'CANCELLED':
      case 'ABORTED': {
        // Drop the item and wander off, away from the middle of the ground.
        this.swarm.walk(ant, []);
        ant.dropped = { pos: ant.pos.clone(), heading: ant.heading };
        ant.heading = Math.atan2(-(ant.pos.z || 0.01), ant.pos.x || 0.01) + (Math.random() - 0.5);
        ant.exit = 'wander';
        break;
      }
      default:
        ant.exit = 'fade';
    }
  }

  private pose(ant: Ant, e: Entry, p: Placement): void {
    ant.onBack = !!p.onBack;
    ant.asleep = !!p.asleep;
    ant.scanning = e.stage === 'CHECKING_PAYMENT';
    const prog = e.cmd.progress;
    ant.fill = e.stage === 'STORING' && prog ? 0.5 + (0.5 * prog.stored) / prog.total : 1;
    const tint = e.stage === 'FAILED' ? 'failed' : e.stage === 'UNKNOWN' ? 'unknown' : 'normal';
    if (ant.tint !== tint) {
      ant.tint = tint;
      const base = new THREE.Color(styleFor(e.cmd.name).color);
      this.swarm.setColour(ant, tint === 'failed' ? base.lerp(GREY, 0.5) : tint === 'unknown' ? GREY.clone() : base);
    }
  }

  private laneOf(e: Entry): LaneInfo | undefined {
    const q = e.cmd.queue ?? { type: 'UNKNOWN', lane: 0 };
    return this.lanes.find((l) => l.type === q.type && l.lane === q.lane);
  }

  private laneBack(e: Entry): THREE.Vector3[] {
    const z = this.laneOf(e)?.z ?? 0;
    return [new THREE.Vector3(LANE_BACK_X - 4, 0, z * 0.5), new THREE.Vector3(LANE_BACK_X, 0, z)];
  }

  private laneExit(e: Entry): THREE.Vector3 {
    return new THREE.Vector3(LANE_FRONT_X + 2, 0, this.laneOf(e)?.z ?? 0);
  }
}
