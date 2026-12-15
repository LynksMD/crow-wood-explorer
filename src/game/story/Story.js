import * as THREE from 'three';
import { Character } from '../../characters/Character.js';
import { Ball } from '../Ball.js';
import { PERSON_SHOVES } from '../../world/collision.js';
import { addCap } from './Pcso.js';
import { sfx } from '../sfx.js';

/**
 * Story Mode: missions on top of the same park (Free Roam and Online never start it).
 *
 * The first mission, "Ball on the Roof": someone's booted Lano's ball onto the pavilion roof.
 *
 *   talk    go and see Lano (he tells you about the ball, the drainpipe and Barry the keeper)
 *   climb   get up on the roof (Pavilion.js: the drainpipe round the back)
 *   grab    pick the ball up (on the café's roof, out front, where the whole park can see you)
 *   return  get down and take it back to Lano, once nobody's after you
 *   done    mission complete: time taken, and whether anyone saw you
 *
 * Barry, the park keeper, walks a beat round the pavilion and stops to look about: he's a
 * sharper witness than the people walking through (Pcso.js / heat.js). Caught by the PCSOs, the
 * ball goes back on the roof and you start again from the climb.
 *
 * Progress is kept in localStorage (explorer.story): which missions are done, best time, and
 * whether you've done one without being seen.
 */
const KEY = 'explorer.story';
const MISSION = { id: 'roof-ball', title: 'Ball on the Roof' };
const BALL_AT = [10.6, 1.9]; // on the café roof, by its front edge (pavilion frame)
const TALK = 2.8; // m
const GRAB = 1.4;

const INTRO = [
  'Some lad\'s only gone and booted my ball onto the pavilion roof.',
  'You can get up there: there\'s a drainpipe round the back, by the gap in the hedge. Left hand, right hand, don\'t rush it.',
  'Just don\'t let anyone see you. Barry the keeper\'s about, and he\'ll ring the PCSOs on you.',
];
const HURRY = ['Get up there before Barry comes back round!', 'Drainpipe\'s round the back, by the hedge.'];
const NOT_NOW = 'Not with them after you! Lose them first.';
const THANKS = ['Get in! Cheers, I owe you one.', 'Back of the net. Fancy a game in the cage?'];
const AGAIN = 'Fancy doing it again? Lads keep booting it up there. F and I\'ll lob it back up.';
const CAUGHT = 'Unlucky. The ball\'s still up there, have another go. Watch out for Barry.';

// Barry's beat (pavilion frame): the front of the terrace, down the east side, round the back by
// the hedge gap (where the drainpipe is), and back. He stops at each end and looks about.
const BEAT = [[-18, 11], [-2, 10.5], [15, 11], [15.5, -2], [15.5, -10], [3, -11.2]];
const KEEPER = {
  id: 'keeper', name: 'Barry', style: 'cartoon', height: 1.78, color: '#2f5b3a',
  look: {
    skin: '#e2b392', eyes: '#566a5e', brows: '#8b8b86', hair: { style: 'short', color: '#9c9a94' },
    outfit: { top: 'blazer', jacket: '#2f5b3a', shirt: '#d9d2c1', trousers: '#3a3a36', shoes: '#2a2018', badge: '#c9a227' },
  },
};

export class Story {
  constructor({ world, scene, player, hud, camera, minimap, lano, pavilion, pcsos, follow }) {
    Object.assign(this, { world, scene, player, hud, camera, minimap, lano, pavilion, pcsos, follow });
    this.ok = pavilion.ok && !!lano;
    this.active = false;
    this.progress = load();
    this.step = null; // 'talk' | 'climb' | 'grab' | 'return' | 'done'
    this.line = 0; // the next line of Lano's intro
    this.carrying = false;
    this.t = 0;
    this.startedAt = 0;
    this.goalLabel = { id: 'story-goal', kind: 'goal', text: '▼', position: new THREE.Vector3(), maxDist: 120 };
    this.keeperLabel = { id: 'story-keeper', kind: 'npc', text: 'Barry (park keeper)', position: new THREE.Vector3(), maxDist: 35 };
    this.$ = makePanel();
    minimap?.addLayer((ctx, view) => this.drawMap(ctx, view));
    pcsos.extra.push(() => (this.active && this.keeper?.object.visible ? [this.keeperWitness] : []));
    pcsos.onCaught = () => { if (this.active) this.fail(); };
  }

