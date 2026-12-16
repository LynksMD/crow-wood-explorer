import { buildShepVan, VAN } from './model.js';
import { buildTent, TENT } from './tent.js';
import { lampLight } from '../../world/props.js';
import { CollisionWorld } from '../../world/collision.js';
import { VEHICLE_TYPES, fitsAt } from '../vehicleSim.js';
import { sfx } from '../sfx.js';
import { kerbSpot, tentSpots, toLocal, toWorld } from './spots.js';

/**
 * Shep's van: wherever Shep is, his red van with the white racing stripes isn't far away.
 *
 *  - Play as Shep and the van is parked by the nearest road near you (or on the grass if there's no
 *    road close by). It's yours: F gets straight in, no breaking in, and it drives like any van
 *    (src/game/Vehicles.js treats it as a one-off vehicle with its own model, id SHEP_VAN_ID).
 *  - Wander off (or travel by the map) more than FOLLOW_FAR from it and it turns up near you again.
 *  - The tent lives in the boot: stand at the back of the van and F lifts the tailgate and pitches
 *    the tent beside it (it inflates: it's an air tent), with the camp table and chair. Inside the
 *    tent F has a kip (stamina full); next to it F packs it away into the boot again.
 *  - Online, the van is shared like any car someone has driven (others have to break into it); the
 *    tent is just in your own game.
 *  - Switch to someone else and the van goes with Shep (it's removed once you're out of it).
 */

export const SHEP_VAN_ID = 2990; // (under the traffic ids, 3000+, and the server's 4096)
export const OWNER = 'shep';
/** Handles like the other vans, but it's a shorter one (4.9 m, 3.18 m between the axles). */
export const SHEP_VAN_TYPE = { ...VEHICLE_TYPES.van, length: VAN.length, wheelbase: VAN.wheelbase, cgFront: 1.45, circles: [1.42, 0, -1.42] };
const FOLLOW_FAR = 160; // m
const KIP_REACH = 0.25; // how far inside the tent's walls counts as "in the tent"
const PACK_REACH = 1.3;
const PACK_VAN_RANGE = 35; // m: the tent goes back in the boot, so the van has to be about
const BOOT_OPEN = 1.6; // s the tailgate stays up

export class ShepVan {
  constructor({ vehicles, world, scene, player, hud }) {
    Object.assign(this, { vehicles, world, scene, player, hud });
    this.mine = false; // playing as Shep
    this.placed = false; // I put the van in the world (so it goes when I stop being Shep)
    this.model = null; // the van model the live Vehicle is drawing (its build())
    this.boot = { t: 0, hold: 0 }; // tailgate: 0 shut … 1 up
    this.tent = null; // { group, x, z, yaw, inflate, packing, solid }
    this.slot = {
      id: SHEP_VAN_ID, x: 0, z: 0, rot: 0, van: true, color: '#9b1b24', colliders: [],
      custom: {
        label: "Shep's van",
        type: SHEP_VAN_TYPE,
        build: () => (this.model = buildShepVan()),
        owned: () => this.mine,
        keep: () => this.mine, // (never tidied away while Shep's about)
      },
    };
    vehicles.extraSlots.set(SHEP_VAN_ID, this.slot);
  }

  get van() {
    return this.vehicles.live.get(SHEP_VAN_ID) || null;
  }

  /** The player's character changed (and at the start). */
  setCharacter(id) {
    const was = this.mine;
    this.mine = id === OWNER;
    if (this.mine && !was) this.arrive();
    if (!this.mine && was) this.leave();
  }

  /** Parks the van near Shep (a fresh one, or moves it). Returns false if there was nowhere to put it. */
  arrive() {
    const p = this.where();
    const spot = this.findSpot(p.x, p.z, this.player.facing || 0);
    if (!spot) return false;
    this.packTent(true);
    Object.assign(this.slot, { x: spot.x, z: spot.z, rot: spot.yaw });
    const existing = this.van;
    const v = existing || this.vehicles.vehicle(SHEP_VAN_ID);
    if (!v) return false;
    if (existing) {
      Object.assign(v.state, { x: spot.x, z: spot.z, yaw: spot.yaw, vx: 0, vz: 0, yawRate: 0, steer: 0 });
      v.ground = null;
      v.placeSolid();
      v.sync(0);
    }
    v.locked = true; // (to everyone else)
    v.left = true;
    v.touched = performance.now() / 1000;
    this.placed = true;
    this.vehicles.report(v); // where it is, for the lobby
    return true;
  }

