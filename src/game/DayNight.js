import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Character } from '../characters/Character.js';
import { Network } from './life/network.js';
import { carModel } from '../world/estate.js';
import { pointInRing } from '../world/osm.js';
import { sfx } from './sfx.js';
import {
  CLOCK, NIGHT, sunAtClock, darknessAt, formatClock, minutesUntil, facingTo, angleDiff, sightOf, stepSuspicion, sightBlocked, nearestNode, route,
} from './dayNightRules.js';
import { clockNow, KEEPER_STATES } from '../../shared/protocol.js';

/**
 * Day and night. The park's clock always runs: an hour goes by every 10 real minutes, starting at
 * 5 pm when you arrive, and the sun, sky and light follow the real sun over Widnes on a late-spring
 * day (sunset about 9 pm, dark by 10, light again about 5 am). K, or the button, waits till dark
 * (or, at night, till morning).
 *
 * As it gets dark the people in the park head home (each goes once you aren't looking; Lano goes
 * too). Once it's dark the park keeper's van pulls up by an entrance, and he walks the footpaths
 * to each park gate and locks it. Then he searches the park with a torch all night. If his torch
 * finds you he comes to look; if he gets a good look he chases you, and if he catches you he walks
 * you out of the park. Hide behind walls, hedges and tree trunks, keep out of the beam, and don't
 * sprint near him: he hears it. Be in the park when it's locked and still there, uncaught, when
 * he unlocks in the morning, and you've beaten him.
 *
 * The rules (clock, sun, what the torch sees, suspicion, path finding) are in dayNightRules.js,
 * tested by npm test. Inside a shop Interiors.js owns the light.
 *
 * Online: a lobby has one clock, the server's (it starts from the creator's time; only the host
 * can wait, which moves it for everyone). The keeper is run by the host's game, like the cage
 * ball: he hunts everyone in the lobby and the host streams him (kp, 10 a second); the others
 * draw him from that. A catch is checked by the server and sent to whoever was caught (kc). If
 * the host leaves, the next host's game takes him over from where he was.
 *
 * Address bar: ?time=21:00 starts the clock there; ?clock=off keeps the park as it was built
 * (late afternoon, no keeper); automated browsers get that by default so benchmarks stay
 * comparable (?clock=on runs it for them).
 */

export const KEEPER = {
  id: 'keeper', name: 'Park keeper', style: 'cartoon', height: 1.8, color: '#2f4b33',
  look: {
    skin: '#e2b08f', eyes: '#5a6670', brows: '#77716a',
    hair: { style: 'short', color: '#8f8a84' },
    glasses: null,
    outfit: { top: 'shirt', shirt: '#2f4b33', trousers: '#24272c', shoes: '#141416' },
  },
};

const PARK_NAMES = new Set(['Crow Wood Park', 'The Bongs']);
const GATE_GREEN = '#1f3b2c';
const VAN_DRIVE = 9; // s for the van to pull up
const VAN_RUN_IN = 40; // m it drives along the road
const LOCK_TIME = 2.4; // s at each gate
const LOOK_TIME = 2.6; // s looking round at the end of each leg of his rounds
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
  caught: 'Right, out you go. The park\'s shut till morning.',
};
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

