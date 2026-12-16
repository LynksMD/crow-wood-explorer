import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Shep's van: a red people-carrier van (the shape of a mid-size Mercedes MPV) with twin white
 * racing stripes over the bonnet, roof and tailgate, black alloys, roof rails and tinted glass.
 * Built from code, facing -z (like every car here), its base on y = 0, 4.9 m × 1.98 m (the
 * game's van handling with its own size: SHEP_VAN_TYPE in ShepVan.js).
 *
 * The body is the van's side profile extruded across its width with rounded (bevelled) edges and
 * the wheel arches cut out; the stripes and the black arch liners are drawn in the paint shader
 * (from the body's own coordinates), so the stripes run unbroken over every curve.
 *
 * The plate is Shep's real registration (he said it's fine to use). The badge stays a plain
 * round one (no maker's logo).
 */

export const VAN = {
  length: 4.9, // bumper to bumper, as built (after `k`)
  width: 1.98,
  half: 0.96, // half the body's width (the flat sides)
  k: 0.935, // the model's drawn 5.24 m long below and squeezed to 4.9 m (a compact one, like Shep's)
  wheelbase: 3.18, // (rearAxle − frontAxle) · k
  frontAxle: -1.72, // (model units, before k)
  rearAxle: 1.68,
  wheelR: 0.33,
  roof: 1.92,
  rearZ: 2.62, // the tailgate's face
};

const PAINT = '#7c0c14'; // metallic cherry red (dark: the game's light is bright, and lighter reads pink)
const STRIPE = '#eef0ee';
const PLATE_TEXT = 'WA69 SMV'; // Shep's own reg, with his permission

const BEVEL_T = 0.09; // round-over across the width (sides → roof, bonnet, front, back)
const BEVEL_S = 0.06; // …and how far it pushes the outline out

/* ------------------------------------------------------------------ profile */

/** The side profile (z, y) inside the bevel, front bottom first, going round over the roof. */
function profile() {
  const { frontAxle: zf, rearAxle: zr } = VAN;
  const archR = 0.48, archY = 0.33, bottom = 0.30;
  const arch = (zc) => {
    const a = Math.asin((bottom - archY) / archR); // (negative: just under the axle line)
    const out = [];
    for (let i = 0; i <= 14; i++) {
      const t = Math.PI - a + (2 * a - Math.PI) * (i / 14); // π−a → a, over the top
      out.push({ z: zc + archR * Math.cos(t), y: archY + archR * Math.sin(t), r: 0 });
    }
    return out;
  };
  // r: how much that corner is rounded off (m)
  return [
    { z: -2.46, y: bottom, r: 0.06 },
    ...arch(zf),
    ...arch(zr),
    { z: 2.47, y: bottom, r: 0.06 },
    { z: 2.54, y: 0.40, r: 0.06 },
    { z: 2.57, y: 0.60, r: 0.04 }, // rear bumper's top lip
    { z: 2.52, y: 0.66, r: 0.03 },
    { z: 2.53, y: 1.62, r: 0.2 },
    { z: 2.43, y: 1.86, r: 0.16 },
    { z: -0.62, y: 1.86, r: 0.3 }, // roof
    { z: -0.86, y: 1.76, r: 0.12 }, // top of the windscreen
    { z: -1.55, y: 1.08, r: 0.1 }, // windscreen base / back of the bonnet
    { z: -2.25, y: 0.94, r: 0.22 }, // bonnet front
    { z: -2.52, y: 0.80, r: 0.12 },
    { z: -2.56, y: 0.48, r: 0.1 },
    { z: -2.52, y: 0.34, r: 0.05 },
  ];
}

/** Rounds each corner with a quadratic curve. */
function rounded(pts) {
  const out = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    if (!p.r) { out.push(new THREE.Vector2(p.z, p.y)); continue; }
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const la = Math.hypot(a.z - p.z, a.y - p.y), lb = Math.hypot(b.z - p.z, b.y - p.y);
    const ta = Math.min(p.r / la, 0.45), tb = Math.min(p.r / lb, 0.45);
    const s = new THREE.Vector2(p.z + (a.z - p.z) * ta, p.y + (a.y - p.y) * ta);
    const e = new THREE.Vector2(p.z + (b.z - p.z) * tb, p.y + (b.y - p.y) * tb);
    const c = new THREE.Vector2(p.z, p.y);
    const segs = 6;
    for (let k = 0; k <= segs; k++) {
      const t = k / segs, u = 1 - t;
      out.push(new THREE.Vector2(u * u * s.x + 2 * u * t * c.x + t * t * e.x, u * u * s.y + 2 * u * t * c.y + t * t * e.y));
    }
  }
  return out;
}

/** The painted shell: the profile extruded across the van, smooth over the bevels, flat on the sides. */
function bodyGeometry() {
  const shape = new THREE.Shape(rounded(profile()));
  const depth = VAN.half * 2 - BEVEL_T * 2;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelThickness: BEVEL_T, bevelSize: BEVEL_S, bevelSegments: 5, curveSegments: 6, steps: 1,
  });
  // shape (x, y) = (z, y) and the extrusion along +z → across the van (x)
  geo.translate(0, 0, -depth / 2);
  geo.applyMatrix4(new THREE.Matrix4().set(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1));
  // (that swap mirrors it: flip x back so the triangles face outwards)
  geo.scale(-1, 1, 1);
  // the flat sides (group 0) keep flat normals; the walls and bevels (group 1) are smoothed
  const caps = pick(geo, geo.groups[0]), walls = pick(geo, geo.groups[1]);
  caps.computeVertexNormals();
  const smooth = mergeVertices(walls, 1e-4);
  smooth.computeVertexNormals();
  return mergeGeometries([caps, smooth.toNonIndexed()]);
}

