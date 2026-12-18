import * as THREE from 'three';
import { NetClient } from './NetClient.js';
import { SEND_HZ, makeRoomCode, normaliseCode } from '../../shared/protocol.js';
import { cleanRecords } from '../../shared/records.js';
import { mergeValue } from '../game/challenges.js';
import { getSaveStore } from '../account/SaveStore.js';

const INTERP_DELAY = 120; // ms: other players are drawn this far in the past, so movement is smooth
const TOKEN_KEY = 'explorer.token';

/** Where lobbies live: VITE_LOBBY_URL if set at build time, otherwise the same host as the game. */
export function lobbyUrl(code) {
  const base = import.meta.env.VITE_LOBBY_URL;
  if (base) return `${base.replace(/\/$/, '')}/room/${code}`;
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/room/${code}`;
}

export function inviteLink(code) {
  return `${location.origin}${location.pathname}?room=${code}`;
}

/**
 * Saved progress + equipped items: the `profile` section of the save (src/account/SaveStore.js),
 * kept in the browser, on the lobby server when online, and in your account when signed in.
 */
export class Profile {
  constructor(store = getSaveStore()) {
    this.saveStore = store;
    this.onChange = null;
  }

  /** { progress, equipped }: live (the save is swapped on log-in and log-out, so don't keep it). */
  get data() {
    return this.saveStore.get('profile');
  }

  set data(v) {
    this.saveStore.set('profile', v);
  }

  /** Keeps the best of what this browser and the server remember. */
  merge(remote) {
    if (!remote) return;
    const data = this.data;
    for (const [k, v] of Object.entries(remote.progress || {})) {
      // numbers: the higher; crowBits: both sets of crows; dated challenge slots: the later (src/game/challenges.js)
      data.progress[k] = mergeValue(k, data.progress[k], v);
    }
    if (!data.equipped?.length && remote.equipped?.length) data.equipped = remote.equipped.filter((e) => typeof e === 'string');
    this.store();
  }

  add(key, n = 1) {
    const p = this.data.progress;
    p[key] = (p[key] || 0) + n;
    this.store();
    this.onChange?.();
  }

  /** Call after changing `data` in place. */
  store() {
    this.saveStore.touch('profile');
  }
}

/**
 * Online lobbies in the game: other players' characters, sending your position, the shared
 * ball, chat, and the lobby panel. Single-player is untouched until you create or join a lobby.
 */
export class Online {
  constructor({ scene, world, player, library, hud, football, profile, getCharacterId }) {
    Object.assign(this, { scene, world, player, library, hud, football, profile, getCharacterId });
    this.net = null;
    this.code = null;
    this.myId = null;
    this.hostId = null;
    this.remotes = new Map(); // id → RemotePlayer
    this.sendTimer = 0;
    this.lastSent = null;
    this.ballTimer = 0;
    this.onStatus = null; // (state, why) for the menu
    this.vehicles = null; // src/game/Vehicles.js, set by main (cars people are driving)
    this.playKit = null; // src/game/playground/PlayKit.js, set by main (swings, see-saw… people are on)
    this.brawl = null; // src/game/Brawl.js, set by main (other players' kicks and punches)
    this.interiors = null; // src/game/interiors/Interiors.js, set by main (who's inside which shop or pub)
    try { this.token = localStorage.getItem(TOKEN_KEY) || null; } catch { this.token = null; }
    profile.onChange = () => this.saveProfile();
    if (world.gates) world.gates.onToggle = (i, open) => this.net?.send({ t: 'gate', i, open });
    this.bindPanel();
  }

  get active() {
    return !!this.net;
  }

  /** What the lobby calls you (the server decides: your username, or "Guest 1", "Guest 2"…). '' before you're in one. */
  get myName() {
    return this.name || '';
  }

  /* ------------------------------------------------------------ join / leave */

  create() {
    return this.join(makeRoomCode(), true);
  }

  /** No name to give: the lobby calls you by your account's username, or "Guest 1", "Guest 2"… without one. */
  join(codeInput, create = false) {
    const code = normaliseCode(codeInput);
    if (!code) return { error: 'That code doesn\'t look right. Codes look like CROW-AB2CD.' };
    if (this.net) this.leave(true);
    this.code = code;
    const net = new NetClient({ url: lobbyUrl(code), hello: { character: this.getCharacterId(), token: this.token, create } });
    this.net = net;
    net.on('status', ({ state, why }) => {
      if (net.stale) return; // (swapped for a new connection by rejoin())
      this.setBadge(state);
      if (state === 'closed') {
        if (this.net === net) this.cleanup();
        if (why) this.hud.toast(why, 5000);
      }
      this.onStatus?.(state, why);
    });
    net.on('welcome', (m) => this.onWelcome(m));
    net.on('full', (m) => this.onStatus?.('closed', `That lobby is full (${m.max}/${m.max} players).`));
    net.on('nolobby', () => this.onStatus?.('closed', `Nobody is in lobby ${code} right now. Check the code, or create a new lobby.`));
    // someone (maybe you) skipped the night or the day: the lobby's clock jumps to the morning or the evening
    net.on('clock', ({ clock, id }) => this.dayNight?.onSkipped(clock, id === this.myId ? 'You' : this.remotes.get(id)?.name || 'Someone'));
    net.on('join', ({ player }) => { this.addRemote(player); this.hud.toast(`${player.name} joined the lobby`); this.renderPanel(); });
    net.on('leave', ({ id }) => { const r = this.remotes.get(id); if (r) this.hud.toast(`${r.name} left the lobby`); this.removeRemote(id); this.renderPanel(); });
    net.on('away', ({ id }) => { const r = this.remotes.get(id); if (r) { r.away = true; this.renderPanel(); } });
    net.on('back', ({ id, name, character }) => { const r = this.remotes.get(id); if (r) { r.away = false; r.name = name; if (character !== r.characterId) r.setCharacter(character); this.renderPanel(); } });
    net.on('host', ({ id }) => this.setHost(id));
    net.on('ch', ({ id, character }) => { this.remotes.get(id)?.setCharacter(character); this.renderPanel(); });
    // their records (friends leaderboard) and what they're wearing (src/game/ChallengeBoard.js)
    net.on('rec', ({ id, rec, eq }) => this.remotes.get(id)?.setRecords(rec, eq));
    net.on('gate', ({ i, open }) => { const g = this.world.gates?.gates[i]; if (g) this.world.gates.toggle(g, open, true); });
    net.on('pl', (m) => this.remotes.get(m.id)?.push(m));
    net.on('play', (m) => this.playKit?.onPlay(m));
    net.on('fix', ({ p }) => {
      this.interiors?.onFix(p); // put back on the street: we're not inside a shop any more
      this.player.position.set(p[0], p[1], p[2]);
      this.player.velocity.set(0, 0, 0);
      this.vehicles?.correct(p);
      this.lastSent = null;
    });
    // cars: where someone left one, and "someone else is already driving that"
    net.on('car', ({ i, p, r, u, k }) => this.vehicles?.remoteParked(i, p, r, u, k === 1));
    net.on('carx', ({ i }) => this.vehicles?.refused(i));
    net.on('kick', (m) => {
      if (m.reset) { this.football.ball.place(...this.football.home); return; }
      this.football.applyRemoteKick(m.v, m.p);
    });
    net.on('ball', (m) => this.football.netBall(m.p, m.v));
    // the park's keeper (src/game/DayNight.js), run by the host's game (the clock is everyone's: welcome.clock)
    net.on('kp', (m) => this.dayNight?.onKeeper(m));
    net.on('kc', () => this.dayNight?.onCaught());
    net.on('sd', (m) => this.dayNight?.onShowdown(m));
    // lobby games (src/game/lobby/LobbyGames.js; the server referees them in server/games.js)
    net.on('g', (m) => { this.games?.onState(m.g); this.renderPanel(); });
    net.on('ge', (m) => this.games?.onEvent(m));
    net.on('gb', (m) => this.games?.onBall(m));
    net.on('gno', ({ why }) => this.games?.onRefused(why));
    // a kick or punch (src/game/Brawl.js): seen by everyone; `to` was hit
    net.on('act', ({ id, a, to }) => {
      const r = this.remotes.get(id);
      if (r?.here) this.brawl?.remoteAct(r, a, to, this.myId);
    });
    net.on('say', ({ id, text }) => {
      const r = this.remotes.get(id);
      this.hud.say(r ? r.name : 'You', text);
    });
    net.connect();
    return { code };
  }

  onWelcome(m) {
    const first = this.myId === null;
    this.myId = m.id;
    this.name = m.name || '';
    this.admin = !!m.admin; // (signed in to the admin account: the server says so)
    this.token = m.token;
    try { localStorage.setItem(TOKEN_KEY, m.token); } catch { /* ignore */ }
    // on a reconnect, rebuild everyone from the server's list
    for (const id of [...this.remotes.keys()]) if (!m.players.some((p) => p.id === id)) this.removeRemote(id);
    for (const p of m.players) if (!this.remotes.has(p.id)) this.addRemote(p);
    for (const c of m.cars || []) this.vehicles?.remoteParked(c.i, c.p, c.r, null, c.k === 1);
    this.setHost(m.host);
    this.profile.merge(m.profile);
    this.saveProfile();
    this.lastSent = null;
    this.games?.onState(m.game ?? null);
    if (m.clock != null) this.dayNight?.onLobbyClock(m.clock);
    this.dayNight?.onKeeper(m.keeper ?? null);
    if (m.down) this.dayNight?.beatKeeper(); // (someone beat him tonight)
    if (this.interiors?.inside) this.enterSpace(this.interiors.spaceId); // (joined while in a shop)
    else this.sendState(true);
    this.renderPanel();
    if (first) {
      const others = m.players.length;
      this.hud.toast(others ? `Joined lobby ${m.code}. ${others} other player${others > 1 ? 's' : ''} here.` : `Lobby ${m.code} is ready. Send your friends the link (Copy link, top left).`, 6000);
    } else {
      this.hud.toast('Reconnected.');
    }
  }

  /**
   * Signed in or out (src/account/Account.js) while in a lobby: connect again, so the lobby loads
   * the right profile (it reads the session cookie when you connect).
   */
  rejoin() {
    if (!this.net || !this.code) return;
    this.net.stale = true;
    this.join(this.code, true); // (create: if we were alone, the room may have emptied)
  }

  leave(quiet = false) {
    if (!this.net) return;
    this.net.close();
    this.cleanup();
    if (!quiet) this.hud.toast('You left the lobby. Back to single-player.');
  }

  cleanup() {
    this.net = null;
    this.myId = null;
    this.name = '';
    this.admin = false;
    this.hostId = null;
    for (const id of [...this.remotes.keys()]) this.removeRemote(id);
    this.games?.onState(null);
    this.dayNight?.leftLobby(); // (on your own again, carrying on from the lobby's time)
    this.football.setNet(null);
    this.panel.hidden = true;
    this.setBadge(null);
    try {
      const u = new URL(location.href);
      if (u.searchParams.has('room')) { u.searchParams.delete('room'); history.replaceState(null, '', u); }
    } catch { /* ignore */ }
  }

  setHost(id) {
    this.hostId = id;
    this.games?.renderBox();
    const role = id === this.myId ? 'host' : 'guest';
    if (this.football.net?.role === role) return;
    this.football.setNet({
      role,
      sendKick: (v, p) => this.net?.send({ t: 'kick', v: v.map(r2), p: p.map(r2) }),
      sendReset: () => { this.net?.send({ t: 'kick', reset: 1 }); this.hud.toast('Asked for the ball back in the cage.'); },
      otherBodies: () => [...this.remotes.values()].map((r) => r.body()),
    });
  }

  /* ---------------------------------------------------------------- players */

  addRemote(p) {
    if (p.id === this.myId || this.remotes.has(p.id)) return;
    const r = new RemotePlayer(p, this);
    this.remotes.set(p.id, r);
  }

  removeRemote(id) {
    const r = this.remotes.get(id);
    if (!r) return;
    r.dispose();
    this.remotes.delete(id);
  }

  /** After a map click: tell the others (the server allows one every 3 s). */
  travelled() {
    if (!this.net) return;
    const p = this.player.position;
    this.net.send({ t: 'tp', p: [r2(p.x), r2(p.y), r2(p.z)] });
    this.lastSent = { x: p.x, y: p.y, z: p.z, f: this.player.facing, at: performance.now() };
  }

  /**
   * R: my car (id, I'm driving it) is back on the road at (x, z), facing f. A short jump the server would otherwise
   * correct, so it's announced: the server checks it (shared/protocol.js CAR_RESET) and shows everyone the car there.
   */
  carReset(id, x, z, f) {
    if (!this.net?.open) return;
    const y = this.player.position.y;
    this.net.send({ t: 'rs', v: id, p: [r2(x), r2(y), r2(z)], f: Math.round(f * 1000) / 1000 });
    this.lastSent = { x, y, z, f, car: id, seat: 0, at: performance.now() };
  }

  /** Put on / took off a cosmetic: the save carries it, and the server tells the others. */
  equipChanged() {
    this.saveProfile();
  }

  /** We went into a shop or pub (its id) or came back out (null): our position jumps to the room or the door. */
  enterSpace(s) {
    if (!this.net?.open) return;
    const p = this.player.position;
    this.net.send({ t: 'in', s, p: [r2(p.x), r2(p.y), r2(p.z)] });
    this.lastSent = { x: p.x, y: p.y, z: p.z, f: this.player.facing, at: performance.now() };
  }

  characterChanged() {
    this.net?.send({ t: 'ch', character: this.getCharacterId() });
    this.renderPanel();
  }

  /** For Vehicles: send a message if we're in a lobby. */
  send(msg) {
    if (this.net?.open) this.net.send(msg);
  }

  /** The name of whoever else is driving car `id` right now, or null. */
  driverOf(id) {
    for (const r of this.remotes.values()) if (r.carId === id && !r.seat && !r.away) return r.name;
    return null;
  }

  /** The passenger seats (1–3) other people are sat in, in car `id`. */
  seatsTaken(id) {
    const out = new Set();
    for (const r of this.remotes.values()) if (r.carId === id && r.seat && !r.away) out.add(r.seat);
    return out;
  }

  /** Other players on foot here, for a kick or punch to reach (src/game/Brawl.js): [{ x, z, r, remote: id }]. */
  strikeTargets() {
    const out = [];
    for (const r of this.remotes.values()) {
      if (!r.here || r.away || r.carId !== null || r.ride || !r.object.visible) continue;
      out.push({ x: r.object.position.x, z: r.object.position.z, r: 0.35, remote: r.id });
    }
    return out;
  }

  /** You kicked ('k') or punched ('p'), hitting player `to` (an id) or nobody. */
  /** Skip the night or the day (Z): asks the server to move the lobby's clock on m minutes. */
  sendWait(m) {
    if (!this.net?.open) return false;
    this.net.send({ t: 'wait', m: Math.round(m * 100) / 100 });
    return true;
  }

  sendAct(a, to = null) {
    if (!this.net?.open) return;
    this.sendState(true); // (so the server knows you're really next to them)
    this.net.send(to == null ? { t: 'act', a } : { t: 'act', a, to });
  }

  say(text) {
    if (!this.net || !text.trim()) return;
    this.net.send({ t: 'say', text: text.trim() });
  }

  /** How your job's going (src/game/jobs/Jobs.js report): the lobby server pays what it sees you do (server/jobs.js). */
  job(msg) {
    if (this.net?.open) this.net.send({ t: 'job', ...msg });
  }

  saveProfile() {
    if (!this.net?.open) return;
    this.net.send({ t: 'save', progress: this.profile.data.progress, equipped: this.profile.data.equipped });
  }

  sendState(force = false) {
    if (!this.net?.open) return;
    const p = this.player.position, f = this.player.facing, s = this.player.speed;
    const car = this.vehicles?.myCarId ?? null;
    const seat = car !== null ? this.vehicles?.mySeat || 0 : 0; // (1–3: riding along in someone's car)
    const ride = this.playKit?.netRide() || this.vehicles?.netRide?.() || null; // on a swing, the see-saw, a skateboard… (or a wheelie)
    const l = this.lastSent, now = performance.now();
    const moved = !l || Math.hypot(p.x - l.x, p.y - l.y, p.z - l.z) > 0.02 || Math.abs(f - l.f) > 0.02 || car !== l.car || seat !== l.seat || ride?.r !== l.ride;
    if (!force && !moved && now - l.at < 1000) return; // standing still: a heartbeat a second
    const msg = { t: 'st', p: [r2(p.x), r2(p.y), r2(p.z)], f: Math.round(f * 1000) / 1000, s: Math.round(s * 10) / 10 };
    if (car !== null) { msg.m = 'car'; msg.v = car; if (seat) msg.ps = seat; }
    if (ride) { msg.r = ride.r; if (ride.ra) msg.ra = ride.ra; }
    this.net.send(msg);
    this.lastSent = { x: p.x, y: p.y, z: p.z, f, car, seat, ride: ride?.r, at: now };
  }

  /** Shared play-equipment state (see-saw tilt, roundabout spin): { id: 'seesaw:0', s: [numbers] }. */
  sendPlay(id, s) {
    if (this.net?.open) this.net.send({ t: 'play', id, s });
  }

  /* -------------------------------------------------------------- per frame */

  update(dt, camera) {
    if (!this.net) return;
    this.sendTimer -= dt;
    if (this.sendTimer <= 0) {
      this.sendTimer = 1 / SEND_HZ;
      this.sendState();
    }
    // the ball host shares the ball: 15×/s while it moves, once a second at rest
    // (not during an online Once Bounce match: its ball comes from whoever's turn it is)
    if (this.hostId === this.myId && this.net.open && !this.football.inMatch) {
      this.ballTimer -= dt;
      const b = this.football.ball;
      const moving = b.velocity.lengthSq() > 0.0004 || b.airborne;
      if (this.ballTimer <= 0 && (moving || this.ballTimer < -1)) {
        this.ballTimer = 1 / SEND_HZ;
        this.net.send({ t: 'ball', p: [b.position.x, b.position.y, b.position.z].map(r2), v: [b.velocity.x, b.velocity.y, b.velocity.z].map(r2) });
      }
    }
    const renderAt = performance.now() - INTERP_DELAY;
    for (const r of this.remotes.values()) r.update(dt, camera, renderAt);
  }

  /** The ball host sends the ball's position straight away (cage goals are checked against it). */
  sendBallNow() {
    if (this.hostId !== this.myId || !this.net?.open) return;
    const b = this.football.ball;
    this.net.send({ t: 'ball', p: [b.position.x, b.position.y, b.position.z].map(r2), v: [b.velocity.x, b.velocity.y, b.velocity.z].map(r2) });
    this.ballTimer = 1 / SEND_HZ;
  }

  /** Everyone else's positions (gates don't swing shut on them). */
  positions() {
    return [...this.remotes.values()].filter((r) => r.here).map((r) => r.object.position);
  }

  /**
   * Everyone else out here with us, for the traffic and the crowd: where they are, how fast
   * they're going, and whether they're driving (then their car is in Vehicles.live, solid).
   */
  people() {
    const out = [];
    for (const r of this.remotes.values()) {
      if (!r.here) continue;
      const p = r.object.position;
      out.push({ x: p.x, z: p.z, vx: r.vel.x, vz: r.vel.z, driving: r.carId !== null });
    }
    return out;
  }

  labels() {
    return [...this.remotes.values()].filter((r) => r.ready && !r.labelHidden && !this.games?.hidesLabel?.(r.id)).map((r) => r.label);
  }

  /* ------------------------------------------------------------ lobby panel */

  bindPanel() {
    this.panel = document.getElementById('lobby');
    this.badge = document.getElementById('lobby-state');
    document.getElementById('lobby-copy').addEventListener('click', () => this.copyLink());
    document.getElementById('lobby-leave').addEventListener('click', () => this.leave());
  }

  copyLink() {
    if (!this.code) return;
    const link = inviteLink(this.code);
    navigator.clipboard?.writeText(link).then(
      () => this.hud.toast(`Invite link copied: ${link}`, 5000),
      () => this.hud.toast(`Invite link: ${link}`, 8000),
    );
  }

  setBadge(state) {
    if (!this.badge) return;
    this.badge.textContent = state === 'online' ? '' : state === 'reconnecting' ? 'Reconnecting…' : state === 'connecting' ? 'Connecting…' : '';
  }

  renderPanel() {
    if (!this.net || this.myId === null) return;
    this.panel.hidden = false;
    document.getElementById('lobby-code').textContent = this.code;
    const list = document.getElementById('lobby-players');
    list.innerHTML = '';
    const add = (name, extra, admin) => {
      const li = document.createElement('li');
      li.textContent = name;
      if (admin) li.classList.add('admin-name');
      if (extra) { const s = document.createElement('span'); s.textContent = ` ${extra}`; li.appendChild(s); }
      list.appendChild(li);
    };
    add(`${this.myName || 'You'} (you)`, this.hostId === this.myId ? '· ball' : '', this.admin);
    for (const [id, r] of this.remotes) add(r.name, [r.away ? '· reconnecting' : '', this.hostId === id ? '· ball' : ''].join(' ').trim(), r.label.admin);
    document.getElementById('lobby-count').textContent = `${this.remotes.size + 1}/4`;
    this.games?.renderBox();
  }
}

/** Another player in the lobby: their character, drawn smoothly between position updates. */
class RemotePlayer {
  constructor(p, online) {
    this.online = online;
    this.id = p.id;
    this.name = p.name;
    this.setRecords(p.rec, p.eq);
    this.away = !!p.away;
    this.object = new THREE.Group();
    this.object.name = `remote:${p.id}`;
    this.object.visible = false;
    online.scene.add(this.object);
    this.buffer = [];
    this.facing = p.f || 0;
    this.speed = 0;
    this.vel = { x: 0, z: 0 };
    this.collider = online.world.collision.addDynamicCircle(0, 0, 0.35, { kind: 'person' });
    this.collider.disabled = true;
    // admin: signed in to the admin account (only the server says so, never the character they picked): a gold name
    this.label = { id: `remote-${p.id}`, text: p.name, kind: 'npc', position: new THREE.Vector3(), maxDist: 120, admin: !!p.admin };
    this.ready = false;
    this.carId = null; // the car they're in (Vehicles draws it), or null on foot
    this.seat = 0; // in it: 0 driving, 1–3 a passenger
    this.space = p.in || null; // the shop or pub they're inside (src/game/interiors), or null
    this.here = true; // in the same place as us (both on the street, or in the same building)
    this.setCharacter(p.character);
    if (p.p) this.push({ p: p.p, f: p.f, s: p.s, m: p.m, v: p.v, ps: p.ps, tp: 1, in: p.in });
  }

  async setCharacter(id) {
    this.characterId = id;
    const lib = this.online.library;
    const character = await lib.create(lib.get(id) ? id : lib.playerId);
    if (this.disposed || this.characterId !== id) return;
    if (this.character) this.object.remove(this.character.object);
    this.character = character;
    this.object.add(character.object);
  }

  /** Their best records (friends leaderboard) and the cosmetics they wear (ids). */
  setRecords(rec, eq) {
    this.rec = cleanRecords(rec);
    this.eq = Array.isArray(eq) ? eq.filter((s) => typeof s === 'string').slice(0, 8) : [];
  }

  push(m) {
    const now = performance.now();
    if (m.tp) this.buffer.length = 0; // travelled: jump there, don't slide across the map
    const car = m.m === 'car' && Number.isInteger(m.v) ? m.v : null;
    this.buffer.push({ at: now, x: m.p[0], y: m.p[1], z: m.p[2], f: m.f, s: m.s, car, seat: car !== null && Number.isInteger(m.ps) ? m.ps : 0 });
    if (this.buffer.length > 30) this.buffer.splice(0, this.buffer.length - 30);
    // what they're on (see PlayKit.afterNet, which seats and poses them)
    this.ride = typeof m.r === 'string' ? m.r : null;
    this.rideA = Array.isArray(m.ra) ? m.ra : null;
    this.space = typeof m.in === 'string' ? m.in : null;
  }

  body() {
    const p = this.object.position;
    return { x: p.x, z: p.z, vx: this.vel.x, vz: this.vel.z, r: 0.38 };
  }

  update(dt, camera, renderAt) {
    const b = this.buffer;
    if (!b.length) return;
    let a = b[0], c = b[0];
    for (let i = 0; i < b.length; i++) {
      if (b[i].at <= renderAt) a = b[i];
      if (b[i].at >= renderAt) { c = b[i]; break; }
      c = b[i];
    }
    const span = c.at - a.at;
    const t = span > 0 ? Math.min(1, Math.max(0, (renderAt - a.at) / span)) : 1;
    const pos = this.object.position;
    const px = pos.x, pz = pos.z;
    pos.set(a.x + (c.x - a.x) * t, a.y + (c.y - a.y) * t, a.z + (c.z - a.z) * t);
    let df = c.f - a.f;
    df = Math.atan2(Math.sin(df), Math.cos(df));
    this.facing = a.f + df * t;
    if (dt > 0) { this.vel.x = (pos.x - px) / dt; this.vel.z = (pos.z - pz) / dt; }
    this.speed = THREE.MathUtils.damp(this.speed, c.s ?? 0, 10, dt);
    // drop samples we're well past
    while (b.length > 2 && b[1].at < renderAt) b.shift();
    this.object.visible = true;
    this.ready = !!this.character;
    // in a car: the car is drawn (and is solid) instead of them
    const car = c.car ?? null, seat = car !== null ? c.seat || 0 : 0, vehicles = this.online.vehicles;
    if (car !== this.carId || seat !== this.seat) {
      if (this.carId !== null) vehicles?.remoteRelease(this.id);
      // riding along with me, or in the car I'm sat in: say who got in and out
      const mine = vehicles?.myCarId ?? null;
      if (this.seat && this.carId === mine && mine !== null && !(car === mine && seat)) this.online.hud.toast(`${this.name} got out`);
      if (seat && car === mine && mine !== null && this.carId !== car) this.online.hud.toast(`${this.name} got in`);
      this.carId = car;
      this.seat = seat;
    }
    if (car !== null && !seat && vehicles) vehicles.remoteDrive(this.id, car, pos, this.facing, this.speed, dt);
    // a passenger: sat in the car wherever it's drawn (its driver's position), not trailing behind it
    const ridingIn = seat ? vehicles?.live.get(car) : null;
    if (ridingIn) pos.set(ridingIn.state.x, ridingIn.group.position.y, ridingIn.state.z);
    // inside a shop or pub we're not in: not drawn; seen from the street, their name hangs by its door
    const interiors = this.online.interiors, mine = interiors?.spaceId ?? null;
    this.here = this.space === mine;
    const bike = car !== null && !!vehicles?.live.get(car)?.bike; // (on a bike, you see them riding it)
    if (this.character && this.onBike && !bike) vehicles.offBike(this.character);
    this.onBike = bike && !!this.character;
    if (this.character) this.character.object.visible = (car === null || bike) && this.here;
    this.collider.x = pos.x;
    this.collider.z = pos.z;
    this.collider.disabled = car !== null || !this.here;
    this.label.text = this.away ? `${this.name} (reconnecting)` : this.badge ? `${this.name} · ${this.badge}` : this.name; // badge: a lobby game's tag ('IT', 'Red')
    const door = !this.here && !mine && this.space ? interiors?.doorOf(this.space) : null;
    this.labelHidden = !this.here && !door;
    if (door) {
      this.label.text = `${this.label.text} (inside)`;
      this.label.position.set(door.x, door.y + 2.6, door.z);
      this.character?.update(dt, { speed: 0, camera, facing: this.facing, pose: this.pose });
    } else if (this.character) {
      this.label.position.set(pos.x, pos.y + (car !== null ? 2.4 + seat * 0.4 : this.character.def.height + 0.5), pos.z); // (passengers' names stack above the driver's)
      const wheelie = this.ride === 'bike' ? Number(this.rideA?.[0]) || 0 : 0, lean = this.ride === 'bike' ? Number(this.rideA?.[1]) || 0 : 0;
      if (!bike || !vehicles.seatRemote(this.character, car, dt, wheelie, lean)) this.character.update(dt, { speed: this.speed, camera, facing: this.facing, pose: this.pose });
    }
  }

  dispose() {
    this.disposed = true;
    if (this.carId !== null) this.online.vehicles?.remoteRelease(this.id);
    this.object.removeFromParent();
    this.collider.disabled = true;
    const dyn = this.online.world.collision.dynamic;
    const i = dyn?.indexOf(this.collider);
    if (i >= 0) dyn.splice(i, 1);
  }
}

const r2 = (n) => Math.round(n * 100) / 100;
