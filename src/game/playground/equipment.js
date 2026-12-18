import * as THREE from 'three';
import * as geo from './geometry.js';
import { sfx } from '../sfx.js';
import { FlipRide } from './flip.js';

/**
 * The working play equipment. Every piece is an Item placed at (x, z) and turned by `rot`
 * (local -z is its "front", as in world/park.js), with:
 *
 *   spots      places to stand to use it: { x, z, y, r, label, act, slot? } ("F sit on the swing")
 *   occ[slot]  who is on each seat: null | 'me' | 'lano' | 'r:<player id>'
 *   update(dt) its physics (a swinging seat, the see-saw beam, the roundabout's spin…)
 *   anchor(slot, a)   where someone on that seat is: position, facing, pitch/roll and pose
 *   control(slot, ctx, dt)  the local player's controls while on it; returns the prompt
 *   auto(slot, dt)    what Lano does on it (pushes off on the see-saw, rocks the springer)
 *   buddyJob(slot)    what Lano does while you're on it (push you, take the other end…)
 *   rideA / applyRide its per-rider state for online players (a swing's angle)
 *   netState / applyNet  shared state for online players (see-saw tilt, roundabout spin)
 *
 * Things you climb on and off (ladders, nets, monkey bars, the porthole) use the rides in
 * rides.js; PlayKit.js ties it together.
 */

export const G = 9.8;

export class Item {
  constructor(kit, def, id) {
    this.kit = kit;
    this.def = def;
    this.id = id;
    this.type = def.type;
    this.x = def.x;
    this.z = def.z;
    this.rot = def.rot || 0;
    // the ground the frame stands on (the static frame is lifted level to it: world/drape.js)
    this.y0 = kit.world?.terrain?.ground?.(this.x, this.z) ?? 0;
    this.c = Math.cos(this.rot);
    this.s = Math.sin(this.rot);
    this.occ = [];
    this.spots = [];
    this.group = null;
    this.radius = 3;
  }

  /** local (lx, lz) → world [x, z] */
  w(lx, lz) {
    return [this.x + lx * this.c + lz * this.s, this.z - lx * this.s + lz * this.c];
  }

  /** local point → world Vector3 */
  P(lx, ly, lz) {
    const [x, z] = this.w(lx, lz);
    return new THREE.Vector3(x, this.y0 + ly, z);
  }

  /** world → local [lx, lz] */
  local(wx, wz) {
    const dx = wx - this.x, dz = wz - this.z;
    return [dx * this.c - dz * this.s, dx * this.s + dz * this.c];
  }

  /** The yaw of someone facing local direction (ldx, ldz). */
  yaw(ldx, ldz) {
    const wx = ldx * this.c + ldz * this.s, wz = -ldx * this.s + ldz * this.c;
    return Math.atan2(-wx, -wz);
  }

  makeGroup() {
    const g = new THREE.Group();
    g.name = `play:${this.id}`;
    g.position.set(this.x, this.y0, this.z);
    g.rotation.y = this.rot;
    this.kit.group.add(g);
    this.group = g;
    return g;
  }

  addSpot(lx, lz, label, act, { r = 0.9, y = 0, slot = null } = {}) {
    const [x, z] = this.w(lx, lz);
    const s = { x, z, y: this.y0 + y, r, label, act, slot, item: this };
    this.spots.push(s);
    return s;
  }

  free(slot) {
    return !this.occ[slot];
  }

  /** Stand up and step off at local (lx, lz), facing the item's front. */
  stepOff(lx, lz, facing = this.rot) {
    this.kit.stand(this.w(lx, lz), facing);
  }

  update() {}
}

/* ------------------------------------------------------------------ swings */

/**
 * A swing frame's seats (red steel or log A-frames; also the rope frame's nest swing).
 * Each seat is a pendulum. On it: W pumps (higher), S slows you down, Space lets go at
 * the top of the swing (your best distance is kept), F gets off.
 *
 * Mega swing (the mini-game): sat still, hold S to dig your heels in and walk the swing right
 * back. Let go from far enough back and it's a mega swing: wilder, higher, and Space flings
 * you off in a backflip (flip.js). Furthest fling is kept. A mega swing has no top: keep
 * pumping W and it goes right over the bar, loop after loop, faster each time, so you can
 * build as much power as you dare before you let go.
 */
