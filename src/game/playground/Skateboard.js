import { Item, G } from './equipment.js';
import * as geo from './geometry.js';
import { sfx } from '../sfx.js';

/** What a skater rolls through and deals with itself (hitLight): bins and the people around you. */
const LIGHTER = { bin: true, npc: true };

/**
 * The skateboard on the mini ramp by the youth shelter. F next to it steps on.
 *
 *   W push · S brake · A/D steer · Space ollie (A/D in the air spins) · F step off
 *
 * Rolling uses energy (½u² + g·y along the ground's height, less a little rolling
 * resistance), so it rides the quarter pipes like the real thing: up one side, back down
 * fakie, across and up the other. Off a steep face you go straight up and come back down;
 * spin 180° in the air to land going forwards. Land sideways and you bail.
 * Your best air time and spin are kept.
 */
export class Skateboard extends Item {
  constructor(kit, def, id) {
    super(kit, def, id);
    this.home = { x: def.x, z: def.z, yaw: def.rot || 0 };
    this.mesh = geo.meshOf(geo.skateboard, kit.uniforms);
    this.mesh.name = 'skateboard';
    kit.group.add(this.mesh);
    this.riding = false;
    this.radius = 1.5;
    this.drop(def.x, def.z, this.home.yaw);
  }

  /** Leave the board here. */
  drop(x, z, yaw) {
    this.x = x; this.z = z; this.heading = yaw; // (not this.yaw: that is Item.yaw())
    this.y = this.kit.world.heightAt(x, z);
    this.riding = false;
    this.mesh.position.set(x, this.y, z);
    this.mesh.rotation.set(0, yaw, 0, 'YXZ');
    this.mesh.visible = true;
  }

  dynamicSpot(px, pz, py) {
    if (this.riding) return null;
    const d = Math.hypot(px - this.x, pz - this.z);
    if (d > 1.1 || Math.abs(py - this.y) > 0.8) return null;
    return { x: this.x, z: this.z, dist: d, label: 'ride the skateboard', act: () => this.kit.start(new SkateRide(this.kit, this)), item: this };
  }

  update(dt) {
    // left lying about somewhere far away: it finds its way back to the ramp
    this.homeTimer = (this.homeTimer || 0) + dt;
    if (this.riding || this.homeTimer < 2) return;
    this.homeTimer = 0;
    const p = this.kit.player.position;
    const away = Math.hypot(this.x - this.home.x, this.z - this.home.z) > 3;
    if (away && Math.hypot(p.x - this.x, p.z - this.z) > 70) this.drop(this.home.x, this.home.z, this.home.yaw);
  }
}

class SkateRide {
  constructor(kit, board) {
    this.kit = kit;
    this.board = board;
    board.riding = true;
    this.world = kit.world;
    this.x = board.x; this.z = board.z;
    this.h = kit.player.facing; // the board turns to where you were looking
    this.y = this.world.heightAt(this.x, this.z);
    this.dir = 1; // +1 rolling nose-first, -1 fakie
    this.u = 0; // speed along the ground
    this.E = G * this.y;
    this.air = false;
    this.vy = 0; this.ax = 0; this.az = 0;
    this.vySurf = 0;
    this.pitch = 0;
    this.lean = 0;
    this.pose = 'Skate';
    this.spin = 0; this.airT = 0; this.ollie = false;
  }

  slopeAlong(fx, fz) {
    const e = 0.2, H = (x, z) => this.world.heightAt(x, z);
    const gx = (H(this.x + e, this.z) - H(this.x - e, this.z)) / (2 * e), gz = (H(this.x, this.z + e) - H(this.x, this.z - e)) / (2 * e);
    return gx * fx + gz * fz;
  }

  control(dt, ctx) {
    if (ctx.f && !this.air) { this.stepOff(); return ''; }
    if (ctx.space && !this.air) {
      const fx = -Math.sin(this.h) * this.dir, fz = -Math.cos(this.h) * this.dir;
      const s = this.slopeAlong(fx, fz), vh = this.u / Math.sqrt(1 + s * s);
      this.takeOff(fx * vh, fz * vh, 4.4 + Math.max(0, this.vySurf) * 0.5);
      this.ollie = true;
      sfx.ollie?.();
    }
    const n = 3;
    for (let i = 0; i < n && this.kit.ride === this; i++) this.step(dt / n, ctx);
    if (this.kit.ride !== this) return '';
    const b = this.board.mesh;
    b.position.set(this.x, this.y, this.z);
    b.rotation.set(this.pitch, this.h, 0, 'YXZ');
    this.rollTimer = (this.rollTimer || 0) - dt;
    if (!this.air && this.u > 1 && this.rollTimer <= 0) { this.rollTimer = 0.32 - Math.min(0.2, this.u * 0.02); sfx.roll?.(this.u); }
    return this.air ? 'A/D spin' : 'W push · S brake · A/D steer · Space ollie · F step off';
  }

