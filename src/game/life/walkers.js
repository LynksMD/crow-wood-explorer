import { laneAt } from './network.js';
import { STRUCK_SHOUTS, FLOORED_SHOUTS, FIGHT_SHOUTS } from '../strike.js';

/**
 * Ambient pedestrians and dog walkers on the pavements and footpaths (network.js), with no
 * three.js or DOM (walkers.test.mjs runs it in Node). Life.js draws them.
 *
 * Each walker follows a lane (path layer) at an offset on the pavement or to one side of a
 * footpath, and its body chases that point (steer layer), so corners and road crossings come
 * out smooth. A small FSM picks what they're doing:
 *
 *   walk ──(now and then)──▶ pause ──▶ walk                (look at their phone; the dog sniffs)
 *   any ──(car theft / alarm / reckless driving / a fight nearby)──▶ flee ──▶ walk
 *   any ──(car about to hit them)──▶ dodge ──▶ flee
 *   any ──(hit by a car)──▶ down ──▶ getup ──▶ flee
 *   any ──(punched: src/game/Brawl.js)──▶ reel ──▶ flee      (kicked, or punched three times: down ──▶ …)
 *   held (being dragged out of their car: Vehicles.js moves them) ──(thrown)──▶ down ──▶ …
 *
 * A dog walker has a dog on a lead: it trots beside them, sniffs when they stop, wags at you.
 */

const WALK = [1.15, 1.55]; // m/s
const RUN = 3.7;
const LEAD = 1.9; // m
const FLEE_TIME = [4, 7];
const SHOUT_CD = 2.5; // s between shouts from any one walker
const BODY = 0.3; // m: how close a walker's middle gets to a car's bodywork

export const FLEE_SHOUTS = ['Oi! That\'s not your car!', 'Someone call the police!', 'He\'s nicking it!', 'Leave it, you!', 'I\'ve seen your face!'];
export const RECKLESS_SHOUTS = ['Slow down!', 'There\'s kids round here!', 'Watch where you\'re going!', 'You maniac!'];
export const HIT_SHOUTS = ['You could\'ve killed me!', 'Ow! My hip!', 'Are you blind?!'];
export const GREETINGS = ['Alright?', 'Hiya.', 'Y\'alright, love?', 'Nice day for it.', 'Mornin\'.'];

export class WalkerSim {
  /**
   * net: Network of walkable ways (pedestrians walk either way);
   * sidewalkOf(road) → { left, right, verge } pavement widths (roads.js sidewalks()).
   */
  constructor(net, { rand = Math.random, sidewalkOf = () => ({ left: 0, right: 0, verge: 0 }) } = {}) {
    this.net = net;
    this.rand = rand;
    this.sidewalkOf = sidewalkOf;
    this.walkers = [];
    this.events = []; // { type: 'shout', walker, text } | { type: 'bark', walker }
    this.weight = (l) => (l.edge.road.kind === 'major' ? 0.7 : l.edge.road.kind === 'service' ? 0.35 : l.rank === 0 ? 2.2 : 1.2);
    this.dogWeight = (l) => (l.rank === 0 ? 5 : l.edge.road.kind === 'major' ? 0.3 : 1);
  }

  spawn(lane, s, { dog = false } = {}) {
    const r = this.rand;
    const w = {
      lane, s, side: r() < 0.5 ? 1 : -1, lat: 0, bias: 0,
      x: 0, z: 0, yaw: 0, speed: 0, base: WALK[0] + r() * (WALK[1] - WALK[0]),
      phase: r() * 6.28, mode: 'walk', t: 0, nextPause: 15 + r() * 40,
      fall: 0, // 0 standing … 1 flat on the ground
      fallYaw: 0, shoutCd: 0, greeted: false,
      dog: dog ? { x: 0, z: 0, yaw: 0, speed: 0, phase: r() * 6.28, nod: 0, wag: 1, side: r() < 0.5 ? 1 : -1, sniff: 0 } : null,
    };
    w.lat = this.latFor(w);
    const p = laneAt(lane, s, w.lat);
    w.x = p.x; w.z = p.z; w.yaw = Math.atan2(-p.dx, -p.dz);
    if (w.dog) { w.dog.x = p.x - p.dx * 1.2 + p.dz * 0.6; w.dog.z = p.z - p.dz * 1.2 - p.dx * 0.6; w.dog.yaw = w.yaw; }
    this.walkers.push(w);
    return w;
  }

