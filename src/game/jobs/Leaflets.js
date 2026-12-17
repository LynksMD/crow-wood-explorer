import { LEAFLETS, leafletPay } from './leafletRules.js';
import { bonusTime, inReach, pickRound, streetDoors } from './doors.js';
import { sfx } from '../sfx.js';

/**
 * Leaflets for the chippy: a stack of menus from Bev and a street of letterboxes. The catch is the
 * walking: it's on foot, right up to every front door. Any order will do; the light's on the nearest.
 */
export class Leaflets {
  constructor(jobs) {
    this.jobs = jobs;
    this.name = 'leaflets';
    this.kind = 'leaflets';
    this.route = [];
    this.hint = 'Walk up to the door with the orange light, then V posts a menu through it';
    this.unable = 'Leaflets: on foot only';
    this.act = 'post a menu';
    this.doors = null; // (worked out the first time)
    this.button = 'Post';
    this.end();
  }

  /** What Bev tells you about it (null: not at this chippy). */
  offer(from) {
    return this.round(from) && {
      name: 'Post some leaflets', pay: leafletPay(),
      brief: `I've got ${LEAFLETS.houses} menus want posting, love. ${LEAFLETS.perLeaflet}p each, and ${LEAFLETS.bonus}p on top if you're quick. You'll have to walk it, mind: right up to every door and through the letterbox. No bikes, no cars, and no dumping them in a bin.`,
    };
  }

  round(from) {
    this.doors ||= streetDoors(this.jobs.world).filter((d) => this.clearPath(d));
    return pickRound(this.doors, from, LEAFLETS);
  }

  /** Can you walk straight up to it from the street? (A few are fenced in.) */
  clearPath(d) {
    const col = this.jobs.world.collision;
    for (let m = 0.6; m < LEAFLETS.path; m += 0.5) if (!col.isFree(d.x + d.nx * m, d.z + d.nz * m, 0.32)) return false;
    return !col.crossesWall(d.x + d.nx * 0.5, d.z + d.nz * 0.5, d.x + d.nx * LEAFLETS.path, d.z + d.nz * LEAFLETS.path);
  }

  /** from: the chippy's door. Returns what Bev says, or null if there are no houses to go to. */
  start(from) {
    const round = this.round(from);
    if (!round) return null;
    this.left = round;
    this.route = round;
    this.total = round.length;
    this.earned = 0;
    this.t = 0;
    this.time = bonusTime(round, from, LEAFLETS);
    this.goal = round[0];
    return 'Ta, love. Here\'s your stack. Shut the gates after you.';
  }

  end() {
    this.left = [];
    this.goal = null;
  }

  /** On your own two feet. */
  get able() {
    return !this.jobs.vehicles.active;
  }

  /** You've travelled on the map: no bonus for that. */
  cheated() {
    this.time = 0;
  }

  target(p) {
    return inReach(this.left, p.x, p.z, this.able ? LEAFLETS.reach : LEAFLETS.notice);
  }

  use(door) {
    const { hud, money, player } = this.jobs;
    this.left = this.left.filter((d) => d !== door);
    this.jobs.report({ a: 'do', i: this.route.indexOf(door) });
    player.character?.trigger?.('Use');
    sfx.ui('confirm');
    money.earn(LEAFLETS.perLeaflet);
    this.earned += LEAFLETS.perLeaflet;
    if (this.left.length) hud.pop(`+${LEAFLETS.perLeaflet}p`);
  }

  /** Returns true when they're all posted. running: false with a menu open, indoors… (the clock stops). */
  update(dt, { p, running }) {
    if (!this.left.length) {
      const quick = this.t <= this.time;
      if (quick) { this.jobs.money.earn(LEAFLETS.bonus); this.earned += LEAFLETS.bonus; }
      this.jobs.report({ a: 'done', q: quick ? 1 : 0 });
      this.jobs.done('All posted!', this.earned, quick ? 'Nice and quick: bonus included' : 'No bonus this time, but they\'re all out');
      return true;
    }
    if (running) this.t += dt;
    let bd = Infinity;
    const was = this.goal;
    for (const d of this.left) { const r = Math.hypot(d.x - p.x, d.z - p.z) + (d === was ? -3 : 0); if (r < bd) { bd = r; this.goal = d; } }
    return false;
  }

  /** For the panel: [title, how far, the clock]. */
  get status() {
    const s = Math.max(0, Math.ceil(this.time - this.t));
    return ['Leaflets', `${this.total - this.left.length}/${this.total}`, s ? `Bonus ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : 'No bonus'];
  }

  get stops() {
    return this.left;
  }
}
