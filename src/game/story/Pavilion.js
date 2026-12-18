import * as THREE from 'three';
import { ClimbGame, SideTaps } from './climb.js';
import { sfx } from '../sfx.js';

/**
 * Getting up on the park pavilion's roof (the "Crowy building", world/landmarks.js glassPavilion).
 *
 * A drainpipe runs down the back of the brick block, by the gap in the hedge where the garden
 * path comes round. F at its foot starts the climb (climb.js: hand over hand with A / D, the grip
 * draining). At the top you're on the flat roof: walk about on it (the brick block, and a step up
 * onto the café's roof), F at the pipe to climb back down, or Space at any edge to jump down.
 *
 * Nobody's meant to be up there: heat.js decides whether anyone sees you, and Pcso.js sends the
 * PCSOs. This class only does the climbing and the roof, and says whether you're `exposed`.
 *
 * Measurements are the landmark's (local frame: +x east, +z south, origin at the brick block's
 * south-east corner).
 */
const ROOF = 3.44; // the brick block's roof membrane
const CAFE_ROOF = 3.62; // the café's deep roof slab
const PIPE = [2.2, -7.17]; // the drainpipe, on the north wall
const FOOT = [2.2, -7.75]; // where you stand to climb it
const TOP = [2.2, -6.45]; // where you step off it onto the roof
const BRICK = { x0: -12.2, x1: 4.15, z0: -6.75, z1: -0.3 }; // walkable, a little in from the edges
const CAFE = { x0: 4.05, x1: 12.2, z0: -5.7, z1: 2.7 };
const FAN = { x: 7.6, z: -1.9, r: 1.15 }; // the extract fan box on the café roof
const EDGE = 0.55; // m from the walkable edge: Space jumps down
const REACH = 1.25; // m from the foot (or the top) of the pipe to use it
const DESCEND = 1.7; // m/s climbing down at the end of the roof

export class Pavilion {
  constructor({ world, scene, config, projection, player, hud }) {
    Object.assign(this, { world, scene, player, hud });
    const e = (config.extras || []).find((x) => x.type === 'glass_pavilion');
    this.ok = !!e;
    if (!e) return;
    const a = projection.toLocal(e.lat, e.lon);
    this.rot = ((e.rotation || 0) * Math.PI) / 180;
    const c = Math.cos(this.rot), s = Math.sin(this.rot);
    this.c = c; this.s = s; this.ax = a.x; this.az = a.z;
    this.y0 = world.terrain?.ground?.(a.x, a.z) ?? 0; // the building stands level on the ground here (world/drape.js)
    this.state = 'ground'; // 'ground' | 'pipe' | 'roof' | 'down' (climbing down) | 'drop' (jumping off)
    this.game = null;
    this.taps = new SideTaps();
    this.pipe = this.at(...PIPE);
    this.foot = this.at(...FOOT);
    this.top = this.at(...TOP);
    this.wallYaw = Math.atan2(-(this.pipe.x - this.foot.x), -(this.pipe.z - this.foot.z)); // facing the wall
    this.surface = {
      heightAt: (x, z) => { const [lx, lz] = this.local(x, z); return this.y0 + (inRect(CAFE, lx, lz, 0.1) ? CAFE_ROOF : ROOF); },
      clamp: (x, z) => this.clamp(x, z),
    };
    this.buildPipe();
    this.meter = makeMeter();
    this.pulls = 0; // recent pulls (keeps the climbing cycle going while you pull)
    this.usedF = false;
  }

  /** World position of a point in the pavilion's frame. */
  at(lx, lz, y = 0) {
    return new THREE.Vector3(this.ax + lx * this.c + lz * this.s, y, this.az - lx * this.s + lz * this.c);
  }

  local(x, z) {
    const dx = x - this.ax, dz = z - this.az;
    return [dx * this.c - dz * this.s, dx * this.s + dz * this.c];
  }

  /** A point on the roof (local frame), with the roof's height: where the story puts the ball. */
  roofPoint(lx, lz) {
    const p = this.at(lx, lz);
    p.y = this.surface.heightAt(p.x, p.z);
    return p;
  }

