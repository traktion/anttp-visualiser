import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { Entry } from '../model/store';
import { AntSwarm } from './ants';
import { Director } from './director';
import { Overlays } from './overlays';
import { World } from './world';

/** Most ants drawn at once. Commands beyond this are counted, not drawn. */
export const MAX_ANTS = 2500;

const HOME_POSITION = new THREE.Vector3(-6, 50, 58);
const HOME_TARGET = new THREE.Vector3(-6, 0, 3);

/** The 3D scene: renderer, camera, controls, picking and following. */
export class View {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly labels: CSS2DRenderer;
  readonly controls: OrbitControls;
  readonly swarm = new AntSwarm(MAX_ANTS);
  readonly world = new World();
  readonly overlays = new Overlays();
  readonly director: Director;

  /** Ant the camera follows, if any. */
  followId: string | null = null;
  /** Called when an ant (or nothing) is clicked. */
  onPick: (id: string | null) => void = () => {};
  /** Called when a followed ant leaves the scene. */
  onFollowEnded: () => void = () => {};

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private downAt: { x: number; y: number } | null = null;
  private flyTo: { target: THREE.Vector3; position: THREE.Vector3 } | null = null;

  constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.domElement.className = 'scene-canvas';
    this.renderer.domElement.setAttribute('aria-label', 'Ants carrying AntTP commands between queues, stations and the colony');
    this.renderer.domElement.setAttribute('role', 'img');
    container.appendChild(this.renderer.domElement);

    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'scene-labels';
    container.appendChild(this.labels.domElement);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.5, 400);
    this.camera.position.copy(HOME_POSITION);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(HOME_TARGET);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = 1.38;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 150;
    this.controls.screenSpacePanning = false;
    this.controls.addEventListener('start', () => (this.flyTo = null));

    this.scene.background = new THREE.Color('#dff3ff');
    this.scene.fog = new THREE.Fog('#dff3ff', 110, 220);
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#a3c98a', 1.7));
    const sun = new THREE.DirectionalLight('#fff6e5', 1.5);
    sun.position.set(30, 60, 25);
    this.scene.add(sun);

    this.scene.add(this.world.group, this.swarm.group, this.overlays.group);
    this.director = new Director(this.swarm, this.world);

    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', (ev) => (this.downAt = { x: ev.clientX, y: ev.clientY }));
    canvas.addEventListener('pointerup', (ev) => {
      if (!this.downAt) return;
      const moved = Math.hypot(ev.clientX - this.downAt.x, ev.clientY - this.downAt.y);
      this.downAt = null;
      if (moved < 6) this.onPick(this.pickAt(ev.clientX, ev.clientY));
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (ev.buttons) return;
      canvas.style.cursor = this.pickAt(ev.clientX, ev.clientY) ? 'pointer' : 'grab';
    });

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
  }

  set reducedMotion(on: boolean) {
    this.swarm.reducedMotion = on;
    this.controls.enableDamping = !on;
  }

  resize(): void {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  pickAt(clientX: number, clientY: number): string | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    // Allow a wider miss when zoomed out.
    const dist = this.camera.position.distanceTo(this.controls.target);
    return this.swarm.pick(this.raycaster.ray, Math.max(0.8, dist / 60))?.id ?? null;
  }

  /** Moves the camera to look at an ant. */
  focus(id: string): void {
    const ant = this.swarm.get(id);
    if (!ant) return;
    const target = new THREE.Vector3(ant.pos.x, 0, ant.pos.z);
    const offset = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
    if (offset.length() > 30) offset.setLength(30);
    this.flyTo = { target, position: target.clone().add(offset) };
  }

  zoom(factor: number): void {
    const offset = new THREE.Vector3().subVectors(this.camera.position, this.controls.target).multiplyScalar(factor);
    const len = THREE.MathUtils.clamp(offset.length(), this.controls.minDistance, this.controls.maxDistance);
    this.flyTo = { target: this.controls.target.clone(), position: this.controls.target.clone().add(offset.setLength(len)) };
  }

  home(): void {
    this.followId = null;
    this.flyTo = { target: HOME_TARGET.clone(), position: HOME_POSITION.clone() };
  }

  frame(dt: number, entries: Map<string, Entry>, now: number, selected: string | null, selectedLabel: string): void {
    this.swarm.update(dt);
    this.world.update(dt, this.swarm);
    this.overlays.update(dt, this.swarm, entries, now, selected, selectedLabel);

    const reduced = this.swarm.reducedMotion;
    if (this.followId) {
      const ant = this.swarm.get(this.followId);
      if (!ant || ant.exit) {
        this.followId = null;
        this.onFollowEnded();
      } else {
        const delta = new THREE.Vector3(ant.pos.x, 0, ant.pos.z).sub(this.controls.target);
        delta.multiplyScalar(reduced ? 1 : Math.min(1, dt * 4));
        this.controls.target.add(delta);
        this.camera.position.add(delta);
      }
    } else if (this.flyTo) {
      const k = reduced ? 1 : Math.min(1, dt * 4);
      this.controls.target.lerp(this.flyTo.target, k);
      this.camera.position.lerp(this.flyTo.position, k);
      if (this.camera.position.distanceToSquared(this.flyTo.position) < 0.01) this.flyTo = null;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }
}
