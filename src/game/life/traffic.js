import { laneAt } from './network.js';
import { VEHICLE_TYPES, createVehicleState, collide, carContact, boxOverlap } from '../vehicleSim.js';
import { CAR_IGNORES_CARS } from '../../world/collision.js';

/**
 * Ambient traffic: cars and vans driving the road graph (network.js), keeping left, slowing for
 * bends, queuing behind each other, giving way at junctions, edging round cars parked at the kerb,
 * stopping for people in the road, and getting knocked about when you ram them.
 *
 * No three.js or DOM here, so it runs in Node (traffic.test.mjs). Life.js draws the cars and feeds
 * in what's around them.
 *
 * Layers (game-ai): perceive (obstacles in a corridor ahead, junction state) → decide (a target
 * speed and lane offset) → path (lane + distance along it, the next lane picked on entry) →
 * steer (pure pursuit of a point a little way ahead) → move.
 *
 * Junctions: where 3+ ways meet, a node has a box (node.radius). One car at a time "holds" a
 * box; a car on a lesser road also waits for traffic on the main road that's about to arrive
 * (UK give way). A car that has waited far too long goes anyway (no gridlock).
 *
 * Parked cars: if getting past them means using the other side of the road, the car whose side
 * they're on waits for anything coming the other way, and whoever's already coming through is let
 * through (giveWay). With parked cars on both sides, the first to set off goes first.
 *
 * Signals: a car about to turn at a junction indicates from SIGNAL_FROM back till it's round (car.signal).
 */

const CRUISE = { 3: 12.5, 2: 8.5, 1: 5 }; // m/s by road rank (≈ 28 mph, 19 mph, 11 mph)
const ACCEL = 2.6, BRAKE = 7, HARD = 9;
const STOP_GAP = 2.2; // m bumper to obstacle when queued
const GIVE_WAY_LOOK = 32; // m: main-road cars nearer the junction than this have priority
const SIGNAL_FROM = 30; // m back from a junction that a car starts indicating
const TURNING = 0.6; // rad: less of a bend than this is carrying straight on
const IMPATIENT = 14; // s waiting at a junction before going anyway
const ROUTE_STEP = 1.5, ROUTE_MAX = 40; // how finely the road ahead is sampled for perception
const KNOCK_MIN = 1.2; // m/s closing speed that knocks a car off its line
const MASS = { car: 1, van: 1.6 };
const TOUCH = 0.03; // m: bodies closer than this to touching may still move (no sticking on contact)
const SEPARATE = 1.5; // m/s: how fast cars found inside each other are eased apart
const PINCH_LOOK = 50; // m: how far ahead a car looks at parked cars it'll have to pull out round
const PINCH_GAP = 16; // m: parked cars closer together than this are passed in one go (no room to tuck in)
const TUCK_IN = 13; // m needed past the last parked car to get back on your own side
const PULL_OUT = 7; // m back from the first one you wait, so there's room to steer out
const BACK_UP = 3.5, BACK_SPEED = 1.3; // m, m/s: reversing for another go when it can't get round without touching
const CREEP = 1.2, SIDES = [0, 1, -1]; // m/s: easing through a gap with no room to spare
const SQUEEZE = 5.5; // m/s while on the wrong side of the road
const CIRCLE_SLACK = 0.08; // m: parked cars' circles stick out past the real bodywork by about this
// pulling out round a parked car in our way: no faster than our body can get across in the room
// left, and at a crawl (CRAWL, steering tighter) up to EDGE_GAP from its bumper. A car still angled
// out as it gets there (on a bend, say) clips a corner the circles don't cover, so we give a parked
// car EDGE_ROOM to spare (not 0.25), and keep slowing until we're EDGE_SPARE clear of it.
const CRAWL = 0.8, EDGE_GAP = 0.4, EDGE_ROOM = 0.5, EDGE_SPARE = 0.25;
/** Paint colours for traffic (a carjacked car's id says which: Vehicles.js). At most 16. */
export const TRAFFIC_COLOURS = ['#c9ccce', '#8e9399', '#1c1d20', '#f1f1ee', '#2c3e5c', '#7d1d1f', '#3a5f8f', '#5b5f63', '#a9adb1', '#24262a', '#e6e5df', '#4b5a4a', '#b8322a', '#d9a521'];

let nextId = 1;

export class TrafficSim {
  /** net: a Network of carriageways; collision: CollisionWorld (optional: knocked cars hit walls). */
  constructor(net, { rand = Math.random, collision = null } = {}) {
    this.net = net;
    this.rand = rand;
    this.collision = collision;
    this.cars = [];
    this.events = []; // { type: 'honk' | 'shout' | 'crash', car, text?, strength? } drained by the caller
    this.weight = (l, from) => {
      if (l.rank <= 0) return 0;
      const deadEnd = l.to.out.length <= 1;
      // nobody doubles back through a junction at a hairpin angle if there's another way
      const a = laneAt(from, from.len, 0, _w0), b = laneAt(l, 0, 0, _w1);
      const hairpin = a.dx * b.dx + a.dz * b.dz < -0.3; // sharper than ~107° (estate corners are ~90°)
      return (l.rank * l.rank + 0.5) * (deadEnd ? 0.15 : 1) * (hairpin ? 0.03 : 1);
    };
  }