  /** Keeps you on the roof: inside one of the two flat parts, out of the fan box. */
  clamp(x, z) {
    let [lx, lz] = this.local(x, z);
    if (!inRect(BRICK, lx, lz) && !inRect(CAFE, lx, lz)) {
      const a = clampRect(BRICK, lx, lz), b = clampRect(CAFE, lx, lz);
      [lx, lz] = Math.hypot(a[0] - lx, a[1] - lz) < Math.hypot(b[0] - lx, b[1] - lz) ? a : b;
    }
    const fx = lx - FAN.x, fz = lz - FAN.z, fd = Math.hypot(fx, fz);
    if (fd < FAN.r && fd > 1e-4) { lx = FAN.x + (fx / fd) * FAN.r; lz = FAN.z + (fz / fd) * FAN.r; }
    const p = this.at(lx, lz);
    return [p.x, p.z];
  }

  /** How far (m) the point is from the walkable roof's outer edge, and the way out (world). */
  edgeAt(x, z) {
    const [lx, lz] = this.local(x, z);
    let best = { d: Infinity, nx: 0, nz: 0 };
    const sides = [];
    for (const R of [BRICK, CAFE]) {
      if (!inRect(R, lx, lz, 0.05)) continue;
      sides.push([lx - R.x0, -1, 0, R], [R.x1 - lx, 1, 0, R], [lz - R.z0, 0, -1, R], [R.z1 - lz, 0, 1, R]);
    }
    for (const [d, nx, nz] of sides) {
      // a side that runs into the other roof isn't an edge
      const px = lx + nx * (d + 0.3), pz = lz + nz * (d + 0.3);
      if (inRect(BRICK, px, pz) || inRect(CAFE, px, pz)) continue;
      if (d < best.d) best = { d, nx, nz };
    }
    if (!isFinite(best.d)) return null;
    // to world
    return { d: best.d, nx: best.nx * this.c + best.nz * this.s, nz: -best.nx * this.s + best.nz * this.c };
  }

