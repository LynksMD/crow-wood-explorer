import * as THREE from 'three';

/**
 * Skin, cloth and hair shading for people (the realism pass, December 2026).
 *
 * People were plain MeshStandardMaterial with flat vertex colours: every surface the same
 * smooth plastic. This patches a standard material (onBeforeCompile, no extra passes or
 * textures) so each surface class behaves like the real thing:
 *
 *   skin   wrapped, red-shifted light at the terminator (light scattering under the skin, the
 *          soft glow where a cheek turns away from the sun), a soft sheen, faint blotching
 *          and, close up, pores
 *   cloth  a velvet-like sheen at grazing angles (fibres catching the light), creases and
 *          a weave at close range, and a little uneven wear in the colour
 *   hair   streaks along the strands and a highlight stretched across them (Kajiya–Kay)
 *
 * All the detail is procedural in the model's own (bind-pose) space, so it sticks to the body
 * as it animates. Fine detail fades out once it gets smaller than a pixel, so nothing shimmers
 * at gameplay distance; the creases and colour variation stay.
 *
 * The class comes either from a vertex attribute `aSurf` (0 cloth, 1 skin, 2 hair; rigged
 * models, see classifySurfaces) or is fixed for the whole material (the modelled cartoon people).
 * ?realpeople=0 leaves every material as it was (A/B).
 */

export const SURF = { cloth: 0, skin: 1, hair: 2 };

/**
 * Rigged models are built with big, friendly heads (about 1 : 4.5 of their height). Real adults
 * are nearer 1 : 7. Scaling the head bone to this share (about 1 : 5) keeps each friend's face
 * as modelled, just in better proportion to the body; hats, glasses and cosmetics ride on the
 * head bone, so they follow. 1 with ?realpeople=0.
 */
export const HEAD_SCALE_DEFAULT = 0.88;
const PARAM = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('realpeople') : null;
const OFF = PARAM === '0';
const DEBUG = PARAM === 'debug'; // ?realpeople=debug: cloth red, skin green, hair blue
export const HEAD_SCALE = OFF ? 1 : HEAD_SCALE_DEFAULT;

const NOISE = /* glsl */ `
float realHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float realNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(realHash(i), realHash(i + vec3(1, 0, 0)), f.x),
                 mix(realHash(i + vec3(0, 1, 0)), realHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(realHash(i + vec3(0, 0, 1)), realHash(i + vec3(1, 0, 1)), f.x),
                 mix(realHash(i + vec3(0, 1, 1)), realHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`;

const FRAG_PARS = /* glsl */ `
varying vec3 vRealPos;
varying float vSurf;
varying vec3 vHairDir;
float realSkin, realCloth, realHair;
${NOISE}
// bump the shading normal by the screen-space gradient of a height (as three.js bump maps do)
vec3 realBump(vec3 n, float h, float amount) {
  vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
  float dhx = dFdx(h), dhy = dFdy(h);
  vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
  return normalize(abs(det) * n - amount * grad);
}
// how visible detail of this frequency (cycles per metre) is: 1 while a cycle spans several pixels, 0 below one
float realDetail(float freq) {
  float px = length(fwidth(vRealPos)) * freq;
  return 1.0 - smoothstep(0.25, 0.7, px);
}
`;

const DIRECT = /* glsl */ `
void RE_Direct_Real(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
  RE_Direct_Physical(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  float ndl = dot(geometryNormal, directLight.direction);
  // skin: light that went in on the lit side comes back out past the terminator, reddened
  float wrapped = max(0.0, (ndl + 0.5) / 1.5);
  vec3 sss = (wrapped * wrapped - max(ndl, 0.0) * 0.82) * vec3(0.95, 0.42, 0.3);
  reflectedLight.directDiffuse += realSkin * max(sss, 0.0) * directLight.color * BRDF_Lambert(material.diffuseColor);
  float nv = saturate(dot(geometryNormal, geometryViewDir));
  // cloth: fibres standing off the surface catch the light at grazing angles
  float sheen = pow(1.0 - nv, 3.0) * saturate(ndl * 0.6 + 0.4);
  reflectedLight.directSpecular += (realCloth * 0.28 + realSkin * 0.08) * sheen * directLight.color * mix(material.diffuseColor, vec3(1.0), 0.45);
  // hair: a highlight stretched across the strands, and a second, coloured one shifted down them
  if (realHair > 0.01) {
    vec3 h = normalize(directLight.direction + geometryViewDir);
    vec3 t = normalize(vHairDir - geometryNormal * dot(geometryNormal, vHairDir));
    float th1 = dot(normalize(t + geometryNormal * 0.12), h), th2 = dot(normalize(t - geometryNormal * 0.18), h);
    float s1 = pow(sqrt(max(0.0, 1.0 - th1 * th1)), 90.0), s2 = pow(sqrt(max(0.0, 1.0 - th2 * th2)), 20.0);
    reflectedLight.directSpecular += realHair * saturate(ndl) * directLight.color * (s1 * 0.22 + s2 * 0.3 * material.diffuseColor);
  }
}
#undef RE_Direct
#define RE_Direct RE_Direct_Real
`;

