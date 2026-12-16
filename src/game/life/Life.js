import * as THREE from 'three';
import { Network, laneAt } from './network.js';
import { TrafficSim, KNOCK_MIN, TRAFFIC_COLOURS } from './traffic.js';
import { WalkerSim } from './walkers.js';
import { CrowSim } from './crows.js';
import { Crowd, personGeometry, dogGeometry, crowGeometry, HAIR_STYLES } from './meshes.js';
import { carModel } from '../../world/estate.js';
import { sidewalks } from '../../world/roads.js';
import { pointInRing } from '../../world/osm.js';
import { VEHICLE_TYPES, carContact, boxOverlap } from '../vehicleSim.js';
import { PERSON_SHOVES } from '../../world/collision.js';
import { sfx } from '../sfx.js';

/**
 * Ambient life on the estate and in the park: people walking the pavements and footpaths, dog
 * walkers, cars and vans driving the real road network, and crows on the grass.
 *
 * Everything lives only near the player: agents are spawned out of sight 45–160 m away and
 * removed once they're well behind, so the counts stay fixed whatever the size of the map.
 * Each kind is one instanced, vertex-animated mesh (src/game/life/meshes.js), so the whole
 * crowd costs a handful of draw calls; traffic reuses the parked cars' geometry and materials.
 * The AI (traffic.js, walkers.js, crows.js) is plain JS with no allocations per frame.
 *
 * Reactions: steal a car and people nearby shout and run; drive at them and they dive aside (or
 * get knocked flat, then get up and have a go at you); ram a car and it skids off, honks, and the
 * driver shouts; stand in the road and the traffic stops and honks; run at the crows and they lift
 * off in a wave, circle cawing, and settle again on the grass or in the trees.
 *
 * Kill switch for benchmarking: localStorage `explorer.life` = '0'.
 */

const COUNTS = {
  High: { walkers: 18, dogs: 6, cars: 9, flocks: 5, shadows: true },
  Medium: { walkers: 14, dogs: 4, cars: 7, flocks: 4, shadows: true },
  Low: { walkers: 9, dogs: 3, cars: 5, flocks: 3, shadows: false },
};
const MAX = { walkers: 18, dogs: 6, cars: 9, vans: 3, crows: 60 };
const SPAWN = { walkers: [40, 125], cars: [70, 165] };
const DESPAWN = { walkers: 150, cars: 195 };
const JAM = 10; // s: traffic that's got nowhere for this long, and not because of somebody in the road, is taken away
const BLINK = 720; // ms: an indicator's on and off again
const SLOT_RANGE = DESPAWN.cars + 5; // m: parked cars the traffic is told about (it can't drive through them)
const SHOUT_TIME = 2.8;
const CHAR_KNOCK = 2.5; // m/s (≈ 6 mph): a car going faster than this knocks a character over
const CHAR_HIT_SHOUTS = ['Ow! Watch where you\'re driving!', 'You\'ve run me over!', 'Oof! My back!', 'Are you blind?!'];
const CHAR_UP_SHOUTS = ['I\'m alright… I think.', 'That\'s gonna bruise.', 'Learn to drive!', 'I felt that.'];
const pick = (rand, list) => list[Math.floor(rand() * list.length)];

const SKIN = ['#f1c7a8', '#e8b48f', '#d49c78', '#b97c55', '#8d5a3b', '#5e3b28', '#f5d6c0'];
const TOPS = ['#2c3e5c', '#7d1d1f', '#3c5a3c', '#1c1d20', '#d8d4c8', '#5a6c7d', '#8a5a2b', '#244e7a', '#6b2d5c', '#c9a227', '#3f4447', '#b5502f', '#e6e1d6'];
const LEGS = ['#25272b', '#2f3b52', '#3a3f45', '#4d4237', '#1b1c20', '#5a6878', '#2a2e35'];
const HAIR = ['#2a1d15', '#4a3020', '#6e4b2e', '#a27a4c', '#d4b483', '#8d8a85', '#141414', '#c8c3bc', '#7a3a1d'];
const COATS = [['#1d1a17', '#e9e4da'], ['#c8955c', '#f0e2c8'], ['#f2ece0', '#d9c3a3'], ['#6b4a2e', '#2a1d14'], ['#8f8a84', '#f0f0f0'], ['#3a2b20', '#c8955c'], ['#e0b46a', '#fff4dc']];
const COLLARS = ['#c0392b', '#2471a3', '#27ae60', '#8e44ad', '#f39c12'];
const CAR_COLOURS = TRAFFIC_COLOURS;
const SPECIES_H = { oak: 11, sycamore: 13, birch: 11, young: 6.5, conifer: 12, poplar: 19, lime: 7.5 };

const _m = new THREE.Matrix4(), _b = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _v = new THREE.Vector3(), _s = new THREE.Vector3(), _fwd = new THREE.Vector3(), _snd = new THREE.Vector3();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const _hit = { x: 0, z: 0, nx: 0, nz: 0 };
const _pose = { x: 0, z: 0, yaw: 0 };
/** A positional sound at (x, y, z), if the sound pass's sfx.at() is there. */
const at = (x, y, z) => { _snd.set(x, y, z); return sfx.at?.(_snd); };

export class Life {
  /**
   * npcs: the characters (src/characters/Npc.js), which pedestrians step round and bump;
   * canShove(npc): whether one can be pushed about right now (not mid-match or on a ride).
   */
  constructor({ world, scene, player, vehicles, follow, camera, online = null, rand = Math.random, npcs = [], canShove = (n) => !n.pose }) {
    Object.assign(this, { world, scene, player, vehicles, follow, camera, online, rand, npcs, canShove });
    let off = false;
    try { off = localStorage.getItem('explorer.life') === '0'; } catch { /* private mode */ }
    this.enabled = !off;
    this.closed = false; // night: no new walkers, and the ones about go home (src/game/DayNight.js)
    this.counts = COUNTS.High;
    this.shoutLabels = [];
    this.activeLabels = [];
    if (!this.enabled) return;

    const t0 = performance.now();
    const roads = world.features.roads;
    const bounds = world.bounds;
    this.carNet = new Network(roads, { include: (r) => (r.kind === 'major' || r.kind === 'minor') && r.highway !== 'motorway', bounds, margin: 400 });
    this.footNet = new Network(roads, { include: (r) => r.highway !== 'trunk' && r.highway !== 'trunk_link' && r.highway !== 'motorway' && r.highway !== 'steps' && !r.bridge, bounds, margin: 30, oneway: false });
    this.traffic = new TrafficSim(this.carNet, { rand, collision: world.collision });
    this.walkers = new WalkerSim(this.footNet, { rand, sidewalkOf: sidewalks });
    this.crows = new CrowSim({ ...this.crowSites(), rand, heightAt: (x, z) => world.heightAt(x, z), maxFlocks: 14 });
    this.buildMeshes();
    // people and cars you can't walk through (only the few nearest you are solid)
    this.solidWalkers = Array.from({ length: 6 }, () => Object.assign(world.collision.addDynamicCircle(0, 0, 0.32, { kind: 'npc' }), { disabled: true }));
    this.solidCars = Array.from({ length: 9 }, () => Object.assign(world.collision.addDynamicCircle(0, 0, 0.95, { kind: 'car' }), { disabled: true }));
    this.obstacles = [];
    this.bodies = []; // the same parked and loose cars as boxes { x, z, yaw, T } (traffic never drives into one)
    this.bodyPool = Array.from({ length: 400 }, () => ({ x: 0, z: 0, yaw: 0, T: null }));
    this.obPool = Array.from({ length: 900 }, () => ({ x: 0, z: 0, r: 0, vx: 0, vz: 0, kind: 'static' }));
    this.movingCars = [];
    this.mcPool = Array.from({ length: 24 }, () => ({ x: 0, z: 0, vx: 0, vz: 0, r: 1.2, reckless: false }));
    this.threats = [];
    this.thPool = Array.from({ length: 40 }, () => ({ x: 0, z: 0, speed: 0, kind: 'player' }));
    this.nearSlots = [];
    this.walkCtx = { player: null, playerInfo: { x: 0, z: 0, speed: 0 }, cars: null, alarm: null };
    this.slotTimer = 0;
    this.spawnTimer = 0;
    this.firstFill = true;
    this.lastHorn = vehicles?.hornAt || 0;
    this.honks = [];
    this.honkPool = Array.from({ length: 8 }, () => ({ x: 0, z: 0 }));
    // browsers only start audio after a gesture; engines made before then are silent stand-ins
    this.audioGen = 0;
    for (const ev of ['keydown', 'pointerdown', 'touchstart']) window.addEventListener(ev, () => setTimeout(() => { this.audioGen = 1; }, 600), { once: true, passive: true });
    this.timings = { build: Math.round(performance.now() - t0) };
    this.stats = { walkers: 0, dogs: 0, cars: 0, crows: 0, ms: 0 };
  }

