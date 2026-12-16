import * as THREE from 'three';
import { GAME } from '../../../shared/protocol.js';
import { sfx } from '../sfx.js';
import { clock, ordinal } from './format.js';

// roads a car race can use (no footpaths, tracks or car parks)
const DRIVABLE = new Set(['residential', 'unclassified', 'tertiary', 'secondary', 'primary', 'living_street', 'tertiary_link', 'secondary_link', 'primary_link']);
const LEG = { min: 140, max: 460 }; // metres between checkpoints, as the crow flies
const STOPS = 4; // start, two checkpoints, finish

/** Closest point on a road's centre line to (x, z): { x, z, dx, dz } with the direction there. */
function onRoad(road, x, z) {
  let best = null, bestD = Infinity;
  const pts = road.points;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const L = Math.hypot(bx - ax, bz - az);
    if (L < 0.01) continue;
    const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / (L * L)));
    const px = ax + (bx - ax) * t, pz = az + (bz - az) * t, d = Math.hypot(px - x, pz - z);
    if (d < bestD) { bestD = d; best = { x: px, z: pz, dx: (bx - ax) / L, dz: (bz - az) / L }; }
  }
  return best;
}

/**
 * A car race between landmarks. The host's game picks the route (named places on the map,
 * each moved onto the nearest road); everyone is put in a car on the grid at the start, the
 * lights go green after a few seconds, and you drive through the checkpoints in order, any way
 * you like. The server checks each checkpoint and keeps the times.
 */