/** One draw group of a non-indexed geometry as its own geometry (position only). */
function pick(geo, group) {
  const src = geo.attributes.position.array;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(src.slice(group.start * 3, (group.start + group.count) * 3), 3));
  return g;
}

/* ---------------------------------------------------------------- materials */

/**
 * The paint: clear-coated metallic red, with the two white stripes along the middle (wherever the
 * surface faces up, forwards or backwards) and the inside of the wheel arches black.
 */
function paintMaterial() {
  const mat = new THREE.MeshPhysicalMaterial({
    color: PAINT, metalness: 0.3, roughness: 0.4, clearcoat: 0.35, clearcoatRoughness: 0.14,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uStripe = { value: new THREE.Color(STRIPE) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vVanPos; varying vec3 vVanN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvVanPos = position; vVanN = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uStripe; varying vec3 vVanPos; varying vec3 vVanN;
        float vanBand(float x, float a, float b) {
          float w = max(fwidth(x), 1e-4);
          return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x));
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float ax = abs(vVanPos.x);
        // twin stripes: 27 cm each with a 7 cm red gap down the middle, not down the sides
        float stripe = vanBand(ax, 0.035, 0.305) * (1.0 - smoothstep(0.55, 0.75, abs(normalize(vVanN).x)));
        diffuseColor.rgb = mix(diffuseColor.rgb, uStripe, stripe);
        // wheel-arch liners (the arch walls): black plastic
        float dz = min(abs(vVanPos.z - (${VAN.frontAxle.toFixed(3)})), abs(vVanPos.z - (${VAN.rearAxle.toFixed(3)})));
        float liner = step(length(vec2(dz, vVanPos.y - 0.33)), 0.445) * step(vVanPos.y, 0.9);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.018), liner);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.28, stripe);
        roughnessFactor = mix(roughnessFactor, 0.9, liner);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor *= (1.0 - stripe * 0.85) * (1.0 - liner);`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        material.clearcoat *= 1.0 - liner;`);
  };
  mat.customProgramCacheKey = () => 'shep-van-paint';
  return mat;
}

