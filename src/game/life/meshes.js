import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { realPeople } from '../../characters/realism.js';

/**
 * Instanced, vertex-animated crowds: pedestrians, dogs and crows, each one InstancedMesh
 * (one draw call for every walker, one for every dog, one for every crow). Dogs and crows share
 * one material; people have their own (the same rig, plus a walking body and skin/cloth/hair
 * shading from src/characters/realism.js).
 *
 * Every part of a model carries a little "rig" in its vertex attributes, and the vertex shader
 * moves it from a per-instance animation vector `iAnim` = (phase, amplitude, spread, nod):
 *
 *   aAxis 0  limb: swings about the x axis through pivot (y, z) = aRig.xy,
 *            angle = sin(phase + aRig.z) · amplitude · aRig.w           (thighs, upper arms)
 *   aAxis 1  wing: folded in to `spread` of its span, then flapped about the z axis through
 *            x = ±aRig.x, y = aRig.y, angle = sin(phase) · amplitude    (crow wings)
 *   aAxis 2  rigid
 *   aAxis 3  head: nods about the x axis through (y, z) = aRig.xy by `nod` radians (pecking, sniffing)
 *   aAxis 4  tail: wags about the y axis through z = aRig.y, angle = sin(phase·3 + aRig.z) · aRig.w
 *   aAxis 5  lower leg: bends at the knee (y = aRig.y) while that leg swings through, then swings
 *            with the thigh about the hip (y = aRig.x); phase offset aRig.z, swing aRig.w
 *   aAxis 6  forearm: a relaxed elbow bend (y = aRig.y) that grows on the forward swing, then
 *            swings with the upper arm about the shoulder (y = aRig.x)
 *
 * People (the PERSON define) also: drop with their stance leg so the planted foot stays on
 * the ground (the bob of a real walk) and turn the shoulders against the hips with the arm
 * swing. Per-instance `iVar` = (hair style, shorts, hood, light trainers) switches parts
 * on and off (aPart.w = 4 × the iVar component a part needs + the value it needs; -1 = always).
 *
 * The per-part values are packed in one vec4, aPart = (axis, tint, surface, variant).
 * Colours: aTint picks a per-instance colour (0..3 → iC0..iC3) or, at 4, the vertex colour, so
 * each person gets their own skin, top, trousers and hair without extra materials. 5 is the
 * lower leg (skin in shorts, else trousers), 6 trainers (white or dark by iVar.w).
 * The whole body pose (walking direction, falling over, a crow banking) is the instance matrix.
 * Models face -z, like the rest of the game.
 */

const RIG_PARS = /* glsl */ `
attribute vec4 aRig;
attribute vec4 aPart; // axis, tint, surface (realism.js), variant code (see part())
attribute vec4 iAnim;
attribute vec3 iC0;
attribute vec3 iC1;
attribute vec3 iC2;
attribute vec3 iC3;
#ifdef PERSON
attribute vec4 iVar;
#endif
#define aAxis aPart.x
#define aTint aPart.y
vec2 rigRot(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
vec3 rigPivot(vec3 v, float w, float y, float a) { v.yz = rigRot(v.yz - vec2(y, 0.0) * w, a) + vec2(y, 0.0) * w; return v; }
// w = 1 for a position (about the pivot), 0 for a normal (rotation only)
vec3 rigApply(vec3 v, float w) {
  float A = iAnim.y;
  #ifdef PERSON
  if (aPart.w > -0.5) { // a part only some people have
    float k = floor(aPart.w / 4.0 + 0.01);
    if (abs(iVar[int(k)] - (aPart.w - k * 4.0)) > 0.5) return v * (1.0 - w);
  }
  #endif
  if (aAxis < 0.5) {
    float a = sin(iAnim.x + aRig.z) * A * aRig.w;
    v.yz = rigRot(v.yz - aRig.xy * w, a) + aRig.xy * w;
  } else if (aAxis < 1.5) {
    float side = position.x < 0.0 ? -1.0 : 1.0;
    if (w > 0.5) v.x = side * (aRig.x + (abs(v.x) - aRig.x) * mix(0.12, 1.0, iAnim.z));
    float a = side * sin(iAnim.x) * A;
    vec2 piv = vec2(side * aRig.x, aRig.y) * w;
    v.xy = rigRot(v.xy - piv, a) + piv;
  } else if (aAxis < 2.5) {
  } else if (aAxis < 3.5) {
    v.yz = rigRot(v.yz - aRig.xy * w, -iAnim.w) + aRig.xy * w; // + nod = face down
  } else if (aAxis < 4.5) {
    float a = sin(iAnim.x * 3.0 + aRig.z) * aRig.w;
    vec2 piv = vec2(0.0, aRig.y) * w;
    v.xz = rigRot(v.xz - piv, a) + piv;
  } else if (aAxis < 5.5) {
    float ph = iAnim.x + aRig.z;
    float c = max(0.0, cos(ph - 0.3));
    v = rigPivot(v, w, aRig.y, -A * (1.05 * c * c + 0.1)); // the knee folds as the leg swings through
    v = rigPivot(v, w, aRig.x, sin(ph) * A * aRig.w);
  } else {
    float ph = iAnim.x + aRig.z;
    v = rigPivot(v, w, aRig.y, 0.2 + A * 0.4 * max(0.0, sin(ph))); // elbow
    v = rigPivot(v, w, aRig.x, sin(ph) * A * aRig.w);
  }
  #ifdef PERSON
  // shoulders turn against the arm swing (arms turn with them)
  bool arm = (aAxis < 0.5 || aAxis > 5.5) && aRig.x > 1.2;
  float tw = -sin(iAnim.x) * A * 0.11 * (arm ? 1.0 : smoothstep(0.95, 1.35, position.y));
  v.xz = rigRot(v.xz, tw);
  // the stance leg is straight and planted: the whole body drops as the legs open
  if (w > 0.5) v.y -= 0.88 * (1.0 - cos(sin(iAnim.x) * A * 0.55));
  #endif
  return v;
}
`;

