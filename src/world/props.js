import * as THREE from 'three';
import { models } from './models.js';
import { MeshBuilder, FloatList, addBox } from './geometryUtils.js';

/**
 * Street furniture modelled on what stands on UK streets: galvanised lamp columns with
 * LED lanterns, pillar boxes, a K6 phone box, bus stop flags, park benches, bollards,
 * traffic signals and Belisha beacons. Every vertex carries its own roughness /
 * metalness / light-code so one material (and one draw call per kind) covers it all.
 * Signals cycle and beacons blink.
 *
 * Models face -z: World rotates each one so -z points at the nearest road.
 */

const C = (hex) => new THREE.Color(hex);

/** MeshBuilder that also records per-vertex material properties. */
export class PB extends MeshBuilder {
  constructor() {
    super();
    this.RM = new FloatList();
    this.m = [0.6, 0, 0];
  }
  set(rough, metal = 0, light = 0) {
    this.m = [rough, metal, light];
    return this;
  }
  get rm() { return this.RM.view(); }
  vertex(x, y, z, nx, ny, nz, u = 0, v = 0, color = null) {
    super.vertex(x, y, z, nx, ny, nz, u, v, color);
    this.RM.push3(this.m[0], this.m[1], this.m[2]);
  }
  build() {
    const g = super.build();
    g.setAttribute('aRM', new THREE.BufferAttribute(this.RM.array(), 3));
    return g;
  }
}

/** Solid of revolution around a vertical axis. profile: [[radius, y], ...] bottom to top. */
export function lathe(mb, profile, color, { x = 0, z = 0, seg = 14 } = {}) {
  for (let i = 0; i < profile.length - 1; i++) {
    const [r0, y0] = profile[i], [r1, y1] = profile[i + 1];
    const dr = r1 - r0, dy = y1 - y0;
    const l = Math.hypot(dr, dy) || 1;
    const nr = dy / l, ny = -dr / l;
    for (let k = 0; k < seg; k++) {
      const a0 = (k / seg) * Math.PI * 2, a1 = ((k + 1) / seg) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const v = [
        [x + c0 * r0, y0, z + s0 * r0, c0 * nr, ny, s0 * nr],
        [x + c1 * r0, y0, z + s1 * r0, c1 * nr, ny, s1 * nr],
        [x + c1 * r1, y1, z + s1 * r1, c1 * nr, ny, s1 * nr],
        [x + c0 * r1, y1, z + s0 * r1, c0 * nr, ny, s0 * nr],
      ];
      // wound so faces point outwards (counter-clockwise seen from outside)
      for (const idx of [0, 3, 2, 0, 2, 1]) {
        const p = v[idx];
        mb.vertex(p[0], p[1], p[2], p[3], p[4], p[5], 0, 0, color);
      }
    }
  }
}

/** Round tube between two points. */
export function tube(mb, a, b, r, color, seg = 8) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const dir = B.clone().sub(A).normalize();
  const t1 = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const t2 = new THREE.Vector3().crossVectors(dir, t1).normalize();
  t1.crossVectors(t2, dir).normalize();
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2, a1 = ((k + 1) / seg) * Math.PI * 2;
    const n0 = t1.clone().multiplyScalar(Math.cos(a0)).addScaledVector(t2, Math.sin(a0));
    const n1 = t1.clone().multiplyScalar(Math.cos(a1)).addScaledVector(t2, Math.sin(a1));
    const v = [[A, n0], [A, n1], [B, n1], [B, n0]].map(([p, n]) => [p.clone().addScaledVector(n, r), n]);
    for (const idx of [0, 1, 2, 0, 2, 3]) {
      const [p, n] = v[idx];
      mb.vertex(p.x, p.y, p.z, n.x, n.y, n.z, 0, 0, color);
    }
  }
}

