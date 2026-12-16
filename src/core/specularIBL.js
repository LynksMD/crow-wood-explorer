import { ShaderChunk } from 'three';

/**
 * Stronger sky reflections on smooth surfaces, without brighter shade.
 *
 * The environment map (the captured sky, Atmosphere.captureEnvironment) lights every material
 * twice: as diffuse fill (irradiance) and as reflections (radiance). Both are scaled by
 * scene.environmentIntensity, which is kept low (0.22) so the shade stays deep and the sun
 * reads as late afternoon. That also left glass, car paint, wet tarmac and glossy kit
 * reflecting a sky about a quarter as bright as the real one: matte, "CG" surfaces.
 *
 * This raises only the reflection, by up to SPEC_IBL_BOOST on mirror-smooth surfaces, falling
 * to 1 (unchanged) at roughness 1, so grass, brick and dry tarmac look exactly as before. It's
 * a constant in the shader: one multiply, no uniform, nothing to set per material. The night
 * still darkens it, because it follows environmentIntensity (DayNight.js lowers that).
 *
 * Imported for its side effect by Graphics.js, before any material compiles.
 * ?specibl=0 turns it off (A/B).
 */
export const SPEC_IBL_BOOST = 2.6;

const off = typeof location !== 'undefined' && new URLSearchParams(location.search).get('specibl') === '0';
const KEY = 'vec3 getIBLRadiance(';
const src = ShaderChunk.envmap_physical_pars_fragment;
const at = src.indexOf(KEY);
const ret = 'return envMapColor.rgb * envMapIntensity;';
const end = at < 0 ? -1 : src.indexOf(ret, at);
if (!off && end > 0 && !src.includes('SPEC_IBL_BOOST')) {
  ShaderChunk.envmap_physical_pars_fragment = src.slice(0, end)
    + `return envMapColor.rgb * envMapIntensity * mix( ${SPEC_IBL_BOOST.toFixed(2)} /* SPEC_IBL_BOOST */, 1.0, roughness );`
    + src.slice(end + ret.length);
} else if (!off && end < 0) {
  console.warn('[graphics] specularIBL: three.js chunk changed, reflections not boosted');
}
