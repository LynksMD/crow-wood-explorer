import * as THREE from 'three';
import { headingToYaw } from '../core/geo.js';
import { PERSON_SHOVES } from '../world/collision.js';
import { applyPose, resetPose } from './poses.js';

const FALL = 0.35, LIE = 2.2, GET_UP = 0.8; // s: knocked over by a car, flat out, back on their feet

/**
 * A non-player character placed at a real lat/lon (from characters.json → "npcs").
 * Optionally wanders around its home spot and says lines when the player talks to it.
 */
export class Npc {
  constructor({ def, character, world, projection }) {
    this.def = def;
    this.character = character;
    this.world = world;
    this.object = character.object;
    const p = projection.toLocal(def.lat, def.lon);
    const free = world.collision.findFreeSpot(p.x, p.z, 0.4);
    this.home = new THREE.Vector2(free.x, free.z);
    this.object.position.set(free.x, 0, free.z);
    this.facing = headingToYaw(def.heading || 0);
    this.wander = def.wander || 0;
    this.target = null;
    this.wait = 1 + Math.random() * 3;
    this.speed = 0;
    this.lineIndex = 0;
    this.collider = world.collision.addDynamicCircle(free.x, free.z, 0.35, { kind: 'npc' });
    this.name = character.def.name;
    this.controlled = false; // true while a mini-game moves this character (see Football)
    this.driveSpeed = 0;
    this.pose = null; // riding pose while a mini-game or the playground kit has them (see characters/poses.js)
    this.down = null; // knocked over by a car: { t, vx, vz, face } (knockDown)
    this.onUp = null; // (npc) => … when they're back on their feet
  }

  /** Back to the spot they hang about at. */
  goHome() {
    const free = this.world.collision.findFreeSpot(this.home.x, this.home.y, 0.4);
    this.object.position.set(free.x, this.world.heightAt(free.x, free.z), free.z);
    this.target = null;
    this.wait = 2;
  }

  /**
   * Hit by a car (src/game/life/Life.js carsVsCharacters) going (vx, vz): thrown along its way,
   * on their back for a couple of seconds, then up again (onUp is called then). False if already down.
   */
  knockDown(vx, vz) {
    if (this.down) return false;
    this.down = { t: 0, vx: vx * 0.55, vz: vz * 0.55, face: Math.atan2(vx, vz) }; // facing the car, so they go over backwards
    this.target = null;
    this.speed = 0;
    return true;
  }

  updateDown(dt, camera) {
    const D = this.down, pos = this.object.position;
    D.t += dt;
    // thrown along the ground, scraping to a stop (walls still stop them)
    const k = Math.exp(-5 * dt);
    D.vx *= k; D.vz *= k;
    if (Math.abs(D.vx) + Math.abs(D.vz) > 0.02) {
      this.collider.disabled = true;
      const r = this.world.collision.resolve(pos.x + D.vx * dt, pos.z + D.vz * dt, 0.35, PERSON_SHOVES);
      this.collider.disabled = false;
      pos.x = r.x; pos.z = r.z;
    }
    const ease = (x) => x * x * (3 - 2 * x);
    const over = D.t < FALL ? ease(D.t / FALL) : D.t < FALL + LIE ? 1 : 1 - ease(Math.min(1, (D.t - FALL - LIE) / GET_UP));
    pos.y = (this.world.heightAt ? this.world.heightAt(pos.x, pos.z) : 0) + 0.12 * over; // (so they lie on the ground, not in it)
    this.facing = D.face;
    this.collider.x = pos.x;
    this.collider.z = pos.z;
    this.character.update(dt, { speed: 0, camera, facing: D.face });
    applyPose(this.character, 'Fall', { pitch: over * 1.45, facing: D.face, t: D.t });
    if (D.t >= FALL + LIE + GET_UP) {
      resetPose(this.character);
      pos.y = this.world.heightAt ? this.world.heightAt(pos.x, pos.z) : 0;
      this.down = null;
      this.onUp?.(this);
    }
  }

  update(dt, camera, player) {
    const pos = this.object.position;
    if (this.down) return this.updateDown(dt, camera);
    if (this.controlled) {
      this.collider.x = pos.x;
      this.collider.z = pos.z;
      this.speed = THREE.MathUtils.damp(this.speed, this.driveSpeed, 10, dt);
      this.character.update(dt, { speed: this.speed, camera, facing: this.facing, pose: this.pose });
      return;
    }
    const nearPlayer = player.position.distanceTo(pos) < 3;
    if (nearPlayer) {
      // Stop and turn towards the player
      this.target = null;
      this.facing = Math.atan2(-(player.position.x - pos.x), -(player.position.z - pos.z));
    } else if (this.wander > 0) {
      if (!this.target) {
        this.wait -= dt;
        if (this.wait <= 0) {
          const a = Math.random() * Math.PI * 2, r = Math.random() * this.wander;
          this.target = new THREE.Vector2(this.home.x + Math.cos(a) * r, this.home.y + Math.sin(a) * r);
        }
      }
    }
    let speed = 0;
    if (this.target) {
      const dx = this.target.x - pos.x, dz = this.target.y - pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.3) {
        this.target = null;
        this.wait = 2 + Math.random() * 5;
      } else {
        speed = 1.3;
        // Move without our own collider so we don't push ourselves.
        this.collider.disabled = true;
        const res = this.world.collision.resolve(pos.x + (dx / d) * speed * dt, pos.z + (dz / d) * speed * dt, 0.35);
        this.collider.disabled = false;
        if (Math.hypot(res.x - pos.x, res.z - pos.z) < speed * dt * 0.3) this.target = null; // stuck
        pos.x = res.x;
        pos.z = res.z;
        pos.y = this.world.heightAt ? this.world.heightAt(pos.x, pos.z) : 0;
        this.facing = Math.atan2(-dx, -dz);
      }
    }
    this.collider.x = pos.x;
    this.collider.z = pos.z;
    this.speed = THREE.MathUtils.damp(this.speed, speed, 8, dt);
    this.character.update(dt, { speed: this.speed, camera, facing: this.facing });
  }

  nextLine() {
    const lines = this.def.lines || [];
    if (!lines.length) return null;
    const line = lines[this.lineIndex % lines.length];
    this.lineIndex++;
    return line;
  }
}
