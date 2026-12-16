import * as THREE from 'three';
import { SPECIES, VARIANTS } from './species.js';
import { growTree, buildTier, FLOATS, TIERS } from './grow.js';
import { cellUV } from './sprites.js';
import { WIND_GLSL, FACE_VIEWER, EDGE_FADE } from './shaderChunks.js';

/**
 * Draws every tree in the world with a handful of draw calls (tier × wood / leaves, with the
 * near tier split by tree size and the far ring by azimuth: vegetation.js SECTORS), whatever the
 * number of species and variants (three-best-practices → draw calls).
 *
 * The baked library (VARIANTS individuals per species, three tiers each) lives in two float
 * textures: a vertex pool (3 RGBA texels per vertex: position+u, normal+v, wind weights) and a
 * corner list (one vertex index per triangle corner). Each tier/part is one InstancedMesh with
 * no real vertex buffers: every instance carries the offset and length of its own variant's
 * corner list (aTreeA), and the vertex shader pulls its vertex by gl_VertexID. Corners past
 * the variant's length, instances outside the view (or the shadow camera's) and instances
 * fully faded out of this tier collapse to a clipped point before any fetch. Those still run the
 * vertex shader (non-indexed corners get no vertex reuse either), so the tiers are kept lean and
 * draws group trees of like size: vertex work, not fragments, is what this scheme costs.
 *
 * Per instance: aTreeA = (corner offset, corner count, bound radius, bound centre y),
 *               aTreeB = (casts a shadow from this tier, birch bark, wind phase, height).
 */
const TEX_W = 2048;
/** Leaf fragments farther than this (m) use the cheap sky reflection (makeTierMaterials). */
export const LEAF_IBL_NEAR = 30;

function hashName(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % 100000;
}

/** Grows and bakes VARIANTS individuals of each named species into the shared textures. */
export function buildLibrary(names) {
  const items = []; // { name, variant, tier, data }
  for (const name of names) {
    for (let v = 0; v < VARIANTS; v++) {
      const tree = growTree(SPECIES[name], hashName(name) * 31 + v * 977 + 1);
      for (let t = 0; t < TIERS.length; t++) items.push({ name, variant: v, tier: t, data: buildTier(tree, t, cellUV) });
    }
  }
  let nVerts = 0, nCorners = 0;
  for (const it of items) { nVerts += it.data.verts.length / FLOATS; nCorners += it.data.wood.length + it.data.leaves.length; }
  const vh = Math.ceil((nVerts * 3) / TEX_W), ch = Math.ceil(nCorners / TEX_W);
  const vdata = new Float32Array(TEX_W * vh * 4), cdata = new Float32Array(TEX_W * ch);
  const lib = {}; // lib[name][variant][tier] = { wood: {base, count}, leaves: {base, count}, radius, centreY, height }
  const maxCount = TIERS.map(() => ({ wood: 0, leaves: 0 }));
  let vo = 0, co = 0;
  for (const it of items) {
    const d = it.data;
    vdata.set(d.verts, vo * FLOATS);
    const entry = { radius: d.radius, centreY: d.centreY, height: d.height };
    for (const part of ['wood', 'leaves']) {
      const list = d[part];
      for (let i = 0; i < list.length; i++) cdata[co + i] = vo + list[i];
      entry[part] = { base: co, count: list.length };
      maxCount[it.tier][part] = Math.max(maxCount[it.tier][part], list.length);
      co += list.length;
    }
    vo += d.verts.length / FLOATS;
    ((lib[it.name] ||= [])[it.variant] ||= [])[it.tier] = entry;
  }
  const tex = (data, h, format) => {
    const t = new THREE.DataTexture(data, TEX_W, h, format, THREE.FloatType);
    t.minFilter = t.magFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  };
  return {
    lib, maxCount,
    verts: tex(vdata, vh, THREE.RGBAFormat),
    corners: tex(cdata, ch, THREE.RedFormat),
    stats: { vertices: nVerts, corners: nCorners, bytes: vdata.byteLength + cdata.byteLength },
  };
}

const VERTEX_PARS = `
uniform highp sampler2D uTreeVerts;
uniform highp sampler2D uTreeIdx;
uniform float uTime;
uniform vec3 uViewCentre;
uniform vec4 uBand; // fade-in centre and half-width, fade-out centre and half-width (metres from the player)
attribute vec4 aTreeA;
attribute vec4 aTreeB;
#ifndef TREE_DEPTH
  varying vec3 vTree; // element random, LOD keep fraction, birch bark
#endif
ivec2 treeTexel(int i) { return ivec2(i % ${TEX_W}, i / ${TEX_W}); }
${WIND_GLSL}`;

