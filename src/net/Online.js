import * as THREE from 'three';
import { NetClient } from './NetClient.js';
import { SEND_HZ, makeRoomCode, normaliseCode } from '../../shared/protocol.js';

const INTERP_DELAY = 120; // ms: other players are drawn this far in the past, so movement is smooth
const TOKEN_KEY = 'explorer.token';
const NAME_KEY = 'explorer.name';
const PROFILE_KEY = 'explorer.profile';

/** Where lobbies live: VITE_LOBBY_URL if set at build time, otherwise the same host as the game. */
export function lobbyUrl(code) {
  const base = import.meta.env.VITE_LOBBY_URL;
  if (base) return `${base.replace(/\/$/, '')}/room/${code}`;
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/room/${code}`;
}

export function inviteLink(code) {
  return `${location.origin}${location.pathname}?room=${code}`;
}

/** Saved progress + equipped items (kept in the browser, and on the lobby server when online). */
export class Profile {
  constructor() {
    this.data = { progress: {}, equipped: [] };
    try { Object.assign(this.data, JSON.parse(localStorage.getItem(PROFILE_KEY) || '{}')); } catch { /* ignore */ }
    this.onChange = null;
  }

  /** Keeps the best of what this browser and the server remember. */
  merge(remote) {
    if (!remote) return;
    for (const [k, v] of Object.entries(remote.progress || {})) {
      const mine = this.data.progress[k];
      this.data.progress[k] = typeof v === 'number' && typeof mine === 'number' ? Math.max(v, mine) : mine ?? v;
    }
    if (!this.data.equipped?.length && remote.equipped?.length) this.data.equipped = remote.equipped;
    this.store();
  }

  add(key, n = 1) {
    this.data.progress[key] = (this.data.progress[key] || 0) + n;
    this.store();
    this.onChange?.();
  }

  store() {
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify(this.data)); } catch { /* ignore */ }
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
    try { this.token = localStorage.getItem(TOKEN_KEY) || null; } catch { this.token = null; }
    profile.onChange = () => this.saveProfile();
    if (world.gates) world.gates.onToggle = (i, open) => this.net?.send({ t: 'gate', i, open });
    this.bindPanel();
  }

  get active() {
    return !!this.net;
  }

  get savedName() {
    try { return localStorage.getItem(NAME_KEY) || ''; } catch { return ''; }
  }

  /* ------------------------------------------------------------ join / leave */

  create(name) {
    return this.join(makeRoomCode(), name, true);
  }

  join(codeInput, name, create = false) {
    const code = normaliseCode(codeInput);
    if (!code) return { error: 'That code doesn\'t look right. Codes look like CROW-AB2CD.' };
    if (this.net) this.leave(true);
    try { localStorage.setItem(NAME_KEY, name); } catch { /* ignore */ }
    this.code = code;
    const net = new NetClient({ url: lobbyUrl(code), hello: { name, character: this.getCharacterId(), token: this.token, create } });
    this.net = net;
    net.on('status', ({ state, why }) => {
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
    net.on('join', ({ player }) => { this.addRemote(player); this.hud.toast(`${player.name} joined the lobby`); this.renderPanel(); });
    net.on('leave', ({ id }) => { const r = this.remotes.get(id); if (r) this.hud.toast(`${r.name} left the lobby`); this.removeRemote(id); this.renderPanel(); });
    net.on('away', ({ id }) => { const r = this.remotes.get(id); if (r) { r.away = true; this.renderPanel(); } });
    net.on('back', ({ id, name, character }) => { const r = this.remotes.get(id); if (r) { r.away = false; r.name = name; if (character !== r.characterId) r.setCharacter(character); this.renderPanel(); } });
    net.on('host', ({ id }) => this.setHost(id));
    net.on('ch', ({ id, character }) => this.remotes.get(id)?.setCharacter(character));
    net.on('gate', ({ i, open }) => { const g = this.world.gates?.gates[i]; if (g) this.world.gates.toggle(g, open, true); });
    net.on('pl', (m) => this.remotes.get(m.id)?.push(m));
    net.on('fix', ({ p }) => {
      this.player.position.set(p[0], p[1], p[2]);
      this.player.velocity.set(0, 0, 0);
      this.lastSent = null;
    });
    net.on('kick', (m) => {
      if (m.reset) { this.football.ball.place(...this.football.home); return; }
      this.football.applyRemoteKick(m.v, m.p);
    });
    net.on('ball', (m) => this.football.netBall(m.p, m.v));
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
    this.token = m.token;
    try { localStorage.setItem(TOKEN_KEY, m.token); } catch { /* ignore */ }
    // on a reconnect, rebuild everyone from the server's list
    for (const id of [...this.remotes.keys()]) if (!m.players.some((p) => p.id === id)) this.removeRemote(id);
    for (const p of m.players) if (!this.remotes.has(p.id)) this.addRemote(p);
    this.setHost(m.host);
    this.profile.merge(m.profile);
    this.saveProfile();
    this.lastSent = null;
    this.sendState(true);
    this.renderPanel();
    if (first) {
      const others = m.players.length;
      this.hud.toast(others ? `Joined lobby ${m.code}. ${others} other player${others > 1 ? 's' : ''} here.` : `Lobby ${m.code} is ready. Send your friends the link (Copy link, top left).`, 6000);
    } else {
      this.hud.toast('Reconnected.');
    }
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
    this.hostId = null;
    for (const id of [...this.remotes.keys()]) this.removeRemote(id);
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

  characterChanged() {
    this.net?.send({ t: 'ch', character: this.getCharacterId() });
  }

  say(text) {
    if (!this.net || !text.trim()) return;
    this.net.send({ t: 'say', text: text.trim() });
  }

  saveProfile() {
    if (!this.net?.open) return;
    this.net.send({ t: 'save', progress: this.profile.data.progress, equipped: this.profile.data.equipped });
  }

  sendState(force = false) {
    if (!this.net?.open) return;
    const p = this.player.position, f = this.player.facing, s = this.player.speed;
    const l = this.lastSent, now = performance.now();
    const moved = !l || Math.hypot(p.x - l.x, p.y - l.y, p.z - l.z) > 0.02 || Math.abs(f - l.f) > 0.02;
    if (!force && !moved && now - l.at < 1000) return; // standing still: a heartbeat a second
    this.net.send({ t: 'st', p: [r2(p.x), r2(p.y), r2(p.z)], f: Math.round(f * 1000) / 1000, s: Math.round(s * 10) / 10 });
    this.lastSent = { x: p.x, y: p.y, z: p.z, f, at: now };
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
    if (this.hostId === this.myId && this.net.open) {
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

  /** Everyone else's positions (gates don't swing shut on them). */
  positions() {
    return [...this.remotes.values()].map((r) => r.object.position);
  }

  labels() {
    return [...this.remotes.values()].filter((r) => r.ready).map((r) => r.label);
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
    const add = (name, extra) => {
      const li = document.createElement('li');
      li.textContent = name;
      if (extra) { const s = document.createElement('span'); s.textContent = ` ${extra}`; li.appendChild(s); }
      list.appendChild(li);
    };
    add(`${this.savedName || 'You'} (you)`, this.hostId === this.myId ? '· ball' : '');
    for (const [id, r] of this.remotes) add(r.name, [r.away ? '· reconnecting' : '', this.hostId === id ? '· ball' : ''].join(' ').trim());
    document.getElementById('lobby-count').textContent = `${this.remotes.size + 1}/4`;
  }
}

/** Another player in the lobby: their character, drawn smoothly between position updates. */
class RemotePlayer {
  constructor(p, online) {
    this.online = online;
    this.id = p.id;
    this.name = p.name;
    this.away = !!p.away;
    this.object = new THREE.Group();
    this.object.name = `remote:${p.id}`;
    this.object.visible = false;
    online.scene.add(this.object);
    this.buffer = [];
    this.facing = p.f || 0;
    this.speed = 0;
    this.vel = { x: 0, z: 0 };
    this.collider = online.world.collision.addDynamicCircle(0, 0, 0.35);
    this.collider.disabled = true;
    this.label = { id: `remote-${p.id}`, text: p.name, kind: 'npc', position: new THREE.Vector3(), maxDist: 120 };
    this.ready = false;
    this.setCharacter(p.character);
    if (p.p) this.push({ p: p.p, f: p.f, s: p.s, tp: 1 });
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

  push(m) {
    const now = performance.now();
    if (m.tp) this.buffer.length = 0; // travelled: jump there, don't slide across the map
    this.buffer.push({ at: now, x: m.p[0], y: m.p[1], z: m.p[2], f: m.f, s: m.s });
    if (this.buffer.length > 30) this.buffer.splice(0, this.buffer.length - 30);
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
    this.collider.x = pos.x;
    this.collider.z = pos.z;
    this.collider.disabled = false;
    this.label.text = this.away ? `${this.name} (reconnecting)` : this.name;
    if (this.character) {
      this.label.position.set(pos.x, pos.y + this.character.def.height + 0.5, pos.z);
      this.character.update(dt, { speed: this.speed, camera, facing: this.facing });
    }
  }

  dispose() {
    this.disposed = true;
    this.object.removeFromParent();
    this.collider.disabled = true;
    const dyn = this.online.world.collision.dynamic;
    const i = dyn?.indexOf(this.collider);
    if (i >= 0) dyn.splice(i, 1);
  }
}

const r2 = (n) => Math.round(n * 100) / 100;