const PULL_MAX = -1.45; // rad: as far back as you can walk the seat
const MEGA_FROM = -0.75; // let go from further back than this: a mega swing
const MEGA_BOOST = 1.9; // you push off the seat with everything you've got
const MEGA_LAUNCH = 30; // m/s: the hardest you can be flung off; the swing tops out spinning that fast
const megaWMax = (s) => MEGA_LAUNCH / (s.l * MEGA_BOOST); // rad/s
const TAU = Math.PI * 2;
const wrap = (a) => a - TAU * Math.round(a / TAU); // to -π..π
export class SwingSet extends Item {
  constructor(kit, def, id) {
    super(kit, def, id);
    const g = this.makeGroup();
    this.seats = def.seats.map((sd, i) => {
      const H = sd.H ?? def.H ?? 2.4, l = sd.l ?? H - 0.48, lz = sd.lz || 0;
      const pivot = new THREE.Group();
      pivot.position.set(sd.lx, H, lz);
      pivot.add(geo.meshOf((b) => geo.swingSeat(b, l, sd.kind, { color: def.color, timber: def.timber }), kit.uniforms));
      g.add(pivot);
      const label = sd.kind === 'cradle' ? 'squeeze into the baby swing' : sd.kind === 'nest' ? 'climb into the nest swing' : 'sit on the swing';
      this.addSpot(sd.lx, lz, label, () => kit.startSeat(this, i), { r: 0.85, slot: i });
      return { ...sd, lz, H, l, pivot, th: 0, w: 0, drive: 0, target: null, prevW: 0 };
    });
  }

  update(dt) {
    this.seats.forEach((s, i) => {
      const who = this.occ[i];
      if (who?.startsWith('r:') && s.target !== null) {
        // someone else's swing: follow the angle their game sends
        const prev = s.th;
        s.th = wrap(s.th + wrap(s.target - s.th) * (1 - Math.exp(-14 * dt))); // the short way round, so loops follow
        s.w = dt > 0 ? wrap(s.th - prev) / dt : 0;
      } else if (s.pull && who === 'me') {
        s.w = 0; // heels in: held where you've walked it to
      } else if (s.th !== 0 || s.w !== 0 || s.drive !== 0) {
        if (!who) s.mega = s.pull = false;
        const damp = !who ? 0.35 : s.mega ? 0.025 : 0.1;
        const n = 3, h = dt / n, th0 = s.th;
        for (let k = 0; k < n; k++) {
          const a = -(G / s.l) * Math.sin(s.th) - damp * s.w + s.drive;
          s.w += a * h;
          s.th += s.w * h;
        }
        s.drive = 0;
        if (s.mega) {
          // no top to a mega swing: over the bar and round again
          const wm = megaWMax(s);
          s.w = Math.max(-wm, Math.min(wm, s.w));
          if (Math.abs(s.th) > Math.PI) {
            s.th = wrap(s.th);
            if (who === 'me') {
              s.loops = (s.loops || 0) + 1;
              this.kit.hud.pop(s.loops === 1 ? 'LOOP!' : `${s.loops}× LOOP!`, 'perfect');
              sfx.whoosh?.();
            }
          }
        } else if (Math.abs(th0) <= 1.35 && Math.abs(s.th) > 1.35) { s.th = Math.sign(s.th) * 1.35; s.w *= -0.25; } // the chains go slack
        else s.th = wrap(s.th); // left up high after a loop: it falls back down round the bar
        if (!who && Math.abs(s.th) < 0.003 && Math.abs(s.w) < 0.02) { s.th = 0; s.w = 0; }
      }
      // a creak at each end of a big swing
      if (who && Math.sign(s.w) !== Math.sign(s.prevW) && Math.abs(s.th) > 0.55) sfx.creak?.();
      if (s.pivot.rotation.x !== s.th) s.pivot.rotation.x = s.th;
      s.lastW = s.prevW;
      s.prevW = s.w;
    });
  }

  anchor(i, a) {
    const s = this.seats[i];
    const ly = s.H - s.l * Math.cos(s.th), lz = s.lz - s.l * Math.sin(s.th);
    const [x, z] = this.w(s.lx, lz);
    a.x = x; a.y = this.y0 + ly; a.z = z;
    a.facing = this.rot; a.pitch = s.th; a.roll = 0; a.pose = 'Sit'; a.hands = 'chains'; a.speed = 0;
    return a;
  }

