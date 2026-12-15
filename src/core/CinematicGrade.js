import * as THREE from 'three';
import { Effect } from 'postprocessing';

/**
 * The game's colour grade. It runs in scene-referred (linear HDR) light, *before* the filmic
 * tone curve, in the same full-screen pass (postprocessing merges effects into one shader, so
 * this is a few ALU ops per pixel, not a pass). It replaces the old saturation and
 * brightness/contrast effects, which ran after tone mapping and flattened surface texture.
 *
 * - Contrast: a power curve on luminance around photographic mid-grey (0.18), applied as a
 *   ratio so hues don't shift. The tone mapper then rolls the highlights off as film does.
 * - Split tone keyed on exposure (stops from mid-grey): deep shade leans slightly cool,
 *   sunlit surfaces slightly warm, the warm/cool separation of late-afternoon footage.
 * - Vibrance: lifts muted colours more than saturated ones, limited so no channel is pushed
 *   below zero (no out-of-gamut neon on signs and painted kit).
 */
const fragment = /* glsl */ `
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;
uniform float uContrast;
uniform float uVibrance;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  const vec3 W = vec3(0.2126, 0.7152, 0.0722);
  vec3 c = max(inputColor.rgb, 0.0);
  float l = max(dot(c, W), 1e-5);
  float lc = 0.18 * pow(l / 0.18, 1.0 + uContrast);
  c *= lc / l;
  float stops = log2(lc / 0.18);
  c *= mix(uShadowTint, uHighlightTint, smoothstep(-2.5, 1.0, stops));
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float l2 = dot(c, W);
  float sat = (mx - mn) / max(mx, 1e-5);
  float k = 1.0 + uVibrance * (1.0 - sat);
  if (mn < l2) k = min(k, l2 / max(l2 - mn, 1e-5)); // keep every channel >= 0
  c = l2 + (c - l2) * k;
  outputColor = vec4(c, inputColor.a);
}
`;

export class CinematicGradeEffect extends Effect {
  constructor({
    shadowTint = new THREE.Color(0.965, 0.985, 1.035),
    highlightTint = new THREE.Color(1.025, 1.0, 0.975),
    contrast = 0.14,
    vibrance = 0.16,
  } = {}) {
    super('CinematicGradeEffect', fragment, {
      uniforms: new Map([
        ['uShadowTint', new THREE.Uniform(new THREE.Vector3(shadowTint.r, shadowTint.g, shadowTint.b))],
        ['uHighlightTint', new THREE.Uniform(new THREE.Vector3(highlightTint.r, highlightTint.g, highlightTint.b))],
        ['uContrast', new THREE.Uniform(contrast)],
        ['uVibrance', new THREE.Uniform(vibrance)],
      ]),
    });
  }
}