  async load() {
    if (!this.ok) return;
    // Barry: a cartoon person in a green park fleece and a flat cap
    const c = await Character.create(KEEPER);
    addCap(c, '#4a4237', '#4a4237');
    c.object.visible = false;
    this.scene.add(c.object);
    this.keeper = c;
    this.beat = BEAT.map(([x, z]) => { const p = this.pavilion.at(x, z); const f = this.world.collision.findFreeSpot(p.x, p.z, 0.4); return { x: f.x, z: f.z }; });
    this.kw = { id: 'keeper', name: 'Barry the keeper', x: this.beat[0].x, z: this.beat[0].z, yaw: 0, sharp: 1.6, i: 0, dir: 1, wait: 2, look: 0, baseYaw: 0, speed: 0, onHold: (s) => { this.kw.wait = Math.max(this.kw.wait, s); } };
    this.keeperWitness = this.kw;
    // the ball on the roof (a plain one, not the cage's: that one has physics and a match to play)
    const ball = new Ball(this.world);
    this.ball = ball.mesh;
    this.ball.name = 'story-ball';
    this.ball.visible = false;
    this.scene.add(this.ball);
    this.placeBall();
  }

  placeBall() {
    const p = this.pavilion.roofPoint(...BALL_AT);
    this.ball.position.set(p.x, p.y + 0.13, p.z);
    this.ball.rotation.set(0.3, 1.1, 0);
    if (this.ball.parent !== this.scene) this.scene.add(this.ball);
  }

  /** Into Story Mode (or back to it from the menu). */
  start() {
    if (!this.ok || this.active) return;
    this.active = true;
    this.keeper.object.visible = true;
    this.ball.visible = true;
    if (!this.step) this.begin();
    this.hud.toast(`Story Mode · ${MISSION.title}`, 3000);
    this.render(true);
  }

  /** Out of Story Mode (Free Roam, Online): the mission waits where it was, the ball comes back off you. */
  stop() {
    if (!this.active) return;
    this.active = false;
    if (this.carrying) this.dropBall();
    if (this.step === 'return') this.step = 'climb';
    this.keeper.object.visible = false;
    this.ball.visible = false;
    this.$.hidden = true;
  }

  begin() {
    this.step = 'talk';
    this.line = 0;
    this.carrying = false;
    this.placeBall();
    this.startedAt = this.t;
    this.pcsos.sim.everSpotted = false;
  }

  dropBall() {
    this.carrying = false;
    this.placeBall();
  }

  get busy() {
    return this.active && this.step === 'talk' && this.line > 0 && this.line < INTRO.length;
  }

  /**
   * Every frame (before the generic "talk to" prompt). ctx: { fPressed, onFoot }.
   * Returns { prompt, used } — used: the F went to the story.
   */
  update(dt, { fPressed, onFoot }) {
    this.t += dt;
    if (!this.active) return NONE;
    this.updateKeeper(dt);
    if (this.carrying) this.carryBall();
    const p = this.player.position;
    const nearLano = onFoot && !this.pavilion.busy && this.lano.object.visible && this.lano.object.position.distanceTo(p) < TALK;
    let res = NONE;

    switch (this.step) {
      case 'talk':
        if (nearLano) {
          res = { prompt: this.line ? 'F next' : 'F talk to Lano', used: fPressed };
          if (fPressed) {
            this.face();
            this.hud.say('Lano', INTRO[this.line], 9000);
            this.line++;
            if (this.line >= INTRO.length) { this.step = 'climb'; this.startedAt = this.t; this.pcsos.sim.everSpotted = false; this.render(true); res = { prompt: '', used: true }; }
          }
        }
        break;
      case 'climb':
        if (this.pavilion.state === 'roof') { this.step = 'grab'; this.render(true); }
        else if (nearLano && fPressed) { this.face(); this.hud.say('Lano', HURRY[Math.floor(Math.random() * HURRY.length)]); res = { prompt: '', used: true }; }
        else if (nearLano) res = { prompt: 'F talk to Lano', used: false };
        break;
      case 'grab': {
        if (this.pavilion.state !== 'roof') { this.step = 'climb'; this.render(true); break; }
        const b = this.ball.position;
        if (Math.hypot(b.x - p.x, b.z - p.z) < GRAB && Math.abs(b.y - p.y) < 1) {
          res = { prompt: 'F grab the ball', used: fPressed };
          if (fPressed) {
            this.carrying = true;
            this.player.character.trigger?.('Use');
            sfx.tap?.(1);
            this.hud.pop('Got it!', 'good');
            this.step = 'return';
            this.render(true);
          }
        }
        break;
      }
      case 'return':
        if (nearLano) {
          if (this.pcsos.wanted) {
            res = { prompt: 'F talk to Lano', used: fPressed };
            if (fPressed) { this.face(); this.hud.say('Lano', NOT_NOW); }
          } else {
            res = { prompt: 'F give Lano his ball', used: fPressed };
            if (fPressed) this.complete();
          }
        }
        break;
      case 'done':
        if (nearLano) {
          res = { prompt: 'F go again (Lano lobs the ball back up)', used: fPressed };
          if (fPressed) { this.face(); this.hud.say('Lano', 'Here we go… whoops! Up it goes.'); this.begin(); this.step = 'climb'; this.render(true); }
        }
        break;
    }
    if (this.t - (this.lastRender || 0) > 0.25) this.render();
    return res;
  }