  remove(w) {
    const i = this.walkers.indexOf(w);
    if (i >= 0) this.walkers.splice(i, 1);
  }

  /** Sideways offset from the way's centre line (+ = left of travel): the pavement, or one side of a path. */
  latFor(w) {
    const lane = w.lane, road = lane.edge.road;
    if (road.kind === 'major' || road.kind === 'minor' || road.kind === 'service') {
      const sw = this.sidewalkOf(road);
      const hw = road.width / 2;
      const left = lane.dir > 0 ? sw.left : sw.right, right = lane.dir > 0 ? sw.right : sw.left;
      const off = (wid) => hw + 0.3 + (sw.verge || 0) + wid / 2;
      if (w.side > 0) return left ? off(left) : right ? -off(right) : hw - 0.5;
      return right ? -off(right) : left ? off(left) : -(hw - 0.5);
    }
    return w.side * Math.min(0.5, road.width * 0.2);
  }

  /** Turn round on the spot (lane reversed), e.g. to run away from something. */
  turnAround(w) {
    const back = w.lane.reverse;
    if (!back) return;
    w.s = w.lane.len - w.s;
    w.lane = back;
    w.side = -w.side; // same pavement, now on the other hand
    w.lat = this.latFor(w);
  }

  /**
   * ctx: { player: { x, z, speed }, cars: [{ x, z, vx, vz, r, reckless }] (moving cars: the player's,
   * traffic, loose ones), alarm: { x, z, r, kind: 'theft' | 'reckless' | 'fight' } | null }
   */
  step(dt, ctx = {}) {
    const player = ctx.player;
    for (const w of this.walkers) {
      w.t += dt;
      w.shoutCd -= dt;
      this.react(w, ctx);
      let target = 0;
      switch (w.mode) {
        case 'walk':
          target = w.base;
          if ((w.nextPause -= dt) <= 0) { w.mode = 'pause'; w.t = 0; w.pauseFor = 2 + this.rand() * 4; }
          break;
        case 'pause':
          if (w.t > w.pauseFor) { w.mode = 'walk'; w.nextPause = 20 + this.rand() * 45; }
          break;
        case 'flee':
          target = RUN;
          if (w.t > w.fleeFor) { w.mode = 'walk'; w.nextPause = 10 + this.rand() * 30; }
          break;
        case 'dodge':
          target = 0;
          if (w.t > 0.55) { w.mode = 'flee'; w.t = 0; w.fleeFor = 2.5; }
          break;
        case 'down':
          if (w.t > 2.6) { w.mode = 'getup'; w.t = 0; }
          break;
        case 'getup':
          if (w.t > 0.9) {
            w.mode = 'flee'; w.t = 0; w.fleeFor = 3;
            this.shout(w, w.struck ? FLOORED_SHOUTS : HIT_SHOUTS, true);
            w.struck = false;
          }
          break;
        case 'reel':
          if (w.t > 0.45) { w.mode = 'flee'; w.t = 0; w.fleeFor = 3.5; }
          break;
      }
      // someone in the way (the player): slow, and step round them
      if (player && (w.mode === 'walk' || w.mode === 'flee')) {
        const dx = player.x - w.x, dz = player.z - w.z;
        const fx = -Math.sin(w.yaw), fz = -Math.cos(w.yaw);
        const ahead = dx * fx + dz * fz, side = dx * fz - dz * fx; // + = player on our left
        if (ahead > 0 && ahead < 2.2 && Math.abs(side) < 0.9) {
          w.bias = side > 0 ? -0.9 : 0.9;
          target = Math.min(target, 0.7);
        }
        // say hello to someone standing near
        if (w.mode === 'walk' && !w.greeted && ahead > 0 && Math.hypot(dx, dz) < 2.5 && player.speed < 0.5 && this.rand() < 0.02) {
          w.greeted = true;
          this.shout(w, GREETINGS);
        }
      }
      // other people in the way (the characters, other pedestrians): step round them too
      if (w.mode === 'walk' || w.mode === 'flee') {
        const fx = -Math.sin(w.yaw), fz = -Math.cos(w.yaw);
        const others = ctx.people || [];
        for (let i = 0, n = others.length + this.walkers.length; i < n; i++) {
          const o = i < others.length ? others[i] : this.walkers[i - others.length];
          if (o === w || o === w.dog) continue;
          const dx = o.x - w.x, dz = o.z - w.z;
          if (Math.abs(dx) > 2.2 || Math.abs(dz) > 2.2) continue;
          const ahead = dx * fx + dz * fz, side = dx * fz - dz * fx;
          if (ahead > 0 && ahead < 1.6 && Math.abs(side) < 0.7) {
            // (pass on the left, like on a UK pavement, unless they're already off to that side)
            const shift = side > 0.15 ? -0.7 : side < -0.15 ? 0.7 : 0.7;
            if (Math.abs(shift) >= Math.abs(w.bias)) w.bias = shift;
            target = Math.min(target, 0.9);
          }
        }
      }
      // a car in the way (parked, loose or in traffic): step round it, slowing as it gets close
      if (ctx.blockers && (w.mode === 'walk' || w.mode === 'flee')) {
        const cap = this.avoidCars(w, ctx.blockers);
        if (cap < target) target = cap;
        // boxed in (a car across a narrow path) for a while: go back the way they came
        w.blocked = cap < 0.6 ? (w.blocked || 0) + dt : 0;
        if (w.blocked > 4) { w.blocked = 0; w.bias = 0; this.turnAround(w); }
      }
      w.bias *= Math.exp(-1.5 * dt);
      w.speed += (target - w.speed) * Math.min(1, dt * (target > w.speed ? 2.5 : 5));
      if (w.mode === 'down' || w.mode === 'getup' || w.mode === 'reel') w.speed = 0;
      this.move(w, dt);
      if (ctx.blockers && w.mode !== 'held') this.pushOut(w, ctx.blockers);
      // (reeling from a punch: rocked back on their heels a little way)
      w.fall += ((w.mode === 'down' ? 1 : w.mode === 'reel' && w.t < 0.25 ? 0.22 : 0) - w.fall) * Math.min(1, dt * (w.mode === 'down' || w.mode === 'reel' ? 9 : 3));
      w.phase += dt * (w.speed < 0.1 ? 0 : 4.2 + w.speed * 1.9);
      if (w.dog) this.walkDog(w, dt, player);
    }
    this.separate();
  }

