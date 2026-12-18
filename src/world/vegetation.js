import * as THREE from 'three';
import { mulberry32, FloatList } from './geometryUtils.js';
import { SPECIES, VARIANTS } from './trees/species.js';
import { buildLibrary, makeTierMaterials, makeDepthMaterials, LEAF_IBL_NEAR } from './trees/render.js';
import { makeSprigAtlas } from './trees/sprites.js';
import { FACE_VIEWER, WIND_GLSL, EDGE_FADE } from './trees/shaderChunks.js';

export { FACE_VIEWER, WIND_GLSL } from './trees/shaderChunks.js';

/**
 * Trees, bushes and hedges. Trees have real botanical structure (trunk → limbs → branches →
 * twigs carrying leaf sprigs; see src/world/trees/), in species that grow in a Cheshire park
 * and estate: oak, sycamore, ash, silver birch, horse chestnut, lime, Lombardy poplar,
 * hawthorn, young street trees, garden conifers and hawthorn-form shrubs. Hedges along
 * barrier=hedge lines are clipped leaf-card walls.
 */

/** Small dense privet leaves for the hedges. */
export function makeHedgeTexture() {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d');
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 2600; i++) {
    const x = 8 + rnd() * (S - 16), y = 8 + rnd() * (S - 16), len = 14 + rnd() * 10, wid = 6;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rnd() * Math.PI * 2);
    ctx.beginPath();
    ctx.moveTo(0, -len / 2);
    ctx.quadraticCurveTo(wid, -len * 0.1, 0, len / 2);
    ctx.quadraticCurveTo(-wid, -len * 0.1, 0, -len / 2);
    ctx.fillStyle = `hsl(${100 + (rnd() - 0.5) * 14}, ${40 + (rnd() - 0.5) * 12}%, ${28 + (rnd() - 0.5) * 14}%)`;
    ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Leaf-card material for hedges (plain meshes): shared wind, edge-on fade, soft normals. */
export function leafMaterial(tex, uniforms) {
  const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.9, color: '#f0eec0', envMapIntensity: 0.35 });
  mat.userData.a2c = true; // alpha-to-coverage with MSAA, else a mip-aware cut-out (src/core/alphaCoverage.js)
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\n${WIND_GLSL}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 ip = vec3(instanceMatrix[3]);
        #else
          vec3 ip = position;
        #endif
        float ph = dot(ip.xz, vec2(0.13, 0.17));
        float gust = windGust(ip.xz, uTime);
        float sway = sin(uTime * 1.25 + ph + position.y * 0.35) * 0.6 + sin(uTime * 2.7 + ph * 1.9 + position.x * 0.8) * 0.4;
        float amp = 0.012 * max(position.y, 0.0); // pinned at the base, more movement up the crown
        vec3 wl = windLocal();
        transformed.xz += wl.xz * amp * (0.15 + 0.7 * gust); // leans downwind in a gust
        transformed.x += sway * amp * (0.45 + 0.8 * gust);
        transformed.z += sway * amp * 0.6 * (0.45 + 0.8 * gust);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', '') + FACE_VIEWER)
      .replace(
        '#include <alphatest_fragment>',
        `${EDGE_FADE}
        // mip-mapped alpha thins out with distance: boost it so far hedges stay dense
        vec2 tdx = dFdx(vMapUv * 512.0), tdy = dFdy(vMapUv * 512.0);
        float mip = max(0.0, 0.5 * log2(max(dot(tdx, tdx), dot(tdy, tdy))));
        diffuseColor.a *= 1.0 + mip * 0.35;
        float dCam = length(vViewPosition); // fade leaves right at the camera (alpha only: one discard, the alpha test)
        if (dCam < 3.0 && fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) > (dCam - 1.2) / 1.8) diffuseColor.a = 0.0;
        #include <alphatest_fragment>`,
      )
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.04; // light passing through leaves');
  };
  mat.customProgramCacheKey = () => 'leaves-v6';
  return mat;
}

