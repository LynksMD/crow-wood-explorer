/**
 * Online lobby protocol, shared by the game (src/net) and the room server (server/).
 * Messages are small JSON objects with a `t` (type) field. See docs/online.md.
 *
 * client → server
 *   hello  { character, token?, create }             join (create: make the lobby if it's empty). Any `name` sent is ignored:
 *                                                     the server names you (your account's username, or "Guest N")
 *   st     { p:[x,y,z], f, s, m?, v? }               my position, facing, speed, mode ('car' + v: the car's id while driving)
 *   car    { i, p:[x,y,z], r, u?:[vx,vz], k? }       I left car i here, facing r (u: still rolling; sent again when it stops; k:1 still locked: a parked car I shunted)
 *   tp     { p:[x,y,z] }                             I travelled (map click); rate-limited
 *   rs     { v, p:[x,y,z], f }                       R: I put car v (I'm driving it) back on the road, at p facing f: a short jump
 *                                                     the speed check wouldn't believe, so it's announced (CAR_RESET has its limits)
 *   kick   { v:[vx,vy,vz], p:[x,y,z] } | { reset:1 } I kicked the ball / asked for it back
 *   ball   { p:[x,y,z], v:[vx,vy,vz] }               ball state (only from the ball host)
 *   say    { text }                                  chat line
 *   ch     { character }                             I switched character
 *   gate   { i, open }                               I opened/closed a gate
 *   play   { id, s:[n…] }                            shared play-equipment state ('seesaw:0' tilt, 'roundabout:1' spin)
 *   (st also carries r?, ra?: what I'm on, e.g. r 'swing:2/1' (item/seat), 'p:Hang' (a pose), 'skate'; ra its angles)
 *   save   { progress, equipped }                    my saved progress (kept between sessions)
 *   kp     { p:[x,z], f, h, s, g, v?, c?, u? }       host only, ≤ 10/s: the park keeper (src/game/DayNight.js): where he is, facing f,
 *                                                     torch heading h, state s (KEEPER_STATES index), g gates locked (bits),
 *                                                     v [x,z,r] his van while it's out, c the id he's chasing, u [[id, suspicion 0…1]…],
 *                                                     l [n, line]: the last thing he said (KEEPER_LINES index; n counts up), w seconds into his prayers,
 *                                                     y metres up, climbing a fence (keeperNav.js)
 *   kc     { id }                                    host only: the keeper caught player id (they must be near him)
 *   sd     { a:'start' } | { a:'hit', k, b? } | { a:'end', won }   my showdown with the keeper (src/game/Showdown.js): just caught (kc), or the host's own;
 *                                                     hit: a punch or kick (k) that landed on him (b:1 he blocked it); a win needs enough of them
 *   wait   { m }                                     anyone: skip the night (to the morning) or the day (to just before 8 pm), moving this lobby's park clock on m minutes (WAIT_LIMITS)
 *   in     { s, p:[x,y,z] }                          I went into building s ('pub:w350342616'; a shop, takeaway, pub or a friend's house) and am now at p in its room, or (s null) came back out onto the street at p
 *
 * server → client
 *   welcome { id, name: what you're called here, token, code, max, host, players:[…], profile, cars:[{ i, p, r }], clock: the park clock now (parkClock), keeper: last kp or null, account }
 *   (welcome.account: { username } when this connection is signed in to an account, else null. The server alone decides
 *    that, from the session cookie on the WebSocket handshake (server/worker.js, docs/accounts.md); nothing in hello can
 *    claim it. A signed-in player's profile is the account's lobby-verified progress, and their saves go back there;
 *    a guest's profile is keyed by token as before)
 *   kp { … } (the keeper, from the host) · kc {} (the keeper caught you) · sd { a, id, won? } (player id's showdown with him; won: he's out for the night)
 *   (welcome.down: someone beat the keeper tonight, so the park's open)
 *   (welcome.admin / a player's admin: 1: signed in to an admin account (ADMIN_ACCOUNTS): the name glows gold. Only the
 *    server sets it, from the account; picking Patrick, the admin character, doesn't)
 *   clock { clock, id }   player id skipped the night or the day: the lobby's park clock is now `clock` (minutes since Monday 00:00)
 *   full { max } · nolobby {} · bad { why }
 *   join { player } · leave { id } · away { id } · back { id } · host { id }
 *   pl { id, p, f, s, m, v?, tp?, in? } (in: the building they're inside) · fix { p } · car { i, p, r, u?, k? } · carx { i } (someone else is driving car i) · kick { id, v, p } | { id, reset:1 } · ball { p, v } · say { id, text } · ch { id, character } · gate { i, open } · play { id, s }
 *   rec { id, rec, eq }   someone's best records (shared/records.js) and the cosmetics they wear; players in join/welcome carry rec + eq too
 */

