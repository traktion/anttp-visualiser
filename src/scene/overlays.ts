import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { Entry } from '../model/store';
import type { AntSwarm } from './ants';
import { ERROR_BADGES, STAGE_STYLES } from './palette';

const MAX_BADGES = 160;
const MAX_LINES = 300;

export interface Badge {
  text: string;
  tone: string;
}

/** The badge over an ant, if its stage has one. */
export function badgeFor(e: Entry, now: number): Badge | null {
  const c = e.cmd;
  switch (e.stage) {
    case 'RETRYING': {
      const left = c.next_attempt_at !== null ? Math.max(0, Math.ceil((c.next_attempt_at - now) / 1000)) : null;
      const attempt = c.attempt !== null ? ` ${c.attempt}/${c.max_attempts ?? '?'}` : '';
      return { text: `↻${attempt}${left !== null ? ` · ${left}s` : ''}`, tone: 'warn' };
    }
    case 'FAILED': {
      const b = ERROR_BADGES[c.error?.kind ?? ''];
      return { text: b?.badge ?? '✖', tone: c.error?.kind === 'UNRESOLVED' ? 'warn' : 'bad' };
    }
    case 'OFFLINE':
      return { text: 'z z', tone: 'calm' };
    default: {
      const s = STAGE_STYLES[e.stage];
      return s.badge ? { text: s.badge, tone: s.tone ?? 'calm' } : null;
    }
  }
}

/** Badges over ants, lines from blocked ants to what they wait for, and the selection ring. */
export class Overlays {
  readonly group = new THREE.Group();
  private readonly badges: CSS2DObject[] = [];
  private readonly lines: THREE.LineSegments;
  private readonly linePositions: Float32Array;
  private readonly ring: THREE.Mesh;
  private readonly nameTag: CSS2DObject;
  private time = 0;

  constructor() {
    for (let i = 0; i < MAX_BADGES; i++) {
      const el = document.createElement('div');
      el.className = 'badge';
      const obj = new CSS2DObject(el);
      obj.center.set(0.5, 1);
      obj.visible = false;
      this.badges.push(obj);
      this.group.add(obj);
    }
    this.linePositions = new Float32Array(MAX_LINES * 6);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(this.linePositions, 3).setUsage(THREE.DynamicDrawUsage));
    this.lines = new THREE.LineSegments(geom, new THREE.LineDashedMaterial({ color: '#e53935', dashSize: 0.35, gapSize: 0.25 }));
    this.lines.frustumCulled = false;
    this.group.add(this.lines);

    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.2, 32), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9 }));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.visible = false;
    this.group.add(this.ring);

    const tag = document.createElement('div');
    tag.className = 'label name-tag';
    this.nameTag = new CSS2DObject(tag);
    this.nameTag.center.set(0.5, 0);
    this.nameTag.visible = false;
    this.group.add(this.nameTag);
  }

  update(dt: number, swarm: AntSwarm, entries: Map<string, Entry>, now: number, selected: string | null, selectedLabel: string): void {
    this.time += dt;
    // Badges: the selected ant first, then unfinished commands, then failures.
    const wanted: [Entry, Badge][] = [];
    const later: [Entry, Badge][] = [];
    for (const ant of swarm.ants.values()) {
      if (ant.exit) continue;
      const e = entries.get(ant.id);
      if (!e) continue;
      const b = badgeFor(e, now);
      if (!b) continue;
      (ant.id === selected || e.stage !== 'FAILED' ? wanted : later).push([e, b]);
    }
    const shown = wanted.concat(later).slice(0, MAX_BADGES);
    this.badges.forEach((obj, i) => {
      const item = shown[i];
      if (!item) {
        obj.visible = false;
        return;
      }
      const [e, b] = item;
      const ant = swarm.get(e.cmd.id)!;
      obj.visible = true;
      obj.position.set(ant.pos.x, ant.pos.y + 2.3 - ant.flip * 0.3, ant.pos.z);
      if (obj.element.textContent !== b.text) obj.element.textContent = b.text;
      const cls = `badge ${b.tone}`;
      if (obj.element.className !== cls) obj.element.className = cls;
    });

    // Blocked lines.
    let n = 0;
    const p = this.linePositions;
    for (const ant of swarm.ants.values()) {
      const e = entries.get(ant.id);
      if (!e || e.stage !== 'BLOCKED') continue;
      for (const other of e.cmd.blocked_by) {
        const target = swarm.get(other);
        if (!target || n >= MAX_LINES) continue;
        p.set([ant.pos.x, ant.pos.y + 0.5, ant.pos.z, target.pos.x, target.pos.y + 0.5 + target.flip * 0.5, target.pos.z], n * 6);
        n++;
      }
    }
    const geom = this.lines.geometry;
    geom.setDrawRange(0, n * 2);
    (geom.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    if (n > 0) this.lines.computeLineDistances();

    // Selection.
    const sel = selected ? swarm.get(selected) : undefined;
    this.ring.visible = !!sel;
    this.nameTag.visible = !!sel;
    if (sel) {
      const pulse = swarm.reducedMotion ? 1 : 1 + Math.sin(this.time * 4) * 0.08;
      this.ring.position.set(sel.pos.x, sel.pos.y + 0.07, sel.pos.z);
      this.ring.scale.set(pulse, pulse, pulse);
      this.nameTag.position.set(sel.pos.x, sel.pos.y - 0.1, sel.pos.z);
      if (this.nameTag.element.textContent !== selectedLabel) this.nameTag.element.textContent = selectedLabel;
    }
  }
}