export class DayNight {
  constructor({ scene, world, config, projection, player, camera, follow, hud, life, npcs = [], play, football, online, interiors, vehicles, atmosphere, profile }) {
    Object.assign(this, { scene, world, config, projection, player, camera, follow, hud, life, npcs, play, football, online, interiors, vehicles, atmosphere, profile });
    this.phase = 'day'; // 'night' from the keeper's arrival to his unlocking in the morning
    this.dark = 0;
    this.wasInside = false;
    const q = new URLSearchParams(location.search);
    const asked = q.get('clock');
    this.running = asked === 'on' || (asked !== 'off' && !navigator.webdriver);
    const at = /^(\d{1,2})(?::(\d{2}))?$/.exec(q.get('time') || '');
    this.minutes = at ? ((+at[1] * 60 + +(at[2] || 0)) % 1440) : CLOCK.START;
    this.lightDir = new THREE.Vector3();
    this.group = new THREE.Group();
    this.group.name = 'day-night';
    scene.add(this.group);
    this.saveDayLight();

    // the park: where people are sent home from, and where the keeper searches
    const areas = world.features.areas.filter((a) => a.tags?.leisure === 'park' && PARK_NAMES.has(a.name));
    this.parkRings = (areas.length ? areas : world.features.areas.filter((a) => a.name === config.name)).map((a) => a.rings[0]);
    const all = this.parkRings.flat();
    const bounds = all.length ? {
      minX: Math.min(...all.map((p) => p[0])), maxX: Math.max(...all.map((p) => p[0])),
      minZ: Math.min(...all.map((p) => p[1])), maxZ: Math.max(...all.map((p) => p[1])),
    } : null;
    // the footpaths (and pavements) he walks: the same ways the walkers use (src/game/life)
    this.net = new Network(world.features.roads, {
      include: (r) => r.highway !== 'trunk' && r.highway !== 'trunk_link' && r.highway !== 'motorway' && r.highway !== 'steps' && !r.bridge,
      bounds, margin: 140, oneway: false,
    });
    this.parkNodes = [...this.net.nodes.values()].filter((n) => n.out.length && this.inPark(n.x, n.z));

    this.buildGates();
    this.buildVan();
    this.buildTorch();
    this.buildHud();
  }

  /** The keeper himself (a modelled cartoon person, no model file to download). */
  async init() {
    this.keeper = await Character.create(KEEPER);
    this.keeper.object.name = 'night-keeper';
    this.group.add(this.keeper.object);
    this.kp = { x: 0, z: 0, facing: 0, torch: 0, speed: 0, state: 'off', path: null, idx: 0, wait: 0, stuck: 0, gate: 0, target: null };
    this.sus = new Map(); // how sure he is he's seen each player: 'me', or a lobby id
    this.keeperCollider = this.world.collision.addDynamicCircle(0, 0, 0.35, { kind: 'person' });
    this.keeperCollider.disabled = true;
    // placed at the van's stop and left visible, so warmUp compiles its shaders now; hidden on the first update
    this.keeper.object.position.set(this.vanSpot.x + 2, 0, this.vanSpot.z);
  }

  get active() { return this.phase !== 'day'; }

