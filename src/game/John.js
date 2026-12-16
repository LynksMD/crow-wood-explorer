import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Character } from '../characters/Character.js';
import { pointInPoly } from '../../shared/arena.js';
import { NavGrid } from './story/nav.js';
import { sfx } from './sfx.js';
import { formatMoney } from './money.js';
import { applyPose, resetPose } from '../characters/poses.js';
import {
  TALK_AT, SHOUT_AT, LOSE_AT, COOLDOWN, CHASE_SPEED, STROLL_SPEED, AFTER_ATTACK, STAB,
  SHOUTS, FOUND, SEARCH, searchSpot, LOST, PAID, SNAPS, LAST_STRAW, DISARMED, DEATH, HUFFS,
  pick, pickAsk, askPence, askRound, angerAfter, outcome, overShoulder, fightResult, slowAt,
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
const FIGHT_SHOTS = ['his', 'low', 'yours', 'wide']; // a cut to the next of these on every punch you land
const KEEP_KEYS = new Set(['Escape', 'KeyG', 'KeyN', 'Backquote']); // what still works in the cutscene
const FIGHT_KEYS = ['KeyV', 'KeyX', 'KeyF', 'Space', 'Enter']; // a punch at him, with the knife out
const rand = (n) => Math.random() * n;
const ease = (x) => x * x * (3 - 2 * x);

/**
 * 20p John, who wanders Crow Wood Park after your change. There's one of him, in every mode; in
 * a lobby each player has their own (nothing about him goes over the network).
 *
 *   roam    strolling about, stopping for a look behind bins, benches, trees and bushes in case someone's
 *           dropped any change. Once he's over the last time (COOLDOWN), coming within SHOUT_AT…
 *   chase   …he shouts and hurries after you, until he's lost you (LOSE_AT) or reaches you (TALK_AT)
 *   scene   the cutscene: he asks, you pick one of three answers, his anger meter moves
 *   stab    no 20p (his meter filled up, or he's asked three times): out comes the rusty knife, in
 *           slow motion, cutting between camera angles. FIGHT HIM: mash punch (V, F, Space, or tap
 *           the button) before it reaches you and it's out of his hand and he legs it. Too slow
 *           and he stabs you: you go down, the screen goes black, and you come round at the start.
 *
 * While the knife's out the rest of the game runs slowed down: main.js scales its dt by
 * timeScale, your own moves by youScale, and lets updateCamera() place the camera.
 * His anger carries over from one meeting to the next until the page is closed. The rules and
 * his lines are in johnRules.js.
 */
export class John {
  constructor({ world, scene, player, follow, camera, pcsos, money, hud = null, respawn = null }) {
    Object.assign(this, { world, scene, player, follow, camera, pcsos, money, hud, respawn });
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
    // the knife scene: the titles, the FIGHT HIM button (tap or click it too), the black-out
    this.fight = this.panel.querySelector('.john-fight');
    this.cta = this.panel.querySelector('.jf-cta');
    this.pips = this.cta.querySelector('.jf-pips');
    this.pips.innerHTML = '<i></i>'.repeat(STAB.HITS);
    this.timer = this.cta.querySelector('.jf-time i');
    this.cta.addEventListener('pointerdown', (e) => { e.preventDefault(); if (this.st?.step === 'fight') this.hitNow++; });
    this.black = document.getElementById('john-black');
    this.hitNow = 0;
    this.st = null;
    this.flying = null; // the knife, once it's knocked out of his hand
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
    this.goal = (!(this.hurry > 0) && Math.random() < SEARCH.CHANCE && this.somethingToSearch()) || this.wander();
    this.wait = 0;
    o.stuck = 0;
    o.replan = 0;
  }

  wander() {
    const o = this.at;
    return Math.random() < 0.75 ? this.parkPoint() : { x: o.x + rand(80) - 40, z: o.z + rand(80) - 40 };
  }

  /** Behind one of the bins, benches, trees or bushes near him in the park, or null. */
  somethingToSearch() {
    const { world, at: o } = this;
    const park = (list, r) => list.filter((t) => this.park && pointInPoly(t.x, t.z, this.park)).map((t) => ({ x: t.x, z: t.z, r: r(t) }));
    this.things ||= [
      park(world.litterBins, () => 0.75),
      park(world.benches, () => 1.2),
      park(world.treeList.filter((t) => t.species !== 'bush'), (t) => 0.32 * (t._scale || 1) + 0.75),
      park(world.treeList.filter((t) => t.species === 'bush'), () => 1.1),
    ];
    // (which sort first, then which one: there are far more trees than bins)
    const near = this.things.map((l) => l.filter((t) => t !== this.last && Math.hypot(t.x - o.x, t.z - o.z) < SEARCH.FAR)).filter((l) => l.length);
    if (!near.length) return null;
    const sort = near[Math.floor(rand(near.length))];
    this.last = sort[Math.floor(rand(sort.length))];
    return searchSpot(this.last, o, (x, z) => world.collision.isFree(x, z, 0.4));
  }

  /** He's got there: bent over, having a good look. */
  search(dt) {
    const s = this.looking, o = this.at;
    s.t += dt;
    turn(o, Math.atan2(-(s.at.x - o.x), -(s.at.z - o.z)), 8, dt);
    if (s.t < s.secs) return;
    this.stopLooking();
    if (Math.random() < SEARCH.TALK && Math.hypot(o.x - this.player.position.x, o.z - this.player.position.z) < LOSE_AT) this.say(pick(FOUND, Math.random));
    this.wait = 0.6 + rand(1);
  }

  stopLooking() {
    if (!this.looking) return;
    this.looking = null;
    resetPose(this.character);
  }

  /* ---------------------------------------------------------- per frame */

  /**
   * In the cutscene 1/2/3 answer him; with the knife out, punch keys fight him off. The other keys
   * do nothing (this runs before anything else reads them).
   */
  grabKeys(input) {
    if (this.inScene) {
      for (const [i, n] of [1, 2, 3].entries()) if (input.wasPressed(`Digit${n}`) || input.wasPressed(`Numpad${n}`)) this.pickNow = i;
    } else if (this.state === 'stab') {
      if (this.st.step === 'fight') for (const k of FIGHT_KEYS) if (input.wasPressed(k)) this.hitNow++;
    } else return;
    for (const k of input.pressed) if (!KEEP_KEYS.has(k)) input.pressed.delete(k);
  }

  /**
   * After player.update and before the camera's.
   * ctx: { ready: you're on foot with nothing else going on, paused: the menu's open,
   *        real: this frame's time unslowed (dt is slowed while the knife's out) }
   */
  update(dt, { ready, paused, real = dt }) {
    this.paused = paused;
    if (paused) return;
    if (this.flying) this.flyKnife(dt);
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.shoutT = Math.max(0, this.shoutT - dt);
    const p = this.player.position, o = this.at;
    const d = Math.hypot(p.x - o.x, p.z - o.z);
    const bx = o.x, bz = o.z;
    if (!ready && this.state !== 'roam' && this.state !== 'stab') this.calmDown(); // (the knife scene plays out)
    if (this.state === 'roam') {
      if (ready && !this.cooldown && d < SHOUT_AT) this.startChase();
      else this.roam(dt);
    } else if (this.state === 'chase') this.chase(dt, d);
    else if (this.state === 'scene') this.runScene(dt, d);
    else if (this.state === 'stab') this.runStab(real, dt);
    const moved = Math.hypot(o.x - bx, o.z - bz);
    this.speed = THREE.MathUtils.damp(this.speed, dt > 0 ? Math.min(8, moved / dt) : 0, 10, dt);
    if (this.state !== 'scene' && (this.state !== 'stab' || this.st.off) && moved > 0.1 * dt) turn(o, Math.atan2(-(o.x - bx), -(o.z - bz)), 10, dt);
    this.place(dt);
    if (this.state === 'stab') this.poseStab();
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
    if (this.looking) { this.search(dt); return; }
    if (this.wait > 0) { this.wait -= dt; if (this.wait <= 0) this.stroll(); return; }
    this.walk(this.goal.x, this.goal.z, this.hurry > 0 ? 4.5 : STROLL_SPEED, dt);
    this.hurry = Math.max(0, (this.hurry || 0) - dt);
    if (o.path) o.replan = 60; // the goal doesn't move: no need to plan the way again
    if (Math.hypot(this.goal.x - o.x, this.goal.z - o.z) < 1 || o.stuck > 1.5 || !o.path) {
      const { at } = this.goal;
      if (at && Math.hypot(at.x - o.x, at.z - o.z) < at.r + 0.8) this.looking = { at, t: 0, secs: SEARCH.FOR[0] + rand(SEARCH.FOR[1] - SEARCH.FOR[0]) };
      else this.wait = 1 + rand(4);
    }
  }

  startChase() {
    this.stopLooking();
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
    if (this.state === 'stab') this.endStab();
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
      else if (s.end === 'attack') this.startStab();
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
    // (out of patience, or out of asks: either way it's the knife)
    const lines = s.end === 'paid' ? PAID : s.end === 'attack' ? (this.anger >= 1 ? SNAPS : LAST_STRAW) : HUFFS[s.kind];
    this.show(DEF.name, pick(lines, Math.random).replaceAll('{n}', s.amount));
    this.shot('john');
    if (s.end === 'paid') sfx.ui('confirm');
    else if (s.end === 'attack') sfx.thud(0.7);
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

  /* ---------------------------------------------------------- no 20p: the knife */

  /** How fast the rest of the game runs (main.js scales its dt by this): slow motion while the knife's out. */
  get timeScale() {
    return this.state === 'stab' && !this.paused ? slowAt(this.st.step, this.st.t) : 1;
  }

  /** How fast you move meanwhile: in the fight, quicker than the world, so you see your punches land. */
  get youScale() {
    if (this.state !== 'stab' || this.paused) return 1;
    return this.st.step === 'fight' ? 0.75 : this.timeScale;
  }

  get stabbing() {
    return this.state === 'stab';
  }

  startStab() {
    const sc = this.sc;
    this.endScene();
    this.state = 'stab';
    this.hitNow = 0;
    this.st = {
      step: 'draw', t: 0, all: 0, hits: 0, line: sc.line, side: sc.side, amount: sc.amount,
      shot: 'knife', snap: true, shake: 0, jolt: 0, beat: 0, downT: 0, fov: 40, roll: 0,
      cam: new THREE.Vector3(), look: new THREE.Vector3(),
    };
    this.player.frozen = true;
    this.player.velocity.set(0, 0, 0);
    this.knife.scale.setScalar(1.5); // (so you can see it, in the close-ups)
    document.body.classList.add('in-cutscene', 'john-slowmo');
    this.panel.hidden = false;
    this.panel.classList.add('stab');
    this.fight.hidden = false;
    this.cta.hidden = true;
    this.cta.classList.remove('hit', 'late');
    for (const i of this.pips.children) i.classList.remove('on');
    this.title('', '');
    sfx.boom(0.5);
  }

  /** Every frame of the knife scene. real: seconds unslowed (the scene's own clock); dt: the slowed world's. */
  runStab(real, dt) {
    const s = this.st, o = this.at, P = this.player, p = P.position;
    s.t += real;
    s.all += real;
    s.jolt = Math.max(0, s.jolt - real * 3);
    s.shake = Math.max(0, s.shake - real * 1.4);
    P.frozen = true; // (every frame: closing the menu would let you go)
    P.velocity.x = P.velocity.z = 0;
    const hits = this.hitNow;
    this.hitNow = 0;
    if (!s.off) turn(o, Math.atan2(o.x - p.x, o.z - p.z), 10, real);
    if (s.step === 'draw' || s.step === 'fight') turn(P, Math.atan2(p.x - o.x, p.z - o.z), 10, real, 'facing');
    if (s.step === 'draw') {
      this.keepGap(STAND, real);
      if (!s.out && s.t > 0.35) {
        s.out = true;
        this.knife.visible = true;
        sfx.blade();
        s.shake = 0.25;
        this.title('He\'s got a knife!', `No ${s.amount}? Wrong answer.`, true); // (low: the blade's up top)
      }
      if (s.t >= STAB.DRAW) this.startFight();
    } else if (s.step === 'fight') {
      for (let i = 0; i < hits && s.hits < STAB.HITS; i++) this.landHit();
      // he inches in with it; each punch knocks him back a bit
      const k = Math.min(1, s.t / STAB.WINDOW);
      this.keepGap(STAND - 0.5 * k + 0.35 * s.jolt, real);
      if ((s.beat -= real) <= 0) { s.beat = 0.8 - 0.35 * k; sfx.heartbeat(0.6 + 0.4 * k); }
      this.timer.style.transform = `scaleX(${(1 - k).toFixed(3)})`;
      this.cta.classList.toggle('late', k > 0.6);
      const r = fightResult(s.hits, s.t);
      if (r === 'won') this.disarm();
      else if (r === 'lost') this.stabbed();
    } else if (s.step === 'disarm') {
      if (s.t > 0.9) {
        if (!s.off) {
          // it's out of his system (mostly): off he runs
          s.off = true;
          s.shot = 'hero';
          s.snap = true;
          o.replan = 0;
          this.goal = this.world.collision.findFreeSpot(o.x + s.line.x * 40, o.z + s.line.z * 40, 0.5);
        }
        this.walk(this.goal.x, this.goal.z, 6.5, dt);
      }
      if (s.t >= STAB.DISARM) {
        const away = this.goal;
        this.calmDown();
        this.goal = away;
        this.cooldown = COOLDOWN;
        this.hurry = 6;
      }
    } else if (s.step === 'stab') {
      if (s.t >= STAB.STAB) this.next2('down', 'overhead');
    } else if (s.step === 'down' || s.step === 'black') {
      s.downT += real;
      // he stands over you a moment, then walks off
      if (s.downT > 1.1) {
        if (!s.off) { s.off = true; o.replan = 0; this.goal = this.world.collision.findFreeSpot(o.x + s.line.x * 30, o.z + s.line.z * 30, 0.5); this.knife.visible = false; }
        this.walk(this.goal.x, this.goal.z, 2.2, dt);
      }
      if (s.step === 'down' && s.t >= STAB.DOWN) { this.next2('black'); this.black.classList.add('on'); }
      else if (s.step === 'black' && s.t >= STAB.BLACK) this.comeRound();
    }
  }

  next2(step, shot = null) {
    const s = this.st;
    s.step = step;
    s.t = 0;
    if (shot) { s.shot = shot; s.snap = true; }
  }

  /** Keeps him `want` metres from you, along the line between you (round anything in the way). */
  keepGap(want, real) {
    const o = this.at, p = this.player.position, l = this.st.line;
    const gap = Math.hypot(o.x - p.x, o.z - p.z) - want;
    if (Math.abs(gap) < 0.02) return;
    const step = Math.sign(gap) * Math.min(Math.abs(gap), 4 * real);
    const r = this.world.collision.resolve(o.x - l.x * step, o.z - l.z * step, 0.35, { npc: true, bin: true });
    o.x = r.x;
    o.z = r.z;
  }

  /** FIGHT HIM: the button comes up, the clock starts. */
  startFight() {
    this.next2('fight', 'wide');
    this.panel.classList.add('fight');
    this.cta.hidden = false;
    this.title('', '');
    this.timer.style.transform = 'scaleX(1)';
    sfx.boom(0.6);
    this.st.shake = 0.3;
  }

  /** A punch on him: a cut to another angle, and he's knocked back a step. */
  landHit() {
    const s = this.st;
    s.hits++;
    s.jolt = 1;
    s.shake = Math.max(s.shake, 0.3);
    this.player.character.trigger?.('Punch');
    sfx.whack(0.45 + 0.1 * s.hits);
    this.pips.children[s.hits - 1]?.classList.add('on');
    this.cta.classList.remove('hit');
    void this.cta.offsetWidth;
    this.cta.classList.add('hit');
    if (s.hits < STAB.HITS) { s.shot = FIGHT_SHOTS[(s.hits - 1) % FIGHT_SHOTS.length]; s.snap = true; }
  }

  /** You did it: the knife's out of his hand and spinning away. */
  disarm() {
    const s = this.st;
    this.next2('disarm', 'disarm');
    this.panel.classList.remove('fight');
    this.cta.hidden = true;
    this.throwKnife();
    this.knife.visible = false;
    this.anger = AFTER_ATTACK;
    this.title('Disarmed!', `“${pick(DISARMED, Math.random)}”`);
    sfx.whack(1);
    sfx.boom(0.8);
    s.shake = 0.6;
  }

  /** Too slow: it goes in. */
  stabbed() {
    const s = this.st;
    this.next2('stab', 'impact');
    this.panel.classList.remove('fight');
    this.panel.classList.add('dead');
    this.cta.hidden = true;
    document.body.classList.add('john-dead');
    this.keepGap(0.8, 1); // (the lunge)
    this.title('Stabbed', pick(DEATH, Math.random).replaceAll('{n}', s.amount));
    sfx.whack(1);
    sfx.boom(1);
    s.shake = 0.8;
  }

  /** After the black-out: you're back at the start, and he's somewhere else in the park. */
  comeRound() {
    const amount = this.st.amount;
    this.respawn?.();
    this.calmDown();
    this.anger = AFTER_ATTACK;
    this.spawn();
    this.cooldown = COOLDOWN * 2;
    setTimeout(() => this.black.classList.remove('on'), 350);
    this.hud?.toast(`You come round back where you started. Next time, give 20p John his ${amount}.`, 5000);
  }

  /** Puts everything back after the knife scene, however it ended. */
  endStab() {
    this.state = 'roam'; // (first: timeScale reads st while it's 'stab')
    this.st = null;
    this.hitNow = 0;
    this.player.frozen = false;
    resetPose(this.character);
    resetPose(this.player.character);
    this.knife.scale.setScalar(1);
    document.body.classList.remove('in-cutscene', 'john-slowmo', 'john-dead');
    this.panel.hidden = true;
    this.panel.classList.remove('stab', 'fight', 'dead');
    this.fight.hidden = true;
    this.cta.hidden = true;
    this.title('', '');
    this.camera.fov = this.follow.baseFov;
    this.camera.updateProjectionMatrix();
    this.follow.setView(null);
    this.follow.reset(this.player);
    if (this.black.classList.contains('on')) setTimeout(() => this.black.classList.remove('on'), 350);
  }

  /** The big words in the middle of the screen (none: hidden; low: near the bottom instead). */
  title(big, small, low = false) {
    const el = this.fight.querySelector('.jf-title');
    el.hidden = !big;
    if (!big) return;
    el.classList.toggle('low', low);
    el.querySelector('b').textContent = big;
    el.querySelector('small').textContent = small;
    el.classList.remove('stamp');
    void el.offsetWidth;
    el.classList.add('stamp');
  }

  /** The knife hand: drawn, held up, thrust in, or flung out (him, after place()). */
  stabArm(hand) {
    const s = this.st;
    if (!s) return;
    if (s.step === 'draw') hand.rotation.x = 0.4 + 2.3 * ease(THREE.MathUtils.clamp((s.t - 0.2) / 0.45, 0, 1));
    else if (s.step === 'fight') hand.rotation.x = 2.7 + 0.25 * Math.min(1, s.t / STAB.WINDOW) - 0.6 * s.jolt + Math.sin(s.all * 31) * 0.03;
    else if (s.step === 'stab') hand.rotation.x = 2.9 - 1.45 * ease(Math.min(1, s.t / 0.12));
    else if ((s.step === 'down' || s.step === 'black') && !s.off) hand.rotation.x = 1.45 - 0.8 * ease(Math.min(1, s.downT / 1.1));
  }

  /** Poses that go on after everything's been drawn this frame: him reeling, you on the ground. */
  poseStab() {
    const s = this.st;
    if (s.step === 'disarm' && s.t < 0.9) applyPose(this.character, 'Fall', { pitch: 0.45 * Math.sin(Math.PI * s.t / 0.9), facing: this.at.yaw, t: s.t });
    else if (s.step === 'disarm') resetPose(this.character);
    if (s.step === 'down' || s.step === 'black') {
      // (over backwards, away from him)
      applyPose(this.player.character, 'Fall', { pitch: 1.45 * ease(Math.min(1, s.downT / 0.9)), facing: this.player.facing, t: s.downT });
    }
  }

  /** Knocked out of his hand: a copy of it spins off through the air and lands in the grass. */
  throwKnife() {
    const k = this.knife, l = this.st.line, side = this.st.side;
    if (this.flying) this.flying.obj.removeFromParent();
    const obj = k.clone(true);
    obj.visible = true;
    k.getWorldPosition(obj.position);
    obj.quaternion.identity();
    this.scene.add(obj);
    // up, off to the side, and back over his shoulder
    const v = new THREE.Vector3(-l.z * side * 2.2 + l.x * 1.4, 5.2, l.x * side * 2.2 + l.z * 1.4);
    this.flying = { obj, v, life: 25, down: false };
  }

  flyKnife(dt) {
    const f = this.flying, o = f.obj;
    f.life -= dt;
    if (f.life <= 0) { o.removeFromParent(); this.flying = null; return; }
    if (f.down) return;
    f.v.y -= 9.8 * dt;
    o.position.addScaledVector(f.v, dt);
    o.rotation.x += 16 * dt;
    o.rotation.z += 5 * dt;
    const g = this.world.heightAt(o.position.x, o.position.z) + 0.02;
    if (o.position.y <= g && f.v.y < 0) {
      f.down = true;
      o.position.y = g;
      o.rotation.set(Math.PI / 2, 0, Math.random() * 6.28); // (flat in the grass)
      sfx.at({ x: o.position.x, y: g, z: o.position.z }, { ref: 6, max: 40 }).clang?.(0.35);
    }
  }

  /**
   * The camera while the knife's out, after the follow camera has had its go (main.js): a cut to a
   * new angle (snap), or a slow move within one.
   */
  updateCamera(real) {
    if (this.state !== 'stab') return;
    const s = this.st, cam = this.camera;
    // a new shot takes whichever side of you has the clearer view (and keeps it while it lasts)
    if (s.snap) {
      this.shotPose(s, s.side);
      const here = this.clearance(_pos, _look);
      this.shotPose(s, -s.side);
      s.shotSide = here < 1 && this.clearance(_pos, _look) > here ? -s.side : s.side;
    }
    const { fov, roll, rate } = this.shotPose(s, s.shotSide);
    this.clearShot(_pos, _look);
    if (s.snap) {
      s.snap = false;
      s.cam.copy(_pos);
      s.look.copy(_look);
      s.fov = fov;
      s.roll = roll;
    } else {
      const k = 1 - Math.exp(-rate * real);
      s.cam.lerp(_pos, k);
      s.look.lerp(_look, k);
      s.fov += (fov - s.fov) * k;
      s.roll += (roll - s.roll) * k;
    }
    cam.position.copy(s.cam);
    if (s.shake > 0) {
      const a = s.shake * s.shake * 0.12; // (smooth, not a buzz)
      cam.position.x += Math.sin(s.all * 47) * a;
      cam.position.y += Math.sin(s.all * 39 + 1.3) * a;
      cam.position.z += Math.sin(s.all * 43 + 2.1) * a;
    }
    cam.lookAt(s.look);
    if (s.roll) cam.rotateZ(s.roll);
    if (Math.abs(cam.fov - s.fov) > 0.01) { cam.fov = s.fov; cam.updateProjectionMatrix(); }
    // (the follow camera faces the same way, and carries on from behind you when it's over)
    this.follow.yaw = this.follow.goalYaw = Math.atan2(s.cam.x - s.look.x, s.cam.z - s.look.z);
    this.player.character?.setOpacity?.(1);
  }

  /**
   * Where each shot wants the camera (into _pos, looking at _look), with its field of view, its
   * dutch tilt, and how quickly it follows. On one side of the line between you (`side`: s.side,
   * unless that one's blocked), so you keep to your side of the picture across the cuts.
   */
  shotPose(s, side) {
    const p = this.player.position, o = this.at, l = s.line;
    const gy = this.world.heightAt(o.x, o.z), py = p.y, face = py + 0.88 * (this.player.character?.def?.height || 1.75);
    const sx = -l.z * side, sz = l.x * side; // (off to the side of the line you → him)
    const mx = (p.x + o.x) / 2, mz = (p.z + o.z) / 2, my = (py + gy) / 2;
    const far = this.camera.aspect < 1 ? 1.6 : 1; // (a tall phone screen: further back, to get you both in)
    switch (s.shot) {
      case 'knife': { // low, close and pushing in on him as it comes out
        const back = 1.5 - 0.45 * ease(Math.min(1, s.t / STAB.DRAW));
        _pos.set(o.x - l.x * back + sx * 0.6, gy + 0.95, o.z - l.z * back + sz * 0.6);
        _look.set(o.x, gy + 1.9, o.z);
        return { fov: 46 * Math.min(1.3, far), roll: 0.14, rate: 6 };
      }
      case 'wide': { // side on, the two of you, slowly round
        const a = 0.16 * s.t, dx = sx * Math.cos(a) + l.x * Math.sin(a), dz = sz * Math.cos(a) + l.z * Math.sin(a);
        _pos.set(mx + dx * 4.2 * far, my + 1.3, mz + dz * 4.2 * far);
        _look.set(mx, my + 1.15, mz);
        return { fov: 42, roll: 0, rate: 8 };
      }
      case 'yours': // over your shoulder: the knife coming at you
        _pos.set(p.x - l.x * 1.3 * far + sx * 0.55, py + 1.85, p.z - l.z * 1.3 * far + sz * 0.55);
        _look.set(o.x, gy + 1.5, o.z);
        return { fov: 36, roll: -0.07, rate: 8 };
      case 'his': // over his shoulder: you, swinging
        _pos.set(o.x + l.x * 1.3 * far + sx * 0.55, gy + 1.85, o.z + l.z * 1.3 * far + sz * 0.55);
        _look.set(p.x, face - 0.2, p.z);
        return { fov: 36, roll: 0.07, rate: 8 };
      case 'low': // down in the grass, looking up at the pair of you
        _pos.set(mx + sx * 1.8 * far, my + 0.3, mz + sz * 1.8 * far);
        _look.set(mx, my + 1.6, mz);
        return { fov: 60, roll: 0.1, rate: 8 };
      case 'disarm': // side on to him, as it flies out of his hand
        _pos.set(o.x + sx * 2.6 - l.x * 0.5, gy + 0.9, o.z + sz * 2.6 - l.z * 0.5);
        _look.set(o.x, gy + 1.4, o.z);
        return { fov: 46, roll: 0.05, rate: 4 };
      case 'hero': // low on you, still standing, while he legs it
        _pos.set(p.x + l.x * 1.7 + sx * 0.9, py + 0.45, p.z + l.z * 1.7 + sz * 0.9);
        _look.set(p.x, face - 0.1, p.z);
        return { fov: 50, roll: -0.06, rate: 1.5 };
      case 'impact': // tight on you, from his side, as it goes in
        _pos.set(p.x + l.x * 1.0 + sx * 0.4, face + 0.05, p.z + l.z * 1.0 + sz * 0.4);
        _look.set(p.x, face - 0.12, p.z);
        return { fov: 34 * Math.min(1.3, far), roll: 0.18, rate: 10 };
      default: { // 'overhead': rising up over you, on the ground, slowly round
        const bx = p.x - l.x * 0.8, bz = p.z - l.z * 0.8;
        const up = 2.4 + 5 * ease(Math.min(1, s.downT / (STAB.DOWN + STAB.BLACK))), a = 0.22 * s.downT;
        _pos.set(bx + Math.cos(a) * 1.5, py + up, bz + Math.sin(a) * 1.5);
        _look.set(bx, py + 0.25, bz);
        return { fov: 50, roll: 0, rate: 3 };
      }
    }
  }

  /** How much of the way from `look` out to `pos` is clear of walls and trees (0–1). */
  clearance(pos, look) {
    const col = this.world.collision;
    let clear = 0;
    for (let k = 0.1; k <= 1.001; k += 0.1) {
      if (col.blocksCamera(look.x + (pos.x - look.x) * k, look.y + (pos.y - look.y) * k, look.z + (pos.z - look.z) * k, 0.2)) break;
      clear = k;
    }
    return clear;
  }

  /** Pulls the camera in towards what it's looking at until nothing's in the way, and keeps it off the ground. */
  clearShot(pos, look) {
    const clear = this.clearance(pos, look);
    if (clear < 1) pos.lerpVectors(look, pos, Math.max(0.25, clear));
    pos.y = Math.max(pos.y, this.world.heightAt(pos.x, pos.z) + 0.2);
  }

  /* ---------------------------------------------------------- drawing him */

  place(dt) {
    const c = this.character, o = this.at, p = this.player.position;
    const near = Math.hypot(o.x - p.x, o.z - p.z) < SEE;
    c.object.visible = near;
    if (!near) return;
    c.object.position.set(o.x, this.world.heightAt(o.x, o.z), o.z);
    c.update(dt, { speed: this.speed, camera: this.camera, facing: o.yaw });
    if (this.looking) { applyPose(c, 'Rummage', { facing: o.yaw, t: this.looking.t }); return; }
    if (c.shot) return; // (waving)
    const [cup, hand] = c.arms;
    if (this.inScene) cup.rotation.x = 1.15 + Math.sin(this.sc.t * 9) * 0.06; // rattling his cup at you
    if (this.state === 'stab') this.stabArm(hand);
  }

  /** His name, what he's shouting and the anger meter, over his head. After the camera has moved. */
  updatePlate(dt, hidden) {
    const o = this.at, el = this.plate;
    this.shown = THREE.MathUtils.damp(this.shown, this.anger, 5, dt);
    const d = Math.hypot(o.x - this.player.position.x, o.z - this.player.position.z);
    _p.copy(this.character.object.position);
    _p.y += 2.22;
    _p.project(this.camera);
    const on = !hidden && this.state !== 'stab' && d < LOSE_AT + 5 && _p.z < 1 && Math.abs(_p.x) < 1.1 && Math.abs(_p.y) < 1.3;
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
const _pos = new THREE.Vector3();
const _look = new THREE.Vector3();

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
