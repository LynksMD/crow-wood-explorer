import * as THREE from 'three';
import { applyPose, resetPose } from '../characters/poses.js';
import { STRIKES } from './strike.js';
import { SHOWDOWN, swingLands, hitOnHim, angleDiff, facingTo } from './dayNightRules.js';
import { sfx } from './sfx.js';

const between = (a, b) => a + (b - a) * Math.random();
const ease = (x) => x * x * (3 - 2 * x);
const clamp01 = (x) => Math.min(1, Math.max(0, x));

// the cutscene's beats (s into the intro, which lasts SHOWDOWN.INTRO): his close-up and the title,
// then the camera swings round behind you and the keys come up, then FIGHT!
const BEAT = { FACE: 1.25 };
const KO_SLOW = 0.35; // how slow the knock-out plays (for KO_FOR seconds)
const KO_FOR = 1.1;

const _pos = new THREE.Vector3();
const _look = new THREE.Vector3();

/**
 * Caught by the park keeper (src/game/DayNight.js): a showdown, played like a cutscene. The screen
 * letterboxes and the HUD goes; a close-up of him ("SHOWDOWN"), then the camera swings round behind
 * your shoulder, the keys come up and it's "FIGHT!". You fight with your kicks and punches (X, V,
 * or the Kick and Punch buttons: src/game/Brawl.js, which he's added to as a target), kept within
 * SHOWDOWN.RING of where it started. He closes in, winds up (the keys strip says step back) and
 * swings (landing on you through Brawl.hitBy); hit him while he's reeling. A health bar each. The
 * last blow plays slowed down, from the side ("K.O.!").
 *  - You lose: the screen goes dark, and you come round outside the park (DayNight.walkOut).
 *  - You win: he's out cold and goes home for the night, and the park's open, for everyone
 *    (DayNight.beatKeeper; online the server tells the lobby: sd).
 * Online, the fight runs in the game of whoever was caught (the host's game holds him still,
 * facing them, meanwhile: keeper state 'fight'); the result goes to the server.
 */
export class Showdown {
  constructor(night) {
    this.n = night;
    this.active = false;
    this.ui = makeUi();
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
  }

  get name() {
    return this.n.keeperName.split(' ')[0];
  }

  /**
   * Your side of it: your own health (src/game/health.js), whatever it was when he caught you, so
   * come in hurt and it's a shorter fight. His swings take it through Brawl.hitBy.
   */
  get me() {
    const h = this.n.player.health;
    return h ? h.hp : SHOWDOWN.ME;
  }

  /** (Tests and tools set it straight: your health, as it is now.) */
  set me(v) {
    const h = this.n.player.health;
    if (!h) return;
    h.hp = Math.min(h.max, Math.max(0, v));
    h.onChange?.(h.hp, h.max, 0, 'set');
  }

  get meMax() {
    return this.n.player.health?.max ?? SHOWDOWN.ME;
  }

  start() {
    const n = this.n, kp = n.kp, P = n.player, p = P.position;
    this.active = true;
    this.phase = 'intro';
    this.t = 0;
    this.him = SHOWDOWN.HIM;
    this.swing = null;
    this.cool = between(...SHOWDOWN.GAP);
    this.stun = 0;
    this.steady = 0;
    this.shake = 0;
    this.said = '';
    this.c = { x: p.x, z: p.z };
    // him a couple of metres off, facing you
    let dx = kp.x - p.x, dz = kp.z - p.z, d = Math.hypot(dx, dz);
    if (d < 0.3) { dx = -Math.sin(P.facing); dz = -Math.cos(P.facing); d = 1; }
    const f = n.world.collision.findFreeSpot(p.x + (dx / d) * 2.4, p.z + (dz / d) * 2.4, 0.4);
    kp.x = f.x; kp.z = f.z;
    kp.facing = kp.torch = facingTo(kp.x, kp.z, p.x, p.z);
    kp.speed = 0;
    kp.state = 'fight';
    kp.target = 'me';
    resetPose(n.keeper);
    n.keeper.object.visible = true;
    n.beam.visible = true;
    n.keeperCollider.disabled = false;
    n.mat.visible = false;
    P.facing = facingTo(p.x, p.z, kp.x, kp.z);
    P.frozen = true; // (till FIGHT!)
    // you stay in the ring
    const R = SHOWDOWN.RING, c = this.c;
    P.bounds = (x, z) => {
      const ex = x - c.x, ez = z - c.z, e = Math.hypot(ex, ez);
      return e <= R ? [x, z] : [c.x + (ex / e) * R, c.z + (ez / e) * R];
    };
    this.unTarget = n.brawl?.addTarget({
      object: n.keeper.object, radius: 0.4,
      canHit: () => this.active && this.phase === 'fight',
      onHit: (kind, o) => this.hitHim(kind, o),
    });
    // the cutscene: from wherever the camera is now
    this.camPos.copy(n.camera.position);
    this.shot(0, true);
    this.camLook.copy(_look);
    this.cutscene(true);
    this.title('Showdown', `You vs ${this.name}`, 0, true);
    this.ui.names.textContent = this.name;
    this.ui.$.classList.remove('fight', 'warn', 'open');
    sfx.whistle?.();
    n.online?.send({ t: 'sd', a: 'start' });
    this.render(true);
  }

