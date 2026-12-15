/**
 * Wet ground for the weather (src/world/weather.js): one set of shared uniforms, patched into the
 * road / pavement / path / ground materials with onBeforeCompile, so changing the weather never
 * recompiles a shader. Ported from the method in .claude/skills/threejs-precipitation-surfaces
 * (WebGPU/TSL there; plain GLSL chunks here, written from scratch).
 *
 * Per pixel, only while uWet > 0 (a uniform branch, so dry weather costs nothing):
 *  - wetness darkens porous albedo (wet asphalt ≈ half as bright), drops roughness and lets
 *    water fill the micro-relief (the normal map flattens a little);
 *  - puddles collect where a world-space low-frequency field is lowest, plus along kerbs
 *    (carriageway gutters); they grow as the ground gets wetter and shrink as it dries;
 *    inside them roughness collapses towards a mirror and the normal is the flat water surface;
 *  - while it rains (and the preset allows it), rings spread on the puddles: analytic ripples,
 *    one per cell with a random centre and phase, slopes from the ring's own derivative
 *    (no texture), faded out by the pixel footprint so they never alias into shimmer;
 *  - the environment (sky) reflection is boosted in water: the scene's environment is dimmed
 *    to act as fill light (environmentIntensity 0.3), but a puddle mirrors the sky at its real
 *    brightness.
 *
 * ?weather=off compiles none of this (for A/B frame-time checks).
 */

export const weatherUniforms = {
  uWet: { value: 0 }, // surface wetness 0..1 (puddles from ~0.4)
  uRain: { value: 0 }, // rain falling now 0..1 (ripple density)
  uRipple: { value: 1 }, // 0 on Low: no ripple normals
  uWTime: { value: 0 }, // the weather clock, shared with the rain streaks and splashes
  uWetSky: { value: 2 }, // environment reflection multiplier in standing water
};

export const WET_OFF = typeof location !== 'undefined' && new URLSearchParams(location.search).get('weather') === 'off';

/**
 * Per-surface response. dark: albedo multiplier when soaked. rough: roughness when soaked.
 * puddle: how readily puddles form (0 none … 1 freely). gutter: puddles along the strip edges
 * (vRoad.y near 0 or 1: kerbs of a carriageway).
 */
export const WET_KINDS = {
  asphalt: { dark: 0.5, rough: 0.32, puddle: 1, gutter: 0, gloss: 1 },
  carriageway: { dark: 0.5, rough: 0.32, puddle: 1, gutter: 1, gloss: 1 },
  concrete: { dark: 0.62, rough: 0.36, puddle: 0.7, gutter: 0, gloss: 1 },
  slabs: { dark: 0.6, rough: 0.4, puddle: 0.55, gutter: 0, gloss: 1 },
  kerb: { dark: 0.62, rough: 0.4, puddle: 0, gutter: 0, gloss: 1 },
  paint: { dark: 0.8, rough: 0.26, puddle: 1, gutter: 0, gloss: 1 },
  dirt: { dark: 0.55, rough: 0.4, puddle: 0.9, gutter: 0, gloss: 0.6 },
  // wet grass is darker, not shiny: blades don't hold a film of water you can see from afar
  lawn: { dark: 0.72, rough: 0.9, puddle: 0, gutter: 0, gloss: 0 },
  // the ground plane (ground.js): grass, woodland floor and hard ground blended by its mask
  ground: { dark: 'mix(0.72, 0.6, surfW.b)', rough: 'mix(0.9, 0.4, surfW.b)', puddle: 'surfW.b * 0.6', gutter: 0, gloss: 'surfW.b' },
};

const f = (x) => (typeof x === 'string' ? `(${x})` : Number.isInteger(x) ? `${x}.0` : String(x));

const COMMON = /* glsl */`
uniform float uWet, uRain, uRipple, uWTime, uWetSky;
float wHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
vec3 wHash3(vec2 p) { return vec3(wHash(p), wHash(p + 17.31), wHash(p + 41.77)); }
float wNoise(vec2 p) {
  vec2 i = floor(p), u = fract(p); u = u * u * (3.0 - 2.0 * u);
  return mix(mix(wHash(i), wHash(i + vec2(1, 0)), u.x), mix(wHash(i + vec2(0, 1)), wHash(i + vec2(1, 1)), u.x), u.y);
}
// where water collects: low-frequency dips with a ragged edge
float wPuddleField(vec2 x) {
  return wNoise(x * 0.09) * 0.55 + wNoise(x * 0.31 + 3.1) * 0.3 + wNoise(x * 1.7 + 7.7) * 0.15;
}
// slope (d/dx, d/dz) of the ripple height field: one expanding ring per cell
vec2 wRippleLayer(vec2 p, float t, float cell, float rate) {
  vec2 g = vec2(0.0);
  vec2 c0 = floor(p / cell);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = c0 + vec2(float(i), float(j));
    vec3 h = wHash3(c);
    float life = fract(t * rate + h.z);
    vec2 d = p - (c + 0.2 + 0.6 * h.xy) * cell;
    float dist = length(d);
    float x = (dist - life * cell * 0.85) / (0.012 + 0.03 * life);   // ring band, widening as it spreads
    float env = (1.0 - life) * (1.0 - life);
    // height = env * exp(-x²) * sin(2.6x): its derivative along the radius, per metre
    float e = exp(-x * x);
    float dh = env * e * (2.6 * cos(2.6 * x) - 2.0 * x * sin(2.6 * x)) / (0.012 + 0.03 * life);
    g += dh * d / max(dist, 1e-4);
  }
  return g;
}
vec2 wRippleGrad(vec2 p, float t, float rain) {
  return wRippleLayer(p, t, 0.42, 1.3) * 0.0025 + wRippleLayer(p + 7.3, t + 0.37, 0.31, 1.7) * 0.002 * step(0.45, rain);
}
`;

