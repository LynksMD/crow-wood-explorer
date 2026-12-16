import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Character } from '../characters/Character.js';
import { pointInPoly } from '../../shared/arena.js';
import { NavGrid } from './story/nav.js';
import { sfx } from './sfx.js';
import { formatMoney } from './money.js';
import {
  TALK_AT, SHOUT_AT, LOSE_AT, COOLDOWN, CHASE_SPEED, STROLL_SPEED, AFTER_ATTACK,
  SHOUTS, LOST, PAID, LEAVES, SNAPS, HUFFS, pick, pickAsk, askPence, askRound, angerAfter, outcome, overShoulder,
} from './johnRules.js';

const DEF = {
  id: '20p-john', name: '20p John', style: 'cartoon', height: 1.84, color: '#6b3fa0',
  look: {
    skin: '#e9b795', eyes: '#4d7a4a', brows: '#b5561f', hair: { style: 'short', color: '#b5561f' },
    outfit: { top: 'shirt', shirt: '#6b3fa0', trousers: '#3d3f45', shoes: '#e8e6df' },
  },
};
const STAND = 1.75; // m between you while you talk
const SEE = 90; // m: further away than this he isn't drawn
const ATTACK_TIME = 7; // s: outrun him this long and he gives up
const KEEP_KEYS = new Set(['Escape', 'KeyG', 'KeyN', 'Backquote']); // what still works in the cutscene
const rand = (n) => Math.random() * n;

/**
 * 20p John, who wanders Crow Wood Park after your change. There's one of him, in every mode; in
 * a lobby each player has their own (nothing about him goes over the network).
 *
 *   roam    strolling about. Once he's over the last time (COOLDOWN), coming within SHOUT_AT…
 *   chase   …he shouts and hurries after you, until he's lost you (LOSE_AT) or reaches you (TALK_AT)
 *   scene   the cutscene: he asks, you pick one of three answers, his anger meter moves
 *   attack  the meter filled up: out comes the rusty knife. He knocks you back, then legs it
 *
 * His anger carries over from one meeting to the next until the page is closed. The rules and
 * his lines are in johnRules.js.
 */