  /** Puts a car on `lane` at distance s (it starts at cruising speed unless told otherwise). */
  spawn(lane, s, { van = false, color = '#888888', speed = null } = {}) {
    const T = VEHICLE_TYPES[van ? 'van' : 'car'];
    const lat = baseLat(lane);
    const p = laneAt(lane, s, lat);
    const yaw = Math.atan2(-p.dx, -p.dz);
    const car = {
      id: nextId++, van, color, T, mass: MASS[van ? 'van' : 'car'],
      state: createVehicleState(p.x, p.z, yaw),
      lane, next: null, s, lat, latTarget: lat, latHold: 0,
      speed: speed ?? cruise(lane) * 0.8, target: 0,
      mode: 'drive', t: 0, // drive | knocked | shaken | jacked (someone's pulling the driver out)
      holds: [], // the junction nodes this car has claimed (the one it's crossing, maybe the next)
      waited: 0, // seconds stopped (for honking / impatience)
      stuck: 0, // seconds with no progress at all
      blockedBy: null, // what it's stopped for: 'player' | 'car' | 'junction' | 'person' | 'remote' | null
      blocker: null, // the car it's stopped for
      ghost: 0, // seconds left of ignoring other cars (gridlock breaker)
      out: false, outTo: 0, // out on the other side of the road passing parked cars, and m to the last of them
      pinch: { t: 0, on: false, cross: false, from: 0, to: 0, line: 0 }, // the parked cars ahead it has to steer round (pinchAhead)
      edge: null, // where across the road they mean it should be (null: none about)
      touch: 0, // seconds stopped because moving would touch something
      back: 0, backs: 0, // m of reversing left, and how many goes it's had since it last got anywhere
      still: 0, stillX: p.x, stillZ: p.z, // seconds since it last got 6 m further on (backing up and nudging about don't count)
      route: new Float32Array(ROUTE_MAX * 4), // the road ahead, sampled each frame: x, z, dx, dz
      honkCd: 0,
      turned: 0, signal: 0, // which way it turned into this lane, and is indicating now: -1 left, 1 right, 0 neither
    };
    car.next = this.net.next(lane, this.rand, this.weight);
    this.cars.push(car);
    return car;
  }

  remove(car) {
    this.release(car);
    const i = this.cars.indexOf(car);
    if (i >= 0) this.cars.splice(i, 1);
  }

  release(car) {
    for (const n of car.holds) if (n.holder === car) n.holder = null;
    car.holds.length = 0;
  }

  /** Lets go of one junction. */
  unhold(car, n) {
    if (n.holder === car) n.holder = null;
    const i = car.holds.indexOf(n);
    if (i >= 0) car.holds.splice(i, 1);
  }

  /**
   * Advances every car by dt.
   * ctx.obstacles: [{ x, z, r, vx, vz, kind }] things in the road that aren't traffic
   *   (kind 'static' parked cars, 'player', 'person', 'remote' (another player online), 'car' for the player's or other loose cars).
   * ctx.bodies (optional): [{ x, z, yaw, T }] the same cars' actual boxes, which a driven car is
   *   never allowed to move into (without them, their 'static'/'car' circles stand in).
   */
  step(dt, ctx = {}) {
    const obstacles = ctx.obstacles || [];
    this.bodies = ctx.bodies || null;
    for (const car of this.cars) {
      car.honkCd -= dt;
      if (car.mode === 'drive') this.drive(car, dt, obstacles);
      else if (car.mode !== 'jacked') this.knocked(car, dt); // (jacked: Vehicles.js has it)
    }
    this.shunts();
    this.separate(dt);
  }

