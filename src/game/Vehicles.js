import * as THREE from 'three';
import { carModel, wheelModel } from '../world/estate.js';
import { pointInRing } from '../world/osm.js';
import { CollisionWorld, CAR_IGNORES_CARS } from '../world/collision.js';
import { VEHICLE_TYPES, createVehicleState, stepVehicle, forwardSpeed, bodyCircles, fitsAt, carContact, boxOverlap, boxSegment } from './vehicleSim.js';
import { CarFx } from './carFx.js';
import { sfx } from './sfx.js';
import { crashDamage, landingDamage, binDamage } from './health.js';
import { applyPose, resetPose } from '../characters/poses.js';
import { TRAFFIC_COLOURS } from './life/traffic.js';
import { poseRider, clearRider } from './bikes/rider.js';
import { cadence, leanFor, tooSteep, stepWheelie, newWheelie, wheelieSteer, inSweetSpot, LOOP_OUT, WHEELIE_MIN, SIDE_MAX } from './bikes/types.js';
import { getSaveStore } from '../account/SaveStore.js';
import { CAR_RESET } from '../../shared/protocol.js';

/**
 * Taking and driving the parked cars and vans on the estate (roadmap Phase 5b).
 *
 * Every parked car starts as one instance in the estate's instanced meshes, with three static
 * collision circles. Walk up to one and press F: you rattle the door handle for a moment
 * (sometimes setting the alarm off), then you're in. From then on that car is a `Vehicle`:
 * its parked instance is hidden, its static circles are switched off, and it's drawn by its
 * own little group of count-1 InstancedMeshes that share the parked cars' geometry and
 * materials (so no new shaders to compile mid-game), with wheels that spin and steer.
 *
 *  - Driving: W/S throttle / brake / reverse, A/D steer, Space handbrake, X horn,
 *    R back onto the nearest road, F get out (below ~15 mph; the car rolls on without you).
 *  - Physics: src/game/vehicleSim.js (grip, drift, collisions). Cars can't go up onto raised
 *    platforms (terrace, café floor, skate ramps); grass has less grip than tarmac.
 *  - A car you've left keeps three dynamic collision circles, so people and the ball bump into it,
 *    and it's unlocked from then on. Left alone for two minutes with nobody near, it goes back
 *    to its parking spot.
 *  - What makes it fun to drive (and what tells you what the car is doing): skid marks, tyre
 *    smoke and grass dust, sparks off walls, brake and reversing lights (carFx.js); parked cars
 *    you hit get shoved (they wake up as live cars, still locked); wheelie bins go flying;
 *    the park's mounds throw you into the air; drifts and jumps score points (dash + pop-ups,
 *    best drift kept in the save's `records`, src/account/SaveStore.js).
 *  - Online: the driver simulates their own car and sends it as their position (mode 'car',
 *    with the car's id); everyone else draws that car there. A car can only have one driver
 *    (the server refuses a second one), and where a car was left is shared with the lobby.
 *  - Bikes (src/game/bikes) are one-off vehicles too, with `bike` set: the rider shows, they go up
 *    ramps, and a hard knock throws you off. A push bike or an electric one you just get on (Space
 *    hops, X is a bell); a petrol one (a moped, a motorbike) you hot-wire first, like breaking into a
 *    car. On any bike, hold Space and W to wheelie (feather W on the balance point, A/D keep it upright,
 *    S drops it; too far and you loop it); tap Space to hop (push bikes and dirt bikes).
 */

const EXIT_SPEED = 7; // m/s: you can get out below this (about 15 mph)
const SEATS = { car: 4, van: 3 }; // with the driver: a car takes the whole lobby (4), a van's front bench 3; bikes are one-up
const BREAK_IN_TIME = 1.3;
const ALARM_CHANCE = 0.35;
const ALARM_TIME = 7;
const RESPAWN_IDLE = 120; // s
const REACH = 1.1; // how far outside the bodywork you can be and still reach the door
const MPH = 2.23694;
const MASS = { car: 1, van: 1.6, bike: 0.08 };
const THROWN_OFF = 6.5; // m/s: hitting something harder than this on a bike, you come off it
const BIKE_ALARM_CHANCE = 0.2; // (a moped or a motorbike being hot-wired)
// carjacking traffic (src/game/life): you can grab the door of a car doing up to this (m/s, ≈ 20 mph)
const JACK_SPEED = 9;
const JACK_RUN = 6; // m/s to the driver's door
const JACK_GRAB = 0.35, JACK_PULL = 0.5, JACK_CLIMB = 0.4; // s: open the door, haul them out, get in
const JACK_SHOUTS = ['Oi! Get off me!', 'That\'s my car!', 'What are you doing?!', 'Help! He\'s robbing me!'];
// A car taken from the traffic gets an id above the parked ones (still under the server's 4096):
// AMBIENT + n·32 + van·16 + colour, so everyone in the lobby can draw it from the id alone.
const AMBIENT = 3000;
const G = 9.81;
const MAX_KNOCKED_BINS = 30;
const BIN_COMBO_MS = 4000; // bins hit closer together than this count as one combo ("Bin! ×3")

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4(), _v = new THREE.Vector3(), _one = new THREE.Vector3(1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0), AXLE = new THREE.Vector3(1, 0, 0);
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

export class Vehicles {
  /** Best drift (points): kept in the save. */
  get best() {
    return loadRecord('driftBest');
  }

  set best(pts) {
    saveRecord('driftBest', pts);
  }

  constructor({ world, scene, player, hud, follow, renderer = null }) {
    Object.assign(this, { world, scene, player, hud, follow, renderer });
    this.slots = world.parkedVehicles || [];
    this.live = new Map(); // slot id → Vehicle (taken at least once)
    // one-off vehicles with their own model and no parking spot (Shep's van, src/game/shepVan):
    // id → slot { id, x, z, rot, van, color, colliders: [], custom: { label, build(), owned(), keep() } }
    this.extraSlots = new Map();
    this.driving = null; // the Vehicle I'm in
    this.riding = null; // online, in someone else's car: { v, seat } (seat 1–3; they drive)
    this.breakIn = null; // { v, t, alarm }
    this.jack = null; // pulling a driver out of a traffic car: { car, phase, t, … }
    this.ambient = null; // set by main: the traffic (Life) to carjack from
    this.engine = null;
    this.prompt = '';
    this.online = null; // set by main: { send(msg), driverOf(id), positions() }
    this.models = { car: null, van: null };
    this.materials = this.findMaterials();
    this.instances = this.mapInstances();
    this.platforms = world.terrain?.platforms || [];
    this.hornAt = 0;
    this.fx = new CarFx(scene);
    this.bins = this.setupBins();
    this.combo = { pts: 0, gap: 0 }; // the drift going on now
    this.wheelieRun = { t: 0, m: 0, sweet: 0, gap: 0 }; // the wheelie going on now (seconds, metres, seconds on the balance point)
    this.spaceT = null; // how long Space has been held on a bike (a short tap hops)
    this.smokeAcc = 0;
    this.near = { slots: [], live: [], bins: [] };
    this.hit = { x: 0, z: 0, nx: 0, nz: 0 };
  }

  /* --------------------------------------------------------------- set-up */

  /** The parked cars' own materials, so drivable cars use the same (already compiled) shaders. */
  findMaterials() {
    const find = (name) => this.world.group.children.find((m) => m.name === name)?.material;
    return { paint: find('cars-body') || find('vans-body'), trim: find('cars-trim') || find('vans-trim') };
  }

  /** slot id → every instance that draws it ([{ mesh, index }]) in the chunked parked-car meshes. */
  mapInstances() {
    return instanceMap(this.world.group.children, this.slots, /^(cars|vans)-/, (s, mesh) => s.van === mesh.name.startsWith('vans'));
  }

