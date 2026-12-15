// The indexed point-in-polygon tests (osm.js) must give exactly the plain crossing test's answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pointInRing, pointInPolygon, areaTest } from './osm.js';

let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const plainRing = (x, z, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
};
const blob = (cx, cz, r, k, snap = 0) => {
  const ring = [];
  for (let i = 0; i < k; i++) {
    const a = (i / k) * Math.PI * 2, rr = r * (0.5 + rnd());
    let x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
    if (snap) { x = Math.round(x / snap) * snap; z = Math.round(z / snap) * snap; }
    ring.push([x, z]);
  }
  return ring;
};

test('pointInRing matches the plain crossing test (small and big rings, points on vertices)', () => {
  for (let t = 0; t < 120; t++) {
    const ring = blob(0, 0, 60, 3 + Math.floor(rnd() * 400), 0.5);
    if (t % 3 === 0) ring.push([...ring[0]]); // closed, as OSM rings are
    for (let q = 0; q < 1500; q++) {
      const x = Math.round((rnd() * 240 - 120) * 2) / 2, z = Math.round((rnd() * 240 - 120) * 2) / 2;
      assert.equal(pointInRing(x, z, ring), plainRing(x, z, ring), `ring ${t} at ${x},${z}`);
    }
  }
});

test('areaTest matches testing every area', () => {
  const areas = Array.from({ length: 80 }, () => {
    const cx = rnd() * 1600 - 800, cz = rnd() * 1600 - 800, r = 5 + rnd() * 150;
    const rings = [blob(cx, cz, r, 4 + Math.floor(rnd() * 120))];
    if (rnd() < 0.3) rings.push(blob(cx, cz, r * 0.3, 6)); // a hole
    return { rings };
  });
  const inAny = areaTest(areas);
  for (let q = 0; q < 40000; q++) {
    const x = rnd() * 1800 - 900, z = rnd() * 1800 - 900;
    assert.equal(inAny(x, z), areas.some((a) => pointInPolygon(x, z, a.rings)), `at ${x},${z}`);
  }
});
