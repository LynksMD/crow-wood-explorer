import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BIKE_TYPES, FIT } from './types.js';
import { buildSurron, surronReady } from './surron.js';

/**
 * The bikes, built from code (no maker's badge or lettering), facing -z with the tyres on y = 0.
 * Everything's merged by what moves: the frame, the fork and bars (they steer), two wheels and the
 * cranks, all on one shared vertex-coloured material, so a bike is at most seven draw calls and the
 * second bike of a colour reuses the first one's geometry.
 *
 *  - pedal      a mountain bike: diamond frame, 12 spokes a wheel.
 *  - surron     an electric dirt bike in the Sur-Ron Light Bee's shape: a bare silver frame round a
 *               tall black battery, coloured side covers, a long thin seat, gold upside-down forks,
 *               the headlight in a number board, knobbly tyres on 19" spoked wheels.
 *  - talaria    the same idea in the Talaria Sting's shape: a dark frame, a bigger "tank" shroud over
 *               the battery, a red shock spring.
 *  - moped      a 125 scooter: step-through with a legshield, a footboard, small solid wheels and a
 *               delivery box on the back (`accent`).
 *  - motorbike  a 125 road bike: a tank and tail in the paint, the engine hung under a black frame,
 *               twin shocks, cast wheels and a round headlight.
 */
const BLACK = '#17181a', METAL = '#8d9296', RUBBER = '#101112', DARK = '#2b2d30', GOLD = '#c9a227', SILVER = '#b9bec4';
const UP = new THREE.Vector3(0, 1, 0);
let material = null;
const cache = new Map();

function paint(geo, color) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

/** A tube between two points. */
function tube(a, b, r, color, sides = 8) {
  const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), len = d.length();
  const g = new THREE.CylinderGeometry(r, r, len, sides);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.divideScalar(len)));
  g.translate(...A.addScaledVector(d, len / 2).toArray());
  return paint(g, color);
}

/** A box; pitch > 0 tips its back (+z) end down. */
function block(x, y, z, w, h, d, color, pitch = 0) {
  return paint(new THREE.BoxGeometry(w, h, d).rotateX(pitch).translate(x, y, z), color);
}

/** A disc (a lamp, a brake disc, a hub) facing along x (`axis` 'x') or z. */
function disc(x, y, z, r, depth, color, axis = 'x', sides = 14) {
  const g = new THREE.CylinderGeometry(r, r, depth, sides);
  if (axis === 'x') g.rotateZ(Math.PI / 2); else g.rotateX(Math.PI / 2);
  return paint(g.translate(x, y, z), color);
}

/**
 * A wheel about its own middle, its axle along x. style: 'pedal' (12 wire spokes), 'wire' (a dirt
 * bike's 24, knobbly tyre), 'cast' (a road bike's five spokes), 'solid' (a scooter's small wheel).
 */
function wheel(r, tyre, style) {
  const parts = [paint(new THREE.TorusGeometry(r - tyre, tyre, 8, 28).rotateY(Math.PI / 2), RUBBER)];
  const rim = r - tyre * 2.05;
  if (style === 'solid') {
    parts.push(disc(0, 0, 0, rim, 0.07, SILVER, 'x', 20), disc(0, 0, 0, rim * 0.45, 0.1, DARK, 'x', 12));
  } else {
    parts.push(paint(new THREE.TorusGeometry(rim, style === 'cast' ? 0.02 : 0.012, 6, 28).rotateY(Math.PI / 2), style === 'pedal' ? METAL : style === 'cast' ? DARK : BLACK));
    parts.push(tube([-0.05, 0, 0], [0.05, 0, 0], style === 'pedal' ? 0.028 : 0.06, style === 'wire' ? SILVER : BLACK, 10));
  }
  if (style === 'pedal' || style === 'wire') {
    const n = style === 'wire' ? 24 : 12;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      parts.push(tube([i % 2 ? 0.03 : -0.03, 0, 0], [0, Math.cos(a) * rim, Math.sin(a) * rim], 0.0035, METAL, 4));
    }
  } else if (style === 'cast') {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      parts.push(tube([0, Math.cos(a) * 0.05, Math.sin(a) * 0.05], [0, Math.cos(a) * rim, Math.sin(a) * rim], 0.018, DARK, 5));
    }
  }
  if (style === 'wire') {
    // the knobbles round the tread
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2, R = r - 0.006;
      parts.push(paint(new THREE.BoxGeometry(i % 2 ? 0.07 : 0.05, 0.02, 0.026).translate(0, R, 0).rotateX(a), RUBBER));
    }
  }
  // the brake disc
  parts.push(disc(-0.055, 0, 0, style === 'pedal' ? 0.085 : style === 'solid' ? 0.1 : 0.12, 0.004, METAL, 'x', 16));
  return mergeGeometries(parts);
}

