import { TagMode } from './TagMode.js';
import { RaceMode } from './RaceMode.js';
import { CageMode } from './CageMode.js';
import { HideMode } from './HideMode.js';
import { sfx } from '../sfx.js';
import { clock } from './format.js';

export const GAME_NAMES = { bounce: 'Once Bounce', tag: 'Tag in The Bongs', race: 'Car race', cage: 'Cage football', hide: 'Hide and seek' };
const BUTTONS = [
  ['bounce', 'Once Bounce', 'Player v player in the cage. Winner stays on.'],
  ['tag', 'Tag', 'In The Bongs. Least time as "it" wins.'],
  ['race', 'Car race', 'Through checkpoints between landmarks.'],
  ['cage', 'Cage 2v2', 'Football in the cage, first to 5.'],
  ['hide', 'Hide & seek', 'In The Bongs and Crowy. A random seeker counts; everyone else hides.'],
];

/**
 * Lobby games in the browser: the buttons in the lobby box (the host starts a game), the game
 * panel at the top of the screen, and the game being played. The server (server/games.js) owns
 * who plays, the score and the clock; this side moves you to your spot, shows what's going on,
 * and tells the server about tags, checkpoints, goals and keepy-uppies.
 *
 * Once Bounce runs through Football.js (its online mode); tag, the race, cage football and
 * hide and seek have their own modes (TagMode, RaceMode, CageMode, HideMode).
 */