  /* ------------------------------------------------------------------ set-up */

  buildMeshes() {
    this.group = new THREE.Group();
    this.group.name = 'life';
    this.people = new Crowd(personGeometry(), MAX.walkers, { name: 'life-people', person: true });
    this.dogs = new Crowd(dogGeometry(), MAX.dogs, { name: 'life-dogs' });
    this.birds = new Crowd(crowGeometry(), MAX.crows, { name: 'life-crows', castShadow: false });
    for (let i = 0; i < MAX.crows; i++) this.birds.setColor(i, 1, i % 3 ? '#16171a' : '#1d1f26');
    this.group.add(this.people.mesh, this.dogs.mesh, this.birds.mesh);
    // dog leads: three sagging segments each
    const leadPos = new Float32Array(MAX.dogs * 3 * 2 * 3);
    this.leadGeo = new THREE.BufferGeometry();
    this.leadGeo.setAttribute('position', new THREE.BufferAttribute(leadPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.leads = new THREE.LineSegments(this.leadGeo, new THREE.LineBasicMaterial({ color: '#202022' }));
    this.leads.frustumCulled = false;
    this.leads.name = 'life-leads';
    this.group.add(this.leads);
    // traffic: the parked cars' own geometry and materials (shaders already compiled)
    const mats = this.vehicles?.materials || {};
    const paint = mats.paint || new THREE.MeshStandardMaterial({ roughness: 0.45 });
    const trim = mats.trim || new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
    const fleet = (van, max) => {
      const m = carModel(van, { wheels: true });
      const mk = (geo, mat, name) => {
        const mesh = new THREE.InstancedMesh(geo, mat, max);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        for (let i = 0; i < max; i++) mesh.setMatrixAt(i, ZERO);
        mesh.count = max;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.userData.shadowDynamic = true;
        mesh.name = name;
        return mesh;
      };
      const body = mk(m.paint.build(), paint, van ? 'life-vans-body' : 'life-cars-body');
      for (let i = 0; i < max; i++) body.setColorAt(i, new THREE.Color('#888888'));
      const tr = mk(m.trim.build(), trim, van ? 'life-vans-trim' : 'life-cars-trim');
      this.group.add(body, tr);
      return { body, trim: tr, free: Array.from({ length: max }, (_, i) => max - 1 - i), max };
    };
    this.fleet = { car: fleet(false, MAX.cars), van: fleet(true, MAX.vans) };
    // their indicators: an amber lamp on the front and back corner of the side they're turning to
    this.blinkers = new THREE.InstancedMesh(new THREE.BoxGeometry(0.13, 0.1, 0.17), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 0.3, 0), toneMapped: false }), (MAX.cars + MAX.vans) * 2);
    this.blinkers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.blinkers.name = 'life-indicators';
    this.blinkers.frustumCulled = false;
    this.blinkers.count = 0;
    this.group.add(this.blinkers);
    this.slotsFree = { walkers: Array.from({ length: MAX.walkers }, (_, i) => MAX.walkers - 1 - i), dogs: Array.from({ length: MAX.dogs }, (_, i) => MAX.dogs - 1 - i) };
    this.group.matrixAutoUpdate = false;
    this.scene.add(this.group);
  }

  /** Feeding grounds on the park's open grass, away from paths, and treetops to roost in. */
  crowSites() {
    const w = this.world, f = w.features;
    const rnd = mulberry(4242);
    const sites = [];
    const fields = f.areas.filter((a) => (a.kind === 'park' || a.kind === 'grass' || (a.kind === 'pitch' && /rugby|soccer|football/.test(String(a.sport)))) && a.area > 1500)
      .filter((a) => a.rings[0].some(([x, z]) => x > w.bounds.minX && x < w.bounds.maxX && z > w.bounds.minZ && z < w.bounds.maxZ));
    for (const a of fields) {
      const ring = a.rings[0];
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [x, z] of ring) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
      const want = Math.min(4, Math.max(1, Math.round(a.area / 9000)));
      for (let tries = 0, got = 0; tries < want * 30 && got < want; tries++) {
        const x = minX + rnd() * (maxX - minX), z = minZ + rnd() * (maxZ - minZ);
        if (!pointInRing(x, z, ring) || w.roadIndex.isNear(x, z, 6) || !w.collision.isFree(x, z, 3) || w.hardMask?.test(x, z)) continue;
        // well away from traffic, or every passing car would put them up
        if (w.roadIndex.nearest(x, z, 16, (r) => r.kind === 'major' || r.kind === 'minor' || r.kind === 'service')) continue;
        if (sites.some((s) => Math.hypot(s.x - x, s.z - z) < 35)) continue;
        sites.push({ x, z });
        got++;
      }
    }
    // shuffle (so the flocks that exist are spread round the map), then the perches
    for (let i = sites.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [sites[i], sites[j]] = [sites[j], sites[i]]; }
    const perches = [];
    for (const t of w.trees?.trees || f.trees) {
      const h = SPECIES_H[t.species];
      if (!h || (t._scale || 1) < 0.6) continue;
      perches.push({ x: t.x, z: t.z, y: w.heightAt(t.x, t.z) + h * (t._scale || 1) * 0.86, r: 1.6 });
    }
    return { sites, perches };
  }

  setQuality(q) {
    this.counts = COUNTS[q?.label] || COUNTS.High;
    if (!this.enabled) return;
    const sh = this.counts.shadows;
    this.people.mesh.castShadow = sh;
    this.dogs.mesh.castShadow = sh && q?.label === 'High';
    for (const f of Object.values(this.fleet)) { f.body.castShadow = true; f.trim.castShadow = q?.label !== 'Low'; }
    this.crows.maxActive = this.counts.flocks;
  }

  /* ------------------------------------------------------------------ per frame */

  /** After vehicles.update and player.update: the AI, reactions, contacts, then the instances. */
  update(dt, focus = null) {
    if (!this.enabled) return;
    const t0 = performance.now();
    const p = this.player.position;
    // where the street centres itself: inside a shop that's its door, not the room off the map
    // (src/game/interiors), so the street carries on as you left it
    const here = focus || p;
    const v = this.vehicles;
    const myCar = v?.driving || null;
    this.camera.getWorldDirection(_fwd);
    this.slotTimer -= dt;
    if (this.slotTimer <= 0) { this.slotTimer = 0.5; this.findNearSlots(here); }
    this.spawnAndCull(dt, here);

    // the traffic's own solid circles (for you on foot) mustn't shove a knocked car off itself
    for (const c of this.solidCars) c.disabled = true;
    // what the traffic has to avoid
    this.gatherObstacles(p, myCar);
    this.traffic.step(dt, { obstacles: this.obstacles, bodies: this.bodies });
    if (myCar) this.ramTraffic(myCar);
    // cars against the characters: knocked flat when it's going, nudged aside when it's creeping
    this.carsVsCharacters(myCar);
    // knocked-about traffic shoves parked and loose cars (by mass) and knocks bins over; any other
    // traffic and a loose car (one you've shoved, or left rolling) push each other apart too
    for (const car of this.traffic.cars) {
      if (car.mode === 'jacked') continue;
      if (car.mode !== 'knocked') {
        const hit = this.vehicles?.shoveFrom?.(car.state, car.T, car.mass, { wake: false, mine: false }) || 0;
        if (hit > KNOCK_MIN) this.traffic.knock(car, Math.min(1, hit / 18));
        continue;
      }
      this.vehicles?.shoveFrom?.(car.state, car.T, car.mass);
      this.vehicles?.knockBinsBy?.(car.state, car.T);
    }

    // what the walkers see
    const alarm = this.alarmNow(p, myCar);
    this.gatherMovingCars(myCar);
    const playerSpeed = myCar ? 0 : Math.hypot(this.player.velocity?.x || 0, this.player.velocity?.z || 0);
    const wc = this.walkCtx, pc = wc.playerInfo;
    pc.x = p.x; pc.z = p.z; pc.speed = playerSpeed;
    wc.player = myCar || v?.breakIn ? null : pc;
    wc.cars = this.movingCars;
    wc.alarm = alarm;
    wc.blockers = this.gatherBlockers(p);
    wc.people = this.npcPeople();
    this.walkers.step(dt, wc);
    this.pushWalkersOffPlayer(p, myCar);
    this.walkersVsCharacters();

    // what scares the crows
    this.gatherThreats(p, myCar, playerSpeed);
    this.crows.step(dt, { focus: p, threats: this.threats });

    this.handleEvents(p);
    this.updateEngines(p);
    this.updateSolids(p, myCar);
    this.draw(dt);
    this.updateLabels(dt);
    this.stats.ms = this.stats.ms * 0.95 + (performance.now() - t0) * 0.05;
  }

  /** Keeps the numbers topped up out of sight, and drops what's been left far behind. */
  spawnAndCull(dt, p) {
    const C = this.counts;
    const W = this.walkers.walkers;
    for (let i = W.length - 1; i >= 0; i--) {
      const w = W[i];
      const d = Math.hypot(w.x - p.x, w.z - p.z);
      // at night (src/game/DayNight.js) everyone heads home: gone as soon as you look away
      if (d > DESPAWN.walkers || ((d > SPAWN.walkers[1] || this.closed) && !this.inView(w.x, w.z, d))) this.removeWalker(w);
    }
    const CARS = this.traffic.cars;
    for (let i = CARS.length - 1; i >= 0; i--) {
      const c = CARS[i];
      const d = Math.hypot(c.state.x - p.x, c.state.z - p.z);
      const stuck = c.waited > 25 || c.stuck > 25;
      const jammed = c.mode === 'drive' && c.still > JAM && !this.traffic.heldUp(c);
      if (d > DESPAWN.cars || jammed || ((d > SPAWN.cars[1] || stuck) && !this.inView(c.state.x, c.state.z, d))) this.removeCar(c);
    }
    this.spawnTimer -= dt;
    if (this.spawnTimer > 0 && !this.firstFill) return;
    this.spawnTimer = 0.25;
    const fill = this.firstFill;
    this.firstFill = false;
    // at the start fill the whole ring at once; after a teleport (everyone left behind) catch up quickly
    const rounds = fill ? 40 : W.length < C.walkers / 2 || this.traffic.cars.length < C.cars / 2 ? 3 : 1;
    for (let r = 0; r < rounds; r++) {
      const nw = W.length, nd = MAX.dogs - this.slotsFree.dogs.length;
      if (nw < Math.min(C.walkers, MAX.walkers) && !this.closed) {
        const dog = nd < Math.min(C.dogs, MAX.dogs) && this.rand() < 0.45;
        const lane = this.pickLane(this.footNet, p, fill ? 12 : SPAWN.walkers[0], SPAWN.walkers[1], fill, (l) => (dog ? l.rank === 0 || l.edge.road.kind === 'minor' : true));
        if (lane) this.addWalker(lane.lane, lane.s, dog);
      }
      if (this.traffic.cars.length < Math.min(C.cars, MAX.cars + MAX.vans)) {
        const lane = this.pickLane(this.carNet, p, fill ? 25 : SPAWN.cars[0], SPAWN.cars[1], fill, null, 20);
        if (lane) this.addCar(lane.lane, lane.s);
      }
    }
  }

  /** A random spot on a lane in the ring around p, out of view unless filling at the start. */
  pickLane(net, p, rMin, rMax, anywhere, filter = null, spacing = 0) {
    const lanes = net.lanesAround(p.x, p.z, rMin, rMax);
    if (!lanes.length) return null;
    for (let tries = 0; tries < 8; tries++) {
      const lane = lanes[Math.floor(this.rand() * lanes.length)];
      if (filter && !filter(lane)) continue;
      const s = this.rand() * lane.len;
      const q = laneAt(lane, s, 0, _pt);
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      if (d < rMin || d > rMax) continue;
      if (!anywhere && this.inView(q.x, q.z, d)) continue;
      if (spacing && this.traffic.cars.some((c) => Math.hypot(c.state.x - q.x, c.state.z - q.z) < spacing)) continue;
      return { lane, s };
    }
    return null;
  }

  inView(x, z, d) {
    if (d > 140) return false;
    const c = this.camera.position;
    const dx = x - c.x, dz = z - c.z, l = Math.hypot(dx, dz) || 1;
    const h = Math.hypot(_fwd.x, _fwd.z) || 1;
    return (dx * _fwd.x + dz * _fwd.z) / (l * h) > 0.45; // inside about ±63° of where the camera looks
  }

  addWalker(lane, s, dog) {
    const slot = this.slotsFree.walkers.pop();
    if (slot === undefined) return;
    let dslot;
    if (dog) { dslot = this.slotsFree.dogs.pop(); if (dslot === undefined) dog = false; }
    const w = this.walkers.spawn(lane, s, { dog });
    w.slot = slot;
    w.scale = 0.9 + this.rand() * 0.17;
    w.width = 0.9 + this.rand() * 0.25;
    const pick = (list) => list[Math.floor(this.rand() * list.length)];
    this.people.setColor(slot, 0, pick(SKIN));
    this.people.setColor(slot, 1, pick(TOPS));
    this.people.setColor(slot, 2, pick(LEGS));
    this.people.setColor(slot, 3, pick(HAIR));
    // hair style, shorts, a hood, white trainers: from their own little hash, so the life
    // simulation's random sequence (and everything that follows from it) is unchanged
    let hs = Math.imul((this.spawned = (this.spawned || 0) + 1), 2654435761) >>> 0;
    const r = () => ((hs = Math.imul(hs ^ (hs >>> 15), 2246822519) >>> 0) / 4294967296);
    this.people.setVar(slot, Math.min(HAIR_STYLES - 1, Math.floor(r() * HAIR_STYLES)), r() < 0.18 ? 1 : 0, r() < 0.3 ? 1 : 0, r() < 0.45 ? 1 : 0);
    if (dog) {
      w.dog.slot = dslot;
      w.dog.scale = 0.72 + this.rand() * 0.45;
      w.dog.wagT = 0;
      const [coat, mark] = pick(COATS);
      this.dogs.setColor(dslot, 1, coat);
      this.dogs.setColor(dslot, 2, mark);
      this.dogs.setColor(dslot, 3, pick(COLLARS));
    }
    return w;
  }

  removeWalker(w) {
    this.people.setMatrix(w.slot, ZERO);
    this.slotsFree.walkers.push(w.slot);
    if (w.dog) { this.dogs.setMatrix(w.dog.slot, ZERO); this.slotsFree.dogs.push(w.dog.slot); }
    for (const l of this.shoutLabels) if (l.owner === w) l.until = 0;
    this.walkers.remove(w);
  }

  addCar(lane, s) {
    let van = this.rand() < 0.22;
    if (!this.fleet[van ? 'van' : 'car'].free.length) van = !van;
    const fleet = this.fleet[van ? 'van' : 'car'];
    const slot = fleet.free.pop();
    if (slot === undefined) return;
    const color = van ? (this.rand() < 0.7 ? '#f1f1ee' : CAR_COLOURS[Math.floor(this.rand() * CAR_COLOURS.length)]) : CAR_COLOURS[Math.floor(this.rand() * CAR_COLOURS.length)];
    const car = this.traffic.spawn(lane, s, { van, color });
    car.slot = slot;
    if (this.spotTaken(car)) { this.removeCar(car); return; } // (fleet slot still unpainted: just handed back)
    fleet.body.setColorAt(slot, _c.set(color));
    fleet.body.instanceColor.needsUpdate = true;
  }

  /** Would a traffic car here sit inside a parked or loose car (or another bit of traffic)? */
  spotTaken(car) {
    const st = car.state, V = this.vehicles;
    const near = (x, z) => Math.abs(x - st.x) < 7 && Math.abs(z - st.z) < 7;
    for (const s of V?.slots || []) {
      if (!near(s.x, s.z) || V.live.has(s.id)) continue;
      _pose.x = s.x; _pose.z = s.z; _pose.yaw = s.rot;
      if (boxOverlap(st, car.T, _pose, VEHICLE_TYPES[s.van ? 'van' : 'car'])) return true;
    }
    for (const o of V?.live?.values() || []) if (near(o.state.x, o.state.z) && boxOverlap(st, car.T, o.state, o.type)) return true;
    for (const o of this.traffic.cars) if (o !== car && near(o.state.x, o.state.z) && boxOverlap(st, car.T, o.state, o.T)) return true;
    return false;
  }

  removeCar(car) {
    if (car.engine) { car.engine.stop(); car.engine = null; }
    const fleet = this.fleet[car.van ? 'van' : 'car'];
    fleet.body.setMatrixAt(car.slot, ZERO);
    fleet.trim.setMatrixAt(car.slot, ZERO);
    fleet.free.push(car.slot);
    for (const l of this.shoutLabels) if (l.owner === car) l.until = 0;
    this.traffic.remove(car);
  }

  /* ------------------------------------------------- carjacking (Vehicles.js) */

  get trafficCars() {
    return this.traffic?.cars || [];
  }

  /** Holds a traffic car where it is (it brakes) while you pull its driver out. */
  holdCar(car) {
    this.traffic.release(car);
    car.mode = 'jacked';
    car.t = 0;
  }

  /** Out of the traffic: it's a drivable car now (Vehicles.js draws it). */
  takeCar(car) {
    this.removeCar(car);
  }

  /** The driver, hauled out of the seat at (x, z): a pedestrian you hold till you throw them. */
  pullDriver(x, z, yaw, shouts) {
    if (!this.slotsFree.walkers.length) {
      // the crowd's full: whoever's furthest away goes
      const p = this.player.position;
      let far = null, fd = -1;
      for (const w of this.walkers.walkers) { const d = Math.hypot(w.x - p.x, w.z - p.z); if (d > fd) { fd = d; far = w; } }
      if (far) this.removeWalker(far);
    }
    // they'll run off along the nearest pavement or path
    let best = null, bd = Infinity;
    for (const lane of this.walkers.net.lanesAround(x, z, 0, 40)) {
      for (let s = 0; s <= lane.len; s += 1) {
        const q = laneAt(lane, s, 0, _pt), d = (q.x - x) ** 2 + (q.z - z) ** 2;
        if (d < bd) { bd = d; best = { lane, s }; }
      }
    }
    if (!best) return null;
    const w = this.addWalker(best.lane, best.s, false);
    if (!w) return null;
    w.mode = 'held';
    w.speed = 0;
    this.holdDriver(w, x, z, yaw, 0.12);
    this.walkers.shout(w, shouts, true);
    return w;
  }

  holdDriver(w, x, z, yaw, lean) {
    w.x = x; w.z = z; w.yaw = yaw;
    w.fall = lean; w.fallYaw = yaw; w.fallBack = false;
  }

  /** Let go: they land at (x, z) face down, get up, shout and run (walkers.js). */
  throwDriver(w, x, z, yaw) {
    w.x = x; w.z = z; w.yaw = yaw; w.fallYaw = yaw; w.fallBack = false;
    w.mode = 'down';
    w.t = 0;
    sfx.crash?.(0.25);
  }

  /** Parked cars near the player (their circles are obstacles for the traffic). */
  findNearSlots(p) {
    this.nearSlots.length = 0;
    for (const s of this.vehicles?.slots || []) {
      if (Math.abs(s.x - p.x) < SLOT_RANGE && Math.abs(s.z - p.z) < SLOT_RANGE && !this.vehicles.live.has(s.id)) this.nearSlots.push(s);
    }
  }

  ob(x, z, r, kind, vx = 0, vz = 0) {
    const o = this.obPool[this.obstacles.length];
    if (!o) return;
    o.x = x; o.z = z; o.r = r; o.kind = kind; o.vx = vx; o.vz = vz;
    this.obstacles.push(o);
  }

  gatherObstacles(p, myCar) {
    this.obstacles.length = 0;
    this.bodies.length = 0;
    const circles = this.circles;
    for (const w of this.walkers.walkers) {
      if (Math.abs(w.x - p.x) > 120 || Math.abs(w.z - p.z) > 120) continue;
      this.ob(w.x, w.z, 0.35, 'person');
      if (w.dog) this.ob(w.dog.x, w.dog.z, 0.3, 'person');
    }
    if (myCar) circles(myCar.state.x, myCar.state.z, myCar.state.yaw, myCar.type, 'car', myCar.state.vx, myCar.state.vz);
    else if (!this.vehicles?.breakIn) this.ob(p.x, p.z, 0.45, 'player');
    // other players: driving, their car is already an obstacle (vehicles.live, below), not someone
    // standing at its middle; on foot, they're someone in the road the traffic goes round, like any
    // walker (they can't see our traffic, so cars mustn't queue behind them honking for ever)
    for (const q of this.online?.people?.() || []) if (!q.driving) this.ob(q.x, q.z, 0.45, 'remote');
    for (const n of this.npcs) if (n.object.visible) this.ob(n.object.position.x, n.object.position.z, 0.45, 'person'); // (traffic stops for Lano)
    for (const o of this.vehicles?.live?.values() || []) {
      if (o === myCar) continue;
      const moving = Math.abs(o.state.vx) + Math.abs(o.state.vz) > 0.5;
      circles(o.state.x, o.state.z, o.state.yaw, o.type, moving ? 'car' : 'static', o.state.vx, o.state.vz);
    }
    for (const s of this.nearSlots) circles(s.x, s.z, s.rot, VEHICLE_TYPES[s.van ? 'van' : 'car'], 'static');
  }

  /** Every car's body circles near the player (parked, loose, driven, traffic): walkers go round them. */
  gatherBlockers(p) {
    const out = this.blockers || (this.blockers = []);
    let n = 0;
    const add = (x, z, yaw, T) => {
      if (Math.abs(x - p.x) > 125 || Math.abs(z - p.z) > 125) return;
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      for (const k of T.circles) {
        const b = out[n] || (out[n] = { x: 0, z: 0, r: 0 });
        b.x = x + fx * k; b.z = z + fz * k; b.r = T.radius;
        n++;
      }
    };
    for (const s of this.nearSlots) add(s.x, s.z, s.rot, VEHICLE_TYPES[s.van ? 'van' : 'car']);
    for (const o of this.vehicles?.live?.values() || []) add(o.state.x, o.state.z, o.state.yaw, o.type);
    for (const c of this.traffic.cars) add(c.state.x, c.state.z, c.state.yaw, c.T);
    out.length = n;
    return out;
  }

  /** A car's three body circles as traffic obstacles (and its box, for the traffic's hard stop). */
  circles = (x, z, yaw, T, kind, vx = 0, vz = 0) => {
    const b = this.bodyPool[this.bodies.length];
    if (b) { b.x = x; b.z = z; b.yaw = yaw; b.T = T; this.bodies.push(b); }
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    for (const k of T.circles) this.ob(x + fx * k, z + fz * k, T.radius, kind, vx, vz);
  };

  /** The player's car against the traffic: momentum both ways (vehicleSim.carContact). */
  ramTraffic(myCar) {
    const s = myCar.state;
    for (const car of this.traffic.cars) {
      if (Math.abs(car.state.x - s.x) > 7 || Math.abs(car.state.z - s.z) > 7) continue;
      const imp = carContact(s, myCar.type, myCar.type.mass || (myCar.type.label === 'van' ? 1.6 : 1), car.state, car.T, car.mass, _hit);
      if (!imp) continue;
      if (myCar.bike) this.vehicles.bikeHit = imp; // (a bike doesn't shunt a car: you come off)
      else if (imp > KNOCK_MIN || car.mode !== 'drive') this.traffic.knock(car, Math.min(1, imp / 18));
      if (imp > 2.5) {
        const k = Math.min(1, imp / 18);
        sfx.crash(k);
        if (this.follow) this.follow.shake = Math.max(this.follow.shake || 0, k);
        if (imp > 6) this.vehicles.dropDrift?.();
        const y = (myCar.ground ?? this.world.heightAt(s.x, s.z)) + 0.45;
        this.vehicles.fx?.sparkBurst?.(_hit.x, y, _hit.z, s.vx, s.vz, _hit.nx, _hit.nz, Math.min(22, Math.round(imp)));
      }
    }
  }

  /** Something alarming happening now: a car being broken into / its alarm, wild driving, or a fight. */
  alarmNow(p, myCar) {
    const v = this.vehicles;
    const a = this._alarm || (this._alarm = { x: 0, z: 0, r: 0, kind: 'theft' });
    if (v?.alarm) { a.x = v.alarm.v.state.x; a.z = v.alarm.v.state.z; a.r = 32; a.kind = 'theft'; return a; }
    if (v?.jack) { a.x = p.x; a.z = p.z; a.r = 22; a.kind = 'theft'; return a; }
    if (v?.breakIn && v.breakIn.v.locked) { a.x = p.x; a.z = p.z; a.r = 14; a.kind = 'theft'; return a; }
    if (myCar) {
      const sp = Math.hypot(myCar.state.vx, myCar.state.vz);
      if (sp > 14 || (myCar.state.sliding > 4 && sp > 7)) { a.x = myCar.state.x; a.z = myCar.state.z; a.r = 18; a.kind = 'reckless'; return a; }
    }
    const f = this.fight; // (src/game/Brawl.js)
    if (f && f.until > performance.now()) { a.x = f.x; a.z = f.z; a.r = 16; a.kind = 'fight'; return a; }
    return null;
  }

  gatherMovingCars(myCar) {
    this.movingCars.length = 0;
    const add = (x, z, vx, vz, r, reckless) => {
      const o = this.mcPool[this.movingCars.length];
      if (!o) return;
      o.x = x; o.z = z; o.vx = vx; o.vz = vz; o.r = r; o.reckless = reckless;
      this.movingCars.push(o);
    };
    if (myCar) add(myCar.state.x, myCar.state.z, myCar.state.vx, myCar.state.vz, myCar.type.length / 2, true);
    for (const o of this.vehicles?.live?.values() || []) {
      if (o === myCar || Math.abs(o.state.vx) + Math.abs(o.state.vz) < 2) continue;
      add(o.state.x, o.state.z, o.state.vx, o.state.vz, o.type.length / 2, false);
    }
    // traffic is careful (it brakes for people), except when it's been knocked flying
    for (const c of this.traffic.cars) if (c.mode === 'knocked') add(c.state.x, c.state.z, c.state.vx, c.state.vz, c.T.length / 2, false);
  }

  /**
   * Every moving car (mine, loose ones rolling, traffic) against the characters (Npc.js): a car
   * outweighs a person ~13 to 1, so it always wins. Faster than CHAR_KNOCK they go flat on their
   * back (and get up complaining); slower they're pushed out of its way.
   */
  carsVsCharacters(myCar) {
    if (!this.npcs.length) return;
    const cars = this._cars || (this._cars = []);
    cars.length = 0;
    const add = (s, T, vx, vz, mine) => { if (Math.abs(vx) + Math.abs(vz) > 0.05) cars.push({ s, T, vx, vz, mine }); };
    if (myCar) add(myCar.state, myCar.type, myCar.state.vx, myCar.state.vz, true);
    for (const o of this.vehicles?.live?.values() || []) if (o !== myCar) add(o.state, o.type, o.state.vx, o.state.vz, false);
    for (const c of this.traffic.cars) {
      const st = c.state, drive = c.mode === 'drive';
      add(st, c.T, drive ? -Math.sin(st.yaw) * c.speed : st.vx, drive ? -Math.cos(st.yaw) * c.speed : st.vz, false);
    }
    for (const n of this.npcs) {
      if (n.down || !n.object.visible || !this.canShove(n)) continue;
      const q = n.object.position;
      for (const c of cars) {
        const s = c.s, dx = q.x - s.x, dz = q.z - s.z;
        if (dx * dx + dz * dz > 16) continue;
        const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
        const a = dx * rx + dz * rz, b = dx * fx + dz * fz, hw = c.T.width / 2, hl = c.T.length / 2;
        const ca = Math.max(-hw, Math.min(hw, a)), cb = Math.max(-hl, Math.min(hl, b));
        let ea = a - ca, eb = b - cb, d = Math.hypot(ea, eb);
        if (d >= 0.35) continue;
        if (d < 1e-4) { // inside the bodywork: out the nearest side
          if (hw - Math.abs(a) < hl - Math.abs(b)) { ea = Math.sign(a) || 1; eb = 0; } else { ea = 0; eb = Math.sign(b) || 1; }
          d = 0;
        }
        const el = Math.hypot(ea, eb) || 1, ux = (rx * ea + fx * eb) / el, uz = (rz * ea + fz * eb) / el;
        const sp = Math.hypot(c.vx, c.vz);
        if (sp > CHAR_KNOCK && n.knockDown(c.vx, c.vz)) {
          this.nudge(n, ux, uz, 0.35 - d + 0.05);
          this.shout(q, pick(this.rand, CHAR_HIT_SHOUTS), 2.3);
          (at(q.x, q.y + 1, q.z) || sfx).crash?.(Math.min(0.4, sp / 25));
          if (c.mine) {
            this.onRunOver?.();
            c.s.vx *= 0.96; c.s.vz *= 0.96; // a thump through the car
            if (this.follow) this.follow.shake = Math.max(this.follow.shake || 0, 0.35);
          }
          n.onUp = (who) => this.shout(who.object.position, pick(this.rand, CHAR_UP_SHOUTS), 2.3);
          break;
        }
        this.nudge(n, ux, uz, 0.35 - d + 0.02); // creeping: the car just moves them along
      }
    }
  }

  /** Where the characters are, for the pedestrians to step round. */
  npcPeople() {
    const out = this._npcPeople || (this._npcPeople = []);
    out.length = 0;
    for (const n of this.npcs) if (n.object.visible && !n.down) out.push(n.object.position);
    return out;
  }

  /** A pedestrian bumping into a character: about the same weight, so each gives half the way. */
  walkersVsCharacters() {
    const MIN = 0.65, col = this.world.collision;
    for (const n of this.npcs) {
      if (!n.object.visible || n.down) continue; // (lying down: they step over)
      const q = n.object.position, free = this.canShove(n);
      for (const w of this.walkers.walkers) {
        if (w.mode === 'held' || w.mode === 'down') continue;
        const dx = w.x - q.x, dz = w.z - q.z;
        if (Math.abs(dx) > MIN || Math.abs(dz) > MIN) continue;
        const d = Math.hypot(dx, dz);
        if (d >= MIN) continue;
        const ux = d > 1e-4 ? dx / d : 1, uz = d > 1e-4 ? dz / d : 0;
        let moved = 0;
        if (free) moved = this.nudge(n, -ux, -uz, (MIN - d) / 2, col);
        const rest = MIN - d - moved;
        w.x += ux * rest; w.z += uz * rest;
      }
    }
  }

  /** Moves a character up to `dist` along (ux, uz), stopping at walls; returns how far it went. */
  nudge(n, ux, uz, dist, col = this.world.collision) {
    const q = n.object.position;
    n.collider.disabled = true;
    const r = col.resolve(q.x + ux * dist, q.z + uz * dist, 0.35, PERSON_SHOVES);
    n.collider.disabled = false;
    const moved = Math.max(0, (r.x - q.x) * ux + (r.z - q.z) * uz);
    q.x += ux * moved; q.z += uz * moved;
    n.collider.x = q.x; n.collider.z = q.z;
    return moved;
  }

  /** Pedestrians you could hit right now (src/game/Brawl.js): [{ x, z, r, walker }]. */
  strikeTargets() {
    const out = [];
    if (!this.enabled) return out;
    for (const w of this.walkers.walkers) {
      if (w.mode === 'held' || w.mode === 'down' || w.mode === 'getup') continue;
      out.push({ x: w.x, z: w.z, r: 0.3, walker: w });
    }
    return out;
  }

  /**
   * A pedestrian punched or kicked (src/game/Brawl.js) going (vx, vz) m/s: down, or staggering back
   * (walkers.js strike). Anyone nearby who sees it runs off shouting for a few seconds. True if it landed.
   */
  hitWalker(w, vx, vz, down) {
    const x0 = w.x, z0 = w.z;
    if (!this.walkers.strike(w, vx, vz, down)) return false;
    if (down) this.onFloored?.();
    // (people on the pavement don't collide with anything: never knocked through a fence or a wall)
    // where they end up: thrown along (down) or a stagger's slide (v / 7, walkers.js), plus half a body
    const col = this.world.collision, sp = Math.hypot(vx, vz) || 1;
    const far = (down ? Math.hypot(w.x - x0, w.z - z0) : sp / 7) + 0.3;
    if (col.crossesWall?.(x0, z0, x0 + (vx / sp) * far, z0 + (vz / sp) * far)) {
      w.x = x0; w.z = z0;
      w.reelX = w.reelZ = 0;
    }
    this.fight = { x: w.x, z: w.z, until: performance.now() + 3500 };
    return true;
  }

  /** Someone else (a character, Brawl.js) was hit at (x, z): the people around see it too. */
  sawFight(x, z) {
    this.fight = { x, z, until: performance.now() + 3500 };
  }

  /**
   * Something light but fast (a flying bin, a skater) at (x, z), radius r, moving at (vx, vz),
   * against the pedestrians and characters: faster than `down` m/s a pedestrian goes down (a
   * character staggers back), slower they're just nudged aside. Returns how many it touched.
   */
  bump(x, z, r, vx, vz, { down = 3 } = {}) {
    if (!this.enabled) return 0;
    const sp = Math.hypot(vx, vz);
    let hits = 0;
    for (const w of this.walkers.walkers) {
      if (w.mode === 'held' || w.mode === 'down' || w.mode === 'getup') continue;
      const dx = w.x - x, dz = w.z - z, d = Math.hypot(dx, dz), min = r + 0.3;
      if (d >= min) continue;
      hits++;
      if (sp > down) this.walkers.knockDown(w, { vx, vz });
      else if (d > 1e-4) { w.x = x + (dx / d) * min; w.z = z + (dz / d) * min; }
    }
    for (const n of this.npcs) {
      const q = n.object.position;
      if (!n.object.visible || n.down) continue;
      const dx = q.x - x, dz = q.z - z, d = Math.hypot(dx, dz), min = r + 0.35;
      if (d >= min) continue;
      hits++;
      if (!this.canShove(n)) continue;
      const ux = sp > 0.1 ? vx / sp : d > 1e-4 ? dx / d : 1, uz = sp > 0.1 ? vz / sp : d > 1e-4 ? dz / d : 0;
      this.nudge(n, ux, uz, Math.min(0.6, (min - d) + sp * 0.06));
    }
    return hits;
  }

  /**
   * You on foot against the pedestrians and their dogs. People weigh about the same, so you and
   * whoever you bump into each give half the way; a dog (a third of the weight) gives all of it.
   */
  pushWalkersOffPlayer(p, myCar) {
    if (myCar || this.vehicles?.active) return;
    const col = this.world.collision;
    for (const w of this.walkers.walkers) {
      if (w.mode === 'held') continue;
      const dx = w.x - p.x, dz = w.z - p.z, d = Math.hypot(dx, dz);
      if (d < 0.75 && d > 1e-4) {
        const half = (0.75 - d) / 2, ux = dx / d, uz = dz / d;
        w.x += ux * half; w.z += uz * half;
        const q = col.resolve(p.x - ux * half, p.z - uz * half, 0.4, PERSON_SHOVES);
        p.x = q.x; p.z = q.z;
      }
      const g = w.dog;
      if (!g) continue;
      const gx = g.x - p.x, gz = g.z - p.z, gd = Math.hypot(gx, gz);
      if (gd < 0.65 && gd > 1e-4) { g.x = p.x + (gx / gd) * 0.65; g.z = p.z + (gz / gd) * 0.65; }
    }
  }

  threat(x, z, speed, kind) {
    const t = this.thPool[this.threats.length];
    if (!t) return;
    t.x = x; t.z = z; t.speed = speed; t.kind = kind;
    this.threats.push(t);
  }

  gatherThreats(p, myCar, playerSpeed) {
    this.threats.length = 0;
    if (myCar) this.threat(myCar.state.x, myCar.state.z, Math.hypot(myCar.state.vx, myCar.state.vz), 'car');
    else this.threat(p.x, p.z, playerSpeed, 'player');
    for (const q of this.online?.people?.() || []) {
      if (q.driving) this.threat(q.x, q.z, Math.hypot(q.vx, q.vz), 'car');
      else this.threat(q.x, q.z, 1, 'player');
    }
    for (const c of this.traffic.cars) this.threat(c.state.x, c.state.z, c.mode === 'drive' ? c.speed : Math.hypot(c.state.vx, c.state.vz), 'car');
    for (const w of this.walkers.walkers) {
      this.threat(w.x, w.z, w.speed, 'person');
      if (w.dog) this.threat(w.dog.x, w.dog.z, w.dog.speed, 'dog');
    }
    const horn = this.vehicles?.hornAt || 0;
    if (horn !== this.lastHorn) { this.lastHorn = horn; this.threat(p.x, p.z, 0, 'horn'); }
    for (const h of this.honks) this.threat(h.x, h.z, 0, 'horn');
    this.honks.length = 0;
  }

  /* ------------------------------------------------------------- sounds + shouts */

  handleEvents(p) {
    for (const e of this.traffic.events) {
      const c = e.car, st = c.state;
      if (e.type === 'honk') {
        if (Math.hypot(st.x - p.x, st.z - p.z) < 70) at(st.x, 1, st.z)?.honk?.(0.8 + this.rand() * 0.2);
        if (this.honks.length < this.honkPool.length) { const h = this.honkPool[this.honks.length]; h.x = st.x; h.z = st.z; this.honks.push(h); }
      } else if (e.type === 'shout') this.shout(c, e.text, 1.9);
    }
    this.traffic.events.length = 0;
    for (const e of this.walkers.events) {
      const w = e.walker;
      if (e.type === 'shout') this.shout(w, e.text, 2.05 * (w.scale || 1));
      else if (e.type === 'bark' && w.dog) at(w.dog.x, 0.5, w.dog.z)?.bark?.();
      else if (e.type === 'hit') {
        if (e.mine) this.onRunOver?.();
        const s = at(w.x, 0.8, w.z);
        if (s?.thud) s.thud(Math.min(1, e.speed / 12)); else sfx.thud?.(Math.min(1, e.speed / 12));
      }
    }
    this.walkers.events.length = 0;
    for (const e of this.crows.events) {
      const d = Math.hypot(e.x - p.x, e.z - p.z);
      if (d > 80) continue;
      if (e.type === 'takeoff') {
        at(e.x, e.y, e.z)?.flap?.(e.startled ? 1 : 0.5);
        if (e.startled) at(e.x, e.y + 1, e.z)?.caw?.(0.9);
      } else if (e.type === 'caw' && d < 55) at(e.x, e.y + 0.3, e.z)?.caw?.(0.5 + this.rand() * 0.4);
    }
    this.crows.events.length = 0;
  }

  shout(owner, text, height) {
    const now = performance.now() / 1000;
    let l = this.shoutLabels.find((s) => s.owner === owner) || this.shoutLabels.find((s) => s.until < now);
    if (!l) {
      if (this.shoutLabels.length >= 6) return;
      l = { id: `life-shout-${this.shoutLabels.length}`, text: '', kind: 'npc', position: new THREE.Vector3(), maxDist: 45, owner: null, until: 0, height: 2 };
      this.shoutLabels.push(l);
    }
    l.owner = owner;
    l.text = `“${text}”`;
    l.until = now + SHOUT_TIME;
    l.height = height;
  }

  updateLabels() {
    const now = performance.now() / 1000;
    this.activeLabels.length = 0;
    for (const l of this.shoutLabels) {
      if (l.until < now || !l.owner) continue;
      const o = l.owner;
      const x = o.state ? o.state.x : o.x, z = o.state ? o.state.z : o.z;
      l.position.set(x, this.world.heightAt(x, z) + l.height, z);
      this.activeLabels.push(l);
    }
  }

  /** Floating speech for HUD.updateLabels (people shouting, drivers complaining). */
  labels() {
    return this.activeLabels;
  }

  /** Engine notes for the two nearest cars (sfx.engine({ pos })); the rest of the traffic is the soundscape's hum. */
  updateEngines(p) {
    let a = null, b = null, da = 40 * 40, db = 40 * 40;
    for (const c of this.traffic.cars) {
      const d2 = (c.state.x - p.x) ** 2 + (c.state.z - p.z) ** 2;
      if (d2 < da) { b = a; db = da; a = c; da = d2; } else if (d2 < db) { b = c; db = d2; }
    }
    for (const c of this.traffic.cars) if (c.engine && c !== a && c !== b) { c.engine.stop(); c.engine = null; }
    this.engineFor(a);
    this.engineFor(b);
  }

  engineFor(c) {
    if (!c) return;
    // made before the first key press, it's the silent stand-in: make it again now sound can play
    if (c.engine && c.engineGen !== this.audioGen) { c.engine.stop(); c.engine = null; }
    const pos = c.sndPos || (c.sndPos = { x: 0, y: 0, z: 0 });
    pos.x = c.state.x; pos.y = this.world.heightAt(c.state.x, c.state.z) + 0.6; pos.z = c.state.z;
    if (!c.engine) { c.engine = sfx.engine?.({ pos }) || null; c.engineGen = this.audioGen; }
    if (!c.engine) return;
    c.engine.setPosition(pos);
    const v = c.mode === 'drive' ? c.speed : 0;
    c.engine.set(Math.min(1, 0.1 + v / 14), c.target > c.speed + 0.3 ? 0.6 : 0.12);
  }

  /** The nearest few walkers and cars are solid to the player on foot. */
  updateSolids(p, myCar) {
    let i = 0;
    if (!myCar) {
      for (const w of this.walkers.walkers) {
        if (i >= this.solidWalkers.length) break;
        if (w.mode === 'down' || Math.abs(w.x - p.x) > 4 || Math.abs(w.z - p.z) > 4) continue;
        const c = this.solidWalkers[i++];
        c.x = w.x; c.z = w.z; c.disabled = false;
      }
    }
    for (; i < this.solidWalkers.length; i++) this.solidWalkers[i].disabled = true;
    i = 0;
    if (!myCar) {
      for (const car of this.traffic.cars) {
        if (i + 3 > this.solidCars.length) break;
        if (Math.abs(car.state.x - p.x) > 8 || Math.abs(car.state.z - p.z) > 8) continue;
        const fx = -Math.sin(car.state.yaw), fz = -Math.cos(car.state.yaw);
        for (const k of car.T.circles) {
          const c = this.solidCars[i++];
          c.x = car.state.x + fx * k; c.z = car.state.z + fz * k; c.r = car.T.radius; c.disabled = false;
        }
      }
    }
    for (; i < this.solidCars.length; i++) this.solidCars[i].disabled = true;
  }

  /* ------------------------------------------------------------------ drawing */

  draw(dt) {
    const H = (x, z) => this.world.heightAt(x, z);
    // people
    let n = 0;
    for (const w of this.walkers.walkers) {
      const y = H(w.x, w.z);
      if (w.fall > 0.01) _e.set((w.fallBack ? 1.5 : -1.5) * w.fall, w.fallYaw, 0, 'YXZ'); // (on their face, or on their back: fallBack)
      else _e.set(0, w.yaw, 0, 'YXZ');
      _q.setFromEuler(_e);
      _v.set(w.x, y + w.fall * 0.13, w.z);
      _s.set(w.width * w.scale, w.scale, w.scale);
      _m.compose(_v, _q, _s);
      this.people.setMatrix(w.slot, _m);
      const running = w.speed > 2.4;
      const amp = w.mode === 'dodge' ? 1.2 : Math.min(1, w.speed / 1.3) * (running ? 1.35 : 0.8);
      const nod = w.mode === 'pause' && !w.dog ? 0.45 : w.mode === 'getup' ? 0.3 : 0; // on their phone
      this.people.setAnim(w.slot, w.phase, amp, 0, nod);
      n = Math.max(n, w.slot + 1);
    }
    this.people.commit(n);
    this.stats.walkers = this.walkers.walkers.length;
    // dogs + leads
    n = 0;
    let segs = 0;
    const lp = this.leadGeo.attributes.position.array;
    for (const w of this.walkers.walkers) {
      const d = w.dog;
      if (!d) continue;
      d.wagT += dt * d.wag * 2.2;
      _e.set(0, d.yaw, 0, 'YXZ');
      _q.setFromEuler(_e);
      _v.set(d.x, H(d.x, d.z), d.z);
      _s.setScalar(d.scale);
      _m.compose(_v, _q, _s);
      this.dogs.setMatrix(d.slot, _m);
      this.dogs.setAnim(d.slot, d.phase + d.wagT, Math.min(1, d.speed / 1.8), 0, d.nod);
      n = Math.max(n, d.slot + 1);
      // the lead: hand → collar, sagging in the middle
      if (w.fall < 0.2) {
        const fx = -Math.sin(w.yaw), fz = -Math.cos(w.yaw);
        const side = ((d.x - w.x) * fz - (d.z - w.z) * fx) > 0 ? 1 : -1; // the hand nearer the dog
        const hx = w.x + fz * side * 0.27 * w.width * w.scale, hz = w.z - fx * side * 0.27 * w.width * w.scale, hy = H(w.x, w.z) + 0.8 * w.scale;
        const cx = d.x - Math.sin(d.yaw) * 0.33 * d.scale, cz = d.z - Math.cos(d.yaw) * 0.33 * d.scale, cy = H(d.x, d.z) + 0.55 * d.scale;
        const slack = Math.max(0, 1.9 - Math.hypot(cx - hx, cz - hz)) * 0.35;
        let px = hx, py = hy, pz = hz;
        for (let k = 1; k <= 3; k++) {
          const t = k / 3;
          const x = hx + (cx - hx) * t, z = hz + (cz - hz) * t, y = hy + (cy - hy) * t - Math.sin(t * Math.PI) * slack;
          const o = segs * 6;
          lp[o] = px; lp[o + 1] = py; lp[o + 2] = pz; lp[o + 3] = x; lp[o + 4] = y; lp[o + 5] = z;
          segs++;
          px = x; py = y; pz = z;
        }
      }
    }
    this.dogs.commit(n);
    this.leadGeo.setDrawRange(0, segs * 2);
    this.leadGeo.attributes.position.needsUpdate = true;
    // crows
    n = 0;
    this.crows.forEachBird((b) => {
      if (n >= MAX.crows) return;
      _e.set(b.pitch, b.yaw, b.roll, 'YXZ');
      _q.setFromEuler(_e);
      _v.set(b.x, b.y, b.z);
      _s.setScalar(1.15);
      _m.compose(_v, _q, _s);
      this.birds.setMatrix(n, _m);
      this.birds.setAnim(n, b.phase, b.amp, b.spread, b.nod);
      n++;
    });
    this.birds.commit(n);
    this.stats.crows = n;
    // traffic
    let lit = 0;
    const now = performance.now();
    for (const car of this.traffic.cars) {
      const st = car.state, fleet = this.fleet[car.van ? 'van' : 'car'];
      _e.set(0, st.yaw, 0, 'YXZ');
      _q.setFromEuler(_e);
      _v.set(st.x, H(st.x, st.z), st.z);
      _m.compose(_v, _q, _s.setScalar(1));
      fleet.body.setMatrixAt(car.slot, _m);
      fleet.trim.setMatrixAt(car.slot, _m);
      if (!car.signal || car.mode !== 'drive' || (now + car.id * 137) % BLINK > BLINK / 2) continue;
      for (const end of [-1, 1]) this.blinkers.setMatrixAt(lit++, _b.makeTranslation(car.signal * (car.T.width / 2 - 0.04), car.van ? 0.8 : 0.66, end * (car.T.length / 2 - 0.05)).premultiply(_m));
    }
    this.blinkers.count = lit;
    if (lit) this.blinkers.instanceMatrix.needsUpdate = true;
    for (const f of Object.values(this.fleet)) { f.body.instanceMatrix.needsUpdate = true; f.trim.instanceMatrix.needsUpdate = true; }
    this.stats.cars = this.traffic.cars.length;
    this.stats.dogs = MAX.dogs - this.slotsFree.dogs.length;
  }
}

const _pt = { x: 0, z: 0, dx: 0, dz: 0 };
const _c = new THREE.Color();

function mulberry(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