  /** Where Shep is (inside a shop: its door, like Vehicles.anyoneNear). */
  where() {
    return this.vehicles.here || this.player.position;
  }

  /** No longer Shep: the van goes (once nobody's in it). */
  leave() {
    this.packTent(true);
    const v = this.van;
    if (!v || !this.placed) return;
    if (v.driver !== null) return; // update() removes it once it's empty
    this.vehicles.respawn(v);
    this.placed = false;
  }

  /** A kerbside spot by the nearest road, else a clear patch of ground near (x, z). */
  findSpot(x, z, facing) {
    const col = this.world.collision, T = SHEP_VAN_TYPE;
    const ok = (s) => fitsAt(col, T, s.x, s.z, s.yaw) && !this.vehicles.onPlatform(s.x, s.z) && Math.hypot(s.x - x, s.z - z) > 3.5;
    const near = this.world.roadIndex.nearest(x, z, 45, (r) => r.kind === 'minor' || r.kind === 'service' || r.kind === 'major');
    if (near) {
      const s = kerbSpot(near.road, x, z, CollisionWorld.closest, ok);
      if (s) return s;
    }
    // the grass: a few metres off to Shep's side, facing the way he is
    for (const d of [5, 7, 9, 12]) {
      for (const a of [Math.PI / 2, -Math.PI / 2, Math.PI, 0, Math.PI / 4, -Math.PI / 4]) {
        const ang = facing + a;
        const s = { x: x - Math.sin(ang) * d, z: z - Math.cos(ang) * d, yaw: facing };
        if (ok(s)) return s;
      }
    }
    return null;
  }

  /* ---------------------------------------------------------------- per frame */

  update(dt) {
    const v = this.van;
    if (v && this.model) {
      this.model.night(lampLight.value);
      // tailgate: up while you're at the boot, then down again
      const b = this.boot;
      b.hold = Math.max(0, b.hold - dt);
      const target = b.hold > 0 ? 1 : 0;
      b.t += Math.sign(target - b.t) * Math.min(Math.abs(target - b.t), dt * 1.6);
      this.model.tailgate.open(ease(b.t));
      this.model.bag.visible = b.t > 0.35 && !this.tent;
      this.model.boot.visible = b.t > 0.01;
    }
    if (this.mine) {
      const p = this.where();
      this.retry = Math.max(0, (this.retry || 0) - dt);
      const lost = !v || (v.driver === null && !this.vehicles.driving && !this.vehicles.breakIn && Math.hypot(v.state.x - p.x, v.state.z - p.z) > FOLLOW_FAR);
      if (lost && this.retry === 0) {
        if (this.arrive()) { if (v) this.hud.toast("Shep's van isn't far.", 2000); }
        else this.retry = 2; // (nowhere to park here: look again in a moment)
      }
    } else if (this.placed && v && v.driver === null) {
      this.vehicles.respawn(v);
      this.placed = false;
    }
    this.updateTent(dt);
  }

  updateTent(dt) {
    const t = this.tent;
    if (!t) return;
    if (t.packing) {
      t.inflate = Math.max(0, t.inflate - dt / 1.1);
      if (t.inflate <= 0) { this.removeTent(); return; }
    } else if (t.inflate < 1) {
      t.inflate = Math.min(1, t.inflate + dt / 2.2);
    }
    const k = ease(t.inflate);
    t.group.scale.set(0.92 + 0.08 * k, Math.max(0.02, k), 0.95 + 0.05 * k);
  }