  control(i, ctx, dt = 1 / 60) {
    const s = this.seats[i];
    const pump = ctx.move.y;
    // mega swing: sat (nearly) still, S walks the seat back, heels dragging
    if (pump < -0.2 && (s.pull || (Math.abs(s.w) < 0.4 && Math.abs(s.th) < 0.25))) {
      if (!s.pull) { s.pull = true; s.mega = false; }
      s.w = 0;
      s.th = Math.max(PULL_MAX, s.th - 0.8 * -pump * dt);
      if (ctx.f) { s.pull = false; s.th = 0; this.stepOff(s.lx, s.lz - 0.85); return ''; }
      const k = s.th / PULL_MAX, bar = '▮'.repeat(Math.round(k * 10)) + '▯'.repeat(10 - Math.round(k * 10));
      return s.th <= MEGA_FROM ? `Pulling back ${bar} · let go of S for a MEGA swing!` : `Pulling back ${bar} · keep going…`;
    }
    if (s.pull) {
      // let go: off you go
      s.pull = false;
      if (s.th <= MEGA_FROM) {
        s.mega = true;
        s.loops = 0;
        this.kit.hud.banner('MEGA SWING!', 'Keep pumping W to loop the bar and build power · Space to let go', 'you', 2600);
        sfx.whoosh?.();
      }
    }
    if (s.mega && Math.abs(s.th) < 0.6 && Math.abs(s.w) < 1.2) s.mega = s.loops = 0; // died down: just a swing again
    // swing your legs in time with the swing: forwards on the way forwards, tucked on the way back
    if (pump > 0.2) s.drive = (Math.abs(s.w) < 0.15 ? 1 : Math.sign(s.w)) * (s.mega ? (s.loops ? 1.4 : 3) : 1.8) * pump; // once it's looping, power builds loop by loop
    else if (pump < -0.2) s.drive = -s.w * 1.6;
    if (ctx.space) { this.jumpOff(i); return ''; }
    if (ctx.f) {
      if (Math.abs(s.th) < 0.3 && Math.abs(s.w) < 1) this.stepOff(s.lx, s.lz - 0.85);
      else this.jumpOff(i);
      return '';
    }
    if (s.mega) {
      // power: how fast you'd be going at the bottom, so the bar fills steadily loop by loop
      const wb = Math.sqrt(s.w * s.w + 2 * (G / s.l) * (1 - Math.cos(s.th)));
      const k = Math.min(1, wb / megaWMax(s)), n = Math.round(k * 10);
      const bar = `Power ${'▮'.repeat(n)}${'▯'.repeat(10 - n)}${s.loops ? ` · ${s.loops} loop${s.loops > 1 ? 's' : ''}` : ''}`;
      const now = s.w > 0.3 && s.th > 0.4 && s.th < 1.1; // on the way up the front: the launch window
      return now ? `${bar} · Space NOW!` : `MEGA SWING · ${bar} · hold W to loop and build power · Space let go · F get off`;
    }
    if (Math.abs(s.th) > 0.5) return 'W higher · Space let go and fly! · F get off';
    return Math.abs(s.w) < 0.4 ? 'W swing · hold S pull back for a mega swing · F get off' : 'W swing · S slow down · Space jump off · F get off';
  }

  /** Let go: fly off with the seat's speed. Forwards from high up is a swing jump, measured from under the beam. */
  jumpOff(i) {
    const s = this.seats[i];
    if (s.mega) return this.megaJump(i);
    const vz = -s.l * Math.cos(s.th) * s.w, vy = s.l * Math.sin(s.th) * s.w;
    const wx = vz * this.s, wz = vz * this.c;
    const [fx, fz] = this.w(s.lx, s.lz);
    const forward = vz < -1.2;
    this.kit.fling(wx, Math.max(0, vy) + 1.8, wz, (pos) => {
      const d = Math.hypot(pos.x - fx, pos.z - fz);
      if (forward && d > 1.5) this.kit.record('swingJump', d, 'Swing jump', ' m', 1);
    });
    if (forward) sfx.whoosh?.();
  }

