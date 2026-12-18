import { applyPose, resetPose } from '../../characters/poses.js';
import { STAT_AVERAGE } from '../../characters/stats.js';
import { pickTarget, FLOORED_SHOUTS, UP_SHOUTS, LANO_SHOUTS } from '../strike.js';
import { sfx } from '../sfx.js';
import { GRAPPLE } from './settings.js';
import { Escape, Struggle, gripOf, reverses } from './grappleRules.js';

const GRABBED = ['Get off me!', 'Oi! What you doing?!', 'Let go!', 'Get your hands off!'];
const SLIPPED = ['Ha! Too slow.', 'Not today.', 'Get off!'];
const TAPPED = ['Alright, alright! I give up!', 'OK! You win!', 'Get off! I\'m done!'];
const REVERSED = ['Nah, come here you.', 'My turn.', 'Wrong person, mate.'];
const THREW = ['Have that!', 'Stay down.', 'Don\'t try that again.'];
const GAP = 0.72; // m between you, face to face
const PIN_AT = 0.7; // m in front of you, someone you've pinned
const CHEST = 1.15; // m from their feet to their chest, lying down

/**
 * Grappling (Y): grab someone in front of you, then a struggle. Keep pressing Y to hold on; they
 * wriggle against it all the time. With enough of a grip: V takes them down into a pin (hold them
 * there and they give up), X throws them. F lets go. If they get out of it, someone strong can turn
 * it round and grab you instead: mash Y to break free before they throw you.
 *
 * Who: the characters (Lano and the rest) and the people on the pavements, like a punch (Brawl.js
 * targets). Not other players online yet (GRAPPLE.ONLINE). How strong everyone is in a clinch is
 * their grip: Strength and Brawling (grappleRules.js gripOf). Every number is in settings.js.
 */
export class Grapple {
  constructor({ player, life, brawl, hud }) {
    Object.assign(this, { player, life, brawl, hud });
    this.state = null; // null | 'hold' | 'pin' | 'held'
    this.them = null; // { npc } | { walker }
    this.cool = 0;
    this.t = 0;
    this.el = document.getElementById('grapple');
  }

  get active() {
    return !!this.state;
  }

  /** The bar on screen, 0–1. */
  get bar() {
    return this.state === 'held' ? this.escape.bar : this.struggle?.bar ?? 0;
  }

  /**
   * Before Brawl.update (it uses V and X while you've got hold of someone). keys: { grab (Y), takedown
   * (V), throw (X), letGo (F) } pressed this frame; allowed: on foot and free to fight. Returns
   * { prompt, used } (used: you've hold of someone, so V, X and F were for this).
   */
  update(dt, { grab = false, takedown = false, throwIt = false, letGo = false, allowed = false, online = false } = {}) {
    this.cool -= dt;
    const ok = GRAPPLE.ON && allowed && (!online || GRAPPLE.ONLINE);
    if (this.state && (!ok || !this.alive())) this.end('slip');
    if (!this.state) {
      if (ok && grab && this.cool <= 0) this.grab();
      this.draw();
      return { prompt: '', used: false };
    }
    this.t += dt;
    if (this.state === 'held') {
      if (grab) this.escape.press();
      const how = this.escape.tick(dt);
      if (how) this.end(how);
    } else if (letGo) {
      this.end('letGo');
    } else if (this.state === 'pin') {
      if (grab) this.struggle.press(true);
      if (this.struggle.tick(dt)) this.end('slip');
      else if (this.t >= GRAPPLE.PIN) this.end('tapped');
    } else {
      if (grab) this.struggle.press();
      if ((takedown || throwIt) && this.struggle.attempt()) {
        if (takedown) this.pin(); else this.end('thrown');
      } else if (takedown || throwIt) {
        this.hud?.pop?.('Not strong enough grip!', 'warn');
      }
      if (this.state === 'hold' && this.struggle.tick(dt)) this.outOfIt();
    }
    if (this.state) this.pose();
    this.draw();
    return {
      prompt: this.state === 'held' ? 'Mash Y to break free!'
        : this.state === 'pin' ? 'Y keep them down · F let go'
          : this.state ? 'Y grip · V take down · X throw · F let go' : '',
      used: true,
    };
  }

  /* ------------------------------------------------------------------ starting */

