import { nearAnyPoly } from '../../../shared/arena.js';
import { resetPose } from '../../characters/poses.js';
import { sfx } from '../sfx.js';
import { clock } from '../lobby/format.js';
import { HideRide } from './Hideout.js';
import { SOLO, LANO_SIGHT, pickSpot, nextSpot, shoutHint, arenaPolys } from './rules.js';

const COUNT_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/**
 * Hide and seek with Lano, in free roam. K near him opens a card: you hide (Lano counts to
 * 30 and comes looking) or you seek (you count to 15 with your eyes shut, then find him).
 * It's played in The Bongs and Crowy; once you're in there you stay in until it's over.
 *
 *  - Hiding spots are the dens, log piles and bushes (src/world/hideouts.js; Hideout.js lets
 *    you crawl into one with F). While you seek, F next to one looks in it.
 *  - Lano hides in one of the spots near where you started. A spot with him in it rustles
 *    now and then when you're close, and every 40 s he shouts "Coo-ee!" (you're told roughly
 *    which way). Find him before the clock runs out.
 *  - Lano seeking checks the spots one by one, nearest first; if you're in one he's close to
 *    he may have a hunch. Out in the open, he spots you if you're within 9 m and no wall is
 *    in the way. Stay hidden until the clock runs out to win.
 *
 * Esc or K stops it. The online version (a random seeker, everyone else hides) is
 * src/game/lobby/HideMode.js.
 */
