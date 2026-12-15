import * as THREE from 'three';
import { Character } from '../../characters/Character.js';
import { PERSON_SHOVES } from '../../world/collision.js';
import { HeatSim, HEAT, lineOfSight } from './heat.js';
import { NavGrid } from './nav.js';
import { sfx } from '../sfx.js';

/**
 * The people who might see you up on the pavilion, and the PCSOs they ring (the rules are in
 * heat.js). Witnesses are the ambient walkers and dog walkers (src/game/life) plus anyone the
 * story adds (the park keeper). The two officers are cartoon characters in hi-vis, who run
 * round walls but can't climb fences or the pavilion: a fence you vault is a few seconds on them.
 *
 * Caught, they have a word (you're held for a few seconds) and walk off; Story.js also fails
 * the mission. The HUD strip under the toast says what's going on: someone's watching you,
 * they're on the phone, the PCSOs are after you, they're searching.
 */
const PCSO_LOOK = (hair, skin) => ({
  skin, eyes: '#5b6b78', brows: hair, hair: { style: 'short', color: hair },
  outfit: { top: 'blazer', jacket: '#d6e43a', shirt: '#f4f4f2', tie: '#16181c', badge: '#1d3f8f', trousers: '#15171c', shoes: '#0c0c0e' },
});
const OFFICERS = [
  { id: 'pcso-1', name: 'PCSO Hale', style: 'cartoon', height: 1.82, color: '#d6e43a', look: PCSO_LOOK('#2e2118', '#e7bf9f') },
  { id: 'pcso-2', name: 'PCSO Brennan', style: 'cartoon', height: 1.7, color: '#d6e43a', look: PCSO_LOOK('#a8743e', '#f0cdb3') },
];
const CHASE_SHOUTS = ['Oi! Stop right there!', 'Come here, you!', 'Stop! PCSO!', 'Don\'t make me run!'];
const BELOW_SHOUTS = ['Come down from there!', 'Down. Now.', 'We can wait all day, mate.'];
const SUSPECT_SHOUTS = ['Oi! What are you doing up there?', 'Get down from there!', 'Is that a kid on the roof?'];
const CALL_SHOUTS = ['Right, I\'m ringing the PCSOs.', 'Hello? There\'s someone on the pavilion roof…', 'That\'s it, I\'m calling them.'];
const CAUGHT_LINES = ['Name and address, please. And stay off that roof.', 'You\'re not the first and you won\'t be the last. Off you go.'];
const SHOUT_TIME = 2.6;

export class Pcsos {
  constructor({ world, scene, player, hud, camera, life, pavilion, minimap }) {
    Object.assign(this, { world, scene, player, hud, camera, life, pavilion });
    this.sim = new HeatSim();
    this.extra = []; // more witnesses: () => [{ id, x, z, yaw, sharp? }]
    this.chars = [];
    this.shouts = []; // { owner, text, until, label }
    this.held = 0; // s you're held after being caught
    this.onCaught = null; // () => … (Story.js)
    this.onEscaped = null;
    this.see = (ax, ay, az, bx, by, bz) => lineOfSight((x, y, z) => this.world.collision.insideBuilding(x, z, y), ax, ay, az, bx, by, bz);
    this.$ = makeStrip();
    this.t = 0;
    // ways round the park's fences, 90 m each way from the pavilion (built the first time someone rings it in)
    this.nav = pavilion.ok ? new NavGrid(world.collision, pavilion.ax, pavilion.az, { half: 90 }) : null;
    minimap?.addLayer((ctx, view) => this.drawMap(ctx, view));
  }

  async load() {
    this.chars = await Promise.all(OFFICERS.map(async (def) => {
      const c = await Character.create(def);
      addCap(c, '#14213d', '#1d3f8f');
      addHiVisBands(c);
      c.object.visible = false;
      this.scene.add(c.object);
      return c;
    }));
  }

  get wanted() {
    return this.sim.wanted;
  }

  /** Called off (a new attempt, leaving the mode): officers gone, nobody suspicious. */
  reset() {
    this.sim.reset();
    for (const c of this.chars) c.object.visible = false;
    this.leaving = null;
    if (this.held > 0) { this.held = 0; this.player.frozen = false; } // (only if we were the ones holding you)
    this.shouts.length = 0;
    this.show('');
  }

  witnesses() {
    const out = [];
    const W = this.life?.enabled ? this.life.walkers.walkers : [];
    for (const w of W) {
      if (w.mode === 'down' || w.mode === 'getup' || w.mode === 'held') continue;
      out.push(w); // (a walker has x, z, yaw; it's its own id)
    }
    for (const f of this.extra) out.push(...f());
    return out;
  }

