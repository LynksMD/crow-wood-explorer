import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Shep's tent, the one that lives in his van's boot: a four-berth inflatable tunnel tent (blue
 * flysheet, a navy skirt, lime reflective piping, three air beams, guy lines out to pegs), with
 * the door rolled up at the front, plus the folding camp table and blue camping chair he puts out
 * beside it. Built from code (no maker's logo), door towards -z, base on y = 0.
 *
 * TENT.half / TENT.front / TENT.back: its footprint, for collision and "are you inside" checks.
 */

export const TENT = { half: 1.3, front: -2.0, back: 1.9, door: 0.62 };

// along the tent (z): the three air beams' positions and heights, and where the fabric meets the ground
const BEAMS = [{ z: -1.35, h: 1.72 }, { z: 0.05, h: 1.88 }, { z: 1.3, h: 1.6 }];

/** Height of the ridge at z (smooth slopes at both ends, a little sag between the beams). */
function ridge(z) {
  const [a, b, c] = BEAMS;
  if (z <= a.z) {
    const t = clamp01((z - TENT.front) / (a.z - TENT.front));
    return a.h * Math.sin(t * Math.PI / 2) ** 0.8;
  }
  if (z >= c.z) {
    const t = clamp01((TENT.back - z) / (TENT.back - c.z));
    return c.h * Math.sin(t * Math.PI / 2) ** 0.8;
  }
  const [p, q] = z < b.z ? [a, b] : [b, c];
  const t = (z - p.z) / (q.z - p.z);
  return p.h + (q.h - p.h) * t - Math.sin(t * Math.PI) * 0.06;
}

/** Half-width of the tent at z (a little narrower at the ends) and at height fraction v (0 floor … 1 ridge). */
function cross(z, u) {
  // u from -1 (left foot) to 1 (right foot): a rounded arch
  const w = TENT.half * (0.92 + 0.08 * Math.min(1, ridge(z) / 1.6));
  const a = u * Math.PI / 2;
  return { x: Math.sin(a) * w, y: Math.cos(a) ** 0.75 * ridge(z) };
}

const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);

