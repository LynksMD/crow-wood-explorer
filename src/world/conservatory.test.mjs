import test from 'node:test';
import assert from 'node:assert/strict';
import { CollisionWorld } from './collision.js';
import { PB } from './props.js';
import { conservatoryFits, addConservatory, CONSERVATORY_SHARE } from './estate.js';

// a back wall along x from (0, 0) to (10, 0), garden out towards +z
const g = { px: 0, pz: 0, ux: 1, uz: 0, ox: 0, oz: 1, l: 10 };
const P = (t, v) => [g.px + g.ux * t + g.ox * v, g.pz + g.uz * t + g.oz * v];
const roads = { isNear: () => false };
const none = () => false;

test('a conservatory fits in an empty plot, not over a fence, a wing or past the wall\'s end', () => {
  const col = new CollisionWorld();
  col.addPolygon([[[0, -8], [10, -8], [10, 0], [0, 0]]], 8); // the house itself: its back wall is not in the way
  assert.equal(conservatoryFits(col, roads, none, P, g, 5, 3, 3), true);
  assert.equal(conservatoryFits(col, roads, none, P, g, 1, 3, 3), false, 'runs past the end of the wall');
  const fenced = new CollisionWorld();
  fenced.addSegment(4, 0.1, 4, 11, { h: 1.8, kind: 'lap' }); // a plot division through the middle
  assert.equal(conservatoryFits(fenced, roads, none, P, g, 5, 3, 3), false);
  assert.equal(conservatoryFits(fenced, roads, none, P, g, 7, 3, 3), true, 'clear of the fence');
  const wing = new CollisionWorld();
  wing.addPolygon([[[6, 0], [9, 0], [9, 4], [6, 4]]], 6); // an L-shaped house's back wing
  assert.equal(conservatoryFits(wing, roads, none, P, g, 7, 3, 3), false);
  assert.equal(conservatoryFits(col, { isNear: () => true }, none, P, g, 5, 3, 3), false, 'a road');
  assert.equal(conservatoryFits(col, roads, () => true, P, g, 5, 3, 3), false, 'a landmark');
});

test('the conservatory sits inside its footprint, against the wall, under the first-floor windows', () => {
  const mb = new PB();
  let s = 7;
  addConservatory(mb, P, g, 5, 3.2, 2.8, '#7a5a50', () => ((s = (s * 9301 + 49297) % 233280) / 233280));
  const p = mb.pos;
  assert.ok(p.length / 3 > 100 && p.length / 3 < 1500, `${p.length / 3} vertices`);
  for (let i = 0; i < p.length; i += 3) {
    assert.ok(p[i] > 5 - 1.6 - 0.1 && p[i] < 5 + 1.6 + 0.1, `x ${p[i]}`);
    assert.ok(p[i + 1] >= 0 && p[i + 1] < 3.35, `y ${p[i + 1]}`);
    assert.ok(p[i + 2] >= -0.01 && p[i + 2] < 2.8 + 0.2, `z ${p[i + 2]}`);
  }
  assert.ok(CONSERVATORY_SHARE > 0.08 && CONSERVATORY_SHARE < 0.16); // EPC: 12% of the estate's homes
});