  /** Wheelie bins: where they are (in 8 m cells), their instances, and what a flying one is drawn with. */
  setupBins() {
    const list = this.world.bins || [];
    const grid = new Map();
    for (const b of list) {
      const k = `${Math.floor(b.x / 8)},${Math.floor(b.z / 8)}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(b);
      b.knocked = false;
    }
    const inst = instanceMap(this.world.group.children, list, /^wheelie-bin/, () => true);
    const find = (name) => this.world.group.children.find((m) => m.name === name);
    const paint = find('wheelie-bins'), trim = find('wheelie-bin-wheels');
    return { list, grid, inst, paint, trim, flying: [] };
  }

  binsNear(x, z) {
    const out = [], gx = Math.floor(x / 8), gz = Math.floor(z / 8);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) out.push(...(this.bins.grid.get(`${gx + i},${gz + j}`) || []));
    return out;
  }

  model(van) {
    const k = van ? 'van' : 'car';
    if (!this.models[k]) {
      const m = carModel(van, { wheels: false });
      this.models[k] = { paint: m.paint.build(), trim: m.trim.build(), wheel: wheelModel().build(), wheelPos: m.wheelPos, lights: lightsGeometry(van) };
    }
    return this.models[k];
  }

  /** Shows or hides the parked copy of a car (and its static colliders). */
  setParked(slot, on) {
    for (const it of this.instances.get(slot.id) || []) {
      it.mesh.setMatrixAt(it.index, on ? it.matrix : ZERO);
      it.mesh.instanceMatrix.needsUpdate = true;
    }
    for (const c of slot.colliders) c.disabled = !on;
  }

  /** The drivable version of a parked car (made the first time someone takes it). */
  vehicle(id) {
    let v = this.live.get(id);
    if (v) return v;
    const slot = this.extraSlots.get(id) || (id >= AMBIENT ? ambientSlot(id) : this.slots[id]);
    if (!slot) return null;
    v = new Vehicle(this, slot);
    this.live.set(id, v);
    this.setParked(slot, false);
    return v;
  }

  /** Puts a car back in its parking spot, as it was at the start. */
  respawn(v) {
    v.dispose();
    this.live.delete(v.slot.id);
    if (!v.slot.ambient && !v.slot.custom) this.setParked(v.slot, true); // (a carjacked one, or a one-off, just goes)
  }

  /** True if nothing else (another live car, or traffic) is sitting where v was parked, so it can go back. */
  slotClear(v) {
    if (v.slot.ambient) return true;
    const home = slotPose(v.slot), T = v.type;
    for (const o of this.live.values()) {
      if (o === v) continue;
      const dx = o.state.x - home.x, dz = o.state.z - home.z;
      if (dx * dx + dz * dz > 64) continue;
      if (boxOverlap(home, T, o.state, o.type, _ov)) return false;
    }
    // nor a passing traffic car (a slot parked in the road)
    for (const c of this.ambient?.trafficCars || []) {
      const dx = c.state.x - home.x, dz = c.state.z - home.z;
      if (dx * dx + dz * dz < 64 && boxOverlap(home, T, c.state, c.T, _ov)) return false;
    }
    return true;
  }

  /**
   * Loose cars (nobody driving them here or online) never end up inside each other: one
   * shoved or rolled into another pushes it along, and a parked car it's forced into wakes
   * up and gets shoved too (so you can't squash a car through its neighbour).
   */
  separateLoose(now) {
    const loose = this.near.loose || (this.near.loose = []);
    loose.length = 0;
    for (const v of this.live.values()) if (v.driver === null) loose.push(v);
    if (!loose.length) return;
    const others = []; // driven by someone else in the lobby: their game moves it, so it's immovable here
    for (const v of this.live.values()) if (v.driver !== null && v !== this.driving) others.push(v);
    for (let i = 0, n = loose.length; i < n; i++) {
      const v = loose[i], s = v.state;
      for (const slot of this.slots) {
        if (this.live.has(slot.id)) continue;
        const dx = slot.x - s.x, dz = slot.z - s.z;
        if (dx * dx + dz * dz > 49) continue;
        if (!(boxOverlap(s, v.type, slotPose(slot), slotType(slot), _ov)?.depth > 0.03)) continue;
        const o = this.vehicle(slot.id); // wakes up where it was parked (still locked)
        if (o) loose.push(o);
      }
    }
    if (loose.length < 2) return;
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      for (let i = 0; i < loose.length; i++) {
        for (let j = i + 1; j < loose.length; j++) {
          const a = loose[i], b = loose[j], sa = a.state, sb = b.state;
          const dx = sa.x - sb.x, dz = sa.z - sb.z;
          if (dx * dx + dz * dz > 49) continue;
          if (!(boxOverlap(sa, a.type, sb, b.type, _ov)?.depth > 0.01)) continue;
          carContact(sa, a.type, MASS[a.type.label], sb, b.type, MASS[b.type.label]);
          for (const o of [a, b]) {
            o.touched = now;
            o.left = true;
            o.reported = false;
            o.placeSolid();
          }
          moved = true;
        }
      }
      for (const a of loose) {
        for (const o of others) {
          const dx = a.state.x - o.state.x, dz = a.state.z - o.state.z;
          if (dx * dx + dz * dz > 49 || !(boxOverlap(a.state, a.type, o.state, o.type, _ov)?.depth > 0.01)) continue;
          carContact(a.state, a.type, MASS[a.type.label], o.state, o.type, 1e6);
          a.touched = now; a.left = true; a.reported = false;
          a.placeSolid();
          moved = true;
        }
      }
      if (!moved) break;
    }
  }

  /* ------------------------------------------------------------ queries */

  get active() {
    return !!(this.driving || this.riding || this.breakIn || this.jack);
  }

  /** Something to show in the HUD: { mph, gear } while driving. */
  get dash() {
    if (!this.driving) return null;
    const vF = forwardSpeed(this.driving.state);
    const v = this.driving, run = this.wheelieRun;
    const wheelie = v.bike && run.t > 0.5 ? Math.round(run.t * 10) / 10 : 0;
    // the wheelie meter: how far up the front is against this bike's balance point, and how it's leaning
    const w = v.bike ? v.wheelie : null;
    const meter = w && (w.a > 0.02 || run.t > 0) ? { a: w.a, balance: v.type.balance || 0.9, loop: LOOP_OUT, lean: w.lean / SIDE_MAX, sweet: inSweetSpot(w.a, v.type) } : null;
    return { mph: Math.round(Math.abs(vF) * MPH), reverse: vF < -0.5, drift: Math.round(this.combo.pts), best: this.best, wheelie, wheelieM: wheelie ? Math.round(run.m) : 0, meter };
  }

  /** The car (live or parked) whose door you can reach from (x, z), nearest first. */
  reachable(x, z) {
    let best = null, bestD = Infinity;
    const test = (cx, cz, yaw, T, item, reach = REACH) => {
      const dx = x - cx, dz = z - cz;
      if (dx * dx + dz * dz > 49) return;
      // in the car's frame: across (right +) and along (forward +)
      const across = dx * Math.cos(yaw) - dz * Math.sin(yaw);
      const along = -dx * Math.sin(yaw) - dz * Math.cos(yaw);
      const ox = Math.max(0, Math.abs(across) - T.width / 2), oz = Math.max(0, Math.abs(along) - T.length / 2);
      const d = Math.hypot(ox, oz);
      if (d < reach && d < bestD) { bestD = d; best = item; }
    };
    for (const s of this.slots) {
      if (this.live.has(s.id)) continue;
      test(s.x, s.z, s.rot, VEHICLE_TYPES[s.van ? 'van' : 'car'], { slot: s });
    }
    for (const v of this.live.values()) {
      if (v === this.driving) continue;
      test(v.state.x, v.state.z, v.state.yaw, v.type, { v });
    }
    // traffic: someone's driving it, but if it isn't going too fast you can grab the door
    for (const car of this.ambient?.trafficCars || []) {
      const sp = Math.hypot(car.state.vx, car.state.vz);
      if (car.mode === 'jacked' || sp > JACK_SPEED) continue;
      test(car.state.x, car.state.z, car.state.yaw, car.T, { traffic: car }, REACH + sp * 0.15); // (a lunge for a moving one)
    }
    return best;
  }

  /* ---------------------------------------------------------------- per frame */

  /**
   * Every frame, before the camera: breaking in, driving (input: { move, held(code),
   * wasPressed(code), fPressed }), and everyone else's cars. Returns true while the player is
   * busy with a car, so main doesn't walk them around.
   */
  update(dt, input) {
    this.prompt = '';
    if (this.breakIn) this.updateBreakIn(dt);
    else if (this.jack) this.updateJack(dt);
    else if (this.driving) this.updateDriving(dt, input);
    else if (this.riding) this.updateRiding(input);
    // everybody else's cars: parked, rolling, or driven by someone in the lobby
    const now = performance.now() / 1000;
    for (const v of [...this.live.values()]) {
      if (v === this.driving) continue;
      if (v.driver === null) {
        const moving = v.state.vx || v.state.vz;
        v.coast(dt);
        if (moving) this.effects(v, dt, { throttle: 0, handbrake: v.locked });
        if (v.state.vx || v.state.vz) v.touched = now;
        else if (v.left && !v.reported && now - v.reportedAt > 0.4) this.report(v); // (the server takes one every 250 ms)
        if (now - v.touched > RESPAWN_IDLE && !v.slot.custom?.keep?.() && !this.anyoneNear(v, 30) && v !== this.breakIn?.v && this.slotClear(v)) this.respawn(v);
      }
      v.sync(dt);
    }
    this.separateLoose(now);
    this.updateBins(dt);
    this.fx.update(dt, this.follow.camera, this.renderer);
    if (this.alarm) {
      this.alarm.t -= dt;
      this.alarm.beep -= dt;
      if (this.alarm.beep <= 0) { this.alarm.beep = 0.5; sfx.alarm(); }
      if (this.alarm.t <= 0) this.alarm = null;
    }
    return this.active;
  }

  /**
   * On foot, when nothing else nearby wants F: offers the nearest car you can reach, and
   * F starts breaking into it (or gets straight in, if it's been taken before). Returns the prompt.
   */
  interact(fPressed) {
    if (this.active) return '';
    const p = this.player.position;
    const near = this.reachable(p.x, p.z);
    if (!near) return '';
    if (near.traffic) {
      if (fPressed) this.startJack(near.traffic);
      return `F pull the driver out of the ${near.traffic.T.label}`;
    }
    const id = near.v ? near.v.slot.id : near.slot.id;
    const taken = near.v && near.v.driver !== null ? this.online?.driverOf(id) || 'Someone' : this.online?.driverOf(id);
    const custom = (near.v?.slot || near.slot)?.custom;
    // someone's sat on it (a Sur-Ron's owner, src/game/bikes/Owners.js): F takes it off him
    const held = !taken && custom?.held?.();
    if (held) { if (fPressed) custom.take(); return held; }
    const what = custom?.label || `the ${(near.v?.type || VEHICLE_TYPES[near.slot.van ? 'van' : 'car']).label}`;
    if (taken && near.v && !near.v.bike) {
      // a friend's driving it: ride along (once they've slowed down enough to open a door)
      const seat = this.freeSeat(near.v);
      if (!seat) return `${taken}'s ${near.v.type.label} is full`;
      if (Math.hypot(near.v.state.vx, near.v.state.vz) > EXIT_SPEED) return `${taken} is driving ${custom ? what : what.replace('the ', 'this ')}`;
      if (fPressed) this.takeSeat(near.v, seat);
      return `F get in with ${taken}`;
    }
    if (taken) return `${taken} is ${near.v?.bike ? 'riding' : 'driving'} ${custom ? what : what.replace('the ', 'this ')}`;
    if (fPressed) this.startBreakIn(near);
    if (custom?.owned?.()) return 'F get in your van'; // (your own: no breaking in)
    if (near.v?.bike) return near.v.locked ? `F hot-wire ${what}` : `F get on ${what}`;
    return near.v && !near.v.locked ? `F get in ${what}` : `F break into ${what}`;
  }

  anyoneNear(v, r) {
    // (inside a shop you count as at its door: a car you left outside stays put)
    const list = [this.here || this.player.position, ...(this.online?.positions() || [])];
    return list.some((q) => Math.hypot(q.x - v.state.x, q.z - v.state.z) < r);
  }

  startBreakIn(near) {
    const v = near.v || this.vehicle(near.slot.id);
    if (!v) return;
    v.touched = performance.now() / 1000;
    if (v.bike && !v.locked) { this.enter(v); return; }
    const p = this.player.position;
    this.player.velocity.set(0, 0, 0);
    this.player.facing = Math.atan2(-(v.state.x - p.x), -(v.state.z - p.z));
    if (!v.locked || v.slot.custom?.owned?.()) {
      this.breakIn = { v, t: BREAK_IN_TIME - 0.3, alarm: false };
      return;
    }
    this.breakIn = { v, t: 0, alarm: Math.random() < (v.bike ? BIKE_ALARM_CHANCE : ALARM_CHANCE), clicks: 0 };
    this.hud.toast(v.bike ? `Hot-wiring the ${v.type.name}…` : `Jiggling the door of the ${v.type.label}…`, 1400);
  }

  updateBreakIn(dt) {
    const b = this.breakIn;
    b.t += dt;
    const v = b.v;
    // rattle the handle: the body rocks a little
    v.jiggle = b.t < BREAK_IN_TIME - 0.3 ? 1 : 0;
    if (v.locked && b.t > b.clicks * 0.22) { b.clicks++; sfx.jiggle(); }
    // hand on the door handle: rattling it (locked) or just opening it
    const P = this.player;
    P.character.update(dt, { speed: 0, camera: this.follow.camera, facing: P.facing, screenDirX: 0, pose: 'Jiggle' });
    applyPose(P.character, 'Jiggle', { facing: P.facing, t: v.locked ? b.t : 0 });
    this.prompt = v.locked ? (v.bike ? 'Hot-wiring…' : 'Breaking in…') : '';
    if (b.t < BREAK_IN_TIME) return;
    this.breakIn = null;
    resetPose(P.character);
    v.jiggle = 0;
    if (v.locked && b.alarm) {
      this.alarm = { v, t: ALARM_TIME, beep: 0 };
      this.hud.toast(v.bike ? 'The alarm\'s going off! Ride!' : 'The alarm\'s going off! Drive!', 3000);
    } else if (v.locked && !v.bike) { // (a bike says its own controls as you get on)
      this.hud.toast(`You're in. W/S drive, A/D steer, Space handbrake, F get out.`, 4000);
    }
    if (v.locked && !v.slot.custom?.owned?.()) this.onCrime?.(v.bike ? 'hotwire' : 'car'); // (src/game/wanted)
    v.locked = false;
    this.enter(v);
  }

  /* ------------------------------------------------------------ carjacking */

  /** F by a traffic car: it stops, you run to the driver's door and haul them out. */
  startJack(car) {
    this.ambient.holdCar(car);
    const p = this.player.position;
    this.player.velocity.set(0, 0, 0);
    this.player.vault = null;
    this.jack = { car, phase: 'run', t: 0, driver: null, from: { x: p.x, z: p.z } };
  }