/** Disc facing -z (signal lenses etc.). */
function lensZ(mb, x, y, z, r, color, seg = 12) {
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2, a1 = ((k + 1) / seg) * Math.PI * 2;
    mb.triToward([0, 0, -1], [x, y, z], [x + Math.cos(a0) * r, y + Math.sin(a0) * r, z], [x + Math.cos(a1) * r, y + Math.sin(a1) * r, z], color);
  }
}

const GALV = C('#868a8c'), BLACK = C('#1d1f21'), WHITE = C('#eeeeea');

/**
 * Each builder fills `b` (painted/metal body) and may fill `glass` (transparent panes)
 * and `face` (atlas-textured sign faces, vertices carry atlas UVs).
 */
const builders = {
  lamp(b) {
    // 6 m galvanised column, base door section, upswept bracket, slim LED lantern
    b.set(0.42, 0.75);
    lathe(b, [[0.1, 0], [0.1, 0.95], [0.072, 1.05], [0.062, 5.75], [0.045, 5.85], [0, 5.86]], GALV, { seg: 10 });
    tube(b, [0, 5.7, 0], [0, 5.98, -0.55], 0.032, GALV, 6);
    tube(b, [0, 5.98, -0.55], [0, 6.02, -0.95], 0.032, GALV, 6);
    b.set(0.45, 0.4);
    addBox(b, 0, 5.96, -1.18, 0.26, 0.09, 0.62, 0, C('#5d6266'));
    b.set(0.15, 0, 6); // (6: a street lamp's lantern, lit at night: lampLight)
    addBox(b, 0, 5.945, -1.16, 0.2, 0.016, 0.46, 0, C('#fbf6e6'));
  },
  park_lamp(b) {
    // black-painted 5 m column with a slim LED head on a short arm (Crow Wood Park's paths)
    b.set(0.45, 0.35);
    lathe(b, [[0.09, 0], [0.09, 0.7], [0.065, 0.8], [0.05, 5.0], [0.04, 5.08], [0, 5.09]], C('#1c1e1f'), { seg: 10 });
    tube(b, [0, 4.95, 0], [0, 5.05, -0.32], 0.03, C('#1c1e1f'), 6);
    b.set(0.4, 0.3);
    addBox(b, 0, 4.98, -0.5, 0.2, 0.09, 0.42, 0, C('#2b2e30'));
    b.set(0.15, 0, 6);
    addBox(b, 0, 4.965, -0.5, 0.15, 0.016, 0.32, 0, C('#fbf6e6'));
  },
  bench(b) {
    // park bench: black cast-iron ends, hardwood slats; you sit facing -z
    const wood = C('#8a6b4c'), iron = BLACK;
    b.set(0.5, 0.6);
    for (const sx of [-0.82, 0.82]) {
      addBox(b, sx, 0, -0.2, 0.06, 0.45, 0.06, 0, iron);
      addBox(b, sx, 0, 0.2, 0.06, 0.95, 0.06, 0, iron);
      addBox(b, sx, 0.42, 0, 0.05, 0.05, 0.46, 0, iron);
      addBox(b, sx, 0.66, -0.08, 0.06, 0.05, 0.52, 0, iron);
      addBox(b, sx, 0.45, -0.2, 0.05, 0.22, 0.05, 0, iron);
    }
    b.set(0.8, 0);
    for (let i = 0; i < 4; i++) addBox(b, 0, 0.46, -0.2 + i * 0.11, 1.8, 0.04, 0.085, 0, wood.clone().offsetHSL(0, 0, (i % 2) * 0.02));
    for (let i = 0; i < 3; i++) addBox(b, 0, 0.58 + i * 0.12, 0.2 + i * 0.012, 1.8, 0.09, 0.03, 0, wood);
  },
  bin(b) {
    // dark green litter bin with a hooded top
    const green = C('#22382b');
    b.set(0.4, 0.3);
    lathe(b, [[0, 0], [0.2, 0], [0.24, 0.05], [0.25, 0.78], [0.27, 0.8], [0.27, 0.95], [0.2, 1.03], [0, 1.06]], green, { seg: 16 });
    b.set(0.6, 0);
    addBox(b, 0, 0.82, -0.235, 0.24, 0.1, 0.06, 0, C('#0b0c0c'));
    b.set(0.35, 0.8);
    lathe(b, [[0.252, 0.66], [0.252, 0.7]], C('#b99a4c'), { seg: 16 });
  },
  post_box(b) {
    // Royal Mail pillar box
    const red = C('#b3141b');
    b.set(0.5, 0.1);
    lathe(b, [[0, 0], [0.27, 0], [0.27, 0.1], [0.23, 0.12]], BLACK, { seg: 18 });
    b.set(0.28, 0.05);
    lathe(b, [[0.23, 0.12], [0.225, 1.2], [0.27, 1.24], [0.275, 1.3], [0.24, 1.33], [0.18, 1.42], [0.1, 1.47], [0, 1.49]], red, { seg: 18 });
    b.set(0.6, 0);
    addBox(b, 0, 1.06, -0.215, 0.2, 0.035, 0.03, 0, C('#111'));
    b.set(0.3, 0.2);
    addBox(b, 0, 0.82, -0.226, 0.12, 0.11, 0.012, 0, WHITE);
    addBox(b, 0, 0.95, -0.228, 0.07, 0.03, 0.012, 0, C('#d5b54a'));
  },
  phone_box(b, glass, face, atlas) {
    // K6 kiosk: red cast iron, glazing bars, domed roof, "TELEPHONE" header panels
    const red = C('#c3161c');
    const W = 0.92, H = 2.25;
    b.set(0.35, 0.1);
    addBox(b, 0, 0, 0, W + 0.12, 0.1, W + 0.12, 0, C('#a5121a'));
    for (const [px, pz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) addBox(b, px * (W / 2 - 0.04), 0.1, pz * (W / 2 - 0.04), 0.11, H, 0.11, 0, red);
    const sides = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    for (const [sx, sz] of sides) {
      const rot = Math.atan2(sx, sz);
      const P = (lx, lz) => [lx * Math.cos(rot) + lz * Math.sin(rot), -lx * Math.sin(rot) + lz * Math.cos(rot)];
      const off = W / 2 - 0.03;
      // glazing bars: 3 columns × 8 rows
      for (const lx of [-0.12, 0.12]) { const [x, z] = P(lx, off); addBox(b, x, 0.35, z, 0.03, 1.55, 0.03, rot, red); }
      for (let r = 0; r <= 8; r++) { const [x, z] = P(0, off); addBox(b, x, 0.35 + r * (1.55 / 8) - 0.015, z, W - 0.16, 0.03, 0.03, rot, red); }
      { const [x, z] = P(0, off); addBox(b, x, 0.1, z, W - 0.12, 0.25, 0.05, rot, red); addBox(b, x, 1.9, z, W - 0.12, 0.45, 0.05, rot, red); }
      // glass pane
      { const [x, z] = P(0, off - 0.005); addBox(glass, x, 0.35, z, W - 0.14, 1.55, 0.01, rot, C('#cfe0e4')); }
      // TELEPHONE header (atlas)
      const rect = atlas?.add('k6-telephone', 384, 64, (ctx, w, h) => {
        ctx.fillStyle = '#f3f0e3'; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#151515'; ctx.font = '700 44px "Gill Sans", "Helvetica Neue", Arial, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('TELEPHONE', w / 2, h / 2 + 2, w - 20);
      });
      if (rect) {
        const hw = 0.3, y0 = 2.05, y1 = 2.15;
        const o = off + 0.03;
        const pts = [P(-hw, o), P(hw, o)];
        face.quadToward([sx, 0, sz],
          [pts[0][0], y0, pts[0][1], rect.u0, rect.v0], [pts[1][0], y0, pts[1][1], rect.u1, rect.v0],
          [pts[1][0], y1, pts[1][1], rect.u1, rect.v1], [pts[0][0], y1, pts[0][1], rect.u0, rect.v1]);
      }
    }
    // roof: cornice + dome
    b.set(0.35, 0.1);
    addBox(b, 0, H + 0.1, 0, W + 0.1, 0.1, W + 0.1, 0, red);
    addBox(b, 0, H + 0.2, 0, W + 0.02, 0.12, W + 0.02, 0, red);
    lathe(b, [[0.62, H + 0.32], [0.5, H + 0.42], [0.3, H + 0.5], [0, H + 0.53]], red, { seg: 4 });
  },
  bus_stop(b, glass, face, atlas) {
    // pole with a flag sticking out over the kerb, perpendicular to the road
    b.set(0.4, 0.7);
    lathe(b, [[0.045, 0], [0.045, 3.0], [0, 3.02]], GALV, { seg: 8 });
    addBox(b, 0, 2.3, -0.27, 0.03, 0.5, 0.5, 0, C('#e7e7e2'));
    b.set(0.4, 0.1);
    addBox(b, 0.05, 1.3, 0, 0.06, 0.5, 0.3, 0, C('#2b3036')); // timetable case
    const rect = atlas?.add('bus-flag', 256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#222'; ctx.lineWidth = 6; ctx.strokeRect(3, 3, w - 6, h - 6);
      ctx.fillStyle = '#d4202a';
      ctx.beginPath(); ctx.arc(w / 2, 100, 70, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(w / 2, 100, 46, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#d4202a';
      ctx.fillRect(w / 2 - 68, 88, 136, 24);
      // bus pictogram
      ctx.fillStyle = '#1d1d1d';
      ctx.fillRect(w / 2 - 30, 78, 60, 34);
      ctx.fillStyle = '#fff';
      ctx.fillRect(w / 2 - 25, 83, 14, 10); ctx.fillRect(w / 2 - 7, 83, 14, 10); ctx.fillRect(w / 2 + 11, 83, 14, 10);
      ctx.fillStyle = '#1d1d1d';
      ctx.font = '700 38px "Helvetica Neue", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Bus stop', w / 2, 218);
    });
    if (rect) {
      for (const s of [1, -1]) {
        const x = 0.018 * s;
        const zs = s === 1 ? [-0.02, -0.52] : [-0.52, -0.02];
        face.quadToward([s, 0, 0],
          [x, 2.3, zs[0], rect.u0, rect.v0], [x, 2.3, zs[1], rect.u1, rect.v0],
          [x, 2.8, zs[1], rect.u1, rect.v1], [x, 2.8, zs[0], rect.u0, rect.v1]);
      }
    }
  },
  bus_shelter(b, glass, face, atlas) {
    builders.bus_stop(b, glass, face, atlas);
    // glass shelter set back from the kerb, beside the pole
    const frame = C('#3a3f44');
    const x0 = 0.6, x1 = 3.6, z0 = 0.3, z1 = 1.6, H = 2.3;
    b.set(0.4, 0.6);
    for (const [x, z] of [[x0, z1], [x1, z1], [x0, z0 + 0.3], [x1, z0 + 0.3]]) addBox(b, x, 0, z, 0.07, H, 0.07, 0, frame);
    addBox(b, (x0 + x1) / 2, H, (z0 + z1) / 2, x1 - x0 + 0.25, 0.1, z1 - z0 + 0.35, 0, frame);
    addBox(b, (x0 + x1) / 2, 0.48, z1 - 0.18, 1.6, 0.05, 0.25, 0, C('#6f757a'));
    addBox(glass, (x0 + x1) / 2, 0.1, z1, x1 - x0, H - 0.15, 0.015, 0, C('#cfe0e4'));
    addBox(glass, x0, 0.1, (z0 + 0.3 + z1) / 2, 0.015, H - 0.15, z1 - z0 - 0.3, 0, C('#cfe0e4'));
    addBox(glass, x1, 0.1, (z0 + 0.3 + z1) / 2, 0.015, H - 0.15, z1 - z0 - 0.3, 0, C('#cfe0e4'));
  },
  cycle_stand(b) {
    // Sheffield stand: one bent stainless tube, an inverted U 0.7 m wide and 0.75 m tall, its
    // plane along local x (Crow Wood: three by the junior play area, council photos Aug 2026)
    b.set(0.25, 0.9);
    const S = C('#c4c8ca'), r = 0.024, w = 0.35, h = 0.62, R = 0.13;
    tube(b, [-w, 0, 0], [-w, h, 0], r, S, 8);
    tube(b, [w, 0, 0], [w, h, 0], r, S, 8);
    tube(b, [-w + R, h + R, 0], [w - R, h + R, 0], r, S, 8);
    for (const s of [-1, 1]) {
      // rounded corners: quarter arcs of radius R
      for (let k = 0; k < 4; k++) {
        const a0 = (k / 4) * (Math.PI / 2), a1 = ((k + 1) / 4) * (Math.PI / 2);
        const P = (a) => [s * (w - R + R * Math.cos(a)), h + R * Math.sin(a), 0];
        tube(b, P(a0), P(a1), r, S, 8);
      }
    }
  },
  bollard(b) {
    b.set(0.45, 0.3);
    lathe(b, [[0, 0], [0.1, 0], [0.1, 0.72], [0.1, 0.72], [0.1, 0.84]], BLACK, { seg: 12 });
    b.set(0.2, 0, 0);
    lathe(b, [[0.102, 0.74], [0.102, 0.8]], WHITE, { seg: 12 });
    b.set(0.45, 0.3);
    lathe(b, [[0.1, 0.84], [0.07, 0.92], [0, 0.95]], BLACK, { seg: 12 });
  },
  beacon(b) {
    // Belisha beacon: black and white banded pole, flashing amber globe
    b.set(0.35, 0.2);
    const bands = 9;
    for (let i = 0; i < bands; i++) {
      lathe(b, [[0.055, i * 0.29], [0.055, (i + 1) * 0.29]], i % 2 ? WHITE : BLACK, { seg: 10 });
    }
    b.set(0.15, 0, 4);
    const prof = [];
    for (let i = 0; i <= 8; i++) {
      const a = -Math.PI / 2 + (i / 8) * Math.PI;
      prof.push([Math.cos(a) * 0.17, 2.82 + Math.sin(a) * 0.17]);
    }
    lathe(b, prof, C('#ffb21c'), { seg: 14 });
  },
  signal(b) {
    // pedestrian-crossing traffic signal: pole, head with backing board, push button
    b.set(0.45, 0.4);
    lathe(b, [[0.065, 0], [0.065, 3.05], [0, 3.07]], C('#2a2d30'), { seg: 10 });
    b.set(0.5, 0.1);
    addBox(b, 0, 2.0, -0.12, 0.52, 1.05, 0.03, 0, WHITE); // backing board border
    addBox(b, 0, 2.03, -0.135, 0.46, 0.99, 0.03, 0, BLACK);
    addBox(b, 0, 2.08, -0.28, 0.27, 0.9, 0.22, 0, C('#16181a'));
    const lights = [['#ff2c1c', 1, 2.83], ['#ffab12', 2, 2.53], ['#1fe08a', 3, 2.23]];
    for (const [hex, code, y] of lights) {
      b.set(0.15, 0, code);
      lensZ(b, 0, y, -0.395, 0.1, C(hex));
      b.set(0.5, 0.1);
      addBox(b, 0, y + 0.1, -0.45, 0.24, 0.02, 0.1, 0, BLACK); // hood
    }
    b.set(0.4, 0.1);
    addBox(b, 0, 1.0, -0.1, 0.13, 0.26, 0.11, 0, C('#e8c21b')); // push-button box
  },
  rock(b) {
    b.set(0.95, 0);
    addBox(b, 0, 0, 0, 1.2, 0.7, 0.9, 0.3, C('#8c8a83'));
    addBox(b, 0.2, 0.5, 0.1, 0.7, 0.4, 0.6, 0.9, C('#96948c'));
  },
  sign(b) {
    b.set(0.4, 0.7);
    lathe(b, [[0.04, 0], [0.04, 2.1], [0, 2.12]], GALV, { seg: 8 });
    b.set(0.5, 0.1);
    addBox(b, 0, 1.5, -0.06, 1.2, 0.5, 0.04, 0, C('#2f6b3a'));
  },
};

/** Collision radius for each prop kind (0 = walk through). */
export const PROP_RADIUS = {
  lamp: 0.14, park_lamp: 0.12, bench: 0.65, bin: 0.3, bus_stop: 0.08, bus_shelter: 0.08, post_box: 0.3, phone_box: 0.6,
  bollard: 0.12, cycle_stand: 0.3, beacon: 0.08, signal: 0.1, rock: 0.7, sign: 0.08, info_board: 0.3, noticeboard: 0.3,
};
/** Props drawn with a Blender model when it's loaded (src/world/models.js). */
const MODEL_PROPS = { bench: 'park_bench', bin: 'litter_bin' };
export const PROP_KINDS = [...Object.keys(builders), 'info_board', 'noticeboard'];

/**
 * How lit the street lamps are, 0 (day) … 1 (night): set by the day/night clock
 * (src/game/DayNight.js), shared by every prop material.
 */
export const lampLight = { value: 0 };

export function propMaterial(uniforms) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uLamps = lampLight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aRM; varying vec3 vRM; varying float vPhase;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRM = aRM;
        #ifdef USE_INSTANCING
          vec2 cell = floor(vec2(instanceMatrix[3].x, instanceMatrix[3].z) / 25.0);
        #else
          vec2 cell = vec2(0.0);
        #endif
        vPhase = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uLamps; varying vec3 vRM; varying float vPhase;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float code = floor(vRM.z + 0.5);
        if (code > 0.5) {
          float on = 1.0;
          float t = mod(uTime + vPhase * 24.0, 24.0); // UK sequence: green, amber, red, red+amber
          if (code == 1.0) on = step(13.0, t);
          else if (code == 2.0) on = (t >= 10.0 && t < 13.0) || t >= 22.0 ? 1.0 : 0.0;
          else if (code == 3.0) on = step(t, 10.0);
          else if (code == 4.0) on = step(0.5, fract(uTime * 0.75 + vPhase));
          if (code < 4.5) {
            totalEmissiveRadiance += diffuseColor.rgb * on * 2.6;
            diffuseColor.rgb *= mix(0.1, 1.0, on);
          } else if (code > 5.5) {
            totalEmissiveRadiance += diffuseColor.rgb * mix(0.12, 4.0, uLamps); // a street lamp: on at night
          } else {
            totalEmissiveRadiance += diffuseColor.rgb * 0.12;
          }
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'props-v3';
  return mat;
}

// Writes depth so ambient occlusion (N8AO, transparency mode off) reads the pane, not what's behind it.
export const glassMaterial = () => new THREE.MeshPhysicalMaterial({
  color: '#dfeef0', roughness: 0.05, metalness: 0, transparent: true, opacity: 0.28, depthWrite: true, envMapIntensity: 1.2, side: THREE.DoubleSide,
});

/**
 * Creates instanced meshes for every prop.
 * @param {{kind:string,x:number,z:number,rot:number,title?:string}[]} list
 */
export function buildProps(list, { atlas, uniforms }) {
  const meshes = [];
  const colliders = [];
  const body = propMaterial(uniforms);
  const glass = glassMaterial();
  const faceMat = atlas.useIn(new THREE.MeshStandardMaterial({ roughness: 0.4 }));

  const byKind = new Map();
  const boards = [];
  for (const p of list) {
    if (p.kind === 'info_board' || p.kind === 'noticeboard') { boards.push(p); continue; }
    if (!builders[p.kind]) continue;
    const model = MODEL_PROPS[p.kind] && models.get(MODEL_PROPS[p.kind]);
    if (model) { // drawn as an instance of the Blender model; collision as for the built-in prop
      model.place(p.x, p.z, p.rot || 0);
      if (PROP_RADIUS[p.kind]) colliders.push({ x: p.x, z: p.z, r: PROP_RADIUS[p.kind] });
      continue;
    }
    if (!byKind.has(p.kind)) byKind.set(p.kind, []);
    byKind.get(p.kind).push(p);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  for (const [kind, items] of byKind) {
    const b = new PB(), g = new PB(), f = new MeshBuilder();
    builders[kind](b, g, f, atlas);
    const parts = [[b, body, true], [g, glass, false], [f, faceMat, true]];
    for (const [mb, mat, shadow] of parts) {
      if (mb.empty) continue;
      const mesh = new THREE.InstancedMesh(mb.build(), mat, items.length);
      items.forEach((p, i) => {
        q.setFromAxisAngle(up, p.rot || 0);
        m.compose(pos.set(p.x, 0, p.z), q, one);
        mesh.setMatrixAt(i, m);
      });
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      mesh.name = `props-${kind}`;
      meshes.push(mesh);
    }
    if (PROP_RADIUS[kind]) for (const p of items) colliders.push({ x: p.x, z: p.z, r: PROP_RADIUS[kind] });
  }

  // Notice / information boards: each has its own text, so they're one merged mesh.
  if (boards.length) {
    const b = new PB(), f = new MeshBuilder();
    for (const p of boards) {
      const rect = atlas.board(p.title || 'Notice board', p.kind === 'info_board' ? '#1f3d2a' : '#20304a');
      const c = Math.cos(p.rot || 0), s = Math.sin(p.rot || 0);
      const T = (lx, y, lz) => [p.x + lx * c + lz * s, y, p.z - lx * s + lz * c];
      const W = 1.2, y0 = 0.85, y1 = y0 + W / (rect?.aspect || 1.5);
      b.set(0.75, 0);
      const wood = C('#5a4430');
      for (const sx of [-0.66, 0.66]) {
        const [x, , z] = T(sx, 0, 0);
        addBox(b, x, 0, z, 0.09, y1 + 0.25, 0.09, p.rot || 0, wood);
      }
      const [cx, , cz] = T(0, 0, 0.02);
      addBox(b, cx, y0 - 0.06, cz, W + 0.16, y1 - y0 + 0.12, 0.05, p.rot || 0, wood);
      const [rx, , rz] = T(0, 0, 0);
      addBox(b, rx, y1 + 0.12, rz, W + 0.4, 0.05, 0.4, p.rot || 0, C('#3d2f22'));
      if (rect) {
        const L = T(W / 2, 0, -0.012), R = T(-W / 2, 0, -0.012); // seen from the front, local +x is on the left
        f.quadToward([-s, 0, -c],
          [L[0], y0, L[2], rect.u0, rect.v0], [R[0], y0, R[2], rect.u1, rect.v0],
          [R[0], y1, R[2], rect.u1, rect.v1], [L[0], y1, L[2], rect.u0, rect.v1]);
      }
      colliders.push({ x: p.x, z: p.z, r: 0.3 });
    }
    for (const [mb, mat] of [[b, body], [f, faceMat]]) {
      if (mb.empty) continue;
      const mesh = new THREE.Mesh(mb.build(), mat);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.name = 'boards';
      meshes.push(mesh);
    }
  }
  return { meshes, colliders };
}

/** Railings, brick walls and hedges along mapped barriers. */
export function buildBarriers(barriers, { textures, hedgeMesh }) {
  const meshes = [];
  const rail = new MeshBuilder(), weld = new MeshBuilder(), posts = new PB(), wall = new MeshBuilder(), core = new PB();
  const postCol = C('#2a3a2e');
  for (const b of barriers) {
    let carry = 0;
    for (let i = 0; i < b.points.length - 1; i++) {
      const [ax, az] = b.points[i], [bx, bz] = b.points[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.05) continue;
      const dx = (bx - ax) / len, dz = (bz - az) / len, nx = dz, nz = -dx;
      const rot = Math.atan2(-dz, dx);
      if (b.kind === 'fence') {
        // bow-top railing by default; "mesh" is the tall dark-green weldmesh round the park edge
        const H = b.h || (b.style === 'mesh' ? 1.8 : 1.25);
        const u0 = carry / 2.4, u1 = (carry + len) / 2.4;
        (b.style === 'mesh' ? weld : rail).quad([ax, 0.03, az, u0, 0], [bx, 0.03, bz, u1, 0], [bx, H, bz, u1, 1], [ax, H, az, u0, 1]);
        posts.set(0.55, 0.3);
        for (let t = (2.4 - (carry % 2.4)) % 2.4; t <= len; t += 2.4) {
          addBox(posts, ax + dx * t, 0, az + dz * t, 0.07, H + 0.08, 0.07, rot, postCol);
        }
        carry += len;
      } else if (b.kind === 'hedge') {
        core.set(0.95, 0);
        addBox(core, (ax + bx) / 2, 0, (az + bz) / 2, len + 0.1, (b.h || 1.15) - 0.05, 0.5, rot, C('#1b2b13'));
      } else {
        // brick garden / boundary wall with a coping
        const H = b.kind === 'wall' ? 1.05 : 0.9, T = 0.23;
        const u0 = carry / 1.25, u1 = (carry + len) / 1.25;
        for (const s of [1, -1]) {
          const ox = nx * T / 2 * s, oz = nz * T / 2 * s;
          wall.quadToward([nx * s, 0, nz * s],
            [ax + ox, 0, az + oz, u0, 0], [bx + ox, 0, bz + oz, u1, 0], [bx + ox, H, bz + oz, u1, H / 1.25], [ax + ox, H, az + oz, u0, H / 1.25]);
        }
        posts.set(0.85, 0);
        addBox(posts, (ax + bx) / 2, H, (az + bz) / 2, len + 0.02, 0.07, T + 0.07, rot, C('#a39f96'));
        carry += len;
      }
    }
  }
  if (!rail.empty) {
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#2a3a2e';
    // bow-top style railings: two rails, close-spaced bars with hooped tops
    ctx.fillRect(0, 10, 256, 6);
    ctx.fillRect(0, 112, 256, 6);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#2a3a2e';
    for (let x = 0; x < 256; x += 16) {
      ctx.fillRect(x + 6, 10, 4, 118);
      ctx.beginPath();
      ctx.arc(x + 16, 14, 8, Math.PI, 0);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const mesh = new THREE.Mesh(rail.build(), new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.3 }));
    mesh.material.userData.a2c = 'wire'; // see src/core/alphaCoverage.js
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'railings';
    meshes.push(mesh);
  }
  if (!weld.empty) {
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#26382c';
    for (let x = 0; x < 256; x += 8) ctx.fillRect(x, 0, 2, 256); // close vertical wires
    for (let y = 0; y < 256; y += 32) ctx.fillRect(0, y, 256, 2);
    ctx.fillRect(0, 0, 256, 5); ctx.fillRect(0, 251, 256, 5);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const mesh = new THREE.Mesh(weld.build(), new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.25 }));
    mesh.material.userData.a2c = 'wire'; // see src/core/alphaCoverage.js
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = 'weldmesh';
    meshes.push(mesh);
  }
  if (!wall.empty) {
    const mesh = new THREE.Mesh(wall.build(), new THREE.MeshStandardMaterial({
      map: textures.get('brick'), normalMap: textures.get('brick', 'nor'), roughnessMap: textures.get('brick', 'rough'), color: '#e2d3c8',
    }));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = 'walls';
    meshes.push(mesh);
  }
  const plain = propMaterial({ uTime: { value: 0 } });
  for (const [mb, name] of [[posts, 'barrier-trim'], [core, 'hedge-core']]) {
    if (mb.empty) continue;
    const mesh = new THREE.Mesh(mb.build(), plain);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = name;
    meshes.push(mesh);
  }
  if (hedgeMesh) meshes.push(hedgeMesh);
  return meshes;
}
