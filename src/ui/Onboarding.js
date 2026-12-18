import { Item } from '../game/playground/equipment.js';
import { sfx } from '../game/sfx.js';

/**
 * The first five minutes. A new player gets:
 *  - coach hints (bottom-left): one control at a time, only when it's useful, and never again
 *    once it's been used (walk/look → sprint on a long walk → M for the map → H for the rest).
 *    What you're on or next to already has its own prompt (F sit on the swing, W higher…).
 *  - points of interest on the minimap and the full map: Lano, the cage, the swings, the
 *    skate ramp, the kick wall, the pavilion. Places you've been to are dimmed; the current
 *    goal pulses, and sits on the rim of the minimap pointing the way when it's off the edge.
 *  - Lano: the first goal is to go and say hiya. He comes over, turns to point out a few
 *    things to do, and they become "Lano's list" (top-left): skate the ramp, the swings,
 *    Once Bounce, ask him along. Each one ticks off as you do it; the nearest one left is the goal.
 *
 * At night Lano's at home (src/game/DayNight.js): the guide says to say hiya in the morning, and
 * the things on his list that need him wait till then.
 *
 * Saved in localStorage (explorer.onboarding), so it happens once. The help panel can run it again.
 */
const KEY = 'explorer.onboarding';
const MEET_DIST = 10; // m: Lano spots you and comes over
const NEW_STATE = () => ({ v: 1, learned: {}, met: false, tasks: {}, done: false, visited: {} });

export class Onboarding {
  constructor({ world, projection, config, player, follow, input, hud, minimap, football, play, lano, isOnline, isTouch }) {
    Object.assign(this, { world, projection, config, player, follow, input, hud, minimap, football, play, lano, isOnline, isTouch });
    this.state = load();
    if (!lano) this.state.met = true; // nobody to meet: straight to the list
    this.firstVisit = !this.state.met && !this.state.done;
    this.active = false; // started playing
    this.suspended = false; // in Story Mode: no guide, no hints
    this.night = null; // DayNight (main.js sets it): Lano's at home at night
    this.intro = null; // Lano's first chat: { step, t, … }
    this.target = null; // POI the guide is pointing at
    this.pinned = null; // a list item the player clicked (overrides the nearest one)
    this.coach = null; // { id, t, doneT }
    this.t = 0;
    this.walked = 0;
    this.turned = 0; // radians the camera has been turned through
    this.lastPos = null;
    this.movingFor = 0;
    this.sprintFor = 0;
    this.listShownAt = 0;
    this.tick = 0;
    this.flash = new Map(); // poi id → time it was pointed out (it pulses on the maps)

    this.pois = buildPois(this);
    this.$guide = document.getElementById('guide');
    this.$coach = document.getElementById('coach');
    this.$guide.addEventListener('click', (e) => {
      const skip = e.target.closest('[data-skip]');
      if (skip) return this.skip();
      const li = e.target.closest('[data-task]');
      if (li) { this.pinned = this.pinned === li.dataset.task ? null : li.dataset.task; this.tick = 0; }
    });
    minimap.addLayer((ctx, view) => this.drawPois(ctx, view));
  }

  /* ------------------------------------------------------------ lifecycle */

  /** The player has left the menu and is in the park (called every time; the first time starts it). */
  start() {
    if (this.active) return;
    this.active = true;
    if (this.firstVisit && this.lano && this.lanoGone) {
      this.hud.toast(`Welcome to ${this.config.name}! It's night, so Lano's gone home: he'll be by the playground in the morning.`, 5000);
    } else if (this.firstVisit && this.lano) {
      // face Lano, so the first thing you see is who to go and talk to
      const p = this.player.position, l = this.lano.object.position;
      this.player.teleport(p.x, p.z, Math.atan2(-(l.x - p.x), -(l.z - p.z)));
      this.follow.reset(this.player);
      this.hud.toast(`Welcome to ${this.config.name}! Lano's waiting for you by the playground.`, 4500);
    } else {
      this.hud.toast(`Welcome back to ${this.config.name}! H for all the controls.`, 3500);
    }
    this.render(true);
  }