  /** Off a mega swing: flung with everything you've got, turning over with the swing (a backflip off the front). */
  megaJump(i) {
    const s = this.seats[i];
    s.mega = false;
    s.loops = 0;
    // flung along the way the seat's going: the faster it's looping, the harder
    const vz = -s.l * Math.cos(s.th) * s.w * MEGA_BOOST, vy = s.l * Math.sin(s.th) * s.w * MEGA_BOOST + 1.2;
    const at = this.anchor(i, {});
    const [fx, fz] = this.w(s.lx, s.lz);
    this.kit.start(new FlipRide(this.kit, {
      x: at.x, y: at.y, z: at.z, vx: vz * this.s, vy, vz: vz * this.c,
      facing: this.rot, pitch: s.th, spin: Math.max(-14, Math.min(14, s.w * 1.5)), from: [fx, fz], forward: vz < -1.2,
    }));
    sfx.whoosh?.();
  }

  /** Lano stands behind and gives you a push each time you swing back to him. */
  buddyJob(i) {
    const s = this.seats[i];
    const [x, z] = this.w(s.lx, s.lz + 1.75);
    return {
      kind: 'push', x, z, facing: this.rot,
      say: ['Hold on, I\'ll give you a push!', 'Ready? Up you go!'],
      act: (dt, b) => {
        b.cool -= dt;
        const still = Math.abs(s.th) < 0.05 && Math.abs(s.w) < 0.1;
        const back = s.lastW < 0 && s.w >= 0 && -s.th < 0.9; // just reached the back of the swing, near him
        if (b.cool <= 0 && (still || back)) {
          s.w += still ? 1.6 : 0.85;
          b.cool = 0.6;
          b.pushT = 0.4;
          if (Math.random() < 0.2) b.say(['Higher!', 'Wheee!', 'Hold on tight!'][Math.floor(Math.random() * 3)]);
        }
        b.pushT -= dt;
        return b.pushT > 0 ? 'Push' : null;
      },
    };
  }

  rideA(i) {
    return [Math.round(this.seats[i].th * 1000) / 1000];
  }

  applyRide(i, ra) {
    if (Array.isArray(ra) && Number.isFinite(ra[0])) this.seats[i].target = wrap(ra[0]);
  }
}

/* ------------------------------------------------------------------ see-saw */

/** Two seats on a beam. When your end is on the ground, Space pushes off; with someone on the other end it rocks. */
export class SeeSaw extends Item {
  constructor(kit, def, id) {
    super(kit, def, id);
    const g = this.makeGroup();
    this.pivot = new THREE.Group();
    this.pivot.position.y = 0.45;
    this.pivot.add(geo.meshOf(geo.seesawBeam, kit.uniforms));
    g.add(this.pivot);
    this.max = 0.26; // the beam's tilt when one end is on the ground
    this.a = this.max;
    this.av = 0;
    this.rest = [0, 0];
    this.pivot.rotation.z = this.a;
    for (const i of [0, 1]) this.addSpot(i ? 1.85 : -1.85, 0, 'sit on the see-saw', () => kit.startSeat(this, i), { slot: i, r: 0.95 });
    // solid, but not a fence to climb over: walk round it or sit on an end (issue #84)
    kit.world.collision.addSegment(...this.w(-1.45, 0), ...this.w(1.45, 0), { h: 0.5, vault: false, kind: 'seesaw' });
  }

  /** Is this seat's end on the ground? (seat 0 is the -x end, down when the beam tilts +) */
  down(i) {
    return i === 0 ? this.a >= this.max - 0.03 : this.a <= -this.max + 0.03;
  }

  push(i) {
    this.av = i === 0 ? -1.3 : 1.3;
    this.rest[i] = 0;
    this.kit.share(this);
  }

  update(dt) {
    const w0 = this.occ[0] ? 1 : 0, w1 = this.occ[1] ? 1 : 0;
    const was = this.a;
    this.av += (3.2 * (w0 - w1) * Math.cos(this.a) - 0.3 * this.av) * dt;
    this.a += this.av * dt;
    if (Math.abs(this.a) > this.max) {
      const s = Math.sign(this.a);
      this.a = s * this.max;
      if (this.av * s > 0) {
        if (Math.abs(this.av) > 0.5) sfx.thump?.();
        this.av = -this.av * 0.2;
      }
    }
    for (const i of [0, 1]) {
      if (this.occ[i] === 'lano' && this.down(i)) {
        this.rest[i] += dt;
        if (this.rest[i] > 0.45) this.push(i);
      } else this.rest[i] = 0;
    }
    if (this.a !== was) this.pivot.rotation.z = this.a;
  }