  grab() {
    const p = this.player.position;
    const targets = this.brawl.targets().filter((t) => t.npc || t.walker);
    const hit = pickTarget(p.x, p.z, this.player.facing, targets, { reach: GRAPPLE.REACH, cone: 0.5 });
    if (!hit) { this.player.character.trigger?.('Use'); return false; }
    const t = hit.target;
    this.player.facing = hit.yaw;
    this.them = t.npc ? { npc: t.npc, controlled: t.npc.controlled } : { walker: t.walker };
    if (t.npc) {
      const n = t.npc;
      n.controlled = true;
      n.driveSpeed = 0;
      n.target = null;
      this.brawl.shout(n, n === this.brawl.lano ? ['Oi! Get off!', 'What are you doing?!'] : GRABBED);
    } else {
      const w = t.walker;
      w.mode = 'held';
      w.speed = 0;
      this.life.walkers.shout(w, GRABBED, true);
    }
    const theirs = t.npc ? gripOf(t.npc.character?.def?.stats) : STAT_AVERAGE + Math.round(Math.random() * 2 - 1);
    this.struggle = new Struggle(gripOf(this.player.stats), theirs);
    this.state = 'hold';
    this.t = 0;
    this.player.frozen = true;
    this.player.velocity?.set?.(0, 0, 0);
    sfx.swish?.(false);
    this.life?.sawFight?.(t.x, t.z);
    return true;
  }

  /** Still someone to hold on to? (A character taken away by a game, or into a car.) */
  alive() {
    const n = this.them?.npc;
    if (n) return n.object.visible && (this.state === 'pin' ? !!n.down : !n.down && !n.reel);
    const w = this.them?.walker;
    return !!w && this.life.walkers.walkers.includes(w);
  }

  /** They've wriggled free: off they go, or (someone strong) they grab you back. */
  outOfIt() {
    if (reverses(this.struggle.theirs)) {
      this.state = 'held';
      this.t = 0;
      this.escape = new Escape(gripOf(this.player.stats));
      this.say(REVERSED);
      this.hud?.pop?.('They\'ve turned it round!', 'warn');
    } else this.end('slip');
  }

  /** V with enough grip: down on their back, and you on top. */
  pin() {
    const f = this.forward();
    const n = this.them.npc;
    if (n) {
      n.controlled = this.them.controlled;
      n.knockDown(f.x * 1.5, f.z * 1.5);
      this.armUp(n);
    } // (a walker stays 'held': pose() lays them on their back)
    this.state = 'pin';
    this.t = 0;
    this.struggle.bar = Math.max(this.struggle.bar, GRAPPLE.NEED);
    const q = this.where();
    this.brawl.feedback('punch', q.x, q.z, true);
  }

  /* ------------------------------------------------------------------ ending */

  /** how: 'letGo' | 'slip' | 'thrown' | 'tapped' | 'free' (you broke free) | 'thrown' while held (they threw you). */
  end(how) {
    const was = this.state, n = this.them?.npc, w = this.them?.walker, f = this.forward();
    this.state = null;
    this.cool = GRAPPLE.COOLDOWN;
    this.player.frozen = false;
    resetPose(this.player.character);
    if (n) {
      if (was !== 'pin') { resetPose(n.character); n.controlled = this.them.controlled; }
      if (was === 'held' && how === 'thrown') this.thrownBy(n.object.position);
      else if (how === 'thrown') {
        n.knockDown((f.x * GRAPPLE.THROW) / 0.55, (f.z * GRAPPLE.THROW) / 0.55); // (Npc.knockDown keeps 0.55 of it)
        this.armUp(n);
        this.brawl.shout(n, n === this.brawl.lano ? LANO_SHOUTS : FLOORED_SHOUTS);
        this.landed(n.object.position);
      } else if (how === 'tapped') {
        this.brawl.shout(n, TAPPED);
        this.hud?.pop?.('They gave up!');
      } else if (was !== 'pin' && n.object.visible) {
        n.stagger(f.x * (how === 'free' ? -3 : 2.5), f.z * (how === 'free' ? -3 : 2.5));
        if (how === 'slip') this.brawl.shout(n, SLIPPED);
      }
      else if (was === 'pin' && how !== 'tapped' && n.down) n.down.t = Math.max(n.down.t, 2); // (wriggled out: up sooner)
    } else if (w && this.life.walkers.walkers.includes(w)) {
      if (was === 'held' && how === 'thrown') { this.thrownBy(w); w.fall = 0; w.mode = 'pause'; w.t = 0; w.pauseFor = 2; }
      else if (how === 'thrown') {
        w.mode = 'pause';
        this.life.hitWalker(w, f.x * GRAPPLE.THROW, f.z * GRAPPLE.THROW, true);
        this.landed(w);
      } else if (was === 'pin') {
        // still on their back: up in a moment, and off
        w.mode = 'down';
        w.t = how === 'tapped' ? 0 : 1.6;
        w.struck = true;
        if (how === 'tapped') { this.life.walkers.shout(w, TAPPED, true); this.hud?.pop?.('They gave up!'); }
      } else {
        w.fall = 0;
        w.mode = 'flee';
        w.t = 0;
        w.fleeFor = 3;
        if (how === 'slip') this.life.walkers.shout(w, SLIPPED, true);
      }
      this.life.sawFight?.(w.x, w.z);
    }
    if (how === 'free') this.hud?.pop?.('Broke free!');
    this.them = null;
    this.struggle = this.escape = null;
  }

