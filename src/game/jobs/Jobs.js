import { formatMoney } from '../money.js';
import { sfx } from '../sfx.js';
import { Marker } from './Marker.js';
import { PaperRound } from './PaperRound.js';
import { Leaflets } from './Leaflets.js';
import { CarWash } from './CarWash.js';
import { streetDoors } from './doors.js';

/**
 * Jobs that pay (src/game/money.js). You ask the person behind a counter for one (Interiors.js
 * ask), do one at a time, and can pack it in from the panel or at the counter.
 * Online, everyone has their own.
 *
 * To add a job: write a class like PaperRound (they don't know about each other: what they share is
 * doors.js, the houses, and Marker.js, the light) and list it in `at` below, under the kind of room
 * you get it in ('shop', 'takeaway', 'pub'). It needs:
 *   offer(from)    { name, pay, brief }: its line when you ask for work (pay: the most it can earn,
 *                  pence) and what you're told about it before you say yes, or null if it can't be done
 *                  from here. from = the shop's door
 *   hint           what to do first, once you've said yes
 *   start(from)    Returns what they say, or null if it can't be done now
 *   update(dt, { p, running }) → true when it's finished (call jobs.done(title, earned, sub) first)
 *   target(p), use(target, p)   what V does from here, if anything; act, button: what that's called, in
 *                  the prompt and on a phone
 *   able, unable   whether you can do it as you are (on the right bike…), and the prompt if not
 *   status, stops, goal   the panel's [title, how far, clock], the places to show on the map, and the next one
 *   cheated(), end()
 *   kind, route    its name to the lobby server ('paper'…: server/jobs.js JOBS) and the stops it picked
 *                  ({ x, z }, in the order it picked them); it calls jobs.report({ a: 'do', i }) with a stop's
 *                  index in `route` as each is done, and jobs.report({ a: 'done', q }) at the end (q: 1 for the bonus)
 *
 * Online, the lobby server watches each job (report → onReport → Online.job) and only counts the money it saw
 * earned: what you earn on your own stays in your own game.
 */
export class Jobs {
  constructor({ world, scene, player, hud, money, minimap, vehicles, bikes }) {
    Object.assign(this, { world, scene, player, hud, money, vehicles, bikes });
    this.at = { shop: [new PaperRound(this), new CarWash(this)], takeaway: [new Leaflets(this)] };
    this.marker = new Marker(scene, world); // (on the job's `goal`)
    this.active = null;
    this.el = document.getElementById('job');
    this.el.querySelector('button').addEventListener('click', (e) => { e.currentTarget.blur(); this.quit(); });
    this.shown = '';
    this.onReport = null; // (msg) → the lobby, if you're in one (main.js)
    minimap?.addLayer((ctx, view) => this.drawMap(ctx, view));
  }

  /** What work there is at this counter: a job, or handing back the one you're on. */
  offers(kind, from) {
    return (this.at[kind] || []).flatMap((job) => this.offer(job, from));
  }

  offer(job, from) {
    if (this.active === job) return [{ job, name: `Pack in the ${job.name}`, brief: 'Had enough? You keep what you\'ve earned.', yes: 'Pack it in' }];
    const offer = job.offer(from);
    return offer ? [{ job, yes: 'I\'ll do it', ...offer }] : [];
  }

  /** You've said yes. Returns what they say. */
  take(job, from) {
    if (this.active === job) { this.quit(); return 'Right you are. Leave your stuff there, then.'; }
    if (this.active) return 'Finish the job you\'re on first.';
    const said = job.start(from);
    if (!said) return 'Nothing going right now, sorry.';
    this.active = job;
    this.report({ a: 'start', k: job.kind, from: [r2(from.x), r2(from.z)], at: job.route.map((s) => [r2(s.x), r2(s.z)]) });
    this.hud.toast(job.hint, 7000);
    return said;
  }

  quit() {
    if (!this.active) return;
    this.active.end();
    this.active = null;
    this.report({ a: 'end' });
    this.hud.toast('Job packed in. You keep what you\'ve earned.');
  }

  /**
   * Every stop a job could have here: the front doors and the parked cars, to the nearest 10 cm, as flat
   * [x, z, x, z…] lists. The lobby server keeps a copy (shared/jobSpots.json, written by tools/perf/jobspots.mjs)
   * and only pays for stops on it.
   */
  spots() {
    const { world, vehicles } = this, b = world.bounds, r = (v) => Math.round(v * 10) / 10;
    const inside = (s) => s.x > b.minX + 10 && s.x < b.maxX - 10 && s.z > b.minZ + 10 && s.z < b.maxZ - 10; // (CarWash.round)
    return {
      v: 1,
      doors: streetDoors(world).flatMap((d) => [r(d.x), r(d.z)]),
      cars: vehicles.slots.filter(inside).flatMap((s) => [r(s.x), r(s.z)]),
    };
  }

  /** Tells the lobby server how the job's going (server/jobs.js), if you're in a lobby. */
  report(msg) {
    this.onReport?.(msg);
  }

  done(title, earned, sub) {
    sfx.win();
    this.hud.banner(`${title} ${formatMoney(earned)}`, sub, 'you', 3500);
  }

  /**
   * ready: out and about with nothing else on. Returns { prompt, can, used, button }: the prompt,
   * whether V would do something, whether it just did, and what a phone's button calls it.
   */
  update(dt, { ready, paused, vPressed }) {
    const job = this.active, out = { prompt: '', can: false, used: false };
    if (job) {
      const p = this.player.position, to = ready ? job.target(p) : null;
      if (to && !job.able) out.prompt = job.unable;
      else if (to) {
        out.can = true;
        out.prompt = `V ${job.act}`;
        if (vPressed) {
          out.used = true;
          job.use(to, p);
        }
      }
      if (!paused && job.update(dt, { p, running: ready })) { job.end(); this.active = null; }
    }
    out.button = this.active?.button;
    this.marker.show(this.active?.goal);
    this.draw(!paused && this.active);
    return out;
  }

  draw(job) {
    const text = job ? job.status.join('|') : '';
    if (text === this.shown) return;
    this.shown = text;
    this.el.hidden = !job;
    if (job) job.status.forEach((s, i) => { this.el.children[i].textContent = s; });
  }

  drawMap(ctx, view) {
    const job = this.active;
    if (!job) return;
    const { goal } = job;
    for (const d of [...job.stops.filter((s) => s !== goal), ...(goal ? [goal] : [])]) {
      const next = d === goal, R = (next ? 6 : 4) * view.dpr;
      let [x, y] = view.at(d.x, d.z);
      const far = Math.hypot(x, y), edge = view.radius - R - 4;
      if (!view.big && far > edge) {
        if (!next) continue;
        x *= edge / far; y *= edge / far; // (the next one's kept on the rim, to ride towards)
      }
      ctx.beginPath();
      ctx.arc(x, y, R, 0, Math.PI * 2);
      ctx.fillStyle = next ? '#ff9d2e' : '#ffd9a8';
      ctx.fill();
      ctx.lineWidth = 2 * view.dpr;
      ctx.strokeStyle = '#3a2000';
      ctx.stroke();
    }
  }
}

const r2 = (v) => Math.round(v * 100) / 100;
