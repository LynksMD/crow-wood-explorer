// The animation layer on the rigged models (model.js Rig), run headless on a real GLB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadCharacterModel } from './model.js';

const GLB = new URL('../../public/characters/friend/model.glb', import.meta.url);
const buf = fs.readFileSync(GLB);
const gltf = await new Promise((res, rej) => new GLTFLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej));
GLTFLoader.prototype.loadAsync = async () => gltf; // model.js loads by URL; hand it the parsed file
const model = await loadCharacterModel('test://friend.glb');

const DT = 1 / 60;
const GRAVITY = 18;

/** A rig plus a tiny stand-in for the player: speed, facing, a jump arc. */
function sim() {
  const rig = model.instance(model.height); // at the height the clips were made for
  const hips = rig.object.getObjectByName('hips');
  const s = { rig, speed: 0, facing: 0, y: 0, vy: 0, air: false, t: 0, worst: 0 };
  s.step = (secs, fn) => {
    for (let i = 0, n = Math.round(secs / DT); i < n; i++) {
      fn?.(s);
      if (s.air) { s.vy -= GRAVITY * DT; s.y += s.vy * DT; if (s.y <= 0) { s.y = 0; s.vy = 0; s.air = false; } }
      rig.object.rotation.y = s.facing;
      rig.update(DT, { speed: s.speed, facing: s.facing, airborne: s.air, vy: s.vy });
      s.t += DT;
      const sum = [...rig.weights.values()].reduce((a, b) => a + b, 0);
      s.worst = Math.max(s.worst, Math.abs(sum - 1));
    }
    return s;
  };
  s.toward = (v) => (x) => { x.speed += (v - x.speed) * (1 - Math.exp(-12 * DT)); };
  s.hipY = () => { rig.object.updateMatrixWorld(true); return hips.getWorldPosition(new THREE.Vector3()).y; };
  s.w = (name) => { let x = 0; for (const [a, v] of rig.weights) if (a.getClip().name === name) x += v; return x; };
  return s;
}

test('clip weights always add up to 1 (no bind pose showing through)', () => {
  const s = sim();
  s.step(0.5).step(0.6, s.toward(4.2)).step(0.8, s.toward(8.5)).step(0.5, (x) => { x.facing += 2.5 * DT; });
  s.step(0.02, (x) => { if (!x.air) { x.air = true; x.vy = 5.2; } }).step(1).step(0.6, s.toward(0));
  s.rig.trigger('Kick');
  s.step(0.8);
  assert.ok(s.worst < 1e-6, `weights drifted from 1 by ${s.worst}`);
});

test('idle → walk → run blend with speed, Walk and Run sharing one step phase', () => {
  const s = sim();
  s.step(0.3);
  assert.equal(s.w('Idle'), 1);
  s.step(1, s.toward(4.2));
  assert.ok(s.w('Walk') > 0.99, 'walking pace is all Walk');
  s.step(1, s.toward(8.5));
  assert.ok(s.w('Run') > 0.99, 'sprinting is all Run');
  s.speed = 6.4; // between the two: both play, in step
  s.step(0.2);
  assert.ok(s.w('Walk') > 0.1 && s.w('Run') > 0.1, `mid-blend Walk ${s.w('Walk')} Run ${s.w('Run')}`);
  const { Walk, Run } = s.rig.actions;
  assert.ok(Math.abs(Walk.time / Walk.getClip().duration - Run.time / Run.getClip().duration) < 1e-6, 'same normalized phase');
});

test('jumping shows the air pose; landing dips the knees, more for a longer fall', () => {
  const dipAfter = (vy0, y0) => {
    const s = sim();
    s.step(0.3);
    s.step(DT, (x) => { x.air = true; x.vy = vy0; x.y = y0; });
    let sawAir = false, low = Infinity;
    for (let i = 0; i < 120; i++) {
      s.step(DT);
      if (s.rig.state === 'air') sawAir = true;
      if (sawAir && s.rig.state === 'loco') low = Math.min(low, s.hipY());
    }
    assert.ok(sawAir, 'went into the air pose');
    return s.hipY() - low; // how far the hips dropped on landing (back up by the end)
  };
  const jump = dipAfter(5.2, 0), drop = dipAfter(0, 2.5);
  assert.ok(jump > 0.03, `a jump's landing dips (${jump.toFixed(3)} m)`);
  assert.ok(drop > jump + 0.05, `a 2.5 m drop dips more (${drop.toFixed(3)} vs ${jump.toFixed(3)} m)`);
});