  update(dt) {
    if (!this.active) return;
    const n = this.n, kp = n.kp, k = n.keeper, P = n.player, p = P.position;
    this.t += dt;
    kp.t = (kp.t || 0) + dt;
    const dx = p.x - kp.x, dz = p.z - kp.z, d = Math.hypot(dx, dz);
    if (this.phase === 'over') return this.updateOver(dt);
    if (n.vehicles?.active || n.interiors?.inside) return this.getAway();
    kp.speed = 0;
    if (this.phase === 'intro') {
      kp.facing += angleDiff(facingTo(kp.x, kp.z, p.x, p.z), kp.facing) * Math.min(1, dt * 8);
      if (this.t >= BEAT.FACE && !this.keysUp) { this.keysUp = true; this.ui.$.classList.add('keys'); }
      if (this.t >= SHOWDOWN.INTRO) {
        this.phase = 'fight';
        P.frozen = false;
        this.ui.$.classList.add('fight');
        this.title('Fight!', '', 900);
        sfx.whistle?.();
      }
    } else if (this.stun > 0) {
      // rocked back on his heels
      this.stun -= dt;
      n.placeKeeper(dt);
      applyPose(k, 'Fall', { pitch: 0.32 * Math.sin(Math.PI * Math.min(1, 1 - this.stun / SHOWDOWN.STUN)), facing: kp.facing, t: this.t });
      if (this.stun <= 0) resetPose(k);
      this.after(dt);
      return;
    } else if (this.swing) {
      const S = this.swing, windup = STRIKES[S.kind].windup;
      S.t -= dt;
      // he keeps his eyes on you till it's thrown (and shuffles in, at first: step back and it misses)
      if (!S.thrown) {
        kp.facing += angleDiff(facingTo(kp.x, kp.z, p.x, p.z), kp.facing) * Math.min(1, dt * 5);
        if (d > SHOWDOWN.REACH * 0.75 && S.t > windup + SHOWDOWN.TELL / 2) n.moveToward(dt, p.x, p.z, SHOWDOWN.STEP * 0.5);
      }
      if (!S.thrown && S.t <= windup) { k.trigger(S.kind === 'kick' ? 'Kick' : 'Punch'); S.thrown = true; }
      if (S.t <= 0) {
        this.swing = null;
        this.cool = between(...SHOWDOWN.GAP);
        const off = angleDiff(facingTo(kp.x, kp.z, p.x, p.z), kp.facing);
        if (swingLands(d, off) && n.brawl?.hitBy(S.kind, kp.x, kp.z, { damage: SHOWDOWN.HURT[S.kind], by: 'keeper' })) {
          this.flash('me');
          this.shake = 0.35;
        } else sfx.whoosh?.();
      }
    } else {
      // closing in, facing you; then a swing
      kp.facing += angleDiff(facingTo(kp.x, kp.z, p.x, p.z), kp.facing) * Math.min(1, dt * 7);
      if (d > SHOWDOWN.REACH * 0.8) n.moveToward(dt, p.x, p.z, SHOWDOWN.STEP);
      kp.facing += angleDiff(facingTo(kp.x, kp.z, p.x, p.z), kp.facing) * Math.min(1, dt * 7);
      this.cool -= dt;
      if (this.cool <= 0 && d < SHOWDOWN.REACH + 0.8) {
        const kind = Math.random() < 0.35 ? 'kick' : 'punch';
        this.swing = { kind, t: SHOWDOWN.TELL + STRIKES[kind].windup, thrown: false };
      }
    }
    n.placeKeeper(dt);
    if (this.swing && !this.swing.thrown) {
      // the wind-up: leaning back, so you can see it coming
      const w = 1 - Math.max(0, this.swing.t - STRIKES[this.swing.kind].windup) / SHOWDOWN.TELL;
      applyPose(k, 'Fall', { pitch: -0.18 * Math.sin(Math.PI * Math.min(1, w)), facing: kp.facing, t: this.t });
    }
    // standing still, you square up to him (so your kicks and punches go at him)
    if (this.phase === 'fight' && (P.speed || 0) < 0.5) P.facing += angleDiff(facingTo(p.x, p.z, kp.x, kp.z), P.facing) * Math.min(1, dt * 10);
    if (this.me <= 0) this.end(false);
    else if (this.him <= 0) this.end(true);
    this.after(dt);
  }

