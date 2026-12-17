import * as THREE from 'three';
import { VEHICLE_TYPES } from '../vehicleSim.js';
import { WASH, pickCars, washPay, washSpots } from './carWashRules.js';
import { bonusTime } from './doors.js';
import { sfx } from '../sfx.js';

const SUDS = 14; // bubbles on a side you've washed

/**
 * Washing cars: a bucket and sponge from Raj, and four parked cars round the estate. The catch is the
 * elbow grease: it's on foot, round all four sides of each, standing still while you scrub. Drive one
 * off and there's nothing to wash, so there's no pay for it either.
 */
export class CarWash {
  constructor(jobs) {
    this.jobs = jobs;
    this.name = 'car washing';
    this.kind = 'wash';
    this.route = [];
    this.hint = 'Go to the car with the orange light, then V scrubs each side of it';
    this.unable = 'Car washing: on foot only';
    this.act = 'scrub';
    this.button = 'Scrub';
    this.suds = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.07, 1), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35 }), SUDS * 4);
    this.suds.name = 'job-suds';
    this.suds.frustumCulled = false; // (they go from car to car)
    jobs.scene.add(this.suds);
    this.end();
  }

  /** What Raj tells you about it (null: not at this shop). */
  offer(from) {
    return this.round(from) && {
      name: 'Wash some cars', pay: washPay(),
      brief: `${WASH.cars} cars round here want a wash. ${WASH.perCar}p each, and ${WASH.bonus}p on top if you're quick. Here's the catch: it's all elbow grease. You're on foot with a bucket, and I want all four sides done, front and back as well. And if you drive one off, you're not getting paid for it.`,
    };
  }

  type(slot) {
    return VEHICLE_TYPES[slot.van ? 'van' : 'car'];
  }

  /** Four parked cars you can get all the way round, or null. */
  round(from) {
    const { world, vehicles } = this.jobs, b = world.bounds, col = world.collision;
    const cars = vehicles.slots.filter((s) => !vehicles.live.has(s.id) && s.x > b.minX + 10 && s.x < b.maxX - 10 && s.z > b.minZ + 10 && s.z < b.maxZ - 10);
    return pickCars(cars, from, (s) => washSpots(s, this.type(s)).every((q) => col.isFree(q.x, q.z, 0.3)));
  }

  /** from: the shop's door. Returns what Raj says, or null if there's nothing to wash. */
  start(from) {
    const round = this.round(from);
    if (!round) return null;
    this.left = round.map((slot) => ({ slot, x: slot.x, z: slot.z, sides: washSpots(slot, this.type(slot)) }));
    this.route = [...this.left];
    this.total = round.length;
    this.washed = this.earned = this.t = 0;
    this.time = bonusTime(round, from, WASH);
    this.goal = this.left[0];
    this.suds.count = 0;
    this.suds.visible = true;
    return 'Sound. Bucket and sponge are by the door. Front and back, remember.';
  }

  end() {
    this.release();
    this.left = [];
    this.goal = null;
    this.suds.visible = false;
  }

  release() {
    if (this.scrub) this.jobs.player.frozen = false;
    this.scrub = null;
  }

  /** On foot, with your hands free. */
  get able() {
    return !this.jobs.vehicles.active;
  }

  /** You've travelled on the map: no bonus for that. */
  cheated() {
    this.time = 0;
  }

  target(p) {
    if (this.scrub) return null;
    const near = nearest(this.left.flatMap((c) => c.sides), p);
    return near && near.d < (this.able ? WASH.reach : WASH.notice) ? near.at : null;
  }

  use(side) {
    const { player } = this.jobs, car = this.left.find((c) => c.sides.includes(side));
    this.scrub = { car, side, t: 0, rub: 0 };
    player.velocity.set(0, 0, 0);
    player.facing = Math.atan2(side.nx, side.nz); // (towards the car)
    player.frozen = true;
  }

  /** Returns true when it's all done. running: false with a menu open, indoors… (the clock stops). */
  update(dt, { p, running }) {
    // one of them gone (you've nicked it, or it's been driven into): nothing there to wash
    const { live } = this.jobs.vehicles;
    for (const c of this.left) {
      const v = live.get(c.slot.id);
      if (!v || Math.hypot(v.state.x - c.x, v.state.z - c.z) < 0.6) continue;
      if (this.scrub?.car === c) this.release();
      this.left = this.left.filter((o) => o !== c);
      this.suds.count = 0;
      this.jobs.hud.toast('That car\'s been moved. No pay for that one.');
    }
    if (!this.left.length) {
      const quick = this.washed === this.total && this.t <= this.time;
      if (quick) { this.jobs.money.earn(WASH.bonus); this.earned += WASH.bonus; }
      this.jobs.report({ a: 'done', q: quick ? 1 : 0 });
      this.jobs.done(this.washed ? 'All clean!' : 'Nothing washed', this.earned, quick ? 'Nice and quick: bonus included' : this.washed ? 'No bonus this time, but they\'re gleaming' : 'You\'re meant to wash them, not drive them');
      return true;
    }
    if (running || this.scrub) this.t += dt;
    if (this.scrub) this.scrubbing(dt);
    // the light's on the nearest side left of the car you're on, or of the nearest car
    const begun = this.left.find((c) => c.sides.length < 4);
    this.goal = nearest(begun ? begun.sides : this.left.flatMap((c) => c.sides), p)?.at || null;
    return false;
  }

  scrubbing(dt) {
    const s = this.scrub, { money, hud, player } = this.jobs;
    if (player.health.down) { this.scrub = null; return; } // (you've been knocked out: health.js has you now)
    s.t += dt;
    if (s.t > s.rub) { s.rub += 0.3; sfx.whoosh?.(); player.character?.trigger?.('Use'); }
    if (s.t < WASH.scrub) return;
    this.lather(s.car, s.side);
    s.car.sides = s.car.sides.filter((q) => q !== s.side);
    this.release();
    if (s.car.sides.length) return;
    this.left = this.left.filter((c) => c !== s.car);
    this.washed++;
    this.jobs.report({ a: 'do', i: this.route.indexOf(s.car) });
    money.earn(WASH.perCar);
    this.earned += WASH.perCar;
    sfx.ui('confirm');
    if (this.left.length) hud.pop(`+${WASH.perCar}p`);
    this.rinse = true; // (the bubbles go when you start the next one)
  }

  /** Bubbles on the side you've just done. */
  lather(car, side) {
    if (this.rinse) { this.suds.count = 0; this.rinse = false; }
    const { length, width } = this.type(car.slot), onSide = Math.abs((side.x - car.x) * -Math.sin(car.slot.rot) + (side.z - car.z) * -Math.cos(car.slot.rot)) < 0.1;
    const span = onSide ? length * 0.8 : width * 0.8, y = this.jobs.world.heightAt(car.x, car.z);
    for (let i = 0; i < SUDS; i++) {
      const a = (Math.random() - 0.5) * span, up = 0.4 + Math.random() * 0.55;
      _m.makeScale(1, 1, 1).scale(_s.setScalar(0.5 + Math.random()));
      _m.setPosition(side.x - side.nx * 0.52 + side.nz * a, y + up, side.z - side.nz * 0.52 - side.nx * a);
      this.suds.setMatrixAt(this.suds.count++, _m);
    }
    this.suds.instanceMatrix.needsUpdate = true;
  }

  /** For the panel: [title, how far, the clock]. */
  get status() {
    const s = Math.max(0, Math.ceil(this.time - this.t));
    return ['Car washing', `${this.washed}/${this.total}`, s ? `Bonus ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : 'No bonus'];
  }

  get stops() {
    return this.left;
  }
}

function nearest(list, p) {
  let at = null, d = Infinity;
  for (const q of list) { const r = Math.hypot(q.x - p.x, q.z - p.z); if (r < d) { d = r; at = q; } }
  return at && { at, d };
}

const _m = new THREE.Matrix4(), _s = new THREE.Vector3();
