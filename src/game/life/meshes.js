import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Instanced, vertex-animated crowds: pedestrians, dogs and crows, each one InstancedMesh
 * (one draw call for every walker, one for every dog, one for every crow), all sharing one
 * material and therefore one shader program.
 *
 * Every part of a model carries a little "rig" in its vertex attributes, and the vertex shader
 * moves it from a per-instance animation vector `iAnim` = (phase, amplitude, spread, nod):
 *
 *   aAxis 0  limb: swings about the x axis through pivot (y, z) = aRig.xy,
 *            angle = sin(phase + aRig.z) · amplitude · aRig.w           (legs, arms)
 *   aAxis 1  wing: folded in to `spread` of its span, then flapped about the z axis through
 *            x = ±aRig.x, y = aRig.y, angle = sin(phase) · amplitude    (crow wings)
 *   aAxis 2  rigid
 *   aAxis 3  head: nods about the x axis through (y, z) = aRig.xy by `nod` radians (pecking, sniffing)
 *   aAxis 4  tail: wags about the y axis through z = aRig.y, angle = sin(phase·3 + aRig.z) · aRig.w
 *
 * Colours: aTint picks a per-instance colour (0..3 → iC0..iC3) or, at 4, the vertex colour, so
 * each person gets their own skin, top, trousers and hair without extra materials.
 * The whole body pose (walking direction, falling over, a crow banking) is the instance matrix.
 * Models face -z, like the rest of the game.
 */

const RIG_PARS = /* glsl */ `
attribute vec4 aRig;
attribute float aAxis;
attribute float aTint;
attribute vec4 iAnim;
attribute vec3 iC0;
attribute vec3 iC1;
attribute vec3 iC2;
attribute vec3 iC3;
vec2 rigRot(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
// w = 1 for a position (about the pivot), 0 for a normal (rotation only)
vec3 rigApply(vec3 v, float w) {
  if (aAxis < 0.5) {
    float a = sin(iAnim.x + aRig.z) * iAnim.y * aRig.w;
    v.yz = rigRot(v.yz - aRig.xy * w, a) + aRig.xy * w;
  } else if (aAxis < 1.5) {
    float side = position.x < 0.0 ? -1.0 : 1.0;
    if (w > 0.5) v.x = side * (aRig.x + (abs(v.x) - aRig.x) * mix(0.12, 1.0, iAnim.z));
    float a = side * sin(iAnim.x) * iAnim.y;
    vec2 piv = vec2(side * aRig.x, aRig.y) * w;
    v.xy = rigRot(v.xy - piv, a) + piv;
  } else if (aAxis < 2.5) {
  } else if (aAxis < 3.5) {
    v.yz = rigRot(v.yz - aRig.xy * w, -iAnim.w) + aRig.xy * w; // + nod = face down
  } else {
    float a = sin(iAnim.x * 3.0 + aRig.z) * aRig.w;
    vec2 piv = vec2(0.0, aRig.y) * w;
    v.xz = rigRot(v.xz - piv, a) + piv;
  }
  return v;
}
`;

let material = null;

/** The one material every crowd mesh shares (MeshStandardMaterial + the rig above). */
export function rigMaterial() {
  if (material) return material;
  material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${RIG_PARS}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = rigApply(vec3( normal ), 0.0);\n#ifdef USE_TANGENT\nvec3 objectTangent = vec3( tangent.xyz );\n#endif')
      .replace('#include <begin_vertex>', 'vec3 transformed = rigApply(vec3( position ), 1.0);')
      .replace('#include <color_vertex>', `
        #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
          vColor.rgb = aTint < 0.5 ? iC0 : aTint < 1.5 ? iC1 : aTint < 2.5 ? iC2 : aTint < 3.5 ? iC3 : color.rgb;
        #endif`);
  };
  material.customProgramCacheKey = () => 'life-rig';
  return material;
}

/* ------------------------------------------------------------- model kit */

const _c = new THREE.Color();