const WHEEL_STYLE = { pedal: 'pedal', surron: 'wire', talaria: 'wire', moped: 'solid', motorbike: 'cast' };
const TYRE = { pedal: 0.03, surron: 0.046, talaria: 0.046, moped: 0.05, motorbike: 0.05 };

/* ------------------------------------------------------------------ frames */

function pedalFrame(color) {
  const { seat, crank } = FIT.pedal, T = BIKE_TYPES.pedal;
  const rear = [0, T.wheelRadius, T.wheelbase / 2], headTop = [0, 0.86, -0.335], headLow = [0, 0.7, -0.39];
  const post = [0, 0.72, 0.17];
  const out = [
    tube(headTop, headLow, 0.03, color, 10),
    tube([0, 0.83, -0.34], post, 0.02, color), tube(headLow, crank, 0.025, color),
    tube(post, crank, 0.018, color), tube(post, [0, seat[1] - 0.04, seat[2]], 0.014, BLACK),
    block(0, seat[1] - 0.02, seat[2] + 0.03, 0.15, 0.045, 0.14, BLACK), block(0, seat[1] - 0.02, seat[2] - 0.08, 0.06, 0.04, 0.16, BLACK),
    disc(0.065, rear[1], rear[2], 0.05, 0.02, METAL, 'x', 12), // sprockets
    tube([0.065, rear[1] + 0.045, rear[2]], [0.065, crank[1] + 0.085, crank[2]], 0.005, BLACK, 4),
    tube([0.065, rear[1] - 0.045, rear[2]], [0.065, crank[1] - 0.085, crank[2]], 0.005, BLACK, 4),
  ];
  for (const s of [-1, 1]) {
    out.push(tube([s * 0.03, crank[1], crank[2]], [s * 0.07, rear[1], rear[2]], 0.011, color, 6));
    out.push(tube([s * 0.02, post[1] - 0.04, post[2]], [s * 0.07, rear[1], rear[2]], 0.009, color, 6));
  }
  return out;
}

