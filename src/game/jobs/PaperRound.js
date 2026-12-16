import * as THREE from 'three';
import { PAPER, bonusTime, frontDoors, inReach, pickRound, roundPay } from './paperRules.js';
import { sfx } from '../sfx.js';

const FLIGHT = 0.55; // s from your hand to the doorstep
const MARK = '#ff9d2e';

/**
 * The paper round: a bag of papers from Raj, eight houses round the estate, and V lobs one at the
 * door as you ride past. It's pedal bikes only, which is the catch: not on foot, and nothing with a
 * motor. A column of light shows where to go next (a bike, if you're not on one, then the nearest
 * house), all the houses are on the minimap, and you can do them in any order.
 */
export class PaperRound {
  constructor(jobs) {
    this.jobs = jobs;
    this.name = 'paper round';
    this.hint = 'Get on a pedal bike (the orange light), then V throws a paper at each door';
    this.unable = 'Papers: pedal bike only';
    this.doors = null; // every front door you could get to (worked out the first time)
    // what it's drawn with, made once: the papers, and the column and ring on the next house
    const roll = new THREE.CylinderGeometry(0.045, 0.045, 0.3, 8).rotateZ(Math.PI / 2);
    this.papers = new THREE.InstancedMesh(roll, new THREE.MeshStandardMaterial({ color: '#e8e4d8', roughness: 0.9 }), PAPER.papers);
    this.papers.frustumCulled = false; // (they're spread over the estate)
    this.papers.castShadow = true;
    const glow = (opacity) => new THREE.MeshBasicMaterial({ color: MARK, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 40, 24, 1, true).translate(0, 20, 0), glow(0.22));
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.75, 1, 32).rotateX(-Math.PI / 2), glow(0.85));
    for (const [m, n] of [[this.papers, 'job-papers'], [this.beam, 'job-marker'], [this.ring, 'job-marker']]) {
      m.name = n;
      m.visible = false;
      jobs.scene.add(m);
    }
    this.beam.renderOrder = this.ring.renderOrder = 4;
    this.end();
  }

  /** What Raj tells you about it (null: not at this shop). */
  offer(from) {
    return this.round(from) && {
      name: 'Paper round', pay: roundPay(),
      brief: `${PAPER.papers} papers for ${PAPER.papers} houses. ${PAPER.perPaper}p each, and ${PAPER.bonus}p on top if you're quick. Here's the catch: it's pedal bikes only. Not on foot, and no Sur-Rons, no mopeds, nothing with a motor. There's normally a bike outside.`,
    };
  }

  /** On a pedal bike, and steering it. */
  get able() {
    return this.jobs.vehicles.driving?.type.kind === 'pedal';
  }

  /** The nearest pedal bike nobody's on, or null: { x, z } where it is, or where it's kept (`home`). */
  bike(p, home = false, within = Infinity) {
    const { vehicles, bikes } = this.jobs;
    let best = null, bd = within;
    for (const { id, slot, type } of bikes.entries) {
      if (type.kind !== 'pedal') continue;
      const v = vehicles.live.get(id), at = home || !v ? slot : v.state, r = Math.hypot(at.x - p.x, at.z - p.z);
      if (r < bd && (home || !v || v.driver === null)) { bd = r; best = at; }
    }
    return best;
  }

  /** A round from this shop's door, or null: some shops are off the edge of the map, with no houses to go to, or have no pedal bike by them. */
  round(from) {
    const { world } = this.jobs;
    if (!this.bike(from, true, PAPER.bike)) return null;
    this.doors ||= frontDoors(world.features.buildings, (x, z, nx, nz) => {
      const b = world.bounds;
      return x > b.minX + 10 && x < b.maxX - 10 && z > b.minZ + 10 && z < b.maxZ - 10
        && !!world.roadIndex.nearest(x + nx * 5, z + nz * 5, 6); // (a street or a path out the front)
    });
    return pickRound(this.doors, from);
  }

  /** from: the shop's door. Returns what Raj says, or null if there's no round to be had. */
  start(from) {
    const round = this.round(from);
    if (!round) return null;
    this.left = round;
    this.total = round.length;
    this.earned = 0;
    this.t = 0;
    this.riding = false; // (the clock's not running till you've got a bike)
    this.time = bonusTime(round, from);
    this.flying = [];
    this.next = this.goal = round[0];
    this.papers.count = 0;
    this.papers.visible = this.beam.visible = this.ring.visible = true;
    return 'Sound. Here\'s your bag. Pedal bike, remember. And mind the windows.';
  }

  end() {
    this.left = [];
    this.flying = [];
    this.next = this.goal = null;
    this.papers.visible = this.beam.visible = this.ring.visible = false;
  }

  get on() {
    return this.left.length > 0 || this.flying.length > 0;
  }

  /** You've travelled on the map: no bonus for that. */
  cheated() {
    if (this.on && this.riding) this.time = 0;
  }

  /** Can you throw one from here? (A door that wants it, close enough.) */
  target(p) {
    return this.left.length ? inReach(this.left, p.x, p.z) : null;
  }

  throwTo(door, p) {
    this.left = this.left.filter((d) => d !== door);
    const y = this.jobs.world.heightAt(door.x, door.z) + 0.05;
    this.flying.push({ i: this.papers.count++, t: 0, from: [p.x, p.y + 1.3, p.z], to: [door.x, y, door.z], yaw: Math.random() * 6 });
    this.place(this.flying.at(-1));
    sfx.whoosh();
  }

  place(f) {
    const k = Math.min(1, f.t / FLIGHT), [x0, y0, z0] = f.from, [x1, y1, z1] = f.to;
    _p.set(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k + Math.sin(k * Math.PI) * 1.4, z0 + (z1 - z0) * k);
    _q.setFromEuler(_e.set(0, f.yaw + k * 9, (1 - k) * 14));
    this.papers.setMatrixAt(f.i, _m.compose(_p, _q, _one));
    this.papers.instanceMatrix.needsUpdate = true;
  }

  /** Returns true when the round's over. running: false with a menu open, indoors… (the clock stops). */
  update(dt, { p, running }) {
    const { money, hud, world } = this.jobs;
    const { able } = this;
    this.riding ||= able;
    if (running && this.riding && this.left.length) this.t += dt;
    for (const f of this.flying) {
      f.t += dt;
      this.place(f);
      if (f.t < FLIGHT) continue;
      sfx.land();
      money.earn(PAPER.perPaper);
      this.earned += PAPER.perPaper;
      if (this.left.length) hud.pop(`+${PAPER.perPaper}p`);
    }
    this.flying = this.flying.filter((f) => f.t < FLIGHT);
    if (!this.on) {
      const quick = this.t <= this.time;
      if (quick) { money.earn(PAPER.bonus); this.earned += PAPER.bonus; }
      this.jobs.done('Round done!', this.earned, quick ? 'Nice and quick: bonus included' : 'No bonus this time, but a paid round\'s a paid round');
      return true;
    }
    // the nearest one left is next; the marker's on that, or on a bike if you need one
    let bd = Infinity;
    for (const d of this.left) { const r = Math.hypot(d.x - p.x, d.z - p.z) + (d === this.next ? -8 : 0); if (r < bd) { bd = r; this.next = d; } }
    this.beam.visible = this.ring.visible = this.left.length > 0;
    this.goal = this.left.length ? (!able && this.bike(p)) || this.next : null;
    if (this.goal) {
      const { x, z } = this.goal, y = world.heightAt(x, z) + 0.08;
      for (const m of [this.beam, this.ring]) { m.position.set(x, y, z); m.updateMatrixWorld(); }
    }
    return false;
  }

  /** For the panel: [title, how far, the clock]. */
  get status() {
    const s = Math.max(0, Math.ceil(this.time - this.t));
    if (!this.riding) return ['Paper round', `0/${this.total}`, 'Get a pedal bike'];
    return ['Paper round', `${this.total - this.left.length}/${this.total}`, s ? `Bonus ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : 'No bonus'];
  }

  get stops() {
    return this.left;
  }
}

const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _m = new THREE.Matrix4(), _one = new THREE.Vector3(1, 1, 1);
