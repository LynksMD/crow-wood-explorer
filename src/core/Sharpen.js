import { Uniform } from 'three';
import { Effect, EffectAttribute } from 'postprocessing';

/**
 * Contrast-adaptive sharpening (after AMD FidelityFX CAS, MIT; written from its published
 * description). It runs in the final colour pass, so it costs four extra texture reads per pixel
 * and no extra pass.
 *
 * Its job: when dynamic resolution renders below the display's resolution, the browser
 * stretches the canvas with a soft bilinear filter. This restores edge contrast before that
 * stretch. `strength` is 0 at full resolution, where it's skipped.
 *
 * CAS is defined on 0–1 colour, and this runs on the HDR scene before tone mapping, so the
 * per-pixel sharpening amount is computed on c / (1 + c). The weights are then applied to the
 * HDR values, a normalised filter, so bright areas keep their energy.
 */
const fragment = /* glsl */`
uniform float strength;

vec3 casCompress(vec3 c) { return c / (1.0 + c); }

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (strength <= 0.0) { outputColor = inputColor; return; }
  vec3 e = inputColor.rgb;
  vec3 b = texture2D(inputBuffer, uv + vec2(0.0, texelSize.y)).rgb;
  vec3 d = texture2D(inputBuffer, uv - vec2(texelSize.x, 0.0)).rgb;
  vec3 f = texture2D(inputBuffer, uv + vec2(texelSize.x, 0.0)).rgb;
  vec3 h = texture2D(inputBuffer, uv - vec2(0.0, texelSize.y)).rgb;
  vec3 cb = casCompress(b), cd = casCompress(d), ce = casCompress(e), cf = casCompress(f), ch = casCompress(h);
  vec3 mn = min(ce, min(min(cb, cd), min(cf, ch)));
  vec3 mx = max(ce, max(max(cb, cd), max(cf, ch)));
  // less sharpening where the neighbourhood already spans the range (no ringing on hard edges)
  vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, 1e-4), 0.0, 1.0));
  vec3 w = -amp * mix(0.06, 0.15, strength);
  vec3 res = (e + (b + d + f + h) * w) / (1.0 + 4.0 * w);
  outputColor = vec4(max(res, vec3(0.0)), inputColor.a);
}
`;

export class SharpenEffect extends Effect {
  constructor({ strength = 0 } = {}) {
    super('SharpenEffect', fragment, {
      attributes: EffectAttribute.CONVOLUTION,
      uniforms: new Map([['strength', new Uniform(strength)]]),
    });
  }

  get strength() { return this.uniforms.get('strength').value; }
  set strength(v) { this.uniforms.get('strength').value = v; }
}

/**
 * Sharpening for a canvas rendered at `scale` pixels per CSS pixel on a `dpr` display:
 * none when the browser barely stretches it, full strength at about 1.8× stretch.
 */
export function sharpenFor(scale, dpr) {
  const k = dpr / Math.max(scale, 0.1);
  return Math.min(1, Math.max(0, (k - 1.2) / 0.6));
}