/** The two electric dirt bikes: the shape's the same idea, the details are each maker's. */
function dirtFrame(kind, color) {
  const T = BIKE_TYPES[kind], fit = FIT[kind], hw = T.wheelbase / 2, r = T.wheelRadius;
  const talaria = kind === 'talaria';
  const frame = talaria ? '#3a3e43' : SILVER, spring = talaria ? '#c4232b' : GOLD;
  const [, hy, hz] = fit.head, low = [0, hy - 0.16, hz - 0.07];
  const pivot = 0.12, py = 0.4;
  const out = [tube([0, hy, hz], low, 0.034, frame, 10)];
  for (const s of [-1, 1]) {
    const x = s * 0.075;
    // the twin spars: over the battery to the seat, and down in front of it to the motor
    out.push(tube([s * 0.03, hy - 0.04, hz + 0.03], [x, 0.78, 0.06], 0.024, frame));
    out.push(tube([s * 0.03, low[1], low[2] + 0.02], [x, 0.4, -0.2], 0.026, frame));
    out.push(tube([x, 0.4, -0.2], [x, py, pivot], 0.024, frame));
    out.push(tube([x, 0.78, 0.06], [x, py, pivot], 0.022, frame));
    out.push(tube([x, 0.78, 0.06], [x * 0.7, 0.8, 0.5], 0.016, frame)); // the subframe under the seat
    out.push(tube([x, py, pivot], [s * 0.085, r, hw], 0.024, frame)); // the swingarm
    out.push(tube([x, py - 0.02, pivot + 0.05], [s * 0.085, r - 0.03, hw - 0.05], 0.016, frame));
    out.push(tube([s * 0.08, fit.crank[1], fit.crank[2]], [s * (T.width / 2 - 0.04), fit.crank[1], fit.crank[2]], 0.017, METAL)); // footpegs
    // the side covers, in the colour
    out.push(block(s * 0.092, 0.64, -0.18, 0.012, talaria ? 0.2 : 0.22, talaria ? 0.34 : 0.3, color));
  }
  out.push(
    block(0, 0.6, -0.17, 0.15, 0.34, 0.4, BLACK, 0.12), // the battery
    disc(0, 0.37, 0.02, 0.085, 0.17, DARK, 'x', 14), // the motor
    tube([0.04, 0.45, 0.09], [0.04, 0.37, hw - 0.05], 0.007, BLACK, 4), // the chain
    tube([0, 0.47, 0.2], [0, 0.76, 0.12], 0.036, spring, 10), // the shock
    block(0, fit.seat[1] - 0.035, fit.seat[2] + 0.13, 0.17, 0.07, 0.66, BLACK, 0.03), // one long, thin seat
    block(0, 0.86, hw + 0.06, 0.15, 0.022, 0.42, talaria ? color : BLACK, -0.22), // the rear mudguard
    block(0, fit.tail[1], fit.tail[2] - 0.02, 0.07, 0.035, 0.04, '#8a1016'), // the tail light
  );
  if (talaria) out.push(block(0, 0.84, -0.24, 0.22, 0.12, 0.34, color, -0.18), block(0, 0.9, -0.3, 0.16, 0.05, 0.18, BLACK, -0.18)); // the "tank" shroud
  else out.push(block(0, 0.8, -0.3, 0.14, 0.06, 0.2, BLACK, -0.3)); // the battery's lid
  return out;
}

function mopedFrame(color, box) {
  const T = BIKE_TYPES.moped, fit = FIT.moped, hw = T.wheelbase / 2;
  const [, hy, hz] = fit.head;
  const out = [
    tube([0, hy, hz], [0, hy - 0.35, hz - 0.15], 0.04, DARK, 10), // the steering column
    block(0, 0.61, -0.47, 0.44, 0.62, 0.08, color, -0.38), // the legshield
    block(0, 0.42, -0.33, 0.16, 0.24, 0.3, color, 0.3), // its tunnel down to the footboard
    block(0, 0.29, -0.12, 0.36, 0.05, 0.5, DARK), // the footboard
    block(0, 0.24, -0.12, 0.3, 0.08, 0.5, color),
    block(0, 0.53, 0.32, 0.34, 0.34, 0.66, color, -0.1), // the body under the seat
    block(0, 0.64, 0.68, 0.24, 0.16, 0.22, color, -0.25), // the tail
    block(0, fit.seat[1] - 0.035, fit.seat[2] + 0.04, 0.3, 0.08, 0.62, BLACK, -0.04), // the seat
    block(-0.13, 0.3, 0.42, 0.09, 0.16, 0.5, METAL, 0.12), // the engine and swingarm (left side)
    tube([0.12, 0.25, 0.22], [0.15, 0.36, hw + 0.12], 0.045, DARK, 10), // the exhaust (right side)
    tube([0.12, 0.33, 0.62], [0.12, 0.55, 0.5], 0.022, METAL), // the shock
    block(0, fit.tail[1], fit.tail[2] - 0.02, 0.14, 0.05, 0.03, '#8a1016'), // the tail light
    block(0, 0.85, 0.71, 0.3, 0.03, 0.26, DARK), // the rack
    // the delivery box
    block(0, 1.03, 0.72, 0.42, 0.34, 0.42, box), block(0, 1.215, 0.72, 0.43, 0.03, 0.43, '#e9e6df'),
  ];
  return out;
}