  /**
   * The carjack, phase by phase: run (to the driver's door, round the car if need be, while it
   * brakes) → grab (open the door, reach in) → pull (the driver comes out) → climb (thrown to the
   * ground, they get up and run; you get in) → driving it.
   */
  updateJack(dt) {
    const J = this.jack, car = J.car, st = car.state, T = car.T;
    if (!this.ambient.trafficCars.includes(car)) { this.endJack(); return; } // (gone: culled)
    J.t += dt;
    // the driver stamps on the brakes
    const sp = Math.hypot(st.vx, st.vz);
    if (sp > 0) {
      const nv = Math.max(0, sp - 14 * dt);
      st.vx *= nv / sp; st.vz *= nv / sp;
      st.x += st.vx * dt; st.z += st.vz * dt;
    }
    st.yawRate = 0;
    const fx = -Math.sin(st.yaw), fz = -Math.cos(st.yaw), rx = Math.cos(st.yaw), rz = -Math.sin(st.yaw);
    const at = (across, along) => ({ x: st.x + rx * across + fx * along, z: st.z + rz * across + fz * along });
    const door = at(T.width / 2 + 0.45, 0.25); // UK: the driver sits on the right
    const seat = at(0.38, 0.25);
    const P = this.player, pos = P.position;
    const faceCar = Math.atan2(rx, rz); // looking in through the driver's door
    let speed = 0, facing = faceCar, pose = null;
    if (J.phase === 'run') {
      // the passenger side, or way off the end: run round the nearer end of the car first
      const dx = pos.x - st.x, dz = pos.z - st.z;
      const across = dx * rx + dz * rz, along = dx * fx + dz * fz;
      let goal = door;
      if (across < T.width / 2 + 0.2) goal = at(T.width / 2 + 0.6, Math.sign(along || 1) * (T.length / 2 + 0.5));
      if (across >= T.width / 2 + 0.2 && Math.abs(along) <= T.length / 2 + 0.6) goal = door;
      const gx = goal.x - pos.x, gz = goal.z - pos.z, gd = Math.hypot(gx, gz);
      const step = Math.min(gd, JACK_RUN * dt);
      if (gd > 1e-4) { pos.x += (gx / gd) * step; pos.z += (gz / gd) * step; facing = Math.atan2(-gx, -gz); speed = JACK_RUN; }
      const atDoor = Math.hypot(door.x - pos.x, door.z - pos.z) < 0.08;
      if ((atDoor && Math.hypot(st.vx, st.vz) < 0.3) || J.t > 2.5) {
        pos.x = door.x; pos.z = door.z;
        st.vx = st.vz = 0;
        J.phase = 'grab'; J.t = 0;
        sfx.door();
      }
    } else if (J.phase === 'grab') {
      pos.x = door.x; pos.z = door.z;
      pose = 'Push'; // reaching in for them
      if (J.t > JACK_GRAB) {
        J.driver = this.ambient.pullDriver(seat.x, seat.z, Math.atan2(-rx, -rz), JACK_SHOUTS);
        J.phase = 'pull'; J.t = 0;
      }
    } else if (J.phase === 'pull') {
      pos.x = door.x; pos.z = door.z;
      pose = 'Pull';
      const k = Math.min(1, J.t / JACK_PULL), e = k * k * (3 - 2 * k);
      const out = at(T.width / 2 + 0.75, 0.95); // out of the door, past your shoulder
      if (J.driver) this.ambient.holdDriver(J.driver, seat.x + (out.x - seat.x) * e, seat.z + (out.z - seat.z) * e, Math.atan2(-rx, -rz), 0.12 + e * 0.2);
      if (k >= 1) {
        // thrown down on the pavement side, behind you
        const land = at(T.width / 2 + 1.7, 0.6);
        if (J.driver) this.ambient.throwDriver(J.driver, land.x, land.z, Math.atan2(-rx, -rz));
        J.phase = 'climb'; J.t = 0;
      }
    } else if (J.phase === 'climb') {
      const k = Math.min(1, J.t / JACK_CLIMB);
      pos.x = door.x + (seat.x - door.x) * k; pos.z = door.z + (seat.z - door.z) * k;
      facing = Math.atan2(-fx, -fz); // turning to sit, facing the way the car does
      pose = 'Push';
      if (k >= 1) { this.finishJack(); return; }
    }
    pos.y = this.world.heightAt(pos.x, pos.z);
    P.facing = facing;
    P.character.update(dt, { speed, camera: this.follow.camera, facing, screenDirX: 0, pose });
    if (pose) applyPose(P.character, pose, { facing, t: J.t });
    else resetPose(P.character);
    this.prompt = '';
  }

  /** Out of the traffic and into a drivable car of its own (everyone in the lobby sees it). */
  finishJack() {
    const { car } = this.jack;
    const st = car.state;
    const colour = Math.max(0, TRAFFIC_COLOURS.indexOf(car.color));
    let id = null;
    for (let n = Math.floor(Math.random() * 30), i = 0; i < 30; i++, n = (n + 1) % 30) {
      const k = AMBIENT + n * 32 + (car.van ? 16 : 0) + colour;
      if (!this.live.has(k) && !this.online?.driverOf(k)) { id = k; break; }
    }
    this.endJack();
    if (id === null) return;
    this.ambient.takeCar(car);
    const v = this.vehicle(id);
    Object.assign(v.state, { x: st.x, z: st.z, yaw: st.yaw, vx: 0, vz: 0, yawRate: 0 });
    v.ground = null;
    v.locked = false;
    v.placeSolid();
    v.sync(0);
    this.enter(v);
    this.onCrime?.('carjack');
    this.hud.toast('Carjacked! W/S drive, A/D steer, F get out.', 3000);
  }

  endJack() {
    resetPose(this.player.character);
    this.jack = null;
  }

  enter(v) {
    if (this.online?.driverOf(v.slot.id)) return;
    this.driving = v;
    v.driver = 'me';
    v.setSolid(false);
    this.engine?.stop();
    if (v.bike) {
      const T = v.type;
      v.fallen = false;
      Object.assign(v.wheelie, newWheelie());
      this.wheelieRun = { t: 0, m: 0, sweet: 0, gap: 0 };
      this.spaceT = null;
      sfx.land();
      if (T.petrol) sfx.bikeStart();
      this.engine = T.electric ? sfx.motor() : T.petrol ? sfx.moto() : null;
      this.hud.toast(T.petrol || T.electric
        ? `W go, S brake, A/D steer, hold Space and W to wheelie${T.hop ? ' (tap Space to hop)' : ''}, X horn, F get off.`
        : `W pedal, S brake, A/D steer, tap Space to hop, hold Space and pedal to wheelie, X bell, F get off.`, 4000);
    } else {
      sfx.door();
      sfx.crank();
      this.engine = sfx.engine();
      this.player.object.visible = false;
    }
    this.follow.setVehicle(v);
    this.player.vault = null;
  }

  /** Gets out on the driver's side (right, in the UK), or wherever there's room. */
  exit(force = false) {
    if (this.riding) return this.leaveSeat(force);
    const v = this.driving;
    if (!v) return false;
    const vF = forwardSpeed(v.state);
    if (!force && Math.abs(vF) > EXIT_SPEED) {
      this.hud.toast(v.bike ? 'Slow down to get off!' : 'Slow down to get out!', 1500);
      return false;
    }
    v.setSolid(true);
    const s = v.state;
    const spot = this.exitSpot(v, 1);
    this.bankDrift();
    for (let i = 0; i < 4; i++) this.fx.endSkid(`${v.slot.id}:${i}`);
    v.lights.visible = false;
    this.driving = null;
    v.driver = null;
    v.left = true;
    v.reported = false;
    v.touched = performance.now() / 1000;
    this.engine?.stop();
    this.engine = null;
    if (v.bike) { v.pedalling = false; this.bankWheelie(); Object.assign(v.wheelie, newWheelie()); clearRider(this.player.character); } else sfx.door();
    this.player.object.visible = true;
    this.player.teleport(spot.x, spot.z, s.yaw);
    this.follow.setVehicle(null);
    v.reported = false;
    this.report(v, true); // the others see it roll on, then where it stops
    return true;
  }

  /** Somewhere to stand beside the car: the `side` door first (1 the driver's, -1 the passenger's), else wherever there's room. */
  exitSpot(v, side) {
    const T = v.type, s = v.state;
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
    const col = this.world.collision;
    const w = side * (T.width / 2 + 0.6);
    const spots = [[w, -0.3], [-w, -0.3], [0, T.length / 2 + 0.7], [0, -(T.length / 2 + 0.7)], [w, 1], [-w, 1]];
    for (const [a, b] of spots) {
      const x = s.x + rx * a + fx * b, z = s.z + rz * a + fz * b;
      if (col.isFree(x, z, 0.42) && !col.crossesWall(s.x, s.z, x, z)) return { x, z };
    }
    return col.findFreeSpot(s.x + rx * side * 2, s.z + rz * side * 2, 0.42);
  }

  /* ------------------------------------------------------------ passengers */

  /** The first empty passenger seat in v (1–3), or 0 when it's full (or a bike). */
  freeSeat(v) {
    if (v.bike) return 0;
    const n = (v.type.seats || SEATS[v.slot.van ? 'van' : 'car']) - 1;
    const taken = this.online?.seatsTaken?.(v.slot.id) || new Set();
    for (let seat = 1; seat <= n; seat++) if (!taken.has(seat)) return seat;
    return 0;
  }

  /** Online: into a friend's car as a passenger. They drive; my position rides along with the car. */
  takeSeat(v, seat) {
    this.riding = { v, seat };
    this.player.velocity.set(0, 0, 0);
    this.player.vault = null;
    this.player.object.visible = false;
    sfx.door();
    this.follow.setVehicle(v);
    this.placeRider();
    const who = this.online?.driverOf(v.slot.id);
    this.hud.toast(who ? `You're riding with ${who}. F get out when it slows down.` : 'F get out.', 3500);
  }

  /** Sat in the car: wherever it goes (they drive it, or it's left rolling), I go. */
  placeRider() {
    const v = this.riding?.v;
    if (!v) return;
    const s = v.state;
    this.player.position.set(s.x, v.group.position.y, s.z);
    this.player.velocity.set(s.vx, 0, s.vz);
    this.player.facing = s.yaw;
    this.player.speed = Math.hypot(s.vx, s.vz);
  }

  updateRiding(input) {
    const v = this.riding.v;
    if (this.live.get(v.slot.id) !== v) { this.leaveSeat(true); return; } // (gone)
    this.placeRider();
    const who = v.driver !== null && v.driver !== 'me' ? this.online?.driverOf(v.slot.id) : null;
    this.prompt = who ? `Riding with ${who} · F get out` : 'F get out';
    if (input.fPressed) this.leaveSeat();
  }

  /** Out of the passenger seat, on the passenger's side (left, in the UK). */
  leaveSeat(force = false) {
    const r = this.riding;
    if (!r) return false;
    const v = r.v;
    if (!force && Math.hypot(v.state.vx, v.state.vz) > EXIT_SPEED) {
      this.hud.toast('Not while it\'s going this fast!', 1500);
      return false;
    }
    const spot = this.exitSpot(v, -1);
    this.riding = null;
    sfx.door();
    this.player.object.visible = true;
    this.player.teleport(spot.x, spot.z, v.state.yaw);
    this.follow.setVehicle(null);
    return true;
  }

