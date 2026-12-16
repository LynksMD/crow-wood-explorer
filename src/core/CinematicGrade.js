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
 * - Split tone keyed on exposure (stops from mid-grey): shade leans teal, sunlit surfaces lean
 *   gold, the warm/cool separation of late-afternoon footage (and of big open-world games).
 * - Hue work (the "realism" pass, December 2026): pure, saturated greens are what make grass
 *   and hedges read as a video game; real foliage in low sun sits towards olive and yellow.
 *   Greens are pulled a little towards yellow and lose some of their excess saturation, and
 *   blues (the sky, shade on white walls) gain a little depth.
 * - Vibrance: lifts muted colours more than saturated ones, limited so no channel is pushed
 *   below zero (no out-of-gamut neon on signs and painted kit).
 */
const fragment = /* glsl */ `
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;
uniform float uContrast;
uniform float uVibrance;
uniform float uGreen;
uniform float uBlue;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  const vec3 W = vec3(0.2126, 0.7152, 0.0722);
  vec3 c = max(inputColor.rgb, 0.0);
  float l = max(dot(c, W), 1e-5);
  float lc = 0.18 * pow(l / 0.18, 1.0 + uContrast);
  c *= lc / l;
  float stops = log2(lc / 0.18);
  c *= mix(uShadowTint, uHighlightTint, smoothstep(-2.5, 1.0, stops));
  // greens towards olive: how much green leads the other two, as a share of the pixel
  float lead = max(c.g - max(c.r, c.b), 0.0) / max(c.g, 1e-5);
  c.r += c.g * lead * uGreen * 0.32;
  c.g -= c.g * lead * uGreen * 0.1;
  // deeper blues
  float blue = max(c.b - max(c.r, c.g), 0.0) / max(c.b, 1e-5);
  c.rg *= 1.0 - blue * uBlue * 0.3;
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
    shadowTint = new THREE.Color(0.94, 0.985, 1.06),
    highlightTint = new THREE.Color(1.05, 1.0, 0.94),
    contrast = 0.34,
    vibrance = 0.2,
    green = 0.7,
    blue = 1,
  } = {}) {
    super('CinematicGradeEffect', fragment, {
      uniforms: new Map([
        ['uShadowTint', new THREE.Uniform(new THREE.Vector3(shadowTint.r, shadowTint.g, shadowTint.b))],
        ['uHighlightTint', new THREE.Uniform(new THREE.Vector3(highlightTint.r, highlightTint.g, highlightTint.b))],
        ['uContrast', new THREE.Uniform(contrast)],
        ['uVibrance', new THREE.Uniform(vibrance)],
        ['uGreen', new THREE.Uniform(green)],
        ['uBlue', new THREE.Uniform(blue)],
      ]),
    });
  }
}

/**
 * Film stock and lens, after tone mapping (display-referred, 0–1), in the same merged pass:
 *
 * - Grain: fine, animated, strongest in the mid-tones and nearly gone in the blacks and
 *   whites, as on film. It's what stops large flat areas (tarmac, sky) looking computer-clean.
 *   Amplitude is about 1.5% of the signal, under SMAA's edge threshold, so it doesn't make
 *   anti-aliasing find false edges.
 * - Toe: the deepest shadows are held slightly off black with a cool tint, and the brightest
 *   highlights pick up a touch of warmth (a printed-film shoulder).
 * ?grain=0 turns the grain off (A/B and screenshots that are compared pixel by pixel).
 */
const filmFragment = /* glsl */ `
uniform float uTime;
uniform float uGrain;

float filmHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = inputColor.rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // toe and shoulder
  c = mix(vec3(0.010, 0.013, 0.018), vec3(1.0), c);
  c = mix(c, c * vec3(1.012, 1.0, 0.982), smoothstep(0.6, 1.0, l));
  if (uGrain > 0.0) {
    vec2 px = floor(uv * resolution);
    float n = filmHash(px + fract(uTime * 7.31) * 1931.0) + filmHash(px.yx * 1.37 + fract(uTime * 3.17) * 719.0) - 1.0;
    c += n * uGrain * (l * (1.0 - l) * 4.0 * 0.85 + 0.15);
  }
  outputColor = vec4(c, inputColor.a);
}
`;

export class FilmEffect extends Effect {
  constructor({ grain = 0.015 } = {}) {
    const off = typeof location !== 'undefined' && new URLSearchParams(location.search).get('grain') === '0';
    super('FilmEffect', filmFragment, {
      uniforms: new Map([
        ['uTime', new THREE.Uniform(0)],
        ['uGrain', new THREE.Uniform(off ? 0 : grain)],
      ]),
    });
  }

  update(renderer, inputBuffer, dt = 0) {
    const u = this.uniforms.get('uTime');
    u.value = (u.value + (dt || 1 / 60)) % 1000;
  }
}