const TIER_COUNT = 3;
// draws per tier. Every tree in a draw is padded to the draw's largest tree (vertex pulling), so
// the near tier splits small trees (shrubs, hawthorns, saplings) from big ones; the far ring is
// split into azimuth sectors round the player so the renderer skips whole sectors behind the
// camera. ≤ 4 + 2 + 16 draws, ~14–18 in a typical view.
const SECTORS = [2, 1, 8];
const SMALL = new Set(['bush', 'young', 'hawthorn']);
const sectorOf = (t, species, ang) => (t === 0 ? (SMALL.has(species) ? 1 : 0) : t === 2 ? Math.min(7, Math.floor(((ang / Math.PI) * 0.5 + 0.5) * 8)) : 0);
const PARTS = ['wood', 'leaves'];
const UPDATE_STEP = 10; // re-tier trees after the player has moved this far (m)
const MARGIN = 12; // instances overlap tiers by this much, so the shader's per-frame fade never runs short

/**
 * Every tree in the world, drawn in three detail tiers that reduce the same structure:
 *  - near: full structure (trunk, limbs, branches, twigs, root flare and surface roots),
 *    hexagonal sprig cards;
 *  - mid: trunk, the 8 thickest limbs and 8 thickest branches as coarse tubes, a fifth of the
 *    cards enlarged √5 (leaf area kept);
 *  - far: trunk and the 2 thickest limbs as straight 3–4-sided tubes, 8–16 large cards.
 * The near/mid hand-over is at a quarter of the preset's tree distance (`treeNear`), pulled in
 * so the near tier never holds more than `nearCount` big trees (in a wood); the mid/far one is
 * at `treeNear` itself. Leaf cards cross-fade over a band by dithering whole cards (alpha only,
 * ahead of the one alpha test); wood swaps tiers at the band centre with no discard
 * (trees/render.js). All of it follows the player every frame. Trees inside the sun's shadow
 * area cast from the near or mid tier exactly once; shadows don't sway, so the static shadow
 * cache (core/ShadowCache.js) keeps working.
 * 6–22 draws in all (see SECTORS), against ~45 for the old per-species meshes.
 * trees: { x, z, species, scale }
 */