function apply(k, wxz, gutterExpr) {
  return /* glsl */`
float wetSpec = 0.0;
if (uWet > 0.001) {
  vec2 wp = ${wxz};
  float wet = uWet;
  float soak = smoothstep(0.0, 0.6, wet);
  // puddles: the low spots first, more as it gets wetter
  float field = wPuddleField(wp) + ${f(k.gutter * 0.38)} * (1.0 - smoothstep(0.0, 0.09, ${gutterExpr}));
  float th = 1.08 - 0.42 * smoothstep(0.35, 1.0, wet) * ${f(k.puddle)};
  float pud = ${k.puddle !== 0 ? 'smoothstep(th, th + 0.05, field)' : '0.0'};
  diffuseColor.rgb *= mix(1.0, ${f(k.dark)}, soak) * mix(1.0, 0.8, pud);
  roughnessFactor = mix(roughnessFactor, min(roughnessFactor, ${f(k.rough)}), soak);
  roughnessFactor = mix(roughnessFactor, 0.04, pud);
  vec3 flatN = normalize(vNormal);
  normal = normalize(mix(normal, flatN, soak * 0.25 + pud * 0.65));
  if (pud > 0.01 && uRipple * uRain > 0.01) {
    float fw = length(fwidth(wp));
    float sharp = 1.0 - smoothstep(0.006, 0.03, fw); // the rings fade before they're smaller than a pixel
    if (sharp > 0.0) {
      vec2 g = wRippleGrad(wp, uWTime, uRain) * uRain * sharp;
      vec3 nW = normalize(vec3(-g.x, 1.0, -g.y));
      normal = normalize(mix(normal, normalize((viewMatrix * vec4(nW, 0.0)).xyz), pud));
    }
  }
  // specular antialiasing: normal variation under the pixel becomes roughness
  vec3 dn = fwidth(normal);
  roughnessFactor = max(roughnessFactor, min(0.6, sqrt(dot(dn, dn)) * 1.2));
  wetSpec = max(soak * 0.4, pud) * ${f(k.gloss)};
}
`;
}

const BOOST = /* glsl */`
#include <lights_fragment_maps>
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  radiance *= 1.0 + (uWetSky - 1.0) * wetSpec;
#endif
`;

/**
 * Patches a MeshStandardMaterial shader (call from onBeforeCompile, after any other patching).
 * kind: a WET_KINDS key. wxz: GLSL expression for the world xz of the pixel. gutter: GLSL
 * expression for the distance (0..0.5) to the nearest strip edge, for gutter puddles.
 */
export function patchWet(shader, kind, wxz, gutter = '1.0') {
  if (WET_OFF) return;
  const k = WET_KINDS[kind] || WET_KINDS.asphalt;
  Object.assign(shader.uniforms, weatherUniforms);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${COMMON}`)
    // (anchored on the chunk *after* the normal maps: some materials replace normal_fragment_maps)
    .replace('#include <clearcoat_normal_fragment_begin>', `${apply(k, wxz, gutter)}\n#include <clearcoat_normal_fragment_begin>`)
    .replace('#include <lights_fragment_maps>', BOOST);
}

/** Wet kind for a surfaceMaterial, from its texture and edge treatment. */
export function wetKindFor(tex, edge) {
  if (edge === 'paint') return 'paint';
  if (edge === 'kerb') return 'kerb';
  if (edge === 'carriageway') return 'carriageway';
  if (tex === 'grass') return 'lawn';
  if (tex === 'dirt') return 'dirt';
  if (tex === 'slabs' || tex === 'pavement') return 'slabs';
  if (tex === 'concrete') return 'concrete';
  return 'asphalt';
}

/** Cache-key suffix, so wet and dry-only builds of the same material never share a program. */
export const WET_KEY = WET_OFF ? 'dry' : 'wet1';
