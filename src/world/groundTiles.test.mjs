import test from 'node:test';
import assert from 'node:assert/strict';
import { terrainTiles } from './ground.js';

// a bumpy 2 m grid the size of the real one (729 samples: 7 × 7 tiles of 104 cells)
function grid(n = 729, step = 2) {
  const h = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = Math.sin(i * 0.37) * 2 + Math.cos(j * 0.23) * 3;
  return { n, step, minX: -728, minZ: -728, h };
}

test('ground tiles: every level covers its tile once, one way up, and meets its neighbours exactly', () => {
  const g = grid();
  const tiles = terrainTiles(g, { x: -728, z: -728 }, 1456);
  assert.equal(tiles.length, 49);
  const P = tiles[0].attributes.position.array, I = (t) => t.index.array;
  const fullEdges = new Set(); // every border segment of every tile at full detail
  const key = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  let fullTris = 0, lodTris = [0, 0, 0, 0];
  for (const t of tiles) {
    const bb = t.boundingBox, area = (bb.max.x - bb.min.x) * (bb.max.z - bb.min.z);
    const onBorder = (v) => [bb.min.x, bb.max.x].includes(P[v * 3]) || [bb.min.z, bb.max.z].includes(P[v * 3 + 2]);
    t.userData.lod.forEach(([start, count], k) => {
      let sum = 0;
      const edges = new Map();
      for (let q = start; q < start + count; q += 3) {
        const [a, b, c] = [I(t)[q], I(t)[q + 1], I(t)[q + 2]];
        const ax = P[a * 3], az = P[a * 3 + 2], bx = P[b * 3], bz = P[b * 3 + 2], cx = P[c * 3], cz = P[c * 3 + 2];
        const cr = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
        assert.ok(cr < 0, `tile level ${k}: a flat or flipped triangle`);
        sum -= cr / 2; // (the grid's winding is clockwise in x, z)
        for (const [u, v] of [[a, b], [b, c], [c, a]]) edges.set(key(u, v), (edges.get(key(u, v)) || 0) + 1);
      }
      assert.ok(Math.abs(sum - area) < 1e-3, `tile level ${k} covers ${sum} m², not ${area}`);
      // edges used once are the outline: they must be exactly the tile's full-detail border
      const outline = [...edges].filter(([, c]) => c === 1).map(([e]) => e);
      for (const e of outline) { const [u, v] = e.split('-').map(Number); assert.ok(onBorder(u) && onBorder(v), 'an open edge inside the tile'); }
      const side = Math.round((bb.max.x - bb.min.x) / 2) * 2 + Math.round((bb.max.z - bb.min.z) / 2) * 2;
      assert.equal(outline.length, side, `tile level ${k}: the border isn't at full detail`);
      if (k === 0) for (const e of outline) fullEdges.add(e);
      lodTris[k] += count / 3;
    });
    fullTris += t.userData.lod[0][1] / 3;
  }
  assert.equal(fullTris, 728 * 728 * 2);
  // the coarse levels really are lighter
  assert.ok(lodTris[1] < fullTris * 0.3 && lodTris[3] < fullTris * 0.05, `triangles per level ${lodTris}`);
});