export class RaceMode {
  /** A route: [{ p: [x, z], n: name }…] — start, checkpoints, finish. */
  static route(world, rand = Math.random) {
    const seen = new Set(), places = [];
    // only places on the map: the OSM data (and its labels) runs past the edge, and the server
    // refuses a checkpoint further out than MAP_LIMIT
    const b = world.bounds, edge = 15;
    const onMap = (x, z) => x > b.minX + edge && x < b.maxX - edge && z > b.minZ + edge && z < b.maxZ - edge;
    for (const l of world.features.labels) {
      if (!l.name || seen.has(l.name) || !onMap(l.x, l.z)) continue;
      const near = world.roadIndex.nearest(l.x, l.z, 70, (r) => DRIVABLE.has(r.highway));
      if (!near) continue;
      const q = onRoad(near.road, l.x, l.z);
      if (!q || !onMap(q.x, q.z)) continue;
      seen.add(l.name);
      places.push({ p: [Math.round(q.x * 10) / 10, Math.round(q.z * 10) / 10], n: l.name.slice(0, 40) });
    }
    if (places.length < STOPS) return null;
    const d = (a, b) => Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]);
    for (let tries = 0; tries < 400; tries++) {
      const route = [places[Math.floor(rand() * places.length)]];
      while (route.length < STOPS) {
        const last = route.at(-1);
        const next = places.filter((c) => !route.includes(c) && d(c, last) >= LEG.min && d(c, last) <= LEG.max && route.every((r) => d(r, c) >= LEG.min * 0.6));
        if (!next.length) break;
        route.push(next[Math.floor(rand() * next.length)]);
      }
      if (route.length === STOPS) return route;
    }
    return null;
  }

  constructor(games) {
    this.kind = 'race';
    this.games = games;
    this.g = null;
    this.gridded = false;
    this.sentAt = 0;
    this.goLocal = 0;
    // the next checkpoint: a tall see-through column you can see over the houses, and a ring on the road
    const beamGeo = new THREE.CylinderGeometry(GAME.raceCpR * 0.55, GAME.raceCpR * 0.55, 60, 32, 1, true);
    beamGeo.translate(0, 30, 0);
    this.beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({
      color: '#ffd400', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    }));
    const ringGeo = new THREE.RingGeometry(GAME.raceCpR - 0.6, GAME.raceCpR, 48);
    ringGeo.rotateX(-Math.PI / 2);
    this.ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: '#ffd400', transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, toneMapped: false,
    }));
    for (const m of [this.beam, this.ring]) { m.visible = false; m.renderOrder = 4; m.name = 'race-checkpoint'; games.scene.add(m); }
  }

  get me() {
    return this.games.myId;
  }

  get racer() {
    return this.g?.racers?.[this.me] || null;
  }

  state(g, prev) {
    this.g = g;
    const v = this.games.vehicles;
    if (g.phase === 'grid' && !this.gridded) {
      this.gridded = true;
      this.toGrid(g);
    }
    v.hold = g.phase === 'grid';
    if (g.phase === 'go' && prev?.phase === 'grid') {
      this.goLocal = performance.now() - (g.clock || 0);
      sfx.whistle();
      this.games.hud.banner('GO!', `First checkpoint: ${g.route[1].n}`, 'you', 1500);
    } else if (g.phase === 'go' && !this.goLocal) {
      this.goLocal = performance.now() - (g.clock || 0);
    }
  }

  /** Into a car, on the grid behind the start line, facing the first checkpoint. */
  toGrid(g) {
    const games = this.games, veh = games.vehicles, world = games.world;
    const [sx, sz] = g.route[0].p, [nx, nz] = g.route[1].p;
    // along the road at the start, the way that heads towards the first checkpoint
    const near = world.roadIndex.nearest(sx, sz, 20, (r) => DRIVABLE.has(r.highway));
    const q = near && onRoad(near.road, sx, sz);
    let dx = q ? q.dx : nx - sx, dz = q ? q.dz : nz - sz;
    const L = Math.hypot(dx, dz) || 1;
    dx /= L; dz /= L;
    if (dx * (nx - sx) + dz * (nz - sz) < 0) { dx = -dx; dz = -dz; }
    const slot = this.racer?.slot ?? 0;
    const back = 6 + Math.floor(slot / 2) * 7, side = slot % 2 ? -1.7 : 1.7;
    const gx = sx - dx * back + dz * side, gz = sz - dz * back - dx * side;
    const yaw = Math.atan2(-dx, -dz); // (a car's forward is (-sin yaw, -cos yaw))
    // a car: the one I'm in, or the parked one nearest the start that's mine by grid slot
    if (veh.driving?.bike) veh.exit(true); // (it's a car race)
    let car = veh.driving;
    if (!car) {
      if (veh.breakIn) veh.breakIn = null;
      const order = veh.slots.map((s, i) => [i, Math.hypot(s.x - sx, s.z - sz)]).sort((a, b) => a[1] - b[1]);
      let k = 0;
      for (const [id] of order) {
        if (games.online.driverOf(id)) continue;
        if (k++ < slot) continue;
        car = veh.vehicle(id);
        break;
      }
      if (!car) { games.hud.toast('No car free for you: run it!'); games.player.teleport(gx, gz, yaw); games.online.travelled(); return; }
      car.locked = false;
      games.play?.leave?.();
      veh.enter(car);
    }
    veh.travel(gx, gz);
    car.state.yaw = yaw;
    car.sync(0);
    games.online.travelled();
    games.hud.toast(`Race to ${g.route.at(-1).n} via ${g.route.slice(1, -1).map((c) => c.n).join(', ')}. Wait for green!`, 5000);
  }

  event(e) {
    const games = this.games, g = this.g;
    if (!g) return;
    if (e.e === 'cp') {
      if (e.id === this.me) {
        sfx.bonus();
        const next = g.route[e.i + 1];
        games.hud.banner(`Checkpoint ${e.i}/${g.route.length - 2}`, next ? `Next: ${next.n}` : '', 'you', 1400);
      }
    } else if (e.e === 'finish') {
      if (e.id === this.me) {
        sfx.win();
        games.hud.banner(`You finished ${ordinal(e.place)}!`, clock(e.ms, true), 'you', 4000);
      } else {
        games.hud.toast(`${games.name(e.id)} finished ${ordinal(e.place)} (${clock(e.ms, true)})`, 3500);
      }
    }
  }

  update() {
    const g = this.g, games = this.games, r = this.racer;
    if (!g || !r) return '';
    const next = r.ms == null ? g.route[r.next] : null;
    for (const m of [this.beam, this.ring]) m.visible = !!next;
    if (!next) return g.phase === 'go' ? 'Finished! Waiting for the others…' : '';
    const [x, z] = next.p, y = games.world.heightAt(x, z);
    const finish = r.next === g.route.length - 1;
    this.beam.position.set(x, y, z);
    this.ring.position.set(x, y + 0.08, z);
    const col = finish ? '#ffffff' : '#ffd400';
    this.beam.material.color.set(col);
    this.ring.material.color.set(col);
    this.beam.updateMatrixWorld();
    this.ring.updateMatrixWorld();
    const p = games.player.position, d = Math.hypot(x - p.x, z - p.z);
    if (g.phase === 'grid') return 'Get ready… the lights go green soon';
    if (g.phase !== 'go') return '';
    if (d < GAME.raceCpR && performance.now() - this.sentAt > 500) {
      this.sentAt = performance.now();
      games.send({ a: 'cp', i: r.next });
    }
    return `${finish ? 'Finish' : 'Next'}: ${next.n} · ${Math.round(d)} m ${compass(x - p.x, z - p.z)}`;
  }

  info() {
    const g = this.g, games = this.games;
    if (!g || g.phase === 'over') return null;
    const racers = Object.entries(g.racers).map(([id, r]) => ({ id: Number(id), ...r }))
      .sort((a, b) => (a.ms ?? Infinity) - (b.ms ?? Infinity) || b.next - a.next);
    const stops = g.route.length - 1;
    const lines = racers.map((r, i) => `${i + 1}. ${games.who(r.id)} ${r.ms != null ? clock(r.ms, true) : `${r.next - 1}/${stops}`}`);
    return { title: `Car race to ${g.route.at(-1).n}`, lines };
  }

  clockText() {
    const g = this.g;
    if (!g) return '';
    if (g.phase === 'grid') { const l = this.games.left; return l != null ? `Lights in ${Math.ceil(l / 1000)}` : ''; }
    if (g.phase === 'go' && this.goLocal) return this.racer?.ms != null ? clock(this.racer.ms, true) : clock(performance.now() - this.goLocal, true);
    return '';
  }

  dispose() {
    this.games.vehicles.hold = false;
    for (const m of [this.beam, this.ring]) { m.removeFromParent(); m.geometry.dispose(); m.material.dispose(); }
  }
}

/** Which way (x, z) is on the map, as a word: north, south-east… (−z is north). */
function compass(x, z) {
  const a = (Math.atan2(x, -z) * 180) / Math.PI;
  return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(((a + 360) % 360) / 45) % 8];
}