export class John {
  constructor({ world, scene, player, follow, camera, pcsos, money }) {
    Object.assign(this, { world, scene, player, follow, camera, pcsos, money });
    this.state = 'roam';
    this.anger = 0;
    this.shown = 0; // the meter, easing towards anger
    this.cooldown = 0;
    this.at = { x: 0, z: 0, yaw: 0, stuck: 0 }; // where he is (pcsos.move walks him round fences)
    this.speed = 0;
    this.shout = ''; // said from a distance, over his head
    this.shoutT = 0;
    this.sc = null; // the cutscene: { step, t, round, amount, options, side, line, … }
    this.pickNow = null;
    const park = world.features.areas.find((a) => /^crow wood park$/i.test(a.name || ''));
    this.park = park ? park.rings[0].map((p) => (Array.isArray(p) ? p : [p.x, p.z])) : null;
    this.nav = pcsos.nav || (this.park ? new NavGrid(world.collision, ...middle(this.park), { half: 90 }) : null);
    this.panel = document.getElementById('john-scene');
    this.plate = document.getElementById('john-plate');
    this.fill = this.plate.querySelector('.john-meter i');
    this.panel.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-pick]');
      if (b) { b.blur(); this.pickNow = +b.dataset.pick; }
    });
  }

  async load() {
    this.character = await Character.create(DEF);
    dress(this.character);
    this.knife = this.character.body.getObjectByName('knife');
    this.scene.add(this.character.object);
    this.nav?.build(); // (now, behind the loading screen, not as a hitch in the middle of a walk)
    this.spawn();
  }

  get inScene() {
    return this.state === 'scene';
  }

  /** Somewhere at random in the park that can be walked to, not right on top of you. */
  spawn() {
    const p = this.player.position;
    let spot = null;
    for (let i = 0; i < 60; i++) {
      const c = this.parkPoint();
      if (Math.hypot(c.x - p.x, c.z - p.z) < SHOUT_AT * 1.5) continue;
      if (!this.nav || this.nav.path(p.x, p.z, c.x, c.z)) { spot = c; break; }
    }
    spot = this.world.collision.findFreeSpot((spot || p).x, (spot || p).z, 0.4);
    this.at.x = spot.x;
    this.at.z = spot.z;
    this.stroll();
    this.place(0);
  }

  /** A random walkable point in Crow Wood Park. */
  parkPoint() {
    if (!this.park) return { x: this.player.position.x + rand(80) - 40, z: this.player.position.z + rand(80) - 40 };
    const xs = this.park.map((q) => q[0]), zs = this.park.map((q) => q[1]);
    const x0 = Math.min(...xs), z0 = Math.min(...zs), w = Math.max(...xs) - x0, h = Math.max(...zs) - z0;
    for (let i = 0; i < 80; i++) {
      const x = x0 + rand(w), z = z0 + rand(h);
      if (pointInPoly(x, z, this.park) && this.world.collision.isFree(x, z, 0.5)) return { x, z };
    }
    return { x: x0 + w / 2, z: z0 + h / 2 };
  }

  /** Picks the next place to wander to: mostly the park, now and then wherever he fancies. */
  stroll() {
    const o = this.at;
    this.goal = Math.random() < 0.75 ? this.parkPoint() : { x: o.x + rand(80) - 40, z: o.z + rand(80) - 40 };
    this.wait = 0;
    o.stuck = 0;
    o.replan = 0;
  }

  /* ---------------------------------------------------------- per frame */

  /** In the cutscene 1/2/3 answer him and the other keys do nothing (before anything else reads them). */
  grabKeys(input) {
    if (!this.inScene) return;
    for (const [i, n] of [1, 2, 3].entries()) if (input.wasPressed(`Digit${n}`) || input.wasPressed(`Numpad${n}`)) this.pickNow = i;
    for (const k of input.pressed) if (!KEEP_KEYS.has(k)) input.pressed.delete(k);
  }

  /**
   * After player.update and before the camera's.
   * ctx: { ready: you're on foot with nothing else going on, paused: the menu's open }
   */
  update(dt, { ready, paused }) {
    if (paused) return;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.shoutT = Math.max(0, this.shoutT - dt);
    const p = this.player.position, o = this.at;
    const d = Math.hypot(p.x - o.x, p.z - o.z);
    const bx = o.x, bz = o.z;
    if (!ready && this.state !== 'roam') this.calmDown();
    if (this.state === 'roam') {
      if (ready && !this.cooldown && d < SHOUT_AT) this.startChase();
      else this.roam(dt);
    } else if (this.state === 'chase') this.chase(dt, d);
    else if (this.state === 'scene') this.runScene(dt, d);
    else if (this.state === 'attack') this.attack(dt, d);
    const moved = Math.hypot(o.x - bx, o.z - bz);
    this.speed = THREE.MathUtils.damp(this.speed, dt > 0 ? Math.min(8, moved / dt) : 0, 10, dt);
    if (this.state !== 'scene' && moved > 0.1 * dt) turn(o, Math.atan2(-(o.x - bx), -(o.z - bz)), 10, dt);
    this.place(dt);
  }

  /** One step towards (x, z), round fences and buildings. */
  walk(x, z, speed, dt) {
    const o = this.at, bx = o.x, bz = o.z;
    this.pcsos.move(o, x, z, speed, dt);
    // (kept under 3: past that a PCSO gives up and comes round another way, which isn't for him)
    o.stuck = Math.hypot(o.x - bx, o.z - bz) < speed * dt * 0.3 ? Math.min(2.5, (o.stuck || 0) + dt) : 0;
  }

  roam(dt) {
    const o = this.at;
    if (this.wait > 0) { this.wait -= dt; if (this.wait <= 0) this.stroll(); return; }
    this.walk(this.goal.x, this.goal.z, this.hurry > 0 ? 4.5 : STROLL_SPEED, dt);
    this.hurry = Math.max(0, (this.hurry || 0) - dt);
    if (o.path) o.replan = 60; // the goal doesn't move: no need to plan the way again
    if (Math.hypot(this.goal.x - o.x, this.goal.z - o.z) < 1 || o.stuck > 1.5 || !o.path) this.wait = 1 + rand(4);
  }

  startChase() {
    this.state = 'chase';
    this.at.replan = 0;
    this.nextShout = 0;
  }

  chase(dt, d) {
    const p = this.player.position;
    if (d > LOSE_AT) { this.say(pick(LOST, Math.random)); this.calmDown(); return; }
    if ((this.nextShout -= dt) <= 0) {
      this.nextShout = 5 + rand(3);
      this.say(pick(SHOUTS, Math.random));
      this.character.trigger('Wave');
    }
    // (not through a fence, or while you're mid-jump or climbing over something)
    const level = Math.abs(this.world.heightAt(this.at.x, this.at.z) - p.y) < 0.6;
    if (d < TALK_AT && level && this.player.grounded && !this.player.vault && !this.wallBetween()) { this.startScene(); return; }
    this.walk(p.x, p.z, d < 1.2 ? 0 : CHASE_SPEED * this.player.mods.speed, dt);
  }

  wallBetween() {
    const p = this.player.position;
    return this.world.collision.crossesWall(this.at.x, this.at.z, p.x, p.z);
  }

  /** Back to wandering about, whatever he was doing. */
  calmDown() {
    if (this.inScene) this.endScene();
    this.state = 'roam';
    this.knife.visible = false;
    this.stroll();
  }

  say(text) {
    this.shout = text;
    this.shoutT = 2.8;
    sfx.at({ x: this.at.x, y: 1.6, z: this.at.z }, { ref: 8, max: 60 }).ui('switch');
  }

  /* ---------------------------------------------------------- the cutscene */

  startScene() {
    const p = this.player.position, o = this.at;
    const d = Math.hypot(o.x - p.x, o.z - p.z) || 1;
    this.state = 'scene';
    this.shoutT = 0;
    this.pickNow = null;
    this.sc = { step: 'enter', t: 0, round: 0, amount: pickAsk(), line: { x: (o.x - p.x) / d, z: (o.z - p.z) / d }, side: 1, tighten: 1 };
    this.player.velocity.set(0, 0, 0);
    this.pickSide();
    document.body.classList.add('in-cutscene');
    this.panel.hidden = false;
    this.show(DEF.name, '…');
    this.shot('john', false); // (swings round from behind you; the angles after this are cuts)
  }

  endScene() {
    this.sc = null;
    this.panel.hidden = true;
    document.body.classList.remove('in-cutscene');
    this.follow.setView(null);
    this.player.frozen = false;
    this.cooldown = COOLDOWN;
  }

  runScene(dt, d) {
    const s = this.sc, o = this.at, p = this.player.position;
    this.player.frozen = true; // (every frame: closing the menu would let you go)
    if (d > TALK_AT * 2) { this.calmDown(); return; } // (you've been moved: a lobby game, a respawn)
    s.t += dt;
    // face each other, a step or two apart
    turn(o, Math.atan2(o.x - p.x, o.z - p.z), 10, dt);
    turn(this.player, Math.atan2(p.x - o.x, p.z - o.z), 10, dt, 'facing');
    const gap = d - STAND;
    if (Math.abs(gap) > 0.04) {
      const step = Math.sign(gap) * Math.min(Math.abs(gap), 3 * dt);
      const r = this.world.collision.resolve(o.x - s.line.x * step, o.z - s.line.z * step, 0.35, { npc: true, bin: true });
      o.x = r.x; o.z = r.z;
    }
    const chosen = this.pickNow;
    this.pickNow = null;
    if (s.step === 'enter' && s.t > 1) this.ask();
    else if (s.step === 'ask' && s.options[chosen]) this.answer(s.options[chosen]);
    else if (s.step === 'reply' && s.t > 1.7) this.react();
    else if (s.step === 'react' && s.t > 1.9) {
      if (s.end === 'again') { s.round++; this.ask(); }
      else if (s.end === 'attack') this.startAttack();
      else { this.calmDown(); this.hurry = 4; }
    }
  }

  next(step) {
    this.sc.step = step;
    this.sc.t = 0;
  }

  ask() {
    const a = askRound(this.sc.round, this.sc.amount);
    this.sc.options = a.options;
    this.next('ask');
    this.show(DEF.name, a.line, a.options);
    sfx.ui('switch');
  }

  /** Your answer: cut to you saying it, over his shoulder. */
  answer(option) {
    let { kind, text } = option;
    if (kind === 'pay' && !this.money.spend(askPence(this.sc.amount))) {
      kind = 'broke';
      text = this.money.balance ? `I'd give you ${this.sc.amount}, but I've only got ${formatMoney(this.money.balance)}.` : 'I would, but I\'ve got nothing left.';
    }
    this.sc.kind = kind;
    this.next('reply');
    this.show('You', text);
    this.shot('you');
    if (kind === 'pay') this.player.character.trigger?.('Use');
    sfx.ui('select');
  }

  /** …and back to him for how he takes it. */
  react() {
    const s = this.sc;
    this.anger = angerAfter(this.anger, s.kind);
    s.end = outcome(s.kind, this.anger, s.round);
    this.next('react');
    const lines = { paid: PAID, attack: SNAPS, leaves: LEAVES }[s.end] || HUFFS[s.kind];
    this.show(DEF.name, pick(lines, Math.random));
    this.shot('john');
    if (s.end === 'paid') sfx.ui('confirm');
    else if (s.end === 'attack') { this.knife.visible = true; sfx.thud(0.7); }
  }

  /** The words at the bottom of the screen, and your answers if it's your turn. */
  show(name, line, options = []) {
    this.panel.querySelector('strong').textContent = name;
    this.panel.querySelector('p').textContent = line;
    for (const [i, b] of [...this.panel.querySelectorAll('button')].entries()) {
      b.hidden = !options[i];
      if (options[i]) b.querySelector('span').textContent = options[i].text;
    }
  }

  /** The side of the two of you with the clearer view, and closer in if neither is clear. Kept all scene. */
  pickSide() {
    const s = this.sc, p = this.player.position, col = this.world.collision;
    const j = { x: p.x + s.line.x * STAND, y: p.y, z: p.z + s.line.z * STAND };
    for (const tighten of [1, 0.75, 0.5]) {
      for (const side of [1, -1]) {
        const clear = [[p, j], [j, p]].every(([near, far]) => {
          const { cam, look } = overShoulder(near, far, s.line, side, this.camera.aspect, tighten);
          for (let k = 0; k <= 1; k += 0.1) if (col.blocksCamera(cam.x + (look.x - cam.x) * k, cam.y + (look.y - cam.y) * k, cam.z + (look.z - cam.z) * k, 0.2)) return false;
          return true;
        });
        s.side = side;
        s.tighten = tighten;
        if (clear) return;
      }
    }
  }

  /** Over your shoulder at John, or over his at you. cut: jump there; otherwise the camera swings round. */
  shot(who, cut = true) {
    const s = this.sc, p = this.player.position, f = this.follow;
    // (from where he'll be standing, so it doesn't drift while he shuffles up)
    const j = { x: p.x + s.line.x * STAND, y: this.world.heightAt(this.at.x, this.at.z), z: p.z + s.line.z * STAND };
    const { cam, look } = who === 'john' ? overShoulder(p, j, s.line, s.side, this.camera.aspect, s.tighten) : overShoulder(j, p, s.line, s.side, this.camera.aspect, s.tighten);
    const dx = cam.x - look.x, dy = cam.y - look.y, dz = cam.z - look.z, distance = Math.hypot(dx, dy, dz);
    const view = { yaw: Math.atan2(dx, dz), pitch: Math.asin(dy / distance), distance, focus: (out) => out.set(look.x, look.y, look.z) };
    f.setView(view);
    if (!cut) return;
    f.yaw = view.yaw;
    f.pitch = view.pitch;
    f.distance = distance;
    view.focus(f.target);
  }

  /* ---------------------------------------------------------- when he snaps */

  startAttack() {
    this.endScene();
    this.state = 'attack';
    this.attackT = 0;
    this.swing = 0;
    this.at.replan = 0;
    this.knife.visible = true;
    this.say('Come \'ere!');
  }

  attack(dt, d) {
    const p = this.player.position, o = this.at;
    this.attackT += dt;
    if (this.swing > 0) {
      this.swing -= dt;
      if (this.swing <= 0) this.legIt();
      return;
    }
    if (d > LOSE_AT || this.attackT > ATTACK_TIME) { this.say(pick(LOST, Math.random)); this.legIt(); return; }
    // (a moment to leg it before he starts)
    if (this.attackT < 0.5) return;
    if (d > 1.2 || this.wallBetween()) { this.walk(p.x, p.z, CHASE_SPEED * this.player.mods.speed, dt); return; }
    // got you: knocked back off your feet (no health in the game yet)
    this.swing = 0.6;
    const ux = (p.x - o.x) / (d || 1), uz = (p.z - o.z) / (d || 1);
    if (this.player.grounded && !this.player.vault) this.player.launch(ux * 5, 3, uz * 5);
    this.follow.shake = Math.max(this.follow.shake, 0.6);
    sfx.thud(0.9);
  }

  /** It's out of his system (mostly): off he runs. */
  legIt() {
    this.anger = Math.min(this.anger, AFTER_ATTACK);
    this.cooldown = COOLDOWN;
    this.calmDown();
    this.hurry = 6;
  }

  /* ---------------------------------------------------------- drawing him */

  place(dt) {
    const c = this.character, o = this.at, p = this.player.position;
    const near = Math.hypot(o.x - p.x, o.z - p.z) < SEE;
    c.object.visible = near;
    if (!near) return;
    c.object.position.set(o.x, this.world.heightAt(o.x, o.z), o.z);
    c.update(dt, { speed: this.speed, camera: this.camera, facing: o.yaw });
    if (c.shot) return; // (waving)
    const [cup, hand] = c.arms;
    if (this.inScene) cup.rotation.x = 1.15 + Math.sin(this.sc.t * 9) * 0.06; // rattling his cup at you
    if (this.knife.visible) hand.rotation.x = this.swing > 0 ? 2.4 - Math.sin(Math.min(1, (0.6 - this.swing) / 0.3) * Math.PI) * 1.4 : this.inScene ? 2.7 : 1.5; // (held up in the cutscene, or your head hides it)
  }

  /** His name, what he's shouting and the anger meter, over his head. After the camera has moved. */
  updatePlate(dt, hidden) {
    const o = this.at, el = this.plate;
    this.shown = THREE.MathUtils.damp(this.shown, this.anger, 5, dt);
    const d = Math.hypot(o.x - this.player.position.x, o.z - this.player.position.z);
    _p.copy(this.character.object.position);
    _p.y += 2.22;
    _p.project(this.camera);
    const on = !hidden && d < LOSE_AT + 5 && _p.z < 1 && Math.abs(_p.x) < 1.1 && Math.abs(_p.y) < 1.3;
    if (el.hidden !== !on) el.hidden = !on;
    if (!on) return;
    // (kept on the screen in the cutscene, however close the camera is)
    const x = ((_p.x + 1) / 2) * innerWidth, y = ((1 - _p.y) / 2) * innerHeight;
    el.style.transform = `translate(-50%, -100%) translate(${this.inScene ? THREE.MathUtils.clamp(x, 70, innerWidth - 70) : x}px, ${this.inScene ? Math.max(y, innerHeight * 0.07 + 50) : y}px)`;
    const left = `${Math.round((1 - Math.max(0.08, this.shown)) * 100)}%`; // (calm: a bit of green, not an empty bar)
    if (this.fill.style.width !== left) this.fill.style.width = left;
    const text = this.shoutT > 0 ? `“${this.shout}”` : '', q = el.querySelector('q');
    if (q.textContent !== text) q.textContent = text;
  }
}