  buildPipe() {
    const g = new THREE.Group();
    g.name = 'pavilion-drainpipe';
    const mat = new THREE.MeshStandardMaterial({ color: '#2a2c2f', roughness: 0.55, metalness: 0.2 });
    const p = this.pipe;
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, ROOF - 0.3, 10), mat);
    pipe.position.set(p.x, (ROOF - 0.3) / 2 + 0.05, p.z);
    g.add(pipe);
    // brackets onto the wall, a hopper under the gutter, a shoe at the bottom
    const back = this.at(PIPE[0], PIPE[1] + 0.06);
    for (let y = 0.5; y < ROOF - 0.3; y += 0.8) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.04, 0.12), mat);
      b.position.set((p.x + back.x) / 2, y, (p.z + back.z) / 2);
      b.rotation.y = this.rot;
      g.add(b);
    }
    const hopper = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.06, 0.2, 10), mat);
    hopper.position.set(p.x, ROOF - 0.32, p.z);
    const shoe = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.16, 8), mat);
    shoe.position.set(p.x, 0.12, p.z);
    shoe.rotation.x = 0.5;
    g.add(hopper, shoe);
    g.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    g.position.y = this.y0;
    g.updateMatrixWorld(true);
    this.scene.add(g);
    this.group = g;
  }

  /** Up the pipe, on the roof or on the way down: people can see you where you shouldn't be. */
  get exposed() {
    if (!this.ok) return false;
    if (this.state === 'pipe') return this.game.h > 0.6;
    return this.state === 'roof' || this.state === 'down' || (this.state === 'drop' && this.player.position.y - this.world.heightAt(this.player.position.x, this.player.position.z) > 1);
  }

  /** Off the ground (the PCSOs can't get you here). */
  get up() {
    return this.ok && (this.state === 'roof' || this.state === 'down' || (this.state === 'pipe' && this.game.h > 1.6));
  }

  get busy() {
    return this.ok && this.state !== 'ground';
  }

  /** Near enough the foot of the pipe to start climbing (for the touch button and the prompt). */
  nearFoot() {
    const p = this.player.position;
    return this.ok && this.state === 'ground' && Math.hypot(p.x - this.foot.x, p.z - this.foot.z) < REACH && p.y - this.world.heightAt(p.x, p.z) < 0.3;
  }

  /** Back on the ground at once (map travel, a new attempt, leaving the mode). */
  reset() {
    if (!this.ok) return;
    if (this.state === 'pipe' || this.state === 'down') this.player.detach();
    this.player.surface = null;
    this.state = 'ground';
    this.game = null;
    this.meter.hidden = true;
  }

  /**
   * Before player.update. ctx: { input, fPressed, spacePressed, enabled (climbing allowed here),
   * busy (the ball, a ride, a car…) }. Returns a prompt, or '' when there's nothing to say.
   */
  update(dt, { input, fPressed, spacePressed, enabled = true, busy = false }) {
    this.usedF = false; // (set when F did something here, so nothing else acts on it)
    if (!this.ok) return '';
    const pl = this.player;
    // something else moved us (map travel, a mini-game): we're not up there any more
    if (this.state === 'roof' && pl.surface !== this.surface) this.state = 'ground';
    if ((this.state === 'pipe' || this.state === 'down') && pl.attached !== this.att) { this.ended('interrupted'); this.state = 'ground'; this.game = null; }
    if (this.state === 'drop' && !pl.vault) this.state = 'ground';
    this.meter.hidden = this.state !== 'pipe';

    switch (this.state) {
      case 'ground':
        if (!enabled || busy || !this.nearFoot()) return '';
        if (fPressed) { this.usedF = true; this.startClimb(); return this.climbPrompt(); }
        return 'F climb the drainpipe';
      case 'pipe':
        return this.updatePipe(dt, input);
      case 'down':
        return this.updateDown(dt);
      case 'roof':
        return this.updateRoof(input, fPressed, spacePressed);
      default:
        return '';
    }
  }

  startClimb() {
    const pl = this.player;
    const foot = this.world.heightAt(this.foot.x, this.foot.z);
    this.game = new ClimbGame({ top: this.y0 + ROOF - foot, climbTime: pl.mods?.climbTime || 1 }); // (the climb is measured from your feet)
    this.taps = new SideTaps();
    this.att = pl.attach('Climb');
    this.att.rate = 0;
    pl.facing = this.wallYaw;
    pl.position.set(this.foot.x * 0.35 + this.pipe.x * 0.65, foot, this.foot.z * 0.35 + this.pipe.z * 0.65);
    this.base = pl.position.y;
    this.state = 'pipe';
    this.pulls = 0;
    this.meter.hidden = false;
    pl.character.trigger?.('Use');
  }

  climbPrompt() {
    return document.body.classList.contains('touch')
      ? 'Push the stick left, right, left… to climb · back: down'
      : 'A/D: hand over hand (left, right, left…) · S: climb down';
  }

  updatePipe(dt, input) {
    const g = this.game, pl = this.player;
    const side = this.taps.read(input.move.x);
    const r = g.step(dt, { side, down: input.move.y < -0.5 });
    this.pulls = Math.max(0, this.pulls - dt * 2.5);
    if (r === 'up') { this.pulls = Math.min(1, this.pulls + 0.6); sfx.rattle?.(0.12); }
    if (r === 'slip') { this.hud.pop('Slipped!', 'warn'); sfx.thud?.(0.25); }
    pl.position.y = this.base + g.h;
    pl.facing = this.wallYaw;
    this.att.rate = this.pulls > 0.05 ? 1 : 0;
    this.att.speed = 0;
    setMeter(this.meter, g.grip, g.progress);
    if (r === 'top' || r === 'bottom' || r === 'fall') this.ended(r);
    if (r === 'top') return this.toRoof();
    if (r === 'bottom') { this.offPipe(); return ''; }
    if (r === 'fall') {
      const h = g.h;
      this.offPipe();
      this.hud.pop('Lost your grip!', 'warn');
      if (h > 0.4) this.dropTo(this.foot.x, this.foot.z, 0.05);
      return '';
    }
    return this.climbPrompt();
  }

  /** How the last climb went ({ over, slips, h, grip }), for the tests and the console. */
  ended(over) {
    const g = this.game;
    this.lastClimb = { over, slips: g?.slips ?? 0, h: +(g?.h ?? 0).toFixed(2), grip: +(g?.grip ?? 0).toFixed(2) };
  }

  /** Off the bottom of the pipe, on your feet at its foot. */
  offPipe() {
    const pl = this.player;
    pl.detach();
    this.state = 'ground';
    this.game = null;
    this.meter.hidden = true;
    pl.position.set(this.foot.x, this.world.heightAt(this.foot.x, this.foot.z), this.foot.z);
  }

  toRoof() {
    const pl = this.player;
    pl.detach();
    pl.position.set(this.top.x, this.y0 + ROOF, this.top.z);
    pl.velocity.set(0, 0, 0);
    pl.surface = this.surface;
    pl.grounded = true;
    pl.facing = this.wallYaw;
    this.state = 'roof';
    this.game = null;
    this.meter.hidden = true;
    this.hud.pop('On the roof!', 'good');
    return '';
  }

  updateRoof(input, fPressed, spacePressed) {
    const pl = this.player, p = pl.position;
    const atPipe = Math.hypot(p.x - this.top.x, p.z - this.top.z) < REACH;
    if (atPipe && fPressed) {
      this.usedF = true;
      // back down the pipe (no grip game going down)
      pl.surface = null;
      this.att = pl.attach('Climb');
      this.att.rate = -1;
      pl.facing = this.wallYaw;
      pl.position.set(this.foot.x * 0.35 + this.pipe.x * 0.65, this.y0 + ROOF, this.foot.z * 0.35 + this.pipe.z * 0.65);
      this.base = this.world.heightAt(this.foot.x, this.foot.z);
      this.state = 'down';
      return 'Climbing down…';
    }
    const edge = this.edgeAt(p.x, p.z);
    const nearEdge = edge && edge.d < EDGE;
    if (nearEdge && spacePressed) {
      // off the edge, onto the ground below (if there's room down there)
      for (const out of [1.1, 1.6, 2.2]) {
        const lx = p.x + edge.nx * out, lz = p.z + edge.nz * out;
        if (!this.world.collision.isFree(lx, lz, 0.45)) continue;
        this.dropTo(lx, lz, 0.25);
        return '';
      }
      this.hud.toast('No room to land there. Try another edge.');
    }
    if (atPipe) return 'F climb down the drainpipe' + (nearEdge ? ' · Space: jump down' : '');
    return nearEdge ? 'Space: jump down' : '';
  }

  updateDown(dt) {
    const pl = this.player;
    pl.position.y -= DESCEND * dt;
    pl.facing = this.wallYaw;
    this.att.rate = -1;
    if (pl.position.y <= this.base) this.offPipe();
    return 'Climbing down…';
  }

  /** A jump down off the roof (or a fall off the pipe) to (x, z) on the ground. */
  dropTo(x, z, hop) {
    const pl = this.player;
    pl.surface = null;
    const to = new THREE.Vector3(x, this.world.heightAt(x, z), z);
    pl.vault = { from: pl.position.clone(), to, t: 0, h: hop };
    pl.velocity.set(0, 0, 0);
    pl.facing = Math.atan2(-(x - pl.position.x), -(z - pl.position.z)) || pl.facing;
    this.state = 'drop';
    setTimeout(() => sfx.thud?.(0.6), 450);
  }

  /** Solid for line-of-sight tests: inside a building taller than y. */
  solid(x, y, z) {
    return this.world.collision.insideBuilding(x, z, y);
  }
}

function inRect(R, x, z, pad = 0) {
  return x >= R.x0 - pad && x <= R.x1 + pad && z >= R.z0 - pad && z <= R.z1 + pad;
}

function clampRect(R, x, z) {
  return [Math.max(R.x0, Math.min(R.x1, x)), Math.max(R.z0, Math.min(R.z1, z))];
}

/** The grip bar shown while you're on the pipe (bottom-centre, above the prompt). */
function makeMeter() {
  const el = document.createElement('div');
  el.id = 'climb-meter';
  el.className = 'panel';
  el.hidden = true;
  el.innerHTML = '<div class="climb-row"><span>Grip</span><div class="climb-bar"><i class="climb-grip"></i></div></div><div class="climb-row"><span>Height</span><div class="climb-bar"><i class="climb-up"></i></div></div>';
  document.body.appendChild(el);
  return el;
}

function setMeter(el, grip, up) {
  const g = el.querySelector('.climb-grip'), u = el.querySelector('.climb-up');
  g.style.width = `${Math.round(grip * 100)}%`;
  g.classList.toggle('low', grip < 0.3);
  u.style.width = `${Math.round(up * 100)}%`;
}