  /**
   * Where the officers come from: 45–65 m from the trouble, somewhere you're not looking, and
   * with a way through to it (not shut in someone's back garden).
   */
  arrival(x, z) {
    this.camera.getWorldDirection(_fwd);
    const col = this.world.collision;
    let best = null;
    for (const R of [55, 45, 65]) {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const px = x + Math.cos(a) * R, pz = z + Math.sin(a) * R;
        const behind = -(Math.cos(a) * _fwd.x + Math.sin(a) * _fwd.z); // 1 = right behind the camera
        const spot = col.findFreeSpot(px, pz, 0.4);
        const score = behind - Math.hypot(spot.x - px, spot.z - pz) * 0.05;
        if (best && score <= best.score) continue;
        if (this.nav && !this.nav.path(spot.x, spot.z, x, z, 8000)) continue; // no way through from there
        best = { x: spot.x, z: spot.z, score };
      }
      if (best) return best;
    }
    return col.findFreeSpot(x + 50, z, 0.4);
  }

  /**
   * Steps an officer towards (tx, tz): along a path round fences and buildings (nav.js, re-planned
   * a couple of times a second), or straight there off the grid; boxed in, a way round to one side.
   */
  move(o, tx, tz, speed, dt) {
    const col = this.world.collision;
    o.replan = (o.replan ?? 0) - dt;
    if (this.nav && (o.replan <= 0 || !o.goal || (!o.path && o.replan < 0.3))) {
      o.replan = 0.45 + Math.random() * 0.15;
      o.path = this.nav.path(o.x, o.z, tx, tz);
      o.goal = [tx, tz];
      o.wp = 0;
    }
    // boxed in with no way through (shouldn't happen): they come round another way, out of sight
    if (this.nav && !o.path && (o.stuck || 0) > 3) {
      const a = this.arrival(tx, tz);
      o.x = a.x; o.z = a.z; o.stuck = 0; o.replan = 0;
      return;
    }
    if (o.path?.length) {
      while (o.wp < o.path.length - 1 && Math.hypot(o.path[o.wp][0] - o.x, o.path[o.wp][1] - o.z) < 0.7) o.wp++;
      // the path's last point is where the target was when it was planned; the target now is better
      if (o.wp < o.path.length - 1) [tx, tz] = o.path[o.wp];
    }
    let dx = tx - o.x, dz = tz - o.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.05) return;
    dx /= d; dz /= d;
    if ((o.stuck || 0) > 0.45 && !(o.detourT > 0)) {
      // pick the side that's open
      const free = (s) => col.isFree(o.x - dz * s * 1.2, o.z + dx * s * 1.2, 0.35);
      o.detourSide = free(o.detourSide || 1) ? o.detourSide || 1 : -(o.detourSide || 1);
      o.detourT = 0.9;
    }
    if (o.detourT > 0) {
      o.detourT -= dt;
      const s = o.detourSide;
      const ex = dx * 0.25 - dz * s, ez = dz * 0.25 + dx * s, l = Math.hypot(ex, ez);
      dx = ex / l; dz = ez / l;
    }
    const step = Math.min(d, speed * dt), n = Math.max(1, Math.ceil(step / 0.2));
    for (let i = 0; i < n; i++) {
      const r = col.resolve(o.x + (dx * step) / n, o.z + (dz * step) / n, 0.35, PERSON_SHOVES);
      if (col.insideBuilding(r.x, r.z)) break;
      o.x = r.x; o.z = r.z;
    }
  }

  /**
   * After player.update. ctx: { enabled (offline, on foot or anywhere a witness could see you),
   * hidden (indoors) }. Returns the events (heat.js) for the story.
   */
  update(dt, { enabled = true, hidden = false } = {}) {
    this.t += dt;
    const p = this.player.position;
    if (this.held > 0) {
      this.held -= dt;
      if (this.held <= 0) { this.player.frozen = false; this.show(''); }
    }
    if (!enabled) {
      if (this.sim.state !== 'calm' || this.sim.officers.length) this.reset();
      return [];
    }
    const ground = this.world.heightAt(p.x, p.z);
    const pv = this.player.velocity;
    const events = this.sim.update(dt, {
      player: {
        x: p.x, z: p.z, y: p.y, exposed: this.pavilion.exposed, up: this.pavilion.up || p.y - ground > 1.2,
        moving: Math.hypot(pv.x, pv.z) > 0.8 || this.pavilion.state === 'pipe', hidden,
      },
      witnesses: this.witnesses(),
      see: this.see,
      arrival: (x, z) => this.arrival(x, z),
      move: (o, tx, tz, s, d) => this.move(o, tx, tz, s, d),
      rand: Math.random,
    });
    for (const e of events) this.react(e);
    this.updateOfficers(dt);
    this.updateStrip();
    return events;
  }

  react(e) {
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    switch (e.type) {
      case 'suspect':
        this.shout(e.who, pick(SUSPECT_SHOUTS));
        holdStill(e.who, 3);
        break;
      case 'call':
        this.nav?.build(); // (now, while they're on the phone, not when the officers set off)
        this.shout(e.who, pick(CALL_SHOUTS));
        holdStill(e.who, HEAT.CALL_TIME + 2);
        this.hud.toast(`${e.who.name || 'Someone'} saw you and is ringing the PCSOs. Get down and get away!`, 4500);
        break;
      case 'arrive':
        for (const [i, c] of this.chars.entries()) { c.object.visible = true; c.object.position.set(this.sim.officers[i].x, 0, this.sim.officers[i].z); }
        this.leaving = null;
        this.hud.toast('The PCSOs are here. Don\'t let them catch you!', 3500);
        break;
      case 'seen':
        this.shout(e.who, this.pavilion.up ? pick(BELOW_SHOUTS) : pick(CHASE_SHOUTS));
        sfx.ui?.('switch');
        break;
      case 'lost':
        this.hud.toast('They\'ve lost sight of you. Stay out of view while they search.', 3500);
        break;
      case 'escaped':
        this.hud.pop('You got away!', 'bonus');
        this.startLeaving();
        this.onEscaped?.();
        break;
      case 'caught':
        this.caught();
        break;
    }
  }

  caught() {
    const o = this.nearestOfficer();
    if (o) this.shout(o, CAUGHT_LINES[Math.floor(Math.random() * CAUGHT_LINES.length)], 4);
    this.hud.banner('Caught!', 'The PCSOs have taken your name.', 'cpu', 3500);
    this.show('');
    sfx.thud?.(0.5);
    this.held = 3.5;
    this.player.frozen = true;
    this.player.velocity.set(0, 0, 0);
    this.startLeaving(3.5);
    this.onCaught?.();
  }

  nearestOfficer() {
    const p = this.player.position;
    let best = null, bd = Infinity;
    for (const o of this.sim.officers) { const d = Math.hypot(o.x - p.x, o.z - p.z); if (d < bd) { bd = d; best = o; } }
    return best;
  }

  /** Back the way they came; they go once they're well away or out of sight. */
  startLeaving(wait = 0) {
    this.leaving = { t: 0, wait };
  }

  updateOfficers(dt) {
    const sim = this.sim, p = this.player.position;
    if (this.leaving) {
      const L = this.leaving;
      L.t += dt;
      let gone = 0;
      for (const o of sim.officers) {
        if (L.t < L.wait) { o.speed = 0; o.yaw = Math.atan2(-(p.x - o.x), -(p.z - o.z)); continue; }
        const dx = o.x - p.x, dz = o.z - p.z, d = Math.hypot(dx, dz) || 1;
        const bx = o.x, bz = o.z;
        this.move(o, o.x + (dx / d) * 5, o.z + (dz / d) * 5, HEAT.WALK, dt);
        o.speed = Math.hypot(o.x - bx, o.z - bz) / Math.max(dt, 1e-4);
        if (o.speed > 0.1) o.yaw = Math.atan2(-(o.x - bx), -(o.z - bz));
        if (d > 45 || L.t > L.wait + 14) gone++;
      }
      if (gone === sim.officers.length) {
        this.leaving = null;
        sim.officers.length = 0;
      }
    }
    for (const [i, c] of this.chars.entries()) {
      const o = sim.officers[i];
      c.object.visible = !!o;
      if (!o) continue;
      c.object.position.set(o.x, this.world.heightAt(o.x, o.z), o.z);
      c.update(dt, { speed: o.speed, camera: this.camera, facing: o.yaw });
      c.object.updateMatrixWorld?.();
    }
    // floating shouts that have run out
    const now = this.t;
    for (let i = this.shouts.length - 1; i >= 0; i--) if (this.shouts[i].until < now) this.shouts.splice(i, 1);
  }

  shout(owner, text, secs = SHOUT_TIME) {
    if (!owner) return;
    let s = this.shouts.find((x) => x.owner === owner);
    if (!s) { s = { owner, label: { id: `heat-shout-${shoutId++}`, kind: 'npc', text: '', position: new THREE.Vector3(), maxDist: 60 } }; this.shouts.push(s); }
    s.text = `“${text}”`;
    s.until = this.t + secs;
  }

  /** Speech over people + a "?" / "!" over anyone getting suspicious, for Hud.updateLabels. */
  labels() {
    const out = [];
    for (const s of this.shouts) {
      const o = s.owner;
      s.label.text = s.text;
      s.label.position.set(o.x, this.world.heightAt(o.x, o.z) + 2.15 * (o.scale || 1), o.z);
      out.push(s.label);
    }
    if (this.sim.state === 'calm' || this.sim.state === 'called') {
      for (const w of this.witnesses()) {
        const s = this.sim.sus.get(w.id ?? w);
        if (!s || s.v < 0.08 || this.shouts.some((x) => x.owner === w)) continue;
        const L = (alertLabels.get(w) || alertLabels.set(w, { id: `heat-eye-${shoutId++}`, kind: 'alert', text: '', position: new THREE.Vector3(), maxDist: 70 }).get(w));
        L.text = this.sim.caller === w ? '📞' : s.v >= HEAT.SHOUT_AT ? '!' : '?';
        L.position.set(w.x, this.world.heightAt(w.x, w.z) + 2.3 * (w.scale || 1), w.z);
        out.push(L);
      }
    }
    return out;
  }

  updateStrip() {
    const sim = this.sim;
    if (this.held > 0) return;
    if (sim.state === 'called') return this.show(`<b>Someone's ringing the PCSOs</b> · get down and get away`, 'warn');
    if (sim.state === 'chase') {
      const chasing = sim.officers.some((o) => o.mode === 'chase');
      return this.show(chasing ? '<b>PCSOs after you!</b> · lose them: break their line of sight, vault a fence' : '<b>PCSOs searching</b> · stay out of sight till they give up', chasing ? 'hot' : 'warn');
    }
    const v = sim.suspicion;
    if (v > 0.08 && this.pavilion.exposed) return this.show(`<b>Someone's watching</b><span class="heat-bar"><i style="width:${Math.round(v * 100)}%"></i></span>`, v > HEAT.SHOUT_AT ? 'warn' : '');
    this.show('');
  }

  show(html, kind = '') {
    if (html === this._html && kind === this._kind) return;
    this._html = html; this._kind = kind;
    this.$.innerHTML = html;
    this.$.className = `panel ${kind}`;
    this.$.hidden = !html;
  }

  drawMap(ctx, view) {
    if (!this.sim.officers.length) return;
    const flash = Math.sin(this.t * 10) > 0;
    for (const o of this.sim.officers) {
      const [x, y] = view.at(o.x, o.z);
      if (Math.hypot(x, y) > view.radius - 4) continue;
      ctx.beginPath();
      ctx.arc(x, y, 5 * view.dpr, 0, Math.PI * 2);
      ctx.fillStyle = flash ? '#2f6bff' : '#ff3b3b';
      ctx.fill();
      ctx.lineWidth = 1.5 * view.dpr;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
  }
}

