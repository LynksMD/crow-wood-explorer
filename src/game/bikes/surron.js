import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadGlb } from '../../core/loadGlb.js';
import { BIKE_TYPES, FIT } from './types.js';

/**
 * The detailed Sur-Ron (public/models/surron.glb, made by tools/blender/build_surron.py), painted
 * per bike from a colour scheme.
 *
 * The GLB has four parts: the frame (everything that doesn't move), the steering (fork, bars,
 * number board, front mudguard: in bike coordinates, turned here into the steering axis' frame),
 * and the two wheels about their axles. Its materials are named by ROLE ('frame', 'livA', 'tyre'…),
 * not colour. Each scheme turns roles into colours, and each role's surface (paint, plastic, metal,
 * rubber, a lens) into roughness, metalness and glow, all baked into vertex attributes: every bike
 * of every scheme shares one material, and a bike is four draw calls. The second bike of a scheme
 * shares the first one's geometry.
 *
 * buildBike (model.js) uses this for 'surron' once loadSurron() has resolved, and the old
 * built-from-code Sur-Ron if the file didn't load.
 */

/**
 * Colour schemes (sRGB). `crowy` is the blue one with orange anodised bits in Paddy's photos: the
 * two Sur-Rons nearest Crowy (the skate pad and the corner shop on Bancroft Road) wear it. Keep
 * the role names in step with SCHEMES in tools/blender/build_surron.py (its renders use them).
 */
export const SURRON_SCHEMES = {
  crowy: {
    frame: '#203f97', panel: '#16245a', livA: '#ee6a1c', livB: '#f1f1ec', livC: '#59a7dc', anod: '#ec6a1e', hub: '#ec6a1e',
    rim: '#2346a6', fork: '#161719', spring: '#1c1d1f', caliper: '#c9361c', swing: '#18191b', stripe: '#ec6a1e', spoke: '#3b3e43',
  },
  raw: {
    frame: '#b4b9bf', panel: '#17181a', livA: '#d0262c', livB: '#eeeeea', livC: '#4a4d52', anod: '#c9a227', hub: '#2a2c30',
    rim: '#17181a', fork: '#c9a227', spring: '#c9a227', caliper: '#2a2c30', swing: '#202124', stripe: '#d0262c', spoke: '#a6abb0',
  },
  stealth: {
    frame: '#1b1c1f', panel: '#151618', livA: '#4b4e54', livB: '#2a2c30', livC: '#7d8289', anod: '#c4232b', hub: '#1d1e21',
    rim: '#1a1b1d', fork: '#1a1b1d', spring: '#c4232b', caliper: '#c4232b', swing: '#18191b', stripe: '#c4232b', spoke: '#2e3034',
  },
  acid: {
    frame: '#1d1e21', panel: '#1a1b1e', livA: '#9ad21e', livB: '#f0f0ec', livC: '#3a3d42', anod: '#9ad21e', hub: '#1d1e21',
    rim: '#1a1b1d', fork: '#1a1b1d', spring: '#9ad21e', caliper: '#1d1e21', swing: '#1a1b1d', stripe: '#9ad21e', spoke: '#a6abb0',
  },
  red: {
    frame: '#b3191f', panel: '#eeeeea', livA: '#18191b', livB: '#c4232b', livC: '#8a8f96', anod: '#b9bec4', hub: '#18191b',
    rim: '#18191b', fork: '#18191b', spring: '#eeeeea', caliper: '#18191b', swing: '#18191b', stripe: '#c4232b', spoke: '#a6abb0',
  },
  purple: {
    frame: '#3b3e44', panel: '#4d2380', livA: '#2fc2c0', livB: '#f0f0ec', livC: '#18191b', anod: '#7b3fbd', hub: '#7b3fbd',
    rim: '#7b3fbd', fork: '#18191b', spring: '#2fc2c0', caliper: '#18191b', swing: '#18191b', stripe: '#2fc2c0', spoke: '#2e3034',
  },
};
export const DEFAULT_SCHEME = 'raw';

// role -> [surface, fixed colour (null: the scheme's)]
const ROLES = {
  frame: ['paint', null], swing: ['paint', null], anod: ['paint', null], hub: ['paint', null], rim: ['paint', null],
  fork: ['paint', null], spring: ['paint', null], caliper: ['paint', null],
  panel: ['gloss', null], livA: ['gloss', null], livB: ['gloss', null], livC: ['gloss', null], stripe: ['gloss', null],
  gblack: ['gloss', '#151618'], black: ['matte', '#1a1b1d'], motor: ['matte', '#2a2c2f'],
  spoke: ['metal', null], rotor: ['metal', '#9da2a7'], chrome: ['metal', '#c8ccd0'], alu: ['metal', '#8f959b'], chain: ['metal', '#a8874a'],
  tyre: ['rubber', '#1b1b1c'], grip: ['rubber', '#1e1e1f'], seat: ['rubber', '#1a1a1b'],
  lamp: ['lamp', '#dfe8ef'], lens: ['lamp', '#9aa6ae'], tail: ['lamp', '#b3161c'],
};
// surface -> [roughness, metalness]
const SURFACE = { paint: [0.34, 0.5], gloss: [0.32, 0], matte: [0.64, 0], metal: [0.3, 1], rubber: [0.93, 0], lamp: [0.15, 0] };
const GLOW = { lamp: 0.55, lens: 0.08, tail: 0.12 }; // (how much a lens lights itself: an LED bar, a reflector, a dark tail light)
const PARTS = { frame: 'surron_frame', steer: 'surron_steer', front: 'surron_wheel_front', rear: 'surron_wheel_rear' };

let source = null; // { frame: [{ geometry, role }], steer, front, rear }
let loading = null;
let material = null;
const cache = new Map();