  takeOff(vx, vz, vy) {
    this.air = true;
    this.ax = vx; this.az = vz; this.vy = vy;
    this.spin = 0; this.airT = 0; this.ollie = false;
  }

  step(dt, ctx) {
    const col = this.world.collision, H = (x, z) => this.world.heightAt(x, z);
    if (this.air) {
      this.h += -ctx.move.x * 6.5 * dt;
      this.spin += -ctx.move.x * 6.5 * dt;
      this.airT += dt;
      this.vy -= G * dt;
      this.y += this.vy * dt;
      const res = col.resolve(this.x + this.ax * dt, this.z + this.az * dt, 0.35, LIGHTER);
      if (Math.hypot(res.x - (this.x + this.ax * dt), res.z - (this.z + this.az * dt)) > 0.01) { this.ax *= -0.3; this.az *= -0.3; }
      this.x = res.x; this.z = res.z;
      if (this.hitLight(this.ax, this.az)) return this.bail(); // flew into someone (or a bin)
      this.pitch *= Math.exp(-3 * dt);
      const gy = H(this.x, this.z);
      if (this.y <= gy && this.vy <= 0) this.land(gy);
      return;
    }
    // steer; on the ground the board rolls the way it points
    this.h += -ctx.move.x * 1.9 * dt;
    this.lean += (ctx.move.x * 0.25 - this.lean) * (1 - Math.exp(-8 * dt));
    let fx = -Math.sin(this.h) * this.dir, fz = -Math.cos(this.h) * this.dir;
    if (ctx.move.y > 0.2 && this.u < 6.5) this.setSpeed(this.u + 3.2 * ctx.move.y * dt); // push
    if (ctx.move.y < -0.2) this.setSpeed(Math.max(0, this.u - 4.5 * dt)); // drag a foot
    this.setSpeed(Math.max(0, this.u - 0.22 * dt)); // rolling resistance
    let s = this.slopeAlong(fx, fz);
    // too steep to roll on with no speed: start rolling back down
    if (this.u < 0.05 && s > 0.02) { this.dir = -this.dir; fx = -fx; fz = -fz; s = -s; }
    const vh = this.u / Math.sqrt(1 + s * s);
    const nx = this.x + fx * vh * dt, nz = this.z + fz * vh * dt;
    const res = col.resolve(nx, nz, 0.35, LIGHTER);
    if (this.hitLight(fx * vh, fz * vh, res)) return this.bail();
    const gy = H(res.x, res.z);
    const hit = Math.hypot(res.x - nx, res.z - nz) > 0.01;
    if (gy - this.y > 0.45 || hit) {
      // a kerb, a wall, the side of a ramp: too fast and you're off, otherwise you bounce back
      if (this.u > 4.5) return this.bail();
      this.dir = -this.dir;
      this.setSpeed(this.u * 0.3);
      return;
    }
    const rise = gy - this.y;
    const vySurf = dt > 0 ? rise / dt : 0;
    if (s > 2.4 && rise > 0) {
      // up a near-vertical face: straight up out of it
      this.x = res.x; this.z = res.z; this.y = gy;
      this.takeOff(fx * vh * 0.05, fz * vh * 0.05, Math.min(8, this.u * s / Math.sqrt(1 + s * s)));
      return;
    }
    if (rise < -0.25 || (this.vySurf > 1.2 && vySurf < this.vySurf - 2.5 * G * dt)) {
      // off a ledge or over a crest: airborne with the speed we had
      this.x = res.x; this.z = res.z;
      this.takeOff(fx * vh, fz * vh, Math.max(0, this.vySurf));
      return;
    }
    this.x = res.x; this.z = res.z;
    // energy: what we gain going down we lose going up
    const e = this.E - G * gy;
    if (e <= 0) { this.y = gy; this.setSpeed(0); } else { this.y = gy; this.u = Math.min(9, Math.sqrt(2 * e)); }
    this.vySurf = vySurf;
    this.pitch = Math.atan(this.slopeAlong(-Math.sin(this.h), -Math.cos(this.h)));
  }