let shoutId = 0;
const alertLabels = new WeakMap();
const _fwd = new THREE.Vector3();

/** A walker stops and stares (or gets their phone out) for a few seconds. */
function holdStill(w, secs) {
  if (w.mode === 'walk' || w.mode === 'pause') { w.mode = 'pause'; w.t = 0; w.pauseFor = secs; }
  w.onHold?.(secs);
}

/** A peaked cap: dark top, coloured band, black peak. */
export function addCap(character, top, band) {
  const host = character.body || character.visual;
  const k = character.body ? 1 : (character.def.height || 1.75) / 1.75;
  const g = new THREE.Group();
  const M = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 });
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.155, 0.075, 18), M(top));
  crown.position.y = 0.06;
  const bandM = new THREE.Mesh(new THREE.CylinderGeometry(0.156, 0.156, 0.045, 18), M(band));
  bandM.position.y = 0.012;
  const peak = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.012, 18, 1, false, -Math.PI / 2 - 0.9, 1.8), M('#0b0b0d'));
  peak.position.set(0, -0.005, -0.04);
  peak.scale.set(1, 1, 1.35);
  g.add(crown, bandM, peak);
  g.position.y = 1.86 * k;
  g.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.renderOrder = 10; } });
  host.add(g);
}

/** Two silver reflective bands round a hi-vis jacket. */
function addHiVisBands(character) {
  if (!character.body) return;
  const m = new THREE.MeshStandardMaterial({ color: '#d9dde0', roughness: 0.35, metalness: 0.3 });
  for (const y of [0.95, 1.2]) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.238, 0.238, 0.035, 18, 1, true), m);
    band.scale.set(0.9, 1, 0.78);
    band.position.y = y;
    band.renderOrder = 10;
    character.body.add(band);
  }
}

function makeStrip() {
  const el = document.createElement('div');
  el.id = 'heat';
  el.className = 'panel';
  el.hidden = true;
  el.setAttribute('aria-live', 'polite');
  document.body.appendChild(el);
  return el;
}