  updateDriving(dt, input) {
    const v = this.driving;
    // hold: a lobby race's grid before the lights go green (src/game/lobby/RaceMode.js)
    const controls = this.hold ? { throttle: 0, steer: 0, handbrake: true } : {
      throttle: input.move.y,
      steer: input.move.x,
      handbrake: !v.bike && input.held('Space'),
    };
    if (v.bike) {
      v.pedalling = controls.throttle > 0;
      this.updateWheelie(v, dt, controls, input.held('Space') && !this.hold, input.wasPressed('Space') && !this.hold);
    }
    if (input.wasPressed('KeyX') && performance.now() - this.hornAt > 300) {
      this.hornAt = performance.now();
      if (!v.bike) sfx.horn(); else if (v.type.petrol || v.type.electric) sfx.bikeHorn(); else sfx.bell();
    }
    if (input.wasPressed('KeyR') && !this.hold) this.resetCar(v); // (not on a race's grid: you're lined up already)
    // parked cars, loose cars and bins around me are handled here (shoved / knocked flying), not as walls
    this.gatherNear(v);
    let impact = v.drive(dt, controls);
    const s = v.state;
    let sparkAt = impact > 3 ? { x: s.hitX, z: s.hitZ, nx: s.hitNx, nz: s.hitNz } : null;
    const shove = this.resolveNear(v);
    if (shove > impact) { impact = shove; sparkAt = { ...this.hit }; }
    // a hard crash hurts (src/game/health.js); a bump doesn't
    const hurt = this.player.health?.damage(crashDamage(impact), 'crash') || 0;
    if (impact > 2.5) {
      const k = Math.min(1, impact / 18);
      sfx.crash(k);
      this.follow.shake = Math.max(this.follow.shake, k);
      if (hurt >= 25) this.hud.toast(['That one hurt!', 'Ow, my neck!', 'Seatbelt, next time.'][Math.floor(Math.random() * 3)], 1400);
      else if (impact > 12) this.hud.toast(['Bump!', 'Crunch!', 'That\'ll buff out.', 'Oof!'][Math.floor(Math.random() * 4)], 1200);
      if (impact > 6 && this.combo.pts) this.dropDrift();
    }
    if (sparkAt && impact > 3) this.fx.sparkBurst(sparkAt.x, v.ground + 0.45, sparkAt.z, s.vx, s.vz, sparkAt.nx, sparkAt.nz, Math.min(22, Math.round(impact)));
    v.sync(dt);
    this.effects(v, dt, controls);
    if (!v.bike) this.scoreDrift(v, dt);
    if (v.landed) {
      const { airTime, hit } = v.landed;
      v.landed = null;
      if (v.bike && hit < 7) sfx.land();
      else if (hit > 3) { sfx.crash(Math.min(0.7, hit / 14)); this.follow.shake = Math.max(this.follow.shake, Math.min(0.8, hit / 10)); }
      this.player.health?.damage(landingDamage(hit), 'crash'); // (a big jump landed nose-first)
      this.fx.dust(s.x, v.ground, s.z, Math.min(16, 4 + Math.round(hit * 2)), this.surface(s.x, s.z) === 'grass');
      if (airTime > (v.bike ? 0.65 : 0.35)) this.hud.pop( // (a bike's hop on the flat doesn't count)
        airTime > 1 ? `Big air! ${airTime.toFixed(1)} s` : `Air ${airTime.toFixed(1)} s`, airTime > 1 ? 'bonus' : 'good');
    }
    // the player rides along: everything that follows the player (camera, minimap, grass, online) follows the car
    this.player.position.set(s.x, v.group.position.y, s.z);
    this.player.velocity.set(s.vx, 0, s.vz);
    this.player.facing = s.yaw;
    this.player.speed = Math.hypot(s.vx, s.vz);
    if (v.bike) {
      this.prompt = '';
      const T = v.type, speed = this.player.speed;
      if (T.petrol) {
        // a five-speed: the revs climb through each gear (and race with the back wheel up or in the air)
        const top = T.top, gears = [0, 0.2, 0.38, 0.56, 0.75, 0.9, 1.4].map((k) => k * top);
        let gi = 0;
        while (gi < gears.length - 2 && speed > gears[gi + 1]) gi++;
        let rpm = Math.min(1, 0.15 + (speed - gears[gi]) / (gears[gi + 1] - gears[gi]) * 0.8);
        if (v.air && controls.throttle > 0) rpm = Math.min(1, rpm + 0.25);
        if (v.wheelie.a > 0.05) rpm = Math.min(1, rpm + v.wheelie.grip * 0.3); // (on the back wheel it revs with the twist grip)
        this.engine?.set(rpm, Math.abs(controls.throttle));
      } else this.engine?.set(Math.min(1, speed / T.top + (v.wheelie.a > 0.05 ? v.wheelie.grip * 0.2 : 0)), Math.abs(controls.throttle));
      this.seat(v, this.player.character, dt);
      const hit = Math.max(impact, this.bikeHit || 0); // (bikeHit: traffic ran into me, Life.ramTraffic)
      this.bikeHit = 0;
      if (hit > THROWN_OFF) this.throwOff();
      else if (v.wheelie.a > LOOP_OUT) {
        // over backwards: the back of the bike scrapes down first
        const zr = T.wheelbase / 2 + 0.3;
        this.fx.sparkBurst(s.x + Math.sin(s.yaw) * zr, v.ground + 0.15, s.z + Math.cos(s.yaw) * zr, s.vx, s.vz, Math.sin(s.yaw), Math.cos(s.yaw), 14);
        this.throwOff('Looped it!');
      }
      else if (input.fPressed) this.exit();
      return;
    }
    // engine note: four gears, revs climb through each (and race when the wheels are off the ground)
    const vF = Math.abs(forwardSpeed(s));
    const gears = [0, 7, 13, 20, 27, 40];
    let g = 0;
    while (g < gears.length - 2 && vF > gears[g + 1]) g++;
    let rpm = Math.min(1, 0.12 + (vF - gears[g]) / (gears[g + 1] - gears[g]) * 0.8);
    if (v.air && controls.throttle > 0) rpm = Math.min(1, rpm + 0.35);
    this.engine?.set(rpm, Math.abs(controls.throttle), v.air ? 0 : Math.min(1, Math.max(0, (s.sliding - 2.5) / 6)) * Math.min(1, vF / 5));
    if (input.fPressed) this.exit();
    else this.prompt = '';
  }

  /** Whoever's riding a bike (me, or someone in the lobby), sat on it and holding on. */
  seat(v, character, dt) {
    character.update(dt, { speed: 0, camera: this.follow.camera, facing: v.state.yaw, pose: 'Sit' });
    poseRider(character, v);
    character.phase = 0; // (no footsteps)
  }

  /**
   * Someone online is on a bike: it's drawn where they are right now (front wheel up as far as
   * their game says it is), then they're sat on it.
   */
  seatRemote(character, id, dt, wheelie = 0, lean = 0) {
    const v = this.live.get(id);
    if (!v?.bike) return false;
    v.group.position.x = v.state.x; v.group.position.z = v.state.z;
    v.group.rotation.y = v.state.yaw;
    const k = Math.min(1, dt * 12);
    v.wheelie.a += (clamp(wheelie, 0, LOOP_OUT) - v.wheelie.a) * k;
    v.wheelie.lean += (clamp(lean, -SIDE_MAX, SIDE_MAX) - v.wheelie.lean) * k;
    v.group.rotation.z = (v.bikeLean || 0) - v.wheelie.lean;
    v.tip();
    this.seat(v, character, dt);
    return true;
  }