  /** Start again from the top (the help panel's button). */
  replay() {
    this.state = NEW_STATE();
    save(this.state);
    this.firstVisit = true;
    this.intro = null;
    this.pinned = null;
    this.walked = 0;
    if (this.lano && !this.play.buddy.following && !this.football.inMatch) this.lano.goHome?.();
    this.hud.toast(this.lanoGone ? 'Lano\'s gone home for the night: say hiya to him in the morning.' : 'Go and find Lano again: he\'s marked on your map.', 3500);
    this.render(true);
  }

  skip() {
    this.endIntro(false);
    Object.assign(this.state, { met: true, done: true });
    for (const id of ['move', 'sprint', 'map', 'help']) this.state.learned[id] = true;
    save(this.state);
    this.setCoach(null);
    this.render(true);
    this.hud.toast('Guide off. H shows every control; it can be run again from there.', 4000);
  }

  /** Lano's at home for the night (DayNight: from dusk till morning). */
  get lanoGone() {
    return !!this.night?.active;
  }

  /** Things on his list that need him there. */
  needsLano(task) {
    return task.id === 'buddy' || (task.id === 'bounce' && !this.isOnline());
  }

  get listActive() {
    return this.state.met && !this.state.done;
  }

  /* ------------------------------------------------------------ every frame */

  /**
   * ctx: { dt, paused (menu open), busy (driving, in a match…), fPressed }
   * Returns a prompt to show (during Lano's intro) or ''.
   */
  update(dt, { paused, busy, fPressed }) {
    if (!this.active) return '';
    this.t += dt;
    const p = this.player.position;
    // (Story Mode: its mission panel takes the guide's place; suspended is set by main.js)
    if (paused || this.suspended) { if (this.coach) this.setCoach(null); this.$guide.hidden = true; return ''; }

    // how much the player has walked (move hint) and kept walking (sprint hint)
    if (this.lastPos) {
      const d = Math.hypot(p.x - this.lastPos.x, p.z - this.lastPos.z);
      if (d < 3) this.walked += d; // (not a teleport)
      this.movingFor = d / Math.max(dt, 1e-3) > 1 ? this.movingFor + dt : 0;
    }
    this.lastPos = { x: p.x, z: p.z };
    this.sprintFor = this.player.sprinting ? this.sprintFor + dt : 0;
    if (this.lastYaw !== undefined) this.turned += Math.abs(angleDiff(this.follow.yaw, this.lastYaw));
    this.lastYaw = this.follow.yaw;

    // places you've been to
    for (const poi of this.pois) {
      if (poi.live || this.state.visited[poi.id]) continue;
      if (Math.hypot(poi.x - p.x, poi.z - p.z) < poi.r) { this.state.visited[poi.id] = true; save(this.state); }
    }

    let prompt = '';
    // asked Lano along (L) before he'd had the chance to say hello: you've met
    if (!this.state.met && !this.intro && this.play.buddy.following) {
      this.state.met = true;
      save(this.state);
      this.listShownAt = this.t;
      this.render(true);
    }
    // it got dark while he was saying hello: he's off home
    if (this.intro && this.lanoGone) {
      this.endIntro(false);
      this.hud.toast('It\'s getting dark: Lano\'s off home. Say hiya to him in the morning.', 4000);
    }
    if (this.firstVisit && !this.state.met && this.lano && !busy && !this.lanoGone) {
      if (!this.intro && this.lano.object.position.distanceTo(p) < MEET_DIST && !this.play.riding) this.beginIntro();
    }
    if (this.intro) prompt = this.updateIntro(dt, fPressed, busy);
    if (this.listActive) this.checkTasks();
    this.updateCoach(dt, busy);

    this.tick -= dt;
    if (this.tick <= 0) { this.tick = 0.25; this.render(); }
    return prompt;
  }

