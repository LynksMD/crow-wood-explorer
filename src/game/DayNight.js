import { crossing, leadsOut } from '../world/parkEdge.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Character } from '../characters/Character.js';
import { Network } from './life/network.js';
import { carModel } from '../world/estate.js';
import { pointInRing, pointInPolygon } from '../world/osm.js';
import { isGrassPitch } from '../world/ground.js';
import { lampLight } from '../world/props.js';
import { buildLampGlow } from '../world/lampGlow.js';
import { placeBushes, placeFenceBushes, bushSpotTest, buildBushes } from '../world/bushes.js';
import { applyPose, resetPose } from '../characters/poses.js';
import { sfx } from './sfx.js';
import { speak, hush } from './keeperVoice.js';
import { HI_VIS, addHiVisBands } from '../characters/hiVis.js';
import {
  CLOCK, NIGHT, WEEK, DAYS, sunAtClock, darknessAt, formatClock, formatWeek, minutesUntil, facingTo, angleDiff, sightOf, stepSuspicion,
  sightBlocked, nearestNode, route, dayOf, keeperFor, SHIFT, parkShut, onShift, qiblaBearing, prayerAt, hiddenInBush, bushAt, offsetPath, pathLengths,
  pointAlong, vanSpeed, KEEPER_STARTS, nightNumber, gateRound, segmentsCross,
} from './dayNightRules.js';
import { clockNow, parkClock, KEEPER_STATES, WAIT_LIMITS } from '../../shared/protocol.js';
import { Showdown } from './Showdown.js';
import { NavGrid, throughGate } from './keeperNav.js';

/**
 * Day and night. The park's clock always runs, and it's the same for everyone: it's worked out
 * from real time (shared/protocol.js parkClock), an hour going by every 10 real minutes, so a day
 * every 4 real hours. The sun, sky and light follow the real sun over Widnes on a late-spring day
 * (sunset about 9 pm, dark by 10, light again about 5 am). Playing on your own, Z or the button
 * waits till dark (or, at night, till morning); online the clock is the lobby's, and anyone in
 * it can skip the night or the day for everyone (server/room.js onWait), once every 3 seconds. Night is just something that happens in the park, not the point of the game: nothing on
 * screen counts down to it, and the night strip at the top only shows while you're in the park
 * after dark (or the keeper's onto you).
 *
 * As it gets dark the people in the park head home (each goes once you aren't looking; Lano goes
 * too). At 8 pm the park keeper's van pulls up by the gate on Bancroft Road or the one on Barnes
 * Road (a night each in turn: dayNightRules.js KEEPER_STARTS). He goes in through it, walks across
 * the park (keeperNav.js: round fences and walls, over a fence only if there's no way round) to each
 * of the other gates and locks it, then comes back and locks his own gate last. Then he searches the
 * park with a torch till 9:15, and goes out through his gate (unlocking it and locking it behind
 * him). If his torch finds you he comes to look; if he gets a good look he chases you. Out of his
 * torch, his meter drains, and when it's empty he's lost you: he looks round where the chase ended
 * and carries on from there. If he catches you it's a showdown (src/game/Showdown.js): fists and
 * feet. Lose and you come round outside the park; win
 * and he's out for the night: the gates open, for everyone, till he's back the next night. Hide
 * behind walls, hedges and tree trunks, keep out of the beam, and don't sprint near him: he hears
 * it. Be in the park when it's locked and still there, uncaught, when he goes home, and it's yours.
 *
 * At night the street lamps light up (src/world/lampGlow.js), owls call, and you hear the keeper's
 * footsteps and keys and what he says (out loud: keeperVoice.js). His van drives in along the roads
 * with its headlights on, and in the morning he walks back to it and drives away. Bushes round the
 * park's edge (src/world/bushes.js): the big ones you can push into and hide in.
 *
 * The park keeps its hours (dayNightRules.js SHIFT), whatever the light: at 8 pm Yusuf, the park
 * keeper, in his hi-vis, comes to lock a gate on every way into the park (the main park and the
 * skate area, as far as the gate into The Bongs, whose woods stay open), clears it, and at 9:15
 * goes home; the gates stay locked till 8 am, though you can climb over one (Space). Hide from
 * him in the big bushes, the ones along the back-garden fences most of all, or in the hut by the
 * skate ramp: he never looks in there. Once he's locked the gates he goes to the football pitch,
 * lays out his prayer mat facing Mecca and says the night prayer (Isha) before he starts his rounds.
 * The clock counts through the week (shown as "Fri 21:05"; a week goes by every 28 real hours).
 *
 * The rules (clock, sun, what the torch sees, suspicion, path finding, the week, the prayer, the
 * van's route) are in dayNightRules.js, tested by npm test. Inside a shop Interiors.js owns the light.
 *
 * Online: the clock comes from the server's time (welcome.clock), so every lobby has the same time
 * of day, even with a browser whose own clock is wrong. The keeper is run by the host's game, like the cage
 * ball: he hunts everyone in the lobby (bar anyone in a lobby game, e.g. cage football, till it's
 * over) and the host streams him (kp, 10 a second); the others
 * draw him from that. A catch is checked by the server and sent to whoever was caught (kc), whose
 * game runs the showdown (sd: the host's holds him there meanwhile, 'fight'; won, everyone's game
 * sends him home and opens the gates, and late joiners hear of it: welcome.down). If
 * the host leaves, the next host's game takes him over from where he was. What he says goes out
 * by number (l), and everyone near enough to him sees and hears it.
 *
 * Address bar (on your own): ?time=21:00 starts the clock there; ?day=fri on that day; ?clock=off keeps the park as it was built
 * (late afternoon, no keeper); automated browsers get that by default so benchmarks stay
 * comparable (?clock=on runs it for them).
 */

const UNIFORM = { top: 'shirt', shirt: '#2f4b33', trousers: '#24272c', shoes: '#141416' };
export const KEEPER = {
  id: 'keeper', name: 'Park keeper', style: 'cartoon', height: 1.8, color: '#2f4b33',
  look: {
    skin: '#e2b08f', eyes: '#5a6670', brows: '#77716a',
    hair: { style: 'short', color: '#8f8a84' },
    glasses: null,
    outfit: UNIFORM,
  },
};
/** The park keeper every night (dayNightRules.js keeperFor): Yusuf, a Muslim man in a hi-vis jacket, who prays before his rounds. */
export const YUSUF = {
  id: 'keeper-yusuf', name: 'Yusuf (park keeper)', style: 'cartoon', height: 1.78, color: HI_VIS,
  look: {
    skin: '#c08f68', eyes: '#3b2a20', brows: '#1e1a17',
    hair: { style: 'short', color: '#1e1a17' },
    beard: { color: '#211c19' },
    glasses: null,
    outfit: { top: 'blazer', jacket: HI_VIS, shirt: '#2f4b33', trousers: '#24272c', shoes: '#141416' },
  },
};
const KEEPERS = [KEEPER, YUSUF];

const PARK_NAMES = new Set(['Crow Wood Park', 'The Bongs']);
const GATE_GREEN = '#1f3b2c';
const VAN_RUN_IN = 30; // m it drives along the park's road to stop
const VAN_FROM = [200, 420]; // m away (as the crow flies) it starts from, along the roads
const LANE = 1.7; // m left of a road's middle (UK)
const HEADLIGHT_POWER = 9;
const HEAR_SAY = 45; // m: you hear what he says this close
const STEP = 0.78; // m per footstep (walking; running about twice that)
const LOCK_TIME = 2.4; // s at each gate
const LOOK_TIME = 2.6; // s looking round at the end of each leg of his rounds
const CLIMB_COST = 60; // m: how far round he'd rather walk than climb a fence
const CLIMB_SPEED = 0.9; // m/s over a fence
const TORCH_POWER = 7;

const NIGHT_LIGHT = {
  sun: 0.16, sunColor: new THREE.Color('#a9bde8'), // the moon (lighting from MOON)
  hemi: 0.2, sky: new THREE.Color('#3d5288'), ground: new THREE.Color('#141a14'),
  env: 0.02, exposure: 0.012, fog: new THREE.Color('#0b111c'), haze: new THREE.Color('#151d2d'), density: 1.1e-3,
};