export class LobbyGames {
  constructor({ online, world, scene, player, hud, football, vehicles, play, profile }) {
    Object.assign(this, { online, world, scene, player, hud, football, vehicles, play, profile });
    this.g = null; // the server's game state, or null
    this.mode = null; // the running TagMode / RaceMode / CageMode
    this.leftAt = 0; // local time the game clock reaches 0 (from the server's `left`)
    this.box = document.getElementById('lobby-games');
    this.panel = document.getElementById('lgame');
    this.box?.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      b.blur(); // (so Space and Enter go to the game, not the button)
      if (b.dataset.start) this.start(b.dataset.start);
      else if (b.dataset.act === 'stop') this.send({ a: 'stop' });
      else if (b.dataset.act === 'quit') this.quit();
    });
  }

  get myId() {
    return this.online.myId;
  }

  get isHost() {
    return this.online.myId !== null && this.online.hostId === this.online.myId;
  }

  /** A game is on and I'm in it. */
  get playing() {
    return !!this.g && this.g.phase !== 'over' && this.g.ids.includes(this.myId);
  }

  get blocksTravel() {
    return this.playing;
  }

  /** No cars in tag or hide and seek. */
  get blocksCars() {
    return this.playing && (this.g.k === 'tag' || this.g.k === 'hide');
  }

  /** Hide and seek: no name over a hider's head while you're seeking. */
  hidesLabel(id) {
    return !!this.mode?.hidesLabel?.(id);
  }

  name(id) {
    if (id === this.myId) return this.online.savedName || 'You';
    return this.online.remotes.get(id)?.name || 'Someone';
  }

  /** "You" or their name. */
  who(id) {
    return id === this.myId ? 'You' : this.name(id);
  }

  posOf(id) {
    if (id === this.myId) return this.player.position;
    return this.online.remotes.get(id)?.object.position || null;
  }

  send(msg) {
    this.online.send({ t: 'g', ...msg });
  }

  /* ---------------------------------------------------------------- host */

  start(kind) {
    if (!this.isHost) return;
    let setup = {};
    if (kind === 'tag') setup = { arena: TagMode.arena(this.world) };
    if (kind === 'race') setup = { route: RaceMode.route(this.world) };
    if (kind === 'cage') setup = { goals: CageMode.goals(this.world) };
    if (kind === 'hide') setup = HideMode.setup(this.world) || { areas: null };
    if (Object.values(setup).some((v) => !v)) { this.hud.toast(`Can't set up ${GAME_NAMES[kind]} on this map.`); return; }
    this.send({ a: 'start', k: kind, setup });
  }

  /** Sit this one out (B). */
  quit() {
    if (!this.playing) return;
    this.send({ a: 'quit' });
    this.hud.toast(`You left ${GAME_NAMES[this.g.k]}.`);
  }

  /* ------------------------------------------------------- from the server */

  onState(g) {
    const prev = this.g;
    this.g = g;
    if (g?.left != null) this.leftAt = performance.now() + g.left;
    else if (g && prev?.phase !== g.phase) this.leftAt = 0;
    const kind = g && g.phase !== 'over' && g.ids.includes(this.myId) ? g.k : null;
    // the mode for this game (bounce: Football's online match)
    if (this.mode && (!kind || this.mode.kind !== kind)) { this.mode.dispose(); this.mode = null; }
    if (kind !== 'bounce' && this.football.link) this.football.endMatch();
    if (kind && kind !== 'bounce' && !this.mode) {
      this.leaveActivities(kind);
      const M = { tag: TagMode, race: RaceMode, cage: CageMode, hide: HideMode }[kind];
      this.mode = new M(this);
    }
    if (kind === 'bounce') this.bounceState(g);
    else this.mode?.state(g, prev);
    if (g && g.phase === 'over' && prev && prev.phase !== 'over' && g.ids.includes(this.myId)) this.results(g);
    if (g && !prev && g.phase !== 'over') this.hud.toast(`${GAME_NAMES[g.k]}! ${g.ids.includes(this.myId) ? 'Get ready…' : 'You can watch this one.'}`, 3500);
    this.renderBox();
    this.renderPanel();
  }

  onEvent(e) {
    if (e.e === 'end') return; // (the state that follows has the results)
    if (this.g?.k === 'bounce') this.football.onlineEvent(e);
    else this.mode?.event(e);
  }

  onBall(m) {
    this.football.gameBall(m.p, m.v);
  }

  onRefused(why) {
    this.hud.toast(why, 4000);
  }

  /** Off the swing, out of the car (except for the race), Once Bounce against Lano stopped. */
  leaveActivities(kind) {
    this.play?.leave?.();
    this.online.interiors?.leaveNow?.(); // out of the shop
    if (this.football.inMatch && !this.football.link) this.football.endMatch();
    if (kind !== 'race' && this.vehicles?.driving) this.vehicles.exit(true);
    if (this.vehicles?.riding) this.vehicles.exit(true); // (a passenger plays on foot, or races their own car)
  }

  bounceState(g) {
    const seat = g.seats.indexOf(this.myId);
    if (!g.m) return;
    // between matches the seats may already have changed: keep showing the last one until the next starts
    if (g.phase === 'between' && this.football.link) {
      if (this.football.m) this.football.m.phase = 'over';
      return;
    }
    if (!this.football.link) this.leaveActivities('bounce'); // (ends a game against Lano, too)
    const fresh = this.football.onlineState(g, {
      seat,
      match: `${g.match}:${g.seats.join(',')}`,
      names: g.seats.map((id) => this.name(id)),
      pos: (s) => this.posOf(g.seats[s]),
      send: (msg) => this.send(msg),
    });
    if (fresh && seat >= 0) this.online.travelled(); // (the server lets this jump to your end through)
  }

  results(g) {
    const r = g.result || {};
    let won = false, text = '';
    if (g.k === 'tag' && r.order?.length) {
      won = r.winner === this.myId;
      text = r.order.map((o, i) => `${i + 1}. ${this.who(o.id)} ${clock(o.ms)}`).join(' · ');
      this.hud.banner(won ? 'You win at tag!' : `${this.name(r.winner)} wins`, `Least time as "it": ${text}`, won ? 'you' : 'cpu', 6000);
    } else if (g.k === 'race' && r.order?.length) {
      won = r.winner === this.myId;
      text = r.order.map((o, i) => `${o.ms != null ? `${i + 1}.` : 'DNF'} ${this.who(o.id)}${o.ms != null ? ` ${clock(o.ms, true)}` : ''}`).join(' · ');
      this.hud.banner(won ? 'You win the race!' : r.winner != null ? `${this.name(r.winner)} wins the race` : 'Nobody finished', text, won ? 'you' : 'cpu', 6000);
    } else if (g.k === 'cage' && r.score) {
      const mine = g.teams?.findIndex((t) => t.includes(this.myId));
      won = r.winner != null && r.winner === mine;
      const title = r.winner == null ? 'It\'s a draw' : won ? 'Your team wins!' : `${CageMode.TEAM[r.winner]} win`;
      this.hud.banner(title, `${CageMode.TEAM[0]} ${r.score[0]}–${r.score[1]} ${CageMode.TEAM[1]}`, won ? 'you' : 'cpu', 6000);
    } else if (g.k === 'hide' && r.order) {
      won = r.seekersWon ? r.seeker === this.myId : r.hidden.includes(this.myId);
      const title = r.seekersWon ? (r.seeker === this.myId ? 'You found everyone!' : `${this.name(r.seeker)} found everyone`) : won ? 'You stayed hidden!' : `${r.hidden.map((id) => this.who(id)).join(' and ')} stayed hidden`;
      text = r.order.map((o) => `${this.who(o.id)} ${o.ms == null ? 'never found' : `found at ${clock(o.ms)}`}`).join(' · ');
      this.hud.banner(title, text, won ? 'you' : 'cpu', 6000);
    } else if (g.why === 'stopped') {
      this.hud.toast(`The host stopped ${GAME_NAMES[g.k]}.`);
    } else if (g.why === 'not-enough') {
      this.hud.toast(`${GAME_NAMES[g.k]} ended: not enough players left.`);
    }
    if (g.k !== 'bounce' && g.why !== 'stopped') {
      this.profile?.add('lobbyGames');
      if (won) { this.profile?.add('lobbyWins'); sfx.win(); }
    }
  }

  /* -------------------------------------------------------------- per frame */

  /** Returns a prompt to show, or ''. */
  update(dt) {
    if (this.g && this.leftAt) this.renderClock();
    return this.mode?.update(dt) || '';
  }

  /** Time left on the game clock (ms), or null. */
  get left() {
    return this.leftAt ? Math.max(0, this.leftAt - performance.now()) : null;
  }

  /* --------------------------------------------------------------- the UI */

  /** The games part of the lobby box: the host's buttons, or what's on. */
  renderBox() {
    const box = this.box;
    if (!box || !this.online.active) return;
    const g = this.g, on = g && g.phase !== 'over';
    const key = `${on ? g.k : ''}:${this.isHost}:${on && g.ids.includes(this.myId)}:${this.online.remotes.size}`;
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.innerHTML = '';
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
    if (on) {
      box.appendChild(el('div', 'lg-on', `Playing: ${GAME_NAMES[g.k]}`));
      const row = el('div', 'lobby-btns');
      if (this.isHost) { const b = el('button', '', 'Stop game'); b.dataset.act = 'stop'; row.appendChild(b); }
      if (g.ids.includes(this.myId)) { const b = el('button', '', 'Sit out'); b.dataset.act = 'quit'; b.title = 'Leave this game (B)'; row.appendChild(b); }
      if (row.children.length) box.appendChild(row);
      return;
    }
    if (!this.isHost) {
      const host = this.online.remotes.get(this.online.hostId);
      box.appendChild(el('div', 'lg-hint', `${host ? host.name : 'The host'} can start a game for everyone here.`));
      return;
    }
    box.appendChild(el('div', 'lg-title', 'Start a game for everyone'));
    const grid = el('div', 'lg-grid');
    const alone = this.online.remotes.size === 0;
    for (const [k, label, tip] of BUTTONS) {
      const b = el('button', '', label);
      b.dataset.start = k;
      b.title = tip;
      if (alone && k !== 'race') { b.disabled = true; b.title = `${tip} (needs 2 players)`; }
      grid.appendChild(b);
    }
    box.appendChild(grid);
  }

  /** The panel at the top of the screen while a game is on: what it is, the clock, who's where. */
  renderPanel() {
    const p = this.panel;
    if (!p) return;
    const g = this.g;
    const info = g && (g.k === 'bounce' ? this.bounceInfo(g) : this.mode?.info?.() || (g.phase === 'over' ? null : { title: GAME_NAMES[g.k], lines: ['Watching'] }));
    p.hidden = !info;
    if (!info) return;
    p.querySelector('.lg-name').textContent = info.title;
    const lines = p.querySelector('.lg-lines');
    const html = info.lines.map((l) => `<div>${escapeHtml(l)}</div>`).join('');
    if (lines.dataset.html !== html) { lines.dataset.html = html; lines.innerHTML = html; }
    this.renderClock();
  }

  renderClock() {
    const c = this.panel?.querySelector('.lg-clock');
    if (!c) return;
    const t = this.mode?.clockText?.() ?? (this.left != null ? clock(this.left + 999) : '');
    if (c.textContent !== t) c.textContent = t;
  }

  bounceInfo(g) {
    if (g.phase === 'over') return null;
    const [a, b] = g.seats.map((id) => this.name(id));
    const lines = [`${a} v ${b} · winner stays on`];
    if (g.queue.length) lines.push(`Next up: ${g.queue.map((id) => this.who(id)).join(', ')}`);
    const wins = Object.entries(g.wins || {}).filter(([, n]) => n > 0).map(([id, n]) => `${this.who(Number(id))} ${n}`);
    if (wins.length) lines.push(`Wins: ${wins.join(' · ')}`);
    return { title: 'Once Bounce', lines };
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