export const PROTOCOL_VERSION = 1;
export const MAX_PLAYERS = 4;
export const GRACE_MS = 30000; // a dropped player keeps their slot this long
export const SEND_HZ = 15; // position updates per second
export const MAP_LIMIT = 640; // metres from the centre (the map is ±560 m)
export const MAX_MSG_BYTES = 4096;
export const NAME_MAX = 16;
/** Accounts (usernames, lower case) whose name glows gold online: the game's admin. Only the server decides it. */
export const ADMIN_ACCOUNTS = ['patrick'];
export const isAdminAccount = (username) => typeof username === 'string' && ADMIN_ACCOUNTS.includes(username.toLowerCase());
// Fastest legitimate movement per mode (m/s), with slack for frame hitches; travel uses `tp`.
export const MODE_SPEED = { walk: 13, car: 40 };
/**
 * R in a car (src/game/Vehicles.js backOnRoad), online: the car jumps onto the nearest road. The server takes that
 * jump (`rs`) only from the driver, with the car (nearly) stopped (its last reported speed at most `maxSpeed` m/s),
 * at most `reach` metres from where it last saw them, and not more than once every `every` ms. It allows it during
 * lobby games too (it's not map travel), as long as the game allows the spot (the race grid, no cars in tag).
 */
export const CAR_RESET = { reach: 20, maxSpeed: 4, every: 3000 };
// Shop and pub interiors are built past the map's east edge (src/game/interiors/rooms.js, x ≈ 600):
// positions inside one are east of this line, and you leave one close to where you went in.
export const ROOM_MIN_X = 575;

// The park's clock (src/game/DayNight.js): one clock for everyone, worked out from real time, so
// day and night come at the same moment in every game and every lobby. An hour on it goes by every
// 10 real minutes (a day every 4 real hours). It counts minutes through the week (0 = Monday 00:00),
// so everyone also agrees which day it is (a week every 28 real hours). Online, the server's time is
// the one that counts (welcome.clock), so a browser whose own clock is off still agrees.
export const CLOCK_SPEED = 6; // game seconds per real second
export const CLOCK_START = 17 * 60; // the late afternoon the park was built in (Story Mode holds it there)
export const WEEK = 7 * 1440;
export const EPOCH_DAY = 3; // 1 Jan 1970 was a Thursday (Monday = 0)
/** The park's clock at real time `ms` (Unix ms): minutes since Monday 00:00, the same for everyone. */
export function parkClock(ms) {
  return ((((ms / 60000) * CLOCK_SPEED + EPOCH_DAY * 1440) % WEEK) + WEEK) % WEEK;
}
/**
 * Skipping time online (`wait`, anyone in a lobby can): it moves that lobby's clock on, at most `max`
 * minutes, to land in the morning (night skipped) or the early evening (day skipped): one of the
 * `land` windows, [from, to) minutes into the day. Not more than once every `every` ms per lobby, so
 * two people pressing Z at once don't skip twice, and a lobby can't be flooded with clock jumps.
 */
// (the morning window starts just before the gates open, so a skip can never land in the dark: nobody can flick the
// whole lobby between day and night every 3 s)
export const WAIT_LIMITS = { max: 16 * 60, land: [[7 * 60 + 55, 11 * 60], [17 * 60, 20 * 60]], every: 3000 };
/** Minutes since Monday 00:00 on a clock that read `m` at time `at` (ms), now (ms). */
export function clockNow({ m, at }, now) {
  return ((m + ((now - at) / 1000) * CLOCK_SPEED / 60) % WEEK + WEEK) % WEEK;
}
/**
 * What the park keeper is doing (kp.s): van = driving in, pray = at his prayers on the pitch,
 * leave = walking back to his van in the morning, away = driving off.
 */
export const KEEPER_STATES = ['off', 'van', 'walk', 'lock', 'look', 'patrol', 'investigate', 'chase', 'pray', 'leave', 'away', 'fight'];
/** The park's hours on its clock (minutes after midnight): the gates are locked from SHUT till OPEN. */
export const PARK_HOURS = { SHUT: 20 * 60, OPEN: 8 * 60 };
/** Which night it is on the park clock (one number for each, 8 am to 8 am), and whether the gates are locked. */
export const nightOf = (m) => Math.floor(((((m - PARK_HOURS.OPEN) % WEEK) + WEEK) % WEEK) / 1440);
export const parkShutAt = (m) => { const d = ((m % 1440) + 1440) % 1440; return d >= PARK_HOURS.SHUT || d < PARK_HOURS.OPEN; };
export const FIGHT_MIN_MS = 4000; // a showdown can't be won quicker than this (he takes a dozen hits)
export const KEEPER_LINES_MAX = 64; // his lines (src/game/DayNight.js SAY) are sent by number
export const KEEPER_REACH = 6; // metres: a catch counts this close to where the host last said he was (lag slack)
export const ROOM_EXIT_RANGE = 30;

/** A building id for `in` ('pub:w350342616', 'shop:w1354519470-0'), or null. */
export function cleanSpace(s) {
  return typeof s === 'string' && /^(?:shop|takeaway|pub|house):[a-z0-9_-]{1,40}$/.test(s) ? s : null;
}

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

// Control characters; zero-width and direction-flipping characters (they hide or reverse text: "Paddy" lookalikes,
// a chat line that reads backwards; the emoji joiner U+200D and emoji style selectors stay); and pile-ups of accents
// that scribble over the screen ("zalgo").
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u180e\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0]/g;
const ZALGO = /(\p{M}{3})\p{M}+/gu;

