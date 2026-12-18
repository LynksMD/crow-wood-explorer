import { Item, SwingSet, G } from './equipment.js';
import { sfx } from '../sfx.js';
import { hangFeet } from '../../characters/poses.js';

/**
 * Rides: what the local player is doing on a piece of equipment. The PlayKit holds one at a
 * time; each frame it calls control() (input → prompt) and anchor() (where the player is and
 * how they're posed). net() says what other players in a lobby should see.
 *
 *   SeatRide   on a seat of an Item (swing, see-saw, roundabout, springer, bench)
 *   RouteRide  climbing or crawling along a fixed path (a ladder, a net, the porthole)
 *   PerchRide  sitting at the top of something (the rope frame, the monkey bars)
 *   SlideRide  going down the slide
 *   BarsRide   hand over hand along the monkey bars
 *
 * Also here: the equipment that's climbed rather than sat on (slide tower, monkey bars and
 * climbing wall, porthole panel, rope frame, timber climbing trail).
 */

export class SeatRide {
  constructor(kit, item, slot) {
    this.kit = kit;
    this.item = item;
    this.slot = slot;
    item.occ[slot] = 'me';
    this.pose = 'Sit';
  }

  anchor(a) { return this.item.anchor(this.slot, a); }
  control(dt, ctx) { return this.item.control(this.slot, ctx, dt); }
  end() { if (this.item.occ[this.slot] === 'me') this.item.occ[this.slot] = null; }
  net() { return { r: `${this.item.id}/${this.slot}`, ra: this.item.rideA?.(this.slot) }; }
  buddyJob() { return this.item.buddyJob?.(this.slot) || { kind: 'watch' }; }
}

/**
 * Follows points (Vector3, feet position) at `speed` m/s, then calls then(). The first leg, from
 * where you stood to the foot of the ladder, is a walk (the walk cycle, facing the way you go).
 * After that you face along the way (or `facing`) in `pose`; `down: true` climbs down facing the
 * frame, the climbing cycle running backwards. The cycle's rate follows how fast you're climbing.
 */
export class RouteRide {
  constructor(kit, points, { pose = 'Climb', speed = 1.1, facing = null, pitch = 0, then = null, prompt = '', down = false } = {}) {
    this.kit = kit;
    this.pts = points;
    this.pose = pose;
    this.speed = speed;
    this.fixedFacing = facing;
    this.pitch = pitch;
    this.then = then;
    this.prompt = prompt;
    this.down = down;
    this.i = 0;
    this.t = 0;
    this.pos = points[0].clone();
    this.facing = facing ?? kit.player.facing;
    this.walking = false;
    this.rate = down ? -1 : 1;
  }

  /** The first leg of a way up is level ground from where you stood: walk it. */
  walkLeg(i) {
    if (i !== 0 || this.down || this.pts.length < 3) return false; // (a way down starts up on the frame)
    const a = this.pts[0], b = this.pts[1];
    return Math.abs(b.y - a.y) < 0.15 && Math.hypot(b.x - a.x, b.z - a.z) > 0.05;
  }

  control(dt) {
    let left = (this.walkLeg(this.i) ? Math.max(this.speed, WALK_TO) : this.speed) * dt;
    while (left > 0 && this.i < this.pts.length - 1) {
      const a = this.pts[this.i], b = this.pts[this.i + 1], L = a.distanceTo(b);
      const rest = L * (1 - this.t);
      if (left >= rest) { left -= rest; this.i++; this.t = 0; continue; }
      this.t += left / L;
      left = 0;
    }
    if (this.i >= this.pts.length - 1) {
      this.pos.copy(this.pts[this.pts.length - 1]);
      const next = this.then;
      this.then = null;
      if (next) next(); else this.kit.stand([this.pos.x, this.pos.z], this.facing);
      return '';
    }
    const a = this.pts[this.i], b = this.pts[this.i + 1];
    this.pos.lerpVectors(a, b, this.t);
    this.walking = this.walkLeg(this.i);
    const dx = b.x - a.x, dz = b.z - a.z, flat = Math.hypot(dx, dz), L = a.distanceTo(b) || 1;
    if (this.walking) this.facing = Math.atan2(-dx, -dz);
    else if (this.fixedFacing !== null) this.facing = this.fixedFacing;
    else if (flat > 0.15) this.facing = Math.atan2(this.down ? dx : -dx, this.down ? dz : -dz); // down: back to the way you go
    // the cycle keeps pace with the climb: a Ladder loop (two rungs) climbs about CLIMB_PER_LOOP
    const per = this.pose === 'Crawl' ? CRAWL_PER_LOOP : CLIMB_PER_LOOP;
    const along = this.pose === 'Crawl' ? this.speed : this.speed * Math.max(Math.abs(b.y - a.y) / L, 0.35);
    this.rate = Math.min(1.8, Math.max(0.5, along / per)) * (this.down ? -1 : 1);
    return this.prompt;
  }