  /** Every frame: his torch, the camera, the keys strip and the bars. */
  after(dt) {
    this.n.kp.torch = this.n.kp.facing;
    this.camera(dt);
    this.prompt();
    this.render();
  }

  /**
   * Where the camera wants to be now (into _pos, looking at _look): his close-up, then over your
   * shoulder at the two of you, then (knocked out) from the side at whoever's down.
   */
  shot(dt, first = false) {
    const n = this.n, kp = n.kp, p = n.player.position, h = (x, z) => n.world.heightAt(x, z);
    let ux = p.x - kp.x, uz = p.z - kp.z;
    const d = Math.hypot(ux, uz) || 1;
    ux /= d; uz /= d; // (him → you)
    const sx = -uz, sz = ux; // (to the side)
    if (this.phase === 'intro' && (this.t < BEAT.FACE || first)) {
      // low and close on him, pushing in, him to one side (the title's in the middle)
      const push = 2.5 - 0.4 * clamp01(this.t / BEAT.FACE);
      _pos.set(kp.x + ux * push + sx * 0.8, h(kp.x, kp.z) + 1.4, kp.z + uz * push + sz * 0.8);
      _look.set(kp.x - sx * 0.75, h(kp.x, kp.z) + 1.5, kp.z - sz * 0.75);
      return 7;
    }
    if (this.phase === 'over') {
      // from the side, low, on whoever's down, slowly round
      const who = this.won ? kp : p, a = 0.25 * this.overT;
      const ox = sx * Math.cos(a) + ux * Math.sin(a), oz = sz * Math.cos(a) + uz * Math.sin(a);
      _pos.set(who.x + ox * 4.2, h(who.x, who.z) + 1.25, who.z + oz * 4.2);
      _look.set(who.x, h(who.x, who.z) + 0.7, who.z);
      return 3.5;
    }
    // over your shoulder, both of you in it (further back the further apart you are)
    // (well to the side, so you don't hide him)
    const back = 2.6 + Math.min(3, d * 0.5);
    _pos.set(p.x + ux * back + sx * 2.4, h(p.x, p.z) + 2.2, p.z + uz * back + sz * 2.4);
    _look.set(p.x * 0.4 + kp.x * 0.6, h(p.x, p.z) + 1.0, p.z * 0.4 + kp.z * 0.6);
    return this.phase === 'intro' ? 2.6 : 5;
  }