const FRAG_SURFACE = /* glsl */ `
  realSkin = clamp(1.0 - abs(vSurf - 1.0), 0.0, 1.0);
  realHair = clamp(vSurf - 1.0, 0.0, 1.0);
  realCloth = clamp(1.0 - vSurf, 0.0, 1.0);
  vec3 rp = vRealPos;
  // colour: uneven dye and wear on cloth, faint blotching on skin, streaks along hair
  float rLow = realNoise(rp * 9.0) * 0.6 + realNoise(rp * 31.0) * 0.4;
  float rStreak = realNoise(vec3(rp.x * 240.0, rp.y * 14.0, rp.z * 240.0)) * realDetail(240.0) + 0.5 * (1.0 - realDetail(240.0));
  #ifdef REAL_DEBUG
  diffuseColor.rgb = vec3(realCloth, realSkin, realHair);
  #endif
  diffuseColor.rgb *= realCloth * (0.9 + 0.18 * rLow) + realSkin * mix(vec3(1.0), vec3(1.045, 0.965, 0.955), rLow) + realHair * (0.72 + 0.5 * rStreak);
`;

const FRAG_ROUGH = /* glsl */ `
  roughnessFactor = realCloth * clamp(0.84 + 0.12 * rLow, 0.0, 1.0) + realSkin * (0.46 + 0.12 * rLow) + realHair * (0.38 + 0.22 * rStreak);
`;

const FRAG_NORMAL = /* glsl */ `
  {
    // cloth: soft creases running round limbs and the body, then the weave close up
    float crease = (realNoise(vec3(rp.x * 9.0, rp.y * 16.0, rp.z * 9.0)) * 0.7 + realNoise(rp * 37.0) * 0.3) * realDetail(37.0);
    float weave = (sin(rp.x * 2300.0 + sin(rp.y * 2300.0)) * 0.5 + realNoise(rp * 900.0)) * realDetail(900.0);
    // skin: pores
    float pores = realNoise(rp * 1800.0) * realDetail(1800.0);
    float hairH = rStreak * realDetail(240.0);
    float h = realCloth * (crease * 0.007 + weave * 0.0006) + realSkin * pores * 0.00025 + realHair * hairH * 0.002;
    normal = realBump(normal, h, 1.0);
  }
`;

const VERT_PARS = /* glsl */ `
varying vec3 vRealPos;
varying float vSurf;
varying vec3 vHairDir;
#if defined( REAL_SURF_ATTR ) && !defined( REAL_SURF_EXPR )
attribute float aSurf;
#endif
`;

const VERT_MAIN = /* glsl */ `
  vRealPos = position;
  #if defined( REAL_SURF_EXPR )
  vSurf = REAL_SURF_EXPR;
  #elif defined( REAL_SURF_ATTR )
  vSurf = aSurf;
  #else
  vSurf = REAL_SURF;
  #endif
  vHairDir = normalize(normalMatrix * vec3(0.0, -1.0, 0.0));
`;

/**
 * Patches `material` (MeshStandardMaterial) for people. `surf` is a SURF value for the whole
 * material, or 'attr' to read the per-vertex `aSurf` attribute (or the GLSL `surfExpr` instead). `chain` (optional) is an
 * existing onBeforeCompile to run first (the crowd's rig). Returns the material.
 */