const COLOR_VERTEX = /* glsl */ `
  #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
    vColor.rgb = aTint < 0.5 ? iC0 : aTint < 1.5 ? iC1 : aTint < 2.5 ? iC2 : aTint < 3.5 ? iC3 : color.rgb;
    #ifdef PERSON
    if (aTint > 4.5 && aTint < 5.5) vColor.rgb = iVar.y > 0.5 ? iC0 : iC2;
    if (aTint > 5.5) vColor.rgb = iVar.w > 0.5 ? vec3(0.82, 0.82, 0.8) : vec3(0.025, 0.025, 0.028);
    #endif
  #endif`;

const rigPatch = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${RIG_PARS}`)
    .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = rigApply(vec3( normal ), 0.0);\n#ifdef USE_TANGENT\nvec3 objectTangent = vec3( tangent.xyz );\n#endif')
    .replace('#include <begin_vertex>', 'vec3 transformed = rigApply(vec3( position ), 1.0);')
    .replace('#include <color_vertex>', COLOR_VERTEX);
};

let material = null, personMat = null, personDepth = null;

/** The material dogs and crows share (MeshStandardMaterial + the rig above). */
export function rigMaterial() {
  if (material) return material;
  material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  material.onBeforeCompile = rigPatch;
  material.customProgramCacheKey = () => 'life-rig';
  return material;
}

/** People's material: the rig with the walking body, and skin/cloth/hair shading (realism.js). */
export function personMaterial() {
  if (personMat) return personMat;
  personMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  personMat.defines = { ...personMat.defines, PERSON: '' };
  personMat.onBeforeCompile = rigPatch;
  personMat.customProgramCacheKey = () => 'life-person';
  realPeople(personMat, 'attr', { chain: rigPatch, key: 'life-person', surfExpr: 'aPart.z' });
  return personMat;
}

/** Their shadows move too: a depth material with the same rig. */
export function personDepthMaterial() {
  if (personDepth) return personDepth;
  personDepth = new THREE.MeshDepthMaterial();
  personDepth.defines = { PERSON: '' };
  personDepth.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${RIG_PARS}`)
      .replace('#include <begin_vertex>', 'vec3 transformed = rigApply(vec3( position ), 1.0);');
  };
  personDepth.customProgramCacheKey = () => 'life-person-depth';
  return personDepth;
}

/* ------------------------------------------------------------- model kit */

const _c = new THREE.Color();

/**
 * Tags a primitive with its rig and colour, ready to merge. surf: 0 cloth, 1 skin, 2 hair
 * (people's shading); vary: [iVar component, value] the part needs, or null for always.
 */