  /**
   * On foot, as Shep: the tent (kip / pack away) and the boot (get the tent out). Returns a prompt,
   * or '' to let the van's own "F get in your van" through.
   */
  interact(fPressed) {
    if (!this.mine || this.vehicles.active) return '';
    const p = this.player.position;
    const t = this.tent;
    if (t && !t.packing) {
      const l = toLocal(p.x, p.z, t.x, t.z, t.yaw);
      const out = Math.max(Math.abs(l.x) - TENT.half, TENT.front - l.z, l.z - TENT.back); // < 0 inside
      if (out < -KIP_REACH && t.inflate >= 1) {
        if (fPressed) this.kip();
        return 'F have a kip in the tent';
      }
      if (out < PACK_REACH) {
        if (fPressed) this.packTent();
        return 'F pack the tent away';
      }
    }
    const v = this.van;
    if (!v || v.driver !== null || t) return '';
    const l = toLocal(p.x, p.z, v.state.x, v.state.z, v.state.yaw);
    if (l.z > VAN.length / 2 - 0.3 && l.z < VAN.length / 2 + 1.5 && Math.abs(l.x) < 1.0) { // at the back
      if (fPressed) this.pitch();
      return 'F get the tent out of the boot';
    }
    return '';
  }

  kip() {
    const pl = this.player;
    pl.stamina = 1;
    pl.winded = false;
    pl.character?.trigger?.('Use');
    this.hud.toast('Shep has a quick kip in the tent. Fully rested.', 2600);
  }

  /** Out of the boot and up beside the van. */
  pitch() {
    const v = this.van;
    if (!v) return;
    this.boot.hold = BOOT_OPEN;
    sfx.door();
    const col = this.world.collision;
    // on the grass (not the road, a pavement or a car park), clear of everything, flat enough
    const free = (x, z) => this.vehicles.surface(x, z) === 'grass' && col.isFree(x, z, 0.5) && !this.vehicles.onPlatform(x, z);
    const spot = tentSpots(v.state, VAN, TENT).find((s) => s.points.every(([x, z]) => free(x, z)) && flatEnough(this.world, s.points));
    if (!spot) {
      this.hud.toast('No room to pitch the tent here. Find a flat bit of grass.', 2600);
      return;
    }
    const group = buildTent(spot.camp);
    group.position.set(spot.x, this.world.heightAt(spot.x, spot.z), spot.z);
    group.rotation.y = spot.yaw;
    group.scale.set(0.92, 0.02, 0.95);
    this.scene.add(group);
    this.tent = { group, x: spot.x, z: spot.z, yaw: spot.yaw, inflate: 0, packing: false, solid: this.addWalls(spot) };
    this.player.character?.trigger?.('Use');
    this.hud.toast('Tent out of the boot. Pumping it up…', 2200);
  }

  /** Back in the boot (silent: no toast, e.g. when the van moves on). */
  packTent(silent = false) {
    const t = this.tent;
    if (!t || t.packing) return;
    if (silent) { this.removeTent(); return; }
    const v = this.van;
    if (!v || Math.hypot(v.state.x - t.x, v.state.z - t.z) > PACK_VAN_RANGE) {
      this.hud.toast("The van's too far away to put the tent back in the boot.", 2600);
      return;
    }
    t.packing = true;
    this.boot.hold = BOOT_OPEN + 0.6;
    this.player.character?.trigger?.('Use');
    this.hud.toast('Tent packed away in the boot.', 2000);
  }

  removeTent() {
    const t = this.tent;
    if (!t) return;
    t.group.removeFromParent();
    t.group.userData.dispose?.();
    const dyn = this.world.collision.dynamic;
    for (const c of t.solid) {
      c.disabled = true;
      const i = dyn.indexOf(c);
      if (i >= 0) dyn.splice(i, 1);
    }
    this.tent = null;
  }

  /** Collision for the tent's walls (the door at the front left open, so you can walk in). */
  addWalls(spot) {
    const col = this.world.collision;
    const out = [];
    const add = (x, z) => {
      const [wx, wz] = toWorld(x, z, spot.x, spot.z, spot.yaw);
      out.push(col.addDynamicCircle(wx, wz, 0.3));
    };
    for (const side of [-1, 1]) {
      for (const z of [-1.5, -0.6, 0.3, 1.2]) add(side * (TENT.half - 0.15), z);
      add(side * 0.98, TENT.front + 0.2);
    }
    for (const x of [-0.75, 0, 0.75]) add(x, TENT.back - 0.25);
    return out;
  }
}

function flatEnough(world, points) {
  let lo = Infinity, hi = -Infinity;
  for (const [x, z] of points) {
    const h = world.heightAt(x, z);
    lo = Math.min(lo, h); hi = Math.max(hi, h);
  }
  return hi - lo < 0.7;
}

const ease = (t) => t * t * (3 - 2 * t);