  /**
   * Space on a bike (src/game/bikes/types.js, stepWheelie, has the physics): held with W, the front
   * comes up; feather W to hover on the balance point, A/D keep it upright (and lean it round), S
   * dabs the back brake. A quick tap hops instead (push bikes and dirt bikes): straight away if you're
   * not on the throttle, else when you let go (the front's already lifting: a proper bunny hop).
   * A wheelie of over a second scores (its time, distance and time on the balance point pop up; the
   * longest is kept), losing it sideways just puts the front down, and too far over loops it.
   */
  updateWheelie(v, dt, controls, space, pressed) {
    const w = v.wheelie, T = v.type, s = v.state, speed = Math.hypot(s.vx, s.vz);
    if (pressed) {
      this.spaceT = 0;
      if (T.hop && controls.throttle <= 0 && w.a < WHEELIE_MIN) { v.hop(); this.spaceT = null; }
    } else if (this.spaceT !== null && space) this.spaceT += dt;
    else if (this.spaceT !== null) {
      if (T.hop && this.spaceT < 0.22 && w.a < WHEELIE_MIN) v.hop();
      this.spaceT = null;
    }
    const lost = w.down;
    stepWheelie(w, T, { space, throttle: controls.throttle, steer: controls.steer, speed, air: v.air }, dt);
    if (w.a > WHEELIE_MIN && !v.air) controls.steer = wheelieSteer(w, controls.steer); // (on the back wheel you steer by leaning)
    if (!lost && w.down) this.hud.toast(['Lost it!', 'Wobbly…', 'Put it down!'][Math.floor(Math.random() * 3)], 1000);
    if (w.landed > 0.15) {
      // the front comes back down: gently, or slammed (the forks bottom out, the bars shake)
      const hit = w.landed;
      if (hit > 1.4) {
        sfx.thud(Math.min(1, hit / 4));
        this.follow.shake = Math.max(this.follow.shake, Math.min(0.45, hit / 8));
        v.wobble = Math.min(1, hit / 3.5);
        const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), h = T.wheelbase / 2;
        this.fx.dust(s.x + fx * h, v.ground, s.z + fz * h, Math.min(10, 3 + Math.round(hit * 2)), this.surface(s.x, s.z) === 'grass');
      } else sfx.land();
    }
    const run = this.wheelieRun;
    if (w.a > WHEELIE_MIN && !v.air) {
      run.t += dt; run.m += speed * dt; run.gap = 0;
      if (inSweetSpot(w.a, T)) run.sweet += dt;
    } else if (run.t && !(v.air && w.a > WHEELIE_MIN)) { // (a jump on the back wheel carries on when it lands)
      run.gap += dt;
      if (run.gap > 0.25) this.bankWheelie();
    }
  }

  bankWheelie(lost = false) {
    const run = this.wheelieRun;
    if (!run) return;
    const { t, m, sweet } = run;
    this.wheelieRun = { t: 0, m: 0, sweet: 0, gap: 0 };
    if (t < 1 || lost) return;
    const best = loadRecord('wheelieBest');
    if (t > best) saveRecord('wheelieBest', Number(t.toFixed(1)));
    const extra = sweet > 1 ? ` · balance point ${sweet.toFixed(1)} s` : '';
    this.hud.pop(`Wheelie ${t.toFixed(1)} s · ${Math.round(m)} m${extra}${t > best && best ? ' · new best!' : ''}`, t > 6 || sweet > 3 ? 'bonus' : t > 2.5 ? 'perfect' : 'good');
  }

  /** For my position updates online: how far my front wheel's up, and how it leans, if I'm pulling a wheelie. */
  netRide() {
    const v = this.driving;
    if (!v?.bike || v.wheelie.a < 0.03) return null;
    return { r: 'bike', ra: [r2(v.wheelie.a), r2(v.wheelie.lean)] };
  }

  offBike(character) {
    clearRider(character);
  }

  /** Hit something hard on a bike (or a car hit you, or you looped a wheelie): it goes down and you go flying. */
  throwOff(why = null) {
    const v = this.driving;
    if (!v?.bike) return;
    const { vx, vz } = v.state, P = this.player;
    this.bankWheelie(true);
    this.exit(true);
    Object.assign(v.wheelie, newWheelie());
    v.fallen = true;
    v.state.vx *= 0.3; v.state.vz *= 0.3;
    P.launch(vx * 0.5, 3.2, vz * 0.5, () => { sfx.thump(); P.shove(0, 0); });
    this.hud.toast(why || ['Over the handlebars!', 'Ow. You came off.', 'That\'ll leave a mark.'][Math.floor(Math.random() * 3)], 1800);
  }

  /* ------------------------------------------------- what's around my car */

  /**
   * Before my car moves: parked cars and bins near it stop being walls (if I'm going fast
   * enough to shove them), and loose cars stop being walls, so resolveNear can push them about.
   */
  gatherNear(v) {
    const s = v.state, speed = Math.hypot(s.vx, s.vz), n = this.near;
    n.slots.length = 0; n.live.length = 0; n.bins.length = 0;
    const reach = 7 + speed * 0.1;
    // (always, even creeping: their circles leave gaps at the corners, so cars are boxes to each other)
    for (const slot of this.slots) {
      if (this.live.has(slot.id)) continue;
      const dx = slot.x - s.x, dz = slot.z - s.z;
      if (dx * dx + dz * dz > reach * reach) continue;
      n.slots.push(slot);
      for (const c of slot.colliders) c.disabled = true;
    }
    for (const o of this.live.values()) {
      if (o === v || o.driver !== null) continue; // someone else driving it: a wall (they own it)
      const dx = o.state.x - s.x, dz = o.state.z - s.z;
      if (dx * dx + dz * dz > reach * reach) continue;
      n.live.push(o);
      for (const c of o.solid) c.disabled = true;
    }
  }

  /** After my car moved: shove what it hit, knock bins over, put the rest back. Returns the hardest hit. */
  resolveNear(v) {
    const n = this.near, s = v.state;
    let hardest = 0;
    for (const slot of n.slots) {
      if (boxOverlap(s, v.type, slotPose(slot), slotType(slot), _ov)) {
        const o = this.vehicle(slot.id); // wakes up as a live car (still locked), where it was parked
        if (o) { n.live.push(o); continue; }
      }
      for (const c of slot.colliders) c.disabled = false;
    }
    for (const o of n.live) {
      const hit = carContact(s, v.type, MASS[v.type.label], o.state, o.type, MASS[o.type.label], this.hit);
      if (hit > 0.3) {
        hardest = Math.max(hardest, hit);
        o.touched = performance.now() / 1000;
        o.left = true;
        o.reported = false;
        if (hit > 3 && performance.now() / 1000 - o.reportedAt > 0.3) this.report(o, true);
      }
      o.setSolid(true);
    }
    this.knockBinsBy(s, v.type, true);
    return hardest;
  }

  /**
   * A car (mine, a loose one rolling, or knocked traffic) against the light things in its way:
   * any wheelie bin its bodywork touches goes over, at any speed (a 15 kg bin never stops a car).
   */
  knockBinsBy(s, T, mine = false) {
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
    for (const b of this.binsNear(s.x, s.z)) {
      if (b.knocked || !b.collider) continue;
      const dx = b.x - s.x, dz = b.z - s.z;
      const a = Math.abs(dx * rx + dz * rz) - T.width / 2, l = Math.abs(dx * fx + dz * fz) - T.length / 2;
      if (Math.hypot(Math.max(0, a), Math.max(0, l)) < 0.33) this.knockBin(b, s, mine);
    }
  }

  /**
   * A swing gate (src/world/gates.js) is a light leaf on a hinge: a car about to hit a shut one
   * bursts it open (and the lobby sees it swing) instead of stopping dead against it.
   */
  bargeGates(s, T, dt) {
    const gates = this.world.gates;
    if (!gates?.gates.length) return;
    const sp = Math.hypot(s.vx, s.vz);
    if (sp < 0.4) return; // (creeping up to it: it's a fence, get out and open it)
    const ahead = sp * dt + 0.25;
    for (const g of gates.gates) {
      if (gates.isOpen(g) || Math.hypot(g.mid[0] - s.x, g.mid[1] - s.z) > T.length + 2) continue;
      if (!boxSegment(s, T.length / 2 + ahead, T.width / 2 + ahead, g.closedSeg, _gs)) continue;
      gates.toggle(g, true);
      sfx.crash(Math.min(0.35, sp / 25));
      s.vx *= 0.9; s.vz *= 0.9; // it gives, a little
    }
  }

  /**
   * Some other car (knocked-about traffic: src/game/life) against the parked and loose cars:
   * pushed apart by mass, a parked one woken up and shoved. Returns the hardest hit (m/s).
   * wake: false leaves parked cars be (traffic driving past only brushes them); mine: false
   * leaves out the car I'm driving (Life.ramTraffic has already done that contact).
   */
  shoveFrom(s, T, mass, { wake = true, mine = true } = {}) {
    let hardest = 0;
    if (wake) for (const slot of this.slots) {
      if (this.live.has(slot.id)) continue;
      const dx = slot.x - s.x, dz = slot.z - s.z;
      if (dx * dx + dz * dz > 49 || !boxOverlap(s, T, slotPose(slot), slotType(slot), _ov)) continue;
      this.vehicle(slot.id); // wakes up where it was parked (still locked); shoved just below
    }
    const now = performance.now() / 1000;
    for (const o of this.live.values()) {
      if (o.driver !== null && o.driver !== 'me') continue; // someone else's: their game moves it
      if (!mine && o === this.driving) continue;
      const dx = o.state.x - s.x, dz = o.state.z - s.z;
      if (dx * dx + dz * dz > 49) continue;
      const hit = carContact(s, T, mass, o.state, o.type, MASS[o.type.label]);
      if (!hit && !boxOverlap(s, T, o.state, o.type, _ov)) continue;
      hardest = Math.max(hardest, hit);
      if (o !== this.driving) { o.touched = now; o.left = true; o.reported = false; }
      o.placeSolid();
    }
    return hardest;
  }

  /**
   * Me on foot against the wheelie bins (they're on wheels: a person pushes them along; Player.js
   * walks through bins and this shoves them). A bin against a wall stops, and stops me too.
   */
  shoveBins(pos, r = 0.4) {
    const col = this.world.collision;
    for (const b of this.binsNear(pos.x, pos.z)) {
      if (b.knocked || !b.collider) continue;
      const dx = b.x - pos.x, dz = b.z - pos.z, d = Math.hypot(dx, dz), min = r + 0.33;
      if (d >= min || d < 1e-5) continue;
      const ux = dx / d, uz = dz / d;
      b.collider.disabled = true;
      const want = { x: pos.x + ux * min, z: pos.z + uz * min };
      const got = col.resolve(want.x, want.z, 0.33, { person: true, npc: true });
      b.collider.disabled = false;
      // how far the bin really went along the push (a wall holds it): I'm stopped by the rest
      const moved = Math.max(0, (got.x - b.x) * ux + (got.z - b.z) * uz);
      const nx = b.x + ux * moved, nz = b.z + uz * moved;
      this.moveBin(b, nx, nz);
      const short = min - Math.hypot(nx - pos.x, nz - pos.z);
      if (short > 0) { pos.x -= ux * short; pos.z -= uz * short; }
    }
  }

  moveBin(b, x, z) {
    const dx = x - b.x, dz = z - b.z;
    if (Math.abs(dx) + Math.abs(dz) < 1e-6) return;
    // re-file it in the 8 m bin grid (binsNear) and the collision grid, or a bin pushed a few
    // metres would drop out of both and become a ghost nothing can hit
    const G = this.bins.grid, from = `${Math.floor(b.x / 8)},${Math.floor(b.z / 8)}`, to = `${Math.floor(x / 8)},${Math.floor(z / 8)}`;
    if (from !== to) {
      const old = G.get(from), i = old ? old.indexOf(b) : -1;
      if (i >= 0) old.splice(i, 1);
      if (!G.has(to)) G.set(to, []);
      G.get(to).push(b);
    }
    b.x = x; b.z = z;
    if (b.collider) this.world.collision.moveCircle(b.collider, x, z);
    const y = this.world.heightAt(x, z);
    for (const it of this.bins.inst.get(b.id) || []) {
      const e = it.matrix.elements;
      e[12] = x; e[14] = z; e[13] = y;
      it.mesh.setMatrixAt(it.index, it.matrix);
      it.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /* ------------------------------------------------------------ bins */

  knockBin(b, s, mine = true) {
    const B = this.bins;
    b.knocked = true;
    b.collider.disabled = true;
    for (const it of B.inst.get(b.id) || []) { it.mesh.setMatrixAt(it.index, ZERO); it.mesh.instanceMatrix.needsUpdate = true; }
    // it flies off ahead of the car and to the side it was hit on
    const dx = b.x - s.x, dz = b.z - s.z, d = Math.hypot(dx, dz) || 1;
    const sp = Math.hypot(s.vx, s.vz);
    const fly = {
      b, x: b.x, y: this.world.heightAt(b.x, b.z) + 0.5, z: b.z,
      vx: s.vx * 1.15 + (dx / d) * sp * 0.35, vy: 2 + sp * 0.22 + Math.random() * 1.5, vz: s.vz * 1.15 + (dz / d) * sp * 0.35,
      q: new THREE.Quaternion().setFromAxisAngle(UP, b.rot),
      spin: new THREE.Vector3(Math.random() - 0.5, (Math.random() - 0.5) * 0.5, Math.random() - 0.5).normalize().multiplyScalar(4 + sp * 0.5),
      rest: false, t: 0,
    };
    if (B.paint && B.trim) {
      fly.group = new THREE.Group();
      fly.group.name = 'flying-bin';
      const pivot = new THREE.Group();
      pivot.position.y = -0.5; // the model sits on its base; it tumbles about its middle
      const one = (mesh) => {
        const m = new THREE.InstancedMesh(mesh.geometry, mesh.material, 1);
        m.setMatrixAt(0, _m.identity());
        m.castShadow = mesh.castShadow;
        m.receiveShadow = true;
        m.frustumCulled = false;
        return m;
      };
      const body = one(B.paint);
      body.setColorAt(0, new THREE.Color(b.color));
      pivot.add(body, one(B.trim));
      fly.group.add(pivot);
      this.scene.add(fly.group);
    }
    B.flying.push(fly);
    // too many lying about: the oldest goes back where it was
    if (B.flying.length > MAX_KNOCKED_BINS) this.restoreBin(B.flying.shift());
    sfx.crash(Math.min(0.5, sp / 30));
    this.fx.dust(b.x, fly.y - 0.4, b.z, 5, false);
    if (!mine) return;
    // a combo: bins hit within a few seconds of each other
    const t = performance.now();
    if (t - (this.binAt || 0) > BIN_COMBO_MS) this.binsHit = 0;
    this.binAt = t;
    this.binsHit = (this.binsHit || 0) + 1;
    this.hud.pop(this.binsHit > 1 ? `Bin! ×${this.binsHit}` : 'Bin!', 'good');
  }

  restoreBin(f) {
    f.group?.removeFromParent();
    f.b.knocked = false;
    if (f.b.collider) f.b.collider.disabled = false;
    for (const it of this.bins.inst.get(f.b.id) || []) { it.mesh.setMatrixAt(it.index, it.matrix); it.mesh.instanceMatrix.needsUpdate = true; }
  }

  /** Knocked bins tumble, bounce and come to rest on their sides. */
  updateBins(dt) {
    for (const f of this.bins.flying) {
      if (f.rest) continue;
      f.t += dt;
      const ground = this.world.heightAt(f.x, f.z);
      f.vy -= G * dt;
      f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
      const floor = ground + 0.33; // lying on its side, its middle is about this high
      if (f.y < floor) {
        f.y = floor;
        if (f.vy < -1.5) { f.vy *= -0.35; sfx.crash(Math.min(0.25, -f.vy / 20)); } else f.vy = 0;
        f.vx *= 0.8; f.vz *= 0.8; // scrapes along the ground
        f.spin.multiplyScalar(0.75);
      }
      // walls stop it (and players online, who are moved by their own game)
      const q = this.world.collision.resolve(f.x, f.z, 0.3, { npc: true, bin: true });
      if (q.x !== f.x || q.z !== f.z) { f.x = q.x; f.z = q.z; f.vx *= -0.3; f.vz *= -0.3; }
      if (f.y < ground + 1.4) this.binHits(f, dt);
      const w = f.spin.length();
      if (w > 1e-3) f.q.premultiply(_q.setFromAxisAngle(_v.copy(f.spin).divideScalar(w), w * dt));
      if (f.y <= floor + 0.01 && Math.hypot(f.vx, f.vz) < 0.4 && Math.abs(f.vy) < 0.5) {
        // settle on its side: tip its up axis over to horizontal
        const up = _v.set(0, 1, 0).applyQuaternion(f.q);
        const flat = new THREE.Vector3(up.x, 0, up.z);
        if (flat.lengthSq() < 1e-4) flat.set(1, 0, 0);
        flat.normalize();
        f.q.premultiply(_q2.setFromUnitVectors(up, flat));
        f.vx = f.vz = f.vy = 0;
        f.spin.set(0, 0, 0);
        f.rest = true;
      }
      if (f.group) {
        f.group.position.set(f.x, f.y, f.z);
        f.group.quaternion.copy(f.q);
      }
    }
  }

  /**
   * A tumbling bin (15 kg) against what's lighter or about its weight: a standing bin goes over
   * too; a person it hits hard enough is knocked down (pedestrians) or staggered (you), slower
   * it just bounces off them.
   */
  binHits(f, dt) {
    const sp = Math.hypot(f.vx, f.vz);
    if (sp < 0.3) return;
    let bounced = false;
    for (const b of this.binsNear(f.x, f.z)) {
      if (b === f.b || b.knocked || !b.collider) continue;
      if (Math.hypot(b.x - f.x, b.z - f.z) > 0.6) continue;
      this.knockBin(b, { x: f.x, z: f.z, vx: f.vx * 0.6, vz: f.vz * 0.6 }, false);
      bounced = true;
    }
    // pedestrians and the characters (src/game/life/Life.js bump)
    if (this.ambient?.bump?.(f.x, f.z, 0.3, f.vx, f.vz, { down: 4 })) bounced = true;
    // me, on foot
    const p = this.player.position;
    if (!this.active && Math.hypot(p.x - f.x, p.z - f.z) < 0.7 && !f.hitMe) {
      f.hitMe = true;
      if (sp > 3) {
        this.player.velocity.x += f.vx * 0.35; this.player.velocity.z += f.vz * 0.35;
        this.follow.shake = Math.max(this.follow.shake || 0, Math.min(0.6, sp / 14));
        sfx.crash(Math.min(0.3, sp / 30));
        this.player.health?.damage(binDamage(sp), 'bin');
        this.hud.toast(['Ow!', 'Oof, a bin!', 'Watch it!'][Math.floor(Math.random() * 3)], 1000);
      }
      bounced = true;
    }
    if (bounced) { f.vx *= -0.35; f.vz *= -0.35; }
  }

  /* ------------------------------------------------- feedback and scoring */

  /** Skid marks, smoke / dust and brake lights for a car that's being simulated here. */
  effects(v, dt, controls = null) {
    const s = v.state, T = v.type, id = v.slot.id;
    const u = forwardSpeed(s), speed = Math.hypot(s.vx, s.vz);
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
    const grass = this.surface(s.x, s.z) === 'grass';
    const slide = clamp((s.sliding - 2.2) / 6, 0, 1);
    const hardBrake = s.braking && u > 7 ? 0.45 : 0;
    const handLock = controls?.handbrake && Math.abs(u) > 3 ? 0.6 : 0;
    let smoke = 0;
    v.wheelPos.forEach(([x, , z], i) => {
      const rear = z > 0;
      const k = v.air ? 0 : Math.max(rear ? Math.max(slide, handLock) : 0, hardBrake);
      const key = `${id}:${i}`;
      if (k <= 0.05) { this.fx.endSkid(key); return; }
      const wx = s.x + rx * x - fx * z, wz = s.z + rz * x - fz * z;
      this.fx.skid(key, wx, this.world.heightAt(wx, wz), wz, rx, rz, k, grass);
      if (rear) smoke = Math.max(smoke, k);
    });
    // smoke from the rear wheels (dust on grass), more the harder it slides
    if (smoke > 0.15 && speed > 3) {
      this.smokeAcc += dt * (grass ? 30 : 22) * smoke;
      while (this.smokeAcc >= 1) {
        this.smokeAcc -= 1;
        const [x, , z] = v.wheelPos[2 + (Math.random() < 0.5 ? 0 : 1)] || v.wheelPos.at(-1);
        const wx = s.x + rx * x - fx * z, wz = s.z + rz * x - fz * z;
        this.fx.puff(wx, v.ground, wz, s.vx, s.vz, grass, Math.min(1, smoke * 1.4));
      }
    }
    // scraping along a wall: a stream of sparks
    if (s.scrape > 4 && !v.air && Math.random() < dt * s.scrape * 1.5) {
      this.fx.sparkBurst(s.hitX, v.ground + 0.4, s.hitZ, s.vx, s.vz, s.hitNx, s.hitNz, 3);
    }
    // lights: red braking, white reversing
    const reversing = controls && controls.throttle < 0 && u < 0.5;
    const braking = controls && (s.braking || (controls.throttle < 0 && u > 0.5));
    v.lights.visible = !!(braking || reversing);
    if (v.lights.visible) v.lights.material = reversing && !braking ? this.fx.lights.reverse : this.fx.lights.brake;
  }

  /** Points for sliding at speed; banked when the slide ends, lost if you crash. */
  scoreDrift(v, dt) {
    const s = v.state, c = this.combo;
    const speed = Math.hypot(s.vx, s.vz);
    if (!v.air && s.sliding > 3 && speed > 7) {
      c.pts += s.sliding * speed * dt;
      c.gap = 0;
    } else if (c.pts) {
      c.gap += dt;
      if (c.gap > 0.6) this.bankDrift();
    }
  }

  bankDrift() {
    const pts = Math.round(this.combo.pts);
    this.combo.pts = 0;
    this.combo.gap = 0;
    if (pts < 60) return;
    this.onDrift?.(pts); // challenges + the drift record (src/game/ChallengeBoard.js)
    if (pts > this.best) {
      const first = !this.best;
      this.best = pts;
      this.hud.pop(first ? `Drift ${pts.toLocaleString()}` : `Drift ${pts.toLocaleString()} · new best!`, 'bonus');
    } else {
      this.hud.pop(`Drift ${pts.toLocaleString()}`, pts > 400 ? 'perfect' : 'good');
    }
  }

  dropDrift() {
    if (this.combo.pts > 60) this.hud.pop('Crashed: drift lost', 'warn');
    this.combo.pts = 0;
    this.combo.gap = 0;
  }

  /**
   * R while driving. In a lobby the jump has to be one the server takes (shared/protocol.js CAR_RESET): with the car
   * (nearly) stopped, a short way, not too often, and announced (Online.carReset), or the server would put the car
   * straight back where it was, against the kerb it was stuck on. (A little inside the server's limits: it measures
   * from my last update, and its clock isn't mine.)
   */
  resetCar(v) {
    if (!this.online?.active) { this.backOnRoad(v); return; }
    const s = v.state, now = performance.now();
    if (Math.hypot(s.vx, s.vz) > CAR_RESET.maxSpeed - 1) { this.hud.toast('Stop first, then R.'); return; }
    if (now - (this.resetAt ?? -Infinity) < CAR_RESET.every + 300) { this.hud.toast('Hang on a second before trying that again.'); return; }
    if (!this.backOnRoad(v, CAR_RESET.reach - 1.5)) return;
    this.resetAt = now;
    this.online.carReset(v.slot.id, s.x, s.z, s.yaw);
  }

  /** R: put the car back on the nearest road, pointing the way it was going (no further than `reach` m). Moved it? */
  backOnRoad(v, reach = Infinity) {
    const s = v.state, idx = this.world.roadIndex;
    const near = idx.nearest(s.x, s.z, 80, (r) => r.kind === 'minor' || r.kind === 'major' || r.kind === 'service');
    if (!near) return false;
    let best = null;
    const pts = near.road.points;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const c = CollisionWorld.closest({ ax, az, bx, bz }, s.x, s.z);
      if (!best || c.d < best.c.d) best = { c, ax, az, bx, bz };
    }
    if (!best) return false;
    if (best.c.d > reach) { this.hud.toast('Too far from the road here.'); return false; }
    const len = Math.hypot(best.bx - best.ax, best.bz - best.az) || 1;
    const dx = (best.bx - best.ax) / len, dz = (best.bz - best.az) / len;
    let yaw = Math.atan2(-dx, -dz);
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
    if (fx * dx + fz * dz < 0) yaw += Math.PI;
    const col = this.world.collision;
    for (const t of [0, 3, -3, 6, -6, 10, -10, 15, -15]) {
      const x = best.c.px + dx * t, z = best.c.pz + dz * t;
      if (Math.hypot(x - s.x, z - s.z) > reach) continue;
      if (fitsAt(col, v.type, x, z, yaw) && !this.onPlatform(x, z)) {
        Object.assign(s, { x, z, yaw, vx: 0, vz: 0, yawRate: 0, steer: 0 });
        v.ground = null;
        this.hud.toast('Back on the road.');
        return true;
      }
    }
    this.hud.toast('No room on the road here.');
    return false;
  }

  /** Map travel while driving: the car comes too. */
  travel(x, z) {
    if (this.riding) { this.leaveSeat(true); return false; } // (a passenger travels on foot)
    const v = this.driving;
    if (!v) return false;
    const spot = this.world.collision.findFreeSpot(x, z, 2.3);
    Object.assign(v.state, { x: spot.x, z: spot.z, vx: 0, vz: 0, yawRate: 0 });
    v.ground = null;
    v.sync(0);
    this.player.position.set(spot.x, v.group.position.y, spot.z);
    return true;
  }

  /** The server put me back somewhere (my last believable position). */
  correct(p) {
    const v = this.driving;
    if (!v) return;
    Object.assign(v.state, { x: p[0], z: p[2], vx: 0, vz: 0, yawRate: 0 });
  }

  onPlatform(x, z) {
    for (const p of this.platforms) {
      if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
      if (pointInRing(x, z, p.ring)) return true;
    }
    return false;
  }

  surface(x, z) {
    const w = this.world;
    return w.roadIndex.isNear(x, z, 0.2) || w.hardMask?.test(x, z) ? 'road' : 'grass';
  }

  /** Bodies that push the ball (the car I'm driving or anyone's moving car). */
  ballBodies() {
    const out = [];
    for (const v of this.live.values()) {
      const s = v.state;
      if (!s.vx && !s.vz && v !== this.driving) continue;
      for (const c of bodyCircles(s, v.type, [])) out.push({ x: c.x, z: c.z, vx: s.vx, vz: s.vz, r: c.r });
    }
    // traffic: a moving car hits the ball on (it used to go straight through)
    for (const car of this.ambient?.trafficCars || []) {
      const s = car.state, sp = car.mode === 'drive' ? car.speed : Math.hypot(s.vx, s.vz);
      if (sp < 0.1) continue;
      const vx = car.mode === 'drive' ? -Math.sin(s.yaw) * sp : s.vx, vz = car.mode === 'drive' ? -Math.cos(s.yaw) * sp : s.vz;
      for (const c of bodyCircles(s, car.T, [])) out.push({ x: c.x, z: c.z, vx, vz, r: c.r });
    }
    return out;
  }

  /* ---------------------------------------------------------------- online */

  /** My car, for my position updates: its id, or null when I'm on foot. */
  get myCarId() {
    return this.driving ? this.driving.slot.id : this.riding ? this.riding.v.slot.id : null;
  }

  /** My seat in that car: 0 driving, 1–3 a passenger. */
  get mySeat() {
    return this.riding ? this.riding.seat : 0;
  }

  /** Tells the lobby where a car I left has come to rest. */
  report(v, moving = false) {
    const now = performance.now() / 1000;
    // the server takes one car report from me every 250 ms: if it's too soon, the at-rest report waits
    if (this.online && now - (this.lastCarReport || 0) < 0.3) return false;
    this.lastCarReport = now;
    const s = v.state;
    v.reported = !(moving && (s.vx || s.vz)); // still rolling: another report when it stops
    v.reportedAt = now;
    if (!this.online) return true;
    const msg = { t: 'car', i: v.slot.id, p: [r2(s.x), r2(v.group.position.y), r2(s.z)], r: Math.round(s.yaw * 1000) / 1000 };
    if (v.locked) msg.k = 1;
    if (moving && (s.vx || s.vz)) msg.u = [r2(s.vx), r2(s.vz)];
    this.online.send(msg);
    return true;
  }

  /** Someone else in the lobby is driving car `id`, drawn at their (interpolated) position. */
  remoteDrive(who, id, pos, yaw, speed, dt) {
    const v = this.vehicle(id);
    if (!v) return;
    if (v === this.driving) return; // the server sorts out who keeps it
    if (this.breakIn?.v === v) { this.breakIn = null; v.jiggle = 0; resetPose(this.player.character); this.hud.toast('Someone else got in first.'); }
    if (v.driver === null) v.setSolid(true);
    v.driver = who;
    v.locked = false;
    const s = v.state;
    const dx = pos.x - s.x, dz = pos.z - s.z;
    if (dt > 0 && dx * dx + dz * dz < 25) { s.vx = dx / dt; s.vz = dz / dt; } else { s.vx = 0; s.vz = 0; }
    if (v.bike && dt > 0) {
      // (not simulated here: how it leans and steers comes from how fast it's turning)
      const turn = Math.atan2(Math.sin(yaw - s.yaw), Math.cos(yaw - s.yaw)) / dt;
      s.accelR += (clamp(-turn * speed, -9, 9) - s.accelR) * Math.min(1, dt * 8);
      s.steer += (clamp(-turn * v.type.wheelbase / Math.max(1, speed), -0.6, 0.6) - s.steer) * Math.min(1, dt * 8);
      v.pedalling = speed > 1;
      v.fallen = false;
    }
    s.x = pos.x; s.z = pos.z;
    s.yaw = yaw;
    // how sideways it's going (not simulated here): for the tyre squeal others hear (src/audio/Soundscape.js)
    const side = Math.abs(s.vx * Math.cos(yaw) - s.vz * Math.sin(yaw));
    s.sliding += (side - s.sliding) * Math.min(1, dt * 8);
    s.wheelSpin += (speed / v.type.wheelRadius) * dt * Math.sign(forwardSpeed(s) || 1);
    v.touched = performance.now() / 1000;
    v.placeSolid();
    if (this.riding?.v === v) this.placeRider(); // (I'm in it: straight away, so the camera doesn't trail a frame behind)
  }

  /** They got out (or left the lobby): the car stays where it is. */
  remoteRelease(who) {
    for (const v of this.live.values()) {
      if (v.driver !== who) continue;
      v.driver = null;
      v.state.vx = v.state.vz = 0;
      if (v.bike) { Object.assign(v.wheelie, newWheelie()); v.tip(); }
      v.touched = performance.now() / 1000;
    }
  }

  /** Where someone left a car (from the server: now, or when I joined). */
  remoteParked(id, p, yaw, u = null, locked = false) {
    const v = this.vehicle(id);
    if (!v || v === this.driving || (v.driver !== null && v.driver !== 'me')) return;
    // u: still rolling (they jumped out): it coasts here the same way, then a final report says where it stopped
    Object.assign(v.state, { x: p[0], z: p[2], yaw, vx: u ? u[0] : 0, vz: u ? u[1] : 0, yawRate: 0 });
    v.left = false;
    v.ground = null;
    v.locked = locked; // a shunted parked car still needs breaking into
    v.touched = performance.now() / 1000;
    v.placeSolid();
  }

  /** The server says someone else is already driving my car (or sat in my seat): out you get. */
  refused(id) {
    if (this.riding?.v.slot.id === id) {
      this.leaveSeat(true);
      this.hud.toast('Someone else just sat there.', 3000);
      return;
    }
    if (this.driving?.slot.id !== id) return;
    this.exit(true);
    this.hud.toast('Someone else is already driving that one.', 3000);
  }
}