  anchor(i, a) {
    const lx = i ? 1.3 : -1.3, ly = 0.14, c = Math.cos(this.a), s = Math.sin(this.a);
    const [x, z] = this.w(lx * c - ly * s, 0);
    a.x = x; a.y = this.y0 + 0.45 + lx * s + ly * c; a.z = z;
    a.facing = this.yaw(i ? -1 : 1, 0);
    a.pitch = i ? -this.a : this.a;
    a.roll = 0; a.pose = 'Sit'; a.hands = 'handles'; a.speed = 0;
    return a;
  }

  control(i, ctx) {
    const down = this.down(i);
    if ((ctx.space || ctx.move.y > 0.5) && down) this.push(i);
    if (ctx.f) { this.stepOff(i ? 1.3 : -1.3, 0.85); return ''; }
    if (!this.occ[1 - i]) return down ? 'Space push off · F get off (it\'s better with two: L to ask Lano)' : 'F get off';
    return down ? 'Space push off · F get off' : 'F get off';
  }

  buddyJob(i) {
    return this.free(1 - i) ? { kind: 'mount', item: this, slot: 1 - i, say: ['Budge up, I\'ll go on the other end.', 'Bet I can get you higher.'] } : { kind: 'watch' };
  }

  netState() {
    return [this.a, this.av];
  }

  applyNet(s) {
    if (Number.isFinite(s?.[0]) && Number.isFinite(s?.[1])) { this.a = Math.max(-this.max, Math.min(this.max, s[0])); this.av = s[1]; }
  }
}

/* ------------------------------------------------------------------ roundabout */

/** A spinning deck with four places to sit. W pushes it round, S brakes, F jumps off (fast = flung off). */
export class Roundabout extends Item {
  constructor(kit, def, id) {
    super(kit, def, id);
    const g = this.makeGroup();
    this.deck = new THREE.Group();
    this.deck.add(geo.meshOf(geo.roundaboutDeck, kit.uniforms));
    g.add(this.deck);
    this.a = 0;
    this.av = 0;
    this.spins = 0;
    const spot = this.addSpot(0, 0, 'hop on the roundabout', () => kit.startSeat(this, this.freeSlot()), { r: 1.75 });
    spot.when = () => this.freeSlot() >= 0;
  }

  freeSlot() {
    for (let i = 0; i < 4; i++) if (this.free(i)) return i;
    return -1;
  }

  /** deck-local point (polar) → item-local [lx, lz] at the deck's current angle */
  turn(r, t) {
    const px = Math.cos(t) * r, pz = Math.sin(t) * r, c = Math.cos(this.a), s = Math.sin(this.a);
    return [px * c + pz * s, -px * s + pz * c];
  }

  update(dt) {
    const riders = this.occ.filter(Boolean).length;
    if (this.av !== 0) {
      this.av -= Math.sign(this.av) * Math.min(Math.abs(this.av), 0.1 * dt);
      this.av *= Math.exp(-0.12 * (1 + riders * 0.3) * dt);
      if (Math.abs(this.av) < 0.005) this.av = 0;
      this.a += this.av * dt;
      this.deck.rotation.y = this.a;
    }
  }

  anchor(i, a) {
    const t = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const [lx, lz] = this.turn(0.62, t);
    const [x, z] = this.w(lx, lz);
    a.x = x; a.y = this.y0 + 0.31; a.z = z;
    a.facing = this.yaw(-lx, -lz);
    a.pitch = 0; a.roll = Math.min(0.35, Math.abs(this.av) * 0.06); a.pose = 'Sit'; a.hands = 'handles'; a.speed = 0;
    return a;
  }

