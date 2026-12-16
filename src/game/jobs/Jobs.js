import { formatMoney } from '../money.js';
import { sfx } from '../sfx.js';
import { PaperRound } from './PaperRound.js';

/**
 * Jobs that pay (src/game/money.js). You ask the person behind a counter for one (Interiors.js
 * ask), do one at a time, and can pack it in from the panel or at the counter.
 * Online, everyone has their own.
 *
 * To add a job: write a class like PaperRound and list it in `at` below, under the kind of room
 * you get it in ('shop', 'takeaway', 'pub'). It needs:
 *   offer(from)    { name, pay, brief }: its line when you ask for work (pay: the most it can earn,
 *                  pence) and what you're told about it before you say yes, or null if it can't be done
 *                  from here. from = the shop's door
 *   hint           what to do first, once you've said yes
 *   start(from)    Returns what they say, or null if it can't be done now
 *   update(dt, { p, running }) → true when it's finished (call jobs.done(title, earned, sub) first)
 *   target(p), throwTo(target, p)   what V does from here, if anything
 *   able, unable   whether you can do it as you are (on the right bike…), and the prompt if not
 *   status, stops, goal   the panel's [title, how far, clock], the places to show on the map, and the next one
 *   cheated(), end()
 */
export class Jobs {
  constructor({ world, scene, player, hud, money, minimap, vehicles, bikes }) {
    Object.assign(this, { world, scene, player, hud, money, vehicles, bikes });
    const paper = new PaperRound(this);
    this.at = { shop: paper };
    this.active = null;
    this.el = document.getElementById('job');
    this.el.querySelector('button').addEventListener('click', (e) => { e.currentTarget.blur(); this.quit(); });
    this.shown = '';
    minimap?.addLayer((ctx, view) => this.drawMap(ctx, view));
  }

  /** What work there is at this counter: a job, or handing back the one you're on. */
  offers(kind, from) {
    const job = this.at[kind];
    if (!job) return [];
    if (this.active === job) return [{ job, name: `Pack in the ${job.name}`, brief: 'Had enough? You keep what you\'ve earned.', yes: 'Pack it in' }];
    const offer = job.offer(from);
    return offer ? [{ job, yes: 'I\'ll do it', ...offer }] : [];
  }

  /** You've said yes. Returns what they say. */
  take(job, from) {
    if (this.active === job) { this.quit(); return 'Right you are. Leave the bag there, then.'; }
    if (this.active) return 'Finish the job you\'re on first.';
    const said = job.start(from);
    if (!said) return 'No rounds going right now, sorry.';
    this.active = job;
    this.hud.toast(job.hint, 7000);
    return said;
  }

  quit() {
    if (!this.active) return;
    this.active.end();
    this.active = null;
    this.hud.toast('Job packed in. You keep what you\'ve earned.');
  }

  done(title, earned, sub) {
    sfx.win();
    this.hud.banner(`${title} ${formatMoney(earned)}`, sub, 'you', 3500);
  }

  /**
   * ready: out and about with nothing else on. Returns { prompt, can, used }: the prompt, whether V
   * would do something, and whether it just did.
   */
  update(dt, { ready, paused, vPressed }) {
    const job = this.active, out = { prompt: '', can: false, used: false };
    if (job) {
      const p = this.player.position, to = ready ? job.target(p) : null;
      if (to && !job.able) out.prompt = job.unable;
      else if (to) {
        out.can = true;
        out.prompt = 'V throw the paper';
        if (vPressed) {
          out.used = true;
          job.throwTo(to, p);
        }
      }
      if (!paused && job.update(dt, { p, running: ready })) { job.end(); this.active = null; }
    }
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
