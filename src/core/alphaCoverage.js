import * as THREE from 'three';

/**
 * Alpha-tested cut-outs (leaves, railings, wire fences, goal nets) without MSAA.
 *
 * With 4× MSAA these materials use alpha-to-coverage. High runs SMAA instead (MSAA cost ~8 ms
 * of the scene pass on an M4 Air), and a plain `alpha < 0.5` test breaks down once a texture is
 * minified: its mip levels average thin wires with the transparent gaps around them, the
 * averaged alpha drops under the threshold, and distant fences fall apart into dashes, nets
 * into moiré, railings into stripes.
 *
 * Two fixes, per material, chosen with `material.userData.a2c`:
 * - `true` (leaves): scale alpha up with the mip level, so a canopy keeps its coverage at
 *   distance instead of thinning out (Ben Golus, "Anti-aliased alpha test").
 * - `'wire'` (railings, fences, nets): close up (mip < 1) the same crisp cut-out as before,
 *   smoothed by SMAA. As the texture minifies, the cut-out fades into alpha blending of the mip's
 *   averaged alpha, which *is* the wires' coverage, so a distant fence becomes a faint, even haze
 *   instead of dashes or moiré. These materials are drawn as transparent (after the opaque scene)
 *   and still write depth. An ordered-dither "screen door" was tried first: it fixed the dashes
 *   but left a noisy, too-dark dotted band (tools/perf/cutouts.mjs).
 *
 * Both need the material's colour map (`USE_MAP`) to know the mip level; anything else keeps
 * the plain test. With MSAA on, three's own alpha-to-coverage path is used unchanged.
 */
const chunk = /* glsl */`
#ifdef USE_ALPHATEST

	#ifdef ALPHA_TO_COVERAGE

	diffuseColor.a = smoothstep( alphaTest, alphaTest + fwidth( diffuseColor.a ), diffuseColor.a );
	if ( diffuseColor.a == 0.0 ) discard;

	#elif defined( USE_MAP ) && ( defined( ALPHA_MIP_KEEP ) || defined( ALPHA_FAR_BLEND ) )

	{
		vec2 texel = vMapUv * vec2( textureSize( map, 0 ) );
		vec2 dx = dFdx( texel ), dy = dFdy( texel );
		float mip = max( 0.0, 0.5 * log2( max( dot( dx, dx ), dot( dy, dy ) ) ) );
		#ifdef ALPHA_FAR_BLEND
		// near: the crisp cut-out; minified: the mip's averaged alpha, blended (the material is
		// transparent), which is the wire's true coverage: a faint, even haze at distance
		float far = smoothstep( 0.0, 1.25, mip );
		float cut = step( alphaTest, diffuseColor.a * ( 1.0 + mip * 0.25 ) );
		// the far alpha comes from the worst axis's mip: anisotropic filtering samples a sharper mip
		// for panels seen edge-on, whose bars then alias into stripes
		float avg = textureLod( map, vMapUv, mip ).a * opacity;
		diffuseColor.a = mix( cut, avg, far );
		if ( diffuseColor.a < 0.03 ) discard;
		#else
		if ( diffuseColor.a * ( 1.0 + mip * 0.25 ) < alphaTest ) discard;
		#endif
	}

	#else

	if ( diffuseColor.a < alphaTest ) discard;

	#endif

#endif
`;

let installed = false;
/** Replaces three's alpha-test chunk (idempotent). Must run before any material compiles. */
export function installAlphaCoverage() {
  if (installed) return;
  installed = true;
  THREE.ShaderChunk.alphatest_fragment = chunk;
}

/**
 * Sets a material up for the current anti-aliasing: alpha-to-coverage with MSAA, else the
 * mip-aware test above. Returns true if the material needs recompiling.
 */
export function configureAlphaCoverage(m, msaa) {
  const kind = m?.userData?.a2c;
  if (!kind) return false;
  const a2c = msaa > 0;
  const want = a2c ? null : kind === 'wire' ? 'ALPHA_FAR_BLEND' : 'ALPHA_MIP_KEEP';
  const d = (m.defines ||= {});
  const has = 'ALPHA_FAR_BLEND' in d ? 'ALPHA_FAR_BLEND' : 'ALPHA_MIP_KEEP' in d ? 'ALPHA_MIP_KEEP' : null;
  if (m.alphaToCoverage === a2c && has === want) return false;
  m.alphaToCoverage = a2c;
  delete d.ALPHA_FAR_BLEND; delete d.ALPHA_MIP_KEEP;
  if (want) d[want] = '';
  m.transparent = want === 'ALPHA_FAR_BLEND';
  m.needsUpdate = true;
  return true;
}

installAlphaCoverage(); // on import: World imports this before any of its materials compile