function materials() {
  return {
    paint: paintMaterial(),
    glass: new THREE.MeshPhysicalMaterial({ color: '#0b1014', metalness: 0.1, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02 }),
    black: new THREE.MeshStandardMaterial({ color: '#111214', roughness: 0.72, metalness: 0.05 }), // trim, mirrors, bumpers
    gloss: new THREE.MeshStandardMaterial({ color: '#0c0d0f', roughness: 0.25, metalness: 0.2 }), // piano-black grille, pillars
    chrome: new THREE.MeshStandardMaterial({ color: '#d9dde2', roughness: 0.12, metalness: 1 }),
    rail: new THREE.MeshStandardMaterial({ color: '#9ea4aa', roughness: 0.35, metalness: 0.85 }),
    lamp: new THREE.MeshStandardMaterial({ color: '#cfd8df', roughness: 0.08, metalness: 0.6, emissive: '#fff6e0', emissiveIntensity: 0.06 }),
    drl: new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#eaf3ff', emissiveIntensity: 0.8, roughness: 0.3 }),
    tail: new THREE.MeshStandardMaterial({ color: '#8d0f14', roughness: 0.15, metalness: 0.1, emissive: '#5a0006', emissiveIntensity: 0.35 }),
    amber: new THREE.MeshStandardMaterial({ color: '#d9861c', roughness: 0.2, metalness: 0.1 }),
    tyre: new THREE.MeshStandardMaterial({ color: '#16171a', roughness: 0.92 }),
    alloy: new THREE.MeshStandardMaterial({ color: '#2a2d31', roughness: 0.35, metalness: 0.8, side: THREE.DoubleSide }),
    housing: new THREE.MeshStandardMaterial({ color: '#a7b0ba', roughness: 0.16, metalness: 1 }), // headlight insides, behind clear glass
    disc: new THREE.MeshStandardMaterial({ color: '#6b6e72', roughness: 0.5, metalness: 0.7 }),
    boot: new THREE.MeshStandardMaterial({ color: '#16171a', roughness: 0.95 }),
    bag: new THREE.MeshStandardMaterial({ color: '#203f9e', roughness: 0.75 }),
  };
}

/* ---------------------------------------------------------------- the parts */

/** Collects pieces per material, then merges each material's pieces into one mesh. */
class Parts {
  constructor() { this.by = new Map(); }
  add(key, geo, matrix = null) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (matrix) g.applyMatrix4(matrix);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!this.by.has(key)) this.by.set(key, []);
    this.by.get(key).push(g);
    return this;
  }
  box(key, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0) {
    return this.add(key, new THREE.BoxGeometry(w, h, d), at(x, y, z, rx, ry, rz));
  }
  meshes(mats, { shadow = true } = {}) {
    const out = [];
    for (const [key, list] of this.by) {
      const mesh = new THREE.Mesh(mergeGeometries(list), mats[key]);
      mesh.name = `shep-van-${key}`;
      mesh.castShadow = shadow && key !== 'drl' && key !== 'lamp' && key !== 'glass';
      mesh.receiveShadow = true;
      out.push(mesh);
    }
    return out;
  }
}

const at = (x, y, z, rx = 0, ry = 0, rz = 0, s = null) => {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), s || new THREE.Vector3(1, 1, 1));
  return m;
};

/** A flat polygon (z, y) on the van's side at x = side·VAN.half (plus a hair), facing outwards. */
function sidePanel(pts, side, lift = 0.004) {
  const shape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ShapeGeometry(shape, 4);
  // shape (x, y) → (z, y), at the side, facing ±x
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getX(i), y = p.getY(i);
    p.setXYZ(i, side * (VAN.half + lift), y, z);
  }
  if (side > 0) g.index.array.reverse(); // (the swap mirrors it: face outwards)
  g.computeVertexNormals();
  return g;
}