  /** A car knocked off its line into another: pushed apart by mass, and the one it hit is knocked too. */
  shunts() {
    const cars = this.cars;
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        const a = cars[i], b = cars[j];
        if (a.mode !== 'knocked' && b.mode !== 'knocked') continue; // (driving ones keep their distance)
        if (Math.abs(a.state.x - b.state.x) > 7 || Math.abs(a.state.z - b.state.z) > 7) continue;
        // a driving car's velocity lives in .speed: put it in the state for the contact
        for (const c of [a, b]) if (c.mode === 'drive') { c.state.vx = -Math.sin(c.state.yaw) * c.speed; c.state.vz = -Math.cos(c.state.yaw) * c.speed; }
        const hit = carContact(a.state, a.T, a.mass, b.state, b.T, b.mass);
        if (hit > KNOCK_MIN) for (const c of [a, b]) if (c.mode !== 'knocked' && c.mode !== 'jacked') this.knock(c, Math.min(1, hit / 18));
      }
    }
  }

  /**
   * Cars that are already inside each other (spawned on top of one another, or one recovering
   * from a knock where another has stopped) are eased apart, by mass, a little each frame: no
   * bump, no crash, just the overlap going away. (A knocked car's hits are carContact, above.)
   */
  separate(dt) {
    const cars = this.cars, step = SEPARATE * dt;
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        const a = cars[i], b = cars[j];
        if (a.mode === 'knocked' || b.mode === 'knocked') continue;
        if (Math.abs(a.state.x - b.state.x) > 7 || Math.abs(a.state.z - b.state.z) > 7) continue;
        const o = boxOverlap(a.state, a.T, b.state, b.T, _ov);
        if (!o) continue;
        // a car whose driver is being pulled out stays put (Vehicles.js has it lined up with the door)
        const ia = a.mode === 'jacked' ? 0 : 1 / a.mass, ib = b.mode === 'jacked' ? 0 : 1 / b.mass;
        if (!ia && !ib) continue;
        const push = Math.min(o.depth, step) / (ia + ib);
        a.state.x += o.nx * push * ia; a.state.z += o.nz * push * ia;
        b.state.x -= o.nx * push * ib; b.state.z -= o.nz * push * ib;
      }
    }
  }

  /**
   * How far this car's body is inside other bodies: other traffic and the parked and loose cars
   * (as boxes; as their obstacle circles if no boxes were given).
   */
  bodyOverlap(car, obstacles) {
    const st = car.state;
    let sum = 0;
    for (const o of this.cars) {
      if (o === car || Math.abs(o.state.x - st.x) > 7 || Math.abs(o.state.z - st.z) > 7) continue;
      const hit = boxOverlap(st, car.T, o.state, o.T, _ov);
      if (hit) sum += hit.depth;
    }
    if (this.bodies) {
      for (const b of this.bodies) {
        if (Math.abs(b.x - st.x) > 7 || Math.abs(b.z - st.z) > 7) continue;
        const hit = boxOverlap(st, car.T, b, b.T, _ov);
        if (hit) sum += hit.depth;
      }
      return sum;
    }
    const fx = -Math.sin(st.yaw), fz = -Math.cos(st.yaw), hl = car.T.length / 2, hw = car.T.width / 2;
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (o.kind !== 'static' && o.kind !== 'car') continue; // people: traffic brakes for them; Life.js moves them
      const dx = o.x - st.x, dz = o.z - st.z;
      if (Math.abs(dx) > 5 || Math.abs(dz) > 5) continue;
      // the circle in the car's own frame, against its box (circles overhang a body by ~0.1 m)
      const along = dx * fx + dz * fz, across = dx * fz - dz * fx;
      const r = o.r - CIRCLE_SLACK;
      const ca = clamp(along, -hl, hl), cr = clamp(across, -hw, hw);
      const inside = ca === along && cr === across;
      const pen = inside ? r + Math.min(hl - Math.abs(along), hw - Math.abs(across)) : r - Math.hypot(along - ca, across - cr);
      if (pen > 0) sum += pen;
    }
    return sum;
  }

  /* ------------------------------------------------------------------ driving */

  drive(car, dt, obstacles) {
    car.still += dt;
    if ((car.state.x - car.stillX) ** 2 + (car.state.z - car.stillZ) ** 2 > 36) { car.still = 0; car.stillX = car.state.x; car.stillZ = car.state.z; }
    if (car.back > 0) { this.reverse(car, dt, obstacles); return; }
    const s0 = car.s, lane0 = car.lane;
    const st = car.state;
    // --- path: move along the lane; pick the next one when entering a new lane
    car.s += car.speed * dt;
    while (car.s >= car.lane.len) {
      car.s -= car.lane.len;
      const from = car.lane;
      car.lane = car.next || from.reverse || from;
      car.turned = turnAt(from, car.lane);
      car.next = this.net.next(car.lane, this.rand, this.weight);
      car.latTarget = baseLat(car.lane);
    }
    // leaving the junction box behind: let the next car in
    for (let i = car.holds.length - 1; i >= 0; i--) {
      const n = car.holds[i];
      if (n !== car.lane.to && (n !== car.lane.from || car.s > n.radius + 2)) this.unhold(car, n);
    }

    // mirror, signal: until we're round the last turn, or coming up to the next
    const out = car.lane.from.radius + car.T.length / 2;
    car.signal = car.turned && car.s < out ? car.turned : car.next && car.lane.len - car.s < SIGNAL_FROM ? turnAt(car.lane, car.next) : 0;

    // --- perceive: obstacles measured along our own route, as (distance along it, offset from our
    // line), so on a bend the oncoming lane isn't "dead ahead"
    const fx = -Math.sin(st.yaw), fz = -Math.cos(st.yaw);
    const halfW = car.T.width / 2, halfL = car.T.length / 2;
    const range = 8 + car.speed * 2.2;
    const R = car.route, r0 = car.s - halfL - ROUTE_STEP;
    let nR = 0;
    for (let d = r0; d <= car.s + range + halfL + ROUTE_STEP && nR < ROUTE_MAX; d += ROUTE_STEP, nR++) {
      const q = this.pointAhead(car, Math.max(0, d), 0, _p0);
      R[nR * 4] = q.x; R[nR * 4 + 1] = q.z; R[nR * 4 + 2] = q.dx; R[nR * 4 + 3] = q.dz;
    }
    const reachMax = range + halfL + 4;
    // where we actually are across the road (cutting a corner puts us off our planned line)
    const k0 = Math.min(nR - 1, Math.round((car.s - r0) / ROUTE_STEP));
    const myLat = (st.x - R[k0 * 4]) * R[k0 * 4 + 3] - (st.z - R[k0 * 4 + 1]) * R[k0 * 4 + 2];
    const hs = fx * R[k0 * 4 + 3] - fz * R[k0 * 4 + 2], hc = fx * R[k0 * 4 + 2] + fz * R[k0 * 4 + 3]; // our heading off the road's line
    let limit = cruise(car.lane);
    let blockedBy = null;
    let carLimit = Infinity; // speed allowed by the traffic ahead alone (queueing)
    let blocker = null, other = null; // the car we're stopping for / the one being looked at
    // gridlock breakers: in a two-car standoff the lower id goes; after a long wait only a car
    // going our way (a real queue) holds us up, not one across our path
    const patient = car.waited < 6;
    let staticAhead = null; // nearest parked thing in our lane, for edging round it (_sa, reused)
    let squeeze = false; // a parked car still in our body's way: steer round it tighter
    const base = baseLat(car.lane);
    const shifted = Math.abs(car.lat - base) > 0.5;
    const passing = car.edge !== null && car.edge !== base; // (decided last frame, in giveWay)
    const consider = (ox, oz, or, kind, ovx, ovz, ohx = 0, ohz = 0) => {
      if ((ox - st.x) ** 2 + (oz - st.z) ** 2 > reachMax * reachMax) return;
      let k = 0, best = Infinity;
      for (let i = 0; i < nR; i++) {
        const d2 = (ox - R[i * 4]) ** 2 + (oz - R[i * 4 + 1]) ** 2;
        if (d2 < best) { best = d2; k = i; }
      }
      const reach = halfW + or + 0.15;
      if (best > (reach + Math.abs(car.lat) + ROUTE_STEP) ** 2) return;
      const px = R[k * 4], pz = R[k * 4 + 1], dx = R[k * 4 + 2], dz = R[k * 4 + 3];
      const rx = ox - px, rz = oz - pz;
      const along = r0 + k * ROUTE_STEP + rx * dx + rz * dz - car.s;
      if (along < -halfL || along > range + halfL) return;
      // left of our line: measured from where we are for things close by, from our planned line further on
      const oLat = rx * dz - rz * dx; // (how far left of the road's line it is)
      const side = oLat - (along < 8 ? myLat : car.lat);
      if (Math.abs(side) > reach) return;
      const gap = along - halfL - or;
      // parked cars, and people at the edge of the road: pull out round them (below)
      // (but not round you standing in the middle of the lane: they stop and lean on the horn)
      const edgeable = kind === 'static' || kind === 'person' || kind === 'remote' || (kind === 'player' && Math.abs(side) > halfW * 0.8);
      if (edgeable) {
        if (gap > -halfL && (!staticAhead || gap < staticAhead.gap)) { staticAhead = _sa; _sa.gap = gap; _sa.side = side; _sa.r = or + (kind === 'static' ? 0 : 0.5); _sa.kind = kind; _sa.lat = oLat; }
        if (along < 0) return; // alongside: we're already edging past it
        // passing a row: one parked on the other side isn't in our way (if it's tight, slowly)
        if (kind === 'static' && (passing || car.out) && -side > halfW + or - 0.7) { if (-side < halfW + or - CIRCLE_SLACK * 2 && gap < 6) limit = Math.min(limit, 2.5); return; }
        if (kind !== 'static' && gap < 12) limit = Math.min(limit, 4); // slow past people
        else if (kind === 'static') {
          // a parked car out in the lane (a car stopped square in it): how far our body, once straight,
          // overlaps it sideways (over), and with room to spare, straight (need) and as it's heading
          // now, beside it (nose)
          const sgn = oLat >= myLat ? 1 : -1;
          const over = halfW + or - CIRCLE_SLACK - sgn * (oLat - myLat);
          const need = over + EDGE_SPARE;
          const nose = or - CIRCLE_SLACK + EDGE_SPARE + halfW * hc - sgn * (oLat - myLat - Math.min(along, halfL) * hs);
          if (need > 0) {
            squeeze = true;
            // no faster than we can get across in the room left (steering at a point `look` ahead, our
            // body closes on its line about e-fold per `look` travelled), and a crawl (we can still
            // steer: a stopped car doesn't) up to its bumper, so one stopped right behind it pulls out
            const cap = over > 0 ? ((gap - EDGE_GAP) / Math.log(1 + over / 0.5) - 1) / 0.6 : Infinity;
            const v = Math.max(gap > EDGE_GAP || nose <= 0 ? CRAWL : 0, cap);
            if (v < limit) { limit = v; blockedBy = kind; }
          }
          if (gap > EDGE_GAP || nose <= 0) return; // (the edging below brakes for it if there's no room to get by)
        }
      }
      const vAlong = ovx * dx + ovz * dz;
      if (kind === 'traffic' && ohx * dx + ohz * dz < -0.5) kind = 'oncoming';
      if (kind === 'oncoming') {
        // a car coming the other way in our path: only matters if we've pulled out, or it's close
        if (!shifted && gap > 7) return;
        // neither has pulled out but our paths still cross (a tight bend): one waits, the other creeps
        // by; a car waiting at a junction's line never holds up traffic coming out of the junction
        const waitingAtLine = other && other.blockedBy === 'junction';
        if (!shifted && (!other || car.id < other.id || waitingAtLine)) { limit = Math.min(limit, 2); return; }
      }
      if (edgeable && Math.abs(side) > 0.25 && gap > 1.5) return; // we'll edge round it (below)
      const v = Math.max(0, vAlong) + Math.sqrt(2 * BRAKE * Math.max(0, gap - STOP_GAP));
      if (other) {
        if (car.ghost > 0) return;
        if (other.blocker === car && car.id < other.id) return;
        if (!patient && ((-Math.sin(other.state.yaw)) * fx + (-Math.cos(other.state.yaw)) * fz) < 0.7) return;
      }
      if ((kind === 'traffic' || kind === 'oncoming') && v < carLimit) carLimit = v;
      if (v < limit) { limit = v; blockedBy = kind === 'oncoming' || kind === 'traffic' ? 'car' : kind; blocker = other; }
    };
    for (const o of this.cars) {
      if (o === car) continue;
      const dx = o.state.x - st.x, dz = o.state.z - st.z;
      if (dx * dx + dz * dz > (range + 6) ** 2) continue;
      const ofx = -Math.sin(o.state.yaw), ofz = -Math.cos(o.state.yaw);
      // a car is three circles along its length
      other = o;
      for (const k of o.T.circles) {
        consider(o.state.x + ofx * k, o.state.z + ofz * k, o.T.radius, 'traffic', o.state.vx, o.state.vz, ofx, ofz);
      }
    }
    other = null;
    for (let i = 0; i < obstacles.length; i++) { const o = obstacles[i]; consider(o.x, o.z, o.r, o.kind || 'static', o.vx || 0, o.vz || 0); }

    // --- decide: past the cars parked along our side, or wait for someone coming the other way
    const meeting = this.giveWay(car, dt, obstacles, base);
    // edge round anything else in the way (towards the centre line) if there's room
    if (car.edge !== null && !(staticAhead && staticAhead.kind !== 'static' && staticAhead.gap < 14)) {
      car.latTarget = car.edge;
      car.latHold = 0;
    } else if (staticAhead && staticAhead.gap < 14) {
      // (from where it is across the road: car.lat + side fed back on itself once side came from myLat)
      const want = staticAhead.lat - (halfW + staticAhead.r + (staticAhead.kind === 'static' ? EDGE_ROOM : 0.25)) * Math.sign(staticAhead.side || 1);
      if (Math.abs(want - base) < base * 1.6 + 0.6) {
        car.latTarget = staticAhead.side >= 0 ? Math.min(car.latTarget, want) : Math.max(car.latTarget, want);
        car.latHold = 1.2;
      }
      else {
        const v = Math.sqrt(2 * BRAKE * Math.max(0, staticAhead.gap - STOP_GAP));
        if (v < limit) { limit = v; blockedBy = staticAhead.kind; }
      }
    } else if ((car.latHold -= dt) <= 0) car.latTarget = base;
    const sideways = (car.edge !== null ? 2.2 : 1.4) * dt;
    car.lat += clamp(car.latTarget - car.lat, -sideways, sideways);

    // bends: slow for the turn coming up
    const here = laneAt(car.lane, car.s, 0, _p0);
    const ahead = this.pointAhead(car, car.s + 12, 0, _p1);
    const bend = Math.acos(clamp(here.dx * ahead.dx + here.dz * ahead.dz, -1, 1));
    if (bend > 0.35) limit = Math.min(limit, bend > 1.1 ? 4.2 : bend > 0.7 ? 6 : 8.5);

    // last resort for a jam nothing else untangles (lanes that merge right before a junction):
    // after 10 s stopped, stop deferring to the other cars and creep on for a few seconds. It
    // still can't go into a junction with a car in it (below), or into another car (the move).
    if (car.ghost > 0) { car.ghost -= dt; limit = Math.max(limit, Math.min(3, cruise(car.lane))); }
    // (another player online can't see this traffic, so they'll never step aside: after 10 s it goes anyway, like for a car)
    else if (car.waited > (car.blockedBy === 'giveway' ? 30 : 10) && car.blockedBy !== 'player' && car.blockedBy !== 'person') { car.ghost = 3; car.waited = 0; }

    // parked cars ahead and something coming the other way: one of us waits
    if (car.ghost <= 0 && meeting < limit) {
      limit = meeting;
      if (meeting < 0.5) { blockedBy = 'giveway'; blocker = null; }
    }

    // junction at the end of this lane
    const j = car.lane.to;
    const dEnd = car.lane.len - car.s;
    // stuck in a queue while holding the box (not in it yet): let someone else have it
    const holding = car.holds.includes(j);
    if (holding && dEnd > j.radius && carLimit < 1 && car.waited > 3) this.unhold(car, j);
    if (j.radius > 0 && !holding && dEnd < j.radius + 10 + car.speed * 1.5) {
      // only the car at the front of the queue claims the box (a queued car holding it would block the way through)
      const can = carLimit > 2.5 && this.mayEnter(car, j);
      if (can) { if (j.holder) this.unhold(j.holder, j); j.holder = car; car.holds.push(j); }
      else {
        const stopAt = dEnd - j.radius - halfL; // front bumper at the edge of the box, clear of cars turning out
        const v = Math.sqrt(2 * BRAKE * Math.max(0, stopAt - 0.5));
        if (v < limit) { limit = v; blockedBy = 'junction'; }
      }
    }

    // --- speed
    car.target = limit;
    const dv = limit - car.speed;
    car.speed += dv > 0 ? Math.min(dv, ACCEL * dt) : Math.max(dv, -(dv < -6 ? HARD : BRAKE) * dt);
    if (car.speed < 0.05) car.speed = 0;
    car.blockedBy = car.speed < 0.3 ? blockedBy : null;
    car.blocker = limit < 0.5 ? blocker : null;
    car.waited = car.speed < 0.3 ? car.waited + dt : 0;
    if (car.waited > 2.2 && car.blockedBy === 'player' && car.honkCd <= 0) {
      car.honkCd = 3.5 + this.rand() * 2;
      this.events.push({ type: 'honk', car });
      if (this.rand() < 0.5) this.events.push({ type: 'shout', car, text: pick(this.rand, ROAD_SHOUTS) });
    }

    // --- steer: pure pursuit of a point ahead on the lane
    // short at low speed, so tight bends aren't cut into the other lane (shorter still pulling out
    // round a parked car, or the body is still half in its way when we get there)
    const look = (squeeze ? 1 : 2.4) + car.speed * 0.6;
    const c = this.pointAhead(car, car.s + look, car.lat, _p2);
    const want = Math.atan2(-(c.x - st.x), -(c.z - st.z));
    // tightest turn about 4.5 m radius; a stopped car doesn't steer (turning on the spot swung its
    // corners into parked cars beside it, and the hard rule below only watches cars that move)
    const maxTurn = car.speed > 0 ? (car.speed / 4.5 + 0.4) * dt : 0;
    const x0 = st.x, z0 = st.z, yaw0 = st.yaw;
    const d0 = car.speed > 0 ? this.bodyOverlap(car, obstacles) : 0;
    st.yaw += clamp(wrap(want - st.yaw), -maxTurn, maxTurn);
    st.x += -Math.sin(st.yaw) * car.speed * dt;
    st.z += -Math.cos(st.yaw) * car.speed * dt;
    // the one hard rule, whatever the AI above decided (giving up waiting, creeping through a jam,
    // misjudging a bend): a driven car never moves further into another car's body. It stops
    // where it is instead, and waits (Life.js clears a car stuck for long once it's out of sight).
    if (car.speed > 0 && this.bodyOverlap(car, obstacles) > Math.max(TOUCH, d0 + 1e-4) && !this.squeezePast(car, dt, obstacles, x0, z0, yaw0, d0)) {
      st.x = x0; st.z = z0; st.yaw = yaw0;
      car.speed = 0;
      if (car.lane === lane0) car.s = s0;
      car.blockedBy = 'car';
      car.waited += dt;
      // up against it: back up and take it wider (a few goes, then a breather)
      car.touch += dt;
      if (car.touch > 1 && car.backs < 3) { car.back = BACK_UP; car.backs++; car.touch = 0; }
      else if (car.touch > 5) car.backs = 0;
    } else if (car.speed > 0) {
      car.touch = 0;
      if (car.speed > 4) car.backs = 0;
    }
    st.vx = -Math.sin(st.yaw) * car.speed;
    st.vz = -Math.cos(st.yaw) * car.speed;
    st.yawRate = 0;
    // keep s in step with where the car actually is (it cuts corners a little)
    const p = laneAt(car.lane, car.s, car.lat, _p3);
    const err = (st.x - p.x) * p.dx + (st.z - p.z) * p.dz;
    car.s = Math.max(0, car.s + clamp(err, -0.5, 0.5) * Math.min(1, dt * 4));
    car.stuck = Math.abs(car.s - s0) < 0.01 && car.speed < 0.05 ? car.stuck + dt : 0;
  }

  /**
   * About to brush something: can it creep on if it eases over to one side and straightens up? Tight
   * gaps between parked cars are only a hand's width wider than the car. True if it has moved.
   */
  squeezePast(car, dt, obstacles, x0, z0, yaw0, d0) {
    if (car.edge === null) return false; // (only among parked cars)
    const st = car.state, v = Math.min(car.speed, CREEP);
    const p = laneAt(car.lane, car.s, 0, _p3);
    const turn = clamp(wrap(Math.atan2(-p.dx, -p.dz) - yaw0), -0.6 * dt, 0.6 * dt);
    for (const side of SIDES) {
      st.yaw = yaw0 + turn;
      const fx = -Math.sin(st.yaw), fz = -Math.cos(st.yaw);
      st.x = x0 + fx * v * dt + fz * side * 0.5 * dt;
      st.z = z0 + fz * v * dt - fx * side * 0.5 * dt;
      if (this.bodyOverlap(car, obstacles) <= Math.max(TOUCH, d0 + 1e-4)) { car.speed = v; return true; }
    }
    return false;
  }

  /** Straight back a little way, as long as there's nothing behind. */
  reverse(car, dt, obstacles) {
    const st = car.state, d = BACK_SPEED * dt;
    const fx = -Math.sin(st.yaw), fz = -Math.cos(st.yaw);
    const x0 = st.x, z0 = st.z, d0 = this.bodyOverlap(car, obstacles);
    st.x -= fx * d; st.z -= fz * d;
    if (this.bodyOverlap(car, obstacles) > d0 + 1e-4 || this.behind(car, obstacles)) { st.x = x0; st.z = z0; car.back = 0; }
    else { car.s = Math.max(0, car.s - d); car.back -= d; car.pinch.t = 0; }
    car.speed = 0;
    st.vx = st.vz = st.yawRate = 0;
  }

  /** Somebody, or another car, close behind? */
  behind(car, obstacles) {
    const st = car.state, fx = -Math.sin(st.yaw), fz = -Math.cos(st.yaw), halfL = car.T.length / 2, halfW = car.T.width / 2;
    const near = (o, r) => {
      const a = (o.x - st.x) * fx + (o.z - st.z) * fz, side = Math.abs((o.x - st.x) * fz - (o.z - st.z) * fx);
      return a < 0 && a > -halfL - r - 0.6 && side < halfW + r;
    };
    for (const o of this.cars) if (o !== car && near(o.state, o.T.length / 2)) return true;
    for (let i = 0; i < obstacles.length; i++) if (obstacles[i].kind !== 'static' && near(obstacles[i], obstacles[i].r)) return true;
    return false;
  }

  /* ------------------------------------------------------------------ passing parked cars */

  /**
   * The cars parked along our side that we have to steer round: fills car.pinch with the distances
   * ahead of the first and last (`from`, `to`; a row with no room to tuck in between counts as
   * one), the `line` across the road that clears them all, and whether that's on the other side of
   * the road (`cross`). Looked at a few times a second.
   */
  pinchAhead(car, dt, obstacles, base) {
    const P = car.pinch;
    P.from -= car.speed * dt;
    P.to -= car.speed * dt;
    if ((P.t -= dt) > 0) return P;
    P.t = 0.2;
    const halfW = car.T.width / 2, back = car.T.length / 2 + 1, n = _road.length / 4;
    const st = car.state;
    for (let i = 0; i < n; i++) {
      const q = this.pointAhead(car, Math.max(0, car.s - back + i * ROUTE_STEP), 0, _p0);
      _road[i * 4] = q.x; _road[i * 4 + 1] = q.z; _road[i * 4 + 2] = q.dx; _road[i * 4 + 3] = q.dz;
      _full[i] = 0;
    }
    let theirs = base; // the line someone coming the other way would take
    for (let k = 0; k < obstacles.length; k++) {
      const o = obstacles[k];
      if ((o.kind || 'static') !== 'static') continue;
      if ((o.x - st.x) ** 2 + (o.z - st.z) ** 2 > (PINCH_LOOK + 5) ** 2) continue;
      let at = -1, best = 36;
      for (let i = 0; i < n; i++) {
        const d2 = (o.x - _road[i * 4]) ** 2 + (o.z - _road[i * 4 + 1]) ** 2;
        if (d2 < best) { best = d2; at = i; }
      }
      if (at < 0) continue;
      const left = (o.x - _road[at * 4]) * _road[at * 4 + 3] - (o.z - _road[at * 4 + 1]) * _road[at * 4 + 2];
      if (left <= 0) { theirs = Math.min(theirs, -left - halfW - o.r - 0.25); continue; } // on the other side: theirs to steer round
      const line = left - halfW - o.r - 0.25; // the line we'd have to take past it
      if (line > base - 0.1 || base - line > base * 1.6 + 0.6) continue; // clear of us, or no way past (the edging in drive stops us)
      if (!_full[at] || line < _line[at]) _line[at] = line;
      _full[at] = 1;
    }
    P.on = P.cross = false;
    for (let i = 0; i < n; i++) {
      const d = i * ROUTE_STEP - back;
      if (!_full[i] || (P.on && d - P.to > PINCH_GAP)) continue;
      if (!P.on) { P.on = true; P.from = d; P.line = _line[i]; }
      P.to = d;
      P.line = Math.min(P.line, _line[i]);
    }
    P.cross = P.on && P.line < 2 * halfW + 0.3 - theirs;
    if (P.on) {
      // a bit more room than that if the road has it, and wider again each time we've had to back up;
      // never past the middle of what's free
      const edge = -Math.min(theirs === base ? Infinity : theirs, car.lane.edge.road.width / 2 - halfW - 0.1);
      P.line = Math.max(P.line - 0.3 - 0.25 * car.backs, Math.min(P.line, (P.line + edge) / 2));
    }
    return P;
  }

  /**
   * The speed allowed by the rule for meeting traffic at parked cars (Infinity: carry on).
   * The obstruction on your side means you wait for whoever's coming; someone who's already out
   * passing parked cars is let through, with room left for them to get back in.
   */
  giveWay(car, dt, obstacles, base) {
    const P = this.pinchAhead(car, dt, obstacles, base);
    const st = car.state, halfL = car.T.length / 2;
    const fx = -Math.sin(st.yaw), fz = -Math.cos(st.yaw);
    const stopIn = (d) => Math.sqrt(2 * (BRAKE * 0.5) * Math.max(0, d - 0.5));
    const start = P.on ? P.from - halfL : Infinity; // front bumper to the first parked car
    const near = start < PULL_OUT + 4;
    if (car.out && !P.cross && Math.abs(car.lat - base) < 0.6) car.out = false;
    car.edge = !P.on ? null : near && (car.out || !P.cross) ? P.line : base;
    if (car.out) { car.outTo = P.on ? Math.max(0, P.to) : 0; return SQUEEZE; }
    const deciding = P.cross && start < PULL_OUT + 5 + (car.speed * car.speed) / BRAKE;
    let allowed = Infinity, wait = false;
    for (const o of this.cars) {
      if (o === car || o.mode !== 'drive') continue;
      const dx = o.state.x - st.x, dz = o.state.z - st.z;
      const a = dx * fx + dz * fz; // how far ahead of us it is
      if (a < 0 || a > PINCH_LOOK + 35 || Math.abs(dx * fz - dz * fx) > 6 + a * 0.15) continue;
      if (-Math.sin(o.state.yaw) * fx - Math.cos(o.state.yaw) * fz > -0.5) continue; // not coming at us
      if (o.out) {
        // coming through: stop short of where it'll be back on its own side
        const room = a - o.T.length / 2 - halfL - o.outTo - TUCK_IN;
        if (room > -TUCK_IN) allowed = Math.min(allowed, stopIn(room));
        if (deciding) wait = true;
      } else if (deciding) {
        // will it be here before we're past? (one waiting for us, or well short of the parked cars, won't)
        const clear = (Math.max(0, P.to) + halfL + TUCK_IN * 0.5) / SQUEEZE + 1;
        if (a - o.T.length / 2 > P.to + TUCK_IN * 0.5 + o.speed * clear) continue;
        // parked cars on its side too: it has to pull out as well, so one of us goes first
        if (o.pinch.cross && a > P.to + 2 && car.id < o.id) continue;
        wait = true;
      }
    }
    if (!deciding) return allowed;
    if (wait && start > PULL_OUT - 3) return Math.min(allowed, stopIn(start - PULL_OUT)); // (staying in, so they can get by)
    if (near) { car.out = true; car.outTo = Math.max(0, P.to); car.edge = P.line; }
    return allowed;
  }

  /** Is it you, or somebody in the road, that this car (or whatever it's queuing behind) is waiting for? */
  heldUp(car) {
    for (let c = car, n = 0; c && n < 12; c = c.blocker, n++) if (c.blockedBy === 'player' || c.blockedBy === 'person' || c.blockedBy === 'remote') return true;
    return false;
  }

  /** May this car go into junction j now? */
  mayEnter(car, j) {
    // nobody goes into a box with a car still in it, however long they've waited: cars can't pass
    // through each other, so a second car in there knots the junction for good
    for (const o of this.cars) {
      if (o !== car && (o.state.x - j.x) ** 2 + (o.state.z - j.z) ** 2 < (j.radius + 0.5) ** 2) return false;
    }
    if (car.ghost > 0) return true;
    if (j.holder && j.holder !== car && j.holder.holds.includes(j) && this.cars.includes(j.holder)) {
      if (car.waited < IMPATIENT) return false;
    }
    // give way to main-road traffic that's about to arrive
    if (car.lane.rank < j.rank && car.waited < IMPATIENT) {
      const dEnd = car.lane.len - car.s;
      if (dEnd > j.radius + car.T.length / 2 + 2.5) return false; // creep up to the line first
      for (const o of this.cars) {
        if (o === car || o.mode !== 'drive' || o.lane.to !== j || o.lane.rank < j.rank) continue;
        const od = o.lane.len - o.s;
        if (od < GIVE_WAY_LOOK && od > -1 && o.speed > 1) return false;
      }
    }
    return true;
  }

  /** A point s metres along the car's route (running on into its next lane). */
  pointAhead(car, s, lat, out) {
    if (s <= car.lane.len || !car.next) return laneAt(car.lane, Math.min(s, car.lane.len), lat, out);
    return laneAt(car.next, Math.min(s - car.lane.len, car.next.len), car.next === car.lane.reverse ? lat : baseLatFor(car, lat), out);
  }

  /* ------------------------------------------------------------------ knocked */

  /**
   * A shove from outside (the player's car): sets the car's velocity and spin (vehicleSim
   * convention) and takes it off its line until it has stopped and the driver has recovered.
   */
  knock(car, strength) {
    if (car.mode === 'drive') car.speed = 0;
    car.mode = 'knocked';
    car.t = 0;
    this.release(car);
    if (car.honkCd <= 0) {
      car.honkCd = 1.5;
      this.events.push({ type: 'crash', car, strength });
    }
  }

  knocked(car, dt) {
    const st = car.state;
    car.t += dt;
    if (car.mode === 'knocked') {
      st.x += st.vx * dt;
      st.z += st.vz * dt;
      st.yaw += st.yawRate * dt;
      const v = Math.hypot(st.vx, st.vz);
      const nv = Math.max(0, v - 5 * dt) * Math.exp(-0.8 * dt);
      if (v > 1e-6) { st.vx *= nv / v; st.vz *= nv / v; }
      st.yawRate *= Math.exp(-3 * dt);
      // walls and posts stop it; other cars are pushed apart by mass (below, and Life.js for parked ones)
      if (this.collision) collide(st, car.T, this.collision, CAR_IGNORES_CARS);
      if (nv < 0.25 && Math.abs(st.yawRate) < 0.15) {
        st.vx = st.vz = st.yawRate = 0;
        car.mode = 'shaken';
        car.t = 0;
        this.events.push({ type: 'honk', car }, { type: 'shout', car, text: pick(this.rand, CRASH_SHOUTS) });
      }
    } else if (car.t > 3 + this.rand() * 2) {
      // back to driving: pick up the lane from the nearest point to where the car ended up
      car.s = nearestS(car.lane, st.x, st.z);
      car.speed = 0;
      car.lat = signedLat(car.lane, car.s, st.x, st.z);
      car.latTarget = baseLat(car.lane);
      car.mode = 'drive';
    }
  }
}