  anchor(a) {
    a.x = this.pos.x; a.y = this.pos.y; a.z = this.pos.z;
    a.facing = this.facing; a.pitch = this.walking ? 0 : this.pitch; a.roll = 0;
    a.pose = this.walking ? null : this.pose; a.hands = 'lap';
    a.speed = this.walking ? Math.max(this.speed, WALK_TO) : this.speed;
    a.rate = this.rate;
    return a;
  }

  net() { return this.walking ? null : { r: `p:${this.pose}`, ra: [round(this.facing), round(this.pitch)] }; }
}

const WALK_TO = 1.6; // m/s, walking to the foot of a ladder
const CLIMB_PER_LOOP = 0.7; // m climbed per Ladder loop at rate 1
const CRAWL_PER_LOOP = 0.55; // m crawled per Crawl loop at rate 1

/** Sat on top of something. F climbs back down (route `down`), Space jumps off outwards. */
export class PerchRide {
  constructor(kit, pos, facing, { down, out, label = 'climb down' }) {
    this.kit = kit;
    this.pos = pos.clone();
    this.facing = facing;
    this.down = down;
    this.out = out;
    this.label = label;
    this.pose = 'Sit';
  }

  control(dt, ctx) {
    if (ctx.f) { this.kit.start(new RouteRide(this.kit, [this.pos.clone(), ...this.down], { down: true, speed: 0.9, prompt: 'Climbing down…' })); return ''; }
    if (ctx.space) { this.kit.fling(this.out[0] * 2.6, 2.6, this.out[1] * 2.6); return ''; }
    return `F ${this.label} · Space jump off`;
  }

  anchor(a) {
    a.x = this.pos.x; a.y = this.pos.y; a.z = this.pos.z;
    a.facing = this.facing; a.pitch = 0; a.roll = 0; a.pose = 'Sit'; a.hands = 'lap'; a.speed = 0;
    return a;
  }

  net() { return { r: 'p:Sit', ra: [round(this.facing), 0] }; }
}

/* ------------------------------------------------------------------ slide */

/** The slide tower: F at the ladder climbs it and you slide down. Hold W to lie back and go faster. */
export class Slide extends Item {
  constructor(kit, def, id) {
    super(kit, def, id);
    this.addSpot(0, -1.75, 'climb up the slide', () => this.climb(), { r: 1.0 });
    this.radius = 4.5;
  }

  climb() {
    const k = this.kit, p = k.player.position;
    k.start(new RouteRide(k, [p.clone(), this.P(0, 0, -1.4), this.P(0, 1.22, -0.62), this.P(0, 1.21, 0.35)], {
      speed: 1.4, prompt: 'Climbing…',
      then: () => k.start(new SlideRide(k, this)),
    }));
  }
}

class SlideRide {
  constructor(kit, slide) {
    this.kit = kit;
    this.slide = slide;
    this.pts = [slide.P(0, 1.25, 0.55), slide.P(0, 0.29, 3.3), slide.P(0, 0.26, 3.8)];
    this.lens = [this.pts[0].distanceTo(this.pts[1]), this.pts[1].distanceTo(this.pts[2])];
    this.i = 0;
    this.s = 0;
    this.v = 0;
    this.wait = 0.6; // a moment at the top: Space to push off hard
    this.top = 0;
    this.pos = this.pts[0].clone();
    this.pose = 'Slide';
    this.facing = slide.yaw(0, 1);
  }

  control(dt, ctx) {
    if (this.wait > 0) {
      this.wait -= dt;
      if (ctx.space || ctx.move.y > 0.5) { this.v = 1.9; this.wait = 0; }
      if (this.wait <= 0) { this.v = Math.max(this.v, 0.4); sfx.whoosh?.(); }
      return 'Space push off!';
    }
    const a = this.pts[this.i], b = this.pts[this.i + 1], L = this.lens[this.i];
    const sin = (a.y - b.y) / L, cos = Math.sqrt(1 - sin * sin);
    const mu = ctx.move.y > 0.3 ? 0.02 : 0.08; // lie back: less of you on the metal
    this.v = Math.max(0.3, this.v + G * (sin - mu * cos) * dt);
    this.top = Math.max(this.top, this.v);
    this.s += this.v * dt;
    if (this.s >= L) {
      this.s -= L;
      this.i++;
      if (this.i >= this.pts.length - 1) {
        // off the end and onto your feet (or your bum)
        const dir = this.slide.yaw(0, 1), v = this.v * 0.9;
        const mph = this.top * 2.237;
        this.kit.fling(-Math.sin(dir) * v, 0.6, -Math.cos(dir) * v);
        this.kit.record('slideSpeed', mph, 'Slide', ' mph', 1);
        return '';
      }
    }
    this.pos.lerpVectors(this.pts[this.i], this.pts[this.i + 1], Math.min(1, this.s / this.lens[this.i]));
    return 'Wheee! Hold W to lie back and go faster';
  }

