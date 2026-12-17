import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Vec } from '../geography';
import { toon } from '../models';

/** Makes a text label that sits in the 3D scene. Text is always set with textContent. */
export function label(text: string, className = 'label'): CSS2DObject {
  const el = document.createElement('div');
  el.className = className;
  el.textContent = text;
  const obj = new CSS2DObject(el);
  obj.center.set(0.5, 1);
  return obj;
}

/** Puts an object at a point on the ground, `y` up. */
export const at = <T extends THREE.Object3D>(obj: T, v: Vec, y = 0): T => {
  obj.position.set(v.x, y, v.z);
  return obj;
};

/** A flat shape lying on the ground. */
export const flat = (geom: THREE.BufferGeometry, color: THREE.ColorRepresentation, y = 0.02, extra: THREE.MeshToonMaterialParameters = {}): THREE.Mesh => {
  const m = new THREE.Mesh(geom, toon(color, extra));
  m.rotation.x = -Math.PI / 2;
  m.position.y = y;
  return m;
};

/** A mesh with a toon material, placed at x, y, z. */
export const part = (
  geom: THREE.BufferGeometry,
  color: THREE.ColorRepresentation,
  x = 0,
  y = 0,
  z = 0,
  extra: THREE.MeshToonMaterialParameters = {},
): THREE.Mesh => {
  const m = new THREE.Mesh(geom, toon(color, extra));
  m.position.set(x, y, z);
  return m;
};

/** A cylinder from one point to another, e.g. a pole or a rope. */
export function rod(a: THREE.Vector3, b: THREE.Vector3, radius: number, segments = 6): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(b, a);
  const g = new THREE.CylinderGeometry(radius, radius, dir.length(), segments, 1);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  g.applyQuaternion(q);
  const mid = a.clone().add(b).multiplyScalar(0.5);
  g.translate(mid.x, mid.y, mid.z);
  return g;
}

/** Merges geometries into one, keeping only position and normal, so different kinds can be merged. */
export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const clean = parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p;
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    return g;
  });
  const merged = mergeGeometries(clean, false);
  if (!merged) throw new Error('could not merge geometry');
  return merged;
}

/** A round sign with text on it, drawn on a canvas. */
export function signTexture(text: string, background: string): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    g.fillStyle = background;
    g.beginPath();
    g.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = 8;
    g.strokeStyle = '#ffffff';
    g.beginPath();
    g.arc(size / 2, size / 2, size / 2 - 10, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#ffffff';
    g.font = `bold ${text.length > 2 ? 36 : 52}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, size / 2, size / 2 + 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
