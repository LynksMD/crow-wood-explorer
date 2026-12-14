import * as THREE from 'three';
import { mulberry32 } from './geometryUtils.js';

/**
 * Trees, bushes and hedges built from bark-textured branches and alpha-tested leaf
 * cards with soft "volumetric" normals. Species mix follows what grows in a Cheshire
 * suburb and its woodland (sycamore, oak, birch, young street trees, some conifers).
 * Near trees use a detailed version; distant trees a lighter one.
 */

const LEAF_CELLS = { broad: 0, birch: 1, conifer: 2, hedge: 3 };

/** Paints a 2×2 atlas of leaf clusters. */
function makeLeafAtlas() {
  const S = 1024, C = S / 2;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d');
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  const leaf = (x, y, len, wid, ang, col) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(0, -len / 2);
    ctx.quadraticCurveTo(wid, -len * 0.1, 0, len / 2);
    ctx.quadraticCurveTo(-wid, -len * 0.1, 0, -len / 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.strokeStyle = 'rgba(20,35,10,0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, -len / 2);
    ctx.lineTo(0, len / 2);
    ctx.stroke();
    ctx.restore();
  };
  const green = (h, s, l) => `hsl(${h + (rnd() - 0.5) * 14}, ${s + (rnd() - 0.5) * 12}%, ${l + (rnd() - 0.5) * 14}%)`;

  // cell 0: broadleaf cluster (oak / sycamore) — round, dense in the middle
  const cluster = (ox, oy, count, size, h, s, l, spread = 0.42) => {
    for (let i = 0; i < count; i++) {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * C * spread;
      const x = ox + C / 2 + Math.cos(a) * r, y = oy + C / 2 + Math.sin(a) * r;
      const shade = l - (r / (C * spread)) * 6 + (y - oy - C / 2) / C * 8; // a little darker underneath
      leaf(x, y, size * (0.7 + rnd() * 0.6), size * 0.38, rnd() * Math.PI * 2, green(h, s, shade));
    }
  };
  // twigs behind the leaves
  const twigs = (ox, oy, n, col) => {
    ctx.strokeStyle = col;
    for (let i = 0; i < n; i++) {
      ctx.lineWidth = 2 + rnd() * 2;
      ctx.beginPath();
      ctx.moveTo(ox + C / 2, oy + C / 2);
      const a = rnd() * Math.PI * 2;
      ctx.lineTo(ox + C / 2 + Math.cos(a) * C * 0.38, oy + C / 2 + Math.sin(a) * C * 0.38);
      ctx.stroke();
    }
  };
  twigs(0, 0, 9, '#4a3a2a');
  cluster(0, 0, 1300, 30, 100, 44, 25);
  twigs(C, 0, 7, '#5a5048');
  cluster(C, 0, 1000, 20, 88, 46, 32, 0.4);
  // cell 2: conifer spray — needles along drooping stems
  for (let i = 0; i < 26; i++) {
    const sx = C * 0.5 + (rnd() - 0.5) * C * 0.5, sy = C + C * 0.15 + rnd() * C * 0.15;
    const ang = -Math.PI / 2 + (rnd() - 0.5) * 1.6;
    const len = C * (0.3 + rnd() * 0.35);
    for (let t = 0; t < len; t += 3) {
      const px = sx + Math.cos(ang) * t, py = sy + Math.sin(ang) * t + (t / len) ** 2 * 30;
      for (const side of [-1, 1]) {
        ctx.strokeStyle = green(130, 30, 22);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(ang + side * 1.1) * 16 * (1 - t / len * 0.5), py + Math.sin(ang + side * 1.1) * 16 * (1 - t / len * 0.5));
        ctx.stroke();
      }
    }
  }
  // cell 3: hedge / shrub — dense small leaves filling the square
  for (let i = 0; i < 2600; i++) {
    const x = C + 8 + rnd() * (C - 16), y = C + 8 + rnd() * (C - 16);
    leaf(x, y, 14 + rnd() * 10, 6, rnd() * Math.PI * 2, green(100, 40, 28));
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function cellUV(cell, u, v) {
  const cx = (cell % 2) * 0.5, cy = Math.floor(cell / 2) * 0.5;
  // canvas row 0 is the top of the texture (flipY)
  return [cx + u * 0.5, 1 - (cy + (1 - v) * 0.5)];
}

const SPECIES = {
  oak: { height: 11, trunkH: 2.8, trunkR: 0.34, crownR: 4.6, crownY: 0.55, squash: 0.8, clusters: 8, cards: 10, card: 2.6, cell: 'broad', tint: '#ffffff', bark: '#ffffff' },
  sycamore: { height: 13, trunkH: 3.4, trunkR: 0.3, crownR: 4.1, crownY: 0.6, squash: 1.0, clusters: 8, cards: 10, card: 2.4, cell: 'broad', tint: '#e8f2d8', bark: '#d8d0c6' },
  birch: { height: 11, trunkH: 4, trunkR: 0.16, crownR: 2.5, crownY: 0.62, squash: 1.45, clusters: 6, cards: 9, card: 1.8, cell: 'birch', tint: '#ffffff', bark: '#efece6', birch: true },
  young: { height: 6.5, trunkH: 2.1, trunkR: 0.11, crownR: 1.9, crownY: 0.62, squash: 1.1, clusters: 4, cards: 9, card: 1.5, cell: 'broad', tint: '#f0f7e2', bark: '#cfc6bb' },
  conifer: { height: 12, trunkH: 1.2, trunkR: 0.26, crownR: 2.6, crownY: 0.5, squash: 1, clusters: 0, cards: 0, card: 2.2, cell: 'conifer', tint: '#ffffff', bark: '#b8a896', conifer: true },
  // Lombardy poplar: tall narrow columns (the row beside the bowling green in Crow Wood Park)
  poplar: { height: 19, trunkH: 1.2, trunkR: 0.3, crownR: 1.6, crownY: 0.55, squash: 7, clusters: 14, cards: 11, card: 1.9, cell: 'broad', tint: '#d9e6c4', bark: '#c9c0b2' },
  // young lime: single straight stem, dense rounded crown (planted across the park's fields)
  lime: { height: 7.5, trunkH: 2.0, trunkR: 0.14, crownR: 2.4, crownY: 0.56, squash: 1.3, clusters: 7, cards: 10, card: 1.7, cell: 'broad', tint: '#eef7da', bark: '#bdb2a4' },
  bush: { height: 1.6, trunkH: 0, trunkR: 0, crownR: 1.2, crownY: 0.55, squash: 0.75, clusters: 3, cards: 9, card: 1.3, cell: 'hedge', tint: '#ffffff', bark: '#ffffff', bush: true },
};

/** Generates one species' geometry at a given detail level. */
function buildSpecies(name, detail, rnd) {
  const sp = SPECIES[name];
  const wood = { pos: [], nor: [], uv: [] };
  const leaves = { pos: [], nor: [], uv: [] };
  const crownC = new THREE.Vector3(0, sp.height * sp.crownY, 0);

  const tube = (a, b, r0, r1, sides) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    dir.normalize();
    const t1 = new THREE.Vector3(1, 0, 0);
    if (Math.abs(dir.x) > 0.9) t1.set(0, 0, 1);
    const t2 = new THREE.Vector3().crossVectors(dir, t1).normalize();
    t1.crossVectors(t2, dir).normalize();
    for (let i = 0; i < sides; i++) {
      const a1 = (i / sides) * Math.PI * 2, a2 = ((i + 1) / sides) * Math.PI * 2;
      const n1 = t1.clone().multiplyScalar(Math.cos(a1)).addScaledVector(t2, Math.sin(a1));
      const n2 = t1.clone().multiplyScalar(Math.cos(a2)).addScaledVector(t2, Math.sin(a2));
      const v = [
        [a.clone().addScaledVector(n1, r0), n1, (i / sides) * r0 * 6, 0],
        [a.clone().addScaledVector(n2, r0), n2, ((i + 1) / sides) * r0 * 6, 0],
        [b.clone().addScaledVector(n2, r1), n2, ((i + 1) / sides) * r0 * 6, len],
        [b.clone().addScaledVector(n1, r1), n1, (i / sides) * r0 * 6, len],
      ];
      for (const k of [0, 1, 2, 0, 2, 3]) {
        wood.pos.push(v[k][0].x, v[k][0].y, v[k][0].z);
        wood.nor.push(v[k][1].x, v[k][1].y, v[k][1].z);
        wood.uv.push(v[k][2], v[k][3]);
      }
    }
  };

  const card = (c, size, cellName, normalFrom) => {
    const n = new THREE.Vector3(rnd() - 0.5, rnd() - 0.3, rnd() - 0.5).normalize();
    const t1 = new THREE.Vector3(0, 1, 0).cross(n);
    if (t1.lengthSq() < 1e-3) t1.set(1, 0, 0);
    t1.normalize();
    const t2 = new THREE.Vector3().crossVectors(n, t1).normalize();
    const rot = Math.floor(rnd() * 4) * (Math.PI / 2);
    const cs = Math.cos(rot), sn = Math.sin(rot);
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const verts = corners.map(([a, b]) => {
      const p = c.clone().addScaledVector(t1, (a * size) / 2).addScaledVector(t2, (b * size) / 2);
      // soft volumetric normal: mostly "away from the crown centre", a bit upwards
      const nn = p.clone().sub(normalFrom).normalize().multiplyScalar(0.85).add(new THREE.Vector3(0, 0.45, 0)).normalize();
      const u = (a * cs - b * sn + 1) / 2, v = (a * sn + b * cs + 1) / 2;
      return { p, nn, uv: cellUV(LEAF_CELLS[cellName], u, v) };
    });
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const { p, nn, uv } = verts[k];
      leaves.pos.push(p.x, p.y, p.z);
      leaves.nor.push(nn.x, nn.y, nn.z);
      leaves.uv.push(uv[0], uv[1]);
    }
  };

  const hi = detail === 'high';
  if (sp.conifer) {
    tube(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, sp.height * 0.95, 0), sp.trunkR, 0.04, hi ? 7 : 4);
    const tiers = hi ? 9 : 5;
    for (let t = 0; t < tiers; t++) {
      const f = t / (tiers - 1);
      const y = sp.trunkH + f * (sp.height - sp.trunkH) * 0.95;
      const r = sp.crownR * (1 - f * 0.9);
      const n = hi ? 7 : 4;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + t;
        const c = new THREE.Vector3(Math.cos(a) * r * 0.55, y, Math.sin(a) * r * 0.55);
        card(c, (r * 1.2 + 0.8) * (hi ? 1 : 1.35), 'conifer', new THREE.Vector3(0, y - 0.6, 0));
      }
    }
  } else {
    if (!sp.bush) {
      const top = new THREE.Vector3((rnd() - 0.5) * 0.3, sp.trunkH, (rnd() - 0.5) * 0.3);
      tube(new THREE.Vector3(0, 0, 0), top, sp.trunkR, sp.trunkR * 0.78, hi ? 8 : 5);
      if (sp.birch) tube(top, new THREE.Vector3(0, sp.height * 0.9, 0), sp.trunkR * 0.78, 0.03, hi ? 6 : 4);
      if (sp.squash > 3) tube(top, new THREE.Vector3(0, sp.height * 0.85, 0), sp.trunkR * 0.78, 0.04, hi ? 6 : 4); // fastigiate leader
    }
    const clusters = [];
    for (let i = 0; i < sp.clusters; i++) {
      const a = (i / sp.clusters) * Math.PI * 2 + rnd() * 0.8;
      const r = sp.crownR * (0.35 + rnd() * 0.45);
      const y = crownC.y + (rnd() - 0.35) * sp.crownR * 0.9 * sp.squash;
      clusters.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
    }
    clusters.push(crownC.clone().add(new THREE.Vector3(0, sp.crownR * 0.55 * sp.squash, 0)));
    if (!sp.bush && hi && sp.squash <= 3) {
      const base = new THREE.Vector3(0, sp.trunkH, 0);
      for (const c of clusters) tube(base, c.clone().lerp(base, 0.25), sp.trunkR * 0.45, sp.trunkR * 0.12, 5);
    }
    for (const c of clusters) {
      const n = hi ? Math.round(sp.cards * 1.6) : Math.ceil(sp.cards / 3);
      const rc = sp.crownR * 0.42;
      for (let k = 0; k < n; k++) {
        const off = new THREE.Vector3(rnd() - 0.5, (rnd() - 0.5) * sp.squash, rnd() - 0.5).multiplyScalar(rc * 1.6);
        card(c.clone().add(off), sp.card * (0.8 + rnd() * 0.5) * (hi ? 0.78 : 1.6), sp.cell, crownC);
      }
    }
  }
  const toGeo = (d) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(d.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(d.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(d.uv, 2));
    g.computeBoundingSphere();
    return g;
  };
  return { wood: wood.pos.length ? toGeo(wood) : null, leaves: toGeo(leaves) };
}

