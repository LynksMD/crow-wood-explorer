/**
 * Getting spotted somewhere you shouldn't be, and the PCSOs that come for you. No three.js or
 * DOM (heat.test.mjs runs it in Node); Pcso.js draws the officers and moves them through the world.
 *
 *   calm ──(someone watches you up the drainpipe / on the roof long enough)──▶ called
 *   called ──(they're on the phone a few seconds)──▶ chase: two PCSOs arrive and run for the spot
 *   chase: they run at you while they can see you, then search where they last saw you
 *          ──(they reach you on the ground)──▶ caught
 *          ──(they search and don't find you)──▶ calm again ("escaped")
 *
 * A witness notices you faster the closer they are and when you're moving; they only see what's
 * in front of them (anyone very close sees all round), and only with a clear line of sight. Being
 * watched builds their suspicion; out of sight it fades. Halfway they shout (your warning to get
 * out of view); full, they ring it in.
 *
 * update(dt, ctx) takes:
 *   player     { x, z, y (feet), exposed (up the pipe or on the roof), up (off the ground: can't be
 *              caught), moving, hidden (indoors), reach? (m they can catch you from, if not CATCH) }
 *   witnesses  [{ id, x, z, yaw, sharp? }] people who might look up (yaw: the way they face, 0 = -z;
 *              sharp: × how quickly they notice, for someone looking out for trouble)
 *   see(ax, ay, az, bx, by, bz) → true if nothing solid is in between
 *   arrival(x, z) → { x, z } where officers turn up from, for trouble at (x, z)
 *   move(agent, tx, tz, speed, dt) moves agent.x / agent.z towards (tx, tz) round walls
 *   rand       () → [0, 1)
 * and returns this frame's events: { type: 'suspect' | 'call' | 'arrive' | 'seen' | 'lost' | 'caught' | 'escaped', who? }.
 */
export const HEAT = {
  SEE_FAR: 32, // m: further than this a witness can't make you out
  CONE: 0.26, // cos of the half-angle a witness looks across (about ±75°)
  NEAR: 6, // m: closer than this they notice you whichever way they face
  RATE: 0.85, // suspicion a second, right in front of them (less with distance)
  MOVING: 1.3, // × while you're moving about
  DECAY: 0.35, // suspicion lost a second out of sight
  SHOUT_AT: 0.45, // they shout at you
  CALL_TIME: 5, // s on the phone before the PCSOs are sent
  OFFICERS: 2,
  JOG: 4.6, // m/s on their way to the call
  CHASE: 6.4, // m/s after you (a sprint beats it, while your stamina lasts)
  WALK: 1.5,
  EYE: 1.6, // m
  SEE_ALL_ROUND: 11, // m: an officer this close sees you whichever way they face
  SEE_AHEAD: 36, // m: and this far ahead of them (±80°)
  SEE_CONE: 0.17,
  CATCH: 1.15, // m
  LOSE_AFTER: 3.5, // s out of their sight before they stop running straight at you
  SEARCH_TIME: 14, // s hunting round the last place they saw you before giving up
  SEARCH_R: 14, // m
  BELOW: 16, // m: an officer this close to you on the roof knows you're up there
};

export class HeatSim {
  constructor({ rand = Math.random } = {}) {
    this.rand = rand;
    this.rules = HEAT; // (the wanted system has its own for each star: src/game/wanted)
    this.state = 'calm';
    this.sus = new Map(); // witness id (or the witness itself) → { v, shouted }
    this.caller = null; // the witness who rang it in
    this.callT = 0;
    this.spot = null; // { x, z } where they think you are
    this.officers = []; // { id, x, z, yaw, speed, mode: 'respond' | 'chase' | 'search' | 'leave', unseen, searchT, target }
    this.events = [];
    this.everSpotted = false; // (for a "nobody saw you" finish)
  }

  /** Back to calm, officers gone (a new attempt at a mission, or leaving the mode). */
  reset() {
    this.state = 'calm';
    this.sus.clear();
    this.caller = null;
    this.spot = null;
    this.officers.length = 0;
    this.events.length = 0;
    this.everSpotted = false;
  }

  /** How suspicious the most suspicious witness is (0–1), for the HUD. */
  get suspicion() {
    let m = 0;
    for (const s of this.sus.values()) if (s.v > m) m = s.v;
    return m;
  }

  /** Are the PCSOs after you (on their way, chasing or searching)? */
  get wanted() {
    return this.state === 'called' || this.state === 'chase';
  }

