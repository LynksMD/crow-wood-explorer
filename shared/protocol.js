/**
 * Online lobby protocol, shared by the game (src/net) and the room server (server/).
 * Messages are small JSON objects with a `t` (type) field. See docs/online.md.
 *
 * client → server
 *   hello  { name, character, token?, create }       join (create: make the lobby if it's empty)
 *   st     { p:[x,y,z], f, s, m? }                   my position, facing, speed, mode
 *   tp     { p:[x,y,z] }                             I travelled (map click); rate-limited
 *   kick   { v:[vx,vy,vz], p:[x,y,z] } | { reset:1 } I kicked the ball / asked for it back
 *   ball   { p:[x,y,z], v:[vx,vy,vz] }               ball state (only from the ball host)
 *   say    { text }                                  chat line
 *   ch     { character }                             I switched character
 *   gate   { i, open }                               I opened/closed a gate
 *   save   { progress, equipped }                    my saved progress (kept between sessions)
 *
 * server → client
 *   welcome { id, token, code, max, host, players:[…], profile }
 *   full { max } · nolobby {} · bad { why }
 *   join { player } · leave { id } · away { id } · back { id } · host { id }
 *   pl { id, p, f, s, m, tp? } · fix { p } · kick { id, v, p } | { id, reset:1 } · ball { p, v } · say { id, text } · ch { id, character } · gate { i, open }
 */

export const PROTOCOL_VERSION = 1;
export const MAX_PLAYERS = 4;
export const GRACE_MS = 30000; // a dropped player keeps their slot this long
export const SEND_HZ = 15; // position updates per second
export const MAP_LIMIT = 640; // metres from the centre (the map is ±560 m)
export const MAX_MSG_BYTES = 4096;
export const NAME_MAX = 16;
// Fastest legitimate movement per mode (m/s), with slack for frame hitches; travel uses `tp`.
export const MODE_SPEED = { walk: 13, car: 40 };

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
export const ROOM_CODE = /^CROW-[A-HJ-NP-Z2-9]{5}$/;

export function makeRoomCode(rand = Math.random) {
  let s = 'CROW-';
  for (let i = 0; i < 5; i++) s += CODE_CHARS[Math.floor(rand() * CODE_CHARS.length)];
  return s;
}

/** Normalises what someone types (letters only, any case, with or without the CROW- prefix). */
export function normaliseCode(input) {
  const raw = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const body = raw.startsWith('CROW') ? raw.slice(4) : raw;
  const code = `CROW-${body}`;
  return ROOM_CODE.test(code) ? code : null;
}

export function cleanName(name) {
  const s = String(name || '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  return s || null;
}

export function cleanCharacter(id) {
  const s = String(id || '');
  return /^[a-z0-9_-]{1,32}$/i.test(s) ? s : null;
}

/** A finite 3-vector inside the map (or null). */
export function cleanPos(p) {
  if (!Array.isArray(p) || p.length !== 3) return null;
  const [x, y, z] = p.map(Number);
  if (![x, y, z].every(Number.isFinite)) return null;
  if (Math.abs(x) > MAP_LIMIT || Math.abs(z) > MAP_LIMIT || y < -30 || y > 80) return null;
  return [round(x), round(y), round(z)];
}

export function cleanVec(v, max) {
  if (!Array.isArray(v) || v.length !== 3) return null;
  const a = v.map(Number);
  if (!a.every(Number.isFinite) || Math.hypot(...a) > max) return null;
  return a.map(round);
}

export const round = (n) => Math.round(n * 100) / 100;
