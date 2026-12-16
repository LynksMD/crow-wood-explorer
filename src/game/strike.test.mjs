import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STRIKES, pickTarget, aimYaw, comboCount, strikeOutcome, ballKickYaw, COMBO_DOWN, COMBO_GAP, AUTO_AIM } from './strike.js';

// yaws like the player's facing: 0 faces -z, π/2 faces -x
const NORTH = 0, WEST = Math.PI / 2;

test('pickTarget: the nearest person in reach and in front; nobody behind or out of reach', () => {
  const near = { x: 0, z: -1, id: 'near' }, far = { x: 0, z: -1.25, id: 'far' }, behind = { x: 0, z: 1, id: 'behind' }, gone = { x: 0, z: -3, id: 'gone' };
  assert.equal(pickTarget(0, 0, NORTH, [far, near, behind, gone], STRIKES.punch).target.id, 'near');
  assert.equal(pickTarget(0, 0, NORTH, [far, behind], STRIKES.punch).target.id, 'far');
  assert.equal(pickTarget(0, 0, NORTH, [behind, gone], STRIKES.punch), null);
  // a kick reaches a little further than a punch
  const k = { x: 0, z: -1.45 };
  assert.equal(pickTarget(0, 0, NORTH, [k], STRIKES.punch), null);
  assert.equal(pickTarget(0, 0, NORTH, [k], STRIKES.kick).target, k);
  // someone off to the side: turned towards (forgiving aim), but not right round
  const side = { x: -1, z: -0.4 };
  const h = pickTarget(0, 0, NORTH, [side], STRIKES.punch);
  assert.ok(h, 'a person half to your left still counts');
  assert.ok(h.yaw > 0.8 && h.yaw < 1.4, `strike turns towards them (${h.yaw.toFixed(2)})`);
  assert.equal(pickTarget(0, 0, NORTH, [{ x: -1, z: 0.3 }], STRIKES.punch), null, 'behind your shoulder: no');
  // with no turning allowed (the moment it lands), only straight ahead
  assert.equal(pickTarget(0, 0, NORTH, [side], STRIKES.punch, 0), null);
  // right on top of you: always hit
  assert.ok(pickTarget(0, 0, NORTH, [{ x: 0.1, z: 0.1 }], STRIKES.punch));
  // facing west, someone to the west
  assert.ok(pickTarget(5, 5, WEST, [{ x: 4, z: 5 }], STRIKES.punch));
});

test('aimYaw: turns towards the target, never more than AUTO_AIM, and keeps your facing with nobody there', () => {
  assert.equal(aimYaw(0.3, null), 0.3);
  assert.equal(aimYaw(0, { yaw: 0.5 }), 0.5);
  assert.equal(aimYaw(0, { yaw: 3 }), AUTO_AIM);
  // across the ±π seam: the short way round
  const y = aimYaw(3.0, { yaw: -3.0 });
  assert.ok(y > 3.0 && y < 3.0 + 0.3, `short way round (${y.toFixed(2)})`);
});

test('a third punch in a row floors them; a kick always does; a pause starts the count again', () => {
  const rec = {};
  assert.equal(comboCount(rec, 10), 1);
  assert.equal(comboCount(rec, 10.5), 2);
  assert.equal(strikeOutcome('punch', 0, { combo: 2 }).down, false);
  assert.equal(comboCount(rec, 11), COMBO_DOWN);
  assert.equal(strikeOutcome('punch', 0, { combo: COMBO_DOWN }).down, true);
  assert.equal(comboCount(rec, 11 + COMBO_GAP + 0.1), 1, 'too long a gap: a new combo');
  assert.equal(strikeOutcome('kick', 0, { combo: 0 }).down, true);
});

test('strikeOutcome: pushed the way the strike goes, harder for a kick and for a strong character', () => {
  const p = strikeOutcome('punch', NORTH);
  assert.ok(Math.abs(p.vx) < 1e-9 && p.vz < 0, 'facing north: pushed north (-z)');
  const w = strikeOutcome('kick', WEST);
  assert.ok(w.vx < 0 && Math.abs(w.vz) < 1e-9, 'facing west: pushed west (-x)');
  const sp = (o) => Math.hypot(o.vx, o.vz);
  assert.ok(sp(strikeOutcome('kick', 0)) > sp(strikeOutcome('punch', 0)));
  assert.ok(sp(strikeOutcome('punch', 0, { power: 1.2 })) > sp(strikeOutcome('punch', 0, { power: 0.8 })));
  assert.ok(sp(strikeOutcome('punch', 0, { combo: COMBO_DOWN })) > sp(strikeOutcome('punch', 0, { combo: 1 })), 'the knockout punch hits harder');
});

test('ballKickYaw: kicks a ball in front of you the way you kick it; not behind you, out of reach or in the air', () => {
  assert.equal(ballKickYaw(0, 0, NORTH, { x: 0, z: -1, h: 0 }), NORTH);
  assert.equal(ballKickYaw(0, 0, NORTH, { x: 0, z: 1, h: 0 }), null, 'behind');
  assert.equal(ballKickYaw(0, 0, NORTH, { x: 0, z: -3, h: 0 }), null, 'too far');
  assert.equal(ballKickYaw(0, 0, NORTH, { x: 0, z: -1, h: 1.5 }), null, 'over your head');
  assert.equal(ballKickYaw(0, 0, 0.7, { x: 0.05, z: 0.1, h: 0 }), 0.7, 'at your feet: the way you face');
  // off to your left: it goes up the left side, between your facing and the line to the ball
  const y = ballKickYaw(0, 0, NORTH, { x: -0.8, z: -0.8, h: 0 });
  assert.ok(y > 0.2 && y < Math.PI / 4, `left of straight on (${y.toFixed(2)})`);
});

test('strikeOutcome: the Brawling stat changes which punch floors them', () => {
  assert.equal(strikeOutcome('punch', 0, { combo: 2, downAt: 2 }).down, true, 'a 10 in Brawling floors them on the second');
  assert.equal(strikeOutcome('punch', 0, { combo: 3, downAt: 4 }).down, false, 'a 1 needs a fourth');
  assert.equal(strikeOutcome('punch', 0, { combo: COMBO_DOWN }).down, true, 'average is unchanged');
});
