/**
 * A cheaper half-resolution AO upsample for N8AO's compositor.
 *
 * With halfRes on (Medium and High), N8AO computes occlusion at half size, then its compositor
 * brings it back to full size, at every full-size pixel:
 *  - a normal rebuilt from nine depth reads (two each side on both axes, picking the side
 *    that continues the surface);
 *  - a 3×3 neighbourhood of half-size AO texels, each weighted by how close it lies to this
 *    pixel's tangent plane and how alike the normals are (nine depth reads, nine AO reads,
 *    nine exp()).
 * That is ~28 texture reads per pixel at 2520×1575, and with the extra full-screen pass it
 * was over half of the AO's ~4.5 ms on an M4 Air (tools/perf/ablate.mjs: one sample and no
 * denoise still cost ~2.6 ms).
 *
 * Replacement, with the same weights:
 *  - the normal from the nearer neighbour on each axis (four depth reads, the usual
 *    "best neighbour" reconstruction: it also keeps silhouettes from bleeding);
 *  - the 2×2 half-size texels around the pixel, bilinear weights × the same plane-distance ×
 *    normal-agreement test. That is a proper joint-bilateral upsample, so smooth areas get
 *    plain bilinear interpolation instead of a 3×3 box (the AO is denoised and soft anyway).
 * 13 reads and 4 exp() instead of ~28 and 9. ?aoupsample=0 keeps N8AO's own.
 */
const NORMAL_OLD = 'vec3 normal = computeNormal(getWorldPos(depth, vUv), vUv);';
const NORMAL_NEW = 'vec3 normal = computeNormalFast(worldPos, depth, vUv);';
const FN_ANCHOR = '#ifdef NEURAL_UPSAMPLE';
const FN = /* glsl */ `
    vec3 computeNormalFast(vec3 ce, float c0, vec2 vUv) {
      ivec2 p = ivec2(vUv * resolution);
      vec2 px = 1.0 / resolution;
      float l1 = texelFetch(sceneDepth, p - ivec2(1, 0), 0).x;
      float r1 = texelFetch(sceneDepth, p + ivec2(1, 0), 0).x;
      float b1 = texelFetch(sceneDepth, p - ivec2(0, 1), 0).x;
      float t1 = texelFetch(sceneDepth, p + ivec2(0, 1), 0).x;
      vec3 dpdx = abs(l1 - c0) < abs(r1 - c0) ? ce - getWorldPos(l1, vUv - vec2(px.x, 0.0)) : getWorldPos(r1, vUv + vec2(px.x, 0.0)) - ce;
      vec3 dpdy = abs(b1 - c0) < abs(t1 - c0) ? ce - getWorldPos(b1, vUv - vec2(0.0, px.y)) : getWorldPos(t1, vUv + vec2(0.0, px.y)) - ce;
      return normalize(cross(dpdx, dpdy));
    }
`;
const LOOP_START = '        ivec2 halfSize = textureSize(tDiffuse, 0);\n        ivec2 base = min(ivec2(vUv * resolution * 0.5), halfSize - 1);';
const LOOP_END = '        if (totalWeight == 0.0) {\n            texel = texture2D(tDiffuse, vUv);\n        } else {\n            texel /= totalWeight;\n        }';
const LOOP_NEW = /* glsl */ `        ivec2 halfSize = textureSize(tDiffuse, 0);
        vec2 hp = vUv * vec2(halfSize) - 0.5;
        ivec2 base = ivec2(floor(hp));
        vec2 fr = hp - vec2(base);
        for (int x = 0; x <= 1; x++) {
            for (int y = 0; y <= 1; y++) {
                ivec2 p = clamp(base + ivec2(x, y), ivec2(0), halfSize - 1);
                vec2 pUv = (vec2(p) + 0.5) / vec2(halfSize);
                float sampleDepth = texelFetch(downsampledDepth, p, 0).x;
                vec4 sampleInfo = texelFetch(tDiffuse, p, 0);
                vec2 normalXY = sampleInfo.gb * 2.0 - 1.0;
                vec3 normalSample = vec3(normalXY, sqrt(max(1.0 - dot(normalXY, normalXY), 0.0)));
                vec3 worldPosSample = getWorldPos(sampleDepth, pUv);
                float tangentPlaneDist = abs(dot(worldPosSample - worldPos, normal));
                float bilinear = (x == 0 ? 1.0 - fr.x : fr.x) * (y == 0 ? 1.0 - fr.y : fr.y) + 1e-3;
                float weight = bilinear * exp(-tangentPlaneDist / distanceFalloffToUse) * max(dot(normal, normalSample), 0.0);
                totalWeight += weight;
                texel += sampleInfo * weight;
            }
        }
        if (totalWeight < 1e-6) {
            texel = texture2D(tDiffuse, vUv);
        } else {
            texel /= totalWeight;
        }`;

export const AO_UPSAMPLE_ON = typeof location === 'undefined' || new URLSearchParams(location.search).get('aoupsample') !== '0';

/** The compositor shader with the cheaper upsample, or null if N8AO's source isn't as expected. */
export function fastUpsampleShader(src) {
  const a = src.indexOf(LOOP_START), b = src.indexOf(LOOP_END);
  if (!src.includes(NORMAL_OLD) || !src.includes(FN_ANCHOR) || a < 0 || b < a) return null;
  return (src.slice(0, a) + LOOP_NEW + src.slice(b + LOOP_END.length))
    .replace(NORMAL_OLD, NORMAL_NEW)
    .replace(FN_ANCHOR, FN + FN_ANCHOR);
}

/**
 * Patches an N8AOPostPass's standard compositor (and every rebuild of it). `on` can be flipped
 * later with setAOUpsample (A/B in tools/perf/ablate.mjs). Returns whether the patch applied.
 */
export function patchAOUpsample(pass, on = AO_UPSAMPLE_ON) {
  if (!pass || typeof pass.configureEffectCompositer !== 'function') return false;
  pass.__fastUpsample = on;
  const apply = () => {
    const m = pass.standardCompositerMaterial;
    if (!m) return;
    if (m.userData.n8aoSource === undefined) m.userData.n8aoSource = m.fragmentShader;
    const fast = m.userData.fastSource ?? (m.userData.fastSource = fastUpsampleShader(m.userData.n8aoSource));
    const want = pass.__fastUpsample && fast ? fast : m.userData.n8aoSource;
    if (m.fragmentShader !== want) { m.fragmentShader = want; m.needsUpdate = true; }
  };
  const original = pass.configureEffectCompositer;
  pass.configureEffectCompositer = function (...args) {
    const r = original.apply(this, args);
    apply();
    return r;
  };
  pass.__applyFastUpsample = apply;
  apply();
  return !!pass.standardCompositerMaterial?.userData.fastSource;
}

export function setAOUpsample(pass, on) {
  pass.__fastUpsample = on;
  pass.__applyFastUpsample?.();
}