  update(dt, ctx) {
    this.events.length = 0;
    if (this.state === 'calm' || this.state === 'called') this.watch(dt, ctx);
    if (this.state === 'called') {
      this.callT -= dt;
      if (this.callT <= 0) this.dispatch(ctx);
    }
    if (this.state === 'chase') this.chase(dt, ctx);
    return this.events;
  }

  /* ------------------------------------------------------------ witnesses */

  watch(dt, { player, witnesses, see }) {
    const live = new Set();
    for (const w of witnesses) {
      const key = w.id ?? w; // (a walker object is its own id)
      live.add(key);
      let s = this.sus.get(key);
      const rate = player.exposed && !player.hidden ? noticeRate(w, player, see) : 0;
      if (!s) {
        if (!rate) continue;
        s = { v: 0, shouted: false };
        this.sus.set(key, s);
      }
      s.v = rate ? Math.min(1, s.v + rate * dt) : Math.max(0, s.v - HEAT.DECAY * dt);
      if (this.state !== 'calm') continue;
      if (!s.shouted && s.v >= HEAT.SHOUT_AT) { s.shouted = true; this.events.push({ type: 'suspect', who: w }); }
      if (s.v >= 1) this.call(w, player);
    }
    for (const id of this.sus.keys()) if (!live.has(id)) this.sus.delete(id); // (walked off, out of the game)
  }

  /** Someone's ringing it in: the officers set off in a few seconds. */
  call(w, player) {
    this.state = 'called';
    this.caller = w;
    this.callT = HEAT.CALL_TIME;
    this.spot = { x: player.x, z: player.z };
    this.everSpotted = true;
    this.events.push({ type: 'call', who: w });
  }

  /** Officers sent to (x, z) with nobody ringing in (the wanted system); more of them, if they're already out. */
  send(x, z, arrival) {
    if (this.state !== 'chase') { this.spot = { x, z }; this.dispatch({ arrival }); return; }
    if (this.officers.length < this.rules.OFFICERS) this.addOfficers(arrival(this.spot.x, this.spot.z));
  }

  dispatch({ arrival }) {
    this.state = 'chase';
    const from = arrival(this.spot.x, this.spot.z);
    this.officers.length = 0;
    this.addOfficers(from);
    // they're told where you were (the roof): if you've already gone, they have to find you
    this.events.push({ type: 'arrive', who: null, x: from.x, z: from.z });
  }

  addOfficers(from) {
    for (let i = this.officers.length; i < this.rules.OFFICERS; i++) {
      const side = i ? 1 : -1;
      this.officers.push({
        id: i, x: from.x + side * 0.9, z: from.z + side * 0.6, yaw: 0, speed: 0,
        mode: 'respond', unseen: 0, searchT: 0, target: null, sawYou: false,
      });
    }
  }

  /* ------------------------------------------------------------ the officers */

