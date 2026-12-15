import { sfx } from '../sfx.js';

/**
 * Flung off a mega swing (equipment.js SwingSet.megaJump): flying, tucked up and turning over
 * the way the swing was going, so letting go on the way up the front is a backflip. Hold S to
 * tuck tighter and spin faster. Land on your feet to stick it; anywhere else is a wipeout.
 * How far you got from under the beam is the score (Profile progress megaSwing; the most flips
 * you've stuck is megaFlips).
 *
 * It's a ride (PlayKit.start), so the PlayKit places the player each frame and the flip shows
 * online as the Flip pose (characters/poses.js).
 */
const GRAV = 9.8;
const TUCK = 2.3; // spin rate while tucked (hold S), times the open spin
const STICK = 1.0; // rad: this close to upright when you land and you're on your feet
const HIP = 0.45; // m: hips above your feet, crouched for the landing
const DOWN_FOR = 1.3; // s on the ground after a wipeout

export class FlipRide {
  /** @param o { x, y, z, vx, vy, vz, facing, pitch, spin, from: [x, z] under the beam, forward } */
  constructor(kit, o) {
    this.kit = kit;
    this.x = o.x; this.y = o.y; this.z = o.z;
    this.vx = o.vx; this.vy = o.vy; this.vz = o.vz;
    this.facing = o.facing;
    this.pitch = o.pitch;
    this.pitch0 = o.pitch;
    this.spin = Math.sign(o.spin || 1) * Math.max(2, Math.abs(o.spin));
    this.from = o.from;
    this.forward = o.forward;
    this.pose = 'Flip';
    this.t = 0;
    this.down = 0; // > 0: wiped out, lying there
    this.tucked = false;
  }

  /** Whole turns so far (either way). */
  get flips() {
    return Math.floor(Math.abs(this.pitch - this.pitch0) / (Math.PI * 2) + 0.15);
  }

  control(dt, ctx) {
    if (this.down > 0) {
      this.down -= dt;
      if (this.down <= 0) this.kit.stand([this.x, this.z], this.facing);
      return this.down > 0 ? 'Ouch…' : '';
    }
    this.t += dt;
    this.tucked = ctx.move.y < -0.2;
    const world = this.kit.world, col = world.collision;
    const n = 3, h = dt / n;
    for (let k = 0; k < n; k++) {
      this.vy -= GRAV * h;
      let x = this.x + this.vx * h, z = this.z + this.vz * h;
      // walls, trees and fences: bounce off them and drop
      const r = col.resolve(x, z, 0.3);
      if (Math.hypot(r.x - x, r.z - z) > 1e-3 || col.insideBuilding(r.x, r.z)) {
        if (!col.insideBuilding(r.x, r.z)) { x = r.x; z = r.z; } else { x = this.x; z = this.z; }
        if (Math.hypot(this.vx, this.vz) > 2) sfx.clank?.();
        this.vx *= -0.2; this.vz *= -0.2;
      }
      this.x = x; this.z = z;
      this.y += this.vy * h;
      this.pitch += this.spin * (this.tucked ? TUCK : 1) * h;
      const gy = world.heightAt ? world.heightAt(x, z) : 0;
      if (this.vy < 0 && this.y - HIP <= gy) return this.land(gy);
    }
    const f = this.flips;
    return `${this.tucked ? 'Tucked!' : 'Hold S to tuck and spin faster'}${f ? ` · ${f === 1 ? 'Backflip!' : `${f}× backflip!`}` : ''}`;
  }

  land(gy) {
    const k = this.kit, flips = this.flips;
    const off = Math.atan2(Math.sin(this.pitch), Math.cos(this.pitch)); // how far from upright
    const d = Math.hypot(this.x - this.from[0], this.z - this.from[1]);
    const name = flips === 0 ? '' : flips === 1 ? 'Backflip' : flips === 2 ? 'Double backflip' : flips === 3 ? 'Triple backflip' : `${flips}× backflip`;
    this.y = gy;
    sfx.land?.();
    if (Math.abs(off) < STICK) {
      k.hud.pop(name ? `${name}! Stuck it! ${d.toFixed(1)} m` : `Landed! ${d.toFixed(1)} m`, 'perfect');
      if (flips > 0) k.record('megaFlips', flips, 'Mega swing flips', '', 0, true);
      if (this.forward) k.record('megaSwing', d, 'Mega swing', ' m', 1);
      k.stand([this.x, this.z], this.facing);
      return '';
    }
    // on your back, your front, your head: down you go
    k.hud.pop(`Wipeout! ${d.toFixed(1)} m${name ? ` (${name.toLowerCase()} and a bit)` : ''}`, 'warn');
    if (this.forward) k.record('megaSwing', d, 'Mega swing', ' m', 1, true);
    this.down = DOWN_FOR;
    this.pose = 'Fall';
    this.fallPitch = 1.5; // flat on your back
    return 'Ouch…';
  }

  anchor(a) {
    a.x = this.x; a.y = this.y; a.z = this.z;
    a.facing = this.facing; a.roll = 0; a.hands = 'lap'; a.speed = 0;
    if (this.down > 0) { a.pose = 'Fall'; a.pitch = this.fallPitch; } else { a.pose = 'Flip'; a.pitch = this.pitch; }
    return a;
  }

  net() {
    return { r: `p:${this.down > 0 ? 'Fall' : 'Flip'}`, ra: [round(this.facing), round(this.down > 0 ? this.fallPitch : this.pitch)] };
  }
}

const round = (n) => Math.round(n * 1000) / 1000;