  camera(dt) {
    const n = this.n, cam = n.camera;
    const rate = this.shot(dt);
    const k = 1 - Math.exp(-dt * rate);
    this.camPos.lerp(_pos, k);
    this.camLook.lerp(_look, k);
    cam.position.copy(this.camPos);
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt);
      const s = this.shake * 0.12;
      cam.position.x += (Math.random() - 0.5) * s;
      cam.position.y += (Math.random() - 0.5) * s;
    }
    cam.lookAt(this.camLook);
    // the follow camera turned the same way, so your keys move you as the screen shows, and it
    // carries on from here when it's over
    const f = n.follow;
    if (f) f.yaw = f.goalYaw = facingTo(this.camPos.x, this.camPos.z, this.camLook.x, this.camLook.z);
  }

  /** The keys strip: what to press, and what he's up to. */
  prompt() {
    const $ = this.ui.$;
    const warn = this.phase === 'fight' && !!this.swing && !this.swing.thrown;
    const open = this.phase === 'fight' && this.stun > 0;
    $.classList.toggle('warn', warn);
    $.classList.toggle('open', open);
    const say = warn ? `${this.name}'s winding up: step back!` : open ? 'He\'s reeling: hit him now!' : this.phase === 'fight' ? 'Kick and punch him. Step back when he winds up.' : '';
    if (say !== this.said) { this.ui.call.textContent = say; this.said = say; }
  }

  /** You hit him (Brawl, through addTarget). */
  hitHim(kind, o) {
    if (!this.active || this.phase !== 'fight') return;
    const n = this.n, kp = n.kp, p = n.player.position;
    const facingYou = Math.abs(angleDiff(facingTo(kp.x, kp.z, p.x, p.z), kp.facing)) < 1.0;
    const blocked = !this.swing && this.stun <= 0 && facingYou && Math.random() < SHOWDOWN.BLOCK;
    this.him = Math.max(0, this.him - hitOnHim(kind, blocked));
    n.online?.send({ t: 'sd', a: 'hit', k: kind, b: blocked ? 1 : 0 }); // (online the server adds up the hits before a win counts)
    this.flash('him');
    if (blocked) { this.pop('Blocked!'); return; }
    this.shake = Math.max(this.shake, kind === 'kick' ? 0.2 : 0.12);
    if (o?.down && this.t >= (this.steady || 0)) {
      // rocked back a step, and whatever he was winding up comes to nothing
      this.stun = SHOWDOWN.STUN;
      this.steady = this.t + SHOWDOWN.STUN + SHOWDOWN.STEADY;
      this.swing = null;
      this.cool = Math.max(this.cool, 0.6);
      n.keeperCollider.disabled = true;
      const r = n.world.collision.resolve(kp.x + (o.vx || 0) * 0.12, kp.z + (o.vz || 0) * 0.12, 0.35);
      n.keeperCollider.disabled = false;
      kp.x = r.x; kp.z = r.z;
    }
  }

  end(won) {
    const n = this.n, kp = n.kp;
    this.phase = 'over';
    this.won = won;
    this.overT = 0;
    this.realT = 0;
    this.swing = null;
    this.stun = 0;
    this.shake = 0.4;
    this.unTarget?.();
    this.unTarget = null;
    n.player.bounds = null;
    n.player.frozen = true;
    this.ui.$.classList.remove('fight', 'warn', 'open', 'keys');
    this.title('K.O.!', won ? `${this.name}'s out cold` : `${this.name} got the better of you`, 2200);
    if (won) {
      this.fallFace = kp.facing; // (over backwards, away from you)
      // knocked back a step first, so he isn't lying at your feet
      const p = n.player.position, dx = kp.x - p.x, dz = kp.z - p.z, d = Math.hypot(dx, dz) || 1;
      n.keeperCollider.disabled = true;
      const r = n.world.collision.resolve(kp.x + (dx / d) * 0.7, kp.z + (dz / d) * 0.7, 0.35);
      kp.x = r.x; kp.z = r.z;
      sfx.win?.();
    } else sfx.pointLost?.();
    n.online?.send({ t: 'sd', a: 'end', won: !!won });
    this.render(true);
  }

  updateOver(dt) {
    const n = this.n, kp = n.kp, k = n.keeper;
    this.realT += dt;
    const slow = this.realT < KO_FOR ? KO_SLOW : 1; // (the knock-out, slowed down)
    this.overT += dt * slow;
    kp.speed = 0;
    n.placeKeeper(dt * slow);
    if (this.won) {
      // he goes down and stays down
      const over = ease(Math.min(1, this.overT / 0.45));
      k.object.position.y += 0.12 * over;
      applyPose(k, 'Fall', { pitch: over * 1.45, facing: this.fallFace, t: this.overT });
      if (this.realT > 3.4) this.finish();
    } else {
      if (this.realT > 1.3 && !this.dark) { this.dark = true; fade(true); }
      if (this.realT > 2.5) this.finish();
    }
    this.camera(dt);
  }

  finish() {
    const n = this.n;
    this.active = false;
    this.dark = false;
    this.cutscene(false);
    resetPose(n.keeper);
    n.player.frozen = false;
    n.follow?.reset?.(n.player);
    if (this.won) {
      n.hud.toast(`You beat ${this.name}! He's gone home: the park's open for everyone tonight.`, 5000);
      n.beatKeeper(true);
    } else {
      n.player.health?.revive(); // (you come round, patched up)
      n.walkOut('You come round outside the park gates, aching. They\'re locked till 8.');
      setTimeout(() => fade(false), 250);
    }
  }

  /** Off in a car, or into a shop, mid-fight: it's over, and he lets you go. */
  getAway() {
    const n = this.n;
    this.cancel();
    n.online?.send({ t: 'sd', a: 'end', won: false });
    n.hud.toast(`You got away. ${this.name}'s let you go.`, 3500);
    if (n.authority) { n.kp.state = 'look'; n.kp.wait = 4; n.kp.speed = 0; }
  }

  /** Stop at once (the clock jumping to day, getting away). */
  cancel() {
    if (!this.active) return;
    this.active = false;
    this.dark = false;
    this.cutscene(false);
    this.unTarget?.();
    this.unTarget = null;
    this.n.player.bounds = null;
    this.n.player.frozen = false;
    resetPose(this.n.keeper);
    this.n.follow?.reset?.(this.n.player);
    fade(false);
  }

  /** The letterbox in (and the HUD out), or back to normal. */
  cutscene(on) {
    document.body.classList.toggle('cutscene', on);
    this.ui.$.hidden = !on;
    if (!on) this.ui.$.classList.remove('keys', 'fight', 'warn', 'open');
    this.keysUp = false;
  }

  /** The big words in the middle of the screen (SHOWDOWN, FIGHT!, K.O.!; side: off to the right). */
  title(big, small = '', ms = 0, side = false) {
    const el = this.ui.title;
    el.classList.toggle('side', side); // (beside him in his close-up)
    el.querySelector('b').textContent = big;
    el.querySelector('small').textContent = small;
    el.classList.remove('stamp');
    void el.offsetWidth;
    el.classList.add('stamp');
    el.hidden = false;
    clearTimeout(this.titleT);
    if (ms) this.titleT = setTimeout(() => { el.hidden = true; }, ms);
    else this.titleT = setTimeout(() => { if (this.phase !== 'intro') el.hidden = true; }, SHOWDOWN.INTRO * 1000);
  }

  /** A word by his bar (Blocked!). */
  pop(text) {
    const el = this.ui.pop;
    el.textContent = text;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
  }

  flash(who) {
    const el = who === 'me' ? this.ui.me : this.ui.himBar;
    el.classList.remove('hit');
    void el.offsetWidth;
    el.classList.add('hit');
  }

  render(force = false) {
    const me = Math.round((this.me / this.meMax) * 100), him = Math.round((this.him / SHOWDOWN.HIM) * 100);
    if (force || me !== this._me) { this.ui.me.querySelector('s').style.width = `${me}%`; this._me = me; }
    if (force || him !== this._him) { this.ui.himBar.querySelector('s').style.width = `${him}%`; this._him = him; }
  }
}

