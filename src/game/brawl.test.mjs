import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Brawl } from './Brawl.js';
import { STRIKES, COMBO_DOWN } from './strike.js';
import { Npc } from '../characters/Npc.js';
import { CollisionWorld } from '../world/collision.js';
import { Health, HEALTH } from './health.js';

const DT = 1 / 60;
globalThis.performance ??= { now: () => Date.now() };
globalThis.window ??= {}; // (no Web Audio here: the sounds are silent)

/** A player at the origin facing north (-z), a character in front, fakes for the rest. */
function rig({ npcAt = [0, -1], ball = null, walkers = [], remotes = [] } = {}) {
  const world = { collision: new CollisionWorld(), heightAt: () => 0 };
  const triggered = [];
  const player = {
    position: new THREE.Vector3(0, 0, 0), facing: 0, mods: { kick: 1 },
    character: { trigger: (n) => triggered.push(n) },
    shoved: null, shove(vx, vz) { this.shoved = [vx, vz]; return true; },
  };
  const character = { object: new THREE.Object3D(), update() {}, def: { name: 'Lano', height: 1.85 } };
  const npc = new Npc({ def: { name: 'Lano', lat: 0, lon: 0 }, character, world, projection: { toLocal: () => ({ x: npcAt[0], z: npcAt[1] }) } });
  const shouts = [], hits = [], kicks = [], pops = [], toasts = [], sent = [];
  const life = {
    enabled: true,
    strikeTargets: () => walkers.filter((w) => w.mode !== 'down').map((w) => ({ x: w.x, z: w.z, r: 0.3, walker: w })),
    hitWalker: (w, vx, vz, down) => { hits.push({ w, vx, vz, down }); if (down) w.mode = 'down'; return true; },
    shout: (owner, text) => shouts.push(text),
    sawFight() {},
  };
  const football = ball && {
    inMatch: false,
    ball: { position: new THREE.Vector3(ball[0], 0.11, ball[1]) },
    freeKick: (yaw, opts) => kicks.push({ yaw, opts }),
  };
  const online = {
    active: remotes.length > 0, myId: 1,
    strikeTargets: () => remotes.map((r) => ({ x: r.object.position.x, z: r.object.position.z, r: 0.35, remote: r.id })),
    sendAct: (a, to = null) => sent.push({ a, to }),
  };
  const hud = { pop: (t) => pops.push(t), toast: (t) => toasts.push(t), say() {} };
  const b = new Brawl({ player, world, npcs: [npc], life, football, online, hud, lano: npc, canHit: (n) => !n.down });
  const cam = new THREE.PerspectiveCamera(), far = { position: new THREE.Vector3(50, 0, 50) };
  const run = (secs, ctx = {}) => { for (let t = 0; t < secs; t += DT) { b.update(DT, { allowed: true, ...ctx }); npc.update(DT, cam, far); ctx = { ...ctx, kick: false, punch: false }; } };
  // waits out the cooldown, presses the key, then lets it land
  const press = (kind, after = 0.3) => { run(Math.max(0, b.cool) + DT); run(after, { [kind]: true }); };
  return { b, player, npc, triggered, shouts, hits, kicks, pops, toasts, sent, run, press };
}

test('punching a character: they stagger, three in a row floors them, then they get up', () => {
  const r = rig();
  r.run(0.05, { punch: true });
  assert.deepEqual(r.triggered, ['Punch']);
  assert.equal(r.npc.reel, null, 'the hit lands with the fist, not on the key press');
  r.run(STRIKES.punch.windup + 0.02);
  assert.ok(r.npc.reel, 'staggering');
  assert.equal(r.b.last, 'npc');
  assert.equal(r.shouts.length, 1, 'says something');
  // spam: the cooldown holds the next one back
  r.run(0.05, { punch: true });
  assert.equal(r.triggered.length, 1);
  for (let i = 1; i < COMBO_DOWN; i++) {
    r.npc.object.position.set(0, 0, -1); // (step back in)
    r.press('punch');
  }
  assert.ok(r.npc.down, 'floored by the third punch');
  assert.equal(r.b.stats.floored, 1);
  r.run(4);
  assert.equal(r.npc.down, null, 'back up');
  assert.ok(r.shouts.length >= COMBO_DOWN + 1, 'complains getting up');
});

test('a kick floors a character straight away, pushing them the way you kicked', () => {
  const r = rig({ npcAt: [-0.9, -0.6] }); // half left
  r.run(0.3, { kick: true });
  assert.deepEqual(r.triggered, ['Kick']);
  assert.ok(r.player.facing > 0.5, 'turned to face them');
  assert.ok(r.npc.down, 'down');
  r.run(0.3);
  assert.ok(r.npc.object.position.x < -1.1, `thrown away to the left (${r.npc.object.position.x.toFixed(2)})`);
});

test('nobody there: a swing at thin air', () => {
  const r = rig({ npcAt: [0, 5] });
  r.run(0.4, { punch: true });
  assert.deepEqual(r.triggered, ['Punch']);
  assert.equal(r.b.last, 'miss');
  assert.equal(r.npc.reel, null);
});