function motorbikeFrame(color) {
  const T = BIKE_TYPES.motorbike, fit = FIT.motorbike, hw = T.wheelbase / 2, r = T.wheelRadius;
  const [, hy, hz] = fit.head, low = [0, hy - 0.17, hz - 0.08];
  const out = [
    tube([0, hy, hz], low, 0.035, BLACK, 10),
    tube([0, hy - 0.03, hz + 0.02], [0, 0.76, 0.12], 0.026, BLACK), // the backbone
    tube(low, [0, 0.36, -0.26], 0.026, BLACK), // the down tube
    tube([0, 0.36, -0.26], [0, 0.3, 0.06], 0.022, BLACK), // the cradle
    tube([0, 0.3, 0.06], [0, 0.48, 0.14], 0.024, BLACK),
    tube([0, 0.76, 0.12], [0, 0.48, 0.14], 0.024, BLACK),
    // the engine: crankcase, cylinder and its fins
    block(0, 0.38, -0.02, 0.26, 0.2, 0.3, '#5a5f66'), block(0, 0.55, -0.16, 0.16, 0.2, 0.16, '#6b7077', 0.35),
    block(0, 0.52, -0.17, 0.2, 0.02, 0.18, '#6b7077', 0.35), block(0, 0.58, -0.19, 0.2, 0.02, 0.18, '#6b7077', 0.35),
    disc(-0.14, 0.38, -0.02, 0.08, 0.02, METAL, 'x', 12),
    // the tank, the panels under the seat, the seat and the tail, in the paint
    block(0, 0.86, -0.2, 0.3, 0.18, 0.42, color, -0.1), block(0, 0.79, -0.18, 0.26, 0.08, 0.46, color, -0.1),
    block(0, 0.7, 0.24, 0.22, 0.16, 0.3, color),
    block(0, fit.seat[1] - 0.03, fit.seat[2] + 0.12, 0.26, 0.07, 0.52, BLACK, -0.06),
    block(0, 0.86, 0.68, 0.16, 0.08, 0.36, color, -0.2),
    block(0, fit.tail[1], fit.tail[2] - 0.03, 0.1, 0.05, 0.04, '#8a1016'),
    block(0, 0.7, 0.9, 0.18, 0.12, 0.01, '#f1efe6'), // the number plate (blank)
    // the exhaust, down from the cylinder and back along the right side
    tube([0.05, 0.5, -0.28], [0.11, 0.24, -0.12], 0.022, METAL), tube([0.11, 0.24, -0.12], [0.14, 0.27, 0.22], 0.022, METAL),
    tube([0.15, 0.3, 0.24], [0.17, 0.44, 0.66], 0.05, DARK, 10),
    tube([0.05, 0.44, 0.06], [0.05, 0.32, hw - 0.04], 0.007, BLACK, 4), // the chain
  ];
  for (const s of [-1, 1]) {
    out.push(tube([s * 0.1, 0.46, 0.14], [s * 0.1, r, hw], 0.022, BLACK)); // the swingarm
    out.push(tube([s * 0.11, r + 0.04, hw - 0.1], [s * 0.11, 0.78, 0.4], 0.026, METAL)); // twin shocks
    out.push(tube([s * 0.11, fit.crank[1], fit.crank[2]], [s * (T.width / 2 - 0.12), fit.crank[1], fit.crank[2]], 0.016, BLACK)); // footpegs
  }
  return out;
}

function frame(kind, color, accent) {
  const parts = kind === 'pedal' ? pedalFrame(color)
    : kind === 'moped' ? mopedFrame(color, accent)
      : kind === 'motorbike' ? motorbikeFrame(color)
        : dirtFrame(kind, color);
  return mergeGeometries(parts);
}

/* ------------------------------------------------------------------ the front end */