/** Chat text: no invisible or direction-flipping characters, no accent pile-ups, at most `max` characters. */
export function cleanText(text, max = 140) {
  return String(text ?? '').normalize('NFC').replace(INVISIBLE, '').replace(ZALGO, '$1').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function cleanName(name) {
  const s = cleanText(name, 64).replace(/[<>]/g, '').trim().slice(0, NAME_MAX);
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

/** What a player is on (see src/game/playground): 'swing:2/1', 'p:Hang', 'skate' (or null). */
export function cleanRide(r) {
  return typeof r === 'string' && /^(?:[a-z]{2,12}:\d{1,4}\/\d|p:[A-Z][a-z]{1,8}|skate)$/.test(r) ? r : null;
}

/** A short array of finite, modest numbers (equipment angles and spins), or null. */
export function cleanNums(a, n = 4, max = 100) {
  if (!Array.isArray(a) || !a.length || a.length > n) return null;
  const out = a.map(Number);
  return out.every((x) => Number.isFinite(x) && Math.abs(x) <= max) ? out.map((x) => Math.round(x * 1000) / 1000) : null;
}

/** A play-equipment id like 'seesaw:0'. */
export const PLAY_ID = /^[a-z]{2,12}:\d{1,4}$/;

/*
 * Lobby games (server/games.js referees them; src/game/lobby plays them). The lobby host
 * starts one from the lobby box; everyone connected joins in.
 *
 * client → server
 *   g { a:'start', k:'bounce'|'tag'|'race'|'cage'|'hide', setup }   host only. setup: tag { arena:[[x,z]…] },
 *                                                     race { route:[{ p:[x,z], n }…] }, cage { goals:[[x,z],[x,z]] },
 *                                                     hide { areas:[[[x,z]…], …] (The Bongs, Crowy), start:[x,z] (The Den) }
 *   g { a:'stop' }  host only · g { a:'quit' }  sit this one out
 *   Once Bounce: g { a:'serve' } · { a:'tap', q } · { a:'kick', p, v } · { a:'land', in, h } · { a:'fence' }
 *                · { a:'ball', p, v } (the player whose turn it is streams the ball)
 *                · { a:'seen', in, h } | { a:'seen', fence:1 } (the other player's game: where it saw that ball land)
 *   tag: g { a:'tag', id }   race: g { a:'cp', i }   cage: g { a:'goal', g } (ball host only)
 *   hide and seek: g { a:'find', id }   a seeker found someone (touched them, or looked in the spot they're in)
 *
 * server → client
 *   g { g: state | null }   the whole game state, after every change (also in welcome as `game`)
 *   ge { e, … }             something happened: serve, tap, kick, bounce, point, replay, over, tag, cp, finish, goal,
 *                           found { by, id }, shout { at:[[x,z]…] } (where the hiders are, roughly), end
 *   gb { p, v }             Once Bounce ball from the player whose turn it is
 *   gno { why }             the host's start was refused
 *   (while a game needs it, the server lets each player make one `tp` without the 3 s wait: the warp)
 */
export const GAME_KINDS = ['bounce', 'tag', 'race', 'cage', 'hide'];
export const GAME = {
  readyMs: 4000, // countdown before a game starts (everyone moves to their spot)
  overMs: 20000, // results stay up this long
  tagMs: 180000, // a round of tag
  tagReach: 2.6, // metres: a tag counts this close (server check, with lag slack)
  tagTouch: 1.4, // metres: the game tags when you get this close
  tagImmuneMs: 3000, // no tag-backs for this long
  arenaMargin: 4, // metres outside the tag arena before the server puts you back
  raceGridMs: 8000, // getting into the cars before the lights go green
  raceCpR: 12, // checkpoint radius (metres)
  raceGridR: 40, // metres: once on the grid (by the start), racers stay this close to it till the lights go green
  raceAfterFirstMs: 45000, // the rest get this long after the winner finishes
  raceMaxMs: 360000,
  cageGoals: 5, // first to
  cageMs: 240000, // or most goals after this long
  cageKickoffMs: 3000,
  ballJumpMs: 1500, // a ball that jumped further than it can fly (a teleport) can't score or land for this long
  bounceStuckMs: 10000, // a ball nobody touches this long replays the point
  bounceServeMs: 20000, // not serving this long gives the point away
  bounceWitnessMs: 1500, // a landing that wins its reporter the point waits this long for the other game's view (seen)
  bounceDisputes: 2, // a witness who disagrees more often than this in a match isn't asked again that match
  hideMs: 45000, // hide and seek: the seeker counts (eyes shut) while everyone else hides
  seekMs: 240000, // then has this long to find them all
  hideShoutMs: 30000, // every hider shouts "Coo-ee!" this often (the server says roughly where from)
  hideShoutBlur: 16, // metres: how far off that "roughly" can be
  findReach: 4.5, // metres: a find counts this close (server check, with lag slack)
  countRoam: 4, // metres: the seeker can't wander further than this while counting
};