  anchor(a) {
    const a0 = this.pts[this.i], b0 = this.pts[Math.min(this.i + 1, 2)];
    a.x = this.pos.x; a.y = this.pos.y; a.z = this.pos.z;
    a.facing = this.facing; a.pitch = -Math.atan2(a0.y - b0.y, Math.hypot(b0.x - a0.x, b0.z - a0.z)); a.roll = 0;
    a.pose = 'Slide'; a.hands = 'lap'; a.speed = 0;
    return a;
  }

  net() { return { r: 'p:Slide', ra: [round(this.facing), 0] }; }
}

/* ------------------------------------------------------------------ monkey bars + climbing wall */

/** Galvanised monkey bars over a climbing wall: swing across hand over hand, or climb the wall and sit on top. */
export class MonkeyBars extends Item {
  constructor(kit, def, id) {
    super(kit, def, id);
    for (const side of [-1, 1]) this.addSpot(side * 2.05, 0, 'swing across the monkey bars', () => kit.start(new BarsRide(kit, this, side)), { r: 0.85 });
    this.addSpot(-0.9, -1.05, 'climb the wall', () => this.climbWall(), { r: 0.8 });
    // the climbing wall and the grey panel are solid
    const col = kit.world.collision;
    col.addSegment(...this.w(-1.55, -0.5), ...this.w(-0.25, -0.5), { h: 2.0 });
    col.addSegment(...this.w(0.25, -0.5), ...this.w(1.55, -0.5), { h: 2.0 });
    this.radius = 3;
  }

  climbWall() {
    const k = this.kit, top = this.P(-0.9, 2.2, -0.05);
    const up = [k.player.position.clone(), this.P(-0.9, 0, -0.85), this.P(-0.9, 1.6, -0.62), this.P(-0.9, 2.2, -0.5), top];
    k.start(new RouteRide(k, up, {
      facing: this.yaw(0, 1), speed: 0.9, prompt: 'Climbing…',
      then: () => k.start(new PerchRide(k, top, this.yaw(0, -1), { down: [this.P(-0.9, 2.2, -0.5), this.P(-0.9, 1.6, -0.62), this.P(-0.9, 0, -0.9)], out: dirOf(this, 0, -1), label: 'climb down' })),
    }));
  }
}

class BarsRide {
  constructor(kit, bars, side) {
    this.kit = kit;
    this.bars = bars;
    this.x = side * 1.6;
    this.dir = -side;
    this.grip = 1;
    this.t = 0;
    this.moving = 0;
    this.pose = 'Hang';
    this.feet = hangFeet(kit.player.character?.def?.height);
    sfx.clank?.();
  }

  control(dt, ctx) {
    this.t += dt;
    const m = ctx.move.y;
    this.moving = Math.abs(m) > 0.2 ? 1 : 0;
    if (this.moving) this.rate = Math.max(0.6, Math.abs(m)) * Math.sign(m); // hand over hand (backwards going back)
    this.x = Math.max(-1.6, Math.min(1.6, this.x + this.dir * m * 0.95 * dt));
    this.grip -= dt / (this.moving ? 11 : 8);
    const drop = (msg) => {
      if (msg) this.kit.hud.pop(msg, 'warn');
      this.kit.fling(0, 0, 0);
    };
    if (this.x * this.dir >= 1.6 - 1e-3) {
      this.kit.profile.add('monkeyBars');
      this.kit.onRecord?.('monkeyBars', 1);
      this.kit.hud.pop('Made it across!', 'perfect');
      sfx.bonus?.();
      this.bars.stepOff(this.dir * 2.05, 0, this.bars.yaw(this.dir, 0));
      return '';
    }
    if (ctx.space || ctx.f) { drop(null); return ''; }
    if (this.grip <= 0) { drop('Your arms gave out!'); return ''; }
    return `W hand over hand · Space let go · grip ${Math.ceil(this.grip * 100)}%`;
  }

  anchor(a) {
    const [x, z] = this.bars.w(this.x, 0);
    a.x = x; a.y = this.bars.y0 + this.feet; a.z = z;
    a.facing = this.bars.yaw(this.dir, 0);
    a.pitch = Math.sin(this.t * 2.6) * 0.12; a.roll = Math.sin(this.t * 3.4) * 0.06;
    a.pose = 'Hang'; a.hands = 'lap'; a.speed = this.moving; a.rate = this.rate || 1; // moving: the Bars clip (model.js poseClip)
    return a;
  }

