import * as THREE from 'three';
import { headingToYaw } from '../core/geo.js';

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
  }

  /** Back to the spot they hang about at. */
  goHome() {
    const free = this.world.collision.findFreeSpot(this.home.x, this.home.y, 0.4);
    this.object.position.set(free.x, this.world.heightAt(free.x, free.z), free.z);
    this.target = null;
    this.wait = 2;
  }

  update(dt, camera, player) {
    const pos = this.object.position;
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
