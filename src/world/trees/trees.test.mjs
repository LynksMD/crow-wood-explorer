// Structure checks for the botanical trees (env-vegetation → Verification), run with
//   node --test src/world/trees/trees.test.mjs
// For every species and a few seeds: each branch starts inside its parent, roots enter the
// ground, every leaf card is attached at a twig, and the detail tiers hold the crown envelope
// and conserve leaf area. Also keeps the per-tier triangle budgets honest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SPECIES } from './species.js';
import { growTree, buildTier, FLOATS } from './grow.js';

const uv = (cell, u, v) => [u, v];
const distToPolyline = (p, b) => {
  let best = Infinity, r = 0;
  for (let i = 0; i + 1 < b.pts.length; i++) {
    const a = b.pts[i], c = b.pts[i + 1];
    const ab = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const L2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1;
    const t = Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / L2));
    const d = Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t);
    if (d < best) { best = d; r = b.radii[i] + (b.radii[i + 1] - b.radii[i]) * t; }
  }
  return { d: best, r };
};

for (const name of Object.keys(SPECIES)) {
  test(`${name}: wood is continuous, leaves attached, tiers hold`, () => {
    for (const seed of [1, 2, 3]) {
      const tree = growTree(name, seed);
      for (const b of tree.branches) {
        if (!b.parent) continue;
        const { d, r } = distToPolyline(b.pts[0], b.parent);
        assert.ok(d <= r + 0.02, `${name}#${seed} branch ${b.id} (level ${b.level}) starts ${(d - r).toFixed(3)} m outside its parent`);
      }
      for (const root of tree.roots) assert.ok(root.pts.at(-1)[1] < -0.1, 'roots enter the ground');
      const byId = new Map(tree.branches.map((b) => [b.id, b]));
      for (const c of tree.cards) {
        const { d, r } = distToPolyline(c.base, byId.get(c.twig));
        assert.ok(d <= r * 1.2 + 0.01, `${name}#${seed}: a leaf card floats ${d.toFixed(3)} m from its twig`);
      }
      const tiers = [0, 1, 2].map((t) => buildTier(tree, t, uv));
      const area = (t) => { // card area from the leaf triangles
        let a = 0;
        const v = t.verts;
        for (let i = 0; i < t.leaves.length; i += 3) {
          const [p, q, s] = [t.leaves[i], t.leaves[i + 1], t.leaves[i + 2]].map((k) => [v[k * FLOATS], v[k * FLOATS + 1], v[k * FLOATS + 2]]);
          const e1 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], e2 = [s[0] - p[0], s[1] - p[1], s[2] - p[2]];
          a += Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]) / 2;
        }
        return a;
      };
      const env = (t) => { // crown envelope: max horizontal reach, top, bottom of the leaves
        let reach = 0, top = -1e9, bottom = 1e9;
        const v = t.verts;
        for (const k of new Set(t.leaves)) { reach = Math.max(reach, Math.hypot(v[k * FLOATS], v[k * FLOATS + 2])); top = Math.max(top, v[k * FLOATS + 1]); bottom = Math.min(bottom, v[k * FLOATS + 1]); }
        return [reach, top, bottom];
      };
      // tier 0 uses hexagonal cards (a tighter fit round the sprig): compare like with like via the quad tiers
      const a1 = area(tiers[1]), a2 = area(tiers[2]);
      assert.ok(Math.abs(a2 - a1) / a1 < 0.2, `${name}#${seed}: far tier leaf area ${a2.toFixed(1)} vs mid ${a1.toFixed(1)} m²`);
      const e0 = env(tiers[0]);
      for (const t of [1, 2]) {
        const e = env(tiers[t]);
        // the far Lombardy poplar's 16 cards can't both keep its leaf area and fit inside its narrow
        // column: its far crown may be up to 2 m wider (under 10 px beyond 180 m)
        const slack = (i) => (t === 2 && i === 0 && name === 'poplar' ? 2 : 0.6);
        e.forEach((x, i) => assert.ok(Math.abs(x - e0[i]) <= 0.15 * Math.abs(e0[i]) + slack(i), `${name}#${seed}: tier ${t} envelope ${e.map((q) => q.toFixed(1))} vs ${e0.map((q) => q.toFixed(1))}`));
      }
    }
  });
}

test('per-tier triangle budgets', () => {
  const rows = [];
  for (const name of Object.keys(SPECIES)) {
    const tree = growTree(name, 1);
    const t = [0, 1, 2].map((k) => buildTier(tree, k, uv));
    const row = (`${name.padEnd(9)} ${t.map((x) => `${String(x.wood.length / 3).padStart(5)}w+${String(x.leaves.length / 3).padStart(5)}l`).join('  ')}  cards ${t.map((x) => x.cards).join('/')}  h ${t[0].height.toFixed(1)} r ${t[0].radius.toFixed(1)}`);
    rows.push(row);
    console.log(row);
    assert.ok((t[0].wood.length + t[0].leaves.length) / 3 < 7000, `${name}: near tier over budget`);
    assert.ok((t[2].wood.length + t[2].leaves.length) / 3 < 320, `${name}: far tier over budget`);
  }
});