  chase(dt, ctx) {
    const { player, move, see } = ctx;
    let anySees = false, caught = false;
    for (const o of this.officers) {
      // up on the roof with them right below, they know where you are (and wait for you to come down)
      const sees = !player.hidden && (officerSees(o, player, see, this.rules) || (player.up && Math.hypot(player.x - o.x, player.z - o.z) < this.rules.BELOW));
      if (sees) {
        anySees = true;
        o.unseen = 0;
        this.spot = { x: player.x, z: player.z };
        if (o.mode !== 'chase' && o.mode !== 'leave') {
          o.mode = 'chase';
          if (!o.sawYou) { o.sawYou = true; this.events.push({ type: 'seen', who: o }); }
        }
      } else {
        o.unseen += dt;
      }
      let tx = o.x, tz = o.z, speed = 0;
      switch (o.mode) {
        case 'respond':
          tx = this.spot.x; tz = this.spot.z; speed = this.rules.JOG;
          // (there, or as near as they can get: the spot may be up on the roof)
          if (Math.hypot(tx - o.x, tz - o.z) < 3 || (o.stuck > 1.5 && Math.hypot(tx - o.x, tz - o.z) < 14)) this.startSearch(o);
          break;
        case 'chase':
          if (o.unseen > this.rules.LOSE_AFTER) { this.startSearch(o); break; }
          // straight at you if they can see you, otherwise to where they last did
          tx = sees ? player.x : this.spot.x; tz = sees ? player.z : this.spot.z;
          speed = this.rules.CHASE;
          if (!sees && Math.hypot(tx - o.x, tz - o.z) < 1.5) this.startSearch(o);
          break;
        case 'search': {
          o.searchT -= dt;
          if (o.searchT <= 0) { o.mode = 'leave'; o.target = null; break; }
          if (!o.target || Math.hypot(o.target.x - o.x, o.target.z - o.z) < 1.2 || o.stuck > 1.5) {
            const a = this.rand() * Math.PI * 2, r = 3 + this.rand() * this.rules.SEARCH_R;
            o.target = { x: this.spot.x + Math.cos(a) * r, z: this.spot.z + Math.sin(a) * r };
            o.stuck = 0;
          }
          tx = o.target.x; tz = o.target.z; speed = this.rules.WALK * 1.6;
          break;
        }
        case 'leave':
          // walk back out the way they came; Pcso.js takes them away once they're out of sight
          tx = o.x + (o.x - this.spot.x); tz = o.z + (o.z - this.spot.z); speed = this.rules.WALK;
          break;
      }
      if (speed > 0) {
        const bx = o.x, bz = o.z;
        move(o, tx, tz, speed, dt);
        const moved = Math.hypot(o.x - bx, o.z - bz);
        o.stuck = moved < speed * dt * 0.25 ? (o.stuck || 0) + dt : 0;
        if (moved > 1e-4) o.yaw = Math.atan2(-(o.x - bx), -(o.z - bz));
        o.speed = moved / Math.max(dt, 1e-4);
      } else {
        o.speed = 0;
      }
      if (sees) o.yaw = Math.atan2(-(player.x - o.x), -(player.z - o.z));
      if (!player.up && !player.hidden && Math.hypot(player.x - o.x, player.z - o.z) < (player.reach ?? this.rules.CATCH)) caught = true;
    }
    if (caught) {
      this.state = 'calm';
      this.sus.clear();
      for (const o of this.officers) { o.mode = 'leave'; o.target = null; }
      this.events.push({ type: 'caught' });
      return;
    }
    if (!anySees && this.officers.every((o) => o.mode === 'search' || o.mode === 'leave') && !this.lostSaid) {
      this.lostSaid = true;
      this.events.push({ type: 'lost' });
    }
    if (anySees) this.lostSaid = false;
    if (this.officers.every((o) => o.mode === 'leave')) {
      this.state = 'calm';
      this.sus.clear();
      this.lostSaid = false;
      this.events.push({ type: 'escaped' });
    }
  }

  startSearch(o) {
    o.mode = 'search';
    o.searchT = this.rules.SEARCH_TIME;
    o.target = null;
  }
}

/** How fast witness w gets suspicious of the player (per second), 0 if they can't see them. */
export function noticeRate(w, player, see) {
  const dx = player.x - w.x, dz = player.z - w.z, d = Math.hypot(dx, dz);
  if (d > HEAT.SEE_FAR) return 0;
  const fx = -Math.sin(w.yaw), fz = -Math.cos(w.yaw);
  const facing = d < 1e-3 ? 1 : (dx * fx + dz * fz) / d;
  if (d > HEAT.NEAR && facing < HEAT.CONE) return 0;
  if (see && !see(w.x, HEAT.EYE, w.z, player.x, player.y + 1.2, player.z)) return 0;
  const near = 1 - d / HEAT.SEE_FAR;
  const ahead = facing >= HEAT.CONE ? 1 : 0.5; // (out of the corner of their eye)
  return HEAT.RATE * (0.25 + 0.75 * near) * ahead * (player.moving ? HEAT.MOVING : 1) * (w.sharp || 1);
}

/** Can officer o see the player? */
export function officerSees(o, player, see, rules = HEAT) {
  const dx = player.x - o.x, dz = player.z - o.z, d = Math.hypot(dx, dz);
  if (d > rules.SEE_AHEAD) return false;
  if (d > rules.SEE_ALL_ROUND) {
    const facing = (dx * -Math.sin(o.yaw) + dz * -Math.cos(o.yaw)) / d;
    if (facing < rules.SEE_CONE) return false;
  }
  return !see || see(o.x, rules.EYE, o.z, player.x, player.y + 1.2, player.z);
}

/**
 * A see(...) for HeatSim from "is (x, y, z) inside something solid?": samples the line every
 * metre or so, leaving out the last bit by each end (people stand right against walls).
 */
export function lineOfSight(solid, ax, ay, az, bx, by, bz) {
  const d = Math.hypot(bx - ax, bz - az);
  const n = Math.max(2, Math.ceil(d / 0.9));
  for (let i = 1; i < n; i++) {
    const t = i / n;
    if (t * d < 0.6 || (1 - t) * d < 0.6) continue;
    if (solid(ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t)) return false;
  }
  return true;
}