  /** The goal marker floating over the target, for Hud.updateLabels. */
  labels() {
    const poi = this.target;
    if (!poi || this.intro) return [];
    const p = this.player.position;
    const d = Math.hypot(poi.x - p.x, poi.z - p.z);
    if (d < 4 || d > 70) return [];
    const y = poi.live ? poi.live().y + 3.5 : this.world.heightAt(poi.x, poi.z) + (poi.y ?? 4);
    this._label ||= { id: 'goal', kind: 'goal', text: '▼', position: new this.player.position.constructor(), maxDist: 90 };
    this._label.position.set(poi.x, y, poi.z);
    return [this._label];
  }

  /* ------------------------------------------------------------ Lano's first chat */

  beginIntro() {
    const lano = this.lano;
    if (this.play.buddy.following || this.football.inMatch) return;
    lano.controlled = true;
    lano.driveSpeed = 0;
    const lines = introLines(this);
    this.intro = { step: -1, t: 0, lines, approach: true };
    this.setCoach(null);
    sfx.bonus?.();
  }

  updateIntro(dt, fPressed, busy) {
    const it = this.intro, lano = this.lano, p = this.player.position, l = lano.object.position;
    const d = Math.hypot(p.x - l.x, p.z - l.z);
    // wandered off, got in a car, or a match took him: skip to the list
    if (busy || d > 22 || this.play.buddy.following || this.football.inMatch) { this.endIntro(true); return ''; }
    it.t += dt;
    if (it.approach) {
      // he jogs over to you first
      const dx = l.x - p.x, dz = l.z - p.z, dd = Math.hypot(dx, dz) || 1;
      const there = d < 2.6 || this.play.buddy.walkTo(p.x + (dx / dd) * 2.2, p.z + (dz / dd) * 2.2, dt, 0.4);
      if (!there && it.t < 6) return '';
      it.approach = false;
      lano.driveSpeed = 0;
      this.next();
      return '';
    }
    const line = it.lines[it.step];
    // face what he's talking about, or you
    const look = line.poi ? this.poi(line.poi) : null;
    const tx = look ? look.x : p.x, tz = look ? look.z : p.z;
    lano.facing = turnTowards(lano.facing, Math.atan2(-(tx - l.x), -(tz - l.z)), dt * 6);
    if (fPressed && it.t > 0.4) this.next();
    else if (it.t > line.ms / 1000) this.next();
    if (!this.intro) return '';
    return this.isTouch() ? 'Tap Next to carry on' : 'F carry on';
  }

  next() {
    const it = this.intro;
    it.step++;
    it.t = 0;
    const line = it.lines[it.step];
    if (!line) { this.endIntro(true); return; }
    this.hud.say(this.lano.name, line.text, line.ms + 600);
    if (line.poi) { this.flash.set(line.poi, this.t); this.target = this.poi(line.poi); }
  }

  endIntro(met) {
    if (!this.intro) return;
    this.intro = null;
    const lano = this.lano;
    if (!this.play.buddy.following && !this.football.inMatch) {
      lano.controlled = false;
      lano.driveSpeed = 0;
      lano.wait = 4; // stays chatting a moment before wandering back
    }
    if (met) {
      this.state.met = true;
      save(this.state);
      this.listShownAt = this.t;
      this.hud.toast('Lano\'s list: his ideas are pinned on your map.', 3500);
      this.render(true);
    }
  }

  /* ------------------------------------------------------------ Lano's list */

