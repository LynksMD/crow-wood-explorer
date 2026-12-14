import * as THREE from 'three';
import { googleMapsUrl, streetViewUrl, yawToHeading } from '../core/geo.js';

/** On-screen UI: location info, coordinates + Google Maps links, labels, speech bubbles, toasts. */
export class Hud {
  constructor({ config }) {
    this.config = config;
    this.$ = (id) => document.getElementById(id);
    this.$('place-name').textContent = config.name;
    this.$('place-sub').textContent = config.subtitle || '';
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
  }

  setLoading(text, progress) {
    this.$('loading-text').textContent = text;
    this.$('loading-bar').style.width = `${Math.round(progress * 100)}%`;
  }

  /* ---------------------------------------------------------- main menu */

  /** World built: the menu's Free Roam button becomes available. */
  menuReady() {
    const m = this.$('menu');
    m.classList.remove('loading');
    m.classList.add('ready');
    this.$('btn-freeroam').disabled = false;
    this.$('freeroam-sub').textContent = 'Explore the park and its streets · play Once Bounce in the cage';
    this.$('btn-freeroam').focus();
  }

  /** Shows (true) or hides the menu. `playing`: relabel the button as "resume". */
  showMenu(open, playing = false) {
    this.$('menu').classList.toggle('hidden', !open);
    if (open && playing) {
      this.$('freeroam-sub').textContent = 'Resume where you were';
      this.$('btn-freeroam').focus();
    }
  }

  get menuOpen() {
    return !this.$('menu').classList.contains('hidden');
  }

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
    const turnText = g.turn === 0 ? (g.phase === 'serve' ? 'Your serve' : 'Your turn') : g.turn === 1 ? (g.phase === 'serve' ? 'Lano serves' : 'Lano\'s turn') : '';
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
    }
  }

  setCharacterName(name, canSwitch) {
    this.$('char-name').textContent = name;
    this.$('char-switch').style.display = canSwitch ? '' : 'none';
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
      el.style.transform = `translate(-50%, -100%) translate(${((_p.x + 1) / 2) * w}px, ${((1 - _p.y) / 2) * h}px)`;
      el.style.opacity = String(Math.max(0, Math.min(1, ((it.maxDist || 90) - d) / 20)));
      visible.add(it.id);
    }
    for (const [id, el] of this.labelEls) {
      if (!visible.has(id)) { el.remove(); this.labelEls.delete(id); }
    }
  }

  setPrompt(text) {
    const el = this.$('prompt');
    el.textContent = text || '';
    el.classList.toggle('show', !!text);
  }

  say(name, line) {
    const el = this.$('speech');
    el.innerHTML = '';
    const n = document.createElement('strong');
    n.textContent = name;
    const t = document.createElement('span');
    t.textContent = line;
    el.append(n, t);
    el.classList.add('show');
    clearTimeout(this.sayTimer);
    this.sayTimer = setTimeout(() => el.classList.remove('show'), 4500);
  }
}

const _p = new THREE.Vector3();

function compass(h) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return `${dirs[Math.round(h / 45) % 8]} ${Math.round(h)}°`;
}
