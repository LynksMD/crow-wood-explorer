import * as THREE from 'three';
import { PB, propMaterial, tube, lathe } from '../../world/props.js';
import { addBox } from '../../world/geometryUtils.js';

/**
 * The moving parts of the play equipment (seats and chains, the see-saw beam, the roundabout
 * deck, springer bodies, the nest swing and the skateboard), in the same flat-coloured style
 * as the static frames in world/park.js and world/landmarks.js. Each is built around its own
 * pivot so the playground kit only has to set a rotation to move it.
 */

const C = (hex) => new THREE.Color(hex);
const GALV = C('#b4b8ba'), ROPE = C('#3d3a36'), RUBBER = C('#1b1b1c');
let material = null;

/** One shared material for every moving part (the same shader as the rest of the props). */
export function meshOf(build, uniforms) {
  material ||= propMaterial(uniforms || { uTime: { value: 0 } });
  const b = new PB();
  build(b);
  const m = new THREE.Mesh(b.build(), material);
  m.castShadow = m.receiveShadow = true;
  m.name = 'play-part';
  return m;
}

/**
 * A swing seat hanging `l` below its pivot (the pivot is on the beam, the seat surface at y = -l).
 * kind: 'flat' rubber seat, 'cradle' baby seat, 'nest' rope basket.
 */
export function swingSeat(b, l, kind = 'flat', { color = '#7c8084', timber = false } = {}) {
  const chain = C(color), seat = timber ? C('#2a2a2a') : RUBBER;
  if (kind === 'nest') {
    b.set(0.9, 0);
    for (const a of [0, 2.1, 4.2]) tube(b, [0, 0, 0], [Math.cos(a) * 0.5, -l, Math.sin(a) * 0.5], 0.014, ROPE, 3);
    for (let k = 0; k < 12; k++) {
      const a0 = (k / 12) * Math.PI * 2, a1 = ((k + 1) / 12) * Math.PI * 2;
      tube(b, [Math.cos(a0) * 0.5, -l, Math.sin(a0) * 0.5], [Math.cos(a1) * 0.5, -l, Math.sin(a1) * 0.5], 0.05, C('#1d1d1d'), 5);
    }
    // the rope web across the ring, seen from above and below
    lathe(b, [[0.48, -l - 0.01], [0, -l - 0.01]], C('#4a4540'), { seg: 12 });
    lathe(b, [[0, -l - 0.02], [0.48, -l - 0.02]], C('#4a4540'), { seg: 12 });
    return;
  }
  b.set(0.6, 0.6);
  for (const dx of [-0.2, 0.2]) tube(b, [dx, 0, 0], [dx, -l + 0.02, 0], 0.01, chain, 3);
  b.set(0.7, 0);
  addBox(b, 0, -l - 0.06, 0, kind === 'cradle' ? 0.42 : 0.45, 0.06, 0.2, 0, seat);
  if (kind === 'cradle') for (const s of [-1, 1]) addBox(b, 0, -l - 0.06, s * 0.12, 0.42, 0.26, 0.04, 0, seat);
}

/** See-saw beam about its pivot (0.45 m up): yellow plank, black seats, galvanised handles. Seat tops at y = 0.14. */
export function seesawBeam(b) {
  b.set(0.5, 0.2);
  addBox(b, 0, 0, 0, 3.0, 0.08, 0.22, 0, C('#e2b21f'));
  for (const s of [-1, 1]) {
    addBox(b, s * 1.3, 0.08, 0, 0.3, 0.06, 0.3, 0, C('#1d1d1d'));
    tube(b, [s * 1.1, 0.05, -0.12], [s * 1.1, 0.4, -0.12], 0.02, GALV, 5);
    tube(b, [s * 1.1, 0.05, 0.12], [s * 1.1, 0.4, 0.12], 0.02, GALV, 5);
    tube(b, [s * 1.1, 0.4, -0.12], [s * 1.1, 0.4, 0.12], 0.02, GALV, 5);
  }
}

/** Roundabout deck, bars and grab ring, about the centre post. Deck top at y = 0.31. */
export function roundaboutDeck(b) {
  b.set(0.5, 0.2);
  lathe(b, [[0, 0.22], [0.95, 0.22], [0.95, 0.3], [0, 0.32]], C('#c63a2e'), { seg: 18 });
  b.set(0.35, 0.8);
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2;
    tube(b, [Math.cos(a) * 0.85, 0.3, Math.sin(a) * 0.85], [Math.cos(a) * 0.3, 0.95, Math.sin(a) * 0.3], 0.025, GALV, 5);
  }
  lathe(b, [[0.28, 0.93], [0.32, 0.97], [0.28, 1.0]], GALV, { seg: 14 });
}

/** Springer (spring, body, head and handle) about the top of its pad (y = 0.04). Seat top at y = 0.67. */
export function springerBody(b, color) {
  const col = C(color);
  b.set(0.5, 0.4);
  for (let i = 0; i < 6; i++) {
    const a0 = i * 1.4, a1 = (i + 1) * 1.4;
    tube(b, [Math.cos(a0) * 0.09, 0.01 + i * 0.07, Math.sin(a0) * 0.09], [Math.cos(a1) * 0.09, 0.01 + (i + 1) * 0.07, Math.sin(a1) * 0.09], 0.018, C('#2a2a2a'), 4);
  }
  b.set(0.55, 0.1);
  addBox(b, 0, 0.41, 0, 0.18, 0.3, 0.75, 0, col);
  addBox(b, 0, 0.66, -0.3, 0.16, 0.3, 0.2, 0, col);
  tube(b, [-0.15, 0.81, -0.25], [0.15, 0.81, -0.25], 0.015, GALV, 5);
}

/** Skateboard, nose toward -z, on its wheels (deck top at y = 0.1). */
export function skateboard(b) {
  b.set(0.6, 0);
  addBox(b, 0, 0.075, 0, 0.21, 0.025, 0.78, 0, C('#2f5aa8'));
  addBox(b, 0, 0.1, 0, 0.2, 0.004, 0.74, 0, C('#1c1c1e')); // grip tape
  b.set(0.4, 0.8);
  for (const z of [-0.27, 0.27]) {
    addBox(b, 0, 0.045, z, 0.16, 0.03, 0.05, 0, GALV); // trucks
    for (const x of [-0.085, 0.085]) addBox(b, x, 0, z, 0.035, 0.055, 0.055, 0, C('#efe7cf'));
  }
}
