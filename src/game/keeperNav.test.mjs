import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NavGrid, throughGate } from './keeperNav.js';
import { CollisionWorld } from '../world/collision.js';

/** A 100 × 60 m field with a fence across it at x = 50 (a gap from z = 40 to 46, or none), and a gate. */
function field({ gap = true, gateAt = null } = {}) {
  const col = new CollisionWorld();
  if (gap) { col.addSegment(50, 0, 50, 40); col.addSegment(50, 46, 50, 60); } else col.addSegment(50, 0, 50, 60);
  col.addCircle(20, 30, 1.5); // a tree
  const gate = gateAt && col.addSegment(gateAt[0], gateAt[1], gateAt[2], gateAt[3]);
  if (gate) gate.off = true; // (open)
  const grid = new NavGrid({
    minX: 0, maxX: 100, minZ: 0, maxZ: 60, cell: 2,
    allowed: (x, z) => x > 1 && x < 99 && z > 1 && z < 59,
    free: (x, z) => { const r = col.resolve(x, z, 0.45); return Math.hypot(r.x - x, r.z - z) < 0.02; },
    blocked: (ax, az, bx, bz) => col.crossesWall(ax, az, bx, bz) || (!!gate && throughGate(ax, az, bx, bz, gate)),
  });
  return { col, grid };
}

const walk = (col, pts) => pts.slice(1).every((p, i) => !col.crossesWall(pts[i][0], pts[i][1], p[0], p[1]));

test('the keeper goes round a fence through the gap in it, never through it', () => {
  const { col, grid } = field();
  const p = grid.path(10, 10, 90, 10);
  assert.ok(p, 'a way round');
  assert.deepEqual(p[0], [10, 10]);
  assert.deepEqual(p.at(-1), [90, 10]);
  assert.ok(walk(col, p), 'no leg through the fence');
  assert.ok(p.some(([x, z]) => Math.abs(x - 50) < 4 && z > 38 && z < 48), `through the gap: ${JSON.stringify(p)}`);
});

test('in the open he walks straight there; round a tree, not through it', () => {
  const { grid } = field();
  assert.equal(grid.path(5, 5, 40, 20).length, 2, 'one straight line');
  const p = grid.path(10, 30, 30, 30);
  assert.ok(p.length > 2, 'round the tree');
  for (let i = 1; i < p.length; i++) {
    const [ax, az] = p[i - 1], [bx, bz] = p[i];
    for (let k = 0; k <= 20; k++) {
      const x = ax + ((bx - ax) * k) / 20, z = az + ((bz - az) * k) / 20;
      assert.ok(Math.hypot(x - 20, z - 30) > 1.5, `clear of the trunk at ${x},${z}`);
    }
  }
});

test('no way through a fence with no gap, nor through a gate (open or not)', () => {
  assert.equal(field({ gap: false }).grid.path(10, 10, 90, 10), null);
  // the gap in the fence is a gateway: he doesn't go through it
  assert.equal(field({ gateAt: [50, 40, 50, 46] }).grid.path(10, 10, 90, 10), null);
});

test('over a fence he can climb only when there is no way round', () => {
  const col = new CollisionWorld();
  const fence = col.addSegment(50, 0, 50, 60, { h: 1.8, vault: true });
  const grid = new NavGrid({
    minX: 0, maxX: 100, minZ: 0, maxZ: 60, cell: 2,
    allowed: () => true,
    free: (x, z) => { fence.off = true; const r = col.resolve(x, z, 0.45); fence.off = false; return Math.hypot(r.x - x, r.z - z) < 0.02; },
    blocked: () => false,
    cost: (ax, az, bx, bz) => (col.crossesWall(ax, az, bx, bz) ? 30 : 0),
  });
  const p = grid.path(10, 10, 90, 10);
  assert.ok(p, 'over it');
  const climbs = p.map((q, i) => i).filter((i) => i > 0 && col.crossesWall(p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]));
  assert.equal(climbs.length, 1, 'once');
  const [a, b] = [p[climbs[0] - 1], p[climbs[0]]];
  assert.ok(Math.hypot(b[0] - a[0], b[1] - a[1]) < 3.5, `a short step over it: ${JSON.stringify([a, b])}`);
});
