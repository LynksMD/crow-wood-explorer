import * as THREE from 'three';

/**
 * Ambient occlusion on indirect light only.
 *
 * N8AO is a post pass: it multiplies the finished image, so a sunlit wall next to a hedge was
 * darkened as much as one in shade. Physically, occlusion only blocks the sky and bounce light
 * (the "fill"); the sun is already handled by the shadow map. A fully sunlit pixel should barely
 * change, a pixel in shade should take the whole effect.
 *
 * How:
 *  1. Lit materials write the share of their light that is indirect (sky / environment /
 *     hemisphere, diffuse and specular) into the alpha of the scene buffer. Only opaque
 *     materials, so blending is unaffected (their alpha is otherwise always 1).
 *  2. N8AO's compositor scales the occlusion by that alpha and writes alpha 1.
 *  final = direct + indirect × ao  ==  colour × mix(1, ao, indirectShare), so this is exact
 *  (N8AO runs before tone mapping, on linear HDR values).
 *
 * Materials opt in with the AO_INDIRECT define (tagMaterials). Untagged ones (custom shader
 * materials, transparent ones, character models whose materials are shared with the menu's
 * transparent preview canvas) write alpha 1 and get full AO exactly as before.
 */
const OUT = 'gl_FragColor = vec4( outgoingLight, diffuseColor.a );';
if (!THREE.ShaderChunk.opaque_fragment.includes('AO_INDIRECT')) {
  THREE.ShaderChunk.opaque_fragment = THREE.ShaderChunk.opaque_fragment.replace(OUT, `
#if defined( AO_INDIRECT ) && defined( OPAQUE ) && ( defined( STANDARD ) || defined( LAMBERT ) || defined( PHONG ) || defined( TOON ) )
  // share of this pixel's light that came from the sky / environment (what AO may darken)
  diffuseColor.a = clamp( luminance( reflectedLight.indirectDiffuse + reflectedLight.indirectSpecular ) / max( luminance( outgoingLight ), 1e-5 ), 0.0, 1.0 );
#endif
${OUT}`);
}

const LIT = (m) => m && !m.transparent && (m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isMeshToonMaterial);

/** Opts every lit, opaque material under `root` into AO-on-indirect. Call before compiling. */
export function tagMaterials(root) {
  let n = 0;
  root.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!LIT(m) || m.defines?.AO_INDIRECT !== undefined) continue;
      m.defines = { ...(m.defines || {}), AO_INDIRECT: '' };
      m.needsUpdate = true;
      n++;
    }
  });
  return n;
}

const MIX = 'mix(sceneTexel.rgb, aoApplied, 1.0 - finalAo), sceneTexel.a)';
const patchShader = (mat) => {
  if (!mat || mat.userData.aoIndirect || !mat.fragmentShader.includes(MIX)) return;
  mat.fragmentShader = mat.fragmentShader.replaceAll(MIX, 'mix(sceneTexel.rgb, aoApplied, (1.0 - finalAo) * sceneTexel.a), 1.0)');
  mat.userData.aoIndirect = true;
  mat.needsUpdate = true;
};

/**
 * Makes an N8AOPostPass scale its occlusion by the indirect share in the scene buffer's alpha.
 * N8AO rebuilds its compositor when some settings change (e.g. halfRes), so the rebuild is wrapped.
 */
export function patchN8AO(pass) {
  if (!pass || typeof pass.configureEffectCompositer !== 'function') return false;
  const apply = () => { patchShader(pass.standardCompositerMaterial); patchShader(pass.neuralCompositerMaterial); };
  const original = pass.configureEffectCompositer;
  pass.configureEffectCompositer = function (...args) {
    const r = original.apply(this, args);
    apply();
    return r;
  };
  apply();
  return !!pass.standardCompositerMaterial?.userData.aoIndirect;
}