/** One car or van that has been taken at least once. */
class Vehicle {
  constructor(mgr, slot) {
    this.mgr = mgr;
    this.slot = slot;
    this.type = slot.custom?.type || VEHICLE_TYPES[slot.van ? 'van' : 'car'];
    this.state = createVehicleState(slot.x, slot.z, slot.rot);
    this.driver = null; // 'me', a remote player's id, or null
    this.bike = !!this.type.bike;
    this.locked = !this.bike || !!this.type.ignition; // (a petrol bike has to be hot-wired)
    this.wheelie = newWheelie(); // a bike's front wheel up (rad), its lean on the back wheel, … (bikes/types.js)
    this.wobble = 0; // the bars shaking after the front's slammed down (0–1)
    this.crank = 0.9; // a bike's cranks (rad), and whether they're being turned
    this.pedalling = this.fallen = false;
    this.left = false;
    this.reported = true;
    this.reportedAt = 0;
    this.touched = performance.now() / 1000;
    this.jiggle = 0;
    this.lean = { pitch: 0, roll: 0 };
    this.ground = null; // height of the car's base (follows the ground, or flies)
    this.vy = 0; // vertical speed (m/s)
    this.air = false;
    this.airTime = 0;
    this.landed = null; // { airTime, hit } the frame it comes down

    this.group = new THREE.Group();
    this.group.name = `vehicle:${slot.id}`;
    this.chassis = new THREE.Group();
    this.group.add(this.chassis);
    if (slot.custom) this.buildCustom(slot.custom);
    else this.buildShared(slot);
    this.solid = this.type.circles.map(() => mgr.world.collision.addDynamicCircle(slot.x, slot.z, this.type.radius, { kind: 'car' }));
    this.prevSolid = true;
    this.placeSolid();
    mgr.scene.add(this.group);
    this.sync(0);
  }

