import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fastUpsampleShader } from './aoUpsample.js';

// N8AO's compositor fragment shader as the installed package builds its standard material
// (configureEffectCompositer: the neural-upsample placeholder removed, HALFRES defined).
function n8aoCompositor() {
  const require = createRequire(import.meta.url);
  const src = readFileSync(require.resolve('n8ao').replace(/[^/]+$/, 'N8AO.js'), 'utf8');
  const start = src.indexOf('fragmentShader: /* glsl */ `', src.indexOf('"aoTones"'));
  const body = src.slice(start + 'fragmentShader: /* glsl */ `'.length, src.indexOf('`', start + 'fragmentShader: /* glsl */ `'.length));
  return '#define HALFRES\n' + body.replace('__N8AO_NEURAL_UPSAMPLE__', '');
}

test('the cheaper AO upsample still applies to the installed N8AO', () => {
  const src = n8aoCompositor();
  assert.ok(src.includes('computeNormal(getWorldPos(depth, vUv), vUv)'), 'found the compositor shader');
  const fast = fastUpsampleShader(src);
  assert.ok(fast, 'patch applies (N8AO changed? update src/core/aoUpsample.js)');
  assert.ok(fast.includes('computeNormalFast(worldPos, depth, vUv)'));
  assert.ok(!fast.includes('for(int x = -1; x <= 1; x++)'), 'the 3×3 loop is gone');
  assert.equal((fast.match(/texelFetch\(tDiffuse/g) || []).length, 1, 'one AO fetch, inside the 2×2 loop');
});

test('leaves the shader alone if N8AO changes shape', () => {
  assert.equal(fastUpsampleShader('void main() {}'), null);
});