/* -------------------------------------------------------------------- helpers */

const ROAD_SHOUTS = ['Get out the road!', 'Move, will you!', 'Are you lost, mate?', 'Pavement\'s over there!'];
const CRASH_SHOUTS = ['Oi! Watch it!', 'You what?!', 'My car!', 'Learn to drive!', 'I\'m getting your reg!'];

const _road = new Float32Array(Math.ceil((PINCH_LOOK + 4) / ROUTE_STEP) * 4), _full = new Uint8Array(_road.length / 4), _line = new Float32Array(_road.length / 4);
const _sa = { gap: 0, side: 0, lat: 0, r: 0, kind: 'static' };
const _ov = { nx: 0, nz: 0, depth: 0, x: 0, z: 0 };
/** Which way a car going from lane a into lane b turns at the junction between them: -1 left, 1 right, 0 straight on (or no junction). */
export function turnAt(a, b) {
  if (!a.to.radius || b === a.reverse) return 0;
  const p = laneAt(a, a.len - 3, 0, _w0), q = laneAt(b, 6, 0, _w1);
  const angle = Math.atan2(p.dx * q.dz - p.dz * q.dx, p.dx * q.dx + p.dz * q.dz);
  return Math.abs(angle) < TURNING ? 0 : Math.sign(angle);
}