const SAY = {
  arrive: ['Right then. Time to lock up.', 'Closing time. Anyone still in here?'],
  locked: ['That\'s that one done.', 'Locked.'],
  spot: ['Hello? Who\'s there?', 'Is someone there?', 'I can see you, you know.'],
  heard: ['What was that?', 'Who\'s running about?'],
  chase: ['Oi! The park\'s shut!', 'Come here, you!'],
  lost: ['Must\'ve been a fox.', 'Hmph. Kids.', 'Where\'ve they gone?'],
  caught: ['Right, you. The park\'s shut. Out, or I\'ll put you out.'],
  morning: ['Right, park\'s clear. Gates stay locked till eight.', 'That\'s me done for the night.'],
};
/** Every line, numbered (online, the host sends the number: protocol.js kp.l). */
const LINES = [];
const LINE_IDS = {};
for (const [group, list] of Object.entries(SAY)) LINE_IDS[group] = list.map((text) => LINES.push({ group, text }) - 1);
const MOON = { elevation: 30, azimuth: 160 };
const LOW_SUN = new THREE.Color('#ff9d55');
const _dir = new THREE.Vector3();
/** Light direction (towards the light) from an elevation and an azimuth clockwise from north (-z). */
const dirFrom = (el, az, out) => {
  const phi = (90 - el) * (Math.PI / 180), th = az * (Math.PI / 180);
  return out.set(Math.sin(phi) * Math.sin(th), Math.cos(phi), -Math.sin(phi) * Math.cos(th));
};
const smooth = (x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const MOVERS = new Proxy({}, { get: () => true }); // (collision.resolve's ignore: every kind of thing that moves)
const DRIVABLE = (r) => (r.kind === 'major' || r.kind === 'minor') && r.highway !== 'motorway' && !r.area;
/** Keeper states where he's out of his van and on his feet (and his torch is on, bar praying). */
const ON_FOOT = new Set(['walk', 'lock', 'look', 'patrol', 'investigate', 'chase', 'pray', 'leave', 'fight']);

export class DayNight {
  constructor({ scene, world, config, projection, player, camera, follow, hud, life, npcs = [], play, football, online, interiors, vehicles, atmosphere, profile, hideSeek, brawl = null }) {
    Object.assign(this, { scene, world, config, projection, player, camera, follow, hud, life, npcs, play, football, online, interiors, vehicles, atmosphere, profile, hideSeek, brawl });
    this.showdown = new Showdown(this); // caught by him: the two of you fight it out
    this.keeperDown = false; // beaten in a showdown: he's gone for the night and the park's open
    this.phase = 'day'; // 'night' from the keeper's arrival to his unlocking in the morning
    this.skipAt = -Infinity; // (performance.now() of the lobby's last skip: online, one every WAIT_LIMITS.every ms)
    this.dark = 0;
    this.wasInside = false;
    const q = new URLSearchParams(location.search);
    const asked = q.get('clock');
    this.running = asked === 'on' || (asked !== 'off' && !navigator.webdriver);
    // everyone's clock (from real time), or on your own ?time=21:00 / ?day=fri: kept as an offset from it
    const shared = parkClock(Date.now());
    const at = /^(\d{1,2})(?::(\d{2}))?$/.exec(q.get('time') || '');
    this.minutes = at ? ((+at[1] * 60 + +(at[2] || 0)) % 1440) : shared % 1440;
    const day = DAYS.findIndex((d) => d.toLowerCase() === String(q.get('day') || '').slice(0, 3).toLowerCase());
    this.week = (day >= 0 ? day : dayOf(shared)) * 1440 + this.minutes;
    this.offset = this.week - shared; // (minutes: 0 unless you've waited, or asked for a time)
    this.wasAuthority = true;
    this.lightDir = new THREE.Vector3();
    this.group = new THREE.Group();
    this.group.name = 'day-night';
    scene.add(this.group);
    this.saveDayLight();

    // the park: where people are sent home from, and where the keeper searches
    const areas = world.features.areas.filter((a) => a.tags?.leisure === 'park' && PARK_NAMES.has(a.name));
    this.parkRings = (areas.length ? areas : world.features.areas.filter((a) => a.name === config.name)).map((a) => a.rings[0]);
    // the part he locks up and clears: the main park and the skate area, as far as the Bongs gate
    // (The Bongs' woods beyond stay open all night)
    this.locked = this.lockedArea(areas.find((a) => a.name === config.name)?.rings[0]);
    const all = this.parkRings.flat();
    const bounds = all.length ? {
      minX: Math.min(...all.map((p) => p[0])), maxX: Math.max(...all.map((p) => p[0])),
      minZ: Math.min(...all.map((p) => p[1])), maxZ: Math.max(...all.map((p) => p[1])),
    } : null;
    // the footpaths (and pavements) he walks: the same ways the walkers use (src/game/life). The ways
    // through the park are split at every bend, so his walks can start and end anywhere along them
    // (not only where two paths meet: there are only a handful of those in the park)
    const ways = world.features.roads.flatMap((r) => (r.nodeIds?.length === r.points.length && r.points.some((q) => this.inPark(q[0], q[1]))
      ? r.points.slice(1).map((q, i) => ({ ...r, points: [r.points[i], q], nodeIds: [r.nodeIds[i], r.nodeIds[i + 1]] }))
      : [r]));
    this.net = new Network(ways, {
      include: (r) => r.highway !== 'trunk' && r.highway !== 'trunk_link' && r.highway !== 'motorway' && r.highway !== 'steps' && !r.bridge,
      bounds, margin: 140, oneway: false,
    });
    this.parkNodes = [...this.net.nodes.values()].filter((n) => n.out.length && this.inPark(n.x, n.z));

    this.buildGates();
    // the hut (the youth shelter by the skate ramp): he never looks in there, so you can wait him out
    this.huts = (config.extras || []).filter((e) => e.type === 'shelter' && e.lat !== undefined).map((e) => {
      const p = projection.toLocal(e.lat, e.lon);
      return { x: p.x, z: p.z, r: (e.radius || 2.4) - 0.2 };
    });
    this.buildVan();
    this.buildTorch();
    this.buildPrayerMat();
    // bushes round the park's edge, the same for everyone (src/world/bushes.js)
    const list = placeBushes(this.parkRings, bushSpotTest({ world, rings: this.parkRings, gates: this.gates }));
    // and big ones along the back-garden fences round the part he locks: places to hide from him
    if (this.locked) list.push(...placeFenceBushes(world.collision, this.locked, (x, z) => this.inPark(x, z), bushSpotTest({ world, rings: this.parkRings, gates: this.gates, gardens: true }), { taken: list }));
    this.bushes = buildBushes(list, { world, scene });
    this.lampGlow = buildLampGlow(world, scene);
    this.buildHud();
  }

  /** The keepers (modelled cartoon people, no model files to download). */
  async init() {
    this.keepers = await Promise.all(KEEPERS.map((def) => Character.create(def)));
    this.keepers.forEach((k, i) => {
      k.object.name = `night-keeper-${i}`;
      if (KEEPERS[i] === YUSUF) addHiVisBands(k);
      this.group.add(k.object);
      // left at the van's stop, visible, so warmUp compiles their shaders now; hidden on the first update
      k.object.position.set(this.vanSpot.x + 2 + i, 0, this.vanSpot.z);
    });
    this.who = 0;
    this.keeper = this.keepers[0];
    this.kp = { x: 0, z: 0, facing: 0, torch: 0, speed: 0, state: 'off', path: null, idx: 0, wait: 0, stuck: 0, gate: 0, target: null };
    this.sus = new Map(); // how sure he is he's seen each player: 'me', or a lobby id
    this.keeperCollider = this.world.collision.addDynamicCircle(0, 0, 0.35, { kind: 'person' });
    this.keeperCollider.disabled = true;
  }

  /** Tonight's keeper: 0 the usual one, 1 Yusuf (Fridays). */
  setKeeper(who) {
    if (who === this.who || !this.keepers?.[who]) return;
    const old = this.keeper;
    resetPose(old);
    old.object.visible = false;
    this.who = who;
    this.keeper = this.keepers[who];
    this.keeper.object.visible = false;
  }

  get keeperName() { return KEEPERS[this.who || 0].name; }

  /** In the hut by the skate ramp (he doesn't look in there). */
  inHut(x, z) {
    return this.huts.some((h) => Math.hypot(h.x - x, h.z - z) < h.r);
  }

  /** In the part of the park he locks up and clears (not The Bongs' woods beyond its gate). */
  inPark(x, z) {
    const b = this.locked;
    if (b && (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ)) return false;
    return this.parkRings.some((r) => pointInRing(x, z, r));
  }

  /* ------------------------------------------------------------------ building */

  saveDayLight() {
    const a = this.atmosphere, s = this.scene;
    this.day = {
      sun: a.sun.intensity, sunColor: a.sun.color.clone(),
      hemi: a.hemi.intensity, sky: a.hemi.color.clone(), ground: a.hemi.groundColor.clone(),
      env: s.environmentIntensity, exposure: a.sky.material.uniforms.uExposure.value,
      fog: a.fogColor.clone(), haze: a.sunHaze.clone(), density: s.fog?.density ?? 5e-4,
    };
  }

  /** A closed pair of gate leaves (with a padlock) in each park entrance; shown when it's locked. */
  /**
   * The box (within the park's outline) he locks: from the main park's outline (`ring`) out to the
   * gate into The Bongs, a little north and south for its edges. null: all of the park.
   */
  lockedArea(ring) {
    if (!ring) return null;
    const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
    const box = { minX: Math.min(...xs) - 120, maxX: Math.max(...xs) + 25, minZ: Math.min(...zs) - 70, maxZ: Math.max(...zs) + 45 };
    const inRings = (x, z) => this.parkRings.some((r) => pointInRing(x, z, r));
    for (const e of this.config.extras || []) {
      if (e.type !== 'park_gate' || e.lat === undefined) continue;
      const p = this.projection.toLocal(e.lat, e.lon), rot = ((e.rotation || 0) * Math.PI) / 180;
      const fx = Math.sin(rot) * 2.6, fz = Math.cos(rot) * 2.6;
      // park on both sides: the gate between the park and The Bongs; the park he locks starts there
      if (inRings(p.x + fx, p.z + fz) && inRings(p.x - fx, p.z - fz) && p.x < box.maxX) box.minX = Math.max(box.minX, p.x);
    }
    return box;
  }

  /** Where a path crosses the edge of the part he locks (each one gets a gate): [{ x, z, rot, half }]. */
  entrances(known) {
    const out = [], b = this.locked;
    for (const road of this.world.features.roads) {
      if (road.highway === 'trunk' || road.highway === 'motorway' || road.bridge || road.tunnel) continue;
      const pts = road.points;
      for (let i = 1; i < pts.length; i++) {
        for (const ring of this.parkRings) for (let j = 0; j < ring.length; j++) {
          const P = crossing(pts[i - 1], pts[i], ring[j], ring[(j + 1) % ring.length]);
          if (!P || (b && (P[0] < b.minX || P[0] > b.maxX || P[1] < b.minZ || P[1] > b.maxZ))) continue;
          const dx = pts[i][0] - pts[i - 1][0], dz = pts[i][1] - pts[i - 1][1], L = Math.hypot(dx, dz) || 1;
          // a way in: park on one side, not on the other
          if (this.inPark(P[0] + (dx / L) * 3, P[1] + (dz / L) * 3) === this.inPark(P[0] - (dx / L) * 3, P[1] - (dz / L) * 3)) continue;
          // (a path that stops at the fence isn't a way in: a gate there would open onto a garden)
          if (!leadsOut(road, i, P, this.inPark(P[0] + (dx / L) * 3, P[1] + (dz / L) * 3) ? -1 : 1, this.world.features.roads)) continue;
          // (not the same way in as a gate on the map, a little along the path, or one already found)
          if (known.some((q) => Math.hypot(q.x - P[0], q.z - P[1]) < 35) || out.some((q) => Math.hypot(q.x - P[0], q.z - P[1]) < 12)) continue;
          // a timber field gate stands here: that's the one he shuts, not another in front of it
          const field = (this.world.parkGateLeaves || []).find((l) => l.timber && Math.hypot(l.x - P[0], l.z - P[1]) < 5);
          if (field) out.push({ x: field.x, z: field.z, rot: field.rot, half: field.timber / 2, field });
          else out.push({ x: P[0], z: P[1], rot: Math.atan2(-dx, -dz), half: (road.width || 2.4) / 2 + 0.5 });
        }
      }
    }
    return out;
  }

  buildGates() {
    this.gates = [];
    const col = this.world.collision;
    const mat = new THREE.MeshStandardMaterial({ color: GATE_GREEN, roughness: 0.55, metalness: 0.3 });
    const lockMat = new THREE.MeshStandardMaterial({ color: '#3a3b3d', roughness: 0.35, metalness: 0.7 });
    // the park's gates (on the map), then one on every other way into the part he locks
    const list = [];
    for (const e of this.config.extras || []) {
      if (e.type !== 'park_gate' || e.lat === undefined) continue;
      const p = this.projection.toLocal(e.lat, e.lon);
      list.push({ x: p.x, z: p.z, rot: ((e.rotation || 0) * Math.PI) / 180, half: (e.width || 3.2) / 2, built: true });
    }
    list.push(...this.entrances(list));
    const postMat = new THREE.MeshStandardMaterial({ color: GATE_GREEN, roughness: 0.6, metalness: 0.25 });
    for (const q of list) {
      const p = { x: q.x, z: q.z }, rot = q.rot, half = q.half;
      const c = Math.cos(rot), s = Math.sin(rot);
      const at = (lx, lz) => [p.x + lx * c + lz * s, p.z - lx * s + lz * c];
      const parts = [];
      const box = (x, y, sx, sy, sz = 0.04) => { const g = new THREE.BoxGeometry(sx, sy, sz); g.translate(x, y, 0); parts.push(g); };
      for (const side of [-1, 1]) {
        const a = side * (half - 0.03), b = side * 0.01, w = Math.abs(a - b), mid = (a + b) / 2;
        box(mid, 0.12, w, 0.05); box(mid, 1.8, w, 0.05); box(mid, 1.0, w, 0.04);
        box(a, 0.93, 0.05, 1.86); box(b, 0.93, 0.05, 1.86);
        for (let x = Math.min(a, b) + 0.1; x < Math.max(a, b) - 0.05; x += 0.12) box(x, 0.97, 0.022, 1.7, 0.022);
      }
      const leaves = new THREE.Mesh(mergeGeometries(parts), mat);
      const lock = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.11, 0.05), lockMat);
      lock.position.set(0, 1.0, 0.05);
      const g = new THREE.Group();
      if (q.field) { lock.position.set(half - 0.12, 0.85, 0.05); g.add(lock); } else g.add(leaves, lock);
      g.position.set(p.x, this.world.heightAt(p.x, p.z), p.z);
      g.rotation.y = rot;
      for (const m of [leaves, lock]) { m.castShadow = true; m.receiveShadow = true; }
      this.group.add(g);
      if (!q.built && !q.field) {
        // (no gate on the map here: its posts, there all day; the gates themselves only when locked)
        const posts = new THREE.Group();
        for (const side of [-1, 1]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.05, 0.12), postMat);
          post.position.set(side * (half + 0.06), 1.02, 0);
          post.castShadow = true;
          posts.add(post);
        }
        posts.position.copy(g.position);
        posts.rotation.y = rot;
        this.group.add(posts);
      }
      const [ax, az] = at(-half, 0), [bx, bz] = at(half, 0);
      // (locked, you can still climb over: Space, like a fence)
      const seg = col.addSegment(ax, az, bx, bz, { h: q.field ? 1.2 : 1.85, vault: true });
      seg.off = true;
      seg.gate = true; // (he unlocks a gate, he doesn't climb it: keeperNav)
      // which side is the park: the keeper locks up from inside; you're put out on the other side
      const front = at(0, 2.6), back = at(0, -2.6);
      // (a gate a little way out from the park's outline: the side it's nearer along the path)
      const reach = (sgn) => { for (let d = 2.6; d <= 40; d += 1.5) if (this.inPark(...at(0, sgn * d))) return d; return Infinity; };
      const frontIn = (this.inPark(...front) && !this.inPark(...back)) || (!this.inPark(...back) && reach(1) < reach(-1));
      const inside = frontIn ? front : back, outside = frontIn ? back : front;
      // (a gate between two parts of the park, like the one into The Bongs, isn't a way out)
      // a gate on the map stands open all day (src/world/landmarks.js): those leaves go while it's locked
      const open = q.field || (q.built ? (this.world.parkGateLeaves || []).find((l) => Math.hypot(l.x - p.x, l.z - p.z) < 0.5) : null);
      this.gates.push({ group: g, seg, open, x: p.x, z: p.z, inside, outside, exit: !this.inPark(...outside), locked: false });
    }
    // the gates he starts from, a night each in turn (KEEPER_STARTS): the way out nearest each road
    this.starts = [];
    for (const name of KEEPER_STARTS) {
      let best = -1, bd = 60;
      this.gates.forEach((q, i) => {
        if (!q.exit) return;
        const d = this.roadDistance(name, ...q.outside);
        if (d < bd) { bd = d; best = i; }
      });
      if (best >= 0 && !this.starts.includes(best)) this.starts.push(best);
    }
    if (!this.starts.length && this.gates.length) this.starts.push(0);
    this.startGate = this.starts[0] ?? 0;
    this.round = gateRound(this.gates, this.startGate);
  }

  /** How far (x, z) is from the road called `name` (Infinity if there's none). */
  roadDistance(name, x, z) {
    let best = Infinity;
    for (const r of this.world.features.roads) {
      if (r.name !== name) continue;
      for (let i = 0; i < r.points.length - 1; i++) {
        const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1];
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
        best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
      }
    }
    return best;
  }

  /** The keeper's van: a white van with an amber beacon, headlights on. */
  buildVan() {
    const mats = this.vehicles?.materials || {};
    const paint = mats.paint || new THREE.MeshStandardMaterial({ roughness: 0.45 });
    const trim = mats.trim || new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
    const m = carModel(true, { wheels: true });
    const one = (geo, mat) => {
      const mesh = new THREE.InstancedMesh(geo, mat, 1); // (the traffic's own shader: already compiled)
      mesh.setMatrixAt(0, new THREE.Matrix4());
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    };
    const body = one(m.paint.build(), paint);
    body.setColorAt(0, new THREE.Color('#ecebe4'));
    this.van = new THREE.Group();
    this.van.name = 'night-van';
    this.van.add(body, one(m.trim.build(), trim));
    const lamp = new THREE.MeshBasicMaterial({ color: '#fff4d6' });
    const beamMat = new THREE.MeshBasicMaterial({
      color: '#fff3d6', transparent: true, opacity: 0.03, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    });
    const cone = new THREE.ConeGeometry(2.2, 12, 16, 1, true).translate(0, -6, 0).rotateX(Math.PI / 2 - 0.06);
    for (const s of [-1, 1]) {
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.03), lamp);
      h.position.set(s * (m.W / 2 - 0.3), 0.72, -m.L / 2 - 0.01);
      const b = new THREE.Mesh(cone, beamMat); // the beams in the night air
      b.position.copy(h.position);
      b.renderOrder = 5;
      this.van.add(h, b);
    }
    this.vanBeam = beamMat;
    // one real light for both headlamps; like the torch, it's only in the scene from dusk till he's
    // gone in the morning (updateLight): two spotlights cost 1-2 ms a frame on High even when dark
    this.headlight = new THREE.SpotLight('#fff1d6', 0, 34, 0.5, 0.55, 1);
    this.headlight.name = 'night-headlights';
    this.beacon = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.2), new THREE.MeshBasicMaterial({ color: '#ffa31a' }));
    this.beacon.position.set(0, 2.14, -m.L / 2 + 0.7);
    this.van.add(this.beacon);
    this.vanL = m.L;
    this.group.add(this.van);
    this.vanColliders = [-1, 0, 1].map(() => this.world.collision.addDynamicCircle(0, 0, 1.0, { kind: 'car' }));
    for (const c of this.vanColliders) c.disabled = true;

    // where it stops: by each gate he starts from (worked out on the night it's first needed)
    this.stops = new Map();
    this.useStop(this.startGate);
  }

  /** The van's stop, and its drives in and out, for the night he starts from gate `i`. */
  useStop(i) {
    if (!this.stops.has(i)) this.stops.set(i, this.planStop(this.gates[i]));
    const s = this.stops.get(i);
    this.vanSpot = s.spot;
    this.vanStart = s.start;
    this.driveIn = s.driveIn;
    this.driveOut = s.driveOut;
    if (this.kp?.state === 'off' || !this.kp) {
      this.van.position.set(s.spot.x, this.world.heightAt(s.spot.x, s.spot.z), s.spot.z);
      this.van.rotation.y = s.spot.facing;
    }
  }

  /** Where the van stops for gate `g`: on the road nearest it, on the left (UK) side, after driving along it. */
  planStop(g) {
    const from = g ? g.outside : [0, 0];
    let best = null;
    for (const r of this.world.features.roads) {
      if (r.kind !== 'minor') continue; // a residential street, not the lane into the gate
      for (let i = 0; i < r.points.length - 1; i++) {
        const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1];
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((from[0] - ax) * dx + (from[1] - az) * dz) / l2));
        const x = ax + dx * t, z = az + dz * t, d = Math.hypot(from[0] - x, from[1] - z);
        if (!best || d < best.d) best = { d, x, z, ux: dx / Math.sqrt(l2), uz: dz / Math.sqrt(l2), w: r.width };
      }
    }
    if (!best) best = { x: from[0], z: from[1], ux: 1, uz: 0, w: 6 };
    // drive the way that keeps the kerb on the left
    const off = Math.max(1.1, best.w / 2 - 1.1);
    const lx = best.uz, lz = -best.ux; // left of travel
    const spot = { x: best.x + lx * off, z: best.z + lz * off, facing: facingTo(0, 0, best.ux, best.uz) };
    const start = { x: spot.x - best.ux * VAN_RUN_IN, z: spot.z - best.uz * VAN_RUN_IN };
    return { spot, start, ...this.planDrives(best, spot, start) };
  }

  /**
   * His routes along the roads (one-way streets the right way): in from a few hundred metres off to
   * the stop, and in the morning on along the road and away. Worked out once, from the map, so
   * they're the same in every game.
   */
  planDrives(road, S, E) {
    const fallIn = [[E.x, E.z], [S.x, S.z]], fallOut = [[S.x, S.z], [S.x + road.ux * 60, S.z + road.uz * 60]];
    const net = new Network(this.world.features.roads, { include: DRIVABLE, bounds: { minX: S.x, maxX: S.x, minZ: S.z, maxZ: S.z }, margin: VAN_FROM[1] + 80, oneway: true });
    const behind = nearestNode(net, S.x - road.ux * (VAN_RUN_IN + 15), S.z - road.uz * (VAN_RUN_IN + 15));
    const ahead = nearestNode(net, S.x + road.ux * 40, S.z + road.uz * 40);
    // far-off junctions, nearest the middle of the range first (the same order every time)
    const mid = (VAN_FROM[0] + VAN_FROM[1]) / 2;
    const far = [...net.nodes.values()]
      .filter((n) => n.out.length && Math.hypot(n.x - S.x, n.z - S.z) > VAN_FROM[0] && Math.hypot(n.x - S.x, n.z - S.z) < VAN_FROM[1])
      .sort((a, b) => Math.abs(Math.hypot(a.x - S.x, a.z - S.z) - mid) - Math.abs(Math.hypot(b.x - S.x, b.z - S.z) - mid) || a.x - b.x);
    const sane = (pts) => pts && pts.length > 1 && pathLengths(pts).at(-1) < 1100;
    let inPts = null, outPts = null;
    for (const n of far.slice(0, 30)) {
      if (!inPts && behind) { const r = route(n, behind); if (sane(r)) inPts = r; }
      if (!outPts && ahead) { const r = route(ahead, n); if (sane(r)) outPts = r; }
      if (inPts && outPts) break;
    }
    const drive = (pts) => ({ pts, cum: pathLengths(pts) });
    return {
      driveIn: drive(inPts ? [...offsetPath(inPts, LANE), [E.x, E.z], [S.x, S.z]] : fallIn),
      driveOut: drive(outPts ? [[S.x, S.z], [S.x + road.ux * 12, S.z + road.uz * 12], ...offsetPath(outPts, LANE)] : fallOut),
    };
  }

  /**
   * Where Yusuf prays: the middle of the park's football pitch, facing Mecca (the qibla, about 120°
   * from here: south-east). His mat is a red prayer rug with an arch at the head end.
   */
  buildPrayerMat() {
    this.mat = new THREE.Group();
    this.prayerSpot = null;
    const pitches = this.world.features.areas.filter((a) => a.kind === 'pitch' && isGrassPitch(a) && this.inPark(...a.rings[0][0]));
    const pitch = pitches.sort((a, b) => (b.area || 0) - (a.area || 0))[0];
    let x, z;
    if (pitch) {
      const ring = pitch.rings[0];
      x = ring.reduce((t, p) => t + p[0], 0) / ring.length;
      z = ring.reduce((t, p) => t + p[1], 0) / ring.length;
      if (!pointInPolygon(x, z, pitch.rings)) [x, z] = ring[0];
    } else {
      const n = this.parkNodes[0];
      if (!n) return;
      x = n.x; z = n.z;
    }
    const q = qiblaBearing() * (Math.PI / 180);
    const facing = facingTo(0, 0, Math.sin(q), -Math.cos(q));
    this.prayerSpot = { x, z, facing };
    // the rug: deep red, a patterned border, an arch (the mihrab) pointing the way to pray
    const c = document.createElement('canvas');
    c.width = 128; c.height = 288;
    const g = c.getContext('2d');
    g.fillStyle = '#7d1d22'; g.fillRect(0, 0, 128, 288);
    g.strokeStyle = '#d8b25a'; g.lineWidth = 6; g.strokeRect(8, 8, 112, 272);
    g.strokeStyle = '#1f3a5c'; g.lineWidth = 4; g.strokeRect(17, 17, 94, 254);
    g.fillStyle = '#d8b25a';
    for (let y = 30; y < 270; y += 16) { g.fillRect(10, y, 5, 5); g.fillRect(113, y, 5, 5); }
    g.fillStyle = '#5c1418';
    g.beginPath(); g.moveTo(30, 260); g.lineTo(30, 95); g.quadraticCurveTo(64, 30, 98, 95); g.lineTo(98, 260); g.closePath(); g.fill();
    g.strokeStyle = '#d8b25a'; g.lineWidth = 3; g.stroke();
    g.fillStyle = '#c9a24d';
    for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(64, 140 + i * 30, 6, 0, Math.PI * 2); g.fill(); }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 1.8).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 }));
    mat.receiveShadow = true;
    this.mat.name = 'prayer-mat';
    this.mat.add(mat);
    const fx = -Math.sin(facing), fz = -Math.cos(facing);
    // the head end a little in front of where he stands (he kneels and bows forward onto it)
    this.mat.position.set(x + fx * 0.2, this.world.heightAt(x, z) + 0.02, z + fz * 0.2);
    this.mat.rotation.y = facing;
    this.mat.visible = false;
    this.group.add(this.mat);
  }

  /**
   * The torch: a spotlight (in the scene only at night: updateLight) and a faint beam you can see
   * him sweeping.
   */
  buildTorch() {
    this.spot = new THREE.SpotLight('#fff1d0', 0, NIGHT.TORCH_RANGE + 6, NIGHT.TORCH_HALF_ANGLE + 0.06, 0.55, 1);
    this.spot.name = 'night-torch';
    this.beam = new THREE.Group();
    this.beam.rotation.order = 'YXZ';
    const len = 13, r = Math.tan(NIGHT.TORCH_HALF_ANGLE) * len;
    const cone = new THREE.ConeGeometry(r, len, 24, 1, true);
    cone.translate(0, -len / 2, 0);
    cone.rotateX(Math.PI / 2); // apex at the torch, opening along -z
    const glow = new THREE.Mesh(cone, new THREE.MeshBasicMaterial({
      color: '#fff0c4', transparent: true, opacity: 0.035, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    }));
    glow.renderOrder = 5;
    const torch = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.24, 10).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#1c1c1f', roughness: 0.4 }));
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.04, 12), new THREE.MeshBasicMaterial({ color: '#fff6dc' }));
    lens.position.z = -0.121;
    lens.rotation.y = Math.PI;
    this.beam.add(glow, torch, lens);
    this.group.add(this.beam);
  }

  buildHud() {
    const el = document.createElement('div');
    el.id = 'night-hud';
    el.className = 'panel';
    el.innerHTML = '<div class="night-top"><span class="night-moon" id="night-icon">☀</span> <b id="night-clock"></b> <small id="night-what"></small></div><div class="night-eye" title="How suspicious the park keeper is"><i id="night-eye"></i></div>';
    document.getElementById('hud')?.appendChild(el) ?? document.body.appendChild(el);
    this.hudEl = el;
    this.$clock = el.querySelector('#night-clock');
    this.$what = el.querySelector('#night-what');
    this.$eye = el.querySelector('#night-eye');
    this.$icon = el.querySelector('#night-icon');
    this.$btn = document.getElementById('btn-night');
    this.hudShown = null;
  }

  /* ------------------------------------------------------------------ starting and stopping */

  /** Night from the keeper locking up till he unlocks in the morning (Lano and the cage are shut). */
  get active() { return this.phase === 'night' || this.lanoAway; }

  /**
   * Story Mode keeps the park in daylight (its missions need Lano and the day's people): the clock
   * stops, and if it's dusk or night it goes back to the afternoon.
   */
  holdDay(on) {
    this.hold = !!on;
    if (this.hold && this.running && (this.phase === 'night' || this.dark > 0.15)) {
      this.setTime(this.week - this.minutes + CLOCK.START);
    }
  }

  /** Z / the button: wait till dark (by day) or till morning (at night), on your own. */
  wait() {
    if (!this.running) { this.hud.toast('The clock is off (?clock=off).'); return; }
    if (this.hold) { this.hud.toast('Story Mode happens in the daytime.'); return; }
    if (this.online?.active) {
      // online the clock is the lobby's: anyone can skip the night or the day, for everyone, once every 3 s
      // (server/room.js onWait checks it lands in the morning or the early evening, and keeps the gap)
      const now = performance.now();
      if (now - this.skipAt < WAIT_LIMITS.every) { this.hud.toast('The clock\'s just been skipped: give it a few seconds.', 2000); return; }
      if (this.phase === 'night') {
        // till just past 8 in the morning, when the gates open
        const m = (SHIFT.OPEN - this.minutes + 1440) % 1440 + 0.5;
        if (this.online.sendWait?.(m)) { this.skipAt = now; this.hud.toast('Waiting till morning…', 1500); }
        return;
      }
      // to a few minutes before he comes to lock up at 8
      const m = (SHIFT.LOCK - this.minutes + 1440) % 1440;
      if (m <= 10) this.hud.toast('He\'s nearly here to lock up.', 3000);
      else if (this.online.sendWait?.(m - 5)) { this.skipAt = now; this.hud.toast('Waiting till 8 pm…', 1500); }
      return;
    }
    if (this.phase === 'night') {
      // till 8 in the morning, when the gates open
      this.setTime(this.week + ((SHIFT.OPEN - this.minutes + 1440) % 1440));
      this.waited = true; // (waiting doesn't count as hiding from him)
      this.hud.toast(`You waited till morning. ${formatClock(this.minutes)}: the park gates are open.`);
      return;
    }
    // to a few minutes before he comes to lock up at 8
    const m = (SHIFT.LOCK - this.minutes + 1440) % 1440;
    if (m > 10) this.setTime(this.week + m - 5);
    this.hud.toast(m > 10 ? `You waited till ${formatClock(this.minutes)}. The park keeper locks up at 8.` : 'He\'s nearly here to lock up.', 4500);
  }

  /** Moves the clock to `m` minutes since Monday 00:00 (waiting, on your own: online it's everyone's). */
  setTime(m) {
    if (this.online?.active) return;
    m = ((m % WEEK) + WEEK) % WEEK;
    this.week = m;
    this.minutes = m % 1440;
    this.offset = m - parkClock(Date.now());
  }

  /** Joined a lobby: the server's time on the park clock (everyone's). Ours follows it while we're in. */
  onLobbyClock(m) {
    if (!Number.isFinite(m)) return;
    this.lobby = { m, at: performance.now() };
    this.week = m;
    this.minutes = m % 1440;
    if (parkShut(m % 1440)) this.lateJoin = true; // (a night you joined halfway doesn't count)
  }

  /** Someone in the lobby skipped the night or the day (server `clock`): morning or evening, for everyone in it. */
  onSkipped(m, who) {
    this.onLobbyClock(m);
    this.skipAt = performance.now(); // (the server won't take another for 3 s)
    this.waited = true; // (a skipped night doesn't count as hiding all night)
    const morning = this.minutes < 12 * 60;
    this.hud.toast(morning ? `${who} skipped the night. ${formatClock(this.minutes)}: the park gates are open.`
      : `${who} skipped the day. ${formatClock(this.minutes)}: the park keeper locks up at 8.`, 3500);
  }

  /** Left the lobby: carry on from its time on your own (so a browser whose clock is off doesn't jump). */
  leftLobby() {
    if (this.lobby) this.offset = this.week - parkClock(Date.now());
    this.lobby = null;
  }

  /** Our game runs the keeper: always on your own; in a lobby, the host's game does. */
  get authority() {
    return !this.online?.active || this.online.hostId === this.online.myId;
  }

  /** 8 pm: the park keeper comes to lock up (or, later than his shift, the gates are just locked). */
  nightfall() {
    this.phase = 'night';
    this.caughtTonight = false;
    this.waited = false;
    this.inAtLock = false;
    this.shiftDone = false;
    this.sus = new Map();
    this.wasAuthority = this.authority;
    if (this.keeperDown) { this.shiftDone = true; return; } // (someone beat him tonight: the park's open)
    if (!onShift(this.minutes)) { this.shiftDone = true; this.lockAll(true); return; }
    if (this.wasAuthority) this.arrive(); // (otherwise he comes from the host's game: onKeeper)
  }

  /** 9:15: he's cleared the park and goes home; the gates stay locked. Still in there, never caught: it's yours. */
  shiftOver() {
    this.shiftDone = true;
    const p = this.player.position;
    const stayed = this.inAtLock && !this.caughtTonight && !this.waited && !this.lateJoin && this.inPark(p.x, p.z);
    if (this.authority) this.leave();
    if (!this.keeperDown) this.lockAll(true); // (any he hadn't got to)
    if (stayed) {
      this.hud.toast(`${this.keeperName.split(' ')[0]}'s gone home and never found you. The park's yours till 8 in the morning.`, 5000);
      sfx.bonus?.();
      this.profile?.add('nightsSurvived');
    }
  }

  /** The clock went back into his shift (joined a lobby at 8 pm from later on your own): he comes after all. */
  backOnShift() {
    if (this.keeperDown) { this.shiftDone = true; return; }
    this.shiftDone = false;
    this.inAtLock = false;
    this.caughtTonight = false;
    this.lockAll(false);
    if (this.authority) this.arrive(); // (otherwise the host's game has him)
  }

  lockAll(on) {
    for (const g of this.gates) if (g.locked !== on) this.lockGate(g, on);
  }

  /** Morning: back to his van and away. */
  leave() {
    const kp = this.kp;
    if (kp.state === 'off' || kp.state === 'away') return;
    if (kp.state === 'van') { this.driveAway(); return; } // (still pulling up: he just carries on)
    resetPose(this.keeper);
    this.mat.visible = false;
    kp.leftAt = kp.t;
    // out the way he came in, his start gate: he has the keys, and locks it again behind him
    const g = this.gates[this.startGate];
    if (g && this.inPark(kp.x, kp.z)) { kp.leg = 'gate'; this.walkTo(...g.inside, 'leave'); } else this.toVan();
    this.say('morning');
  }

  /** The last of his walk in the morning: to the van's door. */
  toVan() {
    const S = this.vanSpot, lx = -Math.cos(S.facing), lz = Math.sin(S.facing); // (the van's left: the pavement)
    this.kp.leg = 'van';
    this.walkTo(S.x + lx * 1.8, S.z + lz * 1.8, 'leave');
  }

  driveAway() {
    const kp = this.kp;
    this.keeper.object.visible = false;
    this.keeperCollider.disabled = true;
    this.beam.visible = false;
    kp.state = 'away';
    kp.s = 0;
    this.van.visible = true;
  }

  /** 8 am: the gates open. */
  daybreak() {
    const p = this.player.position;
    this.phase = 'day';
    this.lateJoin = false;
    this.keeperDown = false; // (he's back tomorrow night)
    this.showdown.cancel();
    for (const g of this.gates) if (g.locked) { this.lockGate(g, false); this.at(g.x, g.z, 30).padlock(); }
    if (this.authority && this.kp.state !== 'off') this.removeKeeper(); // (waited through his shift)
    if (this.inPark(p.x, p.z)) this.hud.toast('8 o\'clock: the park gates are open again.');
  }

  lockGate(g, on) {
    g.locked = on;
    g.group.visible = on;
    g.seg.off = !on;
    if (g.open) {
      g.open.object.visible = !on;
      if (g.open.shut) g.open.shut.visible = on;
      for (const s of g.open.segs) s.off = on;
    }
  }

  removeKeeper() {
    if (!this.keeper) return;
    const was = this.kp.state;
    this.kp.state = 'off';
    for (const k of this.keepers) { resetPose(k); k.object.visible = false; }
    this.keeperCollider.disabled = true;
    this.van.visible = false;
    for (const c of this.vanColliders) c.disabled = true;
    this.beam.visible = false;
    this.mat.visible = false;
    if (was !== 'off' && this.authority && this.online?.active) this.sendKeeper(0, true); // (tell the lobby he's gone)
  }

  /** sfx at a world point (on the ground at x, z), heard up to `max` metres away. */
  at(x, z, max = 40) {
    return sfx.at({ x, y: this.world.heightAt(x, z) + 1, z }, { ref: 3, max });
  }

  /* ------------------------------------------------------------------ per frame */

  update(dt) {
    if (!this.keeper) return;
    if (!this.started) {
      // after warmUp: everything of the night is hidden until it's needed
      this.started = true;
      this.removeKeeper();
      for (const g of this.gates) this.lockGate(g, false);
    }
    if (!this.running) return;
    // (his way about the park worked out a bit at a time while he's off, so his walks don't hitch)
    if (this.kp.state === 'off' && !this.navWarm) this.navWarm = this.nav.warm(120);
    const shared = parkClock(Date.now());
    if (this.online?.active && this.lobby) this.week = clockNow(this.lobby, performance.now()); // (the server's time: everyone's)
    else if (this.hold) this.offset = this.week - shared; // (Story Mode: held in the day)
    else {
      if (this.lobby) this.leftLobby(); // (the connection went without leave())
      this.week = (((shared + this.offset) % WEEK) + WEEK) % WEEK; // (real time, so it's right after a while in another tab)
    }
    this.minutes = this.week % 1440;
    this.sun = sunAtClock(this.minutes);
    this.dark = darknessAt(this.sun.elevation);
    const shut = parkShut(this.minutes);
    if (this.phase === 'day' && shut) this.nightfall();
    else if (this.phase === 'night' && !shut) this.daybreak();
    if (this.phase === 'night') {
      const duty = onShift(this.minutes);
      if (!duty && !this.shiftDone) this.shiftOver();
      else if (duty && this.shiftDone) this.backOnShift();
    }
    this.peopleCome();
    const auth = this.authority;
    if (auth && !this.wasAuthority) this.takeOver(); // (the host left: our game runs him now)
    else if (!auth && this.wasAuthority) { this.removeKeeper(); this.sus = new Map(); } // (joined a lobby: its keeper now)
    this.wasAuthority = auth;
    if (this.showdown.active) {
      // fighting him: the showdown moves him (online, in the caught player's game; the host's game holds him: 'fight')
      this.showdown.update(dt);
      if (auth) this.sendKeeper(dt);
    } else if (!auth) this.followKeeper(dt);
    else if (this.kp.state !== 'off') { this.updateKeeper(dt); this.sendKeeper(dt); }
    this.updateBush(dt);
    this.nightSounds(dt);
    this.updateLight();
    this.updateHud();
  }

  /** Your own bush: thin it round you so you can see yourself, rustle as you push in. */
  updateBush(dt) {
    const p = this.player.position, h = this.bushes.hole.value;
    const b = this.vehicles?.active ? null : bushAt(this.bushes.hideable, p.x, p.z);
    if (b) h.set(b.x, this.world.heightAt(b.x, b.z) + b.h * 0.5, b.z, b.r * 1.6);
    else h.w = 0;
    if (b !== this.inBush) { if (b || this.inBush) sfx.rustle(0.8); this.inBush = b; this.bushMoved = 0; }
    else if (b) {
      this.bushMoved += (this.player.speed || 0) * dt;
      if (this.bushMoved > 1.4) { this.bushMoved = 0; sfx.rustle(0.45); }
    }
  }

  /** Owls at night, here and there round you. */
  nightSounds(dt) {
    if (this.dark < 0.55 || this.interiors?.inside) { this.owlT = 4 + Math.random() * 10; return; }
    this.owlT = (this.owlT ?? 5) - dt;
    if (this.owlT > 0) return;
    this.owlT = 14 + Math.random() * 35;
    const p = this.player.position, a = Math.random() * Math.PI * 2, d = 30 + Math.random() * 45;
    sfx.at({ x: p.x + Math.cos(a) * d, y: p.y + 12, z: p.z + Math.sin(a) * d }, { ref: 12, max: 160 }).owl();
  }

  /**
   * People go home as it gets dark (each walker once you aren't looking at them; Lano once it's
   * dark) and come back in the morning.
   */
  peopleCome() {
    if (this.life) this.life.closed = this.phase === 'night' || this.dark >= 0.45;
    const away = this.phase === 'night' || this.dark >= 0.75; // (home when the park shuts at 8)
    if (away === !!this.lanoAway) return;
    if (away) {
      // hide and seek with Lano stops (he's off home), and so does him following you about
      if (this.hideSeek?.active) { this.hideSeek.stop(); this.hud.toast(`It's getting dark: ${this.hideSeek.lano?.name || 'Lano'}'s off home.`, 4000); }
      if (this.play?.buddy?.following) this.play.toggleBuddy();
    }
    for (const n of this.npcs) {
      if (away && (!n.object.visible || this.football?.plays?.(n))) continue; // (a Once Bounce game on: he finishes it)
      n.object.visible = !away;
      n.collider.disabled = away;
      if (!away) n.goHome?.();
    }
    this.lanoAway = away;
  }

  updateLight() {
    const inside = !!this.interiors?.inside;
    const k = this.dark;
    const torchOn = !inside && this.kp && ON_FOOT.has(this.kp.state) && this.kp.state !== 'pray';
    // the torch and the headlights are real lights only from dusk till he's gone: added then (the
    // materials recompile for them once, a frame or two) rather than costing every frame all day
    const lights = k > 0.05 || (this.kp && this.kp.state !== 'off');
    if (lights !== !!this.lightsIn) {
      this.lightsIn = lights;
      if (lights) this.scene.add(this.spot, this.spot.target, this.headlight, this.headlight.target);
      else this.scene.remove(this.spot, this.spot.target, this.headlight, this.headlight.target);
    }
    this.spot.intensity = torchOn ? TORCH_POWER * smooth((k - 0.3) / 0.5) : 0;
    // the street lamps come on at dusk (and the van's headlights while it's out)
    lampLight.value = smooth((k - 0.22) / 0.3);
    this.lampGlow.set(inside ? 0 : lampLight.value);
    const heads = !inside && this.van.visible ? smooth((k - 0.2) / 0.4) : 0;
    this.headlight.intensity = HEADLIGHT_POWER * heads;
    this.vanBeam.opacity = 0.035 * heads;
    if (heads > 0) {
      const v = this.van.position, r = this.van.rotation.y, fx = -Math.sin(r), fz = -Math.cos(r);
      this.headlight.position.set(v.x + fx * (this.vanL / 2 + 0.1), v.y + 0.75, v.z + fz * (this.vanL / 2 + 0.1));
      this.headlight.target.position.set(v.x + fx * 16, v.y - 0.6, v.z + fz * 16);
      this.headlight.target.updateMatrixWorld();
    }
    if (inside) { this.wasInside = true; return; } // the shop has its own light (Interiors.js)
    this.wasInside = false;
    const a = this.atmosphere, s = this.scene, D = this.day, N = NIGHT_LIGHT, L = THREE.MathUtils.lerp;
    const el = this.sun.elevation;
    // the sun while it's up (a low, warm, weak sun near the horizon), the moon once it's set
    const sunUp = smooth((el + 1) / 9), moon = N.sun * smooth((k - 0.4) / 0.5);
    const useSun = el > -2;
    a.sun.intensity = useSun ? D.sun * sunUp + moon : moon;
    if (useSun) a.sun.color.copy(D.sunColor).lerp(LOW_SUN, 0.8 * (1 - smooth((el - 2) / 16))).lerp(N.sunColor, smooth((k - 0.4) / 0.5));
    else a.sun.color.copy(N.sunColor);
    // the light (and its shadows) turn with the sun in steps of half a degree, so the shadow
    // cache redraws now and then rather than every frame
    if (useSun) dirFrom(Math.max(3, el), this.sun.azimuth, _dir); else dirFrom(MOON.elevation, MOON.azimuth, _dir);
    if (this.lightDir.lengthSq() === 0 || this.lightDir.dot(_dir) < Math.cos(0.5 * Math.PI / 180)) {
      this.lightDir.copy(_dir);
      a.sunDir.copy(_dir);
    }
    a.hemi.intensity = L(D.hemi, N.hemi, k);
    a.hemi.color.lerpColors(D.sky, N.sky, k);
    a.hemi.groundColor.lerpColors(D.ground, N.ground, k);
    s.environmentIntensity = L(D.env, N.env, k);
    const u = a.sky.material.uniforms;
    dirFrom(el, this.sun.azimuth, u.sunPosition.value); // the sky's own sunset colours
    u.uExposure.value = L(D.exposure, N.exposure, k);
    if (u.showSunDisc) u.showSunDisc.value = el > -1 ? 1 : 0;
    a.fogColor.lerpColors(D.fog, N.fog, k); // (the sky's horizon haze shares this colour)
    a.sunHaze.lerpColors(D.haze, N.haze, k).lerp(LOW_SUN, 0.35 * (1 - smooth((el - 2) / 14)) * (1 - k));
    if (s.fog) { s.fog.color.copy(a.fogColor); s.fog.density = L(D.density, N.density, k); }
    if (s.background?.isColor) s.background.copy(a.fogColor);
  }

  updateHud() {
    // only while it matters to you: in the park after dark, or he's onto you (Story Mode has its own strip up there: #heat)
    const night = this.phase === 'night', st = this.kp?.state, who = this.who === 1 ? 'Yusuf' : 'The keeper';
    const p = this.player.position;
    const show = !this.hold && ((night && this.inPark(p.x, p.z)) || this.chasingMe() || (this.suspicion || 0) > 0.05);
    if (show !== this.hudShown) { this.hudEl.classList.toggle('show', show); this.hudShown = show; }
    // the wait button: either way, on your own or online (anyone in a lobby can skip); not in Story Mode
    const icon = this.dark > 0.5 ? '☾' : '☀';
    if (this.$btn) {
      const btn = this.hold ? '' : night ? '☀ Wait till 8 am' : '☾ Wait till 8 pm';
      if (btn !== this.shownBtn) { this.$btn.hidden = !btn; if (btn) this.$btn.textContent = btn; this.shownBtn = btn; }
    }
    if (!show) return;
    let what = '';
    if (night) {
      what = this.keeperDown ? `${who}'s out for the night: the park's open`
        : st === 'fight' ? (this.showdown.active ? `Showdown with ${who}!` : `${who}'s in a showdown`)
        : st === 'van' || st === 'walk' || st === 'lock' ? `${who} is locking up`
        : st === 'chase' ? (this.chasingMe() ? 'He\'s seen you! Run!' : 'He\'s chasing someone')
          : st === 'investigate' ? 'He\'s coming to look…'
            : st === 'pray' ? `${who} is praying on the pitch`
              : this.inBush ? 'Hidden in a bush'
                : this.inHut(p.x, p.z) ? 'In the hut: he won\'t look in here'
                  : this.shiftDone ? 'Locked in till 8 in the morning' : 'The park\'s shut for the night';
    } else if (st === 'leave' || st === 'away') what = `${who} is heading home`;
    const time = formatWeek(this.week);
    if (time !== this.shownTime) { this.$clock.textContent = time; this.shownTime = time; }
    if (what !== this.shownWhat) { this.$what.textContent = what; this.shownWhat = what; }
    if (icon !== this.shownIcon) { this.$icon.textContent = icon; this.shownIcon = icon; }
    this.$eye.style.width = `${Math.round((this.suspicion || 0) * 100)}%`;
    this.hudEl.classList.toggle('night', night);
    this.hudEl.classList.toggle('chase', this.chasingMe());
  }

  chasingMe() {
    return this.kp?.state === 'chase' && this.kp.target === 'me';
  }

  /* ------------------------------------------------------------------ the keeper */

  arrive() {
    const kp = this.kp;
    this.setKeeper(keeperFor(this.week));
    this.planNight();
    kp.state = 'van';
    kp.t = 0;
    kp.s = 0;
    kp.gate = this.round[0] ?? 0;
    kp.entering = false;
    kp.detour = false;
    kp.leg = null;
    kp.replans = 0;
    kp.prayed = false;
    kp.toPray = false;
    this.suspicion = 0;
    this.sus = new Map();
    this.van.visible = true;
    this.keeper.object.visible = false;
    this.mat.visible = false;
    const p = this.player.position;
    if (this.inPark(p.x, p.z)) this.hud.toast(`8 o'clock: ${this.keeperName.split(' ')[0]}'s on his way to lock the park up.`, 4000);
  }

  /**
   * Tonight's start gate (KEEPER_STARTS, Bancroft Road and Barnes Road, a night each in turn), his
   * round of the other gates from there, and where he parks.
   */
  planNight() {
    if (!this.starts.length) return;
    const n = this.starts.length, k = ((nightNumber(this.week, Date.now()) % n) + n) % n;
    this.startGate = this.starts[k];
    this.round = gateRound(this.gates, this.startGate);
    this.useStop(this.startGate);
  }

  /** The next gate on his round he hasn't locked yet (his start gate last); -1 when they're all done. */
  nextGate() {
    const i = this.round.find((g) => !this.gates[g]?.locked);
    return i ?? this.gates.findIndex((g) => !g.locked);
  }

  /** He says something from `group` (SAY): everyone near enough sees and hears it (online too: kp.l). */
  say(group) {
    const ids = LINE_IDS[group];
    if (!ids) return;
    const id = pick(ids);
    this.lineSeq = (this.lineSeq || 0) + 1;
    this.lastLine = id;
    this.hear(id);
  }

  /** A line of his, shown and spoken if you're near enough to hear it. */
  hear(id, force = false) {
    const line = LINES[id];
    if (!line) return;
    const p = this.player.position, d = Math.hypot(p.x - this.kp.x, p.z - this.kp.z);
    if (!force && (d > HEAR_SAY || this.interiors?.inside)) return;
    this.hud.say(this.keeperName, line.text, 3200);
    speak(line.text, { who: this.who, distance: force ? 0 : d });
  }

  /** Walk to (x, z): across the park (keeperNav.js), or on the streets along the pavements. */
  walkTo(x, z, state) {
    const kp = this.kp;
    // in the park: across it (keeperNav.js); out on the streets (to and from his van): the pavements
    const across = this.nav.path(kp.x, kp.z, x, z);
    if (across) kp.path = across;
    else {
      const a = this.reachableNode(kp.x, kp.z), b = this.reachableNode(x, z);
      kp.path = [[kp.x, kp.z], ...(this.route(a, b) || []), [x, z]];
    }
    kp.idx = 1;
    kp.stuck = 0;
    kp.state = state;
  }

  /** His way about the part of the park he locks (keeperNav.js), made the first time he needs it. */
  get nav() {
    if (this._nav) return this._nav;
    const col = this.world.collision, b = this.locked;
    const pts = this.parkRings.flat().filter(([x, z]) => !b || (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ));
    for (const g of this.gates) pts.push(g.inside);
    const PAD = 40, xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
    const segs = this.gates.map((g) => g.seg);
    // the park, and the bit inside each gate (some gates are a way out from the park's outline)
    const parkSide = (g, x, z) => {
      const s = g.seg, dx = s.bx - s.ax, dz = s.bz - s.az, side = (px, pz) => Math.sign(dx * (pz - s.az) - dz * (px - s.ax));
      return side(x, z) === side(...g.inside);
    };
    const allowed = (x, z) => this.inPark(x, z) || this.gates.some((g) => Math.hypot(x - g.inside[0], z - g.inside[1]) < 45 && parkSide(g, x, z));
    const free = (x, z) => {
      if (col.insideBuilding(x, z)) return false;
      const was = segs.map((q) => q.off); // (whether a gate's locked or not doesn't change where he can stand)
      for (const q of segs) q.off = true;
      const r = col.resolve(x, z, 0.45, MOVERS);
      segs.forEach((q, i) => { q.off = was[i]; });
      return Math.hypot(r.x - x, r.z - z) < 0.02;
    };
    // walls, hedges and tall fences stop him; a fence you can climb (Space), he climbs too, but only
    // where there's no way round (CLIMB_COST): the north end of the park is fenced off from the rest
    const blocked = (ax, az, bx, bz) => {
      if (segs.some((q) => throughGate(ax, az, bx, bz, q))) return true; // (a gate, open or locked)
      let hit = false;
      col.eachSegment((ax + bx) / 2, (az + bz) / 2, Math.hypot(bx - ax, bz - az) / 2 + 0.6, (q) => {
        if (!hit && !q.vault && !((q.y0 || 0) > 1.5) && segmentsCross(ax, az, bx, bz, q.ax, q.az, q.bx, q.bz)) hit = true;
      });
      return hit;
    };
    const cost = (ax, az, bx, bz) => (this.climbOver(ax, az, bx, bz).length ? CLIMB_COST : 0);
    this._nav = new NavGrid({ minX: Math.min(...xs) - PAD, maxX: Math.max(...xs) + PAD, minZ: Math.min(...zs) - PAD, maxZ: Math.max(...zs) + PAD, cell: 2, allowed, free, blocked, cost });
    return this._nav;
  }

  /** The fences you can climb (not gates) a straight step from a to b goes over. */
  climbOver(ax, az, bx, bz) {
    const out = [];
    this.world.collision.eachSegment((ax + bx) / 2, (az + bz) / 2, Math.hypot(bx - ax, bz - az) / 2 + 0.6, (q) => {
      if (q.vault && !q.gate && !((q.y0 || 0) > 1.5) && segmentsCross(ax, az, bx, bz, q.ax, q.az, q.bx, q.bz)) out.push(q);
    });
    return out;
  }

  /**
   * His way along the paths from node a to b, never through a gate (in and out through his own gate
   * he walks himself: updateVan, leave), so not out of the park and round the streets to the next
   * one, nor back through one he's locked. (No such way: any way.)
   */
  route(a, b) {
    return route(a, b, (lane) => this.gateEdge(lane.edge)) || route(a, b);
  }

  /** True when the footpath `edge` goes through one of the park's gates (worked out once each). */
  gateEdge(edge) {
    const memo = (this._gateEdges ||= new Map());
    let hit = memo.get(edge);
    if (hit === undefined) {
      hit = false;
      for (let i = 1; i < edge.pts.length && !hit; i++) {
        const [ax, az] = edge.pts[i - 1], [bx, bz] = edge.pts[i];
        hit = this.crossesGate(ax, az, bx, bz);
      }
      memo.set(edge, hit);
    }
    return hit;
  }

  /**
   * The nearest footpath point he can walk straight to from (x, z): not one through a wall, a
   * fence or a gate he's just locked (the nearest few are tried, nearest first).
   */
  reachableNode(x, z) {
    const near = [];
    for (const n of this.net.nodes.values()) {
      if (!n.out.length) continue;
      const d = Math.hypot(n.x - x, n.z - z);
      if (near.length < 8 || d < near[near.length - 1].d) {
        near.push({ n, d });
        near.sort((p, q) => p.d - q.d);
        if (near.length > 8) near.pop();
      }
    }
    const col = this.world.collision;
    // (and not through a gate, open or locked: his way stays on his side of it)
    return (near.find(({ n }) => !col.crossesWall(x, z, n.x, n.z) && !this.crossesGate(x, z, n.x, n.z))
      || near.find(({ n }) => !col.crossesWall(x, z, n.x, n.z)) || near[0])?.n || null;
  }

  /**
   * True when a straight line a–b goes through one of the park's gates (open or locked). A path
   * corner right in a gateway is his to walk to from the park side, not from the street.
   */
  crossesGate(ax, az, bx, bz) {
    return this.gates.some((g) => {
      const s = g.seg, dx = s.bx - s.ax, dz = s.bz - s.az, l2 = dx * dx + dz * dz || 1;
      if (segmentsCross(ax, az, bx, bz, s.ax, s.az, s.bx, s.bz)) return true;
      const on = (x, z) => {
        const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / l2));
        return Math.hypot(x - s.ax - dx * t, z - s.az - dz * t) < 0.6;
      };
      const side = (x, z) => Math.sign(dx * (z - s.az) - dz * (x - s.ax)), park = side(...g.inside);
      const onA = on(ax, az), onB = on(bx, bz);
      if (onA === onB) return false;
      return onA ? side(bx, bz) !== park : side(ax, az) !== park;
    });
  }

  /** Next leg of his rounds: somewhere else in the park, not right where he is. */
  patrol() {
    const kp = this.kp, nodes = this.parkNodes;
    kp.entering = false;
    // a chase can pull him away mid lock-up: he goes back and finishes the gates first
    const next = this.nextGate();
    if (next >= 0) { kp.gate = next; this.walkTo(...this.gates[next].inside, 'walk'); return; }
    // Yusuf says his prayers before he starts looking for anyone
    if (this.who === 1 && !kp.prayed && this.prayerSpot) {
      kp.toPray = true;
      this.walkTo(this.prayerSpot.x, this.prayerSpot.z, 'patrol');
      return;
    }
    if (!nodes.length) { kp.state = 'look'; kp.wait = LOOK_TIME; return; }
    let n = nodes[Math.floor(Math.random() * nodes.length)];
    for (let i = 0; i < 6 && Math.hypot(n.x - kp.x, n.z - kp.z) < 30; i++) n = nodes[Math.floor(Math.random() * nodes.length)];
    // now and then he heads for where you are, roughly (he knows the good hiding spots)
    const all = this.targets().filter((q) => !q.hidden), p = all[Math.floor(Math.random() * all.length)];
    if (p && Math.random() < 0.3) n = nearestNode(this.net, p.x + (Math.random() - 0.5) * 40, p.z + (Math.random() - 0.5) * 40, (q) => this.inPark(q.x, q.z)) || n;
    this.walkTo(n.x, n.z, 'patrol');
  }

  /** Steps along the path at `speed`; true once at the end. */
  walkPath(dt, speed) {
    const kp = this.kp;
    const [tx, tz] = kp.path[kp.idx];
    // a leg over a fence: he climbs it, slowly (placeKeeper lifts him over it)
    if (!kp.climb || kp.climbIdx !== kp.idx || kp.climbPath !== kp.path) {
      const [fx, fz] = kp.path[kp.idx - 1] || [kp.x, kp.z];
      kp.climbIdx = kp.idx;
      kp.climbPath = kp.path;
      kp.climb = this.climbOver(fx, fz, tx, tz);
    }
    if (kp.climb.length) speed = Math.min(speed, CLIMB_SPEED);
    if (this.moveToward(dt, tx, tz, speed, true, kp.climb) < 0.5) {
      kp.idx++;
      kp.stuck = 0;
    }
    return kp.idx >= kp.path.length;
  }

  /**
   * Moves him toward (tx, tz) round walls; returns how far is left. Following his path (`onPath`) and
   * stuck for a while, he skips on to its next point; otherwise (a chase, a look at something) kp.stuck
   * says so and what he's doing decides (never a jump back to a path he was on before).
   */
  moveToward(dt, tx, tz, speed, onPath = false, over = null) {
    const kp = this.kp, col = this.world.collision;
    if (!onPath) kp.climb = null; // (off his path: not climbing anything)
    const dx = tx - kp.x, dz = tz - kp.z, d = Math.hypot(dx, dz);
    if (d < 0.05) { kp.speed = 0; return d; }
    const step = Math.min(d, speed * dt);
    this.keeperCollider.disabled = true;
    // (his own van, parked, isn't in his way: he walks round it, near enough)
    const vanWas = this.vanColliders.map((c) => c.disabled);
    for (const c of this.vanColliders) c.disabled = true;
    if (over) for (const q of over) q.off = true; // (the fence he's climbing)
    const r = col.resolve(kp.x + (dx / d) * step, kp.z + (dz / d) * step, 0.35);
    if (over) for (const q of over) q.off = false;
    this.vanColliders.forEach((c, i) => { c.disabled = vanWas[i]; });
    const moved = Math.hypot(r.x - kp.x, r.z - kp.z);
    kp.x = r.x; kp.z = r.z;
    kp.speed = moved / Math.max(dt, 1e-4);
    kp.facing += angleDiff(facingTo(0, 0, dx, dz), kp.facing) * Math.min(1, dt * 8);
    kp.stuck = moved < step * 0.25 ? kp.stuck + dt : 0;
    if (onPath && kp.stuck > 1.6 && kp.path && kp.idx < kp.path.length) {
      // wedged on a fence corner: let him through to the next point (as if he'd gone round); on
      // his rounds or a chase, if that's far off, he gives up on this walk instead
      const [nx, nz] = kp.path[kp.idx], far = Math.hypot(nx - kp.x, nz - kp.z);
      if ((kp.state === 'patrol' || kp.state === 'chase') && far > 20) kp.idx = kp.path.length;
      else if (far > 4 && this.watched() && (kp.replans || 0) < 3) {
        // (a long way to skip, with someone watching: he finds another way there instead)
        const [ex, ez] = kp.path[kp.path.length - 1], st = kp.state, leg = kp.leg;
        kp.replans = (kp.replans || 0) + 1;
        this.walkTo(ex, ez, st);
        kp.leg = leg;
      } else {
        const f = col.findFreeSpot(nx, nz, 0.4);
        kp.x = f.x; kp.z = f.z;
        kp.replans = 0;
      }
      kp.stuck = 0;
    }
    return Math.hypot(tx - kp.x, tz - kp.z);
  }

  /** Someone near enough to see him (you, or in a lobby anyone), with nothing in the way. */
  watched() {
    const kp = this.kp, near = (x, z) => Math.hypot(x - kp.x, z - kp.z) < 45 && !sightBlocked(this.world.collision, x, z, kp.x, kp.z, NIGHT.SIGHT_MIN_H);
    const me = this.player.position;
    if (!this.interiors?.inside && near(me.x, me.z)) return true;
    if (this.online?.active) for (const r of this.online.remotes.values()) if (!r.away && !r.space && near(r.object.position.x, r.object.position.z)) return true;
    return false;
  }

  /**
   * Everyone he might find: you ('me'), and in a lobby the other players by id. He only minds
   * people in the park: anyone outside it, in a car or inside a shop is none of his business.
   */
  targets() {
    const out = (this._targets ||= []);
    out.length = 0;
    const me = this.player.position;
    const kp = this.kp, bushes = this.bushes.hideable;
    // (anyone in a lobby game, e.g. cage football, is left alone till it's over: src/game/lobby)
    const g = this.lobbyGames?.g, inGame = (id) => !!g && g.phase !== 'over' && id != null && g.ids.includes(id);
    out.push({ id: 'me', x: me.x, z: me.z, speed: this.player.speed || 0, hidden: !!this.interiors?.inside || !!this.vehicles?.active || !this.inPark(me.x, me.z) || inGame(this.online?.myId) || this.inHut(me.x, me.z) || hiddenInBush(bushes, me.x, me.z, kp.x, kp.z) });
    if (this.online?.active) {
      for (const r of this.online.remotes.values()) {
        if (r.away || !r.ready) continue;
        const q = r.object.position;
        const spared = this.spared?.id === r.id && (kp.t || 0) < this.spared.until; // (just caught: on their way out)
        out.push({ id: r.id, x: q.x, z: q.z, speed: r.speed || 0, hidden: spared || !!r.space || r.carId != null || !this.inPark(q.x, q.z) || inGame(r.id) || this.inHut(q.x, q.z) || hiddenInBush(bushes, q.x, q.z, kp.x, kp.z) });
      }
    }
    return out;
  }

  updateKeeper(dt) {
    const kp = this.kp;
    kp.t = (kp.t || 0) + dt;
    if (kp.state === 'van') return this.updateVan(dt);
    if (kp.state === 'away') { if (this.drive(dt, this.driveOut)) this.removeKeeper(); return; }
    const p = this.player.position;
    const sweep = Math.sin(kp.t * 1.4);

    if (kp.state === 'leave') {
      // back to the van in the morning (if he can't get there, he's there anyway after a while)
      kp.torch = kp.facing + sweep * 0.2;
      const g = this.gates[this.startGate];
      if (kp.t - (kp.leftAt || 0) > 120) { // (if he can't get there, he's there anyway after a while)
        if (g && kp.relock && !g.locked) this.lockGate(g, true);
        this.at(kp.x, kp.z).keys(0.8); this.driveAway(); return;
      }
      if (this.walkPath(dt, NIGHT.BRISK)) {
        if (kp.leg === 'gate' && g) {
          // at his gate: unlocks it and steps through
          kp.relock = g.locked;
          if (g.locked) { this.lockGate(g, false); this.at(g.x, g.z).keys(0.9); }
          kp.leg = 'out';
          kp.path = [[kp.x, kp.z], [g.x, g.z], g.outside];
          kp.idx = 1;
        } else if (kp.leg === 'out' && g) {
          if (kp.relock || this.phase === 'night') { this.lockGate(g, true); this.at(g.x, g.z).padlock(); }
          kp.relock = false;
          this.toVan();
        } else { this.at(kp.x, kp.z).keys(0.8); this.driveAway(); return; }
      }
      this.placeKeeper(dt);
      return;
    }
    if (kp.state === 'pray') {
      kp.pt += dt;
      kp.speed = 0;
      kp.facing = this.prayerSpot.facing;
      kp.torch = kp.facing;
      for (const [id, v] of this.sus) this.sus.set(id, stepSuspicion(v, 0, dt)); // (he isn't looking)
      this.suspicion = this.sus.get('me') || 0;
      if (prayerAt(kp.pt).done) {
        kp.prayed = true;
        kp.toPray = false;
        resetPose(this.keeper);
        this.mat.visible = false;
        this.patrol();
      }
      this.placeKeeper(dt);
      return;
    }

    if (kp.state === 'walk' || kp.state === 'patrol') {
      kp.torch = kp.facing + sweep * (kp.state === 'walk' ? 0.25 : 0.5);
      if (this.walkPath(dt, kp.state === 'walk' ? NIGHT.BRISK : NIGHT.WALK)) {
        kp.replans = 0;
        if (kp.entering) { kp.entering = false; this.patrol(); } // (in: on to the first gate to lock)
        else if (kp.state === 'walk') { kp.state = 'lock'; kp.wait = LOCK_TIME; this.at(kp.x, kp.z).keys(0.9); }
        else if (kp.toPray && Math.hypot(kp.x - this.prayerSpot.x, kp.z - this.prayerSpot.z) < 2) {
          // his mat out on the pitch, facing Mecca
          kp.state = 'pray';
          kp.pt = 0;
          kp.x = this.prayerSpot.x; kp.z = this.prayerSpot.z;
        } else { kp.state = 'look'; kp.wait = LOOK_TIME; }
      }
    } else if (kp.state === 'lock') {
      const g = this.gates[kp.gate];
      kp.speed = 0;
      kp.facing += angleDiff(facingTo(kp.x, kp.z, g.x, g.z), kp.facing) * Math.min(1, dt * 6);
      kp.torch = kp.facing;
      kp.wait -= dt;
      if (kp.wait <= 0) {
        this.lockGate(g, true);
        this.at(g.x, g.z).padlock();
        this.say('locked');
        const next = this.nextGate();
        if (next >= 0) { kp.gate = next; this.walkTo(...this.gates[next].inside, 'walk'); }
        else {
          // all locked: whoever's still in the park is in for the night
          this.inAtLock = this.inPark(p.x, p.z);
          this.patrol();
        }
      }
    } else if (kp.state === 'fight') {
      // a showdown in someone else's game (sd): he squares up to them where they are
      const t = this.targets().find((q) => q.id === kp.target);
      kp.speed = 0;
      if (t) {
        if (Math.hypot(t.x - kp.x, t.z - kp.z) > 2.2) this.moveToward(dt, t.x, t.z, NIGHT.WALK);
        kp.facing += angleDiff(facingTo(kp.x, kp.z, t.x, t.z), kp.facing) * Math.min(1, dt * 6);
      }
      kp.torch = kp.facing;
      if (!t || kp.t > (kp.fightUntil || 0)) { kp.state = 'look'; kp.wait = LOOK_TIME; } // (they left, or it never ended)
      this.placeKeeper(dt);
      return;
    } else if (kp.state === 'look') {
      kp.speed = 0;
      kp.torch = kp.facing + Math.sin(kp.t * 1.1) * 1.1;
      kp.wait -= dt;
      if (kp.wait <= 0) this.patrol();
    } else if (kp.state === 'investigate') {
      kp.torch = kp.facing + sweep * 0.3;
      if (this.moveToward(dt, kp.lx, kp.lz, NIGHT.WALK * 1.4) < 0.8 || kp.stuck > 1.6) { kp.state = 'look'; kp.wait = LOOK_TIME * 1.5; kp.stuck = 0; }
    } else if (kp.state === 'chase') {
      // he runs at you while he can see you in his torch (or you're right by him); out of it, his
      // meter drains and he runs to where he last saw you, looking round; empty, he's lost you
      const t = this.targets().find((q) => q.id === kp.target);
      const seen = t ? this.seen?.get(t.id) || 0 : 0;
      const d = t ? Math.hypot(t.x - kp.x, t.z - kp.z) : Infinity;
      if (seen > 0) { kp.lx = t.x; kp.lz = t.z; }
      if (kp.detour) {
        // round a fence or a wall by the paths (straight at you again once there's a clear run)
        if (this.walkPath(dt, NIGHT.RUN) || (seen > 0 && !this.world.collision.crossesWall(kp.x, kp.z, t.x, t.z))) kp.detour = false;
      } else {
        this.moveToward(dt, kp.lx, kp.lz, NIGHT.RUN);
        if (kp.stuck > 1.2) this.detour(kp.lx, kp.lz);
      }
      kp.torch = seen > 0 ? kp.facing : kp.facing + sweep * 0.6;
      if (!t) this.sus.set(kp.target, 0); // (they've gone: left the lobby)
      if (seen > 0 && d < NIGHT.CATCH) {
        kp.detour = false;
        if (t.id === 'me') return this.caught();
        this.caughtOther(t);
        this.placeKeeper(dt);
        return; // (not straight back to watching: they're still in front of him till their game walks them out)
      } else if ((this.sus.get(kp.target) || 0) <= 0) {
        // lost: he looks round where he is, then gets on with his rounds from here
        kp.detour = false;
        kp.path = null;
        kp.state = 'look';
        kp.wait = LOOK_TIME;
        this.say('lost');
      }
    }
    this.watch(dt);
    this.placeKeeper(dt);
  }

  /** In a chase, stuck against something: round it by the footpaths to (x, z). */
  detour(x, z) {
    const kp = this.kp;
    kp.stuck = 0;
    let path = this.nav.path(kp.x, kp.z, x, z);
    if (!path) {
      const pts = this.route(this.reachableNode(kp.x, kp.z), this.reachableNode(x, z));
      if (!pts) return;
      path = [[kp.x, kp.z], ...pts, [x, z]];
    }
    kp.path = path;
    kp.idx = 1;
    kp.detour = true;
  }

  /** What he sees and hears of everyone this frame, and what he does about it. */
  watch(dt) {
    const kp = this.kp;
    kp.cool = Math.max(0, (kp.cool || 0) - dt);
    const blocked = (ax, az, bx, bz) => sightBlocked(this.world.collision, ax, az, bx, bz, NIGHT.SIGHT_MIN_H, this.bushes.hideable);
    let sure = null, sureOf = 0, look = null, lookSeen = 0, heard = null;
    this.seen ||= new Map();
    this.seen.clear();
    for (const t of this.targets()) {
      // (in a chase too: out of his torch, the one he's after drains like anyone, and he loses them)
      const seen = t.hidden ? 0 : sightOf({ x: kp.x, z: kp.z, torch: kp.torch }, t, blocked);
      this.seen.set(t.id, seen);
      const s = stepSuspicion(this.sus.get(t.id) || 0, seen, dt);
      this.sus.set(t.id, s);
      if (s >= 1 && s >= sureOf) { sure = t; sureOf = s; }
      if (seen > lookSeen) { look = t; lookSeen = seen; }
      if (!heard && !t.hidden && t.speed > 6 && Math.hypot(t.x - kp.x, t.z - kp.z) < NIGHT.HEAR_RUN) heard = t;
    }
    this.suspicion = this.sus.get('me') || 0;
    if (kp.state === 'chase') return;
    if (sure) {
      kp.state = 'chase';
      kp.target = sure.id;
      kp.lx = sure.x; kp.lz = sure.z;
      kp.path = null; // (his rounds wait: after the chase he carries on from wherever it ends)
      kp.detour = false;
      kp.stuck = 0;
      this.say('chase');
      if (sure.id === 'me') sfx.whistle();
      return;
    }
    const t = look || heard;
    if (t && kp.state !== 'lock' && kp.state !== 'walk') {
      // he comes to look where he saw (or heard) someone
      kp.lx = t.x; kp.lz = t.z;
      if (kp.state !== 'investigate') {
        kp.state = 'investigate';
        kp.path = null;
        if (kp.cool <= 0) { this.say(look ? 'spot' : 'heard'); kp.cool = 6; }
      }
    }
  }

  /** Caught another player in the lobby: the server checks it and tells them; he gets on with his rounds. */
  caughtOther(t) {
    this.online?.send({ t: 'kc', id: t.id });
    this.spared = { id: t.id, until: (this.kp.t || 0) + 4 }; // (their game walks them out: a moment to get there)
    this.say('caught');
    this.sus.set(t.id, 0);
    this.kp.state = 'look';
    this.kp.wait = LOOK_TIME * 2;
    this.kp.speed = 0;
  }

  /* ------------------------------------------------------------------ the keeper online */

  /** Host: stream him to the lobby (10 a second, and straight away when what he's doing changes). */
  sendKeeper(dt, now = false) {
    if (!this.online?.active) return;
    this.sendT = (this.sendT || 0) - dt;
    if (this.kp.state !== this.sentState) now = true;
    if (this.sendT > 0 && !now) return;
    this.sendT = 0.1;
    this.sentState = this.kp.state;
    const kp = this.kp, r = (n) => Math.round(n * 100) / 100, me = this.online.myId;
    const msg = { t: 'kp', p: [r(kp.x), r(kp.z)], f: r(kp.facing), h: r(kp.torch || 0), s: Math.max(0, KEEPER_STATES.indexOf(kp.state)), g: this.gateBits() };
    if (this.van.visible) msg.v = [r(this.van.position.x), r(this.van.position.z), r(this.van.rotation.y)];
    if (kp.state === 'chase') msg.c = kp.target === 'me' ? me : kp.target;
    const u = [];
    for (const [id, v] of this.sus) if (v > 0.01 && (id === 'me' || this.online.remotes.has(id))) u.push([id === 'me' ? me : id, r(v)]);
    if (u.length) msg.u = u;
    if (this.lineSeq) msg.l = [this.lineSeq, this.lastLine];
    if (kp.state === 'pray') msg.w = r(kp.pt);
    if (kp.lift > 0.01) msg.y = r(kp.lift); // (climbing a fence)
    this.online.send(msg);
  }

  gateBits() {
    let g = 0;
    this.gates.forEach((q, i) => { if (q.locked) g |= 1 << i; });
    return g;
  }

  /** From the host's game: where the keeper is now (or, on joining, where he was; null: nowhere). */
  onKeeper(m) {
    this.netK = m ? { ...m, at: performance.now() } : null;
  }

  /** The host's game caught us and the server agreed we were next to him. */
  onCaught() {
    if (this.phase === 'night') this.caught();
  }

  /** Not the host: draw him where the host's game says, easing between its updates. */
  followKeeper(dt) {
    const m = this.netK, kp = this.kp;
    if (!m || performance.now() - m.at > 4000 || m.s === 0 || this.keeperDown) {
      if (kp.state !== 'off') this.removeKeeper();
      this.suspicion = 0;
      if (m) this.heardSeq = m.l?.[0];
      return;
    }
    this.setKeeper(keeperFor(this.week));
    const was = kp.state, wasTarget = kp.target, me = this.online?.myId;
    kp.state = KEEPER_STATES[m.s] || 'look';
    kp.target = m.c == null ? null : m.c === me ? 'me' : m.c;
    if (!ON_FOOT.has(was)) { kp.x = m.p[0]; kp.z = m.p[1]; kp.facing = m.f; kp.torch = m.h; }
    // what he said (the first time we hear from him, only what he says from now on)
    if (m.l && m.l[0] !== this.heardSeq) {
      const fresh = this.heardSeq !== undefined && !(LINES[m.l[1]]?.group === 'caught' && performance.now() - (this.caughtAt || 0) < 4000);
      this.heardSeq = m.l[0];
      if (fresh) this.hear(m.l[1]);
    }
    if (kp.state === 'pray') {
      if (was !== 'pray' || Math.abs((kp.pt || 0) - (m.w || 0)) > 1) kp.pt = m.w || 0;
      else kp.pt += dt;
    } else if (was === 'pray') { resetPose(this.keeper); this.mat.visible = false; }
    const k = 1 - Math.exp(-dt * 10), ox = kp.x, oz = kp.z;
    kp.x += (m.p[0] - kp.x) * k;
    kp.z += (m.p[1] - kp.z) * k;
    kp.speed = Math.hypot(kp.x - ox, kp.z - oz) / Math.max(dt, 1e-4);
    kp.facing += angleDiff(m.f, kp.facing) * k;
    kp.torch += angleDiff(m.h, kp.torch) * k;
    kp.lift = (kp.lift || 0) + ((m.y || 0) - (kp.lift || 0)) * k;
    kp.t = (kp.t || 0) + dt;
    this.suspicion = m.u?.find((e) => e[0] === me)?.[1] || 0;
    if (kp.state === 'chase' && kp.target === 'me' && (was !== 'chase' || wasTarget !== 'me')) sfx.whistle();
    // the gates, as he's locked them
    this.gates.forEach((g, i) => {
      const on = !!(m.g & (1 << i));
      if (on === g.locked) return;
      this.lockGate(g, on);
      this.at(g.x, g.z).padlock();
    });
    if (!this.inAtLock && was !== 'off' && this.gates.length && this.gates.every((g) => g.locked)) {
      this.inAtLock = this.inPark(this.player.position.x, this.player.position.z);
    }
    // his van, while it's out (eased between updates, so it doesn't jump as it drives)
    const showVan = !!m.v;
    if (showVan) {
      const [x, z, rot] = m.v, v = this.van.position;
      if (!this.van.visible || Math.hypot(v.x - x, v.z - z) > 25) this.placeVan(x, z, rot);
      else this.placeVan(v.x + (x - v.x) * k, v.z + (z - v.z) * k, this.van.rotation.y + angleDiff(rot, this.van.rotation.y) * k);
    } else for (const c of this.vanColliders) c.disabled = true;
    this.van.visible = showVan;
    this.beacon.visible = Math.floor(kp.t * 3) % 2 === 0;
    const out = ON_FOOT.has(kp.state);
    this.keeper.object.visible = out;
    this.beam.visible = out && kp.state !== 'pray';
    this.keeperCollider.disabled = !out;
    if (out) this.placeKeeper(dt);
  }

  /** The van at (x, z) facing `rot`, with its three colliders along it. */
  placeVan(x, z, rot) {
    this.van.position.set(x, this.world.heightAt(x, z), z);
    this.van.rotation.y = rot;
    this.van.updateMatrixWorld();
    const fx = -Math.sin(rot), fz = -Math.cos(rot);
    this.vanColliders.forEach((c, i) => { c.x = x + fx * (i - 1) * (this.vanL / 3); c.z = z + fz * (i - 1) * (this.vanL / 3); c.disabled = false; });
  }

  /** We've just become the lobby's host at night: carry on from where the last host's keeper was. */
  takeOver() {
    const m = this.netK, kp = this.kp;
    this.sus = new Map();
    if (this.keeperDown) { if (kp.state !== 'off') this.removeKeeper(); return; }
    const st = m && performance.now() - m.at < 4000 ? KEEPER_STATES[m.s] : 'off';
    this.setKeeper(keeperFor(this.week));
    this.planNight();
    if (st === 'off' || st === 'away') { // (gone, or going: nothing to carry on with)
      if (kp.state !== 'off') this.removeKeeper();
      if (this.phase === 'night' && st === 'off' && onShift(this.minutes)) this.arrive();
      return;
    }
    if (st === 'van') { this.arrive(); return; }
    kp.x = m.p[0]; kp.z = m.p[1]; kp.facing = m.f; kp.torch = m.h; kp.t = 0;
    kp.prayed = st !== 'pray' && this.gates.every((g) => g.locked) && !kp.toPray;
    this.keeper.object.visible = true;
    this.beam.visible = true;
    this.keeperCollider.disabled = false;
    if (st === 'pray') { kp.state = 'pray'; kp.pt = m.w || 0; kp.toPray = true; return; }
    if (st === 'leave' || this.phase === 'day') { kp.state = 'patrol'; this.leave(); return; }
    const next = this.nextGate();
    if (next >= 0) { kp.gate = next; this.walkTo(...this.gates[next].inside, 'walk'); } else { kp.state = 'look'; kp.wait = LOOK_TIME; }
  }

  /**
   * Drives the van `dt` along a route (driveIn / driveOut) at town speed, braking to a stop at the
   * end, turning smoothly with the road. True once it's there.
   */
  drive(dt, { pts, cum }) {
    const kp = this.kp, total = cum.at(-1);
    kp.s = Math.min(total, (kp.s || 0) + vanSpeed(total - (kp.s || 0)) * dt);
    const p = pointAlong(pts, cum, kp.s), q = pointAlong(pts, cum, kp.s + 4);
    const want = q.x !== p.x || q.z !== p.z ? facingTo(p.x, p.z, q.x, q.z) : facingTo(0, 0, p.dx, p.dz);
    const first = !this.van.visible || kp.s < 0.5;
    this.van.visible = true;
    this.placeVan(p.x, p.z, first ? want : this.van.rotation.y + angleDiff(want, this.van.rotation.y) * Math.min(1, dt * 4));
    this.beacon.visible = Math.floor(kp.t * 3) % 2 === 0;
    return kp.s >= total - 0.01;
  }

  updateVan(dt) {
    const kp = this.kp, E = this.vanSpot;
    if (!this.drive(dt, this.driveIn)) { kp.parked = kp.t; return; }
    this.placeVan(E.x, E.z, this.van.rotation.y + angleDiff(E.facing, this.van.rotation.y) * Math.min(1, dt * 4));
    if (kp.t - kp.parked < 1.2) return;
    // out he gets, on the pavement side, and off to the first gate
    const x = this.van.position.x, z = this.van.position.z, fx = -Math.sin(E.facing), fz = -Math.cos(E.facing);
    const lx = -fz, lz = fx; // (left of the van)
    const f = this.world.collision.findFreeSpot(x - lx * 1.8, z - lz * 1.8, 0.4);
    kp.x = f.x; kp.z = f.z;
    kp.facing = E.facing;
    this.keeper.object.visible = true;
    this.keeperCollider.disabled = false;
    this.beam.visible = true;
    this.at(x, z).door();
    this.say('arrive');
    // to tonight's start gate (left open till last), in through it, then off to the nearest of the others
    const g = this.gates[this.startGate];
    if (g) {
      kp.gate = this.startGate;
      this.walkTo(...g.outside, 'walk');
      kp.path.push([g.x, g.z], g.inside);
      kp.entering = true;
    } else this.patrol();
    this.placeKeeper(0);
  }

  placeKeeper(dt) {
    const kp = this.kp, o = this.keeper.object;
    // up and over a fence he's climbing: highest right on it (online, the host's game says how high: kp y)
    let lift = this.authority ? 0 : kp.lift || 0;
    if (this.authority && kp.climb?.length && ON_FOOT.has(kp.state)) {
      for (const q of kp.climb) {
        const dx = q.bx - q.ax, dz = q.bz - q.az, l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((kp.x - q.ax) * dx + (kp.z - q.az) * dz) / l2));
        lift = Math.max(lift, (q.h || 1.5) * 0.7 * Math.max(0, 1 - Math.hypot(kp.x - q.ax - dx * t, kp.z - q.az - dz * t) / 1.2));
      }
    }
    if (this.authority) kp.lift = lift;
    o.position.set(kp.x, this.world.heightAt(kp.x, kp.z) + lift, kp.z);
    this.keeperCollider.x = kp.x;
    this.keeperCollider.z = kp.z;
    this.keeper.update(dt, { speed: kp.speed, camera: this.camera, facing: kp.facing });
    this.beacon.visible = Math.floor((kp.t || 0) * 3) % 2 === 0;
    if (kp.state === 'pray') {
      // at his prayers on the mat (src/characters/poses.js 'Pray', timed by prayerAt)
      const now = prayerAt(kp.pt || 0);
      applyPose(this.keeper, 'Pray', { prayer: now.pose, facing: kp.facing });
      this.mat.visible = now.mat > 0.02;
      this.mat.scale.set(1, 1, Math.max(0.05, now.mat));
    }
    this.footsteps(dt);
    // the torch in his right hand, pointing where he's looking, a little down
    const rx = -Math.cos(kp.facing), rz = Math.sin(kp.facing); // his right
    const hx = kp.x + rx * 0.28 - Math.sin(kp.facing) * 0.25, hz = kp.z + rz * 0.28 - Math.cos(kp.facing) * 0.25;
    const hy = o.position.y + 1.15;
    this.beam.position.set(hx, hy, hz);
    this.beam.rotation.set(-0.12, kp.torch, 0);
    this.spot.position.set(hx, hy, hz);
    this.spot.target.position.set(hx - Math.sin(kp.torch) * 10, hy - 1.25, hz - Math.cos(kp.torch) * 10);
    this.spot.target.updateMatrixWorld();
  }

  /** His footsteps (on grass or paths) and, now and then, his keys, heard near him. */
  footsteps(dt) {
    const kp = this.kp, p = this.player.position;
    if (kp.state === 'pray' || kp.speed < 0.3 || Math.hypot(p.x - kp.x, p.z - kp.z) > 42) { kp.stride = 0; return; }
    const run = kp.speed > 4;
    kp.stride = (kp.stride || 0) + kp.speed * dt;
    if (kp.stride < STEP * (run ? 1.9 : 1)) return;
    kp.stride = 0;
    kp.steps = (kp.steps || 0) + 1;
    const road = this.world.roadIndex.nearest(kp.x, kp.z, 1.2);
    const s = this.at(kp.x, kp.z, 40);
    s.step(road || !this.inPark(kp.x, kp.z) ? 'hard' : 'grass', run ? 0.85 : 0.5);
    if (kp.steps % (run ? 3 : 5) === 0) s.keys(run ? 0.5 : 0.25); // (a bunch on his belt)
  }

  /** He's caught you: a showdown (or, with no fighting, he walks you out). */
  caught() {
    if (this.showdown.active || this.player.health?.down) return; // (knocked out already: src/main.js knockOut)
    this.caughtAt = performance.now();
    if (this.authority) this.say('caught');
    else this.hear(LINE_IDS.caught[0], true); // (said to us: the host's game sends it to everyone else)
    this.caughtTonight = true;
    this.suspicion = 0;
    this.inBush = null;
    if (this.brawl && !this.hold) { this.showdown.start(); return; }
    this.hud.toast('The park keeper walked you out of the park. It\'s open again in the morning.', 4500);
    sfx.pointLost();
    this.walkOut();
  }

  /**
   * He's beaten (a showdown: yours, mine = true, or, online, someone else's: by = their name): he's
   * out for the night, and the gates open, for everyone, till he's back tomorrow night.
   */
  beatKeeper(mine = false, by = null) {
    if (this.keeperDown) return;
    this.keeperDown = true;
    if (this.phase === 'night') this.shiftDone = true;
    for (const g of this.gates) if (g.locked) { this.lockGate(g, false); this.at(g.x, g.z, 30).padlock(); }
    if (this.kp.state !== 'off') this.removeKeeper(); // (the host's game tells the lobby he's gone)
    this.suspicion = 0;
    if (mine) this.profile?.add('keeperBeaten');
    else if (by) this.hud.toast(`${by} knocked ${this.keeperName.split(' ')[0]} out! He's gone home: the park's open tonight.`, 5000);
  }

  /** Online, a showdown in someone's game (the server's sd: { a, id, won }). */
  onShowdown(m) {
    const kp = this.kp, name = this.online?.remotes.get(m.id)?.name || 'Someone';
    if (m.a === 'start') {
      // the host's game holds him there, squaring up to them, till it's over
      if (this.authority && kp.state !== 'off' && !this.keeperDown) { kp.state = 'fight'; kp.target = m.id; kp.fightUntil = (kp.t || 0) + 150; }
    } else if (m.a === 'end') {
      if (m.won) this.beatKeeper(false, name);
      else if (this.authority && kp.state === 'fight' && kp.target === m.id) {
        kp.state = 'look';
        kp.wait = LOOK_TIME * 2;
        this.sus.set(m.id, 0);
        this.spared = { id: m.id, until: (kp.t || 0) + 4 }; // (their game puts them outside the park)
      }
    }
  }

  /** Out through the nearest gate that leads out of the park (lost the showdown); he stays inside. */
  walkOut(text = null) {
    const p = this.player.position;
    if (text) this.hud.toast(text, 5000);
    // out through the nearest gate that leads out of the park
    const exits = this.gates.filter((q) => q.exit);
    let g = exits[0] || this.gates[0];
    for (const q of exits) if (Math.hypot(q.x - p.x, q.z - p.z) < Math.hypot(g.x - p.x, g.z - p.z)) g = q;
    if (g) {
      const f = this.world.collision.findFreeSpot(...g.outside, 0.5);
      this.player.teleport(f.x, f.z, facingTo(g.x, g.z, f.x, f.z));
      this.follow?.reset?.(this.player);
      this.online?.travelled(); // (so the lobby sees you at the gate)
      if (this.authority) {
        // he stays on his side of the gate, then gets back to his rounds
        const k = this.kp, i = this.world.collision.findFreeSpot(...g.inside, 0.5);
        k.x = i.x; k.z = i.z;
        k.facing = facingTo(i.x, i.z, g.x, g.z);
      }
    }
    this.suspicion = 0;
    this.inBush = null;
    if (!this.authority) return; // (the host's game runs him)
    this.sus.set('me', 0);
    this.kp.state = 'look';
    this.kp.wait = LOOK_TIME * 2;
    this.placeKeeper(0);
  }
}