/** The fork, stem and bars, about the steering axis (its origin at FIT.head, y along the axis). */
function steering(kind, color, axle, grip) {
  const out = [];
  const motor = kind !== 'pedal', dirt = kind === 'surron' || kind === 'talaria';
  const crown = [0, -0.16, 0], spread = kind === 'pedal' ? 0.06 : kind === 'moped' ? 0.06 : 0.09;
  for (const s of [-1, 1]) {
    if (kind === 'pedal') out.push(tube([s * spread, crown[1], crown[2]], [s * spread, axle.y, axle.z], 0.017, BLACK));
    else {
      // the sliders: gold upside-down legs on the dirt bikes, chrome stanchions into black lowers on the others
      const mid = [s * spread, (crown[1] + axle.y) / 2, (crown[2] + axle.z) / 2];
      out.push(tube([s * spread, crown[1], crown[2]], mid, dirt ? 0.03 : 0.022, dirt ? GOLD : SILVER));
      out.push(tube(mid, [s * spread, axle.y, axle.z], dirt ? 0.022 : 0.03, BLACK));
    }
    out.push(tube([0, 0.09, 0], [s * grip.x * 0.45, grip.y, grip.z], 0.014, BLACK)); // the bars' rise
    out.push(tube([s * grip.x * 0.45, grip.y, grip.z], [s * (grip.x + 0.06), grip.y, grip.z], 0.013, BLACK));
    out.push(tube([s * (grip.x - 0.06), grip.y, grip.z], [s * (grip.x + 0.065), grip.y, grip.z], 0.02, '#2a2a2c'));
    out.push(tube([s * (grip.x - 0.08), grip.y, grip.z], [s * grip.x, grip.y - 0.02, grip.z - 0.06], 0.006, METAL, 5)); // the lever
    if (motor && kind !== 'moped') out.push(block(s * 0.17, grip.y + 0.12, grip.z + 0.02, 0.06, 0.04, 0.01, METAL)); // the mirrors
  }
  out.push(block(0, crown[1], crown[2], spread * 2 + 0.06, 0.05, 0.07, BLACK), tube([0, -0.05, 0], [0, 0.09, 0], 0.022, BLACK));
  if (dirt) {
    out.push(tube([-grip.x * 0.4, grip.y - 0.02, grip.z], [grip.x * 0.4, grip.y - 0.02, grip.z], 0.012, BLACK)); // the bar's crossbrace
    out.push(block(0, 0.0, -0.085, 0.17, 0.22, 0.03, kind === 'talaria' ? color : BLACK), disc(0, 0.01, -0.105, 0.045, 0.02, '#e9eef2', 'z')); // the number board and its light
    out.push(block(0, axle.y + 0.19, axle.z - 0.12, 0.13, 0.02, 0.48, kind === 'talaria' ? BLACK : color, -0.12)); // the high front mudguard
  } else if (kind === 'moped') {
    out.push(block(0, 0.12, -0.04, 0.46, 0.13, 0.2, color), disc(0, 0.12, -0.15, 0.055, 0.02, '#e9eef2', 'z')); // the cowl and its headlight
    out.push(block(0, axle.y + 0.14, axle.z - 0.03, 0.12, 0.02, 0.34, color, 0.25)); // the front mudguard
  } else if (kind === 'motorbike') {
    out.push(disc(0, -0.04, -0.14, 0.085, 0.07, BLACK, 'z', 16), disc(0, -0.04, -0.18, 0.07, 0.01, '#e9eef2', 'z', 16)); // the round headlight
    out.push(block(0, 0.08, -0.03, 0.12, 0.07, 0.06, BLACK)); // the clocks
    out.push(block(0, axle.y + 0.1, axle.z - 0.02, 0.13, 0.02, 0.4, color, 0.2)); // the front mudguard
  }
  return mergeGeometries(out);
}

function cranks(fit) {
  const L = fit.crankLength, out = [disc(0.065, 0, 0, 0.09, 0.012, METAL, 'x', 18), tube([-0.07, 0, 0], [0.075, 0, 0], 0.022, BLACK)];
  for (const s of [-1, 1]) out.push(tube([s * 0.075, 0, 0], [s * 0.08, s * L, 0], 0.012, BLACK, 6));
  return mergeGeometries(out);
}

const DEFAULT_ACCENT = '#c62f36';