/** A thin rounded-rectangle slab (w × h, d thick) centred on the origin, its face towards -z. */
function slab(w, h, d, r) {
  const s = new THREE.Shape();
  const x = w / 2, y = h / 2;
  r = Math.min(r, x, y);
  s.moveTo(-x + r, -y);
  s.lineTo(x - r, -y); s.quadraticCurveTo(x, -y, x, -y + r);
  s.lineTo(x, y - r); s.quadraticCurveTo(x, y, x - r, y);
  s.lineTo(-x + r, y); s.quadraticCurveTo(-x, y, -x, y - r);
  s.lineTo(-x, -y + r); s.quadraticCurveTo(-x, -y, -x + r, -y);
  const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 4 });
  g.translate(0, 0, -d);
  return g;
}

/** A point on the windscreen line (t 0 = base, 1 = top), pushed out to the glass surface. */
function screenPoint(t) {
  const a = { z: -1.55, y: 1.08 }, b = { z: -0.86, y: 1.76 };
  const dz = b.z - a.z, dy = b.y - a.y, l = Math.hypot(dz, dy);
  // the outward normal of the profile there (the outline is pushed out by the bevel)
  const nz = -dy / l, ny = dz / l;
  return { z: a.z + dz * t + nz * (BEVEL_S + 0.006), y: a.y + dy * t + ny * (BEVEL_S + 0.006), nz, ny, l };
}

function plateTexture(text, yellow) {
  if (typeof document === 'undefined') return null; // (node tests)
  const c = document.createElement('canvas');
  c.width = 512; c.height = 112;
  const g = c.getContext('2d');
  g.fillStyle = yellow ? '#f2c81b' : '#f4f4ee';
  g.fillRect(0, 0, 512, 112);
  g.fillStyle = '#1d3f9a'; // GB side band
  g.fillRect(0, 0, 44, 112);
  g.fillStyle = '#f2d23a';
  g.font = 'bold 22px sans-serif';
  g.textAlign = 'center';
  g.fillText('UK', 22, 92);
  g.fillStyle = '#111';
  g.font = 'bold 82px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
  g.textBaseline = 'middle';
  g.fillText(text, 278, 60, 440);
  g.strokeStyle = '#222';
  g.lineWidth = 3;
  g.strokeRect(2, 2, 508, 108);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/* -------------------------------------------------------------------- wheel */

/** One wheel at the origin, axle along x, its face towards +x: tyre, black five-spoke alloy, disc. */
function wheelGroup(mats, geos) {
  const g = new THREE.Group();
  for (const [geo, mat] of geos) {
    const m = new THREE.Mesh(geo, mats[mat]);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

function wheelGeometries() {
  const R = VAN.wheelR, W = 0.225, rim = 0.225;
  // tyre: a lathe of its cross-section (rounded shoulders) around the axle
  const sec = [];
  const n = 10;
  sec.push(new THREE.Vector2(rim - 0.01, -W / 2 + 0.02));
  for (let i = 0; i <= n; i++) {
    const a = -Math.PI / 2 + (i / n) * Math.PI;
    sec.push(new THREE.Vector2(R - 0.04 + Math.cos(a) * 0.04, Math.sin(a) * (W / 2 - 0.005) * (i === 0 || i === n ? 1 : 1)));
  }
  sec.push(new THREE.Vector2(rim - 0.01, W / 2 - 0.02));
  const tyre = new THREE.LatheGeometry(sec, 28);
  tyre.rotateZ(-Math.PI / 2); // lathe axis y → x
  // alloy: dished barrel, five twin spokes, centre cap
  const parts = [];
  const barrel = new THREE.CylinderGeometry(rim, rim, W - 0.03, 28, 1, true);
  barrel.rotateZ(Math.PI / 2);
  parts.push(barrel);
  const lip = new THREE.TorusGeometry(rim - 0.006, 0.012, 6, 32);
  lip.rotateY(Math.PI / 2); lip.translate(W / 2 - 0.02, 0, 0);
  parts.push(lip);
  const face = new THREE.CylinderGeometry(0.06, 0.07, 0.05, 16);
  face.rotateZ(Math.PI / 2); face.translate(W / 2 - 0.05, 0, 0);
  parts.push(face);
  for (let i = 0; i < 5; i++) {
    for (const off of [-0.11, 0.11]) {
      const s = new THREE.BoxGeometry(0.03, rim - 0.06, 0.03);
      s.translate(0, (rim - 0.06) / 2 + 0.05, 0);
      s.rotateX(off + (i / 5) * Math.PI * 2);
      s.translate(W / 2 - 0.045, 0, 0);
      parts.push(s);
    }
  }
  const alloy = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)).map(stripUv));
  const disc = new THREE.CylinderGeometry(rim - 0.04, rim - 0.04, 0.025, 24);
  disc.rotateZ(Math.PI / 2); disc.translate(-0.02, 0, 0);
  const cap = new THREE.CylinderGeometry(0.035, 0.035, 0.012, 16);
  cap.rotateZ(Math.PI / 2); cap.translate(W / 2 - 0.02, 0, 0);
  return [[tyre, 'tyre'], [alloy, 'alloy'], [disc, 'disc'], [cap, 'chrome']];
}