function part(geo, { at = [0, 0, 0], rot = null, scale = null, axis = 2, rig = [0, 0, 0, 0], tint = 4, color = '#ffffff', surf = null, vary = null }) {
  if (scale) geo.scale(...scale);
  if (rot) geo.rotateX(rot[0]).rotateY(rot[1]).rotateZ(rot[2]);
  geo.translate(...at);
  if (geo.index) { const g = geo.toNonIndexed(); geo.dispose(); geo = g; } // (mixed indexed and non-indexed parts can't merge)
  const n = geo.attributes.position.count;
  // (one vec4 for the per-part values: WebGL allows only 16 attributes, and the instance
  // matrix, colours and animation already take 10)
  const rigA = new Float32Array(n * 4), partA = new Float32Array(n * 4), col = new Float32Array(n * 3);
  const sf = surf ?? (tint === 0 || tint === 5 ? 1 : tint === 3 ? 2 : 0);
  const code = vary ? vary[0] * 4 + vary[1] : -1;
  _c.set(color);
  for (let i = 0; i < n; i++) {
    rigA.set(rig, i * 4);
    partA[i * 4] = axis; partA[i * 4 + 1] = tint; partA[i * 4 + 2] = sf; partA[i * 4 + 3] = code;
    col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b;
  }
  geo.setAttribute('aRig', new THREE.BufferAttribute(rigA, 4));
  geo.setAttribute('aPart', new THREE.BufferAttribute(partA, 4));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.deleteAttribute('uv');
  if (geo.attributes.uv1) geo.deleteAttribute('uv1');
  return geo;
}

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const ball = (r, ws = 8, hs = 6) => new THREE.SphereGeometry(r, ws, hs);
/** A tapered limb from y0 (radius r0) down to y1 (radius r1), centred on x = 0, z = 0. */
const limb = (y0, r0, y1, r1, seg = 8) => new THREE.CylinderGeometry(r0, r1, y0 - y1, seg, 2).translate(0, (y0 + y1) / 2, 0);
/** A body of revolution from [radius, y] pairs (bottom to top), flattened front to back by `depth`. */
const lathe = (prof, seg, depth) => new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), seg).scale(1, 1, depth);

/** Hair styles (iVar.x): 0 short, 1 long, 2 tied back in a bun, 3 a beanie in the top's colour. */
export const HAIR_STYLES = 4;

/**
 * A person about 1.75 m tall, with knees and elbows. Tints: 0 skin, 1 top, 2 trousers, 3 hair,
 * 5 lower leg, 6 trainers. Legs swing ±aRig.w·amplitude about the hips, arms opposite about
 * the shoulders.
 */
