import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClimbGame, SideTaps, CLIMB } from './climb.js';
import { HeatSim, HEAT, noticeRate, officerSees, lineOfSight } from './heat.js';

/* ------------------------------------------------------------------ the drainpipe */

/** Alternate hands every `gap` seconds until the climb ends; returns the result and the time it took. */
function climb(game, gap, { sameHand = false } = {}) {
  let t = 0, hand = -1, next = 0, r = null;
  const dt = 1 / 60;
  while (!game.over && t < 30) {
    t += dt;
    let side = 0;
    if (t >= next) { side = hand; if (!sameHand) hand = -hand; next = t + gap; }
    r = game.step(dt, { side });
  }
  return { r: game.over, t };
}

test('a steady hand-over-hand climb reaches the roof with grip to spare', () => {
  const g = new ClimbGame({ top: 3.44 });
  const { r, t } = climb(g, 0.3);
  assert.equal(r, 'top');
  assert.ok(t > 2.5 && t < 5, `took ${t.toFixed(2)} s`);
  assert.ok(g.grip > 0.3, `grip left ${g.grip.toFixed(2)}`);
  assert.equal(g.slips, 0);
});

test('the same hand twice is a slip, and keeps slipping you back down', () => {
  const g = new ClimbGame({ top: 3.44 });
  assert.equal(g.step(0.3, { side: -1 }), 'up');
  const h = g.h;
  assert.equal(g.step(0.3, { side: -1 }), 'slip');
  assert.ok(g.h < h);
  const { r } = climb(new ClimbGame({ top: 3.44 }), 0.3, { sameHand: true });
  assert.equal(r, 'fall'); // never gets anywhere, and the grip runs out
});

test('snatching at the pipe too fast slips', () => {
  const g = new ClimbGame({ top: 3.44 });
  g.step(0.3, { side: -1 });
  assert.equal(g.step(CLIMB.RUSH / 2, { side: 1 }), 'slip');
  // after a slip the hands need a moment before they take hold again
  assert.equal(g.step(0.05, { side: -1 }), null);
  assert.equal(g.step(CLIMB.REGRIP, { side: 1 }), 'up');
});

test('dawdling runs the grip out: you fall', () => {
  const { r } = climb(new ClimbGame({ top: 3.44 }), 1.0);
  assert.equal(r, 'fall');
});

test('poor hops (slower climbing) give less grip time', () => {
  const good = new ClimbGame({ top: 3.44, climbTime: 0.76 });
  const poor = new ClimbGame({ top: 3.44, climbTime: 1.3 });
  assert.ok(good.gripTime > poor.gripTime);
  assert.equal(climb(new ClimbGame({ top: 3.44, climbTime: 1.3 }), 0.3).r, 'top'); // still doable, tighter
});

test('holding back lets you down to the bottom', () => {
  const g = new ClimbGame({ top: 3.44 });
  g.step(0.3, { side: -1 }); g.step(0.3, { side: 1 });
  let r = null;
  for (let i = 0; i < 120 && !r; i++) r = g.step(1 / 60, { down: true });
  assert.equal(r, 'bottom');
});

test('SideTaps counts each push to a side once', () => {
  const s = new SideTaps();
  assert.equal(s.read(-1), -1);
  assert.equal(s.read(-1), 0); // held
  assert.equal(s.read(1), 1); // straight across to the other side
  assert.equal(s.read(0), 0);
  assert.equal(s.read(1), 1); // released and pushed again: counts (the climb calls it a slip)
  assert.equal(s.read(0.4), 0); // not far enough
});

/* ------------------------------------------------------------------ witnesses */

const facingNorth = (x, z) => ({ id: `${x},${z}`, x, z, yaw: 0 }); // yaw 0 looks towards -z
const up = (x, z, more = {}) => ({ x, z, y: 3.4, exposed: true, up: true, moving: false, hidden: false, ...more });