  /** They've thrown you (from where they're standing). */
  thrownBy(from) {
    const n = this.them?.npc;
    if (n) this.brawl.shout(n, THREW);
    else this.life.walkers.shout(this.them.walker, THREW, true);
    this.brawl.hitBy('kick', from.x, from.z, { damage: GRAPPLE.HURT, by: 'thrown' });
  }

  landed(q) {
    this.brawl.feedback('kick', q.x, q.z, true);
    this.brawl.stats.floored++;
  }

  /** A character on the floor: when they're up, they say so (and Lano goes home, as with a punch). */
  armUp(n) {
    n.onUp = (who) => {
      this.brawl.shout(who, who === this.brawl.lano ? LANO_SHOUTS : UP_SHOUTS);
      this.brawl.onUp?.(who);
    };
  }

  /* ------------------------------------------------------------------ every frame */

  forward() {
    const y = this.player.facing;
    return { x: -Math.sin(y), z: -Math.cos(y) };
  }

  where() {
    return this.them?.npc ? this.them.npc.object.position : this.them?.walker;
  }

  /** You and them, face to face (or you kneeling on them). */
  pose() {
    const p = this.player.position, f = this.forward(), yaw = this.player.facing, t = this.t;
    const pinned = this.state === 'pin';
    // pinned: flat on their back across in front of you, chest under your hands (they lie from
    // their feet: the feet off to your left, the head to your right)
    const rx = -f.z, rz = f.x;
    const x = p.x + f.x * (pinned ? PIN_AT : GAP) - (pinned ? rx * CHEST : 0), z = p.z + f.z * (pinned ? PIN_AT : GAP) - (pinned ? rz * CHEST : 0);
    const across = Math.atan2(rx, rz); // (their head's way)
    applyPose(this.player.character, pinned ? 'Pin' : 'Grapple', { facing: yaw, t: t * (this.state === 'held' ? 1.6 : 1) });
    const n = this.them.npc;
    if (n) {
      const pos = n.object.position;
      if (pinned) {
        n.down.t = Math.min(n.down.t, 0.6); // (flat out, not getting up while you're on them)
        n.down.vx = n.down.vz = 0;
        n.down.face = across;
        pos.x = x; pos.z = z;
      } else {
        pos.x = x; pos.z = z;
        n.facing = yaw + Math.PI;
        applyPose(n.character, 'Grapple', { facing: n.facing, t: t + 0.4 });
      }
      n.collider.x = pos.x; n.collider.z = pos.z;
    } else {
      const w = this.them.walker;
      w.x = x; w.z = z;
      w.yaw = w.fallYaw = pinned ? across : yaw + Math.PI; // (facing you, or lying across in front of you)
      w.speed = 0;
      w.fallBack = pinned; // (on their back, or leaning into you)
      w.fall = pinned ? 1 : 0.14 + Math.sin(t * 9) * 0.05;
    }
  }

  draw() {
    if (!this.el) return;
    this.el.hidden = !this.state;
    if (!this.state) return;
    const held = this.state === 'held';
    this.el.classList.toggle('held', held);
    this.el.querySelector('b').textContent = held ? 'They\'ve got you!' : this.state === 'pin' ? `Pinned · ${Math.max(0, Math.ceil(GRAPPLE.PIN - this.t))}` : 'Grappling';
    const i = this.el.querySelector('i');
    i.style.width = `${Math.round(this.bar * 100)}%`;
    i.classList.toggle('ok', !held && this.bar >= GRAPPLE.NEED);
  }

  /** What they say (whoever they are). */
  say(lines) {
    const n = this.them?.npc;
    if (n) this.brawl.shout(n, lines);
    else if (this.them?.walker) this.life.walkers.shout(this.them.walker, lines, true);
  }
}