export function realPeople(material, surf, { chain = null, key = '', surfExpr = null } = {}) {
  if (OFF || !material?.isMeshStandardMaterial || material.userData.realPeople) return material;
  material.userData.realPeople = true;
  const attr = surf === 'attr';
  material.defines = { ...material.defines, ...(attr ? { REAL_SURF_ATTR: '' } : { REAL_SURF: (+surf).toFixed(1) }), ...(surfExpr ? { REAL_SURF_EXPR: surfExpr } : {}), ...(DEBUG ? { REAL_DEBUG: '' } : {}) };
  material.onBeforeCompile = (shader, renderer) => {
    chain?.(shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <project_vertex>', `${VERT_MAIN}\n#include <project_vertex>`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${DIRECT}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAG_SURFACE}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${FRAG_ROUGH}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FRAG_NORMAL}`);
  };
  material.customProgramCacheKey = () => `real-people:${attr ? 'attr' : surf}:${key}`;
  material.needsUpdate = true;
  return material;
}

/* ------------------------------------------------------------------ rigged models */

const _c = new THREE.Color();

/**
 * Works out, per vertex of a rigged character mesh (one vertex-coloured material, see
 * tools/blender/build_characters.py), whether it's skin, hair or cloth, and stores it as the
 * `aSurf` attribute. Nothing in the files says which is which, so:
 *
 *  - skin colour: the most common colour on the hands (vertices weighted to hand bones);
 *  - hair colour: the most common non-skin colour at the back of the head, at about ear
 *    height (under any hat's brim, where hair shows);
 *  - a vertex is skin if its colour is a shade of the skin colour (same direction in RGB,
 *    0.55–1.15 × as bright), hair if it's a shade of the hair colour *and* it moves with the
 *    head; everything else is cloth (shoes and glasses are on their own glossy material).
 * Returns { skin, hair } (hex or null) for logging, or null if the mesh isn't rigged.
 */
export function classifySurfaces(mesh) {
  const g = mesh.geometry, col = g.attributes.color, pos = g.attributes.position;
  const si = g.attributes.skinIndex, sw = g.attributes.skinWeight, bones = mesh.skeleton?.bones;
  if (!col || !pos || !si || !sw || !bones) return null;
  const boneIdx = (re) => new Set(bones.map((b, i) => (re.test(b.name) ? i : -1)).filter((i) => i >= 0));
  const hands = boneIdx(/hand/i), heads = boneIdx(/^head$/i);
  const n = pos.count;
  const main = (i) => { let b = -1, w = 0; for (let k = 0; k < 4; k++) { const v = sw.getComponent(i, k); if (v > w) { w = v; b = si.getComponent(i, k); } } return b; };
  const key = (i) => `${Math.round(col.getX(i) * 255)},${Math.round(col.getY(i) * 255)},${Math.round(col.getZ(i) * 255)}`;
  const mode = (list) => { const m = new Map(); for (const i of list) m.set(key(i), (m.get(key(i)) || 0) + 1); let best = null, bn = 0; for (const [k, c] of m) if (c > bn) { bn = c; best = k; } return best?.split(',').map((v) => v / 255); };
  const handV = [], headV = [];
  let hy0 = Infinity, hy1 = -Infinity, hz = 0;
  for (let i = 0; i < n; i++) {
    const b = main(i);
    if (hands.has(b)) handV.push(i);
    else if (heads.has(b)) { headV.push(i); const y = pos.getY(i); hy0 = Math.min(hy0, y); hy1 = Math.max(hy1, y); hz += pos.getZ(i); }
  }
  const skin = handV.length ? mode(handV) : null;
  const shadeOf = (c, ref, lo, hi) => {
    if (!ref) return false;
    const lc = Math.hypot(c[0], c[1], c[2]), lr = Math.hypot(ref[0], ref[1], ref[2]);
    if (lc < 1e-4 || lr < 1e-4) return false;
    const cos = (c[0] * ref[0] + c[1] * ref[1] + c[2] * ref[2]) / (lc * lr), t = lc / lr;
    return cos > 0.994 && t > lo && t < hi;
  };
  // the back of the head at about ear height: models face -z, so the back is +z of the head's middle
  let hair = null;
  if (headV.length) {
    const cz = hz / headV.length, ymid = hy0 + (hy1 - hy0) * 0.55, band = (hy1 - hy0) * 0.12;
    const c = [0, 0, 0];
    const back = headV.filter((i) => {
      if (pos.getZ(i) < cz + 0.03 || Math.abs(pos.getY(i) - ymid) > band) return false;
      c[0] = col.getX(i); c[1] = col.getY(i); c[2] = col.getZ(i);
      return !shadeOf(c, skin, 0.5, 1.2);
    });
    hair = back.length > 8 ? mode(back) : null;
  }
  const out = new Float32Array(n), c = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    c[0] = col.getX(i); c[1] = col.getY(i); c[2] = col.getZ(i);
    if (shadeOf(c, skin, 0.55, 1.15)) out[i] = SURF.skin;
    else if (hair && heads.has(main(i)) && shadeOf(c, hair, 0.55, 1.4)) out[i] = SURF.hair;
  }
  g.setAttribute('aSurf', new THREE.BufferAttribute(out, 1));
  const hex = (v) => v && `#${_c.setRGB(v[0], v[1], v[2], THREE.LinearSRGBColorSpace).getHexString()}`;
  return { skin: hex(skin), hair: hex(hair) };
}

/** Upgrades every material of a loaded character model (gltf.scene) in place. */
export function realCharacterModel(root) {
  if (OFF) return;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    if (Array.isArray(m) || !m?.isMeshStandardMaterial) return;
    if (m.name === 'HairCards') m.userData.a2c = true; // photo-head strand cards: keep their coverage at distance (alphaCoverage.js)
    const found = m.name === 'Body' && o.isSkinnedMesh && classifySurfaces(o);
    if (DEBUG) console.log('[realism]', o.name, found);
    if (found) realPeople(m, 'attr');
    else if (m.name === 'Body' || m.name === 'Tee' || m.name === 'Jeans' || m.name === 'Knit') realPeople(m, SURF.cloth); // (Tee/Jeans: photo-head characters' textured clothes; Knit: a balaclava)
  });
}