  tasks() {
    const online = this.isOnline();
    const k = (keys, touch) => (this.isTouch() ? touch : keys);
    return [
      { id: 'swing', poi: 'swings', text: 'Go on the swings', how: k('<kbd>F</kbd> to sit, <kbd>W</kbd> to swing', 'Sit, then push the stick up') },
      { id: 'skate', poi: 'skate', text: 'Skate the mini ramp', how: k('<kbd>F</kbd> on the board, <kbd>Space</kbd> ollie', 'Ride, then Jump to ollie') },
      online
        ? { id: 'bounce', poi: 'cage', text: 'Kick the ball about in the cage', how: k('<kbd>F</kbd> next to the ball', 'Kick next to the ball') }
        : { id: 'bounce', poi: 'cage', text: 'Beat Lano at Once Bounce', how: k('<kbd>B</kbd> in the cage', 'Once Bounce in the cage') },
      { id: 'buddy', poi: 'lano', text: 'Ask Lano to come and play', how: k('<kbd>L</kbd> near him', 'Lano button near him') },
    ];
  }

  checkTasks() {
    const t = this.state.tasks;
    const type = rideType(this.play.ride);
    const tick = (id, why) => {
      if (t[id]) return;
      t[id] = true;
      save(this.state);
      this.pinned = this.pinned === id ? null : this.pinned;
      const left = this.tasks().filter((x) => !t[x.id]).length;
      this.hud.banner(left ? 'Ticked off!' : 'Lano\'s list: all done!', left ? `${why} · ${left} to go` : 'You know your way round now. H has every control.', 'you', 2600);
      sfx.bonus?.();
      if (!left) {
        this.state.done = true;
        save(this.state);
        if (this.lano?.object.position.distanceTo(this.player.position) < 25) this.hud.say(this.lano.name, 'Told you it was a good park. See you in the cage!', 4000);
      }
      this.render(true);
    };
    if (type === 'swing') tick('swing', 'On the swings');
    if (type === 'skateboard') tick('skate', 'Skating the mini ramp');
    if (this.football.inMatch) tick('bounce', 'Once Bounce with Lano');
    else if (this.isOnline() && this.football.nearCage(this.player.position, 0) && this.football.canReach(this.player.position) && this.input.wasPressed('KeyF')) tick('bounce', 'A kickabout in the cage');
    if (this.play.buddy.following) tick('buddy', 'Lano\'s with you');
  }

  /** The point of interest the guide points at now. */
  pickTarget() {
    if (!this.firstVisit && !this.listActive) return null;
    if (!this.state.met) return this.lanoGone ? null : this.poi('lano');
    if (!this.listActive) return null;
    const left = this.tasks().filter((x) => !this.state.tasks[x.id] && !(this.lanoGone && this.needsLano(x)));
    const pinned = left.find((x) => x.id === this.pinned);
    if (pinned) return this.poi(pinned.poi);
    const p = this.player.position;
    let best = null, bd = Infinity;
    for (const task of left) {
      const poi = this.poi(task.poi);
      if (!poi) continue;
      const d = Math.hypot(poi.x - p.x, poi.z - p.z);
      if (d < bd) { bd = d; best = poi; }
    }
    return best;
  }

  /* ------------------------------------------------------------ coach hints */

  hints() {
    const touch = this.isTouch();
    const L = this.state.learned;
    return [
      {
        id: 'move', when: () => true, done: () => this.walked > 8 && this.camTurned(),
        text: touch ? 'Left thumb to walk · drag with your right thumb to look around' : '<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> walk · drag the mouse to look around',
      },
      {
        id: 'sprint', when: () => L.move && this.movingFor > 2.5 && this.target && this.distTo(this.target) > 30, done: () => this.sprintFor > 0.8,
        text: touch ? 'Push the stick right to the edge to sprint' : 'Hold <kbd>Shift</kbd> to sprint · the bar by your name is your stamina',
      },
      {
        id: 'map', when: () => this.state.met && !this.intro && this.t - this.listShownAt > 4, done: () => this.minimap.open, timeout: 14,
        text: touch ? 'Tap the minimap for the full map · tap a spot to travel there' : '<kbd>M</kbd> full map · Lano\'s places are pinned on it, click one to travel',
      },
      {
        id: 'help', when: () => this.state.met && L.map && !this.intro && this.t - this.listShownAt > 45, done: () => document.getElementById('help')?.classList.contains('open'), timeout: 12,
        text: touch ? 'Tap <b>?</b> for every control' : '<kbd>H</kbd> shows every control · <kbd>C</kbd> changes character',
      },
    ];
  }