  inPark(x, z) {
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
  buildGates() {
    this.gates = [];
    const col = this.world.collision;
    const mat = new THREE.MeshStandardMaterial({ color: GATE_GREEN, roughness: 0.55, metalness: 0.3 });
    const lockMat = new THREE.MeshStandardMaterial({ color: '#3a3b3d', roughness: 0.35, metalness: 0.7 });
    for (const e of this.config.extras || []) {
      if (e.type !== 'park_gate' || e.lat === undefined) continue;
      const p = this.projection.toLocal(e.lat, e.lon);
      const rot = ((e.rotation || 0) * Math.PI) / 180, half = (e.width || 3.2) / 2;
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
      g.add(leaves, lock);
      g.position.set(p.x, this.world.heightAt(p.x, p.z), p.z);
      g.rotation.y = rot;
      for (const m of [leaves, lock]) { m.castShadow = true; m.receiveShadow = true; }
      this.group.add(g);
      const [ax, az] = at(-half, 0), [bx, bz] = at(half, 0);
      const seg = col.addSegment(ax, az, bx, bz, { h: 1.85, vault: false });
      seg.off = true;
      // which side is the park: the keeper locks up from inside; you're put out on the other side
      const front = at(0, 2.6), back = at(0, -2.6);
      const frontIn = this.inPark(...front) && !this.inPark(...back);
      const inside = frontIn ? front : back, outside = frontIn ? back : front;
      // (a gate between two parts of the park, like the one into The Bongs, isn't a way out)
      this.gates.push({ group: g, seg, x: p.x, z: p.z, inside, outside, exit: !this.inPark(...outside), locked: false });
    }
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
    for (const s of [-1, 1]) {
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.03), lamp);
      h.position.set(s * (m.W / 2 - 0.3), 0.72, -m.L / 2 - 0.01);
      this.van.add(h);
    }
    this.beacon = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.2), new THREE.MeshBasicMaterial({ color: '#ffa31a' }));
    this.beacon.position.set(0, 2.14, -m.L / 2 + 0.7);
    this.van.add(this.beacon);
    this.vanL = m.L;
    this.group.add(this.van);
    this.vanColliders = [-1, 0, 1].map(() => this.world.collision.addDynamicCircle(0, 0, 1.0, { kind: 'car' }));
    for (const c of this.vanColliders) c.disabled = true;

    // where it stops: on the road nearest the first gate, on the left (UK) side, after driving along it
    const g = this.gates[0];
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
    this.vanSpot = { x: best.x + lx * off, z: best.z + lz * off, facing: facingTo(0, 0, best.ux, best.uz) };
    this.vanStart = { x: this.vanSpot.x - best.ux * VAN_RUN_IN, z: this.vanSpot.z - best.uz * VAN_RUN_IN };
    this.van.position.set(this.vanSpot.x, this.world.heightAt(this.vanSpot.x, this.vanSpot.z), this.vanSpot.z);
    this.van.rotation.y = this.vanSpot.facing;
  }

  /**
   * The torch: a spotlight that stays in the scene all the time (dark by day) so adding it never
   * recompiles every material mid-game, and a faint beam you can see him sweeping.
   */
  buildTorch() {
    this.spot = new THREE.SpotLight('#fff1d0', 0, NIGHT.TORCH_RANGE + 6, NIGHT.TORCH_HALF_ANGLE + 0.06, 0.55, 1);
    this.spot.name = 'night-torch';
    this.scene.add(this.spot, this.spot.target);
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

  /** K / the button: wait till dark (by day) or till morning (at night). */
  wait() {
    if (!this.running) { this.hud.toast('The clock is off (?clock=off).'); return; }
    if (!this.authority) { this.hud.toast('In a lobby, only the host can make time pass (K).', 3500); return; }
    if (this.phase === 'night' || this.dark > 0.5) {
      const m = minutesUntil(this.minutes, (k) => k <= CLOCK.OPEN_DARK);
      if (m > 0) this.setTime((this.minutes + m) % 1440);
      this.waited = true; // (waiting doesn't count as hiding all night)
      this.hud.toast(`You waited till morning. ${formatClock(this.minutes)}`);
      return;
    }
    // to a little before the keeper comes, so you see the light go
    const m = minutesUntil(this.minutes, (k) => k >= CLOCK.CLOSE_DARK);
    if (m > 40) this.setTime((this.minutes + m - 35) % 1440);
    this.hud.toast(m > 40 ? `You waited till dusk. ${formatClock(this.minutes)}: the park keeper locks up when it's dark.` : 'It\'s nearly dark already.', 4500);
  }

  /** Moves the clock (waiting); in a lobby the host's wait moves it for everyone. */
  setTime(m) {
    this.minutes = m;
    if (this.online?.active) {
      this.lobby = { m, at: performance.now() };
      this.online.send({ t: 'clk', m: Math.round(m * 100) / 100 });
    }
  }

  /** The lobby's clock: on joining (moved false), or the host waited (true). Ours follows it. */
  onLobbyClock(m, moved = false) {
    if (!Number.isFinite(m)) return;
    this.lobby = { m, at: performance.now() };
    this.minutes = m;
    if (moved) this.waited = true; // (a night someone waited through doesn't count)
    else if (darknessAt(sunAtClock(m).elevation) >= CLOCK.CLOSE_DARK) this.lateJoin = true; // (nor one you joined halfway)
  }

  /** Our game runs the keeper: always on your own; in a lobby, the host's game does. */
  get authority() {
    return !this.online?.active || this.online.hostId === this.online.myId;
  }

  /** Dark enough: the park keeper comes to lock up. */
  nightfall() {
    this.phase = 'night';
    this.caughtTonight = false;
    this.waited = false;
    this.inAtLock = false;
    this.sus = new Map();
    this.wasAuthority = this.authority;
    if (this.wasAuthority) this.arrive(); // (otherwise he comes from the host's game: onKeeper)
  }

  /** Light enough: he unlocks the gates and goes. Still in the park, never caught: you beat him. */
  daybreak() {
    const p = this.player.position;
    const beat = this.inAtLock && !this.caughtTonight && !this.waited && !this.lateJoin && this.inPark(p.x, p.z);
    this.phase = 'day';
    this.lateJoin = false;
    this.netK = null;
    this.removeKeeper();
    for (const g of this.gates) this.lockGate(g, false);
    if (beat) {
      this.hud.banner('Morning!', 'You hid from the park keeper all night.', '', 4500);
      sfx.win();
      this.profile?.add('nightsSurvived');
    } else if (this.inAtLock || this.inPark(p.x, p.z)) {
      this.hud.toast('Morning. The park keeper has unlocked the gates.');
    }
  }

  lockGate(g, on) {
    g.locked = on;
    g.group.visible = on;
    g.seg.off = !on;
  }

  removeKeeper() {
    if (!this.keeper) return;
    this.kp.state = 'off';
    this.keeper.object.visible = false;
    this.keeperCollider.disabled = true;
    this.van.visible = false;
    for (const c of this.vanColliders) c.disabled = true;
    this.beam.visible = false;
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
    if (this.online?.active && this.lobby) this.minutes = clockNow(this.lobby, performance.now()); // (the lobby's clock)
    else {
      this.lobby = null;
      this.minutes = (this.minutes + (dt * CLOCK.SPEED) / 60) % 1440;
    }
    this.sun = sunAtClock(this.minutes);
    this.dark = darknessAt(this.sun.elevation);
    if (this.phase === 'day' && this.dark >= CLOCK.CLOSE_DARK) this.nightfall();
    else if (this.phase === 'night' && this.dark <= CLOCK.OPEN_DARK) this.daybreak();
    this.peopleCome();
    if (this.phase === 'night') {
      const auth = this.authority;
      if (auth && !this.wasAuthority) this.takeOver(); // (the host left: our game runs him now)
      else if (!auth && this.wasAuthority) { this.removeKeeper(); this.sus = new Map(); } // (joined a lobby: its keeper now)
      this.wasAuthority = auth;
      if (auth) { this.updateKeeper(dt); this.sendKeeper(dt); } else this.followKeeper(dt);
    }
    this.updateLight();
    this.updateHud();
  }

  /**
   * People go home as it gets dark (each walker once you aren't looking at them; Lano once it's
   * dark) and come back in the morning.
   */
  peopleCome() {
    if (this.life) this.life.closed = this.phase === 'night' || this.dark >= 0.45;
    const away = this.dark >= 0.75 || (this.phase === 'night' && this.dark > 0.3);
    if (away === !!this.lanoAway) return;
    for (const n of this.npcs) {
      if (away && (!n.object.visible || n.controlled)) continue;
      if (away && this.play?.buddy?.following) this.play.toggleBuddy();
      n.object.visible = !away;
      n.collider.disabled = away;
      if (!away) n.goHome?.();
    }
    this.lanoAway = away;
  }

  updateLight() {
    const inside = !!this.interiors?.inside;
    const k = this.dark;
    const torchOn = !inside && this.kp && this.kp.state !== 'off' && this.kp.state !== 'van';
    this.spot.intensity = torchOn ? TORCH_POWER * smooth((k - 0.3) / 0.5) : 0;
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
    if (!this.hudShown) { this.hudEl.classList.add('show'); this.hudShown = true; }
    const night = this.phase === 'night', st = this.kp?.state;
    let what = '';
    if (night) {
      what = st === 'van' || st === 'walk' || st === 'lock' ? 'The keeper is locking the gates. Hide!'
        : st === 'chase' ? (this.chasingMe() ? 'He\'s seen you! Run!' : 'He\'s chasing someone!')
          : st === 'investigate' ? 'He\'s coming to look…' : 'Keep out of the torch till morning';
    } else if (this.dark > 0.15 && this.minutes > 720) what = 'The park is locked at dark';
    const icon = this.dark > 0.5 ? '☾' : '☀';
    const time = formatClock(this.minutes);
    if (time !== this.shownTime) { this.$clock.textContent = time; this.shownTime = time; }
    if (what !== this.shownWhat) { this.$what.textContent = what; this.shownWhat = what; }
    if (icon !== this.shownIcon) {
      this.$icon.textContent = icon;
      this.shownIcon = icon;
      if (this.$btn) this.$btn.textContent = icon === '☾' ? '☀ Wait till morning' : '☾ Wait till dark';
    }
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
    kp.state = 'van';
    kp.t = 0;
    kp.gate = 0;
    this.suspicion = 0;
    this.sus = new Map();
    this.van.visible = true;
    this.keeper.object.visible = false;
    this.hud.toast('A van\'s pulled up. The park keeper is here to lock up. Hide!', 5000);
  }

  say(line) {
    this.hud.say(KEEPER.name, line, 3200);
  }

  /** Walk along the footpaths to (x, z): the route from the nearest path, then straight there. */
  walkTo(x, z, state) {
    const kp = this.kp;
    const a = nearestNode(this.net, kp.x, kp.z), b = nearestNode(this.net, x, z);
    const pts = route(a, b) || [];
    kp.path = [[kp.x, kp.z], ...pts, [x, z]];
    kp.idx = 1;
    kp.stuck = 0;
    kp.state = state;
  }

  /** Next leg of his rounds: somewhere else in the park, not right where he is. */
  patrol() {
    const kp = this.kp, nodes = this.parkNodes;
    // a chase can pull him away mid lock-up: he goes back and finishes the gates first
    const next = this.gates.findIndex((g) => !g.locked);
    if (next >= 0) { kp.gate = next; this.walkTo(...this.gates[next].inside, 'walk'); return; }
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
    if (this.moveToward(dt, tx, tz, speed) < 0.5) {
      kp.idx++;
      kp.stuck = 0;
    }
    return kp.idx >= kp.path.length;
  }

  /** Moves him toward (tx, tz) round walls; returns how far is left. Stuck for a while: skips on. */
  moveToward(dt, tx, tz, speed) {
    const kp = this.kp, col = this.world.collision;
    const dx = tx - kp.x, dz = tz - kp.z, d = Math.hypot(dx, dz);
    if (d < 0.05) { kp.speed = 0; return d; }
    const step = Math.min(d, speed * dt);
    this.keeperCollider.disabled = true;
    const r = col.resolve(kp.x + (dx / d) * step, kp.z + (dz / d) * step, 0.35);
    const moved = Math.hypot(r.x - kp.x, r.z - kp.z);
    kp.x = r.x; kp.z = r.z;
    kp.speed = moved / Math.max(dt, 1e-4);
    kp.facing += angleDiff(facingTo(0, 0, dx, dz), kp.facing) * Math.min(1, dt * 8);
    kp.stuck = moved < step * 0.25 ? kp.stuck + dt : 0;
    if (kp.stuck > 1.6 && kp.path && kp.idx < kp.path.length) {
      // wedged on a fence corner: let him through to the next point (as if he'd gone round); on
      // his rounds, if that's far off, he gives up on this walk and picks another instead
      const [nx, nz] = kp.path[kp.idx];
      if (kp.state === 'patrol' && Math.hypot(nx - kp.x, nz - kp.z) > 20) kp.idx = kp.path.length;
      else {
        const f = col.findFreeSpot(nx, nz, 0.4);
        kp.x = f.x; kp.z = f.z;
      }
      kp.stuck = 0;
    }
    return Math.hypot(tx - kp.x, tz - kp.z);
  }

  /**
   * Everyone he might find: you ('me'), and in a lobby the other players by id. He only minds
   * people in the park: anyone outside it, in a car or inside a shop is none of his business.
   */
  targets() {
    const out = (this._targets ||= []);
    out.length = 0;
    const me = this.player.position;
    out.push({ id: 'me', x: me.x, z: me.z, speed: this.player.speed || 0, hidden: !!this.interiors?.inside || !!this.vehicles?.active || !this.inPark(me.x, me.z) });
    if (this.online?.active) {
      for (const r of this.online.remotes.values()) {
        if (r.away || !r.ready) continue;
        const q = r.object.position;
        out.push({ id: r.id, x: q.x, z: q.z, speed: r.speed || 0, hidden: !!r.space || r.carId != null || !this.inPark(q.x, q.z) });
      }
    }
    return out;
  }

  updateKeeper(dt) {
    const kp = this.kp;
    kp.t = (kp.t || 0) + dt;
    if (kp.state === 'van') return this.updateVan(dt);
    const p = this.player.position, d = Math.hypot(p.x - kp.x, p.z - kp.z);
    const sweep = Math.sin(kp.t * 1.4);

    if (kp.state === 'walk' || kp.state === 'patrol') {
      kp.torch = kp.facing + sweep * (kp.state === 'walk' ? 0.25 : 0.5);
      if (this.walkPath(dt, kp.state === 'walk' ? NIGHT.BRISK : NIGHT.WALK)) {
        if (kp.state === 'walk') { kp.state = 'lock'; kp.wait = LOCK_TIME; } else { kp.state = 'look'; kp.wait = LOOK_TIME; }
      }
    } else if (kp.state === 'lock') {
      const g = this.gates[kp.gate];
      kp.speed = 0;
      kp.facing += angleDiff(facingTo(kp.x, kp.z, g.x, g.z), kp.facing) * Math.min(1, dt * 6);
      kp.torch = kp.facing;
      kp.wait -= dt;
      if (kp.wait <= 0) {
        this.lockGate(g, true);
        sfx.clank();
        setTimeout(() => sfx.clank(), 160);
        if (d < 40) this.say(pick(SAY.locked));
        kp.gate++;
        if (kp.gate < this.gates.length) this.walkTo(...this.gates[kp.gate].inside, 'walk');
        else {
          // all locked: whoever's still in the park is in for the night
          this.inAtLock = this.inPark(p.x, p.z);
          this.patrol();
        }
      }
    } else if (kp.state === 'look') {
      kp.speed = 0;
      kp.torch = kp.facing + Math.sin(kp.t * 1.1) * 1.1;
      kp.wait -= dt;
      if (kp.wait <= 0) this.patrol();
    } else if (kp.state === 'investigate') {
      kp.torch = kp.facing + sweep * 0.3;
      if (this.moveToward(dt, kp.lx, kp.lz, NIGHT.WALK * 1.4) < 0.8) { kp.state = 'look'; kp.wait = LOOK_TIME * 1.5; }
    } else if (kp.state === 'chase') {
      const t = this.targets().find((q) => q.id === kp.target);
      const dt2 = t ? Math.hypot(t.x - kp.x, t.z - kp.z) : Infinity;
      const canSee = !!t && !t.hidden && dt2 < NIGHT.TORCH_RANGE + 6 && !sightBlocked(this.world.collision, kp.x, kp.z, t.x, t.z);
      if (canSee) { kp.lx = t.x; kp.lz = t.z; kp.lost = 0; } else kp.lost += dt;
      this.moveToward(dt, kp.lx, kp.lz, NIGHT.RUN);
      kp.torch = kp.facing;
      if (canSee && dt2 < NIGHT.CATCH) {
        if (t.id === 'me') return this.caught();
        this.caughtOther(t);
      } else if (kp.lost > NIGHT.LOSE_AFTER) {
        kp.state = 'look';
        kp.wait = LOOK_TIME;
        this.sus.set(kp.target, 0.5);
        this.say(pick(SAY.lost));
      }
    }
    this.watch(dt);
    this.placeKeeper(dt);
  }

  /** What he sees and hears of everyone this frame, and what he does about it. */
  watch(dt) {
    const kp = this.kp;
    kp.cool = Math.max(0, (kp.cool || 0) - dt);
    const blocked = (ax, az, bx, bz) => sightBlocked(this.world.collision, ax, az, bx, bz);
    let sure = null, sureOf = 0, look = null, lookSeen = 0, heard = null;
    for (const t of this.targets()) {
      const seen = t.hidden ? 0 : sightOf({ x: kp.x, z: kp.z, torch: kp.torch }, t, blocked);
      const s = kp.state === 'chase' && kp.target === t.id ? 1 : stepSuspicion(this.sus.get(t.id) || 0, seen, dt);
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
      kp.lx = sure.x; kp.lz = sure.z; kp.lost = 0;
      if (sure.id === 'me' || Math.hypot(this.player.position.x - kp.x, this.player.position.z - kp.z) < 40) { this.say(pick(SAY.chase)); sfx.whistle(); }
      return;
    }
    const t = look || heard;
    if (t && kp.state !== 'lock' && kp.state !== 'walk') {
      // he comes to look where he saw (or heard) someone
      kp.lx = t.x; kp.lz = t.z;
      if (kp.state !== 'investigate') {
        kp.state = 'investigate';
        kp.path = null;
        if (kp.cool <= 0) { this.say(pick(look ? SAY.spot : SAY.heard)); kp.cool = 6; }
      }
    }
  }

  /** Caught another player in the lobby: the server checks it and tells them; he gets on with his rounds. */
  caughtOther(t) {
    this.online?.send({ t: 'kc', id: t.id });
    this.sus.set(t.id, 0);
    this.kp.state = 'look';
    this.kp.wait = LOOK_TIME * 2;
    this.kp.speed = 0;
  }

  /* ------------------------------------------------------------------ the keeper online */

  /** Host: stream him to the lobby (10 a second). */
  sendKeeper(dt) {
    if (!this.online?.active) return;
    this.sendT = (this.sendT || 0) - dt;
    if (this.sendT > 0) return;
    this.sendT = 0.1;
    const kp = this.kp, r = (n) => Math.round(n * 100) / 100, me = this.online.myId;
    const msg = { t: 'kp', p: [r(kp.x), r(kp.z)], f: r(kp.facing), h: r(kp.torch || 0), s: Math.max(0, KEEPER_STATES.indexOf(kp.state)), g: this.gateBits() };
    if (this.van.visible) msg.v = [r(this.van.position.x), r(this.van.position.z), r(this.van.rotation.y)];
    if (kp.state === 'chase') msg.c = kp.target === 'me' ? me : kp.target;
    const u = [];
    for (const [id, v] of this.sus) if (v > 0.01 && (id === 'me' || this.online.remotes.has(id))) u.push([id === 'me' ? me : id, r(v)]);
    if (u.length) msg.u = u;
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
    if (!m || performance.now() - m.at > 4000) {
      if (kp.state !== 'off') this.removeKeeper();
      this.suspicion = 0;
      return;
    }
    const was = kp.state, wasTarget = kp.target, me = this.online?.myId;
    kp.state = KEEPER_STATES[m.s] || 'look';
    kp.target = m.c == null ? null : m.c === me ? 'me' : m.c;
    if (was === 'off' || was === 'van') { kp.x = m.p[0]; kp.z = m.p[1]; kp.facing = m.f; kp.torch = m.h; }
    const k = 1 - Math.exp(-dt * 10), ox = kp.x, oz = kp.z;
    kp.x += (m.p[0] - kp.x) * k;
    kp.z += (m.p[1] - kp.z) * k;
    kp.speed = Math.hypot(kp.x - ox, kp.z - oz) / Math.max(dt, 1e-4);
    kp.facing += angleDiff(m.f, kp.facing) * k;
    kp.torch += angleDiff(m.h, kp.torch) * k;
    kp.t = (kp.t || 0) + dt;
    this.suspicion = m.u?.find((e) => e[0] === me)?.[1] || 0;
    if (kp.state === 'chase' && kp.target === 'me' && (was !== 'chase' || wasTarget !== 'me')) { this.say(pick(SAY.chase)); sfx.whistle(); }
    if (was === 'van' && kp.state !== 'van' && Math.hypot(this.player.position.x - kp.x, this.player.position.z - kp.z) < 60) this.say(pick(SAY.arrive));
    // the gates, as he's locked them
    this.gates.forEach((g, i) => {
      const on = !!(m.g & (1 << i));
      if (on === g.locked) return;
      this.lockGate(g, on);
      if (on) sfx.clank();
    });
    if (!this.inAtLock && was !== 'off' && this.gates.length && this.gates.every((g) => g.locked)) {
      this.inAtLock = this.inPark(this.player.position.x, this.player.position.z);
    }
    // his van, while it's out
    this.van.visible = !!m.v;
    if (m.v) {
      const [x, z, rot] = m.v;
      this.van.position.set(x, this.world.heightAt(x, z), z);
      this.van.rotation.y = rot;
      this.van.updateMatrixWorld();
      const fx = -Math.sin(rot), fz = -Math.cos(rot);
      this.vanColliders.forEach((c, i) => { c.x = x + fx * (i - 1) * (this.vanL / 3); c.z = z + fz * (i - 1) * (this.vanL / 3); c.disabled = false; });
    } else for (const c of this.vanColliders) c.disabled = true;
    const out = kp.state !== 'off' && kp.state !== 'van';
    this.keeper.object.visible = out;
    this.beam.visible = out;
    this.keeperCollider.disabled = !out;
    this.placeKeeper(dt);
  }

  /** We've just become the lobby's host at night: carry on from where the last host's keeper was. */
  takeOver() {
    const m = this.netK, kp = this.kp;
    this.sus = new Map();
    const st = m && KEEPER_STATES[m.s];
    if (!m || st === 'off' || st === 'van' || performance.now() - m.at > 4000) { this.arrive(); return; }
    kp.x = m.p[0]; kp.z = m.p[1]; kp.facing = m.f; kp.torch = m.h; kp.t = 0;
    this.keeper.object.visible = true;
    this.beam.visible = true;
    this.keeperCollider.disabled = false;
    const next = this.gates.findIndex((g) => !g.locked);
    if (next >= 0) { kp.gate = next; this.walkTo(...this.gates[next].inside, 'walk'); } else { kp.state = 'look'; kp.wait = LOOK_TIME; }
  }

  updateVan(dt) {
    const kp = this.kp, S = this.vanStart, E = this.vanSpot;
    const t = Math.min(1, kp.t / VAN_DRIVE), e = 1 - (1 - t) * (1 - t) * (1 - t); // slows to a stop
    const x = S.x + (E.x - S.x) * e, z = S.z + (E.z - S.z) * e;
    this.van.position.set(x, this.world.heightAt(x, z), z);
    this.van.rotation.y = E.facing;
    this.van.updateMatrixWorld();
    const fx = -Math.sin(E.facing), fz = -Math.cos(E.facing);
    this.vanColliders.forEach((c, i) => { c.x = x + fx * (i - 1) * (this.vanL / 3); c.z = z + fz * (i - 1) * (this.vanL / 3); c.disabled = false; });
    this.beacon.visible = Math.floor(kp.t * 3) % 2 === 0;
    if (kp.t < VAN_DRIVE + 1) return;
    // out he gets, on the pavement side, and off to the first gate
    const lx = -fz, lz = fx; // (left of the van)
    const f = this.world.collision.findFreeSpot(x - lx * 1.8, z - lz * 1.8, 0.4);
    kp.x = f.x; kp.z = f.z;
    kp.facing = E.facing;
    this.keeper.object.visible = true;
    this.keeperCollider.disabled = false;
    this.beam.visible = true;
    if (Math.hypot(this.player.position.x - kp.x, this.player.position.z - kp.z) < 60) this.say(pick(SAY.arrive));
    if (this.gates.length) this.walkTo(...this.gates[0].inside, 'walk'); else this.patrol();
    this.placeKeeper(0);
  }

  placeKeeper(dt) {
    const kp = this.kp, o = this.keeper.object;
    o.position.set(kp.x, this.world.heightAt(kp.x, kp.z), kp.z);
    this.keeperCollider.x = kp.x;
    this.keeperCollider.z = kp.z;
    this.keeper.update(dt, { speed: kp.speed, camera: this.camera, facing: kp.facing });
    this.beacon.visible = Math.floor((kp.t || 0) * 3) % 2 === 0;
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

  caught() {
    const p = this.player.position;
    this.say(SAY.caught);
    this.hud.banner('Caught!', 'The park keeper walked you out. Sneak back in if you dare, or wait till morning (K).', '', 4500);
    sfx.pointLost();
    this.caughtTonight = true;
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
    if (!this.authority) return; // (the host's game runs him)
    this.sus.set('me', 0);
    this.kp.state = 'look';
    this.kp.wait = LOOK_TIME * 2;
    this.placeKeeper(0);
  }
}
