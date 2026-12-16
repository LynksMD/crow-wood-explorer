import { NavGrid } from '../story/nav.js';
import { WANTED } from './settings.js';
import { Trouble, chaseRules } from './wantedRules.js';

const CHASE_SHOUTS = ['Oi! Stop right there!', 'Stop! PCSO!', 'You! Stay where you are!', 'We\'ve had calls about you!'];
const CAUGHT_LINES = ['Name and address, please. We\'ve had a lot of calls about you.', 'That\'s enough of that. Go home.'];
const REGRID = 60; // m from the middle of the officers' map of the streets before it's worked out again

/**
 * The wanted system: enough crimes (settings.js says which, and how many) and the PCSOs come for you.
 * Get out of their sight, or far enough away, and you've lost them; caught, they have a word and let
 * you go. Either way you start again from nothing.
 *
 * The officers are the pavilion's (src/game/story/Pcso.js): this sends them, with the star's own
 * numbers, and works without Story Mode. A mission can use it too:
 *   wanted.set(2)     two stars, now        wanted.set(0)   let off
 *   wanted.stars      how many you've got   wanted.onEnd = (how) => …   'escaped' | 'caught'
 */
export class Wanted {
  constructor({ world, player, hud, vehicles, life, pcsos, money }) {
    Object.assign(this, { world, player, hud, vehicles, pcsos, money });
    this.trouble = new Trouble();
    this.counting = false; // do crimes count where you are now?
    this.onEnd = null;
    vehicles.onCrime = (kind) => this.crime(kind);
    life.onRunOver = () => this.crime('runOver');
    life.onFloored = () => this.crime('punch');
  }

  get stars() {
    return this.trouble.stars;
  }

  crime(kind) {
    if (this.counting && this.trouble.crime(kind)) this.send();
  }

  set(stars) {
    const was = this.stars;
    this.trouble.set(stars);
    if (this.stars) this.send();
    else if (was) this.pcsos.reset();
  }

  /** The PCSOs are on their way (or, if they're already here, there's more of them and they're keener). */
  send() {
    const { x, z } = this.vehicles.here || this.player.position;
    this.grid(x, z);
    this.pcsos.send(x, z, { nav: this.nav, rules: chaseRules(this.stars), chase: CHASE_SHOUTS, caught: CAUGHT_LINES, badge: '★'.repeat(this.stars), hold: WANTED.CAUGHT_HOLD });
  }

  grid(x, z) {
    this.mid = { x, z };
    this.nav = new NavGrid(this.world.collision, x, z, { half: 90 });
  }

  /** Before pcsos.update. mode: 'freeroam' | 'story' | 'online'. */
  update(dt, { mode, online }) {
    this.counting = WANTED.ON && (mode !== 'story' || WANTED.IN_STORY) && (!online || WANTED.ONLINE);
    this.trouble.update(dt);
    if (this.stars) {
      const { x, z } = this.vehicles.here || this.player.position;
      if (Math.hypot(x - this.mid.x, z - this.mid.z) > REGRID) { this.grid(x, z); if (this.pcsos.away) this.pcsos.away.nav = this.nav; }
    }
  }

  /** Can they get hold of you as you are? (Not at speed, in a car or on a bike.) How close they've got to be. */
  get reach() {
    const v = this.vehicles.driving || this.vehicles.riding?.v;
    if (!v) return undefined;
    return Math.hypot(v.state.vx, v.state.vz) > WANTED.DRIVE_OFF ? 0 : WANTED.REACH_IN;
  }

  /** After pcsos.update, with what happened. */
  after(events) {
    if (!this.stars) return;
    const { x, z } = this.vehicles.here || this.player.position;
    let how = events.find((e) => e.type === 'escaped' || e.type === 'caught')?.type;
    // (they come from further off than `away`, so it only counts once they've set eyes on you)
    const { officers } = this.pcsos.sim, { away } = WANTED.STARS[this.stars - 1];
    if (!how && officers.some((o) => o.sawYou) && officers.every((o) => Math.hypot(o.x - x, o.z - z) > away)) {
      this.pcsos.giveUp();
      how = 'escaped';
    }
    if (!how) return;
    if (how === 'caught') {
      this.vehicles.exit(true);
      if (WANTED.FINE) this.money.spend(Math.min(WANTED.FINE, this.money.balance));
    }
    this.trouble.clear();
    this.onEnd?.(how);
  }
}