export class HideSeek {
  constructor({ world, player, hud, lano, play, football, profile }) {
    Object.assign(this, { world, player, hud, lano, play, football, profile });
    this.phase = null; // null | 'pick' | 'count' | 'seek' | 'over'
    this.role = null; // what you are: 'hide' | 'seek'
    this.areas = arenaPolys(world.features.areas);
    this.card = document.getElementById('hs-card');
    this.blind = document.getElementById('hs-blind');
    this.panel = document.getElementById('lgame');
    this.card?.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-hs]');
      if (!b) return;
      b.blur();
      this.choose(b.dataset.hs);
    });
  }

  /** The card's open or a game's on (blocks other things: cars, map travel, Once Bounce). */
  get active() {
    return this.phase !== null;
  }

  /** A game's on (people in hiding spots are out of sight). */
  get on() {
    return this.phase === 'count' || this.phase === 'seek';
  }

  /** You're looking right now: F at a hiding spot looks in it. */
  get searching() {
    return this.phase === 'seek' && this.role === 'seek';
  }

  get now() {
    return performance.now();
  }

  /* ---------------------------------------------------------- starting */

  /** K: open the card (near Lano), or stop the game. */
  toggle() {
    if (this.phase) return this.stop();
    const npc = this.lano;
    if (!npc) return;
    if (!this.areas.length || !this.play.hideouts.length) { this.hud.toast('There are no hiding spots on this map.'); return; }
    if (this.football?.inMatch) { this.hud.toast('Finish Once Bounce first (B).'); return; }
    if (npc.down) { this.hud.toast(`${npc.name} needs a minute.`); return; }
    const d = npc.object.position.distanceTo(this.player.position);
    if (d > 25 && !this.play.buddy.following) { this.hud.toast(`Find ${npc.name} first: hide and seek is with him. He hangs about by the football cage.`, 4000); return; }
    this.phase = 'pick';
    this.card.hidden = false;
    this.player.frozen = true;
  }

  /** On the card: 'hide' | 'seek' | 'random' (keys 1, 2, 3). */
  choose(role) {
    if (this.phase !== 'pick') return;
    if (role === 'random') role = Math.random() < 0.5 ? 'hide' : 'seek';
    if (role !== 'hide' && role !== 'seek') return;
    this.card.hidden = true;
    this.player.frozen = false;
    this.begin(role);
  }

  begin(role) {
    const npc = this.lano, p = this.player.position;
    this.play.leave();
    this.play.buddy.release(); // (he was following you: now he's playing)
    npc.controlled = true;
    npc.pose = null;
    resetPose(npc.character);
    this.role = role;
    this.from = { x: p.x, z: p.z };
    this.checked = new Set();
    this.lanoSpot = null;
    this.target = null;
    this.play.hideGame = this;
    this.phase = 'count';
    if (role === 'seek') {
      // you count with your eyes shut; Lano picks a spot near here and runs off to it
      this.until = this.now + SOLO.countMs;
      this.lanoSpot = pickSpot(this.play.hideouts, this.from);
      this.player.frozen = true;
      this.blind.hidden = false;
      this.blind.querySelector('.hs-blind-sub').textContent = `${npc.name} is off to hide. Then find him: look in the dens, behind the log piles and in the bushes.`;
      this.say(['Right, you count to fifteen. No peeking!', 'Count to fifteen. And no cheating!']);
    } else {
      // Lano counts here, facing away; you hide
      this.until = this.now + SOLO.lanoCountMs;
      this.lanoAt = { x: npc.object.position.x, z: npc.object.position.z };
      npc.facing = this.player.facing; // (he turns his back on you)
      this.nextCount = this.now + 1500;
      this.counted = 0;
      this.say('I\'ll count to thirty. Go and hide!');
      this.hud.banner('Hide!', `${npc.name} is counting to 30. Get in a den, behind some logs or in the bushes (F).`, 'you', 3200);
    }
    this.player.bounds = (x, z) => this.keepIn(x, z);
  }

  /* ---------------------------------------------------------- per frame */

  /**
   * @param ctx { fPressed, pick (1/2/3 pressed: 'hide'|'seek'|'random' or null) }
   * @returns a prompt, or ''
   */
  update(dt, { pick = null } = {}) {
    if (!this.phase) return '';
    if (this.phase === 'pick') {
      if (pick) this.choose(pick);
      return '';
    }
    if (this.phase === 'over') {
      if (this.now > this.until) this.finish();
      return '';
    }
    const npc = this.lano;
    npc.controlled = true;
    if (npc.down) return ''; // knocked over by a car: carries on once he's up
    const left = Math.max(0, this.until - this.now);
    let prompt = '';
    if (this.role === 'seek') prompt = this.phase === 'count' ? this.countingMe(dt, left) : this.seekingLano(dt, left);
    else prompt = this.phase === 'count' ? this.lanoCounting(dt, left) : this.lanoSeeking(dt, left);
    this.renderPanel(left);
    return prompt;
  }

  /** You count; Lano heads for his spot. */
  countingMe(dt, left) {
    this.player.frozen = true; // (eyes shut: closing the menu mustn't let you wander off)
    this.blind.querySelector('.hs-blind-count').textContent = Math.ceil(left / 1000);
    const spot = this.lanoSpot, door = this.doorNear(spot, this.lano.object.position);
    this.walk(door.x, door.z, dt, 5.5);
    if (left > 0) return '';
    // in he goes
    this.walkStop();
    this.hideLano(spot);
    this.blind.hidden = true;
    this.player.frozen = false;
    this.phase = 'seek';
    this.until = this.now + SOLO.seekMs;
    this.nextShout = this.now + 25000;
    this.nextRustle = this.now + 4000;
    sfx.whistle();
    this.hud.banner('Coming, ready or not!', `Find ${this.lano.name}: F to look in a den, behind logs or in the bushes`, 'you', 3200);
    return '';
  }

  /** You look for Lano: rustles when you're close, a shout every so often. */
  seekingLano(dt, left) {
    const spot = this.lanoSpot, p = this.player.position;
    const d = Math.hypot(p.x - spot.x, p.z - spot.z);
    if (this.now > this.nextRustle) {
      if (d < 22) spot.rustle(d < 8);
      this.nextRustle = this.now + 6000 + Math.random() * 5000;
    }
    if (this.now > this.nextShout) {
      this.nextShout = this.now + SOLO.shoutMs;
      sfx.at({ x: spot.x, y: 1.4, z: spot.z }, { ref: 8, max: 400 }).cooee();
      this.hud.say(this.lano.name, 'Coo-ee!', 2500);
      this.hud.toast(`${this.lano.name} shouted ${shoutHint(p, spot)}`, 4500);
    }
    if (left <= 0) {
      this.revealLano();
      this.say([`Ha! I was ${spot.where} the whole time!`, `Too slow! I was ${spot.where}.`]);
      this.over(false, `${this.lano.name} wins`, `He was ${spot.where}`);
    }
    return this.play.riding ? '' : `Find ${this.lano.name}! F to look in a den, behind logs or in the bushes`;
  }

  /** Lano counts to 30 out loud; you hide. */
  lanoCounting(dt, left) {
    const npc = this.lano;
    this.walkStop();
    if (this.now > this.nextCount && this.counted < 10) {
      this.nextCount = this.now + SOLO.lanoCountMs / 10.5;
      this.counted++;
      this.hud.say(npc.name, `${COUNT_WORDS[this.counted - 1]}${this.counted === 10 ? '… twenty… thirty!' : '…'}`, 1800);
    }
    if (left > 0) return this.hidingIn() ? `Hiding ${this.hidingIn().where}. Keep still!` : `Hide! ${Math.ceil(left / 1000)}…`;
    this.phase = 'seek';
    this.until = this.now + SOLO.lanoSeekMs;
    this.target = null;
    this.look = 0;
    sfx.whistle();
    this.say('Coming, ready or not!');
    // still out in the open, right under his nose
    if (this.seesYou()) this.caught(null);
    return '';
  }

  /** Lano looks in the hiding spots one at a time; out in the open, he spots you. */
  lanoSeeking(dt, left) {
    const npc = this.lano, pos = npc.object.position;
    const hiding = this.hidingIn();
    if (this.seesYou()) { this.caught(null); return ''; }
    if (left <= 0) {
      this.walkStop();
      this.say(['I give up! Where were you?', 'Alright, you win. Where were you hiding?']);
      this.over(true, 'You win!', `${npc.name} couldn't find you`);
      return '';
    }
    if (!this.target) {
      this.target = nextSpot(this.play.hideouts, pos, this.checked, hiding);
      if (!this.target) { this.checked.clear(); return ''; }
      this.door = this.doorNear(this.target, pos);
      this.look = 0;
    }
    if (!this.look) {
      if (this.walk(this.door.x, this.door.z, dt, 3.6)) {
        this.look = 1.4; // a good look
        this.target.rustle(false);
      }
    } else {
      this.walkStop();
      npc.facing = Math.atan2(-(this.target.x - pos.x), -(this.target.z - pos.z));
      this.look -= dt;
      if (this.look <= 0) {
        const t = this.target;
        this.checked.add(t);
        this.target = null;
        this.look = 0;
        if (t === hiding) { this.caught(t); return ''; }
        if (Math.random() < 0.3) this.say(['Not in here…', 'Hmm.', 'Where are you?', 'I know you\'re somewhere!']);
      }
    }
    const d = Math.hypot(pos.x - this.player.position.x, pos.z - this.player.position.z);
    return hiding ? (d < 15 ? `${npc.name}'s close… keep still!` : `Hiding ${hiding.where}`) : `Hide! ${npc.name}'s looking. F to get in a den, behind logs or in the bushes`;
  }

  /** The hiding spot you're in, or null. */
  hidingIn() {
    return this.play.ride instanceof HideRide ? this.play.ride.item : null;
  }

  /** Lano can see you: you're not hiding, close, and no wall between you. */
  seesYou() {
    if (this.hidingIn()) return false;
    const a = this.lano.object.position, b = this.player.position;
    return Math.hypot(a.x - b.x, a.z - b.z) < LANO_SIGHT && !this.world.collision.crossesWall(a.x, a.z, b.x, b.z);
  }

  caught(spot) {
    this.walkStop();
    if (spot) this.play.leave(); // (out you come)
    this.say(spot ? [`Found you! ${spot.where[0].toUpperCase()}${spot.where.slice(1)}!`, 'Got you!'] : ['I can see you!', 'Found you!']);
    this.over(false, `${this.lano.name} found you`, spot ? `You were ${spot.where}` : 'You were out in the open');
  }

  /** F at a hiding spot while you seek. */
  search(item) {
    if (!this.searching) return;
    this.player.character.trigger?.('Use');
    if (item === this.lanoSpot) {
      this.revealLano();
      this.say(['Aw, you found me!', 'How did you know?!']);
      const took = SOLO.seekMs - Math.max(0, this.until - this.now);
      this.over(true, `Found ${this.lano.name}!`, `${item.where[0].toUpperCase()}${item.where.slice(1)}, in ${clock(took)}`);
      return;
    }
    sfx.rustle();
    this.hud.pop(`Nobody ${item.where}`, 'warn');
  }

  /** The play kit tells us when you crawl into a spot. */
  hid() {}

  /* ---------------------------------------------------------- Lano */

  say(line) {
    this.hud.say(this.lano.name, Array.isArray(line) ? line[Math.floor(Math.random() * line.length)] : line);
  }

  /** The spot's opening nearest (x, z). */
  doorNear(spot, from) {
    let best = spot.doors[0], bd = Infinity;
    for (const d of spot.doors) {
      const k = Math.hypot(d.x - from.x, d.z - from.z);
      if (k < bd) { bd = k; best = d; }
    }
    return best;
  }

  hideLano(spot) {
    const npc = this.lano, a = spot.anchor(0, {});
    spot.occ[0] = 'lano';
    npc.object.position.set(a.x, a.y, a.z);
    npc.facing = a.facing;
    npc.object.visible = false;
    npc.collider.disabled = true;
  }

  /** Out of his spot, standing at its opening. */
  revealLano() {
    const npc = this.lano, spot = this.lanoSpot;
    if (!spot) return;
    if (spot.occ[0] === 'lano') spot.occ[0] = null;
    const d = this.doorNear(spot, this.player.position);
    npc.object.position.set(d.x, this.world.heightAt(d.x, d.z), d.z);
    npc.object.visible = true;
    npc.collider.disabled = false;
    spot.rustle(true);
    this.lanoSpot = null;
  }

  /** One step towards (x, z) at `speed`; true once there. Hops over anything he's stuck behind. */
  walk(x, z, dt, speed) {
    const npc = this.lano, pos = npc.object.position, w = this.world;
    const dx = x - pos.x, dz = z - pos.z, d = Math.hypot(dx, dz);
    if (d < 0.4) { npc.driveSpeed = 0; this.stuck = 0; return true; }
    const step = Math.min(d, speed * dt);
    npc.collider.disabled = true;
    const r = w.collision.resolve(pos.x + (dx / d) * step, pos.z + (dz / d) * step, 0.35);
    npc.collider.disabled = !npc.object.visible;
    const moved = Math.hypot(r.x - pos.x, r.z - pos.z);
    this.stuck = moved < step * 0.3 ? (this.stuck || 0) + dt : 0;
    if (this.stuck > 1.2) {
      const f = w.collision.findFreeSpot(x, z, 0.35);
      pos.set(f.x, w.heightAt(f.x, f.z), f.z);
      this.stuck = 0;
      npc.driveSpeed = 0;
      return true;
    }
    pos.set(r.x, w.heightAt(r.x, r.z), r.z);
    npc.facing = Math.atan2(-dx, -dz);
    npc.driveSpeed = speed;
    return false;
  }

  walkStop() {
    this.lano.driveSpeed = 0;
  }

  /* ---------------------------------------------------------- the area */

  /** Player.bounds: once in The Bongs or Crowy you stay in, sliding along the edge. */
  keepIn(x, z) {
    const p = this.player.position, a = this.areas;
    if (!this.on || !a.length) return [x, z];
    if (nearAnyPoly(x, z, a) || !nearAnyPoly(p.x, p.z, a)) return [x, z];
    if (nearAnyPoly(x, p.z, a)) return [x, p.z];
    if (nearAnyPoly(p.x, z, a)) return [p.x, z];
    return [p.x, p.z];
  }

  /* ---------------------------------------------------------- ending */

  over(won, title, sub) {
    this.phase = 'over';
    this.until = this.now + 3500;
    this.blind.hidden = true;
    this.player.frozen = false;
    this.player.bounds = null;
    this.hud.banner(title, sub, won ? 'you' : 'cpu', 4500);
    if (won) sfx.win(); else sfx.pointLost();
    this.profile?.add('hideSeekGames');
    if (won) this.profile?.add('hideSeekWins');
    this.renderPanel(0);
  }

  /** Esc or K: stop now. */
  stop() {
    if (this.phase === 'pick') {
      this.card.hidden = true;
      this.player.frozen = false;
      this.phase = null;
      return;
    }
    if (this.on) this.hud.toast('You stopped hide and seek.');
    this.finish();
  }

  /** Everything back as it was; Lano wanders back to the cage. */
  finish() {
    if (this.lanoSpot) this.revealLano();
    const npc = this.lano;
    npc.object.visible = true;
    npc.collider.disabled = false;
    npc.driveSpeed = 0;
    if (this.hidingIn()) this.play.leave();
    this.card.hidden = true;
    this.blind.hidden = true;
    if (this.panel) this.panel.hidden = true;
    this.player.frozen = false;
    this.player.bounds = null;
    this.play.hideGame = null;
    this.phase = null;
    this.role = null;
    // he walks back to his spot by the cage
    this.play.buddy.state = 'home';
    npc.controlled = true;
  }

  renderPanel(left) {
    const p = this.panel;
    if (!p) return;
    p.hidden = false;
    const name = this.lano.name;
    let lines;
    if (this.phase === 'over') lines = ['Game over'];
    else if (this.role === 'seek') lines = [this.phase === 'count' ? `You're counting. ${name} is hiding…` : `Find ${name}! He's in a hiding spot nearby.`];
    else lines = [this.phase === 'count' ? `${name} is counting. Hide!` : this.hidingIn() ? `${name} is looking. Keep still…` : `${name} is looking. Get hidden!`];
    p.querySelector('.lg-name').textContent = 'Hide and seek';
    const html = lines.map((l) => `<div>${l}</div>`).join('');
    const box = p.querySelector('.lg-lines');
    if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html; }
    const c = p.querySelector('.lg-clock'), t = this.phase === 'over' ? '' : this.phase === 'count' ? `${Math.ceil(left / 1000)}` : clock(left + 999);
    if (c.textContent !== t) c.textContent = t;
  }
}
