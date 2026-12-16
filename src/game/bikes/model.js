import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BIKE_TYPES, FIT } from './types.js';

/**
 * The bikes, built from code (no maker's design or badge), facing -z with the tyres on y = 0.
 * Everything's merged by what moves: the frame, the fork and bars (they steer), two wheels and the
 * cranks, all on one shared vertex-coloured material, so a bike is five draw calls and the second
 * bike of a colour reuses the first one's geometry.
 */
const HEAD_TILT = 0.32; // the steering axis leans back this much (rad)
const BLACK = '#17181a', METAL = '#8d9296', RUBBER = '#101112';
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

function block(x, y, z, w, h, d, color, pitch = 0) {
  return paint(new THREE.BoxGeometry(w, h, d).rotateX(pitch).translate(x, y, z), color);
}

/** A wheel about its own middle, its axle along x. */
function wheel(r, tyre, electric) {
  const parts = [
    paint(new THREE.TorusGeometry(r - tyre, tyre, 8, 28).rotateY(Math.PI / 2), RUBBER),
    paint(new THREE.TorusGeometry(r - tyre * 2.1, 0.012, 6, 28).rotateY(Math.PI / 2), electric ? '#2b2d30' : METAL),
    tube([-0.05, 0, 0], [0.05, 0, 0], electric ? 0.07 : 0.028, BLACK, 10),
  ];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2, R = r - tyre * 2;
    parts.push(tube([i % 2 ? 0.03 : -0.03, 0, 0], [0, Math.cos(a) * R, Math.sin(a) * R], 0.0035, METAL, 4));
  }
  // the brake disc
  parts.push(paint(new THREE.CylinderGeometry(0.085, 0.085, 0.004, 16).rotateZ(Math.PI / 2).translate(-0.055, 0, 0), METAL));
  return mergeGeometries(parts);
}

function frame(kind, color) {
  const { seat, crank } = FIT[kind], T = BIKE_TYPES[kind];
  const rear = [0, T.wheelRadius, T.wheelbase / 2], headTop = [0, 0.86, -0.335], headLow = [0, 0.7, -0.39];
  const post = [0, 0.72, 0.17];
  const out = [tube(headTop, headLow, 0.03, color, 10)];
  if (kind === 'electric') {
    out.push(
      tube(headTop, [0, 0.78, 0.1], 0.035, color), tube(headLow, [0, 0.42, -0.14], 0.035, color),
      block(0, 0.55, -0.06, 0.16, 0.34, 0.34, BLACK, 0.12), // the battery
      block(0, 0.36, 0.07, 0.18, 0.16, 0.2, '#33363a'), // the motor
      block(0, 0.82, 0.2, 0.17, 0.07, 0.62, BLACK, 0.06), // one long seat
      block(0, 0.86, 0.5, 0.15, 0.025, 0.34, color, 0.22), // rear mudguard
      tube([0, 0.78, 0.1], [0, 0.8, 0.44], 0.026, color),
    );
    for (const s of [-1, 1]) {
      out.push(tube([s * 0.075, 0.4, 0.12], [s * 0.075, rear[1], rear[2]], 0.026, '#33363a'));
      out.push(tube([s * 0.08, crank[1], crank[2]], [s * (T.width / 2 + 0.02), crank[1], crank[2]], 0.016, METAL)); // the pegs
    }
    out.push(tube([0.02, 0.44, 0.14], [0.02, 0.76, 0.22], 0.03, '#c9a227', 10)); // the shock
  } else {
    out.push(
      tube([0, 0.83, -0.34], post, 0.02, color), tube(headLow, crank, 0.025, color),
      tube(post, crank, 0.018, color), tube(post, [0, seat[1] - 0.04, seat[2]], 0.014, BLACK),
      block(0, seat[1] - 0.02, seat[2] + 0.03, 0.15, 0.045, 0.14, BLACK), block(0, seat[1] - 0.02, seat[2] - 0.08, 0.06, 0.04, 0.16, BLACK),
      paint(new THREE.CylinderGeometry(0.05, 0.05, 0.02, 12).rotateZ(Math.PI / 2).translate(0.065, rear[1], rear[2]), METAL), // sprockets
      tube([0.065, rear[1] + 0.045, rear[2]], [0.065, crank[1] + 0.085, crank[2]], 0.005, BLACK, 4),
      tube([0.065, rear[1] - 0.045, rear[2]], [0.065, crank[1] - 0.085, crank[2]], 0.005, BLACK, 4),
    );
    for (const s of [-1, 1]) {
      out.push(tube([s * 0.03, crank[1], crank[2]], [s * 0.07, rear[1], rear[2]], 0.011, color, 6));
      out.push(tube([s * 0.02, post[1] - 0.04, post[2]], [s * 0.07, rear[1], rear[2]], 0.009, color, 6));
    }
  }
  return mergeGeometries(out);
}