  control(i, ctx, dt) {
    if (ctx.move.y > 0.2 && Math.abs(this.av) < 5.5) {
      this.av += 2.4 * dt * (this.av >= 0 ? 1 : -1) * ctx.move.y;
      this.kit.share(this);
    } else if (ctx.move.y < -0.2) {
      this.av *= Math.exp(-2 * dt);
      this.kit.share(this);
    }
    this.spins += (Math.abs(this.av) * dt) / (Math.PI * 2);
    if (this.spins >= 1) {
      this.spins -= 1;
      this.turns = (this.turns || 0) + 1;
      if (this.turns % 5 === 0) this.kit.hud.pop(`${this.turns} spins!`, this.turns >= 20 ? 'bonus' : 'good');
    }
    if (ctx.f || ctx.space) {
      const turns = this.turns || 0;
      this.turns = 0;
      if (turns >= 3) this.kit.record('roundaboutSpins', turns, 'Roundabout', ' spins', 0);
      const t = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const [lx, lz] = this.turn(0.62, t);
      if (Math.abs(this.av) < 1.4) { const [ox, oz] = this.turn(1.5, t); this.stepOff(ox, oz, this.yaw(ox, oz)); return ''; }
      // flung off along the rim, and outwards
      const sp = this.av * 1.25, vx = lz * sp + lx * 1.2, vz = -lx * sp + lz * 1.2;
      this.kit.fling(vx * this.c + vz * this.s, 1.4, -vx * this.s + vz * this.c);
      sfx.whoosh?.();
      return '';
    }
    return 'W push it round · S brake · F jump off';
  }

  /** Lano runs round the rim pushing until it's going nicely. */
  buddyJob() {
    const [x, z] = this.w(0, 1.35);
    let ang = Math.PI / 2;
    return {
      kind: 'run', x, z,
      say: ['Hold on tight!', 'I\'ll spin you. Don\'t be sick.'],
      update: (dt, b) => {
        const pushing = Math.abs(this.av) < (b.pushing ? 3.4 : 2.2);
        b.pushing = pushing;
        if (pushing) {
          this.av += 1.7 * dt * (this.av >= 0 ? 1 : -1);
          ang -= this.av * dt; // run round with the rim
          this.kit.share(this);
        }
        const [lx, lz] = [Math.cos(ang) * 1.35, Math.sin(ang) * 1.35];
        const [wx, wz] = this.w(lx, lz);
        const dir = this.av >= 0 ? 1 : -1;
        return { x: wx, z: wz, facing: this.yaw(lz * dir, -lx * dir), pose: pushing ? 'Push' : null, speed: pushing ? Math.abs(this.av) * 1.35 : 0 };
      },
    };
  }

  netState() {
    return [this.a % (Math.PI * 2), this.av];
  }

  applyNet(s) {
    if (Number.isFinite(s?.[0]) && Number.isFinite(s?.[1])) { this.a = s[0]; this.av = Math.max(-6, Math.min(6, s[1])); this.deck.rotation.y = this.a; }
  }
}

/* ------------------------------------------------------------------ springer */

/** A springy rocking ride: W/S rock forwards and back, A/D side to side. */
export class Springer extends Item {
  constructor(kit, def, id) {
    super(kit, def, id);
    const g = this.makeGroup();
    this.pivot = new THREE.Group();
    this.pivot.position.y = 0.04;
    this.pivot.add(geo.meshOf((b) => geo.springerBody(b, def.color || '#e7542d'), kit.uniforms));
    g.add(this.pivot);
    this.p = 0; this.pw = 0; this.r = 0; this.rw = 0; this.dp = 0; this.dr = 0; this.t = 0;
    this.target = null;
    this.addSpot(0, 0, 'ride the springer', () => kit.startSeat(this, 0), { slot: 0, r: 0.95 });
    this.radius = 1.5;
  }

