import * as THREE from 'three';
import { Item } from '../playground/equipment.js';
import { sfx } from '../sfx.js';
import { SEARCH_REACH } from './rules.js';

const PREP = { den: 'in', logs: 'behind', bush: 'in' };

/**
 * A hiding spot (src/world/hideouts.js builds them): a stick den, a log pile or a clump of
 * bushes. F next to it crawls in ("F hide in the den"): you sit tucked inside until F again.
 * Anyone in one is hidden while a game of hide and seek is on, and a seeker has to come and
 * look ("F look behind the log pile").
 *
 * It's a PlayKit item, so being in one goes online like a seat on a bench (`r: 'hide:7/0'`)
 * and everyone puts you in the same den.
 */
export class Hideout extends Item {
  constructor(kit, def, id) {
    super(kit, def, id);
    this.kind = def.kind;
    this.name = def.name;
    this.main = def.main;
    this.prep = PREP[def.kind] || 'in';
    this.seat = def.seat;
    this.doors = def.doors;
    this.occ = [null];
    this.radius = 3;
    this.rustleAt = 0;
    for (const d of def.doors) {
      this.spots.push({
        x: d.x, z: d.z, y: d.y, r: 1.7, slot: 0, item: this,
        label: `hide ${this.prep} ${this.name}`,
        act: () => kit.start(new HideRide(kit, this)),
        when: () => !kit.hideGame?.searching, // (a seeker gets "look in…" instead: dynamicSpot)
      });
    }
  }

  /** "in the den", "behind the log pile" */
  get where() {
    return `${this.prep} ${this.name}`;
  }

  anchor(slot, a) {
    const s = this.seat;
    a.x = s.x; a.y = s.y; a.z = s.z; a.facing = s.facing; a.pitch = 0; a.roll = 0; a.pose = 'Sit'; a.hands = 'lap'; a.speed = 0;
    return a;
  }

  control(slot, ctx) {
    if (ctx.f) {
      this.leave();
      return '';
    }
    const game = this.kit.hideGame;
    return game?.on ? `Hiding ${this.where} · F come out` : `You're ${this.where} · F come out`;
  }

  /** Out of the opening nearest where you're facing. */
  leave() {
    const d = this.doors[0];
    this.kit.stand([d.x, d.z], Math.atan2(-(d.x - this.seat.x), -(d.z - this.seat.z)));
  }

  /** A seeker close by: "F look in the den" (whether anyone's in it or not). */
  dynamicSpot(x, z) {
    const game = this.kit.hideGame;
    if (!game?.searching) return null;
    let d = Math.hypot(x - this.x, z - this.z);
    for (const o of this.doors) d = Math.min(d, Math.hypot(x - o.x, z - o.z));
    if (d > SEARCH_REACH) return null;
    return { label: `look ${this.where}`, act: () => game.search(this), dist: d, item: this };
  }

  /** Leaves fly and the branches crackle: someone's in here. */
  rustle(strong = false) {
    const p = { x: this.x, y: this.seat.y + 0.8, z: this.z };
    this.kit.puffs?.puff(p, this.kind === 'bush' ? LEAF : TWIG, strong ? 22 : 12);
    sfx.at(p, { ref: 3, max: 45 }).rustle?.(strong);
  }

  buddyJob() {
    return { kind: 'watch' };
  }
}

/** You, tucked in a hiding spot. */
export class HideRide {
  constructor(kit, item) {
    this.kit = kit;
    this.item = item;
    this.pose = 'Sit';
    item.occ[0] = 'me';
    sfx.rustle?.();
    kit.hideGame?.hid?.(item);
  }

  anchor(a) { return this.item.anchor(0, a); }
  control(dt, ctx) { return this.item.control(0, ctx, dt); }
  end() { if (this.item.occ[0] === 'me') this.item.occ[0] = null; }
  net() { return { r: `${this.item.id}/0` }; }
  buddyJob() { return { kind: 'watch' }; }
}

const LEAF = [new THREE.Color('#6f8f3a'), new THREE.Color('#8aa04a'), new THREE.Color('#5b7a2e')];
const TWIG = [new THREE.Color('#7a6248'), new THREE.Color('#8f7a52'), new THREE.Color('#6f8f3a')];

/** Little bursts of leaves and bits of twig, a few at a time (one Points object, reused). */
export class LeafPuffs {
  constructor(parent, max = 96) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    this.points = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.09, vertexColors: true }));
    this.points.name = 'leaf-puffs';
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.next = 0;
    this.alive = 0;
    parent.add(this.points);
  }

  puff(p, colors, n = 12) {
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next = (this.next + 1) % this.max;
      const a = Math.random() * Math.PI * 2, s = 0.6 + Math.random() * 1.4;
      this.pos.set([p.x + Math.cos(a) * 0.5, p.y + Math.random() * 0.5, p.z + Math.sin(a) * 0.5], i * 3);
      this.vel.set([Math.cos(a) * s, 1.2 + Math.random() * 1.8, Math.sin(a) * s], i * 3);
      const c = colors[k % colors.length];
      this.col.set([c.r, c.g, c.b], i * 3);
      this.life[i] = 0.9 + Math.random() * 0.6;
    }
    this.points.geometry.attributes.color.needsUpdate = true;
    this.alive = 2;
    this.points.visible = true;
  }

  update(dt) {
    if (this.alive <= 0) return;
    this.alive -= dt;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { this.pos[i * 3 + 1] = -1e4; continue; }
      this.life[i] -= dt;
      const j = i * 3;
      this.vel[j + 1] -= 4 * dt; // leaves fall slowly
      this.vel[j] *= 1 - dt * 1.5; this.vel[j + 2] *= 1 - dt * 1.5;
      this.pos[j] += this.vel[j] * dt; this.pos[j + 1] += this.vel[j + 1] * dt; this.pos[j + 2] += this.vel[j + 2] * dt;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    if (this.alive <= 0) this.points.visible = false;
  }
}