  updateCoach(dt, busy) {
    const L = this.state.learned;
    // anything already done counts as learned, even if its hint never showed
    for (const h of this.hints()) if (!L[h.id] && h.done()) { L[h.id] = true; save(this.state); }
    const c = this.coach;
    if (c) {
      c.t += dt;
      const h = this.hints().find((x) => x.id === c.id);
      if (L[c.id] && !c.doneT) { c.doneT = c.t; this.$coach.classList.add('done'); }
      if ((c.doneT && c.t - c.doneT > 1.1) || busy || this.intro) return this.setCoach(null);
      if (h?.timeout && c.t > h.timeout) { L[c.id] = true; save(this.state); return this.setCoach(null); }
      return;
    }
    if (busy || this.intro || this.play.riding || !(this.firstVisit || this.listActive)) return;
    const h = this.hints().find((x) => !L[x.id] && x.when());
    if (h) this.setCoach(h);
  }

  setCoach(h) {
    const el = this.$coach;
    this.coach = h ? { id: h.id, t: 0, doneT: 0 } : null;
    el.classList.remove('done');
    if (h) el.innerHTML = `<span class="coach-tick">✓</span><span class="coach-text">${h.text}</span>`;
    el.classList.toggle('show', !!h);
  }

  camTurned() {
    return this.turned > 0.8 || this.walked > 40;
  }

  /* ------------------------------------------------------------ points of interest */

  poi(id) {
    const poi = this.pois.find((x) => x.id === id);
    if (poi?.live) { const v = poi.live(); poi.x = v.x; poi.z = v.z; }
    return poi;
  }

  distTo(poi) {
    const p = this.player.position;
    return Math.hypot(poi.x - p.x, poi.z - p.z);
  }