test('stepping off a kerb (a moment in the air) does not flash the jump pose', () => {
  const s = sim();
  s.step(0.5, s.toward(4.2));
  s.step(DT, (x) => { x.air = true; x.vy = 0; x.y = 0.12; });
  let air = false;
  for (let i = 0; i < 30 && s.air; i++) { s.step(DT); air ||= s.rig.state === 'air'; }
  assert.ok(!s.air, 'landed');
  assert.ok(!air, 'stayed in the walk');
});

test('leans into turns, forwards speeding up, back pulling up', () => {
  const s = sim();
  s.step(1, s.toward(8.5));
  s.step(0.5, (x) => { x.facing += 2.5 * DT; }); // turning left
  assert.ok(s.rig.bank > 0.1 && s.rig.object.rotation.z === s.rig.bank, `banks left (+z), got ${s.rig.bank}`);
  assert.ok(s.rig.look > 0.1, 'head looks into the turn');
  const r = sim();
  r.step(0.3);
  let fwd = 0;
  r.step(0.3, (x) => { r.toward(8.5)(x); fwd = Math.min(fwd, x.rig.pitch); });
  assert.ok(fwd < -0.05, `leans forwards setting off (${fwd})`);
  let back = 0;
  r.step(1.2, (x) => { x.speed = 8.5; });
  r.step(0.4, (x) => { r.toward(0)(x); back = Math.max(back, x.rig.pitch); });
  assert.ok(back > 0.03, `leans back pulling up (${back})`);
  r.step(1.5);
  assert.ok(Math.abs(r.rig.pitch) < 0.01 && Math.abs(r.rig.bank) < 0.01, 'stands straight again');
});

test('a facing snap (teleport) is not read as a turn', () => {
  const s = sim();
  s.step(1, s.toward(8.5));
  s.step(DT, (x) => { x.facing += 2.5; });
  s.step(0.2);
  assert.ok(Math.abs(s.rig.bank) < 0.02, `no lean from a snap (${s.rig.bank})`);
});

test('a held pose and climbing drop the lean and the knee-dip', () => {
  const s = sim();
  s.step(1, s.toward(8.5)).step(0.3, (x) => { x.facing += 2.5 * DT; });
  for (let i = 0; i < 60; i++) s.rig.update(DT, { speed: 0, facing: s.facing, pose: 'Sit' });
  assert.ok(s.w('Sit') > 0.99, 'the pose has taken over');
  assert.ok(Math.abs(s.rig.bank) < 0.01, 'no leftover lean');
  for (let i = 0; i < 20; i++) s.rig.update(DT, { speed: 3, facing: s.facing, vaulting: true });
  assert.equal(s.rig.state, 'climb');
  assert.equal(s.rig.land, null);
});

test('footPhase grows π per footfall, only while walking or running on the ground', () => {
  const s = sim();
  s.step(0.5);
  assert.equal(s.rig.footPhase, 0, 'standing: no steps');
  s.step(0.5, (x) => { x.speed = 4.2; });
  const a = s.rig.footPhase;
  s.step(2.1333, (x) => { x.speed = 4.2; }); // four Walk cycles (0.533 s each) at the speed it was made for
  const steps = (s.rig.footPhase - a) / Math.PI;
  assert.ok(Math.abs(steps - 8) < 0.1, `8 footfalls in four cycles, got ${steps.toFixed(2)}`);
  const { Walk } = s.rig.actions; // a foot is down at each multiple of π: the clip's phase 0 / 0.5
  assert.ok(Math.abs(((s.rig.footPhase / (2 * Math.PI)) % 1) - Walk.time / Walk.getClip().duration) < 1e-6, 'in step with the clip');
  const b = s.rig.footPhase;
  s.step(DT, (x) => { x.air = true; x.vy = 5.2; });
  while (s.air) s.step(DT);
  assert.ok(s.rig.footPhase - b < 0.25, 'no steps counted in the air');
  s.speed = 0;
  s.step(1);
  const c = s.rig.footPhase;
  s.step(1);
  assert.equal(s.rig.footPhase, c, 'stopped: no more steps');
});