/** The flysheet: a grid over (z, u). */
function flyGeometry() {
  const NZ = 48, NU = 28, pos = [], idx = [];
  for (let i = 0; i <= NZ; i++) {
    const z = TENT.front + (TENT.back - TENT.front) * (i / NZ);
    for (let j = 0; j <= NU; j++) {
      const { x, y } = cross(z, -1 + 2 * (j / NU));
      pos.push(x, y, z);
    }
  }
  for (let i = 0; i < NZ; i++) {
    for (let j = 0; j < NU; j++) {
      const a = i * (NU + 1) + j, b = a + NU + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * The fabric's look, from the tent's own coordinates: blue above, navy skirt, lime piping, the
 * open door (dark inside, the rolled-up door along its top) and grey mesh windows on the sides.
 */
function flyMaterial() {
  const mat = new THREE.MeshStandardMaterial({ color: '#2c50c0', roughness: 0.78, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTentPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTentPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vTentPos;
        float tb(float v, float a, float b) { float w = max(fwidth(v), 1e-4); return smoothstep(a - w, a + w, v) * (1.0 - smoothstep(b - w, b + w, v)); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 p = vTentPos;
        vec3 navy = vec3(0.07, 0.11, 0.30), lime = vec3(0.70, 0.92, 0.18), mesh = vec3(0.30, 0.36, 0.46), dark = vec3(0.02, 0.025, 0.04);
        float side = step(0.75, abs(p.x));
        diffuseColor.rgb = mix(diffuseColor.rgb, navy, 1.0 - step(0.42, p.y));
        diffuseColor.rgb = mix(diffuseColor.rgb, lime, tb(p.y, 0.42, 0.47));
        // a darker panel down the middle of the roof, between lime seams
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.72, tb(abs(p.x), 0.0, 0.42) * step(1.0, p.y));
        diffuseColor.rgb = mix(diffuseColor.rgb, lime, tb(abs(p.x), 0.42, 0.45) * step(1.0, p.y));
        // windows: the porch sides and the bedroom sides
        float win = side * tb(p.y, 0.72, 1.28) * (tb(p.z, -1.15, -0.25) + tb(p.z, 0.45, 1.15));
        diffuseColor.rgb = mix(diffuseColor.rgb, mesh, win);
        // the door, rolled up: an arch-topped opening at the front
        float door = (1.0 - step(-1.1, p.z)) * (1.0 - step(${TENT.door.toFixed(2)}, abs(p.x))) * (1.0 - step(1.45 - p.x * p.x * 0.9, p.y));
        diffuseColor.rgb = mix(diffuseColor.rgb, dark, door);
        diffuseColor.rgb = mix(diffuseColor.rgb, lime, (1.0 - step(-1.1, p.z)) * tb(abs(p.x), ${TENT.door.toFixed(2)}, ${(TENT.door + 0.03).toFixed(2)}) * (1.0 - step(1.45, p.y)));`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.35, win);`);
  };
  mat.customProgramCacheKey = () => 'shep-tent-fly';
  return mat;
}

const stdUv = (g) => {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal') n.deleteAttribute(k);
  return n;
};

/** Builds the pitched tent group, with its table and chair on its left (camp -1) or right (1). */
export function buildTent(camp = -1) {
  const group = new THREE.Group();
  group.name = 'shep-tent';
  const mats = {
    fly: flyMaterial(),
    beam: new THREE.MeshStandardMaterial({ color: '#1a2a6e', roughness: 0.6 }),
    floor: new THREE.MeshStandardMaterial({ color: '#2a2c31', roughness: 0.9 }),
    line: new THREE.LineBasicMaterial({ color: '#c8ec3c' }),
    peg: new THREE.MeshStandardMaterial({ color: '#8c9196', roughness: 0.4, metalness: 0.8 }),
    table: new THREE.MeshStandardMaterial({ color: '#f1f1ee', roughness: 0.5 }),
    frame: new THREE.MeshStandardMaterial({ color: '#c2c6ca', roughness: 0.35, metalness: 0.8 }),
    chair: new THREE.MeshStandardMaterial({ color: '#2a7fd6', roughness: 0.7, side: THREE.DoubleSide }),
    chairFrame: new THREE.MeshStandardMaterial({ color: '#2d3a4e', roughness: 0.5, metalness: 0.5 }),
    mat: new THREE.MeshStandardMaterial({ color: '#d7dbe0', roughness: 0.8 }),
  };

  const fly = new THREE.Mesh(flyGeometry(), mats.fly);
  fly.castShadow = true;
  fly.receiveShadow = true;
  fly.name = 'shep-tent-fly';
  group.add(fly);

  // air beams: fat tubes along three arches, just proud of the fabric
  const beams = [];
  for (const b of BEAMS) {
    const pts = [];
    for (let j = 0; j <= 24; j++) {
      const { x, y } = cross(b.z, -1 + 2 * (j / 24));
      pts.push(new THREE.Vector3(x * 1.02, y + 0.02, b.z));
    }
    beams.push(stdUv(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.065, 8, false)));
  }
  const beamMesh = new THREE.Mesh(mergeGeometries(beams), mats.beam);
  beamMesh.castShadow = true;
  group.add(beamMesh);

  // the rolled-up door along the top of the doorway; groundsheet and a sleeping mat inside
  const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, TENT.door * 2, 12), mats.beam);
  roll.rotation.z = Math.PI / 2;
  roll.position.set(0, 1.43, TENT.front + (BEAMS[0].z - TENT.front) * 0.72);
  group.add(roll);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(TENT.half * 1.9, TENT.back - TENT.front - 0.3), mats.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0.015, (TENT.back + TENT.front) / 2);
  floor.receiveShadow = true;
  group.add(floor);
  const bed = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 1.9), mats.mat);
  bed.position.set(0, 0.07, 0.75);
  bed.receiveShadow = true;
  group.add(bed);

  // guy lines out to pegs: off each beam's shoulders and from the ends
  const lines = [], pegs = [];
  const guy = (from, to) => {
    lines.push(from.x, from.y, from.z, to.x, to.y, to.z);
    pegs.push(to);
  };
  for (const b of BEAMS) {
    for (const s of [-1, 1]) {
      const { x, y } = cross(b.z, s * 0.55);
      guy(new THREE.Vector3(x, y, b.z), new THREE.Vector3(s * (TENT.half + 1.25), 0.02, b.z));
    }
  }
  for (const s of [-1, 1]) {
    guy(new THREE.Vector3(s * 0.5, ridge(BEAMS[0].z) * 0.9, BEAMS[0].z), new THREE.Vector3(s * 1.1, 0.02, TENT.front - 0.9));
    guy(new THREE.Vector3(s * 0.5, ridge(BEAMS[2].z) * 0.9, BEAMS[2].z), new THREE.Vector3(s * 1.1, 0.02, TENT.back + 0.9));
  }
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  group.add(new THREE.LineSegments(lineGeo, mats.line));
  const pegGeo = new THREE.CylinderGeometry(0.012, 0.006, 0.12, 5);
  const pegMesh = new THREE.InstancedMesh(pegGeo, mats.peg, pegs.length);
  const m = new THREE.Matrix4();
  pegs.forEach((p, i) => pegMesh.setMatrixAt(i, m.makeTranslation(p.x, 0.04, p.z)));
  group.add(pegMesh);

  // the folding table and the camp chair, out front to one side
  const kit = new THREE.Group();
  kit.position.set(camp * (TENT.half + 0.9), 0, TENT.front - 0.2);
  kit.rotation.y = -camp * 0.35;
  kit.scale.x = -camp; // (mirrored to the right)
  kit.add(table(mats), chair(mats));
  group.add(kit);

  group.userData.dispose = () => {
    group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    for (const mm of Object.values(mats)) mm.dispose();
  };
  return group;
}

