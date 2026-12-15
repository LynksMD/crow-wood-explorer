import * as THREE from 'three';

/**
 * Aerial perspective for every material: replaces three.js's fog with exponential height fog
 * that is thicker near the ground and thins with altitude, and glows warmer when you look
 * towards the sun (light scattered forward by the haze).
 *
 * - Works through `scene.fog = new THREE.FogExp2(colour, density)`: `fogColor` and `fogDensity`
 *   are the normal fog uniforms, so the strength can still be changed at runtime.
 * - The height falloff, the sun's direction and its haze colour are compile-time constants
 *   (the sun doesn't move), so this adds no uniforms to any material and no shader variants.
 * - It has to be installed before the first material compiles (Atmosphere does it in its
 *   constructor, which runs before the world is built).
 *
 * Cost: a handful of ALU ops per pixel, the same pass as before (no extra render pass).
 */
let installed = false;

export function installHeightFog({ sunDir, sunHaze = new THREE.Color('#f3d5ab'), falloff = 0.011, sunPower = 7, sunAmount = 0.65 }) {
  if (installed) return;
  installed = true;
  const f = (v) => (Number.isInteger(v) ? `${v}.0` : `${v}`);
  const vec3 = (v) => `vec3(${f(+v.x.toFixed(5))}, ${f(+v.y.toFixed(5))}, ${f(+v.z.toFixed(5))})`;
  const haze = new THREE.Vector3(sunHaze.r, sunHaze.g, sunHaze.b); // linear working colour
  const SC = THREE.ShaderChunk;

  SC.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
	varying float vFogDepth;
	varying vec3 vFogWorldDir;
#endif`;
  // world-space offset from the camera: view-space position rotated back by the view matrix
  SC.fog_vertex = /* glsl */ `
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	vFogWorldDir = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz;
#endif`;
  SC.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	varying vec3 vFogWorldDir;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif`;
  SC.fog_fragment = /* glsl */ `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		// optical depth of exponential height fog along the view ray, integrated analytically
		float fogDist = length( vFogWorldDir );
		vec3 fogRay = vFogWorldDir / max( fogDist, 1e-4 );
		float fogK = ${f(falloff)} * fogRay.y * fogDist;
		float fogHeight = abs( fogK ) > 1e-3 ? ( 1.0 - exp( - fogK ) ) / fogK : 1.0 - 0.5 * fogK;
		float fogOptical = fogDensity * exp( - ${f(falloff)} * max( cameraPosition.y, 0.0 ) ) * fogDist * fogHeight;
		float fogFactor = 1.0 - exp( - fogOptical );
		// forward scattering: haze towards the sun is lit warmer and brighter
		float fogSun = pow( max( dot( fogRay, ${vec3(sunDir)} ), 0.0 ), ${f(sunPower)} );
		vec3 fogCol = mix( fogColor, ${vec3(haze)}, fogSun * ${f(sunAmount)} );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
		vec3 fogCol = fogColor;
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogCol, fogFactor );
#endif`;
}