  /** Pedestrians never stand inside each other: two that bump each give half the way. */
  separate() {
    const W = this.walkers, MIN = 0.6;
    for (let i = 0; i < W.length; i++) {
      const a = W[i];
      if (a.mode === 'held' || a.mode === 'down') continue;
      for (let j = i + 1; j < W.length; j++) {
        const b = W[j];
        if (b.mode === 'held' || b.mode === 'down') continue;
        const dx = b.x - a.x, dz = b.z - a.z;
        if (Math.abs(dx) > MIN || Math.abs(dz) > MIN) continue;
        const d = Math.hypot(dx, dz);
        if (d >= MIN) continue;
        const ux = d > 1e-4 ? dx / d : 1, uz = d > 1e-4 ? dz / d : 0, half = (MIN - d) / 2;
        a.x -= ux * half; a.z -= uz * half;
        b.x += ux * half; b.z += uz * half;
      }
    }
  }

  move(w, dt) {
    if (w.mode === 'down' || w.mode === 'getup' || w.mode === 'held') return;
    if (w.mode === 'reel') {
      // knocked back a step by a punch, slowing to a stop
      const k = Math.exp(-7 * dt);
      w.reelX *= k; w.reelZ *= k;
      w.x += w.reelX * dt;
      w.z += w.reelZ * dt;
      return;
    }
    if (w.mode === 'dodge') {
      // a sideways dive, away from the car
      w.x += w.dodgeX * dt;
      w.z += w.dodgeZ * dt;
      return;
    }
    w.s += w.speed * dt;
    while (w.s >= w.lane.len) {
      w.s -= w.lane.len;
      w.lane = this.net.next(w.lane, this.rand, w.dog ? this.dogWeight : this.weight) || w.lane.reverse || w.lane;
    }
    const want = this.latFor(w) + w.bias;
    w.lat += Math.max(-dt * 1.2, Math.min(dt * 1.2, want - w.lat));
    const p = laneAt(w.lane, w.s, w.lat, _p);
    const k = 1 - Math.exp(-5 * dt);
    const ox = w.x, oz = w.z;
    w.x += (p.x - w.x) * k;
    w.z += (p.z - w.z) * k;
    const mx = w.x - ox, mz = w.z - oz;
    const face = mx * mx + mz * mz > 1e-6 ? Math.atan2(-mx, -mz) : Math.atan2(-p.dx, -p.dz);
    w.yaw += wrap(face - w.yaw) * Math.min(1, dt * 7);
  }