  /** Lano and you turn to each other. */
  face() {
    const p = this.player.position, l = this.lano.object.position;
    this.lano.facing = Math.atan2(-(p.x - l.x), -(p.z - l.z));
    this.player.character.trigger?.('Wave');
  }

  complete() {
    this.carrying = false;
    this.ball.visible = false;
    this.face();
    const secs = Math.round(this.t - this.startedAt);
    const clean = !this.pcsos.sim.everSpotted;
    const rec = this.progress.missions[MISSION.id] || { done: 0 };
    rec.done = (rec.done || 0) + 1;
    if (!rec.best || secs < rec.best) rec.best = secs;
    if (clean) rec.clean = true;
    this.progress.missions[MISSION.id] = rec;
    save(this.progress);
    this.step = 'done';
    this.hud.say('Lano', THANKS[Math.floor(Math.random() * THANKS.length)], 6000);
    this.hud.banner('Mission complete!', `${MISSION.title} · ${fmt(secs)}${clean ? ' · nobody saw you' : ''}${rec.best === secs && rec.done > 1 ? ' · best time' : ''}`, 'you', 5000);
    sfx.ui?.('confirm');
    setTimeout(() => { if (this.step === 'done' && this.active) this.ball.visible = true; this.placeBall(); }, 5000);
    this.render(true);
  }

  /** The PCSOs caught you: the ball goes back up, try the climb again. */
  fail() {
    if (this.step === 'talk' || this.step === 'done') return;
    this.dropBall();
    this.step = 'climb';
    setTimeout(() => this.hud.say('Lano', CAUGHT, 6000), 3600);
    this.render(true);
  }

  carryBall() {
    // held at the hip on the side away from the camera
    const p = this.player.position, f = this.player.facing;
    const rx = Math.cos(f), rz = -Math.sin(f);
    this.ball.position.set(p.x + rx * 0.3 - Math.sin(f) * 0.12, p.y + 1.0, p.z + rz * 0.3 - Math.cos(f) * 0.12);
  }

  /* ------------------------------------------------------------ Barry */

  updateKeeper(dt) {
    const k = this.kw, c = this.keeper;
    if (!k) return;
    let speed = 0;
    if (k.wait > 0) {
      k.wait -= dt;
      // stood looking about: a slow look one way, then the other
      k.look += dt;
      k.yaw = k.baseYaw + Math.sin(k.look * 0.7) * 1.3;
    } else {
      const tgt = this.beat[k.i];
      const dx = tgt.x - k.x, dz = tgt.z - k.z, d = Math.hypot(dx, dz);
      if (d < 0.4) {
        const end = (k.i === 0 && k.dir < 0) || (k.i === this.beat.length - 1 && k.dir > 0);
        if (end) k.dir = -k.dir;
        k.i += k.dir;
        // a long stop at each end of the beat, now and then a short one on the way
        if (end || Math.random() < 0.3) { k.wait = end ? 5 + Math.random() * 4 : 2 + Math.random() * 2; k.look = 0; k.baseYaw = k.yaw; }
      } else {
        speed = 1.25;
        const bx = k.x, bz = k.z;
        const r = this.world.collision.resolve(k.x + (dx / d) * speed * dt, k.z + (dz / d) * speed * dt, 0.35, PERSON_SHOVES);
        if (!this.world.collision.insideBuilding(r.x, r.z)) { k.x = r.x; k.z = r.z; }
        if (Math.hypot(k.x - bx, k.z - bz) < speed * dt * 0.2) { k.stuck = (k.stuck || 0) + dt; if (k.stuck > 2) { k.x = tgt.x; k.z = tgt.z; k.stuck = 0; } } // (a ball or a person in the way for good)
        else k.stuck = 0;
        k.yaw = Math.atan2(-dx, -dz);
      }
    }
    k.speed = THREE.MathUtils.damp(k.speed, speed, 8, dt);
    c.object.position.set(k.x, this.world.heightAt(k.x, k.z), k.z);
    c.update(dt, { speed: k.speed, camera: this.camera, facing: k.yaw });
  }