test('a witness notices you in front of them, faster when close, not behind them', () => {
  const w = facingNorth(0, 0);
  const near = noticeRate(w, up(0, -8)), far = noticeRate(w, up(0, -25));
  assert.ok(near > far && far > 0);
  assert.equal(noticeRate(w, up(0, 20)), 0); // behind, too far to hear
  assert.ok(noticeRate(w, up(0, 4)) > 0); // right behind them: they notice
  assert.equal(noticeRate(w, up(0, -40)), 0); // too far
  assert.equal(noticeRate(w, up(0, -8), () => false), 0); // a wall in the way
  assert.ok(noticeRate(w, up(0, -8, { moving: true })) > near);
});

/** Runs the sim for `secs` with fixed inputs; returns every event type seen. */
function run(sim, secs, ctx) {
  const seen = [];
  for (let t = 0; t < secs; t += 1 / 30) for (const e of sim.update(1 / 30, ctx)) seen.push(e.type);
  return seen;
}

const walkStraight = (o, tx, tz, speed, dt) => {
  const dx = tx - o.x, dz = tz - o.z, d = Math.hypot(dx, dz);
  if (d < 1e-6) return;
  const s = Math.min(d, speed * dt);
  o.x += (dx / d) * s; o.z += (dz / d) * s;
};

test('watched long enough on the roof, a witness shouts, rings it in, and the PCSOs come', () => {
  const sim = new HeatSim({ rand: () => 0.5 });
  const player = up(0, -10);
  const ctx = { player, witnesses: [facingNorth(0, 0)], arrival: () => ({ x: 60, z: 0 }), move: walkStraight };
  const ev = run(sim, 4, ctx);
  assert.ok(ev.includes('suspect') && ev.includes('call'), ev.join());
  assert.equal(sim.state, 'called');
  run(sim, HEAT.CALL_TIME + 0.1, ctx);
  assert.equal(sim.state, 'chase');
  assert.equal(sim.officers.length, HEAT.OFFICERS);
});

test('out of sight, suspicion fades and nobody calls', () => {
  const sim = new HeatSim();
  const ctx = { player: up(0, -10), witnesses: [facingNorth(0, 0)], arrival: () => ({ x: 60, z: 0 }), move: walkStraight };
  run(sim, 1, ctx);
  const v = sim.suspicion;
  assert.ok(v > 0 && v < 1);
  ctx.player = up(0, -10, { exposed: false, up: false, y: 0 }); // back down on the ground
  run(sim, 3, ctx);
  assert.ok(sim.suspicion < v);
  assert.equal(sim.state, 'calm');
});

test('the PCSOs catch you if you stand still on the ground', () => {
  const sim = new HeatSim();
  const ctx = { player: up(0, -10), witnesses: [facingNorth(0, 0)], arrival: () => ({ x: 30, z: -10 }), move: walkStraight };
  run(sim, 4 + HEAT.CALL_TIME, ctx);
  assert.equal(sim.state, 'chase');
  ctx.player = { x: 0, z: -10, y: 0, exposed: false, up: false, hidden: false };
  const ev = run(sim, 10, ctx);
  assert.ok(ev.includes('caught'), ev.join());
});

test('while you are on the roof they wait below and cannot catch you', () => {
  const sim = new HeatSim();
  const ctx = { player: up(0, -10), witnesses: [facingNorth(0, 0)], arrival: () => ({ x: 30, z: -10 }), move: walkStraight };
  run(sim, 4 + HEAT.CALL_TIME, ctx);
  const ev = run(sim, 20, ctx);
  assert.ok(!ev.includes('caught'));
  assert.equal(sim.state, 'chase');
  assert.ok(sim.officers.some((o) => o.mode === 'chase'));
});