export class TreeField {
  constructor(trees, { textures, uniforms, height = () => 0 }) {
    this.group = new THREE.Group();
    this.group.name = 'trees';
    this.group.userData.onTerrain = true; // each tree stands on height(x, z) (the instances are rewritten as you move)
    this.trees = trees;
    this.uniforms = uniforms;
    this.lastCentre = null;

    const names = new Set();
    for (const t of trees) {
      if (!SPECIES[t.species]) t.species = 'oak';
      names.add(t.species);
    }
    const t0 = performance.now();
    this.library = buildLibrary([...names].sort());
    this.buildMs = Math.round(performance.now() - t0);
    this.atlas = makeSprigAtlas();
    this.leafMat = leafMaterial(makeHedgeTexture(), uniforms); // hedges

    this.shared = {
      uTreeVerts: { value: this.library.verts },
      uTreeIdx: { value: this.library.corners },
      uTime: uniforms.uTime,
      uViewCentre: { value: new THREE.Vector3() },
      uLeafIblNear: { value: LEAF_IBL_NEAR }, // trees/render.js: leaves past this use the cheap reflection
    };
    const bark = textures.get('bark'), barkNormal = textures.get('bark', 'nor');
    this.depth = makeDepthMaterials(this.shared);
    this.tiers = [];
    const cap = trees.length;
    for (let t = 0; t < TIER_COUNT; t++) {
      const mats = makeTierMaterials({ bark, barkNormal, atlas: this.atlas, shared: this.shared, band: new THREE.Vector4(-1, 0, 1e9, 1) });
      const tier = { mats, sectors: [] };
      for (let sec = 0; sec < SECTORS[t]; sec++) {
        const meshes = {};
        for (const part of PARTS) {
          const g = new THREE.BufferGeometry();
          // no real vertex data: the shader pulls vertices from the library textures by gl_VertexID
          let max = 3; // corners in this draw's largest tree
          for (const name of names) if (t !== 0 || (sec === 1) === SMALL.has(name)) for (const v of this.library.lib[name]) max = Math.max(max, v[t][part].count);
          g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(max * 3), 3));
          g.setAttribute('aTreeA', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage));
          g.setAttribute('aTreeB', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage));
          g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 8, 0), 16);
          g.boundingBox = new THREE.Box3(new THREE.Vector3(-12, -1, -12), new THREE.Vector3(12, 22, 12));
          const m = new THREE.InstancedMesh(g, mats[part], cap);
          m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
          m.count = 0;
          // each sector's draw is culled whole against the camera (and the shadow camera) by a
          // sphere round its trees, refitted at every re-tier; trees inside it are culled per
          // instance in the vertex shader
          m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0);
          m.frustumCulled = true;
          m.castShadow = t < 2;
          m.receiveShadow = true;
          m.customDepthMaterial = this.depth[part];
          m.name = `trees-${['near', 'mid', 'far'][t]}-${part}${t === 0 ? ['', '-small'][sec] : SECTORS[t] > 1 ? `-${sec}` : ''}`;
          m.raycast = () => {}; // no real vertices to hit
          this.group.add(m);
          meshes[part] = m;
        }
        tier.sectors.push(meshes);
      }
      this.tiers.push(tier);
    }

    // per-tree transform, colours, variant: precomputed once
    const rnd = mulberry32(1234);
    const n = trees.length;
    this.mats = new Float32Array(n * 16);
    this.leafCols = new Float32Array(n * 3);
    this.barkCols = new Float32Array(n * 3);
    this.entries = new Array(n);
    this.extra = new Float32Array(n * 2); // birch bark, wind phase
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    trees.forEach((t, i) => {
      const sp = SPECIES[t.species];
      const sc = (t.scale || 1) * (0.85 + rnd() * 0.35);
      q.setFromAxisAngle(up, rnd() * Math.PI * 2);
      s.set(sc * (0.92 + rnd() * 0.16), sc * (0.92 + rnd() * 0.18), sc * (0.92 + rnd() * 0.16));
      m4.compose(p.set(t.x, height(t.x, t.z), t.z), q, s);
      m4.toArray(this.mats, i * 16);
      // a real tree line is a patchwork: dark, blue-green crowns next to light, yellow-green ones
      // (age, health, how much sun each gets), so neighbours of one species differ visibly
      const tone = rnd() - 0.5;
      col.set(sp.tint).offsetHSL((rnd() - 0.5) * 0.05 - tone * 0.03, (rnd() - 0.5) * 0.12, tone * 0.16);
      col.toArray(this.leafCols, i * 3);
      col.set(sp.bark).offsetHSL(0, 0, (rnd() - 0.5) * 0.08);
      col.toArray(this.barkCols, i * 3);
      // neighbours rarely share a variant: pick by a hash of the position
      const h = Math.abs(Math.sin(t.x * 12.9898 + t.z * 78.233) * 43758.5453) % 1;
      this.entries[i] = this.library.lib[t.species][Math.floor(h * VARIANTS)];
      this.extra[i * 2] = sp.birch ? 1 : 0;
      this.extra[i * 2 + 1] = rnd() * Math.PI * 2;
      t._scale = sc;
    });
    this.order = new Uint32Array(n).map((_, i) => i);
    this.dist = new Float32Array(n);
    this.setNearRadius(150);
  }

  /** r: the preset's tree distance (mid → far); shadowRange: half-size of the sun's shadow area. */
  setNearRadius(r, shadowRange = 80) {
    this.nearRadius = r;
    this.shadowRadius = Math.min(r, shadowRange * 1.42 + 22); // square's corner + a tall tree's shadow
    // the near tier reaches at most a quarter of the way out, and holds at most `nearCount` big
    // trees: in a wood its edge comes in (smoothly, update()) so the full-structure count stays flat
    const R0 = Math.max(12, r * 0.2), W0 = Math.max(4, R0 * 0.15), W1 = Math.max(8, r * 0.08);
    this.bands = { R0, W0, R1: r, W1 };
    this.nearCount = Math.round(Math.min(16, Math.max(3, r / 12)));
    this.r0 = this.r0Goal = R0;
    this.applyBands();
    this.tiers[2].mats.uniforms.uBand.value.set(r, W1, 1e9, 1);
    this.lastCentre = null;
  }

  applyBands() {
    const { W0, R1, W1 } = this.bands;
    this.tiers[0].mats.uniforms.uBand.value.set(-1, 0, this.r0, W0);
    this.tiers[1].mats.uniforms.uBand.value.set(this.r0, W0, R1, W1);
  }

  update(centre) {
    this.shared.uViewCentre.value.copy(centre); // the tier cross-fade follows the player every frame
    if (this.r0 !== this.r0Goal) { // ease the near edge towards its goal: the dithered band glides
      this.r0 += Math.max(-0.25, Math.min(0.25, this.r0Goal - this.r0));
      this.applyBands();
      if (this.r0 === this.r0Goal) this.lastCentre = null; // settled: re-tier to drop the old edge's margin
    }
    if (this.lastCentre && this.lastCentre.distanceToSquared(centre) < UPDATE_STEP * UPDATE_STEP) return;
    this.lastCentre = (this.lastCentre || new THREE.Vector3()).copy(centre);
    const { W0, R1, W1 } = this.bands, S = this.shadowRadius;
    const fill = this.tiers.map((tier) => tier.sectors.map((meshes) => ({
      box: [Infinity, -Infinity, Infinity, -Infinity, 0, 0], // x0 x1 z0 z1, tallest, widest crown
      parts: PARTS.map((part) => {
        const m = meshes[part], g = m.geometry;
        return { m, part, mat: m.instanceMatrix.array, col: m.instanceColor.array, a: g.attributes.aTreeA.array, b: g.attributes.aTreeB.array, n: 0 };
      }),
    })));
    const put = (t, i, cast, ang) => {
      const e = this.entries[i][t], tr = this.trees[i];
      const sec = fill[t][sectorOf(t, tr.species, ang)];
      const bx = sec.box, sc = tr._scale * 1.1;
      bx[0] = Math.min(bx[0], tr.x); bx[1] = Math.max(bx[1], tr.x); bx[2] = Math.min(bx[2], tr.z); bx[3] = Math.max(bx[3], tr.z);
      bx[4] = Math.max(bx[4], e.height * sc); bx[5] = Math.max(bx[5], e.radius * sc);
      for (const f of sec.parts) {
        const k = f.n++;
        f.mat.set(this.mats.subarray(i * 16, i * 16 + 16), k * 16);
        const src = f.part === 'wood' ? this.barkCols : this.leafCols;
        f.col[k * 3] = src[i * 3]; f.col[k * 3 + 1] = src[i * 3 + 1]; f.col[k * 3 + 2] = src[i * 3 + 2];
        const pe = e[f.part];
        f.a[k * 4] = pe.base; f.a[k * 4 + 1] = pe.count; f.a[k * 4 + 2] = e.radius; f.a[k * 4 + 3] = e.centreY;
        f.b[k * 4] = cast ? 1 : 0; f.b[k * 4 + 1] = this.extra[i * 2]; f.b[k * 4 + 2] = this.extra[i * 2 + 1]; f.b[k * 4 + 3] = e.height;
      }
    };
    // nearest first, so the depth test rejects leaves hidden behind nearer crowns before they are
    // shaded (alpha-tested draws get no hidden-surface removal of their own)
    const list = this.trees, order = this.order, dist = this.dist;
    for (let i = 0; i < list.length; i++) dist[i] = Math.hypot(list[i].x - centre.x, list[i].z - centre.z);
    order.sort((a, b) => dist[a] - dist[b]);
    let big = 0;
    this.r0Goal = this.bands.R0;
    for (let j = 0; j < list.length; j++) {
      const i = order[j];
      big += SMALL.has(list[i].species) ? 0.25 : 1; // a shrub costs about a quarter of a big tree
      if (big > this.nearCount) { this.r0Goal = Math.max(12, Math.min(this.bands.R0, dist[i])); break; }
    }
    const r0Lo = Math.min(this.r0, this.r0Goal), r0Hi = Math.max(this.r0, this.r0Goal);
    for (let j = 0; j < list.length; j++) {
      const i = order[j], d = dist[i];
      const ang = Math.atan2(list[i].z - centre.z, list[i].x - centre.x);
      const shadowTier = d < this.r0Goal ? 0 : d < S ? 1 : -1;
      if (d < r0Hi + W0 + MARGIN) put(0, i, shadowTier === 0, ang);
      if (d > r0Lo - W0 - MARGIN && d < R1 + W1 + MARGIN) put(1, i, shadowTier === 1, ang);
      if (d > R1 - W1 - MARGIN) put(2, i, false, ang);
    }
    for (const tierFill of fill) {
      for (const { box, parts } of tierFill) {
        for (const f of parts) {
          const m = f.m, g = m.geometry;
          m.count = f.n;
          if (f.n) {
            // world-space sphere round this draw's trees (the group sits at the origin)
            const hx = (box[1] - box[0]) / 2, hz = (box[3] - box[2]) / 2, hy = box[4] / 2;
            m.boundingSphere.center.set(box[0] + hx, hy, box[2] + hz);
            m.boundingSphere.radius = Math.hypot(hx, hy, hz) + box[5];
          }
          for (const attr of [m.instanceMatrix, m.instanceColor, g.attributes.aTreeA, g.attributes.aTreeB]) {
            attr.clearUpdateRanges();
            attr.addUpdateRange(0, Math.max(1, f.n) * attr.itemSize);
            attr.needsUpdate = true;
          }
        }
      }
    }
  }
}