  /* ------------------------------------------------------------ goal, map, panel */

  goal() {
    switch (this.step) {
      case 'talk': case 'return': case 'done': return this.lano.object.position;
      case 'climb': return this.pavilion.state === 'ground' ? this.pavilion.foot : null;
      case 'grab': return this.ball.position;
      default: return null;
    }
  }

  labels() {
    if (!this.active) return [];
    const out = [];
    const g = this.goal();
    if (g && this.step !== 'done') {
      this.goalLabel.position.set(g.x, (g === this.ball.position ? g.y : this.world.heightAt(g.x, g.z)) + (g === this.lano.object.position ? 2.4 : 1.2), g.z);
      out.push(this.goalLabel);
    }
    if (this.kw) { this.keeperLabel.position.set(this.kw.x, this.world.heightAt(this.kw.x, this.kw.z) + 2.15, this.kw.z); out.push(this.keeperLabel); }
    return out;
  }

  drawMap(ctx, view) {
    if (!this.active) return;
    const dot = (x, z, fill, r = 5, ring = false) => {
      let [px, py] = view.at(x, z);
      const R = r * view.dpr, out = Math.hypot(px, py) > view.radius - R - 3;
      if (out && !ring) return;
      if (out) { const a = Math.atan2(py, px), m = view.radius - R - 4; px = Math.cos(a) * m; py = Math.sin(a) * m; }
      ctx.beginPath();
      ctx.arc(px, py, R, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 2 * view.dpr;
      ctx.strokeStyle = ring ? '#ffd54a' : '#ffffff';
      ctx.stroke();
    };
    if (this.kw) dot(this.kw.x, this.kw.z, '#2f5b3a', 4);
    const g = this.goal();
    if (g && this.step !== 'done') dot(g.x, g.z, '#e4572e', 6, true);
  }

  render(force = false) {
    this.lastRender = this.t;
    if (!this.active) { this.$.hidden = true; return; }
    const steps = [
      ['talk', 'Talk to Lano by the playground'],
      ['climb', 'Climb the drainpipe at the back of the pavilion'],
      ['grab', 'Grab the ball off the café roof'],
      ['return', this.pcsos.wanted ? 'Lose the PCSOs, then take the ball back to Lano' : 'Get down and take the ball back to Lano'],
    ];
    const at = this.step === 'done' ? steps.length : steps.findIndex(([id]) => id === this.step);
    const rec = this.progress.missions[MISSION.id];
    const items = steps.map(([id, text], i) => `<li class="${i < at ? 'done' : i === at ? 'on' : ''}"><span class="guide-box">${i < at ? '✓' : ''}</span><span class="guide-text">${text}${i === at ? this.hint(id) : ''}</span></li>`).join('');
    const foot = this.step === 'done'
      ? `<div class="guide-how">Done! ${rec?.best ? `Best time ${fmt(rec.best)}` : ''}${rec?.clean ? ' · done unseen ✓' : ''}. Talk to Lano to go again.</div>`
      : `<div class="guide-how">Don't let anyone see you up there${this.carrying ? ' · you\'ve got the ball' : ''}</div>`;
    const html = `<div class="guide-head"><span>Mission · ${MISSION.title}</span></div><ul>${items}</ul>${foot}`;
    if (force || html !== this._html) { this._html = html; this.$.innerHTML = html; }
    this.$.hidden = false;
  }

  hint(id) {
    const g = this.goal();
    if (!g || id === 'grab') return id === 'grab' ? '<small>F next to it</small>' : '';
    const p = this.player.position, d = Math.hypot(g.x - p.x, g.z - p.z);
    return d < 6 ? ' · <em>here</em>' : ` · <em>${Math.round(d)} m</em>`;
  }
}

const NONE = { prompt: '', used: false };
const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.v === 1 && s.missions) return s;
  } catch { /* private mode, or nothing saved */ }
  return { v: 1, missions: {} };
}

function save(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ }
}

function makePanel() {
  const el = document.createElement('div');
  el.id = 'mission';
  el.className = 'panel';
  el.hidden = true;
  el.setAttribute('aria-live', 'polite');
  document.body.appendChild(el);
  return el;
}