  update(dt) {
    this.t += dt;
    const who = this.occ[0];
    if (who === 'lano') { this.dp = Math.sin(this.t * 4.2) * 22; this.dr = Math.sin(this.t * 2.1) * 8; }
    if (who?.startsWith('r:') && this.target) {
      const k = 1 - Math.exp(-14 * dt);
      this.p += (this.target[0] - this.p) * k;
      this.r += (this.target[1] - this.r) * k;
    } else if (this.p || this.pw || this.r || this.rw || this.dp || this.dr) {
      this.pw += (-48 * this.p - 2.2 * this.pw + this.dp) * dt;
      this.rw += (-48 * this.r - 2.2 * this.rw + this.dr) * dt;
      this.p = Math.max(-0.45, Math.min(0.45, this.p + this.pw * dt));
      this.r = Math.max(-0.35, Math.min(0.35, this.r + this.rw * dt));
      this.dp = this.dr = 0;
      if (!who && Math.abs(this.p) + Math.abs(this.r) < 0.002 && Math.abs(this.pw) + Math.abs(this.rw) < 0.02) this.p = this.r = this.pw = this.rw = 0;
    }
    this.pivot.rotation.set(this.p, 0, this.r);
  }

  anchor(i, a) {
    _v.set(0, 0.67, 0.1).applyEuler(this.pivot.rotation);
    const [x, z] = this.w(_v.x, _v.z);
    a.x = x; a.y = this.y0 + 0.04 + _v.y; a.z = z;
    a.facing = this.rot; a.pitch = this.p; a.roll = this.r; a.pose = 'Sit'; a.hands = 'handles'; a.speed = 0;
    return a;
  }

  control(i, ctx) {
    this.dp = -ctx.move.y * 30;
    this.dr = -ctx.move.x * 22;
    if (ctx.f || ctx.space) { this.stepOff(0.8, 0); return ''; }
    return 'W/S rock · A/D sway · F get off';
  }

  buddyJob() {
    const other = this.kit.nearest('springer', this, 10, (it) => it !== this && it.free(0));
    return other ? { kind: 'mount', item: other, slot: 0, say: ['Race you!', 'Giddy up!'] } : { kind: 'watch' };
  }

  rideA() {
    return [Math.round(this.p * 1000) / 1000, Math.round(this.r * 1000) / 1000];
  }

  applyRide(i, ra) {
    if (Array.isArray(ra) && ra.length >= 2 && ra.every(Number.isFinite)) this.target = ra;
  }
}

/* ------------------------------------------------------------------ seats */

/** Benches and the youth shelter: places to sit down. F (or Space) stands up again. */
export class Seats extends Item {
  constructor(kit, def, id) {
    super(kit, { ...def, x: def.seats[0].x, z: def.seats[0].z }, id);
    this.seats = def.seats.map((s) => ({ ...s, y: this.y0 + s.y })); // seat heights above the ground
    this.seats.forEach((s, i) => this.spots.push({ x: s.x, z: s.z, y: this.y0, r: 1.0, label: def.label || 'sit down', slot: i, act: () => kit.startSeat(this, i), item: this }));
    this.radius = def.seats.reduce((m, s) => Math.max(m, Math.hypot(s.x - this.x, s.z - this.z)), 0) + 1;
  }

  anchor(i, a) {
    const s = this.seats[i];
    a.x = s.x; a.y = s.y; a.z = s.z; a.facing = s.facing; a.pitch = 0; a.roll = 0; a.pose = 'Sit'; a.hands = 'lap'; a.speed = 0;
    return a;
  }

  control(i, ctx) {
    if (ctx.f || ctx.space) {
      const s = this.seats[i];
      this.kit.stand([s.x - Math.sin(s.facing) * 0.7, s.z - Math.cos(s.facing) * 0.7], s.facing);
      return '';
    }
    return 'F stand up';
  }

  buddyJob(i) {
    const me = this.seats[i];
    let best = -1, bd = 1.6;
    this.seats.forEach((s, k) => {
      const d = Math.hypot(s.x - me.x, s.z - me.z);
      if (k !== i && this.free(k) && d < bd) { bd = d; best = k; }
    });
    return best >= 0 ? { kind: 'mount', item: this, slot: best, say: ['Mind if I sit?', 'Go on then, five minutes.'] } : { kind: 'watch' };
  }
}

/** A bench prop (world props, kind "bench"): two places on the seat, facing local -z. */
export function benchDef(p) {
  const c = Math.cos(p.rot || 0), s = Math.sin(p.rot || 0);
  const seats = [-0.45, 0.45].map((lx) => ({ x: p.x + lx * c - 0.03 * s, z: p.z - lx * s - 0.03 * c, y: 0.48, facing: p.rot || 0 }));
  return { type: 'seats', label: 'sit on the bench', seats };
}

const _v = new THREE.Vector3();