/** Loads the GLB once (main.js waits for it before the bikes are built). Never rejects. */
export function loadSurron(base = import.meta.env?.BASE_URL ?? '/') {
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('nomodels')) return Promise.resolve(false);
  loading ||= loadGlb(`${base}models/surron.glb`, { priority: 'high' })
    .then((gltf) => { source = extract(gltf.scene); return true; })
    .catch((err) => { console.warn('[bikes] surron.glb not loaded, using the built-in Sur-Ron:', err?.message || err); return false; });
  return loading;
}

/** Whether the detailed model is ready (buildBike falls back to the built-in one until it is). */
export const surronReady = () => !!source;

/** (Tests: hand it a parsed GLB's scene instead of loading.) */
export function useSurronScene(scene) {
  source = extract(scene);
  cache.clear();
}

function extract(scene) {
  scene.updateMatrixWorld(true);
  const out = {};
  for (const [key, name] of Object.entries(PARTS)) {
    const node = scene.getObjectByName(name);
    if (!node) throw new Error(`surron.glb has no ${name}`);
    const list = [];
    node.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry.clone();
      // (in the part's own frame: a multi-material mesh's primitives are children of its node)
      if (o !== node) g.applyMatrix4(new THREE.Matrix4().copy(node.matrixWorld).invert().multiply(o.matrixWorld));
      list.push({ geometry: g, role: o.material?.name || 'black' });
    });
    out[key] = list;
  }
  return out;
}

/** One part painted in a scheme: one geometry with colour and aRM (roughness, metalness, glow). */
function paint(list, scheme) {
  const geos = list.map(({ geometry, role }) => {
    const [surface, fixed] = ROLES[role] || ['matte', '#7a7d80'];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', geometry.attributes.position);
    g.setAttribute('normal', geometry.attributes.normal);
    if (geometry.index) g.setIndex(geometry.index);
    const n = g.attributes.position.count, col = new Float32Array(n * 3), rm = new Float32Array(n * 3);
    const c = new THREE.Color(fixed || scheme[role] || '#7a7d80'); // (sRGB in, linear out)
    const [rough, metal] = SURFACE[surface], glow = GLOW[role] || 0;
    for (let i = 0; i < n; i++) {
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      rm[i * 3] = rough; rm[i * 3 + 1] = metal; rm[i * 3 + 2] = glow;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aRM', new THREE.BufferAttribute(rm, 3));
    return g;
  });
  const merged = mergeGeometries(geos);
  merged.computeBoundingSphere();
  return merged;
}

/** One material for every Sur-Ron: vertex colours, and each vertex's own roughness, metalness and glow. */
function surronMaterial() {
  if (material) return material;
  material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
  material.name = 'surron';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aRM;\nvarying vec3 vRM;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = aRM;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRM;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vRM.z;');
  };
  material.customProgramCacheKey = () => 'surron-rm';
  return material;
}

/** The scheme's parts, painted (cached by scheme). */
function parts(name) {
  if (cache.has(name)) return cache.get(name);
  const scheme = SURRON_SCHEMES[name] || SURRON_SCHEMES[DEFAULT_SCHEME];
  const T = BIKE_TYPES.surron, fit = FIT.surron;
  // the steering comes in bike coordinates: into the frame of the steering axis (origin at the head, y up it)
  const toSteer = new THREE.Matrix4().makeRotationX(-fit.rake).multiply(new THREE.Matrix4().makeTranslation(-fit.head[0], -fit.head[1], -fit.head[2]));
  const local = (p) => new THREE.Vector3(...p).applyMatrix4(toSteer);
  const steer = paint(source.steer, scheme);
  steer.applyMatrix4(toSteer);
  steer.computeBoundingSphere();
  const p = {
    frame: paint(source.frame, scheme), steer, front: paint(source.front, scheme), rear: paint(source.rear, scheme),
    axle: local([0, T.wheelRadius, -T.wheelbase / 2]), grip: local(fit.grip),
    lights: new THREE.PlaneGeometry(0.07, 0.024).translate(fit.tail[0], fit.tail[1], fit.tail[2] + 0.004),
  };
  cache.set(name, p);
  return p;
}

/** A Sur-Ron as a one-off vehicle for Vehicles.js (the same shape as model.js buildBike's). */
export function buildSurron(schemeName = DEFAULT_SCHEME) {
  const T = BIKE_TYPES.surron, fit = FIT.surron, g = parts(schemeName), mat = surronMaterial();
  const mesh = (geo, name) => {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.castShadow = m.receiveShadow = true;
    return m;
  };
  const object = new THREE.Group();
  object.name = 'bike-surron';
  const tilt = new THREE.Group(), steer = new THREE.Group();
  tilt.position.set(...fit.head);
  tilt.rotation.x = fit.rake;
  const front = mesh(g.front, 'bike-wheel'), rear = mesh(g.rear, 'bike-wheel');
  front.position.copy(g.axle);
  rear.position.set(0, T.wheelRadius, T.wheelbase / 2);
  steer.add(mesh(g.steer, 'bike-bars'), front);
  tilt.add(steer);
  object.add(mesh(g.frame, 'bike-frame'), tilt, rear);
  return {
    object, lights: g.lights, wheels: [],
    wheelPos: [[0, T.wheelRadius, -T.wheelbase / 2], [0, T.wheelRadius, T.wheelbase / 2]],
    set(angle, spin, crank, frontSpin = spin) {
      steer.rotation.y = -angle;
      rear.rotation.x = -spin;
      front.rotation.x = -frontSpin;
    },
    grip: (side, out) => steer.localToWorld(out.set(side * g.grip.x, g.grip.y, g.grip.z)),
  };
}