export function personGeometry() {
  const L = 0.55; // leg swing per unit amplitude (rad)
  const HIP = 0.9, KNEE = 0.5, SH = 1.41, ELBOW = 1.13;
  const parts = [];
  for (const s of [-1, 1]) {
    const x = s * 0.092, off = s < 0 ? 0 : Math.PI;
    const thigh = { axis: 0, rig: [HIP, 0, off, L] };
    const shin = { axis: 5, rig: [HIP, KNEE, off, L] };
    parts.push(part(limb(HIP + 0.04, 0.083, KNEE, 0.06), { at: [x, 0, 0], tint: 2, ...thigh }));
    parts.push(part(ball(0.06, 8, 6), { at: [x, KNEE, 0.002], tint: 2, ...thigh })); // knee
    parts.push(part(limb(KNEE, 0.058, 0.1, 0.042), { at: [x, 0, 0.008], tint: 5, ...shin }));
    // shorts: a wider hem at the knee
    parts.push(part(limb(KNEE + 0.06, 0.07, KNEE + 0.02, 0.072), { at: [x, 0, 0], tint: 2, vary: [1, 1], ...thigh }));
    // trainers: a rounded shoe, a sole and a sock/ankle
    parts.push(part(limb(0.12, 0.044, 0.07, 0.046), { at: [x, 0, 0.008], tint: 2, vary: [1, 0], ...shin })); // trouser hem
    parts.push(part(ball(0.06, 10, 6), { at: [x, 0.055, -0.045], scale: [0.85, 0.75, 1.9], tint: 6, ...shin }));
    parts.push(part(box(0.1, 0.025, 0.25), { at: [x, 0.0125, -0.045], color: '#d9d6cf', ...shin, surf: 0 })); // sole
    const upper = { axis: 0, rig: [SH, 0, s < 0 ? Math.PI : 0, 0.7] };
    const fore = { axis: 6, rig: [SH, ELBOW, s < 0 ? Math.PI : 0, 0.7] };
    const ax = s * 0.215;
    parts.push(part(ball(0.068, 10, 8), { at: [s * 0.18, SH - 0.005, 0], scale: [1, 0.85, 0.95], tint: 1 })); // shoulder
    parts.push(part(limb(SH, 0.054, ELBOW, 0.043), { at: [ax, 0, 0], rot: [0, 0, 0], tint: 1, ...upper }));
    parts.push(part(ball(0.043, 8, 6), { at: [ax, ELBOW, 0], tint: 1, ...upper })); // elbow
    parts.push(part(limb(ELBOW, 0.043, 0.86, 0.034), { at: [ax, 0, 0], tint: 1, ...fore }));
    parts.push(part(limb(0.875, 0.036, 0.85, 0.036), { at: [ax, 0, 0], tint: 1, ...fore })); // cuff
    parts.push(part(ball(0.042, 8, 6), { at: [ax, 0.805, -0.005], scale: [0.62, 1.25, 1.05], tint: 0, ...fore })); // hand
    parts.push(part(ball(0.016, 6, 4), { at: [ax - s * 0.018, 0.83, -0.03], scale: [1, 1.6, 1], tint: 0, ...fore })); // thumb
  }
  // pelvis and torso: one lathed body, flattened front to back (waist, ribcage, chest, shoulders)
  parts.push(part(lathe([[0.001, 0.84], [0.13, 0.86], [0.165, 0.92], [0.16, 1.0]], 14, 0.72), { tint: 2 }));
  parts.push(part(lathe([[0.158, 0.99], [0.145, 1.08], [0.158, 1.2], [0.172, 1.3], [0.178, 1.37], [0.15, 1.44], [0.08, 1.475], [0.001, 1.482]], 14, 0.66), { tint: 1 }));
  parts.push(part(limb(1.01, 0.163, 0.97, 0.166, 14).scale(1, 1, 0.72), { tint: 1 })); // hem over the waistband
  // hood (iVar.z): bunched on the back of the neck
  parts.push(part(ball(0.11, 10, 6), { at: [0, 1.45, 0.085], scale: [1.15, 0.7, 0.75], tint: 1, vary: [2, 1] }));
  parts.push(part(limb(1.56, 0.052, 1.43, 0.06), { tint: 0 })); // neck
  // head: skull, jaw, nose, ears, eyes and brows
  const head = { axis: 3, rig: [1.5, 0, 0, 0] };
  const HY = 1.632;
  parts.push(part(ball(0.112, 14, 10), { at: [0, HY, 0], scale: [0.86, 1.06, 1.0], tint: 0, ...head }));
  parts.push(part(ball(0.08, 10, 6), { at: [0, HY - 0.06, -0.025], scale: [0.92, 0.75, 1.0], tint: 0, ...head })); // jaw
  parts.push(part(new THREE.ConeGeometry(0.019, 0.05, 6), { at: [0, HY - 0.012, -0.112], rot: [-1.2, 0, 0], tint: 0, ...head })); // nose
  for (const s of [-1, 1]) {
    parts.push(part(ball(0.024, 6, 4), { at: [s * 0.096, HY - 0.005, 0.005], scale: [0.45, 1, 0.8], tint: 0, ...head })); // ear
    parts.push(part(ball(0.013, 6, 4), { at: [s * 0.036, HY + 0.018, -0.1], scale: [1.2, 0.7, 0.5], color: '#1c1714', surf: 0, ...head })); // eye
    parts.push(part(box(0.034, 0.009, 0.012), { at: [s * 0.037, HY + 0.04, -0.103], rot: [0, 0, s * -0.08], tint: 3, ...head })); // brow
  }
  parts.push(part(box(0.034, 0.007, 0.01), { at: [0, HY - 0.058, -0.1], color: '#8a5048', surf: 1, ...head })); // mouth
  // hair: a cap for every style but the beanie, then the style's own volume
  const cap = (vary) => part(new THREE.SphereGeometry(0.12, 14, 8, 0, Math.PI * 2, 0, 1.6), { at: [0, HY + 0.012, 0.008], scale: [0.9, 1.04, 1.04], rot: [0.32, 0, 0], tint: 3, vary, ...head });
  for (const style of [0, 1, 2]) parts.push(cap([0, style]));
  parts.push(part(ball(0.1, 10, 8), { at: [0, HY - 0.07, 0.05], scale: [1.08, 1.5, 0.62], tint: 3, vary: [0, 1], ...head })); // long hair down the back
  parts.push(part(ball(0.045, 8, 6), { at: [0, HY + 0.05, 0.11], tint: 3, vary: [0, 2], ...head })); // bun
  parts.push(part(new THREE.SphereGeometry(0.124, 14, 8, 0, Math.PI * 2, 0, 1.2), { at: [0, HY + 0.035, 0.008], scale: [0.92, 1.1, 1.04], tint: 1, vary: [0, 3], ...head, surf: 0 })); // beanie
  parts.push(part(limb(HY + 0.08, 0.112, HY + 0.05, 0.114, 14).scale(0.92, 1, 1.04), { at: [0, 0, 0.008], tint: 1, vary: [0, 3], ...head, surf: 0 })); // its turn-up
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
  constructor(geo, max, { name, castShadow = true, person = false } = {}) {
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
    if (person) {
      this.vars = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
      g.setAttribute('iVar', this.vars);
    }
    this.mesh = new THREE.InstancedMesh(g, person ? personMaterial() : rigMaterial(), max);
    if (person) this.mesh.customDepthMaterial = personDepthMaterial(); // shadows walk too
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

  /** People only: which hair style and clothes slot i has (see personGeometry). */
  setVar(i, hair, shorts, hood, lightShoes) {
    this.vars.setXYZW(i, hair, shorts, hood, lightShoes);
    this.vars.needsUpdate = true;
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