function table(mats) {
  const g = new THREE.Group();
  const top = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.03, 0.6), mats.table);
  top.position.y = 0.7;
  top.castShadow = true;
  g.add(top);
  const parts = [];
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) {
      // X legs at each end
      const leg = new THREE.CylinderGeometry(0.012, 0.012, 0.82, 6);
      leg.rotateX(t * 0.55);
      leg.translate(s * 0.4, 0.35, 0);
      parts.push(stdUv(leg));
    }
    const bar = new THREE.CylinderGeometry(0.01, 0.01, 0.56, 6);
    bar.rotateX(Math.PI / 2);
    bar.translate(s * 0.4, 0.68, 0);
    parts.push(stdUv(bar));
  }
  const legs = new THREE.Mesh(mergeGeometries(parts), mats.frame);
  legs.castShadow = true;
  g.add(legs);
  return g;
}

function chair(mats) {
  const g = new THREE.Group();
  g.position.set(-0.15, 0, 0.75);
  g.rotation.y = -0.9;
  const parts = [];
  const tube = (a, b, r = 0.011) => {
    const d = new THREE.Vector3().subVectors(b, a);
    const c = new THREE.CylinderGeometry(r, r, d.length(), 6);
    c.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
    c.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    parts.push(stdUv(c));
  };
  const v = (x, y, z) => new THREE.Vector3(x, y, z);
  // crossed legs (front and back), side frames, arm rests
  tube(v(-0.26, 0, -0.24), v(0.26, 0.44, -0.24)); tube(v(0.26, 0, -0.24), v(-0.26, 0.44, -0.24));
  tube(v(-0.26, 0, 0.22), v(0.26, 0.44, 0.22)); tube(v(0.26, 0, 0.22), v(-0.26, 0.44, 0.22));
  for (const s of [-1, 1]) {
    tube(v(s * 0.26, 0, -0.24), v(s * 0.26, 0.62, -0.24));
    tube(v(s * 0.26, 0, 0.22), v(s * 0.26, 0.88, 0.3));
    tube(v(s * 0.26, 0.62, -0.24), v(s * 0.26, 0.62, 0.2), 0.016);
  }
  const frame = new THREE.Mesh(mergeGeometries(parts), mats.chairFrame);
  frame.castShadow = true;
  g.add(frame);
  // the fabric: a sagging seat, the back, and an arm sling each side
  const seat = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.46, 4, 4), mats.chair);
  const sp = seat.geometry.attributes.position;
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i), y = sp.getY(i);
    sp.setZ(i, -0.05 * (1 - (2 * x / 0.52) ** 2) * (1 - (2 * y / 0.46) ** 2));
  }
  seat.geometry.computeVertexNormals();
  seat.rotation.x = -Math.PI / 2;
  seat.position.set(0, 0.45, -0.01);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.46), mats.chair);
  back.position.set(0, 0.68, 0.27);
  back.rotation.x = -0.18;
  seat.castShadow = back.castShadow = true;
  g.add(seat, back);
  for (const s of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.16), mats.chair);
    arm.rotation.y = Math.PI / 2;
    arm.position.set(s * 0.26, 0.54, -0.02);
    g.add(arm);
  }
  return g;
}