  drawPois(ctx, view) {
    const target = this.target, now = this.t;
    const placed = []; // big map: label boxes already drawn
    // the goal last, so it's on top
    for (const poi of [...this.pois].sort((a, b) => (a === target) - (b === target))) {
      if (poi.live) this.poi(poi.id);
      const isTarget = poi === target;
      if (poi.id === 'lano' && !isTarget && !view.big && !this.listActive && this.state.met) continue; // he has a name tag; only pin him while he matters
      let [x, y] = view.at(poi.x, poi.z);
      const r = (view.big ? 7 : 8) * view.dpr;
      const out = Math.hypot(x, y) > view.radius - r - 3;
      if (out) {
        if (!isTarget) continue;
        // pinned to the rim, pointing the way
        const a = Math.atan2(y, x), R = view.radius - r - 4;
        x = Math.cos(a) * R; y = Math.sin(a) * R;
      }
      const flashAge = now - (this.flash.get(poi.id) ?? -99);
      const pulse = isTarget || flashAge < 4 ? 0.5 + 0.5 * Math.sin(now * 6) : 0;
      ctx.save();
      ctx.translate(x, y);
      view.upright(ctx);
      ctx.globalAlpha = this.state.visited[poi.id] && !isTarget ? 0.55 : 1;
      if (pulse) {
        ctx.beginPath();
        ctx.arc(0, 0, r * (1.35 + pulse * 0.45), 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255, 213, 74, ${0.9 - pulse * 0.5})`;
        ctx.lineWidth = 2.5 * view.dpr;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = poi.color;
      ctx.fill();
      ctx.lineWidth = 2 * view.dpr;
      ctx.strokeStyle = isTarget ? '#ffd54a' : '#ffffff';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#ffffff';
      drawIcon(ctx, poi.icon, r * 0.62, view.dpr);
      ctx.restore();
      if (view.big) placed.push({ poi, x, y, r, isTarget });
    }
    if (!view.big) return;
    // labels beside the icons: below, above, right or left, whichever doesn't overlap (the goal first)
    const d = view.dpr, h = 13 * d, boxes = placed.map(({ x, y, r }) => [x - r, y - r, x + r, y + r]);
    ctx.font = `700 ${11 * d}px system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3 * d;
    for (const { poi, x, y, r, isTarget } of placed.reverse()) {
      const w = ctx.measureText(poi.name).width;
      const tries = [[x - w / 2, y + r + 3 * d], [x - w / 2, y - r - 3 * d - h], [x + r + 4 * d, y - h / 2], [x - r - 4 * d - w, y - h / 2]];
      for (const [lx, ly] of tries) {
        const b = [lx - 2 * d, ly, lx + w + 2 * d, ly + h];
        if (boxes.some((q) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1])) continue;
        boxes.push(b);
        ctx.textAlign = 'left';
        ctx.strokeStyle = 'rgba(20,26,22,0.85)';
        ctx.strokeText(poi.name, lx, ly + h / 2);
        ctx.fillStyle = isTarget ? '#ffd54a' : '#ffffff';
        ctx.fillText(poi.name, lx, ly + h / 2);
        break;
      }
    }
  }

  /* ------------------------------------------------------------ the guide panel */

  render(force = false) {
    const el = this.$guide;
    const show = this.active && (this.firstVisit || this.listActive) && !(this.state.done && this.state.met);
    this.target = show ? (this.intro ? this.target : this.pickTarget()) : null;
    el.hidden = !show;
    if (!show) return;
    // stack under the place panel (and the lobby panel, or the narrow-screen character bar)
    let top = 0;
    for (const id of ['place', 'lobby', 'character']) {
      const e = document.getElementById(id);
      // (offsetParent is always null for position:fixed panels, so test for a box instead)
      if (!e || e.hidden || !e.getClientRects().length) continue;
      const b = e.getBoundingClientRect();
      if (b.top < window.innerHeight * 0.45 && b.bottom > top) top = b.bottom;
    }
    const topPx = `${Math.round(top + 8)}px`;
    if (el.style.top !== topPx) el.style.top = topPx;

    const where = this.target ? this.whereText(this.target) : '';
    let html;
    if (!this.state.met && this.lanoGone) {
      const z = !this.isTouch() ? ' (<kbd>Z</kbd> waits till morning)' : '';
      html = `<div class="guide-head"><span>Getting started</span><button data-skip title="Turn the guide off">Skip</button></div>
        <div class="guide-goal">Say hiya to <b>Lano</b> · <em>in the morning</em></div>
        <div class="guide-how">He's gone home for the night${z}</div>`;
    } else if (!this.state.met) {
      html = `<div class="guide-head"><span>Getting started</span><button data-skip title="Turn the guide off">Skip</button></div>
        <div class="guide-goal">Go and say hiya to <b>Lano</b>${this.intro ? ' · <em>here</em>' : where}</div>
        <div class="guide-how">He's marked <span class="guide-dot"></span> on your map</div>`;
    } else {
      const tasks = this.tasks(), t = this.state.tasks;
      const n = tasks.filter((x) => t[x.id]).length;
      const targetPoi = this.target?.id;
      const items = tasks.map((x) => {
        const done = !!t[x.id];
        if (!done && this.lanoGone && this.needsLano(x)) {
          return `<li data-task="${x.id}" class="later" title="Lano's home for the night"><span class="guide-box"></span><span class="guide-text">${x.text}<small>In the morning: Lano's gone home</small></span></li>`;
        }
        const on = !done && x.poi === targetPoi && (this.pinned ? this.pinned === x.id : true);
        return `<li data-task="${x.id}" class="${done ? 'done' : ''}${on ? ' on' : ''}" title="${done ? 'Done' : 'Click to head here'}">
          <span class="guide-box">${done ? '✓' : ''}</span><span class="guide-text">${x.text}${on ? where : ''}${on ? `<small>${x.how}</small>` : ''}</span></li>`;
      }).join('');
      html = `<div class="guide-head"><span>Lano's list · ${n}/${tasks.length}</span><button data-skip title="Turn the guide off">Skip</button></div><ul>${items}</ul>`;
    }
    if (force || html !== this._html) { this._html = html; el.innerHTML = html; }
  }

  /** " · 40 m ↗" relative to where the camera looks. */
  whereText(poi) {
    const p = this.player.position;
    const dx = poi.x - p.x, dz = poi.z - p.z, d = Math.hypot(dx, dz);
    if (d < 6) return ' · <em>here</em>';
    const y = this.follow.yaw;
    const fwd = dx * -Math.sin(y) + dz * -Math.cos(y), right = dx * Math.cos(y) - dz * Math.sin(y);
    const deg = Math.round((Math.atan2(right, fwd) * 180) / Math.PI / 15) * 15;
    return ` · <em>${Math.round(d / 5) * 5} m <i class="guide-arrow" style="--a:${deg}deg">↑</i></em>`;
  }
}

/* ---------------------------------------------------------------------------------------- */

function introLines(ob) {
  const online = ob.isOnline(), touch = ob.isTouch();
  const has = (id) => !!ob.poi(id);
  const lines = [{ text: 'Alright! You must be new round here. I\'m Lano.', ms: 3200 }];
  if (has('swings')) lines.push({ text: 'Swings are just there. Get one going and let go at the top, see how far you fly.', poi: 'swings', ms: 4200 });
  if (has('skate')) lines.push({ text: 'There\'s a mini ramp by the Bongs gate with a board you can have a go on.', poi: 'skate', ms: 4000 });
  if (has('cage')) {
    lines.push(online
      ? { text: 'And the cage is over there. Get your mates in for a kickabout.', poi: 'cage', ms: 3600 }
      : { text: `And the cage is over there. Fancy a game of Once Bounce? ${touch ? 'Hit Once Bounce' : 'Press B'} in there and I'll play you.`, poi: 'cage', ms: 4400 });
  }
  lines.push({ text: `I've stuck them on your map. If you want company, ${touch ? 'tap Lano' : 'press L'} and I'll come along.`, ms: 4000 });
  return lines;
}

function buildPois(ob) {
  const { play, football, lano, projection, config } = ob;
  const out = [];
  const add = (poi) => { if (poi && Number.isFinite(poi.x) && Number.isFinite(poi.z)) out.push({ r: 8, ...poi }); };
  if (lano) add({ id: 'lano', name: 'Lano', icon: 'person', color: '#3949ab', live: () => lano.object.position, x: lano.object.position.x, z: lano.object.position.z });
  const c = football?.cage?.centre;
  if (c) add({ id: 'cage', name: 'Football cage', icon: 'ball', color: '#2e7d32', x: c[0], z: c[1], r: 10, y: 4.5 });
  const home = lano ? lano.home : null;
  const nearest = (type, from) => {
    let best = null, bd = Infinity;
    for (const it of play?.items || []) {
      if (it.type !== type) continue;
      const d = from ? Math.hypot(it.x - from.x, it.z - from.y) : 0;
      if (d < bd) { bd = d; best = it; }
    }
    return best;
  };
  const swing = nearest('swing', home);
  if (swing) add({ id: 'swings', name: 'Swings', icon: 'swing', color: '#d84315', x: swing.x, z: swing.z, r: 7, y: 3.6 });
  const board = nearest('skateboard', null);
  if (board) add({ id: 'skate', name: 'Skate ramp', icon: 'skate', color: '#6a1b9a', x: board.x, z: board.z, r: 9, y: 3.2 });
  for (const e of config.extras || []) {
    if (e.type === 'kick_wall') { const p = projection.toLocal(e.lat, e.lon); add({ id: 'kickwall', name: 'Kick wall', icon: 'target', color: '#00838f', x: p.x, z: p.z, r: 7, y: 3.5 }); }
    if (e.type === 'glass_pavilion') { const p = projection.toLocal(e.lat, e.lon); add({ id: 'pavilion', name: 'Pavilion café', icon: 'cup', color: '#8d6e63', x: p.x - 6, z: p.z + 4, r: 12, y: 6 }); }
  }
  return out;
}

/** What kind of thing you're on ('swing', 'skateboard', …) or null. */
function rideType(ride) {
  if (!ride) return null;
  for (const v of Object.values(ride)) if (v instanceof Item) return v.type;
  return null;
}

function drawIcon(ctx, icon, s, dpr) {
  ctx.lineWidth = 1.6 * dpr;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  switch (icon) {
    case 'person':
      ctx.arc(0, -s * 0.45, s * 0.38, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(0, s * 0.55, s * 0.7, s * 0.5, 0, Math.PI, 0);
      ctx.fill();
      break;
    case 'ball':
      ctx.arc(0, 0, s * 0.85, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + (i * Math.PI * 2) / 5; ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * s * 0.36, Math.sin(a) * s * 0.36); }
      ctx.closePath();
      ctx.fill();
      break;
    case 'swing':
      ctx.moveTo(-s, s); ctx.lineTo(-s * 0.55, -s * 0.8); ctx.lineTo(s * 0.55, -s * 0.8); ctx.lineTo(s, s);
      ctx.moveTo(-s * 0.25, -s * 0.8); ctx.lineTo(-s * 0.25, s * 0.35); ctx.moveTo(s * 0.25, -s * 0.8); ctx.lineTo(s * 0.25, s * 0.35);
      ctx.moveTo(-s * 0.4, s * 0.35); ctx.lineTo(s * 0.4, s * 0.35);
      ctx.stroke();
      break;
    case 'skate':
      ctx.moveTo(-s, -s * 0.15); ctx.quadraticCurveTo(-s * 0.85, s * 0.2, -s * 0.6, s * 0.2); ctx.lineTo(s * 0.6, s * 0.2); ctx.quadraticCurveTo(s * 0.85, s * 0.2, s, -s * 0.15);
      ctx.stroke();
      ctx.beginPath(); ctx.arc(-s * 0.45, s * 0.6, s * 0.2, 0, Math.PI * 2); ctx.arc(s * 0.45, s * 0.6, s * 0.2, 0, Math.PI * 2); ctx.fill();
      break;
    case 'target': // a wall with a target circle on it
      ctx.rect(-s * 0.9, -s * 0.65, s * 1.8, s * 1.3); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, s * 0.3, 0, Math.PI * 2); ctx.fill();
      break;
    case 'cup':
      ctx.moveTo(-s * 0.7, -s * 0.4); ctx.lineTo(-s * 0.55, s * 0.7); ctx.lineTo(s * 0.4, s * 0.7); ctx.lineTo(s * 0.55, -s * 0.4); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.arc(s * 0.65, s * 0.1, s * 0.28, -Math.PI / 2, Math.PI / 2); ctx.stroke();
      break;
  }
}

function angleDiff(a, b) {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

function turnTowards(from, to, step) {
  const d = angleDiff(to, from);
  return from + Math.max(-step, Math.min(step, d));
}

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s?.v === 1) {
      // field by field, so a corrupt or hand-edited value falls back instead of throwing later
      const st = NEW_STATE();
      const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
      for (const k of ['learned', 'tasks', 'visited']) if (isObj(s[k])) st[k] = s[k];
      for (const k of ['met', 'done']) if (typeof s[k] === 'boolean') st[k] = s[k];
      return st;
    }
  } catch { /* private mode or junk */ }
  return NEW_STATE();
}

function save(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ }
}