/** Pulls this corner's vertex, or flags it culled. Replaces <uv_vertex> (top of main). */
const VERTEX_FETCH = `
bool tCull = float(gl_VertexID) >= aTreeA.y;
vec3 tPos = vec3(0.0), tNrm = vec3(0.0, 1.0, 0.0);
vec2 tUv = vec2(0.0);
vec4 tWind = vec4(0.0);
float tKeep = 1.0;
#ifdef TREE_DEPTH
  if (aTreeB.x < 0.5) tCull = true; // this tree casts its shadow from another tier, or not at all
#else
  {
    // dithered hand-over between tiers, by the tree's distance from the player
    float tD = distance(vec2(instanceMatrix[3][0], instanceMatrix[3][2]), uViewCentre.xz);
    float sIn = uBand.x < 0.0 ? 1.0 : smoothstep(uBand.x - uBand.y, uBand.x + uBand.y, tD);
    float sOut = smoothstep(uBand.z - uBand.w, uBand.z + uBand.w, tD);
    tKeep = min(sIn, 1.0 - sOut);
    #ifdef TREE_WOOD
      // wood swaps tiers at the band centre (the tiers differ only by twigs a pixel or less wide
      // there): opaque bark keeps no discard path, so the GPU's hidden-surface removal stays on
      if ((uBand.x >= 0.0 && tD < uBand.x) || tD >= uBand.z) tCull = true;
    #else
      if (tKeep <= 0.0) tCull = true;
    #endif
  }
#endif
if (!tCull) {
  // whole-tree bounding sphere against the camera (or shadow camera) frustum
  vec4 c = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(0.0, aTreeA.w, 0.0, 1.0);
  float sc = max(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
  float r = aTreeA.z * sc * 1.1;
  bool persp = projectionMatrix[3][3] < 0.5;
  float kx = r * (persp ? sqrt(projectionMatrix[0][0] * projectionMatrix[0][0] + 1.0) : projectionMatrix[0][0]);
  float ky = r * (persp ? sqrt(projectionMatrix[1][1] * projectionMatrix[1][1] + 1.0) : projectionMatrix[1][1]);
  if (abs(c.x) > c.w + kx || abs(c.y) > c.w + ky || (persp && c.w < -r)) tCull = true;
}
if (!tCull) {
  int vi = int(texelFetch(uTreeIdx, treeTexel(int(aTreeA.x) + gl_VertexID), 0).r) * 3;
  vec4 A = texelFetch(uTreeVerts, treeTexel(vi), 0);
  vec4 B = texelFetch(uTreeVerts, treeTexel(vi + 1), 0);
  tWind = texelFetch(uTreeVerts, treeTexel(vi + 2), 0);
  tPos = A.xyz; tUv = vec2(A.w, B.w); tNrm = B.xyz;
}
#ifndef TREE_DEPTH
  vTree = vec3(fract(tWind.w), tKeep, aTreeB.y);
#endif
#include <uv_vertex>
#ifdef USE_MAP
  vMapUv = ( mapTransform * vec3( tUv, 1.0 ) ).xy;
#endif
#ifdef USE_NORMALMAP
  vNormalMapUv = ( normalMapTransform * vec3( tUv, 1.0 ) ).xy;
#endif`;

/**
 * Wind pinned per level of the hierarchy, driven by the shared travelling gust field (so trees,
 * hedges and grass move as one wind). Amplitudes come from the tree's own height and the
 * member's position in it, never from world height:
 *  - trunk: one stiff lever, quadratic in height, ~0.1–0.5 % of the height, slow;
 *  - limbs: ~0.25 Hz sway with their own phase, growing along the limb (carried by its branches);
 *  - branches and twigs: a quicker (~0.6 Hz) bob in the limb's frame;
 *  - leaf cards: ~1.8 Hz flutter about the point where they attach, along their normal.
 * Every vertex of a ring or card gets the same weights at its attachment, so nothing shears.
 */
const WIND = `
{
  vec3 ip = vec3(instanceMatrix[3]);
  vec3 wl = windLocal();
  float gust = windGust(ip.xz + (mat3(instanceMatrix) * tPos).xz, uTime);
  float H = max(aTreeB.w, 1.0), ph = aTreeB.z;
  float hN = clamp(tPos.y / H, 0.0, 1.2);
  vec3 disp = wl * hN * hN * H * (0.0012 + 0.0035 * gust + 0.001 * sin(uTime * 0.8 + ph));
  float lp = ph + floor(tWind.w) * 2.39996;
  float lw = tWind.x * tWind.x;
  float aL = 0.011 * H * (0.25 + 0.9 * gust);
  disp += wl * lw * aL * (0.6 + 0.4 * sin(uTime * 1.6 + lp));
  disp.y += lw * aL * 0.35 * sin(uTime * 1.25 + lp * 1.7);
  float bw = tWind.y * tWind.y;
  float bp = lp + fract(tWind.w) * 6.2832;
  float aB = 0.07 * (0.3 + gust);
  disp.y += bw * aB * sin(uTime * 3.9 + bp);
  disp += wl * bw * aB * 0.6 * sin(uTime * 3.1 + bp * 1.3);
  disp += tNrm * tWind.z * 0.045 * (0.3 + gust) * sin(uTime * 11.0 + bp * 3.7);
  transformed += disp;
}`;

