import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOCK, NIGHT, clockAt, formatClock, sunPosition, sunAtClock, darknessAt, minutesUntil,
  facingTo, angleDiff, sightOf, stepSuspicion, sightBlocked, nearestNode, route,
  WEEK, dayOf, eveningOf, formatWeek, weekStart, keeperFor, SHIFT, parkShut, onShift, qiblaBearing, prayerTimeline, prayerAt, PRAYER_TIME, PRAYER_POSES,
  bushAt, hiddenInBush, offsetPath, pathLengths, pointAlong, vanSpeed, SHOWDOWN, swingLands, hitOnHim,
  KEEPER_STARTS, nightNumber, gateRound,
} from './dayNightRules.js';
import { CollisionWorld } from '../world/collision.js';
import { Network } from './life/network.js';
import { nightOf, parkShutAt, PARK_HOURS, FIGHT_MIN_MS, parkClock, CLOCK_SPEED } from '../../shared/protocol.js';
import { STRIKES } from './strike.js';

test('an hour goes by every 10 real minutes, from 5 pm, round the clock', () => {
  assert.equal(clockAt(0), 17 * 60);
  assert.equal(clockAt(600), 18 * 60, '10 minutes later it is 6 pm');
  assert.equal(clockAt(7 * 600), 0, 'midnight after 70 minutes');
  assert.equal(clockAt(4 * 3600), 17 * 60, 'a whole day in 4 hours');
  assert.equal(formatClock(21 * 60 + 5), '21:05');
  assert.equal(formatClock(1439.9), '23:59');
});

test('the sun is where it really is', () => {
  // midsummer noon in London: about 62° up, due south
  const noon = sunPosition(Date.UTC(2026, 5, 21, 12, 0), 51.5, 0);
  assert.ok(Math.abs(noon.elevation - 62) < 1.5, `${noon.elevation}`);
  assert.ok(Math.abs(noon.azimuth - 180) < 5, `${noon.azimuth}`);
  // the equinox at Greenwich: rises in the east at about 6 am
  const rise = sunPosition(Date.UTC(2026, 2, 20, 6, 10), 51.5, 0);
  assert.ok(Math.abs(rise.elevation) < 2 && Math.abs(rise.azimuth - 90) < 4, JSON.stringify(rise));
});

test('the park: afternoon sun at 5 pm, dark by 10 pm, light by 5:30 am', () => {
  const five = sunAtClock(17 * 60);
  assert.ok(five.elevation > 25 && five.elevation < 45 && five.azimuth > 230 && five.azimuth < 275, JSON.stringify(five));
  assert.equal(darknessAt(five.elevation), 0);
  assert.ok(darknessAt(sunAtClock(22 * 60).elevation) > 0.9);
  assert.equal(darknessAt(sunAtClock(1 * 60).elevation), 1);
  assert.ok(darknessAt(sunAtClock(5.5 * 60).elevation) < 0.2);
  // the keeper locks up between 9 and 10 pm, and unlocks before 6 am
  const close = (17 * 60 + minutesUntil(17 * 60, (k) => k >= CLOCK.CLOSE_DARK)) / 60;
  assert.ok(close > 21 && close < 22, `${close}`);
  const open = ((23 * 60 + minutesUntil(23 * 60, (k) => k <= CLOCK.OPEN_DARK)) % 1440) / 60;
  assert.ok(open > 4 && open < 6, `${open}`);
});