  /**
   * Rider and board (~80 kg) against the lighter things in the way, at velocity (vx, vz): a bin
   * goes over when you're rolling (or gets pushed along at a walk), a pedestrian gets knocked down
   * if you're going fast (and so do you: returns true), slower they're just nudged aside and
   * you lose speed. pos (default the board) can be moved back by a bin that won't budge.
   */
  hitLight(vx, vz, pos = this) {
    const veh = this.kit.vehicles;
    if (!veh) return false;
    const sp = Math.hypot(vx, vz);
    for (const b of veh.binsNear(pos.x, pos.z)) {
      if (b.knocked || !b.collider || Math.hypot(b.x - pos.x, b.z - pos.z) > 0.68) continue;
      if (sp > 2.5 || this.air) { veh.knockBin(b, { x: pos.x, z: pos.z, vx: vx * 0.8, vz: vz * 0.8 }, true); this.air || this.setSpeed(this.u * 0.75); }
      else { veh.shoveBins(pos, 0.35); this.setSpeed(this.u * 0.6); }
    }
    const hits = veh.ambient?.bump?.(pos.x, pos.z, 0.35, vx, vz, { down: 3 }) || 0;
    if (!hits) return false;
    if (sp > 3) return true;
    if (!this.air) this.setSpeed(this.u * 0.4);
    return false;
  }

  setSpeed(u) {
    this.u = u;
    this.E = 0.5 * u * u + G * this.y;
  }

  land(gy) {
    this.y = gy;
    this.air = false;
    const fx = -Math.sin(this.h), fz = -Math.cos(this.h);
    const along = this.ax * fx + this.az * fz, side = -this.ax * fz + this.az * fx;
    const s = this.slopeAlong(fx, fz);
    const u = (along + this.vy * s) / Math.sqrt(1 + s * s); // velocity carried along the ground
    if (Math.abs(side) > 1.2 + Math.abs(along) * 0.5) return this.bail();
    this.dir = u >= 0 ? 1 : -1;
    this.setSpeed(Math.min(9, Math.abs(u) * 0.92));
    this.vySurf = 0;
    sfx.land?.();
    const deg = Math.round(Math.abs(this.spin) / Math.PI) * 180;
    if (this.airT > 0.35 || deg) {
      const name = deg ? `${deg}` : this.ollie ? 'Ollie' : 'Air';
      this.kit.hud.pop(`${name} · ${this.airT.toFixed(2)} s`, deg >= 360 ? 'bonus' : 'good');
      if (deg) this.kit.record('skateSpin', deg, 'Skate spin', '°', 0, true);
      this.kit.record('skateAir', this.airT, 'Air time', ' s', 2, true);
    }
  }

  bail() {
    const fx = -Math.sin(this.h) * this.dir, fz = -Math.cos(this.h) * this.dir;
    this.board.drop(this.x + fx * 0.6, this.z + fz * 0.6, this.h + 0.8);
    this.kit.hud.pop('Bail!', 'warn');
    sfx.bail?.();
    const v = Math.min(4, this.u || Math.hypot(this.ax, this.az));
    this.kit.fling(fx * v * 0.6, 1.6, fz * v * 0.6);
  }

  stepOff() {
    const rx = Math.cos(this.h), rz = -Math.sin(this.h);
    this.board.drop(this.x, this.z, this.h);
    this.kit.stand([this.x + rx * 0.55, this.z + rz * 0.55], this.h);
  }

  end() {
    if (this.board.riding) this.board.drop(this.x, this.z, this.h);
  }

  anchor(a) {
    a.x = this.x; a.y = this.y + 0.1; a.z = this.z;
    a.facing = this.h; a.pitch = Math.max(-1.2, Math.min(1.2, this.pitch)); a.roll = this.lean; a.pose = 'Skate'; a.hands = 'lap'; a.speed = 0;
    return a;
  }

  net() { return { r: 'skate', ra: [Math.round(this.h * 1000) / 1000, Math.round(this.pitch * 1000) / 1000] }; }
}