const FRAGMENT_PARS = `
varying vec3 vTree;
uniform float uLeafIblNear;
float treeIGN(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }`;
// tier hand-over for leaf cards: each card has its own random threshold, softened by screen noise,
// so one tier's cards thin out while the other's fill in (coverage holds, no swap frame). It zeroes
// alpha ahead of the material's one alpha test rather than adding a discard of its own.
const LOD_DITHER = `
if (vTree.y < 0.999 && vTree.x * 0.8 + 0.2 * treeIGN(gl_FragCoord.xy) >= vTree.y) diffuseColor.a = 0.0;`;

function patchVertex(shader, depth) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
    .replace('#include <uv_vertex>', VERTEX_FETCH)
    .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = tNrm;')
    .replace('#include <begin_vertex>', `vec3 transformed = tPos;${depth ? '' : WIND}`)
    .replace('#include <project_vertex>', '#include <project_vertex>\nif (tCull) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);');
}

/**
 * Materials for one tier: { wood, leaves }, plus shared depth materials for the shadow pass.
 * `shared` holds the uniforms every tree material references (textures, time, view centre).
 */
export function makeTierMaterials({ bark, barkNormal, atlas, shared, band }) {
  const uniforms = { uLeafIblNear: { value: LEAF_IBL_NEAR }, ...shared, uBand: { value: band } };
  const wood = new THREE.MeshStandardMaterial({ map: bark, normalMap: barkNormal, roughness: 0.95, color: '#ffffff' });
  wood.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    patchVertex(shader, false);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        if (vTree.z > 0.5) { // silver birch: white bark with dark fissures and lenticels from the bark texture
          float l = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
          diffuseColor.rgb = vec3(smoothstep(0.08, 0.3, l)) * vec3(0.86, 0.85, 0.82);
        }`);
  };
  wood.defines = { ...wood.defines, TREE_WOOD: '' }; // keep STANDARD
  wood.customProgramCacheKey = () => 'tree-wood-v2';

  const leaves = new THREE.MeshStandardMaterial({ map: atlas, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.9, color: '#f0eec0', envMapIntensity: 0.35 });
  leaves.userData.a2c = true; // alpha-to-coverage with MSAA, else a mip-aware cut-out (src/core/alphaCoverage.js)
  leaves.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    patchVertex(shader, false);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', '') + FACE_VIEWER)
      .replace(
        '#include <alphatest_fragment>',
        `${LOD_DITHER}
        ${EDGE_FADE}
        // fade leaves that come right up to the camera instead of letting them fill the screen
        float dCam = length(vViewPosition);
        if (dCam < 3.0 && treeIGN(gl_FragCoord.xy + 17.0) > (dCam - 1.2) / 1.8) diffuseColor.a = 0.0;
        // every fade above only lowers alpha: the material's single alpha test is the one discard
        // (the atlas's mips keep alpha-tested coverage, trees/sprites.js, so far canopies stay dense)
        #include <alphatest_fragment>`,
      )
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.04; // light passing through leaves')
      .replace('#include <lights_fragment_maps>', THREE.ShaderChunk.lights_fragment_maps.replace(
        'vec3 iblRadiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );',
        // Leaves are rough (0.9), so their prefiltered reflection is nearly the sky's irradiance
        // round the normal. Past LEAF_IBL_NEAR the reflection lookup (two cube-map mip samples per
        // fragment, the leaves' priciest texture work after the shadow) uses the irradiance
        // already fetched; up close, where a glint along a leaf could show, it stays exact.
        `vec3 iblRadiance = length( vViewPosition ) < uLeafIblNear
          ? getIBLRadiance( geometryViewDir, geometryNormal, material.roughness )
          : iblIrradiance * RECIPROCAL_PI;`,
      ));
  };
  leaves.customProgramCacheKey = () => 'tree-leaves-v3';
  return { wood, leaves, uniforms };
}

/** Shadow-pass materials (no wind, no dither: the static shadow cache stays valid). */
export function makeDepthMaterials(shared) {
  const make = (kind) => {
    const m = new THREE.MeshDepthMaterial();
    m.defines = { TREE_DEPTH: '' };
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, shared, { uBand: { value: new THREE.Vector4() } });
      patchVertex(shader, true);
    };
    m.customProgramCacheKey = () => `tree-depth-${kind}-v1`;
    return m;
  };
  return { wood: make('wood'), leaves: make('leaves') };
}
