import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ItemShape } from './palette';

/**
 * Geometry for the ants and their items. An ant faces +x, stands on y = 0, and is about 1.3 long.
 * Each part is one geometry, drawn with one instanced mesh for all ants.
 */

const place = (g: THREE.BufferGeometry, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry => {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  );
  return g.applyMatrix4(m);
};

const merge = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
  // Spheres and cylinders have the same attributes, but make sure, as mergeGeometries needs it.
  const clean = parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p;
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    return g;
  });
  const merged = mergeGeometries(clean, false);
  if (!merged) throw new Error('could not merge ant geometry');
  return merged;
};

export function antBodyGeometry(): THREE.BufferGeometry {
  const s = (r: number) => new THREE.SphereGeometry(r, 16, 12);
  const antenna = (side: number) => [
    place(new THREE.CylinderGeometry(0.025, 0.025, 0.42, 6), 0.68, 0.78, side * 0.12, 1, 1, 1, side * 0.45, 0, -0.5),
    place(s(0.06), 0.8, 0.96, side * 0.21),
  ];
  return merge([
    place(s(0.27), 0.55, 0.5, 0), // head
    place(s(0.2), 0.15, 0.42, 0, 1.25, 0.9, 0.9), // thorax
    place(s(0.33), -0.38, 0.48, 0, 1.35, 1.05, 1.05), // abdomen
    ...antenna(1),
    ...antenna(-1),
  ]);
}

/** One side of the tripod gait: front and back legs on one side, middle leg on the other. */
export function antLegsGeometry(set: 0 | 1): THREE.BufferGeometry {
  const leg = (x: number, side: number, splay: number) =>
    place(new THREE.CylinderGeometry(0.035, 0.03, 0.62, 6), x, 0.2, side * 0.3, 1, 1, 1, side * 1.05, splay, 0);
  const a = set === 0 ? 1 : -1;
  return merge([leg(0.32, a, 0.45), leg(0.1, -a, 0), leg(-0.12, a, -0.45)]);
}

export function antEyesGeometry(): THREE.BufferGeometry {
  const s = () => new THREE.SphereGeometry(0.11, 12, 10);
  return merge([place(s(), 0.72, 0.6, 0.13), place(s(), 0.72, 0.6, -0.13)]);
}

export function antPupilsGeometry(): THREE.BufferGeometry {
  const s = () => new THREE.SphereGeometry(0.055, 10, 8);
  return merge([place(s(), 0.81, 0.61, 0.135), place(s(), 0.81, 0.61, -0.135)]);
}

/** Where the item sits on the ant's back. */
export const ITEM_OFFSET = new THREE.Vector3(-0.15, 1.0, 0);

export function itemGeometry(shape: ItemShape): THREE.BufferGeometry {
  switch (shape) {
    case 'crate':
      return new THREE.BoxGeometry(0.55, 0.42, 0.5);
    case 'barrel':
      return new THREE.CylinderGeometry(0.22, 0.22, 0.46, 14);
    case 'cube':
      return new THREE.BoxGeometry(0.34, 0.34, 0.34);
    case 'arrow':
      return place(new THREE.ConeGeometry(0.2, 0.55, 12), 0, 0, 0, 1, 1, 1, 0, 0, -Math.PI / 2);
    case 'ball':
    default:
      return new THREE.SphereGeometry(0.24, 14, 10);
  }
}

/** A two-tone gradient, for a soft cartoon look. */
let gradient: THREE.Texture | null = null;
export function toonGradient(): THREE.Texture {
  if (!gradient) {
    const data = new Uint8Array([110, 110, 110, 255, 190, 190, 190, 255, 255, 255, 255, 255]);
    gradient = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
    gradient.minFilter = THREE.NearestFilter;
    gradient.magFilter = THREE.NearestFilter;
    gradient.needsUpdate = true;
  }
  return gradient;
}

export const toon = (color: THREE.ColorRepresentation, extra: THREE.MeshToonMaterialParameters = {}): THREE.MeshToonMaterial =>
  new THREE.MeshToonMaterial({ color, gradientMap: toonGradient(), ...extra });