const _p = new THREE.Vector3();

function turn(o, yaw, rate, dt, key = 'yaw') {
  const d = yaw - o[key];
  o[key] += Math.atan2(Math.sin(d), Math.cos(d)) * (1 - Math.exp(-rate * dt));
}

function middle(poly) {
  return [0, 1].map((k) => (Math.min(...poly.map((p) => p[k])) + Math.max(...poly.map((p) => p[k]))) / 2);
}

/**
 * What makes him John: a mustard bobble hat, a ginger beard, a baggy purple trackie with a white
 * stripe down the sleeves, odd trainers, a paper cup, and the knife (hidden until he snaps).
 * Then each part of him is merged into one mesh, so he's 6 draw calls rather than 40.
 */
function dress(character) {
  const { body, legs, arms } = character;
  const mesh = (geo, color, x, y, z, sx = 1, sy = 1, sz = 1) => {
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color }));
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    return m;
  };
  const ball = new THREE.SphereGeometry(1, 16, 10);
  const mustard = '#e0a81c', ginger = '#b5561f';
  body.add(
    mesh(new THREE.SphereGeometry(1, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2), mustard, 0, 1.79, 0.005, 0.172, 0.17, 0.185),
    mesh(new THREE.CylinderGeometry(1, 1, 1, 18), '#c48f10', 0, 1.8, 0.005, 0.178, 0.055, 0.19), // the turn-up
    mesh(ball, '#f4efe2', 0, 1.985, 0.005, 0.06, 0.06, 0.06), // the bobble
    mesh(ball, ginger, 0, 1.605, -0.045, 0.125, 0.105, 0.125), // beard
    mesh(ball, ginger, 0, 1.665, -0.152, 0.052, 0.012, 0.02), // moustache
    mesh(new THREE.CapsuleGeometry(0.26, 0.4, 6, 18), '#6b3fa0', 0, 1.07, 0, 0.95, 1, 0.84), // the trackie hangs off him
    mesh(ball, '#6b3fa0', 0, 1.345, 0, 0.335, 0.1, 0.14), // shoulders
    mesh(new THREE.BoxGeometry(0.014, 0.44, 0.012), '#f2f2ee', 0, 1.07, -0.219), // zip
  );
  for (const [i, arm] of arms.entries()) arm.add(mesh(new THREE.BoxGeometry(0.012, 0.5, 0.035), '#f2f2ee', i ? 0.065 : -0.065, -0.27, 0));
  for (const m of legs[1].children) m.material = new THREE.MeshStandardMaterial({ color: '#d8452e' }); // odd trainers
  arms[0].add(mesh(new THREE.CylinderGeometry(0.045, 0.034, 0.1, 12), '#f6f3ea', 0, -0.68, -0.05));
  const knife = new THREE.Group();
  knife.name = 'knife';
  knife.visible = false;
  knife.position.set(0, -0.66, 0);
  knife.add(
    mesh(new THREE.BoxGeometry(0.026, 0.1, 0.03), '#4a3320', 0, -0.03, 0),
    mesh(new THREE.BoxGeometry(0.008, 0.17, 0.034), '#8f7a6a', 0, -0.165, 0),
    mesh(new THREE.BoxGeometry(0.0095, 0.06, 0.035), '#a4522a', 0, -0.13, 0), // rust
    mesh(new THREE.BoxGeometry(0.0095, 0.03, 0.02), '#a4522a', 0, -0.21, 0.004),
  );
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  for (const part of [...legs, ...arms, knife, body]) merge(part, material, [...legs, ...arms, knife]);
  arms[1].add(knife);
}

/** Every mesh in `part` (itself included, but not the `apart` ones) as one mesh with vertex colours. */
function merge(part, material, apart) {
  part.updateMatrixWorld(true);
  const inv = part.matrixWorld.clone().invert(), geos = [], gone = [];
  const visit = (o) => {
    if (o !== part && apart.includes(o)) return;
    if (o.isMesh) {
      const g = o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
      const c = o.material.color, n = g.attributes.position.count, col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geos.push(g);
    }
    for (const k of o.children) visit(k);
    if (o !== part && !apart.includes(o)) gone.push(o);
  };
  visit(part);
  for (const o of gone) o.removeFromParent();
  const geometry = mergeGeometries(geos);
  if (part.isMesh) { part.geometry = geometry; part.material = material; part.castShadow = true; return; }
  const m = new THREE.Mesh(geometry, material);
  m.castShadow = true;
  m.renderOrder = 10;
  part.add(m);
}