export function leafMaterial(tex, uniforms) {
  const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.9, color: '#f0eec0', envMapIntensity: 0.35 });
  mat.userData.a2c = true; // alpha-to-coverage only when MSAA is on (see World.setQuality)
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 ip = vec3(instanceMatrix[3]);
        #else
          vec3 ip = position;
        #endif
        float ph = dot(ip.xz, vec2(0.13, 0.17));
        float sway = sin(uTime * 1.25 + ph + position.y * 0.35) * 0.6 + sin(uTime * 2.7 + ph * 1.9 + position.x * 0.8) * 0.4;
        float amp = 0.012 * max(position.y, 0.0);
        transformed.x += sway * amp;
        transformed.z += sway * amp * 0.6;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''))
      .replace(
        '#include <alphatest_fragment>',
        `// mip-mapped alpha thins out with distance: boost it so far canopies stay dense
        vec2 tdx = dFdx(vMapUv * 1024.0), tdy = dFdy(vMapUv * 1024.0);
        float mip = max(0.0, 0.5 * log2(max(dot(tdx, tdx), dot(tdy, tdy))));
        diffuseColor.a *= 1.0 + mip * 0.35;
        #include <alphatest_fragment>
        // fade leaves that come right up to the camera instead of letting them fill the screen
        float dCam = length(vViewPosition);
        if (dCam < 3.0) {
          float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
          if (dither > (dCam - 1.2) / 1.8) discard;
        }`,
      )
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.04; // light passing through leaves');
  };
  mat.customProgramCacheKey = () => 'leaves-v3';
  return mat;
}

