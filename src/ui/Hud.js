import * as THREE from 'three';
import { googleMapsUrl, streetViewUrl, yawToHeading } from '../core/geo.js';
import { HEALTH } from '../game/health.js';

// a key at the start of a prompt part: "F get off", "Space: climb over", "Press F to talk", "W/S drive"
const PROMPT_KEY = /^(Press )?(F|E|L|B|J|R|C|W|S|Space|Shift|Esc|W\/S|A\/D)(?=[: ])/;

/** On-screen UI: location info, coordinates + Google Maps links, labels, speech bubbles, toasts. */
export class Hud {
  constructor({ config }) {
    this.config = config;
    this.$ = (id) => document.getElementById(id);
    document.title = `${config.name} — Explorer`;
    this.labelsEl = this.$('labels');
    this.labelEls = new Map();
    this.lastWhere = '';
    this.current = { lat: 0, lon: 0, heading: 0 };

    this.$('btn-gmaps').addEventListener('click', () => window.open(googleMapsUrl(this.current.lat, this.current.lon), '_blank', 'noopener'));
    this.$('btn-streetview').addEventListener('click', () => window.open(streetViewUrl(this.current.lat, this.current.lon, this.current.heading), '_blank', 'noopener'));
    this.$('btn-copy').addEventListener('click', () => this.copyPosition());
    this.$('btn-help').addEventListener('click', () => this.toggleHelp());
    this.$('help-close').addEventListener('click', () => this.toggleHelp(false));

    // ☰: the options list (challenges, character, wait, graphics, controls, main menu). Picking
    // one, clicking anywhere else or Esc closes it.
    this.$('btn-more').addEventListener('click', (e) => { e.currentTarget.blur(); this.toggleOptions(); });
    this.$('hud-menu').addEventListener('click', (e) => { if (e.target.closest('button')) this.toggleOptions(false); });
    document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#character')) this.toggleOptions(false); });
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.optionsOpen) { e.stopImmediatePropagation(); this.toggleOptions(false); } }, true);
  }

  toggleOptions(force) {
    const open = force ?? !this.optionsOpen;
    if (open === !!this.optionsOpen) return;
    this.optionsOpen = open;
    this.$('hud-menu').hidden = !open;
    this.$('btn-more').setAttribute('aria-expanded', String(open));
  }

  setLoading(text, progress) {
    this.$('loading-text').textContent = text;
    this.$('loading-bar').style.width = `${Math.round(progress * 100)}%`;
  }

  /* ---------------------------------------------------------- main menu (the rest is in Menu.js) */

  showError(msg) {
    this.$('loading-text').textContent = msg;
    this.$('menu').classList.add('error');
  }

  /**
   * Once Bounce scoreboard, or null to hide it.
   * g: { score: [you, lano], target, status, turn: 0 | 1 | -1, phase, touches, minTouches, bonusTouches, bonusTaken }
   */
  setGame(g) {
    const el = this.$('scoreboard');
    el.classList.toggle('show', !!g);
    document.body.classList.toggle('in-match', !!g);
    if (!g) { this.lastGame = null; return; }
    const prev = this.lastGame;
    this.$('game-you').textContent = g.score[0];
    this.$('game-cpu').textContent = g.score[1];
    for (const [i, id] of [[0, 'game-side-you'], [1, 'game-side-cpu']]) {
      const side = this.$(id);
      side.classList.toggle('turn', g.turn === i);
      if (prev && prev.score[i] !== g.score[i]) {
        side.classList.remove('bump');
        void side.offsetWidth; // restart the animation
        side.classList.add('bump');
      }
    }
    this.$('game-first').textContent = `first to ${g.target}`;
    const turn = this.$('game-turn');
    const [n0, n1] = this.gameNames || ['You', 'Lano'];
    const whose = (n) => (n === 'You' ? (g.phase === 'serve' ? 'Your serve' : 'Your turn') : g.phase === 'serve' ? `${n} serves` : `${n}'s turn`);
    const turnText = g.turn === 0 ? whose(n0) : g.turn === 1 ? whose(n1) : '';
    if (turn.textContent !== turnText) turn.textContent = turnText;
    turn.className = g.turn === 0 ? 'you' : g.turn === 1 ? 'cpu' : '';
    // keepy-uppy pips for whoever has the ball: the first `minTouches` are required, the last is the bonus
    const pips = this.$('game-pips');
    const showPips = (g.phase === 'juggle' || g.phase === 'flight') && g.turn >= 0;
    const key = showPips ? `${g.turn}:${g.touches}:${g.bonusTaken}` : '';
    if (pips.dataset.key !== key) {
      pips.dataset.key = key;
      pips.className = g.turn === 1 ? 'cpu' : '';
      pips.innerHTML = '';
      if (showPips) {
        for (let i = 0; i < g.bonusTouches; i++) {
          const p = document.createElement('i');
          if (i < g.minTouches) p.classList.add('req');
          if (i === g.bonusTouches - 1) p.classList.add('star');
          if (i < g.touches) p.classList.add('on');
          pips.appendChild(p);
        }
        if (g.touches > g.bonusTouches || g.bonusTaken) {
          const n = document.createElement('span');
          n.textContent = `×${g.touches}${g.bonusTaken ? ' ★' : ''}`;
          pips.appendChild(n);
        }
      }
    }
    if (this.$('game-status').textContent !== g.status) this.$('game-status').textContent = g.status;
    this.lastGame = { score: [...g.score] };
  }

  /** The two names on the Once Bounce scoreboard (online: the players), or null for You v Lano. */
  setGameNames(names) {
    this.gameNames = names;
    const [a, b] = names || ['You', 'Lano'];
    this.$('game-side-you').querySelector('.game-name').textContent = a;
    this.$('game-side-cpu').querySelector('.game-name').textContent = b;
  }

  /** Big centre banner (serve, point won, match result). title null hides it; ms 0 keeps it up. */
  banner(title, sub = '', kind = '', ms = 2000) {
    const el = this.$('ob-banner');
    clearTimeout(this.bannerTimer);
    if (!title) { el.classList.remove('show'); return; }
    this.$('ob-banner-title').textContent = title;
    this.$('ob-banner-sub').textContent = sub;
    el.className = `show ${kind}`;
    if (ms) this.bannerTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  /** Quick feedback text in the middle of the screen ("Perfect! ×3"). kind: perfect | good | warn | bonus */
  pop(text, kind = 'good') {
    const el = this.$('ob-pop');
    el.textContent = text;
    el.className = '';
    void el.offsetWidth; // restart the animation
    el.className = `show ${kind}`;
  }

  /** The Once Bounce rules card shown before the first serve. */
  showIntro(open) {
    // (not focused: Space / Enter on a focused button would click it as well as play)
    this.$('ob-intro').classList.toggle('show', open);
  }

  toggleHelp(force) {
    this.$('help').classList.toggle('open', force ?? !this.$('help').classList.contains('open'));
  }

  updatePosition(latLon, yaw) {
    this.current = { ...latLon, heading: yawToHeading(yaw) };
    this.$('coords').textContent = `${latLon.lat.toFixed(5)}, ${latLon.lon.toFixed(5)}  ·  ${compass(this.current.heading)}`;
  }

  updateWhere({ area, street }) {
    const parts = [];
    if (area) parts.push(area);
    if (street && street !== area) parts.push(area ? `near ${street}` : street);
    const text = parts.join(' · ') || 'Exploring';
    if (text !== this.lastWhere) {
      this.lastWhere = text;
      this.$('where').textContent = text;
      // show the new place for a few seconds, then fade it out of the way
      const el = this.$('place');
      el.classList.add('show');
      clearTimeout(this.whereTimer);
      this.whereTimer = setTimeout(() => el.classList.remove('show'), 5000);
    }
  }

  /** admin: signed in to the admin account (shared/protocol.js ADMIN_ACCOUNTS): the name glows gold. */
  setCharacterName(name, admin = false) {
    const el = this.$('char-name');
    el.textContent = name;
    el.classList.toggle('admin-name', !!admin);
  }

  /**
   * Stamina bar beside the name: 0–1, winded = ran out (orange until it's back to 30%), extra = 0–1
   * on top from a drink (blue, over the bar). Hidden when full with nothing extra.
   */
  setStamina(v, winded, extra = 0) {
    const q = Math.round(v * 100), x = Math.ceil(extra * 100);
    if (q === this.lastStamina && winded === this.lastWinded && x === this.lastExtra) return;
    this.lastExtra = x;
    this.$('stamina-extra').style.width = `${x}%`;
    this.lastStamina = q;
    this.lastWinded = winded;
    this.$('stamina-fill').style.width = `${q}%`;
    this.$('stamina').classList.toggle('show', q < 100 || x > 0);
    this.$('stamina').classList.toggle('winded', winded);
  }

  /** The health bar by your name (src/game/health.js). hurt: it just went down (a flash). */
  setHealth(hp, max, hurt = false) {
    const q = Math.max(0, Math.min(100, Math.round((hp / max) * 100)));
    const el = this.$('health');
    if (q !== this.lastHealth) {
      this.lastHealth = q;
      this.$('health-fill').style.width = `${q}%`;
      el.setAttribute('aria-valuenow', String(q));
      const low = Math.round((HEALTH.LOW / max) * 100);
      el.classList.toggle('mid', q <= 60 && q > low);
      el.classList.toggle('low', q <= low);
      this.$('hurt').classList.toggle('low', q > 0 && q <= low);
    }
    if (hurt) {
      el.classList.remove('hit');
      void el.offsetWidth; // (restart the animation)
      el.classList.add('hit');
      const f = this.$('hurt');
      f.classList.add('flash');
      clearTimeout(this.hurtTimer);
      this.hurtTimer = setTimeout(() => f.classList.remove('flash'), 120);
    }
  }

  async copyPosition() {
    const { lat, lon, heading } = this.current;
    const text = `"lat": ${lat.toFixed(6)}, "lon": ${lon.toFixed(6)}, "heading": ${Math.round(heading)}`;
    try {
      await navigator.clipboard.writeText(text);
      this.toast('Position copied — paste it into characters.json or location.config.json');
    } catch {
      this.toast(text, 6000);
    }
  }

  setQuality(label) {
    const el = document.getElementById('quality-label');
    if (el) el.textContent = label;
  }

  toast(text, ms = 2600) {
    const el = this.$('toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  /**
   * Floating name tags in the 3D world (places + characters). Only the nearest few are shown.
   * @param {{id:string, text:string, position:THREE.Vector3, kind:string, maxDist?:number}[]} items
   */
  updateLabels(items, camera, playerPos) {
    const w = window.innerWidth, h = window.innerHeight;
    const visible = new Set();
    const sorted = items
      .map((it) => ({ it, d: Math.hypot(it.position.x - playerPos.x, it.position.z - playerPos.z) }))
      .filter(({ it, d }) => d < (it.maxDist || 90))
      .sort((a, b) => a.d - b.d)
      .slice(0, 8);
    for (const { it, d } of sorted) {
      _p.copy(it.position).project(camera);
      if (_p.z > 1 || _p.x < -1.1 || _p.x > 1.1 || _p.y < -1.1 || _p.y > 1.1) continue;
      let el = this.labelEls.get(it.id);
      if (!el) {
        el = document.createElement('div');
        el.className = `label label-${it.kind}`;
        this.labelsEl.appendChild(el);
        this.labelEls.set(it.id, el);
      }
      if (el.textContent !== it.text) el.textContent = it.text;
      el.classList.toggle('label-admin', !!it.admin); // (signed in to the admin account, as the lobby says: a gold glowing name)
      el.style.transform = `translate(-50%, -100%) translate(${((_p.x + 1) / 2) * w}px, ${((1 - _p.y) / 2) * h}px)`;
      el.style.opacity = String(Math.max(0, Math.min(1, ((it.maxDist || 90) - d) / 20)));
      visible.add(it.id);
    }
    for (const [id, el] of this.labelEls) {
      if (!visible.has(id)) { el.remove(); this.labelEls.delete(id); }
    }
  }

  /** Driving: the speedo (mph) bottom-centre; null hides it. */
  setDash(d) {
    const el = this.$('dash');
    if (!el) return;
    // while a drift's going on, its score counts up under the speed
    const drift = d?.wheelie ? `<em>Wheelie ${d.wheelie.toFixed(1)} s · ${d.wheelieM} m</em>` : d?.drift ? `<em>Drift ${d.drift.toLocaleString()}</em>` : '';
    this.setWheelieMeter(d?.meter || null);
    const text = d ? `${d.mph}<small>mph${d.reverse ? ' · R' : ''}</small>${drift}` : '';
    if (text === this.lastDash) return;
    this.lastDash = text;
    el.innerHTML = text;
    el.classList.toggle('show', !!d);
  }

  /**
   * On a bike with the front up: a side view of it pitching up about the back wheel, against the
   * arc of how far it can go (the green's this bike's balance point, the red's where it loops), and
   * under it, which way it's leaning. m: { a, balance, loop, lean (-1..1), sweet } or null to hide.
   */
  setWheelieMeter(m) {
    const el = this.$('wheelie-meter');
    if (!el) return;
    if (!m) { if (this.meterOn) { el.classList.remove('show'); this.meterOn = false; } return; }
    if (!this.meterOn) { el.classList.add('show'); this.meterOn = true; }
    const CX = 18, CY = 66, R = 54, END = 1.45;
    const p = (t, r = R) => `${(CX + Math.cos(t) * r).toFixed(1)} ${(CY - Math.sin(t) * r).toFixed(1)}`;
    const arc = (t0, t1) => `M ${p(t0)} A ${R} ${R} 0 0 0 ${p(t1)}`;
    if (!el.firstChild || this.meterBalance !== m.balance) {
      this.meterBalance = m.balance;
      el.innerHTML = `<svg viewBox="0 0 120 88" width="120" height="88">
        <path class="wm-track" d="${arc(0, END)}"/>
        <path class="wm-sweet" d="${arc(m.balance - 0.2, m.balance + 0.08)}"/>
        <path class="wm-loop" d="${arc(m.loop - 0.1, END)}"/>
        <line class="wm-tick" x1="${p(m.balance, R - 6).split(' ')[0]}" y1="${p(m.balance, R - 6).split(' ')[1]}" x2="${p(m.balance, R + 6).split(' ')[0]}" y2="${p(m.balance, R + 6).split(' ')[1]}"/>
        <g class="wm-bike"><line x1="${CX}" y1="${CY}" x2="${CX + 34}" y2="${CY}"/><circle cx="${CX + 34}" cy="${CY}" r="6.5"/></g>
        <circle class="wm-rear" cx="${CX}" cy="${CY}" r="6.5"/>
        <line class="wm-lean-track" x1="40" y1="82" x2="108" y2="82"/>
        <circle class="wm-lean" cx="74" cy="82" r="4"/>
      </svg>`;
      this.meterBike = el.querySelector('.wm-bike');
      this.meterLean = el.querySelector('.wm-lean');
    }
    const deg = (-Math.min(m.a, END) * 180 / Math.PI).toFixed(1), lean = (74 + Math.max(-1, Math.min(1, m.lean)) * 32).toFixed(1);
    if (deg !== this.meterDeg) { this.meterDeg = deg; this.meterBike.setAttribute('transform', `rotate(${deg} ${CX} ${CY})`); }
    if (lean !== this.meterLeanX) { this.meterLeanX = lean; this.meterLean.setAttribute('cx', lean); }
    const state = m.a > m.loop - 0.1 ? 'danger' : m.sweet ? 'sweet' : '';
    if (state !== this.meterState) { this.meterState = state; el.dataset.state = state; }
    const tilt = Math.abs(m.lean) > 0.7 ? 'danger' : '';
    if (tilt !== this.meterTilt) { this.meterTilt = tilt; el.dataset.tilt = tilt; }
  }

  /** The action prompt: keys at the start of each "·" part become keycaps ("F sit on the swing · Space jump off"). */
  setPrompt(text) {
    const el = this.$('prompt');
    text = text || '';
    el.classList.toggle('show', !!text);
    if (text === this.lastPrompt) return;
    this.lastPrompt = text;
    el.textContent = '';
    text.split(' · ').forEach((part, i) => {
      if (i) el.append(Object.assign(document.createElement('span'), { className: 'sep', textContent: '·' }));
      const m = PROMPT_KEY.exec(part);
      if (!m) { el.append(part); return; }
      if (m[1]) el.append(m[1]); // "Press "
      el.append(Object.assign(document.createElement('kbd'), { textContent: m[2] }), part.slice(m[0].length).replace(/^:\s*/, ' '));
    });
  }

  say(name, line, ms = 4500) {
    const el = this.$('speech');
    el.innerHTML = '';
    const n = document.createElement('strong');
    n.textContent = name;
    const t = document.createElement('span');
    t.textContent = line;
    el.append(n, t);
    el.classList.add('show');
    clearTimeout(this.sayTimer);
    this.sayTimer = setTimeout(() => el.classList.remove('show'), ms);
  }
}

const _p = new THREE.Vector3();

function compass(h) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return `${dirs[Math.round(h / 45) % 8]} ${Math.round(h)}°`;
}
