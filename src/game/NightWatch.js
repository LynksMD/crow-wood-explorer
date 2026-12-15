import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Character } from '../characters/Character.js';
import { Network } from './life/network.js';
import { carModel } from '../world/estate.js';
import { pointInRing } from '../world/osm.js';
import { sfx } from './sfx.js';
import { NIGHT, darkness, facingTo, angleDiff, sightOf, stepSuspicion, sightBlocked, nearestNode, route } from './nightRules.js';

/**
 * Night lock-up (K, or the ☾ Night button; Free Roam only).
 *
 * Dusk falls over 20 s and the people in the park head home (they're taken away once you aren't
 * looking; Lano goes too). Then the park keeper's van pulls up by an entrance, and the keeper walks
 * the footpaths to each park gate and locks it. After that he searches the park with a torch until
 * morning (3 minutes after the last gate is locked). If his torch finds you he comes to look; if he gets a good look he chases
 * you, and if he catches you he walks you out and the night is over. Hide behind walls, hedges
 * and tree trunks, keep out of the beam, and don't sprint near him: he hears it.
 *
 * The rules (what the torch sees, suspicion, path finding) are in nightRules.js, tested by npm test.
 * Everything here is local to your own game. The lighting is lerped between the day values
 * Atmosphere.js set up and a moonlit night; inside a shop Interiors.js owns the light.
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
  sun: 0.16, sunColor: new THREE.Color('#a9bde8'), // the moon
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
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const fmt = (s) => { const n = Math.max(0, Math.ceil(s)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
const _v = new THREE.Vector3();

export class NightWatch {
  constructor({ scene, world, config, projection, player, camera, follow, hud, life, npcs = [], play, football, online, interiors, vehicles, atmosphere, profile }) {
    Object.assign(this, { scene, world, config, projection, player, camera, follow, hud, life, npcs, play, football, online, interiors, vehicles, atmosphere, profile });
    this.phase = 'day';
    this.t = 0;
    this.dark = 0;
    this.applied = 0;
    this.wasInside = false;
    this.clock = 0;
    this.group = new THREE.Group();
    this.group.name = 'night-watch';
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
    this.kp = { x: 0, z: 0, facing: 0, torch: 0, speed: 0, state: 'off', path: null, idx: 0, wait: 0, stuck: 0, gate: 0 };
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
    el.innerHTML = '<div class="night-top"><span class="night-moon">☾</span> <b id="night-clock"></b> <small id="night-what"></small></div><div class="night-eye" title="How suspicious the park keeper is"><i id="night-eye"></i></div>';
    document.getElementById('hud')?.appendChild(el) ?? document.body.appendChild(el);
    this.hudEl = el;
    this.$clock = el.querySelector('#night-clock');
    this.$what = el.querySelector('#night-what');
    this.$eye = el.querySelector('#night-eye');
    this.hudShown = null;
  }

  /* ------------------------------------------------------------------ starting and stopping */

  /** K / the ☾ button: night falls, or (at night) skip to morning. */
  toggle() {
    if (this.phase === 'day') return this.start();
    if (this.phase === 'dawn') return;
    this.hud.toast('You waited for morning.');
    this.morning();
  }

  start() {
    if (this.online?.active) { this.hud.toast('Night only falls in Free Roam for now.', 3500); return; }
    if (this.football?.inMatch) { this.hud.toast('Finish Once Bounce first (B).'); return; }
    if (!this.keeper) return;
    this.phase = 'dusk';
    this.t = 0;
    this.suspicion = 0;
    if (this.life) this.life.closed = true; // walkers stop coming and go once you look away
    if (this.play?.buddy?.following) this.play.toggleBuddy();
    this.hud.toast('It\'s getting dark. Everyone\'s heading home before the park is locked up…', 5000);
  }

  /** The night is over (survived, caught or skipped): dawn comes up and everything goes back. */
  morning() {
    this.phase = 'dawn';
    this.t = 0;
    this.removeKeeper();
    for (const g of this.gates) this.lockGate(g, false);
  }

  /** Straight back to day (joined a lobby mid-night). */
  reset() {
    this.morning();
    this.phase = 'day';
    this.t = 0;
    this.endNight();
  }

  endNight() {
    if (this.life) this.life.closed = false;
    for (const n of this.npcs) {
      if (!n.object.visible) { n.object.visible = true; n.collider.disabled = false; n.goHome?.(); }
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
    if (this.active && this.online?.active) this.reset();
    this.t += dt;
    if (this.phase === 'dusk') {
      this.sendPeopleHome();
      if (this.t >= NIGHT.DUSK) {
        this.phase = 'night';
        this.t = 0;
        this.clock = NIGHT.LENGTH;
        this.arrive();
      }
    } else if (this.phase === 'night') {
      this.sendPeopleHome();
      if (this.kp.counting) this.clock -= dt;
      this.updateKeeper(dt);
      if (this.clock <= 0) {
        this.hud.banner('Morning!', 'You hid from the park keeper all night.', '', 4500);
        sfx.win();
        this.profile?.add('nightsSurvived');
        this.morning();
      }
    } else if (this.phase === 'dawn' && this.t >= NIGHT.DAWN) {
      this.phase = 'day';
      this.t = 0;
      this.endNight();
    }
    this.dark = darkness(this.phase, this.t);
    this.updateLight();
    this.updateHud();
  }

  /** People in the park leave: anyone you aren't looking at is gone; Lano goes home once it's dark. */
  sendPeopleHome() {
    if (this.dark < 0.75) return;
    for (const n of this.npcs) {
      if (!n.object.visible || n.controlled) continue;
      n.object.visible = false;
      n.collider.disabled = true;
    }
  }

  updateLight() {
    const inside = !!this.interiors?.inside;
    const k = this.dark;
    const torchOn = !inside && this.kp && this.kp.state !== 'off' && this.kp.state !== 'van';
    this.spot.intensity = torchOn ? TORCH_POWER * k : 0;
    if (inside) { this.wasInside = true; return; } // the shop has its own light (Interiors.js)
    if (!this.wasInside && Math.abs(k - this.applied) < 1e-4) return;
    this.wasInside = false;
    this.applied = k;
    const a = this.atmosphere, s = this.scene, D = this.day, N = NIGHT_LIGHT, L = THREE.MathUtils.lerp;
    a.sun.intensity = L(D.sun, N.sun, k);
    a.sun.color.lerpColors(D.sunColor, N.sunColor, k);
    a.hemi.intensity = L(D.hemi, N.hemi, k);
    a.hemi.color.lerpColors(D.sky, N.sky, k);
    a.hemi.groundColor.lerpColors(D.ground, N.ground, k);
    s.environmentIntensity = L(D.env, N.env, k);
    const u = a.sky.material.uniforms;
    u.uExposure.value = L(D.exposure, N.exposure, k);
    if (u.showSunDisc) u.showSunDisc.value = k > 0.5 ? 0 : 1;
    a.fogColor.lerpColors(D.fog, N.fog, k); // (the sky's horizon haze shares this colour)
    a.sunHaze.lerpColors(D.haze, N.haze, k);
    if (s.fog) { s.fog.color.copy(a.fogColor); s.fog.density = L(D.density, N.density, k); }
    if (s.background?.isColor) s.background.copy(a.fogColor);
  }

  updateHud() {
    const show = this.phase !== 'day';
    if (show !== this.hudShown) { this.hudEl.classList.toggle('show', show); this.hudShown = show; }
    if (!show) return;
    const st = this.kp?.state;
    let what = 'The park is closing';
    if (this.phase === 'night') {
      what = st === 'van' || st === 'walk' || st === 'lock' ? 'The keeper is locking the gates. Hide!'
        : st === 'chase' ? 'He\'s seen you! Run!'
          : st === 'investigate' ? 'He\'s coming to look…' : 'till morning. Keep out of the torch';
    } else if (this.phase === 'dawn') what = 'Morning';
    this.$clock.textContent = this.phase === 'night' && this.kp.counting ? fmt(this.clock) : '';
    this.$what.textContent = what;
    this.$eye.style.width = `${Math.round((this.suspicion || 0) * 100)}%`;
    this.hudEl.classList.toggle('chase', st === 'chase');
  }

  /* ------------------------------------------------------------------ the keeper */

  arrive() {
    const kp = this.kp;
    kp.state = 'van';
    kp.t = 0;
    kp.gate = 0;
    kp.counting = !this.gates.length;
    this.suspicion = 0;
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
    if (!nodes.length) { kp.state = 'look'; kp.wait = LOOK_TIME; return; }
    let n = nodes[Math.floor(Math.random() * nodes.length)];
    for (let i = 0; i < 6 && Math.hypot(n.x - kp.x, n.z - kp.z) < 30; i++) n = nodes[Math.floor(Math.random() * nodes.length)];
    // now and then he heads for where you are, roughly (he knows the good hiding spots)
    const p = this.player.position;
    if (Math.random() < 0.3 && this.inPark(p.x, p.z)) n = nearestNode(this.net, p.x + (Math.random() - 0.5) * 40, p.z + (Math.random() - 0.5) * 40, (q) => this.inPark(q.x, q.z)) || n;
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
      // wedged on a fence corner: let him through to the next point (as if he'd gone round)
      const [nx, nz] = kp.path[kp.idx];
      const f = col.findFreeSpot(nx, nz, 0.4);
      kp.x = f.x; kp.z = f.z;
      kp.stuck = 0;
    }
    return Math.hypot(tx - kp.x, tz - kp.z);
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
        else { kp.counting = true; this.patrol(); }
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
      const canSee = !this.interiors?.inside && d < NIGHT.TORCH_RANGE + 6 && !sightBlocked(this.world.collision, kp.x, kp.z, p.x, p.z);
      if (canSee) { kp.lx = p.x; kp.lz = p.z; kp.lost = 0; } else kp.lost += dt;
      this.moveToward(dt, kp.lx, kp.lz, NIGHT.RUN);
      kp.torch = kp.facing;
      if (canSee && d < NIGHT.CATCH && !this.vehicles?.active) return this.caught();
      if (kp.lost > NIGHT.LOSE_AFTER) {
        kp.state = 'look';
        kp.wait = LOOK_TIME;
        this.suspicion = 0.5;
        this.say(pick(SAY.lost));
      }
    }
    this.watch(dt, d);
    this.placeKeeper(dt);
  }

  /** What he sees and hears this frame, and what he does about it. */
  watch(dt, d) {
    const kp = this.kp, p = this.player.position;
    if (kp.state === 'chase') { this.suspicion = 1; return; }
    const hidden = !!this.interiors?.inside;
    const seen = hidden ? 0 : sightOf({ x: kp.x, z: kp.z, torch: kp.torch }, p, (ax, az, bx, bz) => sightBlocked(this.world.collision, ax, az, bx, bz));
    this.suspicion = stepSuspicion(this.suspicion || 0, seen, dt);
    kp.cool = Math.max(0, (kp.cool || 0) - dt);
    const locking = kp.state === 'lock' || kp.state === 'walk';
    if (this.suspicion >= 1) {
      kp.state = 'chase';
      kp.lx = p.x; kp.lz = p.z; kp.lost = 0;
      this.say(pick(SAY.chase));
      sfx.whistle();
      return;
    }
    const sprinting = !hidden && !this.vehicles?.active && this.player.speed > 6;
    if ((seen > 0 || (sprinting && d < NIGHT.HEAR_RUN)) && !locking) {
      // he comes to look where he saw (or heard) you
      kp.lx = p.x; kp.lz = p.z;
      if (kp.state !== 'investigate') {
        kp.state = 'investigate';
        kp.path = null;
        if (kp.cool <= 0) { this.say(pick(seen > 0 ? SAY.spot : SAY.heard)); kp.cool = 6; }
      }
    }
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
    this.hud.banner('Caught!', 'The park keeper walked you out. Try again: K, or the ☾ Night button.', '', 4500);
    sfx.pointLost();
    // out through the nearest gate that leads out of the park
    const exits = this.gates.filter((q) => q.exit);
    let g = exits[0] || this.gates[0];
    for (const q of exits) if (Math.hypot(q.x - p.x, q.z - p.z) < Math.hypot(g.x - p.x, g.z - p.z)) g = q;
    if (g) {
      const f = this.world.collision.findFreeSpot(...g.outside, 0.5);
      this.player.teleport(f.x, f.z, facingTo(g.x, g.z, f.x, f.z));
      this.follow?.reset?.(this.player);
    }
    this.morning();
  }
}
