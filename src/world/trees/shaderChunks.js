/**
 * GLSL shared by the trees, hedges and grass (re-exported from vegetation.js, where grass.js
 * imports them).
 */

/**
 * Leaf cards and grass blades keep one soft "volumetric" normal on both faces, so from behind
 * the normal can point away from the camera. Specular is then evaluated at a grazing angle and
 * the whole card turns into a pale, sky-coloured sheet (the "ghost cards" in the canopies).
 * Bend such normals back until they face the viewer slightly; lit-side normals are unchanged.
 */
export const FACE_VIEWER = `
{
  vec3 toEye = normalize( vViewPosition );
  normal = normalize( normal + toEye * max( 0.0, 0.2 - dot( normal, toEye ) ) );
}`;

/**
 * Shared wind (GLSL): a steady south-westerly (the prevailing wind here) with gusts that roll
 * across the park towards the north-east at about 8 m/s, so neighbouring trees, hedges and the
 * grass between them pick up the same gust one after another instead of each swaying on its own.
 * windGust() is 0 (calm) … 1 (gust); WIND_DIR is the direction the air moves (+x east, +z south).
 */
export const WIND_GLSL = `
const vec2 WIND_DIR = vec2(0.7071, -0.7071);
float windGust(vec2 p, float t) {
  float s = dot(p, WIND_DIR);
  float a = 0.5 + 0.5 * sin(s * 0.06 - t * 0.5);
  float b = 0.5 + 0.5 * sin(s * 0.023 - t * 0.19 + dot(p, vec2(0.011, 0.017)));
  return a * a * (0.35 + 0.65 * b);
}
// the wind direction in the mesh's own (instance-local) frame
vec3 windLocal() {
  #ifdef USE_INSTANCING
    return normalize(transpose(mat3(instanceMatrix)) * vec3(WIND_DIR.x, 0.0, WIND_DIR.y));
  #else
    return vec3(WIND_DIR.x, 0.0, WIND_DIR.y);
  #endif
}`;

/**
 * Alpha fade for leaf cards seen almost exactly edge-on (fragment shader, before the alpha
 * test). Such a card covers a sliver a pixel or two wide that the mip-mapped alpha and the
 * soft normal turn into a pale streak. The geometric normal comes from screen derivatives, so
 * it needs no extra vertex data and is the card's true plane even when the shading normal is
 * bent. Cards fade out between ~17° and ~4° from edge-on; the alpha test then shrinks them
 * from their ragged edges inwards rather than popping.
 */
export const EDGE_FADE = `
{
  vec3 faceN = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );
  float edgeOn = abs( dot( faceN, normalize( vViewPosition ) ) );
  diffuseColor.a *= smoothstep( 0.07, 0.3, edgeOn );
}`;