test('break their line of sight and they search, then give up', () => {
  const sim = new HeatSim({ rand: () => 0.3 });
  const ctx = { player: up(0, -10), witnesses: [facingNorth(0, 0)], arrival: () => ({ x: 30, z: -10 }), move: walkStraight };
  run(sim, 4 + HEAT.CALL_TIME + 1, ctx);
  // you've got away: far off, behind something
  ctx.player = { x: -200, z: 200, y: 0, exposed: false, up: false, hidden: false };
  ctx.see = () => false;
  const ev = run(sim, HEAT.LOSE_AFTER + HEAT.SEARCH_TIME + 20, ctx);
  assert.ok(ev.includes('lost') && ev.includes('escaped'), ev.join());
  assert.equal(sim.state, 'calm');
  assert.ok(sim.everSpotted);
});

test('officers see ahead of them a long way, all round only up close', () => {
  const o = { x: 0, z: 0, yaw: 0 };
  assert.ok(officerSees(o, { x: 0, z: -30, y: 0 }));
  assert.ok(!officerSees(o, { x: 0, z: 30, y: 0 }));
  assert.ok(officerSees(o, { x: 0, z: 8, y: 0 }));
  assert.ok(!officerSees(o, { x: 0, z: -30, y: 0 }, () => false));
});

test('lineOfSight samples the line and ignores the ends', () => {
  const wall = (x) => x > 4.8 && x < 5.2;
  assert.equal(lineOfSight((x) => wall(x), 0, 1.6, 0, 10, 1.6, 0), false);
  assert.equal(lineOfSight(() => false, 0, 1.6, 0, 10, 1.6, 0), true);
  // standing right against a wall still counts as seeing past it
  assert.equal(lineOfSight((x) => x < 0.3, 0, 1.6, 0, 10, 1.6, 0), true);
  // a low building doesn't block a line that passes over it
  const low = (x, y) => x > 4 && x < 6 && y < 3.5;
  assert.equal(lineOfSight(low, 0, 1.6, 0, 10, 8, 0), true);
  assert.equal(lineOfSight(low, 0, 1.6, 0, 10, 1.6, 0), false);
});

/* ------------------------------------------------------------------ ways round */

import { NavGrid } from './nav.js';
import { CollisionWorld } from '../../world/collision.js';

test('NavGrid finds a way round a fence, and none into a closed pen', () => {
  const col = new CollisionWorld();
  col.addSegment(0, -10, 0, 10, { h: 1.2, vault: true }); // a fence across, with ends to go round
  const nav = new NavGrid(col, 0, 0, { half: 20 });
  const p = nav.path(-5, 0, 5, 0);
  assert.ok(p && p.length >= 2, JSON.stringify(p));
  assert.ok(p.some(([, z]) => Math.abs(z) > 9.5), 'goes round an end'); // round the end of the fence
  const [lx, lz] = p[p.length - 1];
  assert.ok(Math.hypot(lx - 5, lz) < 0.01, 'ends at the target');
  // every leg is clear of the fence
  let prev = [-5, 0];
  for (const q of p) { assert.ok(!col.crossesWall(prev[0], prev[1], q[0], q[1]), `${prev} → ${q}`); prev = q; }
  // a closed box: no way in
  for (const [ax, az, bx, bz] of [[8, -3, 14, -3], [14, -3, 14, 3], [14, 3, 8, 3], [8, 3, 8, -3]]) col.addSegment(ax, az, bx, bz);
  const nav2 = new NavGrid(col, 0, 0, { half: 20 });
  assert.equal(nav2.path(-5, 0, 11, 0), null);
});

test('a witness without an id is tracked by itself (walkers have none)', () => {
  const sim = new HeatSim();
  const a = { x: 0, z: 0, yaw: 0 }, b = { x: 3, z: 0, yaw: 0 };
  sim.update(0.5, { player: up(0, -10), witnesses: [a, b], arrival: () => ({ x: 60, z: 0 }), move: walkStraight });
  assert.equal(sim.sus.size, 2);
});