  /**
   * blockers: car body circles ({ x, z, r }). Sets the walker's sideways bias to pass the
   * nearest one ahead on whichever side is closer; returns the speed they can go (m/s).
   */
  avoidCars(w, blockers) {
    const fx = -Math.sin(w.yaw), fz = -Math.cos(w.yaw);
    let cap = Infinity;
    for (const b of blockers) {
      const dx = b.x - w.x, dz = b.z - w.z;
      if (dx * dx + dz * dz > 20) continue;
      const ahead = dx * fx + dz * fz, side = dx * fz - dz * fx; // + = the car's on our left
      const clear = b.r + BODY + 0.15;
      if (ahead <= -0.2 || ahead > clear + 2 || Math.abs(side) > clear) continue;
      const dir = side > 0.05 ? -1 : side < -0.05 ? 1 : -(w.side || 1);
      const shift = dir * Math.min(2.4, clear - Math.abs(side) + 0.4);
      if (Math.abs(shift) > Math.abs(w.bias) || Math.sign(shift) !== Math.sign(w.bias)) w.bias = shift;
      cap = Math.min(cap, ahead < clear + 0.4 ? 0.45 : 0.9);
    }
    return cap;
  }

  /** Nobody (or their dog) ends up inside a car: pushed back out to its edge. */
  pushOut(w, blockers) {
    for (const b of blockers) {
      for (const o of w.dog ? [w, w.dog] : [w]) {
        const dx = o.x - b.x, dz = o.z - b.z, min = b.r + BODY;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2);
        if (d > 1e-4) { o.x = b.x + (dx / d) * min; o.z = b.z + (dz / d) * min; } else o.x = b.x + min;
      }
    }
  }

  /** Decide whether anything nearby is frightening. */
  react(w, ctx) {
    if (w.mode === 'down' || w.mode === 'getup' || w.mode === 'held' || w.mode === 'reel') return;
    // a car about to hit them: dive out of the way (or go down if it's too late)
    for (const c of ctx.cars || []) {
      const rx = w.x - c.x, rz = w.z - c.z;
      const d2 = rx * rx + rz * rz;
      if (d2 > 225) continue;
      const v2 = c.vx * c.vx + c.vz * c.vz;
      if (v2 < 9) continue; // slower than ~7 mph: nothing to fear
      const d = Math.sqrt(d2);
      if (d < (c.r || 1.2) + 0.35) {
        this.knockDown(w, c);
        return;
      }
      // closest approach in the next second
      const t = Math.max(0, (rx * c.vx + rz * c.vz) / v2);
      if (t > 1.1) continue;
      const cx = rx - c.vx * t, cz = rz - c.vz * t;
      if (cx * cx + cz * cz < ((c.r || 1.2) + 0.7) ** 2 && w.mode !== 'dodge' && w.mode !== 'flee') {
        // dive to whichever side of the car's path they're already on
        const v = Math.sqrt(v2);
        const side = (rx * c.vz - rz * c.vx) >= 0 ? 1 : -1;
        w.dodgeX = (c.vz / v) * side * 4.2;
        w.dodgeZ = (-c.vx / v) * side * 4.2;
        w.mode = 'dodge';
        w.t = 0;
        w.yaw = Math.atan2(-w.dodgeX, -w.dodgeZ);
        if (c.reckless) this.shout(w, RECKLESS_SHOUTS);
        return;
      }
    }
    const a = ctx.alarm;
    if (a && w.mode !== 'flee' && w.mode !== 'dodge') {
      const dx = a.x - w.x, dz = a.z - w.z;
      if (dx * dx + dz * dz < a.r * a.r) {
        w.mode = 'flee';
        w.t = 0;
        w.fleeFor = FLEE_TIME[0] + this.rand() * (FLEE_TIME[1] - FLEE_TIME[0]);
        // heading towards the trouble? turn round
        const fx = -Math.sin(w.yaw), fz = -Math.cos(w.yaw);
        if (dx * fx + dz * fz > 0) this.turnAround(w);
        this.shout(w, a.kind === 'theft' ? FLEE_SHOUTS : a.kind === 'fight' ? FIGHT_SHOUTS : RECKLESS_SHOUTS);
        if (w.dog) this.events.push({ type: 'bark', walker: w });
      }
    }
  }

  knockDown(w, c) {
    w.mode = 'down';
    w.t = 0;
    const v = Math.hypot(c.vx, c.vz) || 1;
    // shoved along with the car a little, and falls the way they were pushed
    w.x += (c.vx / v) * 1.2;
    w.z += (c.vz / v) * 1.2;
    w.fallYaw = Math.atan2(-c.vx, -c.vz);
    w.fallBack = false;
    this.events.push({ type: 'hit', walker: w, speed: v, mine: !!c.reckless }); // (reckless: your car, Life.js)
    if (w.dog) this.events.push({ type: 'bark', walker: w });
  }

  /**
   * Punched or kicked (src/game/Brawl.js) going (vx, vz) m/s: `down` puts them on the floor (then up,
   * complaining, and off), otherwise they stagger back and run. Their dog barks. False if they can't be
   * hit right now (on the floor already, or being dragged out of a car).
   */
  strike(w, vx, vz, down) {
    if (w.mode === 'held' || w.mode === 'down' || w.mode === 'getup') return false;
    // walking towards whoever hit them? they'll run the other way
    if (-Math.sin(w.yaw) * vx - Math.cos(w.yaw) * vz < 0) this.turnAround(w);
    // turned to face whoever hit them, so they go over backwards (Life.js draws fallBack that way)
    w.yaw = w.fallYaw = Math.atan2(vx, vz);
    w.fallBack = true;
    if (down) {
      w.mode = 'down';
      w.t = 0;
      w.struck = true;
      w.x += vx * 0.18; w.z += vz * 0.18;
      this.events.push({ type: 'hit', walker: w, speed: Math.hypot(vx, vz) * 2 });
    } else {
      w.mode = 'reel';
      w.t = 0;
      w.reelX = vx; w.reelZ = vz;
      this.shout(w, STRUCK_SHOUTS, true);
    }
    if (w.dog) this.events.push({ type: 'bark', walker: w });
    return true;
  }

  shout(w, lines, force = false) {
    if (!force && w.shoutCd > 0) return;
    w.shoutCd = SHOUT_CD;
    this.events.push({ type: 'shout', walker: w, text: lines[Math.floor(this.rand() * lines.length)] });
  }

  walkDog(w, dt, player) {
    const d = w.dog;
    const fx = -Math.sin(w.yaw), fz = -Math.cos(w.yaw);
    // trots a little ahead and to one side; wanders out a bit
    const wob = Math.sin(w.phase * 0.13 + d.phase) * 0.5;
    let tx = w.x + fx * 0.6 + fz * d.side * (0.8 + wob);
    let tz = w.z + fz * 0.6 - fx * d.side * (0.8 + wob);
    let lookAt = null;
    if (player && w.mode !== 'flee') {
      const pd = Math.hypot(player.x - d.x, player.z - d.z);
      if (pd < 3.5) lookAt = player; // interested in you
    }
    const dx = tx - d.x, dz = tz - d.z, dist = Math.hypot(dx, dz);
    const want = w.speed < 0.2 && w.mode !== 'flee' ? 0 : Math.min(5, w.speed + dist * 1.5);
    d.speed += (want - d.speed) * Math.min(1, dt * 6);
    if (dist > 0.05) {
      const step = Math.min(dist, d.speed * dt + (dist > 0.4 ? 0 : dist * dt * 2));
      d.x += (dx / dist) * step;
      d.z += (dz / dist) * step;
    }
    // the lead holds it
    const lx = d.x - w.x, lz = d.z - w.z, ll = Math.hypot(lx, lz);
    if (ll > LEAD) { d.x = w.x + (lx / ll) * LEAD; d.z = w.z + (lz / ll) * LEAD; }
    const face = lookAt ? Math.atan2(-(lookAt.x - d.x), -(lookAt.z - d.z)) : d.speed > 0.1 ? Math.atan2(-dx, -dz) : d.yaw;
    d.yaw += wrap(face - d.yaw) * Math.min(1, dt * 6);
    d.phase += dt * (d.speed < 0.1 ? 0 : 7 + d.speed * 3);
    // sniffs the ground when stopped; head up when there's someone to look at
    d.sniff = w.mode === 'pause' && !lookAt ? 1 : 0;
    d.nod += ((d.sniff ? 0.55 + Math.sin(w.t * 9) * 0.08 : lookAt ? -0.15 : 0) - d.nod) * Math.min(1, dt * 5);
    d.wag = lookAt ? 3.2 : d.speed > 0.1 ? 1.4 : 0.8;
  }
}

const _p = { x: 0, z: 0, dx: 0, dz: 0 };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
