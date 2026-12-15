import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeBushes, BUSH } from './bushes.js';

const square = [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]];

test('bushes go round the edge of the park, inside it, of all sizes, and the same every time', () => {
  const list = placeBushes([square], () => true);
  assert.ok(list.length > 25, `${list.length} bushes`);
  for (const b of list) {
    assert.ok(b.x > 0 && b.x < 100 && b.z > 0 && b.z < 100, 'inside');
    const edge = Math.min(b.x, b.z, 100 - b.x, 100 - b.z);
    assert.ok(edge < b.r + 7, 'near the edge');
    assert.ok(b.r >= BUSH.R[0] && b.r <= BUSH.R[1]);
  }
  const sizes = list.map((b) => b.r);
  assert.ok(Math.max(...sizes) - Math.min(...sizes) > 0.8, 'different sizes');
  assert.ok(list.some((b) => b.hide) && list.some((b) => !b.hide), 'some to hide in, some not');
  assert.ok(list.filter((b) => b.hide).every((b) => b.r >= BUSH.HIDE_R && b.h >= BUSH.HIDE_H), 'only the big ones');
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j];
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > (a.r + b.r) * 0.9, 'not on top of each other');
  }
  assert.deepEqual(placeBushes([square], () => true), list, 'the same for every player');
});

test('none where they are not allowed (in front of a fence or a gate, say)', () => {
  // along the bottom edge there's a fence: nothing in front of it
  const ok = (x, z, r) => z - r > BUSH.FENCE_CLEAR;
  const list = placeBushes([square], ok);
  assert.ok(list.length > 15);
  assert.ok(list.every((b) => b.z - b.r > BUSH.FENCE_CLEAR));
  });