const _w0 = { x: 0, z: 0, dx: 0, dz: 0 }, _w1 = { x: 0, z: 0, dx: 0, dz: 0 };
const _p0 = { x: 0, z: 0, dx: 0, dz: 0 }, _p1 = { ...(_p0) }, _p2 = { ...(_p0) }, _p3 = { ...(_p0) };

export function cruise(lane) {
  return CRUISE[lane.rank] ?? 5;
}

/** How far left of the centre line a car drives in this lane (0 on one-way streets). */
export function baseLat(lane) {
  if (!lane.reverse) return 0;
  return Math.min(2.2, lane.edge.road.width / 4);
}

function baseLatFor(car, lat) {
  return car.next ? baseLat(car.next) + (lat - baseLat(car.lane)) : lat;
}

/** Distance along a lane nearest to (x, z) (to 1 m). */
export function nearestS(lane, x, z) {
  let best = 0, bestD = Infinity;
  const p = { x: 0, z: 0, dx: 0, dz: 0 };
  for (let s = 0; s <= lane.len; s += 1) {
    laneAt(lane, s, 0, p);
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < bestD) { bestD = d; best = s; }
  }
  return best;
}

function signedLat(lane, s, x, z) {
  const p = laneAt(lane, s, 0, { x: 0, z: 0, dx: 0, dz: 0 });
  // left of travel is (dz, -dx)
  return (x - p.x) * p.dz + (z - p.z) * -p.dx;
}

export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const pick = (rand, list) => list[Math.floor(rand() * list.length)];
export { KNOCK_MIN };