test('the kick key kicks the ball; a punch at it is a handball; people come first', () => {
  const r = rig({ npcAt: [0, 8], ball: [0.2, -0.9] });
  r.run(0.1, { kick: true });
  assert.equal(r.kicks.length, 1);
  assert.equal(r.b.last, 'ball');
  assert.equal(r.kicks[0].opts, undefined, 'a full kick');
  r.press('punch');
  assert.equal(r.kicks.length, 2);
  assert.equal(r.kicks[1].opts.clip, 'Punch');
  assert.ok(r.kicks[1].opts.power < 1, 'a soft knock');
  assert.equal(r.pops.length, 1, '"Handball!"');
  // someone stood next to the ball: they get it
  const s = rig({ npcAt: [0, -1], ball: [0.2, -0.9] });
  s.run(0.3, { kick: true });
  assert.equal(s.kicks.length, 0);
  assert.ok(s.npc.down);
});

test('people on the pavement: hit through Life, combos counted on each of them', () => {
  const w = { x: 0, z: -1, mode: 'walk' };
  const r = rig({ npcAt: [0, 9], walkers: [w] });
  r.run(0.3, { punch: true });
  assert.equal(r.hits.length, 1);
  assert.equal(r.hits[0].down, false);
  assert.ok(r.hits[0].vz < 0, 'pushed away (north)');
  r.press('kick');
  assert.equal(r.hits[1].down, true);
});

test('online: a player you hit is named to the server; their hit on you knocks you back', () => {
  const other = { id: 7, name: 'Ben', object: { position: new THREE.Vector3(0, 0, -1) }, character: { trigger() {} } };
  const r = rig({ npcAt: [0, 9], remotes: [other] });
  r.run(0.3, { punch: true });
  assert.equal(r.b.last, 'player');
  assert.deepEqual(r.sent.at(-1), { a: 'p', to: 7 });
  // a miss is still sent (everyone sees the swing)
  r.player.facing = Math.PI;
  r.press('kick');
  assert.deepEqual(r.sent.at(-1), { a: 'k', to: null });
  // Ben kicks you
  r.b.remoteAct(other, 'k', 1, 1);
  r.run(0.05);
  assert.equal(r.player.shoved, null, 'lands with his foot, not straight away');
  r.run(STRIKES.kick.windup);
  assert.ok(r.player.shoved && r.player.shoved[1] > 0, 'knocked back away from him (south)');
  assert.match(r.toasts[0], /Ben kicked you/);
  // Ben's hit on someone else, or while you're in a lobby game: nothing happens to you
  r.player.shoved = null;
  r.b.remoteAct(other, 'p', 5, 1);
  r.run(0.3);
  assert.equal(r.player.shoved, null);
  r.b.remoteAct(other, 'p', 1, 1);
  r.run(0.3, { hittable: false });
  assert.equal(r.player.shoved, null);
});

test('not allowed (in a car, on a ride, in a match): nothing, and a swing in progress never lands', () => {
  const r = rig();
  r.run(0.3, { punch: true, allowed: false });
  assert.deepEqual(r.triggered, []);
  r.run(0.05, { punch: true });
  r.run(0.3, { allowed: false });
  assert.equal(r.npc.reel, null);
});

test('other targets (the park keeper): aimed at like a character, onHit gets the outcome and the combo', () => {
  const r = rig({ npcAt: [0, 9] });
  const keeper = { position: new THREE.Vector3(0.6, 0, -0.9) };
  const got = [];
  let can = true;
  const remove = r.b.addTarget({ object: keeper, canHit: () => can, onHit: (kind, o) => got.push({ kind, ...o }) });
  r.press('punch');
  assert.equal(r.b.last, 'extra');
  assert.equal(got[0].kind, 'punch');
  assert.equal(got[0].combo, 1);
  assert.equal(got[0].down, false);
  assert.ok(r.player.facing < -0.2, 'turned towards him (half right)');
  r.press('punch');
  r.press('punch');
  assert.equal(got[2].combo, COMBO_DOWN);
  assert.equal(got[2].down, true);
  r.press('kick');
  assert.equal(got[3].down, true);
  can = false;
  r.press('punch');
  assert.equal(got.length, 4, 'not while canHit() says no');
  can = true;
  remove();
  r.press('punch');
  assert.equal(got.length, 4, 'gone once removed');
});

test('hitBy: a character\'s hit knocks you back away from them, and onHurt hears it', () => {
  const r = rig({ npcAt: [0, 9] });
  const hurt = [];
  r.b.onHurt = (kind, o) => hurt.push({ kind, ...o });
  const o = r.b.hitBy('kick', 0, -1); // from the north
  assert.ok(o && r.player.shoved[1] > 0, 'pushed south');
  assert.equal(hurt.length, 1);
  assert.equal(hurt[0].kind, 'kick');
  r.player.shove = () => false; // on a ride: can't be moved
  assert.equal(r.b.hitBy('punch', 0, -1), null);
  assert.equal(hurt.length, 1);
  assert.equal(r.b.hitBy('headbutt', 0, -1), null);
});

test('hits on you take your health: a player\'s punch or kick by default, the keeper his own', () => {
  const r = rig({ npcAt: [0, 9] });
  r.player.health = new Health();
  r.b.hitBy('punch', 0, -1);
  assert.equal(r.player.health.hp, HEALTH.MAX - HEALTH.HIT.punch);
  r.b.hitBy('kick', 0, -1);
  assert.equal(r.player.health.hp, HEALTH.MAX - HEALTH.HIT.punch - HEALTH.HIT.kick);
  const before = r.player.health.hp;
  r.b.hitBy('kick', 0, -1, { damage: 22, by: 'keeper' });
  assert.equal(r.player.health.hp, before - 22);
  assert.equal(r.player.health.lastBy, 'keeper');
  // can't be moved (on a ride): it didn't land, so no damage either
  r.player.shove = () => false;
  r.b.hitBy('kick', 0, -1);
  assert.equal(r.player.health.hp, before - 22);
});