/** Picks a species for a tree, depending on where it grows. */
export function pickSpecies(setting, r) {
  const table = {
    wood: [['sycamore', 0.26], ['oak', 0.24], ['ash', 0.16], ['birch', 0.16], ['hawthorn', 0.1], ['young', 0.04], ['conifer', 0.04]],
    park: [['lime', 0.22], ['sycamore', 0.18], ['oak', 0.16], ['young', 0.12], ['ash', 0.1], ['chestnut', 0.1], ['birch', 0.09], ['poplar', 0.03]],
    garden: [['young', 0.36], ['conifer', 0.22], ['birch', 0.2], ['sycamore', 0.12], ['hawthorn', 0.1]],
    street: [['young', 0.3], ['lime', 0.3], ['sycamore', 0.15], ['birch', 0.1], ['ash', 0.08], ['chestnut', 0.07]],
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
  // (about 100,000 cards: plain numbers into typed arrays, no vectors per card; same cards as ever)
  const P = new FloatList(1 << 18), N = new FloatList(1 << 18), T = new FloatList(1 << 17);
  const vx = [0, 0, 0, 0], vy = [0, 0, 0, 0], vz = [0, 0, 0, 0], nx = [0, 0, 0, 0], ny = [0, 0, 0, 0], nz = [0, 0, 0, 0];
  const CA = [-1, 1, 1, -1], CC = [-1, -1, 1, 1]; // the card's corners
  const ORDER = [0, 1, 2, 0, 2, 3];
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
        // the card's facing (normalised)
        let qx, qy, qz;
        if (top) { qx = (rnd() - 0.5) * 0.8; qy = 1; qz = (rnd() - 0.5) * 0.8; }
        else { qx = px * s + (rnd() - 0.5) * 0.9; qy = (rnd() - 0.4) * 0.8; qz = pz * s + (rnd() - 0.5) * 0.9; }
        let il = 1 / (Math.sqrt(qx * qx + qy * qy + qz * qz) || 1);
        qx *= il; qy *= il; qz *= il;
        // t1 = up × facing, t2 = facing × t1
        let t1x = 1 * qz - 0 * qy, t1y = 0 * qx - 0 * qz, t1z = 0 * qy - 1 * qx;
        il = 1 / (Math.sqrt(t1x * t1x + t1y * t1y + t1z * t1z) || 1);
        t1x *= il; t1y *= il; t1z *= il;
        const t2x = qy * t1z - qz * t1y, t2y = qz * t1x - qx * t1z, t2z = qx * t1y - qy * t1x;
        const axX = ax + (bx - ax) * t, axZ = az + (bz - az) * t; // the hedge's centre line (at y 0.6)
        for (let c = 0; c < 4; c++) {
          const s1 = (CA[c] * size) / 2, s2 = (CC[c] * size) / 2;
          let x = cx, y = cy, z = cz;
          x += t1x * s1; y += t1y * s1; z += t1z * s1;
          x += t2x * s2; y += t2y * s2; z += t2z * s2;
          vx[c] = x; vy[c] = y; vz[c] = z;
          // normals point out from the centre line, tipped up: the hedge shades like one rounded mass
          const mx = x - axX, my = Math.max(0.2, y - 0.3), mz = z - axZ;
          const ml = 1 / (Math.sqrt(mx * mx + my * my + mz * mz) || 1);
          nx[c] = mx * ml; ny[c] = my * ml; nz[c] = mz * ml;
        }
        for (const idx of ORDER) {
          P.push3(vx[idx], vy[idx], vz[idx]);
          N.push3(nx[idx], ny[idx], nz[idx]);
          T.push2((CA[idx] + 1) / 2, (CC[idx] + 1) / 2);
        }
      }
    }
  }
  if (!P.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P.array(), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N.array(), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(T.array(), 2));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, leafMat);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.name = 'hedges';
  return mesh;
}