const stripUv = (g) => { g.deleteAttribute('uv'); return g; };

/* -------------------------------------------------------------- the whole van */

/**
 * Builds a fresh van. Returns:
 *   object    the body, glass and trim (goes in the Vehicle's chassis, so it leans)
 *   wheels    four wheel groups (front left, front right, rear left, rear right), positioned by the Vehicle
 *   wheelPos  [x, y, z] of each wheel's hub
 *   lights    geometry over the tail lights for the brake / reversing glow (carFx materials)
 *   tailgate  { pivot, open(t) } the boot lid, hinged at the roof
 *   bag       the tent bag in the boot (hidden while the tent's out)
 *   headlights / drl  materials to brighten at night
 */
export function buildShepVan() {
  const mats = materials();
  const P = new Parts();
  const H = VAN.half;

  // --- shell
  P.add('paint', bodyGeometry());

  // --- glass: windscreen, side windows, the rear screen goes on the tailgate
  {
    const t0 = 0.12, t1 = 0.86, w0 = H - 0.1, w1 = H - 0.17;
    const a = screenPoint(t0), b = screenPoint(t1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([
      -w0, a.y, a.z, -w1, b.y, b.z, w0, a.y, a.z,
      -w1, b.y, b.z, w1, b.y, b.z, w0, a.y, a.z,
    ], 3));
    g.computeVertexNormals();
    P.add('glass', g);
    // wiper arms, parked along the base
    for (const [x, len] of [[0.28, 0.62], [-0.38, 0.56]]) {
      const p = screenPoint(0.06);
      P.box('black', x - len / 2 + 0.05, p.y + 0.012, p.z + 0.01, len, 0.012, 0.018, 0, 0, 0.02);
    }
  }
  for (const s of [-1, 1]) {
    // one long band of tinted glass from the A-pillar to the back, then black pillars over it
    P.add('glass', sidePanel([
      [-1.42, 1.15], [-0.62, 1.15], [2.28, 1.15], [2.36, 1.2], [2.38, 1.68], [2.3, 1.75], [-0.78, 1.75], [-0.9, 1.68],
    ], s));
    for (const [z0, z1] of [[-0.56, -0.44], [0.86, 0.95], [1.92, 1.99]]) {
      P.add('gloss', sidePanel([[z0, 1.13], [z1, 1.13], [z1, 1.77], [z0, 1.77]], s, 0.007));
    }
    // window surround: thin black edges top and bottom
    P.add('black', sidePanel([[-1.42, 1.13], [2.3, 1.13], [2.3, 1.155], [-1.42, 1.155]], s, 0.007));
    P.add('black', sidePanel([[-0.78, 1.745], [2.3, 1.745], [2.3, 1.77], [-0.84, 1.77]], s, 0.007));
    // door shut lines: front door, sliding door, its track under the rear windows
    const seam = (pts) => P.add('gloss', sidePanel(pts, s, 0.002));
    seam([[-1.36, 0.5], [-1.345, 0.5], [-1.43, 1.13], [-1.445, 1.13]]); // front edge of the front door (A-pillar)
    seam([[-0.49, 0.34], [-0.48, 0.34], [-0.48, 1.13], [-0.49, 1.13]]); // front door / sliding door
    seam([[0.9, 0.34], [0.91, 0.34], [0.91, 1.13], [0.9, 1.13]]); // back of the sliding door
    seam([[-1.33, 0.34], [-0.49, 0.34], [-0.49, 0.35], [-1.33, 0.35]]);
    seam([[0.91, 1.075], [2.42, 1.075], [2.42, 1.09], [0.91, 1.09]]); // sliding-door track
    // door handles
    P.box('black', s * (H + 0.012), 1.01, -0.66, 0.025, 0.04, 0.2);
    P.box('black', s * (H + 0.012), 1.01, 0.7, 0.025, 0.04, 0.2);
    // mirrors: stalk + housing + glass
    P.box('black', s * (H + 0.04), 1.16, -1.32, 0.1, 0.05, 0.12);
    P.add('black', slab(0.2, 0.16, 0.12, 0.05), at(s * (H + 0.12), 1.22, -1.28, 0, s * 0.15, 0));
    P.add('chrome', new THREE.PlaneGeometry(0.17, 0.13), at(s * (H + 0.12), 1.22, -1.278, 0, s * 0.15, 0));
    P.box('amber', s * (H + 0.12), 1.17, -1.36, 0.16, 0.02, 0.02, 0, s * 0.15, 0); // indicator strip
    // side indicator repeaters, sill
    P.box('amber', s * (H + 0.004), 0.82, -2.05, 0.01, 0.03, 0.08);
    P.box('black', s * (H + 0.01), 0.32, 0.0, 0.02, 0.06, 2.48);
  }

  // --- roof rails, on four feet each
  for (const s of [-1, 1]) {
    const x = s * 0.68;
    const rail = new THREE.CylinderGeometry(0.022, 0.022, 2.9, 10);
    rail.rotateX(Math.PI / 2);
    P.add('rail', rail, at(x, VAN.roof + 0.08, 0.86));
    for (const z of [-0.56, 0.4, 1.36, 2.28]) P.box('black', x, VAN.roof + 0.035, z, 0.06, 0.09, 0.1);
  }
  // shark-fin aerial
  P.add('black', slab(0.05, 0.07, 0.16, 0.02), at(0, VAN.roof + 0.03, 2.1));

  // --- front: grille, badge, headlights, bumper, plate
  const FZ = -2.62;
  P.add('gloss', slab(1.0, 0.31, 0.05, 0.05), at(0, 0.715, FZ + 0.03));
  P.add('chrome', ring(0.5, 0.155, 0.02), at(0, 0.715, FZ - 0.005));
  for (const y of [0.64, 0.715, 0.79]) P.box('chrome', 0, y, FZ - 0.02, 0.9, 0.018, 0.02);
  P.add('chrome', new THREE.TorusGeometry(0.075, 0.012, 8, 28), at(0, 0.715, FZ - 0.035));
  P.add('chrome', new THREE.CircleGeometry(0.03, 20), at(0, 0.715, FZ - 0.04, 0, Math.PI, 0));
  for (const s of [-1, 1]) {
    // swept headlight: dark housing, clear lens, a reflector, a strip of daytime lights under it
    const shape = new THREE.Shape([
      new THREE.Vector2(0.52, 0.64), new THREE.Vector2(0.9, 0.73), new THREE.Vector2(0.93, 0.86), new THREE.Vector2(0.55, 0.83),
    ].map((v) => new THREE.Vector2(v.x * s, v.y)));
    const lens = new THREE.ExtrudeGeometry(shape, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 2 });
    P.add('housing', lens, at(0, 0, FZ + 0.015));
    P.add('lamp', new THREE.CircleGeometry(0.055, 18), at(s * 0.8, 0.78, FZ - 0.0, 0, Math.PI, 0));
    P.add('lamp', new THREE.CircleGeometry(0.045, 18), at(s * 0.66, 0.755, FZ - 0.0, 0, Math.PI, 0));
    P.box('drl', s * 0.72, 0.685, FZ - 0.0, 0.34, 0.014, 0.01, 0, 0, s * 0.2);
    P.box('amber', s * 0.89, 0.8, FZ - 0.0, 0.05, 0.05, 0.01);
    // fog lights in the lower bumper
    P.add('black', slab(0.2, 0.09, 0.03, 0.03), at(s * 0.68, 0.42, FZ - 0.0));
    P.add('lamp', new THREE.CircleGeometry(0.035, 16), at(s * 0.68, 0.42, FZ - 0.035, 0, Math.PI, 0));
  }
  // lower intake and the plate above it
  P.add('black', slab(0.9, 0.14, 0.03, 0.05), at(0, 0.4, FZ + 0.005));
  P.box('chrome', 0, 0.4, FZ - 0.03, 0.8, 0.012, 0.01);
  P.box('black', 0, 0.28, FZ + 0.08, 1.7, 0.05, 0.08); // chin spoiler
  const frontPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.111), new THREE.MeshStandardMaterial({ map: plateTexture(PLATE_TEXT, false), color: '#ffffff', roughness: 0.4 }));
  frontPlate.position.set(0, 0.53, FZ - 0.012);
  frontPlate.rotation.y = Math.PI;
  frontPlate.name = 'shep-van-plate-front';

  // --- back: tail lights up the corners, bumper, the boot opening (behind the tailgate)
  for (const s of [-1, 1]) {
    P.add('tail', slab(0.13, 0.56, 0.04, 0.04), at(s * 0.86, 1.16, VAN.rearZ - 0.03, 0, Math.PI, 0));
    P.box('amber', s * 0.86, 1.02, VAN.rearZ + 0.013, 0.1, 0.06, 0.006);
    P.box('lamp', s * 0.86, 0.95, VAN.rearZ + 0.013, 0.1, 0.05, 0.006);
  }
  P.box('black', 0, 0.34, 2.6, 1.9, 0.12, 0.1);
  P.box('tail', 0, 0.36, 2.656, 0.22, 0.03, 0.006); // rear fog
  P.add('boot', new THREE.PlaneGeometry(1.44, 1.0), at(0, 1.16, VAN.rearZ - 0.025));
  P.box('black', 0, 0.66, VAN.rearZ - 0.03, 1.5, 0.03, 0.08); // boot sill

  const meshes = P.meshes(mats);
  const boot = meshes.find((m) => m.name === 'shep-van-boot');
  boot.visible = false; // (only while the tailgate's up: it sits just behind the lid)
  const object = new THREE.Group();
  object.name = 'shep-van';
  object.scale.z = VAN.k;
  object.add(...meshes, frontPlate);

  // --- tailgate: the panel, its glass, plate, handle and wiper, hinged at the back of the roof
  const pivot = new THREE.Group();
  const HY = 1.83, HZ = 2.53; // the hinge
  pivot.position.set(0, HY, HZ);
  const T = new Parts();
  // (rear face of the body ≈ 2.59: the lid sits on it, 2.60–2.635)
  T.add('paint', slab(1.52, 1.08, 0.035, 0.08), at(0, 1.16 - HY, 2.6 - HZ, 0, Math.PI, 0));
  T.add('glass', slab(1.32, 0.46, 0.012, 0.06), at(0, 1.42 - HY, 2.633 - HZ, 0, Math.PI, 0));
  T.box('black', 0, 1.06 - HY, 2.645 - HZ, 0.3, 0.035, 0.02); // handle
  T.box('black', 0.15, 1.25 - HY, 2.652 - HZ, 0.5, 0.012, 0.012, 0, 0, 0.1); // wiper
  T.box('tail', 0, 1.67 - HY, 2.64 - HZ, 0.3, 0.025, 0.01); // high brake light
  for (const m of T.meshes(mats)) pivot.add(m);
  const rearPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.111), new THREE.MeshStandardMaterial({ map: plateTexture(PLATE_TEXT, true), color: '#ffffff', roughness: 0.4 }));
  rearPlate.position.set(0, 0.8 - HY, 2.637 - HZ);
  rearPlate.name = 'shep-van-plate-rear';
  pivot.add(rearPlate);
  object.add(pivot);

  // the tent bag, lying in the boot
  const bag = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.75, 16), mats.bag);
  bag.rotation.z = Math.PI / 2;
  bag.position.set(0.25, 0.87, 2.58); // (half out of the boot: only shown while the tailgate's up)
  bag.castShadow = true;
  bag.visible = false;
  object.add(bag);

  // --- wheels
  const wg = wheelGeometries();
  const wheelPos = [];
  const wheels = [];
  for (const z of [VAN.frontAxle, VAN.rearAxle]) {
    for (const s of [-1, 1]) {
      wheelPos.push([s * (H - 0.12), VAN.wheelR, z * VAN.k]);
      const outer = new THREE.Group();
      const inner = wheelGroup(mats, wg);
      inner.scale.x = s; // the face outwards on both sides
      outer.add(inner);
      wheels.push(outer);
    }
  }

  return {
    object, wheels, wheelPos, lights: lightsGeometry(), bag, boot,
    tailgate: { pivot, open: (t) => { pivot.rotation.x = -1.3 * t; } },
    night: (k) => {
      mats.lamp.emissiveIntensity = 0.06 + k * 2.4;
      mats.tail.emissiveIntensity = 0.35 + k * 1.2;
      mats.drl.emissiveIntensity = 0.8 + k * 1.4;
    },
    dispose: () => {
      object.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); if (o.material.map) o.material.map.dispose(); } });
      for (const m of Object.values(mats)) m.dispose();
    },
  };
}

/** A flat stadium-shaped frame, half-width w, half-height h, `t` wide, 2 cm deep: the grille surround. */
function ring(w, h, t) {
  const outer = new THREE.Shape();
  const r = h;
  outer.absarc(w - r, 0, r, -Math.PI / 2, Math.PI / 2, false);
  outer.absarc(-w + r, 0, r, Math.PI / 2, Math.PI * 1.5, false);
  const hole = new THREE.Path();
  const ri = r - t;
  hole.absarc(w - r, 0, ri, -Math.PI / 2, Math.PI / 2, false);
  hole.absarc(-w + r, 0, ri, Math.PI / 2, Math.PI * 1.5, false);
  outer.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(outer, { depth: 0.02, bevelEnabled: false, curveSegments: 6 });
  g.translate(0, 0, -0.02);
  return g;
}

/** Quads over the tail lights (facing back, +z) for the brake / reversing lights. */
function lightsGeometry() {
  const pos = [], idx = [];
  const z = 2.634, y0 = 0.9, y1 = 1.42, w = 0.065;
  for (const sx of [-1, 1]) {
    const x = sx * 0.86, b = pos.length / 3;
    pos.push(x - w, y0, z, x + w, y0, z, x - w, y1, z, x + w, y1, z);
    idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}