/** Tags a primitive with its rig and colour, ready to merge. */
function part(geo, { at = [0, 0, 0], rot = null, scale = null, axis = 2, rig = [0, 0, 0, 0], tint = 4, color = '#ffffff' }) {
  if (scale) geo.scale(...scale);
  if (rot) geo.rotateX(rot[0]).rotateY(rot[1]).rotateZ(rot[2]);
  geo.translate(...at);
  const n = geo.attributes.position.count;
  const rigA = new Float32Array(n * 4), axisA = new Float32Array(n), tintA = new Float32Array(n), col = new Float32Array(n * 3);
  _c.set(color);
  for (let i = 0; i < n; i++) {
    rigA.set(rig, i * 4);
    axisA[i] = axis;
    tintA[i] = tint;
    col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b;
  }
  geo.setAttribute('aRig', new THREE.BufferAttribute(rigA, 4));
  geo.setAttribute('aAxis', new THREE.BufferAttribute(axisA, 1));
  geo.setAttribute('aTint', new THREE.BufferAttribute(tintA, 1));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const ball = (r, ws = 8, hs = 6) => new THREE.SphereGeometry(r, ws, hs);

/**
 * A person about 1.75 m tall. Tints: 0 skin, 1 top, 2 trousers, 3 hair.
 * Legs swing ±aRig.w·amplitude about the hips, arms opposite about the shoulders.
 */
export function personGeometry() {
  const L = 0.55; // leg swing per unit amplitude (rad)
  const parts = [];
  for (const s of [-1, 1]) {
    const leg = { axis: 0, rig: [0.9, 0, s < 0 ? 0 : Math.PI, L] };
    parts.push(part(box(0.15, 0.84, 0.17), { at: [s * 0.095, 0.48, 0], tint: 2, ...leg }));
    parts.push(part(box(0.14, 0.09, 0.27), { at: [s * 0.095, 0.045, -0.04], color: '#2a2a2c', ...leg }));
    const arm = { axis: 0, rig: [1.42, 0, s < 0 ? Math.PI : 0, 0.75] };
    parts.push(part(box(0.1, 0.56, 0.12), { at: [s * 0.255, 1.15, 0], rot: [0, 0, s * 0.06], tint: 1, ...arm }));
    parts.push(part(box(0.085, 0.11, 0.1), { at: [s * 0.27, 0.82, 0], tint: 0, ...arm }));
  }
  parts.push(part(box(0.4, 0.62, 0.23), { at: [0, 1.17, 0], tint: 1 })); // torso
  parts.push(part(box(0.36, 0.12, 0.21), { at: [0, 0.9, 0], tint: 2 })); // hips
  parts.push(part(new THREE.CylinderGeometry(0.055, 0.06, 0.1, 6), { at: [0, 1.52, 0], tint: 0 })); // neck
  const head = { axis: 3, rig: [1.5, 0, 0, 0] };
  parts.push(part(ball(0.125, 10, 8), { at: [0, 1.64, -0.01], scale: [0.92, 1.08, 1], tint: 0, ...head }));
  parts.push(part(new THREE.SphereGeometry(0.135, 10, 6, 0, Math.PI * 2, 0, 1.45), { at: [0, 1.66, 0.012], scale: [0.95, 1.05, 1.02], rot: [0.35, 0, 0], tint: 3, ...head })); // hair
  parts.push(part(box(0.11, 0.03, 0.02), { at: [0, 1.66, -0.123], color: '#3a2a22', ...head })); // brows/eyes band, reads as a face from afar
  const g = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return g;
}

/** A medium dog about 0.55 m tall at the shoulder. Tints: 1 coat, 2 markings (ears, snout), 3 collar. */
export function dogGeometry() {
  const parts = [];
  const coat = { tint: 1 };
  parts.push(part(box(0.24, 0.24, 0.62), { at: [0, 0.42, 0.02], ...coat })); // body
  parts.push(part(box(0.22, 0.2, 0.2), { at: [0, 0.49, -0.27], ...coat })); // chest
  const head = { axis: 3, rig: [0.52, -0.34, 0, 0] };
  parts.push(part(box(0.19, 0.19, 0.21), { at: [0, 0.62, -0.42], ...coat, ...head }));
  parts.push(part(box(0.11, 0.1, 0.14), { at: [0, 0.57, -0.56], tint: 2, ...head })); // snout
  parts.push(part(box(0.05, 0.04, 0.03), { at: [0, 0.6, -0.635], color: '#151515', ...head })); // nose
  for (const s of [-1, 1]) parts.push(part(box(0.06, 0.12, 0.05), { at: [s * 0.085, 0.7, -0.38], rot: [0, 0, s * 0.35], tint: 2, ...head })); // ears
  parts.push(part(box(0.2, 0.05, 0.08), { at: [0, 0.55, -0.33], tint: 3 })); // collar
  for (const [x, z, ph] of [[-0.08, -0.24, 0], [0.08, -0.24, Math.PI], [-0.08, 0.24, Math.PI], [0.08, 0.24, 0]]) {
    parts.push(part(box(0.075, 0.32, 0.08), { at: [x, 0.16, z], axis: 0, rig: [0.32, z, ph, 0.7], ...coat }));
  }
  parts.push(part(box(0.045, 0.045, 0.28), { at: [0, 0.58, 0.42], rot: [-0.7, 0, 0], axis: 4, rig: [0, 0.32, 0, 0.5], ...coat })); // tail
  const g = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return g;
}

/** A carrion crow about 0.45 m long, ~0.95 m wingspan when spread. Tint 1 plumage. */
export function crowGeometry() {
  const parts = [];
  const plumage = { tint: 1 };
  parts.push(part(ball(0.09, 8, 6), { at: [0, 0.2, 0.0], scale: [0.85, 0.9, 1.9], ...plumage })); // body
  const head = { axis: 3, rig: [0.22, -0.12, 0, 0] };
  parts.push(part(ball(0.058, 8, 6), { at: [0, 0.27, -0.17], ...plumage, ...head }));
  parts.push(part(new THREE.ConeGeometry(0.022, 0.085, 5), { at: [0, 0.262, -0.255], rot: [-Math.PI / 2, 0, 0], color: '#222224', ...head }));
  parts.push(part(box(0.11, 0.02, 0.17), { at: [0, 0.21, 0.24], rot: [0.12, 0, 0], ...plumage })); // tail
  for (const s of [-1, 1]) {
    parts.push(part(box(0.016, 0.13, 0.016), { at: [s * 0.035, 0.065, 0.01], color: '#1d1d1f' })); // legs
    // wing: from the shoulder out to the tip, a little swept back
    parts.push(part(box(0.44, 0.018, 0.17), { at: [s * 0.27, 0.235, 0.02], rot: [0, s * 0.12, 0], axis: 1, rig: [0.05, 0.235, 0, 0], ...plumage }));
  }
  const g = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return g;
}

/* ------------------------------------------------------------ instancing */

/**
 * An InstancedMesh of `geo` with room for `max` instances and the per-instance rig attributes.
 * Write each frame with setPose(i, …) / setAnim(i, …), then call commit(count).
 */
export class Crowd {
  constructor(geo, max, { name, castShadow = true } = {}) {
    this.max = max;
    const g = geo;
    this.anim = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iAnim', this.anim);
    this.colors = [];
    for (let k = 0; k < 4; k++) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 3).fill(0.5), 3);
      g.setAttribute(`iC${k}`, a);
      this.colors.push(a);
    }
    this.mesh = new THREE.InstancedMesh(g, rigMaterial(), max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.name = name;
    this.mesh.castShadow = castShadow;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false; // instances move every frame; they're all near the player anyway
    this.mesh.userData.shadowDynamic = true; // ShadowCache: redraw every frame, don't rebuild the static cache
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < max; i++) this.mesh.setMatrixAt(i, zero); // free slots draw nothing
    this.mesh.count = 0;
    this.n = 0;
  }

  /** Sets instance colour k (0..3) of slot i. */
  setColor(i, k, color) {
    _c.set(color);
    this.colors[k].setXYZ(i, _c.r, _c.g, _c.b);
    this.colors[k].needsUpdate = true;
  }

  setMatrix(i, m) {
    this.mesh.setMatrixAt(i, m);
  }

  setAnim(i, phase, amp, spread = 0, nod = 0) {
    this.anim.setXYZW(i, phase, amp, spread, nod);
  }

  /** How many instances to draw (slots 0..count-1). */
  commit(count) {
    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.anim.needsUpdate = true;
  }
}
