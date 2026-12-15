import * as THREE from 'three';
import { patchWet, wetKindFor, WET_KEY } from './wetSurface.js';

/**
 * Material for flat ground-level surfaces (roads, pavements, kerbs, paths, markings).
 *  - Textures are projected from above in world space (no stretching, seamless between pieces).
 *  - The mesh's uv attribute carries (distance along, position across 0..1) so the shader can
 *    add gutter grime, kerb bevels or crumbly path edges.
 *  - Layers are drawn in a fixed order with polygon offset, so overlapping surfaces never flicker.
 *  - Rain wets them (darker, glossier, puddles in low spots and along kerbs): wetSurface.js.
 */
export function surfaceMaterial({ textures, tex, color = '#ffffff', scale = 4, order = 1, edge = 'none', roughness = 0.9, normalScale = 1, extra = '' }) {
  const mat = new THREE.MeshStandardMaterial({
    color,
    map: textures?.get(tex, 'diff') || null,
    normalMap: textures?.get(tex, 'nor') || null,
    roughnessMap: textures?.get(tex, 'rough') || null,
    normalScale: new THREE.Vector2(normalScale, normalScale),
    roughness,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -1 - order * 0.5,
    polygonOffsetUnits: -4 * order,
  });
  const avg = textures?.average(tex);
  mat.userData.order = order;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTexScale = { value: 1 / scale };
    shader.uniforms.uAvgLum = { value: avg ? avg.r * 0.3 + avg.g * 0.59 + avg.b * 0.11 : 0.5 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTexScale;\nvarying vec2 vRoad;\nvarying vec2 vWXZ;')
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vRoad = uv;
        vWXZ = (modelMatrix * vec4(position, 1.0)).xz;
        #ifdef USE_MAP
          vMapUv = vWXZ * uTexScale;
        #endif
        #ifdef USE_NORMALMAP
          vNormalMapUv = vWXZ * uTexScale;
        #endif
        #ifdef USE_ROUGHNESSMAP
          vRoughnessMapUv = vWXZ * uTexScale;
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vRoad; varying vec2 vWXZ; uniform float uAvgLum;
        float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }`,
      )
      .replace('#include <map_fragment>', `#include <map_fragment>\n${EDGE[edge] || ''}\n${extra}`);
    patchWet(shader, wetKind, 'vWXZ', 'min(vRoad.y, 1.0 - vRoad.y)');
  };
  const wetKind = wetKindFor(tex, edge);
  mat.customProgramCacheKey = () => `surface-${edge}-${!!mat.map}-${!!mat.normalMap}-${!!mat.roughnessMap}-${extra.length}-${WET_KEY}-${wetKind}`;
  return mat;
}

const EDGE = {
  // Darker, grimier strips along the gutters, faint wheel tracks, and large-scale patching.
  carriageway: `
    float e = min(vRoad.y, 1.0 - vRoad.y);
    diffuseColor.rgb *= mix(0.72, 1.0, smoothstep(0.0, 0.07, e));
    float track = smoothstep(0.08, 0.0, abs(abs(vRoad.y - 0.5) - 0.24));
    diffuseColor.rgb *= 1.0 - track * 0.07;
    float patchN = vnoise(vWXZ * 0.08) * 0.6 + vnoise(vWXZ * 0.31) * 0.4;
    diffuseColor.rgb *= mix(0.88, 1.1, patchN);`,
  // Kerbstone seen from above: gutter shadow at the road side, light top, bevel at the back.
  kerb: `
    float k = vRoad.y;
    diffuseColor.rgb *= mix(0.45, 1.0, smoothstep(0.0, 0.28, k));
    diffuseColor.rgb *= mix(1.15, 1.0, smoothstep(0.35, 0.9, k));
    diffuseColor.rgb *= mix(1.0, 0.8, smoothstep(0.85, 1.0, k));
    diffuseColor.rgb *= 0.94 + 0.12 * step(0.5, fract(vRoad.x / 0.915)); // individual kerbstones`,
  pavement: `
    float e = min(vRoad.y, 1.0 - vRoad.y);
    diffuseColor.rgb *= mix(0.86, 1.0, smoothstep(0.0, 0.12, e));
    diffuseColor.rgb *= mix(0.92, 1.06, vnoise(vWXZ * 0.15));`,
  // Tarmac footpath with precast concrete edging on both sides (Crow Wood Park Street View
  // 2015/2021: pale edging units, ~915 mm long, a dark joint where the tarmac meets them, grit
  // and grass creeping onto the outer edge). The tarmac darkens with grime towards the edging
  // and has the odd darker patch repair. All in the shader: no extra geometry.
  parkpath: `
    float e = min(vRoad.y, 1.0 - vRoad.y);
    diffuseColor.rgb *= mix(0.92, 1.06, vnoise(vWXZ * 0.12));
    diffuseColor.rgb *= mix(0.86, 1.0, smoothstep(0.04, 0.17, e));
    float pr = vnoise(vWXZ * 0.33 + 7.3);
    diffuseColor.rgb *= 1.0 - 0.08 * smoothstep(0.74, 0.77, pr);
    float kerbE = 1.0 - smoothstep(0.035, 0.043, e);
    float unitId = h21(vec2(floor(vRoad.x / 0.915), step(0.5, vRoad.y)));
    float fx = max(fwidth(vRoad.x), 1e-4);
    float joint = (1.0 - smoothstep(0.0, 0.012 + fx, abs(fract(vRoad.x / 0.915 + 0.5) - 0.5) * 0.915)) * (1.0 - smoothstep(0.03, 0.12, fx));
    vec3 conc = vec3(0.44, 0.43, 0.40) * (0.88 + 0.12 * unitId) * (0.86 + 0.24 * vnoise(vWXZ * 3.0));
    conc *= 1.0 - joint * 0.4;
    conc *= mix(0.72, 1.0, smoothstep(0.0, 0.01, e));
    float creep = smoothstep(0.5, 0.8, vnoise(vWXZ * 1.6)) * (1.0 - smoothstep(0.004, 0.022, e));
    conc = mix(conc, vec3(0.16, 0.22, 0.09), creep * 0.65);
    diffuseColor.rgb = mix(diffuseColor.rgb, conc, kerbE);
    diffuseColor.rgb *= 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.005 + fwidth(e), abs(e - 0.039)));`,
  // Irregular worn edges that fade into the grass (paths across the park, woodland tracks).
  crumble: `
    float e = min(vRoad.y, 1.0 - vRoad.y);
    float n = vnoise(vWXZ * 2.3) * 0.6 + vnoise(vWXZ * 7.1) * 0.4;
    float edgeA = smoothstep(0.0, 0.1, e - (n - 0.5) * 0.1);
    // dithered cut-out: reads as a soft, ragged edge without needing transparency or MSAA
    if (edgeA < h21(floor(gl_FragCoord.xy)) * 0.9 + 0.05) discard;
    diffuseColor.rgb *= mix(0.82, 1.0, smoothstep(0.0, 0.3, e));`,
  // Road paint: bright white, slightly worn by the asphalt texture underneath.
  paint: `
    float wear = vnoise(vWXZ * 1.7) * 0.5 + vnoise(vWXZ * 9.0) * 0.5;
    diffuseColor.rgb *= mix(0.72, 1.0, smoothstep(0.15, 0.6, wear)); // vertex colour applied after`,
};