test('facings follow the game convention and angles wrap', () => {
  assert.ok(Math.abs(facingTo(0, 0, 0, -10)) < 1e-9); // north (-z) is facing 0
  assert.ok(Math.abs(facingTo(0, 0, -10, 0) - Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(angleDiff(Math.PI - 0.1, -Math.PI + 0.1) + 0.2) < 1e-9);
});

test('the torch sees you in its beam, not behind him, not too far, not through a wall', () => {
  const keeper = { x: 0, z: 0, torch: 0 }; // pointing north (-z)
  assert.ok(sightOf(keeper, { x: 0, z: -8 }) > 0.4);
  assert.ok(sightOf(keeper, { x: 0, z: -4 }) > sightOf(keeper, { x: 0, z: -18 }), 'clearer close up');
  assert.equal(sightOf(keeper, { x: 0, z: 8 }), 0, 'behind him');
  assert.equal(sightOf(keeper, { x: 8, z: -2 }), 0, 'outside the beam');
  assert.equal(sightOf(keeper, { x: 0, z: -(NIGHT.TORCH_RANGE + 1) }), 0, 'too far');
  assert.equal(sightOf(keeper, { x: 0, z: -8 }, () => true), 0, 'something in the way');
  assert.equal(sightOf(keeper, { x: 0, z: 1.5 }), 1, 'right behind him: he notices');
});

test('suspicion fills while you are seen (faster when plain) and drains when you are not', () => {
  let s = 0;
  for (let i = 0; i < 10; i++) s = stepSuspicion(s, 0.2, 0.1);
  let plain = 0;
  for (let i = 0; i < 10; i++) plain = stepSuspicion(plain, 1, 0.1);
  assert.ok(s > 0 && s < plain);
  assert.equal(plain, 1);
  let gone = 1;
  for (let i = 0; i < 20; i++) gone = stepSuspicion(gone, 0, 0.1);
  assert.ok(gone < 1 && gone > 0);
  assert.equal(stepSuspicion(0, 0, 1), 0);
});

test('tall walls, hedges and trunks hide you; low railings do not', () => {
  const col = new CollisionWorld();
  col.addSegment(-5, -5, 5, -5, { h: 2.5 }); // a wall across the view north
  col.addSegment(-5, 5, 5, 5, { h: 1.2, vault: true }); // a low railing south
  col.addCircle(10, 0, 0.4, 8); // a tree trunk east
  col.addCircle(-10, 0, 0.1, 3); // a lamp post west
  assert.equal(sightBlocked(col, 0, 0, 0, -10), true);
  assert.equal(sightBlocked(col, 0, 0, 0, 10), false);
  assert.equal(sightBlocked(col, 0, 0, 20, 0), true);
  assert.equal(sightBlocked(col, 0, 0, -20, 0), false);
  col.addDynamicCircle(0, 3, 0.35, { kind: 'npc' }); // people don't hide you
  assert.equal(sightBlocked(col, 0, 0, 0, 4.5), false);
});

test('the keeper finds the way round along the paths', () => {
  // a square of paths with one diagonal shortcut; one way off on its own
  const P = (id, x, z) => ({ id, x, z });
  const A = P(1, 0, 0), B = P(2, 100, 0), C = P(3, 100, 100), D = P(4, 0, 100), E = P(5, 500, 500), F = P(6, 520, 500);
  const way = (pts) => ({ kind: 'path', highway: 'footway', width: 2, points: pts.map((p) => [p.x, p.z]), nodeIds: pts.map((p) => p.id) });
  const net = new Network([way([A, B]), way([B, C]), way([C, D]), way([D, A]), way([A, C]), way([E, F])], { oneway: false });
  const a = nearestNode(net, 2, 1), c = nearestNode(net, 98, 103);
  assert.equal(a.id, 1);
  assert.equal(c.id, 3);
  const pts = route(a, c);
  assert.deepEqual(pts, [[0, 0], [100, 100]], 'takes the diagonal');
  assert.deepEqual(route(nearestNode(net, 0, 100), nearestNode(net, 100, 0)).length, 3);
  assert.equal(route(a, nearestNode(net, 510, 500)), null, 'cut off');
  assert.equal(nearestNode(net, 2, 1, (n) => n.id !== 1).id !== 1, true);
});

test('the clock runs through the week; Yusuf keeps the park, 8 pm to 9:15, locked till 8 am', () => {
  const fri = 4 * 1440;
  assert.equal(dayOf(0), 0);
  assert.equal(dayOf(fri + 21 * 60), 4);
  assert.equal(dayOf(WEEK + 5), 0, 'Sunday night rolls over to Monday');
  assert.equal(formatWeek(fri + 21 * 60 + 5), 'Fri 21:05');
  assert.equal(eveningOf(fri + 21 * 60), 4, 'Friday evening');
  assert.equal(eveningOf(fri + 1440 + 3 * 60), 4, '3 am on Saturday is still Friday night');
  for (const d of [0, 3, 4, 6]) assert.equal(keeperFor(d * 1440 + 21 * 60), 1, 'Yusuf, every night');
  assert.ok(!parkShut(19 * 60 + 59) && parkShut(20 * 60) && parkShut(23 * 60) && parkShut(3 * 60) && parkShut(7 * 60 + 59) && !parkShut(8 * 60), 'locked 8 pm to 8 am');
  assert.ok(!onShift(19 * 60 + 59) && onShift(20 * 60) && onShift(21 * 60 + 14) && !onShift(21 * 60 + 15) && !onShift(2 * 60), 'he\'s there 8 pm to 9:15');
  assert.deepEqual(SHIFT, { LOCK: 1200, LEAVE: 1275, OPEN: 480 });
  assert.equal(weekStart(new Date(2026, 4, 22), 17 * 60), fri + 17 * 60, '22 May 2026 is a Friday');
  assert.equal(weekStart(new Date(2026, 4, 24), 0), 6 * 1440, 'Sunday');
});

test('he faces Mecca to pray', () => {
  assert.ok(Math.abs(qiblaBearing(51.5074, -0.1278) - 119) < 0.6, 'from London, about 119°');
  const w = qiblaBearing();
  assert.ok(w > 115 && w < 125, `from Widnes, south-east (${w.toFixed(1)}°)`);
});

test('the night prayer: four units, then the mat is rolled up', () => {
  const t = prayerTimeline();
  assert.equal(t.filter((s) => s.pose === 'ruku').length, 4, 'a bow in each unit');
  assert.equal(t.filter((s) => s.pose === 'sujud').length, 8, 'two prostrations in each');
  assert.equal(t.filter((s) => s.stage === 'tashahhud').length, 2, 'sitting after the second and the fourth');
  assert.ok(PRAYER_TIME > 70 && PRAYER_TIME < 150, `about a minute and a half (${PRAYER_TIME} s)`);
  assert.equal(prayerAt(0).mat, 0, 'the mat starts rolled up');
  assert.equal(prayerAt(30).mat, 1);
  const bow = t.find((s) => s.pose === 'ruku');
  assert.ok(Math.abs(prayerAt(bow.t0 + 2).pose.a - PRAYER_POSES.ruku.a) < 1e-9, 'bowing once the move is done');
  const mid = prayerAt(bow.t0 + 0.4).pose.a;
  assert.ok(mid < 0 && mid > PRAYER_POSES.ruku.a, 'and part way while bowing');
  assert.ok(prayerAt(PRAYER_TIME - 0.1).mat < 0.05, 'rolled up at the end');
  assert.ok(prayerAt(PRAYER_TIME + 1).done);
});

test('hiding in a bush: out of sight unless he is right on top of you', () => {
  const bushes = [{ x: 0, z: 0, r: 1.5, h: 1.8, hide: true }, { x: 10, z: 0, r: 1.2, h: 1.0, hide: false }];
  assert.ok(bushAt(bushes, 0.5, 0));
  assert.equal(bushAt(bushes, 10, 0), null, 'not one you can get into');
  assert.equal(bushAt(bushes, 3, 0), null);
  assert.ok(hiddenInBush(bushes, 0.3, 0, 8, 0));
  assert.ok(!hiddenInBush(bushes, 0.3, 0, 1.5, 0), 'he hears the leaves');
  const empty = new CollisionWorld();
  assert.ok(sightBlocked(empty, -6, 0, 6, 0, NIGHT.SIGHT_MIN_H, bushes), 'a tall bush blocks his view across it');
  assert.ok(!sightBlocked(empty, -6, 3, 6, 3, NIGHT.SIGHT_MIN_H, bushes), 'but not past it');
  assert.ok(!sightBlocked(empty, 6, 0, 14, 0, NIGHT.SIGHT_MIN_H, bushes), 'a low bush does not');
});

test('the van keeps left and pulls up gently', () => {
  const path = [[0, 0], [0, -10], [10, -10]]; // north, then east
  const left = offsetPath(path, 1.5);
  assert.ok(left[0][0] < 0, 'heading north (-z), the left is west');
  assert.ok(left[2][1] < -10, 'heading east, the left is north');
  const cum = pathLengths(path);
  assert.equal(cum.at(-1), 20);
  const p = pointAlong(path, cum, 15);
  assert.deepEqual([p.x, p.z, p.dx, p.dz], [5, -10, 1, 0]);
  assert.equal(vanSpeed(500), 8);
  assert.ok(vanSpeed(3) < 4 && vanSpeed(0) > 0, 'slow near the end, never quite stopped till there');
});

test('a showdown with him: tougher than you, but beatable', () => {
  // his swings land only close and in front of him
  assert.ok(swingLands(1.2, 0.3));
  assert.ok(!swingLands(SHOWDOWN.REACH + 0.1, 0), 'step back and it misses');
  assert.ok(!swingLands(1, SHOWDOWN.CONE + 0.1), 'beside him it misses');
  // blocked hits only sting; he takes a dozen-odd clean hits, you take fewer of his
  assert.equal(hitOnHim('kick', true), SHOWDOWN.BLOCKED);
  assert.equal(hitOnHim('punch', false), SHOWDOWN.HIT.punch);
  assert.equal(hitOnHim('headbutt', false), 0);
  assert.ok(SHOWDOWN.HIM > SHOWDOWN.ME);
  const kicks = Math.ceil(SHOWDOWN.HIM / SHOWDOWN.HIT.kick), his = Math.ceil(SHOWDOWN.ME / SHOWDOWN.HURT.kick);
  assert.ok(kicks >= 10 && kicks <= 18, `${kicks} kicks to beat him`);
  assert.ok(his >= 4 && his < kicks / 2, `${his} of his kicks to beat you`);
  // you can't win quicker than the server allows (the intro, then every clean kick as fast as they come)
  assert.ok((SHOWDOWN.INTRO + kicks * STRIKES.kick.cooldown) * 1000 > FIGHT_MIN_MS);
  // you see his swing coming in time to step back
  assert.ok(SHOWDOWN.TELL >= 0.3);
});

test('a night on the park clock runs 8 am to 8 am; the gates are locked 8 pm to 8 am', () => {
  const MON = 0, TUE = 1440;
  assert.equal(nightOf(MON + 20 * 60), nightOf(TUE + 7 * 60 + 59), 'Monday night is one night');
  assert.notEqual(nightOf(TUE + 7 * 60 + 59), nightOf(TUE + 8 * 60), 'a new one at 8 am');
  assert.equal(nightOf(7 * 60), nightOf(WEEK - 60), 'Sunday night runs into Monday morning');
  assert.ok(parkShutAt(PARK_HOURS.SHUT) && parkShutAt(TUE + 3 * 60) && !parkShutAt(PARK_HOURS.OPEN) && !parkShutAt(19 * 60 + 59));
  assert.equal(SHIFT.LOCK, PARK_HOURS.SHUT);
  assert.equal(SHIFT.OPEN, PARK_HOURS.OPEN);
});

test('he starts from the Bancroft Road and Barnes Road gates a night each in turn (issue 70)', () => {
  assert.deepEqual(KEEPER_STARTS, ['Bancroft Road', 'Barnes Road']);
  // on the shared clock, 8 pm on seven nights running, across the turn of a week: one more each night
  const day = (1440 * 60000) / CLOCK_SPEED; // real ms in a park day
  let ms = Date.UTC(2026, 11, 16, 12);
  while (parkClock(ms) % 1440 < 20 * 60 || parkClock(ms) % 1440 > 20 * 60 + 5) ms += 60000 / CLOCK_SPEED;
  const nights = [];
  for (let i = 0; i < 9; i++) nights.push(nightNumber(parkClock(ms + i * day), ms + i * day));
  for (let i = 1; i < nights.length; i++) assert.equal(nights[i] - nights[i - 1], 1, JSON.stringify(nights));
  // the same night after midnight, and with the clock a few hours on (Z on your own)
  assert.equal(nightNumber(parkClock(ms + day / 6), ms + day / 6), nights[0]);
  assert.equal(nightNumber((parkClock(ms) + 120) % WEEK, ms), nights[0]);
});

test('his round: on to the nearest gate each time, his start gate locked last', () => {
  const g = [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 10, z: 0 }, { x: 50, z: 0 }, { x: 110, z: 5 }];
  assert.deepEqual(gateRound(g, 0), [2, 3, 1, 4, 0]);
  assert.deepEqual(gateRound(g, 4), [1, 3, 2, 0, 4]);
  for (let s = 0; s < g.length; s++) {
    const r = gateRound(g, s);
    assert.equal(r.at(-1), s, 'his own gate last');
    assert.deepEqual([...r].sort(), [0, 1, 2, 3, 4], 'every gate once');
  }
  assert.deepEqual(gateRound([], 0), []);
});
