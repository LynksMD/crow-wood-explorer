import test from 'node:test';
import assert from 'node:assert/strict';
import { depthAt, findNeighbours, inPlot, meeting, taken } from './gardens.js';
import { crossing, edgeGaps, leadsOut } from './parkEdge.js';

const plot = (px, pz, ux, uz, ox, oz, l, deep) => ({ px, pz, ux, uz, ox, oz, l, at: Array.isArray(deep) ? deep : [[0, deep], [l, deep]] });

test('a garden is as deep as the park\'s edge lets it be', () => {
  const g = plot(0, 0, 1, 0, 0, 1, 10, [[0, 8], [10, 12]]);
  assert.equal(depthAt(g, 5), 10);
  assert.ok(inPlot(g, 9, 11) && !inPlot(g, 1, 11) && !inPlot(g, -1, 5) && !inPlot(g, 5, -1));
});

test('two rows meeting at a corner share the ground: every spot is one garden\'s, with one fence between', () => {
  // one row along x looking down +z, one along z looking along +x: their gardens overlap in the corner
  const a = plot(0, 0, 1, 0, 0, 1, 12, 11), b = plot(0, 0, 0, 1, 1, 0, 12, 11);
  findNeighbours([a, b]);
  assert.deepEqual([a.near, b.near], [[b], [a]]);
  for (let x = 0.5; x < 11; x++) for (let z = 0.75; z < 11; z++) {
    if (Math.abs(x - z) < 0.2) continue;
    assert.notEqual(taken(a, x, z), taken(b, x, z), `${x}, ${z}`);
    assert.equal(taken(a, x, z), x < z, 'nearer the other house');
  }
  const [x0, z0, x1, z1] = meeting(a, b);
  assert.ok(Math.abs(x0 - z0) < 1e-9 && Math.abs(x1 - z1) < 1e-9, 'the diagonal');
  assert.ok(Math.hypot(x1 - x0, z1 - z0) > 14);
});

test('houses side by side keep their own gardens', () => {
  const a = plot(0, 0, 1, 0, 0, 1, 6, 11), b = plot(6, 0, 1, 0, 0, 1, 6, 11);
  findNeighbours([a, b]);
  assert.equal(meeting(a, b), null);
  assert.ok(!taken(a, 3, 8) && !taken(b, 9, 8) && !taken(a, 6, 8));
});

const square = [[0, 0], [40, 0], [40, 40], [0, 40]];
const edge = () => true;

test('a gap between two fences is closed, from one to the other; a path through it and a long open side are left', () => {
  // fenced all round but for: x 10–13 on the top side (a gap), 20–23 (a path), and the whole right-hand side
  const cover = (x, z) => (x === 40 || (z === 0 && ((x > 10 && x < 13) || (x > 20 && x < 23))) ? null : [x, z]);
  const open = (x, z) => z === 0 && x > 20 && x < 23;
  const gaps = edgeGaps(square, { cover, open, edge });
  assert.equal(gaps.length, 1);
  assert.ok(Math.abs(gaps[0].length - 3) < 0.6);
  assert.ok(gaps[0].points[0][0] <= 10 && gaps[0].points.at(-1)[0] >= 13);
});

test('a gap beside a path is closed up to the path, round a corner too', () => {
  const cover = (x, z) => ((z === 0 && x > 35) || (x === 40 && z < 4) ? null : [x, z]);
  const open = (x, z) => z === 0 && x > 35 && x < 37;
  const gaps = edgeGaps(square, { cover, open, edge });
  assert.equal(gaps.length, 1);
  assert.ok(gaps[0].points.some(([x, z]) => x === 40 && z === 0), 'follows the corner');
  assert.ok(gaps[0].points.every(([x, z]) => !(z === 0 && x < 36.9)));
});

test('a path that stops at the fence doesn\'t lead out; one that carries on, or joins another, does', () => {
  const stops = { points: [[5, 10], [5, -1]] }, on = { points: [[5, 10], [5, -9]] }, joins = { points: [[5, 10], [5, -1]] };
  const P = crossing([5, 10], [5, -1], [0, 0], [40, 0]);
  assert.deepEqual(P, [5, 0]);
  assert.equal(leadsOut(stops, 1, P, 1, [stops]), false);
  assert.equal(leadsOut(on, 1, P, 1, [on]), true);
  assert.equal(leadsOut(joins, 1, P, 1, [joins, { points: [[0, -1], [5, -1]] }]), true);
  assert.equal(leadsOut(stops, 1, P, -1, [stops]), true, 'the park end');
});

test('fences coming up to the edge from the gardens don\'t close it: only one along it does', () => {
  // side fences ending on the top edge at x = 10, 12 and 14, and nothing along it from 10 to 14
  const seen = [];
  const cover = (x, z, nx, nz) => { seen.push([nx, nz]); return z === 0 && x > 10.1 && x < 13.9 && Math.abs(x - 12) > 0.1 ? null : [x, z]; };
  const gaps = edgeGaps(square, { cover, open: () => false, edge });
  assert.equal(gaps.length, 2);
  assert.ok(Math.abs(gaps.reduce((s, g) => s + g.length, 0) - 4) < 0.8);
  assert.ok(seen.every(([nx, nz]) => Math.abs(Math.hypot(nx, nz) - 1) < 1e-9), 'told which way is across');
});