function parts(kind, color, accent) {
  const key = `${kind}:${color}:${accent}`;
  if (cache.has(key)) return cache.get(key);
  const T = BIKE_TYPES[kind], fit = FIT[kind];
  // the front axle and a grip, seen from the tilted steering axis
  const local = (p) => new THREE.Vector3(...p).sub(new THREE.Vector3(...fit.head)).applyAxisAngle(new THREE.Vector3(1, 0, 0), -fit.rake);
  const axle = local([0, T.wheelRadius, -T.wheelbase / 2]), grip = local(fit.grip);
  const p = {
    axle, grip,
    frame: frame(kind, color, accent),
    steer: steering(kind, color, axle, grip),
    wheel: wheel(T.wheelRadius, TYRE[kind], WHEEL_STYLE[kind]),
    cranks: kind === 'pedal' ? cranks(fit) : null,
    pedal: kind === 'pedal' ? block(0, 0, 0, 0.1, 0.022, 0.085, BLACK) : null,
    lights: new THREE.PlaneGeometry(kind === 'pedal' ? 0.06 : 0.1, 0.04).translate(fit.tail[0], fit.tail[1], fit.tail[2] + 0.005),
  };
  for (const g of Object.values(p)) g?.computeBoundingSphere?.();
  cache.set(key, p);
  return p;
}

/**
 * One bike, as a one-off vehicle for src/game/Vehicles.js: { object, wheels, wheelPos, lights, set(), grip() }.
 * set(steer, wheelSpin, crank, frontSpin) turns everything that moves (frontSpin: the front wheel's own
 * turn, when it's up in a wheelie and slowing; else it's the back's). accent: the moped's delivery box.
 * scheme: a Sur-Ron's colours (surron.js SURRON_SCHEMES): the detailed model, once it's loaded.
 */
export function buildBike(kind, color, accent = DEFAULT_ACCENT, scheme = undefined) {
  if (!BIKE_TYPES[kind]) kind = 'pedal';
  kind = BIKE_TYPES[kind].kind; // (an old "electric" is a Sur-Ron)
  if (kind === 'surron' && surronReady()) return buildSurron(scheme);
  material ||= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.25 });
  const T = BIKE_TYPES[kind], fit = FIT[kind], g = parts(kind, color, accent);
  const mesh = (geo, name) => {
    const m = new THREE.Mesh(geo, material);
    m.name = name;
    m.castShadow = m.receiveShadow = true;
    return m;
  };
  const object = new THREE.Group();
  object.name = `bike-${kind}`;
  const tilt = new THREE.Group(), steer = new THREE.Group();
  tilt.position.set(...fit.head);
  tilt.rotation.x = fit.rake;
  const front = mesh(g.wheel, 'bike-wheel'), rear = mesh(g.wheel, 'bike-wheel');
  front.position.copy(g.axle);
  rear.position.set(0, T.wheelRadius, T.wheelbase / 2);
  steer.add(mesh(g.steer, 'bike-bars'), front);
  tilt.add(steer);
  object.add(mesh(g.frame, 'bike-frame'), tilt, rear);
  let crankset = null;
  const pedals = [];
  if (g.cranks) {
    crankset = mesh(g.cranks, 'bike-cranks');
    crankset.position.set(...fit.crank);
    for (const s of [-1, 1]) {
      const p = mesh(g.pedal, 'bike-pedal');
      p.position.set(s * fit.pedalX, s * fit.crankLength, 0);
      crankset.add(p);
      pedals.push(p);
    }
    object.add(crankset);
  }
  return {
    object, lights: g.lights, wheels: [],
    wheelPos: [[0, T.wheelRadius, -T.wheelbase / 2], [0, T.wheelRadius, T.wheelbase / 2]],
    set(angle, spin, crank, frontSpin = spin) {
      steer.rotation.y = -angle;
      rear.rotation.x = -spin;
      front.rotation.x = -frontSpin;
      if (!crankset) return;
      crankset.rotation.x = -crank;
      for (const p of pedals) p.rotation.x = crank; // (the pedals stay level)
    },
    /** A hand's place on the bars in the world (side -1 left, +1 right). */
    grip: (side, out) => steer.localToWorld(out.set(side * g.grip.x, g.grip.y, g.grip.z)),
  };
}