  /** A one-off with its own model (src/game/shepVan): its meshes, four wheel groups, its brake-light quads. */
  buildCustom(custom) {
    const m = custom.build();
    this.model = m;
    this.chassis.add(m.object);
    this.wheelPos = m.wheelPos;
    this.wheelObjs = m.wheels;
    for (const w of m.wheels) this.group.add(w); // (a bike turns its own: set())
    this.lights = new THREE.Mesh(m.lights, this.mgr.fx.lights.brake);
    this.lights.visible = false;
    this.chassis.add(this.lights);
  }

  /** A parked car's look: count-1 instanced meshes on the parked cars' own geometry and materials. */
  buildShared(slot) {
    const mgr = this.mgr;
    const m = mgr.model(slot.van);
    const { paint, trim } = mgr.materials;
    const one = (geo, mat, n = 1) => {
      const mesh = new THREE.InstancedMesh(geo, mat, n);
      for (let i = 0; i < n; i++) mesh.setMatrixAt(i, _m.identity());
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    };
    this.body = one(m.paint, paint);
    this.body.setColorAt(0, new THREE.Color(slot.color));
    this.body.computeBoundingSphere();
    this.trim = one(m.trim, trim);
    this.trim.computeBoundingSphere();
    this.chassis.add(this.body, this.trim);
    this.wheelPos = m.wheelPos;
    this.wheels = one(m.wheel, trim, 4);
    this.wheels.frustumCulled = false; // its instances move every frame; the group is small
    this.group.add(this.wheels);
    // brake / reversing lights over the tail lights (shown when they're on)
    this.lights = new THREE.Mesh(m.lights, mgr.fx.lights.brake);
    this.lights.visible = false;
    this.chassis.add(this.lights);
  }

  /** Dynamic collision circles on (parked / someone else driving) or off (I'm driving it). */
  setSolid(on) {
    for (const c of this.solid) c.disabled = !on;
    if (on) this.placeSolid();
  }

  placeSolid() {
    const circles = bodyCircles(this.state, this.type, []);
    circles.forEach((c, i) => { this.solid[i].x = c.x; this.solid[i].z = c.z; });
  }

  /** One physics step with my inputs. Returns the impact speed. */
  drive(dt, controls, ignore = undefined) {
    const mgr = this.mgr, s = this.state;
    const prev = { x: s.x, z: s.z, yaw: s.yaw };
    mgr.bargeGates(s, this.type, dt);
    if (this.bike && !this.air) {
      // freewheeling down a slope, and running out of puff up one (so a ramp sends you back down it)
      const h = mgr.world, e = 0.2, k = 9.81 * 0.8 * dt;
      s.vx -= clamp((h.heightAt(s.x + e, s.z) - h.heightAt(s.x - e, s.z)) / (2 * e), -1.5, 1.5) * k;
      s.vz -= clamp((h.heightAt(s.x, s.z + e) - h.heightAt(s.x, s.z - e)) / (2 * e), -1.5, 1.5) * k;
    }
    const impact = stepVehicle(s, this.type, controls, dt, { collision: mgr.world.collision, surface: (x, z) => (mgr.surface(x, z) === 'road' ? 'road' : this.bike ? 'trail' : 'grass'), airborne: this.air, ignore });
    // raised platforms (the pavilion terrace, café floor, skate ramps) are kerbs too high to drive up
    if (this.bike) {
      // (a bike goes up a ramp or a low kerb, just not a ledge: each wheel's checked)
      const moved = Math.hypot(s.x - prev.x, s.z - prev.z), w = mgr.world;
      for (const o of [this.type.wheelbase / 2, -this.type.wheelbase / 2]) {
        const was = w.heightAt(prev.x - Math.sin(prev.yaw) * o, prev.z - Math.cos(prev.yaw) * o);
        const is = w.heightAt(s.x - Math.sin(s.yaw) * o, s.z - Math.cos(s.yaw) * o);
        if (!tooSteep(is - was, moved) || (this.air && this.ground >= is - 0.1)) continue;
        const vn = Math.hypot(s.vx, s.vz);
        Object.assign(s, prev);
        s.vx *= -0.2; s.vz *= -0.2; s.yawRate = 0;
        return Math.max(impact, vn);
      }
      return impact;
    }
    for (const c of bodyCircles(s, this.type, [])) {
      if (!mgr.onPlatform(c.x, c.z) || mgr.onPlatform(prev.x, prev.z)) continue;
      const vn = Math.hypot(s.vx, s.vz);
      Object.assign(s, prev);
      s.vx *= -0.2; s.vz *= -0.2; s.yawRate = 0;
      return Math.max(impact, vn);
    }
    return impact;
  }