  net() { return { r: 'p:Hang', ra: [round(this.bars.yaw(this.dir, 0)), 0] }; }
}

/* ------------------------------------------------------------------ porthole panel */

/** The green panel's big round hole: crawl through to the other side. (The rest of the panel is solid; you can climb over it.) */
export class Porthole extends Item {
  constructor(kit, def, id) {
    super(kit, def, id);
    for (const side of [-1, 1]) this.addSpot(1.5, side * 0.8, 'crawl through the porthole', () => this.crawl(side), { r: 0.75 });
    kit.world.collision.addSegment(...this.w(-2.8, 0), ...this.w(2.8, 0), { h: 1.75, vault: true });
    this.radius = 3.5;
  }

  crawl(side) {
    const k = this.kit;
    k.start(new RouteRide(k, [k.player.position.clone(), this.P(1.5, 0, side * 0.8), this.P(1.5, 0.45, side * 0.32), this.P(1.5, 0.45, -side * 0.32), this.P(1.5, 0, -side * 0.85)], {
      pose: 'Crawl', speed: 0.9, pitch: -1.15, prompt: 'Squeezing through…',
    }));
  }
}

/* ------------------------------------------------------------------ rope frame */

/** Crow Wood's crossing arches: a nest swing hangs inside, and you can climb the rope net to sit at the very top. */
export class ArchFrame extends SwingSet {
  constructor(kit, def, id) {
    super(kit, { ...def, seats: [{ lx: 1.0, lz: 0, H: 2.15, l: 1.5, kind: 'nest' }] }, id);
    this.radius = 3.2;
  }

  /** Anywhere round the edge of the net (not by the nest swing): climb to the top. */
  dynamicSpot(px, pz, py) {
    if (py - this.y0 > 0.6) return null;
    const [lx, lz] = this.local(px, pz), d = Math.hypot(lx, lz);
    if (d < 1.5 || d > 2.8) return null;
    return { x: px, z: pz, dist: Math.abs(d - 2.1) + 0.3, label: 'climb the rope frame', act: () => this.climb(lx / d, lz / d), item: this };
  }

  climb(cx, cz) {
    const k = this.kit, top = this.P(0, 2.42, 0);
    const path = (r, y) => this.P(cx * r, y, cz * r);
    k.start(new RouteRide(k, [k.player.position.clone(), path(2.05, 0), path(1.35, 1.2), path(0.5, 2.15), top], {
      facing: this.yaw(-cx, -cz), speed: 0.85, prompt: 'Climbing…',
      then: () => k.start(new PerchRide(k, top, this.yaw(cx, cz), { down: [path(0.5, 2.15), path(1.35, 1.2), path(2.15, 0)], out: dirOf(this, cx, cz), label: 'climb down' })),
    }));
  }
}

/* ------------------------------------------------------------------ timber climbing trail */

/**
 * The log climbing trail by the skate pad: the deck and the sloping log are walkable (see
 * world/landmarks.js); F climbs the A-frame or the rope net up onto the deck, or back down.
 */
export class Climber extends Item {
  constructor(kit, def, id) {
    super(kit, def, id);
    const P = (lx, ly, lz) => this.P(lx, ly, lz);
    const up = (pts) => () => kit.start(new RouteRide(kit, [kit.player.position.clone(), ...pts], { speed: 0.9, prompt: 'Climbing…' }));
    const down = (pts) => () => kit.start(new RouteRide(kit, [kit.player.position.clone(), ...pts], { speed: 0.9, prompt: 'Climbing down…', down: true }));
    this.addSpot(-4.65, 0, 'climb the A-frame', up([P(-4.45, 0, 0), P(-3.4, 1.3, 0), P(-2.55, 2.0, 0), P(-2.1, 1.2, 0)]), { r: 0.9 });
    this.addSpot(-1.2, 2.25, 'climb the net', up([P(-1.2, 0, 2.1), P(-1.2, 0.9, 1.4), P(-1.2, 1.55, 0.95), P(-1.2, 1.2, 0.45)]), { r: 0.9 });
    this.addSpot(-2.15, 0, 'climb down the A-frame', down([P(-2.4, 1.9, 0), P(-3.4, 1.3, 0), P(-4.6, 0, 0)]), { r: 0.55, y: 1.2 });
    this.addSpot(-1.2, 0.6, 'climb down the net', down([P(-1.2, 1.55, 0.95), P(-1.2, 0.9, 1.4), P(-1.2, 0, 2.25)]), { r: 0.5, y: 1.2 });
    this.radius = 6;
  }
}

function dirOf(item, lx, lz) {
  const l = Math.hypot(lx, lz) || 1;
  return [(lx * item.c + lz * item.s) / l, (-lx * item.s + lz * item.c) / l];
}

const round = (n) => Math.round(n * 1000) / 1000;