/** The fork, stem and bars, about the steering axis (its origin at FIT.head, y along the axis). */
function steering(kind, color, axle, grip) {
  const out = [];
  const crown = [0, -0.16, 0], r = kind === 'electric' ? 0.024 : 0.017, spread = kind === 'electric' ? 0.085 : 0.06;
  for (const s of [-1, 1]) {
    out.push(tube([s * spread, crown[1], crown[2]], [s * spread, axle.y, axle.z], r, kind === 'electric' ? '#c9a227' : BLACK));
    out.push(tube([0, 0.09, 0], [s * grip.x * 0.45, grip.y, grip.z], 0.014, BLACK)); // the bars' rise
    out.push(tube([s * grip.x * 0.45, grip.y, grip.z], [s * (grip.x + 0.06), grip.y, grip.z], 0.013, BLACK));
    out.push(tube([s * (grip.x - 0.06), grip.y, grip.z], [s * (grip.x + 0.065), grip.y, grip.z], 0.02, '#2a2a2c'));
    out.push(tube([s * (grip.x - 0.08), grip.y, grip.z], [s * grip.x, grip.y - 0.02, grip.z - 0.06], 0.006, METAL, 5)); // brake lever
  }
  out.push(block(0, crown[1], crown[2], spread * 2 + 0.05, 0.05, 0.06, BLACK), tube([0, -0.05, 0], [0, 0.09, 0], 0.02, BLACK));
  if (kind === 'electric') {
    out.push(block(0, 0.02, -0.075, 0.16, 0.2, 0.03, color), paint(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 14).rotateX(Math.PI / 2).translate(0, 0.02, -0.1), '#e9eef2'));
    out.push(block(0, -0.2, -0.14, 0.12, 0.02, 0.4, color, -0.15)); // front mudguard
  }
  return mergeGeometries(out);
}

function cranks(fit) {
  const L = fit.crankLength, out = [paint(new THREE.CylinderGeometry(0.09, 0.09, 0.012, 18).rotateZ(Math.PI / 2).translate(0.065, 0, 0), METAL), tube([-0.07, 0, 0], [0.075, 0, 0], 0.022, BLACK)];
  for (const s of [-1, 1]) out.push(tube([s * 0.075, 0, 0], [s * 0.08, s * L, 0], 0.012, BLACK, 6));
  return mergeGeometries(out);
}

function parts(kind, color) {
  const key = `${kind}:${color}`;
  if (cache.has(key)) return cache.get(key);
  const T = BIKE_TYPES[kind], fit = FIT[kind];
  // the front axle and a grip, seen from the tilted steering axis
  const local = (p) => new THREE.Vector3(...p).sub(new THREE.Vector3(...fit.head)).applyAxisAngle(new THREE.Vector3(1, 0, 0), -HEAD_TILT);
  const axle = local([0, T.wheelRadius, -T.wheelbase / 2]), grip = local(fit.grip);
  const p = {
    axle, grip,
    frame: frame(kind, color),
    steer: steering(kind, color, axle, grip),
    wheel: wheel(T.wheelRadius, kind === 'electric' ? 0.042 : 0.03, kind === 'electric'),
    cranks: kind === 'pedal' ? cranks(fit) : null,
    pedal: kind === 'pedal' ? block(0, 0, 0, 0.1, 0.022, 0.085, BLACK) : null,
    lights: new THREE.PlaneGeometry(0.06, 0.04).translate(0, kind === 'electric' ? 0.83 : 0.74, kind === 'electric' ? 0.68 : 0.24),
  };
  for (const g of Object.values(p)) g?.computeBoundingSphere?.();
  cache.set(key, p);
  return p;
}

/**
 * One bike, as a one-off vehicle for src/game/Vehicles.js: { object, wheels, wheelPos, lights, set(), grip() }.
 * set(steer, wheelSpin, crank) turns everything that moves.
 */
export function buildBike(kind, color) {
  material ||= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.25 });
  const T = BIKE_TYPES[kind], fit = FIT[kind], g = parts(kind, color);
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
  tilt.rotation.x = HEAD_TILT;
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
    set(angle, spin, crank) {
      steer.rotation.y = -angle;
      front.rotation.x = rear.rotation.x = -spin;
      if (!crankset) return;
      crankset.rotation.x = -crank;
      for (const p of pedals) p.rotation.x = crank; // (the pedals stay level)
    },
    /** A hand's place on the bars in the world (side -1 left, +1 right). */
    grip: (side, out) => steer.localToWorld(out.set(side * g.grip.x, g.grip.y, g.grip.z)),
  };
}