/** The showdown's screen: letterbox bars, the health bars, the title, the keys strip. */
function makeUi() {
  const $ = document.createElement('div');
  $.id = 'showdown';
  $.hidden = true;
  $.innerHTML = `
    <div class="sd-bar sd-top"></div><div class="sd-bar sd-bottom"></div>
    <div class="sd-health">
      <div class="sd-side sd-me"><b>You</b><i><s></s></i></div>
      <div class="sd-vs">vs</div>
      <div class="sd-side sd-him"><b class="sd-name"></b><i><s></s></i><em class="sd-pop"></em></div>
    </div>
    <div class="sd-title" hidden><b></b><small></small></div>
    <div class="sd-keys" aria-live="polite">
      <div class="sd-call"></div>
      <div class="sd-key-row">
        <span class="sd-k sd-k-hit"><kbd class="on-keys">X</kbd><span class="on-touch">Tap</span> Kick</span>
        <span class="sd-k sd-k-hit"><kbd class="on-keys">V</kbd><span class="on-touch">Tap</span> Punch</span>
        <span class="sd-k sd-k-back"><kbd class="on-keys">S</kbd><span class="on-touch">Pull the stick back:</span> Step back</span>
      </div>
    </div>`;
  document.body.appendChild($);
  return {
    $,
    me: $.querySelector('.sd-me'),
    himBar: $.querySelector('.sd-him'),
    names: $.querySelector('.sd-name'),
    title: $.querySelector('.sd-title'),
    call: $.querySelector('.sd-call'),
    pop: $.querySelector('.sd-pop'),
  };
}

/** The screen going dark (knocked out) and back. */
function fade(on) {
  let el = document.getElementById('ko-fade');
  if (!el) {
    el = document.createElement('div');
    el.id = 'ko-fade';
    document.body.appendChild(el);
  }
  el.classList.toggle('on', on);
}