/**
 * Holds every tree in the world and keeps detailed versions near the player.
 * trees: { x, z, species, scale }
 */
export class TreeField {
  constructor(trees, { textures, uniforms }) {
    this.group = new THREE.Group();
    this.group.name = 'trees';
    this.trees = trees;
    this.uniforms = uniforms;
    this.leafTex = makeLeafAtlas();
    this.leafMat = leafMaterial(this.leafTex, uniforms);
    this.lastCentre = null;
    this.nearRadius = 150;
    const rnd = mulberry32(1234);

    const barkMat = (tint, birch) => {
      const m = new THREE.MeshStandardMaterial({ map: textures.get('bark'), normalMap: textures.get('bark', 'nor'), color: tint, roughness: 0.95 });
      if (birch) {
        m.onBeforeCompile = (s) => {
          s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
            float l = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
            diffuseColor.rgb = vec3(smoothstep(0.08, 0.3, l)) * vec3(0.86, 0.85, 0.82);`);
        };
        m.customProgramCacheKey = () => 'birch-bark';
      }
      return m;
    };

    this.kinds = {};
    const byKind = {};
    for (const t of trees) (byKind[t.species] ||= []).push(t);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const col = new THREE.Color();
    for (const [name, list] of Object.entries(byKind)) {
      const sp = SPECIES[name];
      const hi = buildSpecies(name, 'high', mulberry32(name.length * 991));
      const lo = buildSpecies(name, 'low', mulberry32(name.length * 991));
      const bark = barkMat(sp.bark, sp.birch);
      const make = (geo, mat, shadow) => {
        if (!geo) return null;
        const m = new THREE.InstancedMesh(geo, mat, list.length);
        m.castShadow = shadow;
        m.receiveShadow = true;
        m.count = 0;
        m.frustumCulled = false;
        this.group.add(m);
        return m;
      };
      // per-tree transform + colour, precomputed once
      const mats = new Float32Array(list.length * 16);
      const cols = new Float32Array(list.length * 3);
      list.forEach((t, i) => {
        const sc = (t.scale || 1) * (0.78 + rnd() * 0.5);
        q.setFromAxisAngle(up, rnd() * Math.PI * 2);
        s.set(sc * (0.92 + rnd() * 0.16), sc * (0.9 + rnd() * 0.25), sc * (0.92 + rnd() * 0.16));
        m4.compose(p.set(t.x, 0, t.z), q, s);
        m4.toArray(mats, i * 16);
        col.set(sp.tint).offsetHSL((rnd() - 0.5) * 0.04, (rnd() - 0.5) * 0.1, (rnd() - 0.5) * 0.1);
        col.toArray(cols, i * 3);
        t._scale = sc;
      });
      this.kinds[name] = {
        list, mats, cols,
        woodHi: make(hi.wood, bark, true), leavesHi: make(hi.leaves, this.leafMat, true),
        // full-detail trees too far away to throw a shadow into the shadow-mapped area
        woodMid: make(hi.wood, bark, false), leavesMid: make(hi.leaves, this.leafMat, false),
        woodLo: make(lo.wood, bark, false), leavesLo: make(lo.leaves, this.leafMat, false),
      };
    }
  }

  /** r: full-detail radius; shadowRange: half-size of the sun's shadow area (only trees near it cast shadows). */
  setNearRadius(r, shadowRange = 80) {
    this.nearRadius = r;
    this.shadowRadius = Math.min(r, shadowRange * 1.42 + 22); // square's corner + a tall tree's shadow
    this.lastCentre = null;
  }

  update(centre) {
    if (this.lastCentre && this.lastCentre.distanceToSquared(centre) < 12 * 12) return;
    this.lastCentre = (this.lastCentre || new THREE.Vector3()).copy(centre);
    const R2 = this.nearRadius * this.nearRadius;
    const S2 = (this.shadowRadius ?? this.nearRadius) ** 2;
    for (const k of Object.values(this.kinds)) {
      let nh = 0, nm = 0, nl = 0;
      const put = (mesh, idx, i, withColor) => {
        if (!mesh) return;
        mesh.instanceMatrix.array.set(k.mats.subarray(i * 16, i * 16 + 16), idx * 16);
        if (withColor) mesh.setColorAt(idx, _c.fromArray(k.cols, i * 3));
      };
      k.list.forEach((t, i) => {
        const dx = t.x - centre.x, dz = t.z - centre.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < S2) {
          put(k.woodHi, nh, i, false); put(k.leavesHi, nh, i, true); nh++;
        } else if (d2 < R2) {
          put(k.woodMid, nm, i, false); put(k.leavesMid, nm, i, true); nm++;
        } else {
          put(k.woodLo, nl, i, false); put(k.leavesLo, nl, i, true); nl++;
        }
      });
      for (const [mesh, n] of [[k.woodHi, nh], [k.leavesHi, nh], [k.woodMid, nm], [k.leavesMid, nm], [k.woodLo, nl], [k.leavesLo, nl]]) {
        if (!mesh) continue;
        mesh.count = n;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
  }
}
const _c = new THREE.Color();

/** Picks a species for a tree, depending on where it grows. */
export function pickSpecies(setting, r) {
  const table = {
    wood: [['sycamore', 0.32], ['oak', 0.28], ['birch', 0.2], ['young', 0.12], ['conifer', 0.08]],
    park: [['lime', 0.3], ['sycamore', 0.24], ['oak', 0.18], ['young', 0.14], ['birch', 0.11], ['poplar', 0.03]],
    garden: [['young', 0.42], ['birch', 0.22], ['conifer', 0.24], ['sycamore', 0.12]],
    street: [['young', 0.35], ['lime', 0.3], ['sycamore', 0.2], ['birch', 0.15]],
  }[setting] || [['oak', 1]];
  let acc = 0;
  for (const [name, w] of table) {
    acc += w;
    if (r <= acc) return name;
  }
  return table[0][0];
}

/** Dense leafy hedges along barrier=hedge lines, as one static mesh. */
export function buildHedges(barriers, leafMat) {
  // dense privet: plenty of leaf cards per metre so the box core never shows through
  const pos = [], nor = [], uv = [];
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const b of barriers) {
    if (b.kind !== 'hedge') continue;
    for (let i = 0; i < b.points.length - 1; i++) {
      const [ax, az] = b.points[i], [bx, bz] = b.points[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.05) continue;
      const H = b.h || 1.15;
      const px = -(bz - az) / len, pz = (bx - ax) / len; // across the hedge
      const n = Math.ceil(len * (8 + H * 9));
      for (let k = 0; k < n; k++) {
        // leaf cards clothe the clipped faces (both sides and the top) so the core never shows
        const t = rnd();
        const face = rnd();
        const s = face < 0.5 ? 1 : -1;
        const top = face > 0.8;
        const out = top ? (rnd() - 0.5) * 0.55 : s * (0.27 + rnd() * 0.08);
        const cx = ax + (bx - ax) * t + px * out, cz = az + (bz - az) * t + pz * out;
        const cy = top ? H + rnd() * 0.06 : 0.12 + rnd() * (H - 0.1);
        const size = 0.45 + rnd() * 0.35;
        const nvec = top
          ? new THREE.Vector3((rnd() - 0.5) * 0.8, 1, (rnd() - 0.5) * 0.8).normalize()
          : new THREE.Vector3(px * s + (rnd() - 0.5) * 0.9, (rnd() - 0.4) * 0.8, pz * s + (rnd() - 0.5) * 0.9).normalize();
        const t1 = new THREE.Vector3(0, 1, 0).cross(nvec).normalize();
        const t2 = new THREE.Vector3().crossVectors(nvec, t1);
        const axis = new THREE.Vector3(ax + (bx - ax) * t, 0.6, az + (bz - az) * t);
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
        const v = corners.map(([a, c]) => {
          const p = new THREE.Vector3(cx, cy, cz).addScaledVector(t1, (a * size) / 2).addScaledVector(t2, (c * size) / 2);
          const nn = p.clone().sub(axis).setY(Math.max(0.2, p.y - 0.3)).normalize();
          return { p, nn, uv: cellUV(LEAF_CELLS.hedge, (a + 1) / 2, (c + 1) / 2) };
        });
        for (const idx of [0, 1, 2, 0, 2, 3]) {
          pos.push(v[idx].p.x, v[idx].p.y, v[idx].p.z);
          nor.push(v[idx].nn.x, v[idx].nn.y, v[idx].nn.z);
          uv.push(...v[idx].uv);
        }
      }
    }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, leafMat);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.name = 'hedges';
  return mesh;
}