  /** A wheelie: the bike (the chassis, the rider's frame of reference) tipped up about the back tyre. */
  tip() {
    const a = this.wheelie.a, zr = this.type.wheelbase / 2;
    this.chassis.rotation.set(a, 0, 0);
    this.chassis.position.set(0, Math.sin(a) * zr, zr - Math.cos(a) * zr);
  }

  /** A bunny hop. */
  hop() {
    if (this.air) return;
    this.air = true;
    this.airTime = 0;
    this.vy = Math.max(0, this.vy) + this.type.hop;
    sfx.whoosh();
  }

  /** Nobody's driving: it rolls to a stop (after you jump out at speed). */
  coast(dt) {
    const s = this.state;
    if (!s.vx && !s.vz) return;
    this.setSolid(false);
    // parked cars (never driven) still have the handbrake on, so a shunt doesn't roll them far;
    // other cars aren't walls to it (mgr.separateLoose pushes them apart by mass), bins go over
    this.drive(dt, { throttle: 0, steer: 0, handbrake: this.locked }, CAR_IGNORES_CARS);
    this.mgr.knockBinsBy(s, this.type);
    // (a bike on its side scrapes to a stop: no creeping along at a few cm/s, which would keep it
    // from ever counting as left alone and going back to its spot)
    if (this.fallen) { const k = Math.exp(-8 * dt); s.vx *= k; s.vz *= k; s.yawRate *= k; }
    if (Math.hypot(s.vx, s.vz) < (this.fallen ? 0.3 : 0.05)) { s.vx = 0; s.vz = 0; s.yawRate = 0; }
    this.setSolid(true);
  }

  /** Moves the meshes to the simulated state: ground height, slope, body lean, wheels. */
  sync(dt) {
    const s = this.state, T = this.type, w = this.mgr.world;
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
    const half = T.wheelbase / 2, hw = T.width / 2 - 0.1;
    const at = this.ground ?? undefined; // (on a bridge, or in the cutting under it)
    const hF = w.heightAt(s.x + fx * half, s.z + fz * half, at), hB = w.heightAt(s.x - fx * half, s.z - fz * half, at);
    const hR = w.heightAt(s.x + rx * hw, s.z + rz * hw, at), hL = w.heightAt(s.x - rx * hw, s.z - rz * hw, at);
    const y = this.bike ? (hF + hB) / 2 : (hF + hB + hR + hL) / 4;
    const local = this.driver === null || this.driver === 'me'; // simulated here (not someone else's)
    if (this.ground === null || dt <= 0) {
      this.ground = y; this.vy = 0; this.air = false;
    } else if (!local) {
      this.ground += (y - this.ground) * (1 - Math.exp(-14 * dt));
      this.air = false;
    } else if (this.air) {
      // flying: gravity (a bit more than real, so jumps feel weighty) until it comes down
      this.vy -= G * 1.25 * dt;
      this.ground += this.vy * dt;
      this.airTime += dt;
      if (this.ground <= y) {
        const groundRate = (y - this.prevY) / dt;
        this.landed = { airTime: this.airTime, hit: Math.max(0, groundRate - this.vy) };
        this.ground = y; this.vy = groundRate; this.air = false;
        this.lean.pitch -= Math.min(0.08, this.landed.hit * 0.012); // the nose dips as the springs take it
      }
    } else {
      // following the ground; if it falls away faster than gravity can pull the car down
      // (over the top of a mound at speed), it takes off
      const groundRate = (y - this.prevY) / dt;
      // (the vertical acceleration it would take to stay on the ground: more downwards than gravity = airborne)
      const need = (groundRate - this.vy) / dt;
      const ledge = this.bike && this.prevY - y > 0.35; // (rode off the edge of something)
      if (ledge || (need < -G * 1.25 && this.vy > 0.3 && Math.hypot(s.vx, s.vz) > (this.bike ? 3 : 6))) {
        if (ledge) { this.ground = this.prevY; this.vy = Math.max(0, this.vy); }
        this.air = true; this.airTime = 0;
        this.vy -= G * 1.25 * dt;
        this.ground += this.vy * dt;
      } else {
        this.ground = y;
        this.vy = clamp(groundRate, -15, 15);
      }
    }
    this.prevY = y;
    const g = this.group;
    g.position.set(s.x, this.ground, s.z);
    // slope of the ground (or, in the air, nose following the flight), then the body leaning on its
    // springs (nose dips braking, rolls out of turns)
    let slopePitch = Math.atan2(hF - hB, T.wheelbase);
    const slopeRoll = this.air ? 0 : Math.atan2(hR - hL, T.width);
    if (this.air) slopePitch = Math.atan2(this.vy, Math.max(4, Math.abs(forwardSpeed(s)))) * 0.6 * Math.sign(forwardSpeed(s) || 1);
    const kl = dt > 0 ? 1 - Math.exp(-8 * dt) : 1;
    this.lean.pitch += (clamp(s.accelF * 0.0055, -0.06, 0.045) - this.lean.pitch) * kl;
    this.lean.roll += (clamp(s.accelR * 0.0045, -0.07, 0.07) - this.lean.roll) * kl;
    const t = performance.now() / 1000;
    const jig = this.jiggle ? Math.sin(t * 38) * 0.012 : 0;
    if (this.bike) {
      // the whole bike leans into a turn; left, it rests on its stand (or on its side, after a crash)
      const riding = this.driver !== null, still = Math.abs(s.vx) + Math.abs(s.vz) < 0.5;
      const want = riding ? leanFor(s.accelR) : this.fallen ? 1.32 : still ? 0.13 : 0;
      this.bikeLean = dt > 0 && this.bikeLean !== undefined ? this.bikeLean + (want - this.bikeLean) * (1 - Math.exp(-7 * dt)) : want;
      if (this.pedalling && !T.electric && !T.petrol) this.crank = (this.crank + cadence(Math.hypot(s.vx, s.vz)) * dt) % (Math.PI * 2);
      // (and on the back wheel, how it's leaning: + is to the right, so the other way to bikeLean)
      g.rotation.set(slopePitch, s.yaw, this.bikeLean - this.wheelie.lean, 'YXZ');
      this.tip();
      // the front wheel slowly stops when it's up off the ground; a slam shakes the bars
      if (this.wheelie.a > 0.05) this.frontSpin = (this.frontSpin ?? s.wheelSpin) + (s.wheelSpin - (this.lastSpin ?? s.wheelSpin)) * Math.exp(-this.wheelie.a * 3);
      else this.frontSpin = s.wheelSpin;
      this.lastSpin = s.wheelSpin;
      const wob = this.wobble ? Math.sin(t * 31) * 0.22 * this.wobble : 0;
      if (this.wobble) this.wobble = this.wobble < 0.02 ? 0 : this.wobble * Math.exp(-4 * dt);
      this.model.set(s.steer + wob, s.wheelSpin, this.crank, this.frontSpin);
      if (this.driver !== 'me') this.placeSolid();
      return;
    }
    g.rotation.set(slopePitch, s.yaw, slopeRoll, 'YXZ');
    this.chassis.rotation.set(this.lean.pitch, 0, this.lean.roll + jig);
    // wheels: front pair steers, all spin
    _q2.setFromAxisAngle(AXLE, -s.wheelSpin);
    this.wheelPos.forEach(([x, y0, z], i) => {
      const front = z < 0;
      _q.setFromAxisAngle(UP, front ? -s.steer : 0).multiply(_q2);
      if (this.wheelObjs) { this.wheelObjs[i].position.set(x, y0, z); this.wheelObjs[i].quaternion.copy(_q); }
      else this.wheels.setMatrixAt(i, _m.compose(_v.set(x, y0, z), _q, _one));
    });
    if (!this.wheelObjs) this.wheels.instanceMatrix.needsUpdate = true;
    if (this.driver !== 'me') this.placeSolid();
  }

  dispose() {
    this.group.removeFromParent();
    this.model?.dispose?.();
    const dyn = this.mgr.world.collision.dynamic;
    for (const c of this.solid) {
      c.disabled = true;
      const i = dyn.indexOf(c);
      if (i >= 0) dyn.splice(i, 1);
    }
  }
}

/**
 * item id → every instance that draws it ([{ mesh, index, matrix }]) in the world's (chunked)
 * instanced meshes whose names match `nameTest`, found by position (within 2 cm).
 */
function instanceMap(meshes, items, nameTest, sameKind) {
  const cell = new Map();
  for (const s of items) {
    const k = `${Math.floor(s.x)},${Math.floor(s.z)}`;
    if (!cell.has(k)) cell.set(k, []);
    cell.get(k).push(s);
  }
  const find = (x, z, mesh) => {
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (const s of cell.get(`${Math.floor(x) + i},${Math.floor(z) + j}`) || []) {
          if (sameKind(s, mesh) && Math.abs(s.x - x) < 0.02 && Math.abs(s.z - z) < 0.02) return s;
        }
      }
    }
    return null;
  };
  const out = new Map();
  for (const mesh of meshes) {
    if (!mesh.isInstancedMesh || !nameTest.test(mesh.name)) continue;
    const a = mesh.instanceMatrix.array;
    for (let i = 0; i < mesh.count; i++) {
      const s = find(a[i * 16 + 12], a[i * 16 + 14], mesh);
      if (!s) continue;
      if (!out.has(s.id)) out.set(s.id, []);
      out.get(s.id).push({ mesh, index: i, matrix: new THREE.Matrix4().fromArray(a, i * 16) });
    }
  }
  return out;
}

/** Two quads over the tail lights (facing backwards, +z), for the brake / reversing lights. */
function lightsGeometry(van) {
  const W = van ? 1.98 : 1.76, L = van ? 5.2 : 4.1, hw = W / 2;
  const y = van ? 0.95 : 0.72, h = (van ? 0.35 : 0.16) / 2 + 0.01, w = 0.11, z = L / 2 + 0.03;
  const pos = [], idx = [];
  for (const sx of [-1, 1]) {
    const x = sx * (hw - 0.15), b = pos.length / 3;
    pos.push(x - w, y - h, z, x + w, y - h, z, x - w, y + h, z, x + w, y + h, z);
    idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/** Your best drift / wheelie (the save's `records` section: log-in and log-out swap it, so it's read each time). */
function loadRecord(key) {
  return Number(getSaveStore().get('records')?.[key]) || 0;
}

function saveRecord(key, value) {
  const store = getSaveStore();
  store.set('records', { ...store.get('records'), [key]: value });
}

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

const r2 = (n) => Math.round(n * 100) / 100;
const _ov = { nx: 0, nz: 0, depth: 0, x: 0, z: 0 }, _pose = { x: 0, z: 0, yaw: 0 }, _gs = { depth: 0, ux: 0, uz: 0 };
/** Where a parked car sits, as a vehicle pose (reused: use it before asking for another). */
const slotPose = (slot) => { _pose.x = slot.x; _pose.z = slot.z; _pose.yaw = slot.rot; return _pose; };
const slotType = (slot) => VEHICLE_TYPES[slot.van ? 'van' : 'car'];
/** A car that was taken from the traffic: no parking spot, its look in its id (see AMBIENT). */
function ambientSlot(id) {
  const k = (id - AMBIENT) % 32;
  if (id < AMBIENT || id >= 4096 || (k & 15) >= TRAFFIC_COLOURS.length) return null;
  return { id, x: 0, z: 0, rot: 0, van: k >= 16, color: TRAFFIC_COLOURS[k & 15], colliders: [], ambient: true };
}
