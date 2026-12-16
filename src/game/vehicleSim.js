import { CAR_IGNORES } from '../world/collision.js';

/**
 * Arcade car physics, top-down (x/z plane), with no three.js or DOM so it runs in Node too.
 *
 * A two-axle ("bicycle") car with real tyre slip, tuned for fun rather than realism:
 *  - each axle's tyres push sideways in proportion to their slip angle, up to a peak, and a
 *    little less once they're sliding, so a car that's broken away is easy to hold in a drift;
 *  - grip per axle comes from the weight on it (braking loads the front for turn-in,
 *    accelerating loads the rear), and the engine drives mostly through the rear tyres, so
 *    throttle in a slide keeps the tail out (power oversteer) and the handbrake breaks the rear
 *    loose without scrubbing off much speed;
 *  - the steering is speed-sensitive and "smart": on full lock at speed the front wheels only
 *    turn as far as the tyres can use, so a keyboard gets the most grip, not a plough;
 *  - below walking pace it blends to the simple rolling-wheels model (no slip maths at 0 m/s);
 *  - grass has less grip and more rolling resistance than tarmac; in the air nothing grips.
 *
 * Collisions: the body is three overlapping circles along its length (the same shape the
 * parked cars use in the collision grid). Each sub-step the circles are pushed out of
 * walls, fences, posts, trees and other cars by CollisionWorld.resolve; the push becomes a
 * translation plus a turn, and the velocity into the obstacle is cancelled with a little
 * bounce. Sub-steps are short enough that it can't tunnel through a fence at top speed.
 *
 * Heading convention matches the rest of the game: yaw 0 faces -z (north), forward is
 * (-sin yaw, -cos yaw), right is (cos yaw, -sin yaw). Steering right lowers the yaw, so a
 * positive yawRate is a left turn.
 */

export const VEHICLE_TYPES = {
  car: {
    label: 'car',
    length: 4.1, width: 1.76, wheelbase: 2.65, wheelRadius: 0.31,
    cgFront: 1.2, // centre of mass to front axle (m): a touch nose-heavy, like a hatchback
    cgHeight: 0.5,
    circles: [1.2, 0, -1.2], radius: 0.95,
    accel: 7.2, // m/s² off the line, full throttle
    top: 36, // m/s (about 80 mph)
    reverseTop: 8,
    brake: 14,
    grip: 15.5, // tyre grip as m/s² (≈1.6 g: arcade, not road car)
    peakSlip: 0.13, // rad: front tyres give most grip at this slip angle…
    rearStiff: 1.6, // …the rears at peakSlip / this (stiffer, so it settles into a turn instead of spinning)
    slideGrip: 0.82, // …and this fraction of it once they're sliding
    rearDrive: 0.7, // share of the engine's pull that goes through the rear tyres
    handbrakeGrip: 0.28, // rear grip with the handbrake on
    maxSteer: 0.6, // rad at walking pace
    steerFall: 20, // lock halves at this speed (m/s)
    steerRate: 3.6, // rad/s the wheel turns
    rolling: 0.3, drag: 0.0011,
  },
  van: {
    label: 'van',
    length: 5.2, width: 1.98, wheelbase: 3.4, wheelRadius: 0.31,
    cgFront: 1.55, cgHeight: 0.75,
    circles: [1.6, 0, -1.6], radius: 1.0,
    accel: 5.2, top: 30, reverseTop: 7, brake: 11, grip: 12.5, peakSlip: 0.14, rearStiff: 1.8, slideGrip: 0.8,
    rearDrive: 0.6, handbrakeGrip: 0.32,
    maxSteer: 0.55, steerFall: 18, steerRate: 3.2, rolling: 0.35, drag: 0.0016,
  },
};

const SURFACES = {
  road: { grip: 1, rolling: 1 },
  grass: { grip: 0.6, rolling: 3.5 },
  trail: { grip: 0.85, rolling: 2 }, // grass, on a bike's knobbly tyres
};

const G = 9.81;
const MAX_SUBSTEP = 1 / 120;
const MAX_MOVE = 0.3; // metres per sub-step at most (well under a circle radius)
const RESTITUTION = 0.22;

export function createVehicleState(x, z, yaw) {
  return {
    x, z, yaw, vx: 0, vz: 0, yawRate: 0, steer: 0, wheelSpin: 0, impact: 0,
    sliding: 0, // sideways speed of the rear tyres over the road (m/s): skids, smoke, drift score
    braking: false, airborne: false, accelF: 0, accelR: 0,
    drift: 0, // seconds left of "drift mode" after the handbrake (the stability assist backs off)
    // the last contact with something solid this step (for sparks): point, normal (away from it),
    // and scrape: how fast the body was sliding along it (m/s), 0 if nothing was touched
    hitX: 0, hitZ: 0, hitNx: 0, hitNz: 0, scrape: 0,
  };
}

export const forwardSpeed = (s) => s.vx * -Math.sin(s.yaw) + s.vz * -Math.cos(s.yaw);
export const sideSpeed = (s) => s.vx * Math.cos(s.yaw) + s.vz * -Math.sin(s.yaw);

/** World positions of the body circles: [{ x, z, ox }] (ox = offset along the car). */
export function bodyCircles(s, type, out = []) {
  const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
  type.circles.forEach((o, i) => {
    const c = out[i] || (out[i] = { x: 0, z: 0, r: type.radius, ox: o });
    c.x = s.x + fx * o; c.z = s.z + fz * o; c.r = type.radius; c.ox = o;
  });
  out.length = type.circles.length;
  return out;
}

/**
 * Advances the car by dt seconds.
 * controls: { throttle: -1..1 (W = +1, S = -1: brake, then reverse), steer: -1..1 (D = +1), handbrake: bool }
 * env: { collision?: CollisionWorld, surface?: (x, z) => 'road' | 'grass', airborne?: bool,
 *        ignore?: kinds of circle it passes through (default CAR_IGNORES: people and bins) }
 * Returns the hardest impact speed (m/s into an obstacle) during this step, or 0.
 */
export function stepVehicle(s, type, controls, dt, env = {}) {
  const speed = Math.hypot(s.vx, s.vz);
  const n = Math.max(1, Math.ceil(dt / MAX_SUBSTEP), Math.ceil((speed * dt) / MAX_MOVE));
  const h = dt / n;
  let impact = 0;
  const vF0 = forwardSpeed(s);
  s.airborne = !!env.airborne;
  s.scrape = 0;
  for (let i = 0; i < n; i++) {
    integrate(s, type, controls, h, env);
    if (env.collision) impact = Math.max(impact, collide(s, type, env.collision, env.ignore));
  }
  // smoothed accelerations (weight transfer, body lean, the camera)
  if (dt > 0) {
    const k = 1 - Math.exp(-10 * dt);
    s.accelF += ((forwardSpeed(s) - vF0) / dt - s.accelF) * k;
    s.accelR += (forwardSpeed(s) * -s.yawRate - s.accelR) * k; // sideways (right +) acceleration
  }
  s.impact = impact;
  return impact;
}

function integrate(s, T, c, h, env) {
  const sin = Math.sin(s.yaw), cos = Math.cos(s.yaw);
  const fx = -sin, fz = -cos, rx = cos, rz = -sin;
  const u = s.vx * fx + s.vz * fz; // forward speed
  const w = s.vx * rx + s.vz * rz; // sideways speed (right +)
  const throttle = clamp(c.throttle || 0, -1, 1);
  const steerIn = clamp(c.steer || 0, -1, 1);
  const hand = !!c.handbrake;
  const a = T.cgFront, L = T.wheelbase, b = L - a;
  const dir = u >= 0 ? 1 : -1;
  const us = Math.max(Math.abs(u), 3); // slip maths below walking pace is blended out anyway

  // the steering wheel: less lock at speed, turned at a finite rate…
  const lock = T.maxSteer / (1 + Math.abs(u) / T.steerFall);
  let want = steerIn * lock;
  // …and "smart": never further than the front tyres can use (velocity angle at the front ± peak slip)
  if (Math.abs(u) > 4) {
    const front = Math.atan2(w - s.yawRate * a, us) * dir;
    want = clamp(want, front - T.peakSlip * 1.25, front + T.peakSlip * 1.25);
  }
  const rate = T.steerRate * (steerIn === 0 || Math.sign(steerIn) !== Math.sign(s.steer) ? 1.7 : 1);
  s.steer += clamp(want - s.steer, -rate * h, rate * h);

  if (s.airborne) {
    // nothing grips: it flies on, slowly losing its spin
    s.x += s.vx * h; s.z += s.vz * h;
    s.yaw += s.yawRate * h;
    s.yawRate *= 1 - 0.6 * h;
    s.wheelSpin += (u / T.wheelRadius) * h;
    s.sliding = 0; s.braking = false;
    return;
  }
  const surf = SURFACES[env.surface ? env.surface(s.x, s.z) : 'road'] || SURFACES.road;

  // engine, brakes, reverse (along the car)
  let drive = 0, brake = 0;
  if (throttle > 0) {
    // rolling backwards: W brakes first (but not mid-spin, when the car is mostly going sideways)
    if (u < -0.4 && -u > Math.abs(w)) brake = T.brake * throttle;
    else drive = T.accel * throttle * Math.max(0, 1 - (Math.max(0, u) / T.top) ** 2.2);
  } else if (throttle < 0) {
    if (u > 0.4 && u > Math.abs(w)) brake = T.brake * -throttle;
    else if (u > 0.4) brake = T.brake * 0.5 * -throttle;
    else drive = -T.accel * 0.75 * -throttle * Math.max(0, 1 - (Math.max(0, -u) / T.reverseTop) ** 2);
  }
  s.braking = brake > 0;
  if (hand) brake = Math.max(brake, 2.2); // locked rear wheels drag a little
  const resist = T.rolling * surf.rolling + T.drag * u * u + (throttle === 0 ? 0.5 : 0);
  let ax = drive - Math.sign(u) * (brake + resist);
  // brakes and drag stop the car, they don't reverse it
  if (Math.abs(u) < (brake + resist) * h && drive === 0) ax = -u / h;

  // weight on each axle (per unit mass), shifted by braking / accelerating
  const shift = clamp(s.accelF * T.cgHeight / L, -0.22 * G, 0.3 * G);
  const Nf = (G * b) / L - shift, Nr = (G * a) / L + shift;
  const mu = (T.grip / G) * surf.grip;
  // what's left for cornering once the tyres are also pushing or braking (friction circle)
  // (in a drift the throttle uses up the rear tyres' grip and keeps the tail out; normally it
  // barely does, so holding W and full lock round a corner doesn't spin you)
  const driftK = Math.min(1, s.drift);
  const longR = Math.abs(drive) * T.rearDrive * (0.3 + 0.9 * driftK) + brake * (hand ? 1 : 0.4);
  const longF = Math.abs(drive) * (1 - T.rearDrive) + (hand ? 0 : brake * 0.6);
  const capF = Math.sqrt(Math.max(0, (mu * Nf) ** 2 - longF * longF));
  const capR = Math.sqrt(Math.max(0, (mu * (hand ? T.handbrakeGrip : 1) * Nr) ** 2 - longR * longR));

  // slip angles at each axle and the sideways tyre forces (right +)
  const slipF = Math.atan2(w - s.yawRate * a, us) - s.steer * dir;
  const slipR = Math.atan2(w + s.yawRate * b, us);
  const Ff = tyre(slipF, capF, T.peakSlip, T.slideGrip), Fr = tyre(slipR, capR, T.peakSlip / T.rearStiff, T.slideGrip);
  const cosd = Math.cos(s.steer);
  let ay = Ff * cosd + Fr;
  // steered wheels scrub a little speed (not at walking pace, where the slip maths fades out)
  const slipK = clamp((Math.hypot(u, w) - 1) / 4, 0, 1);
  ax -= Ff * Math.sin(s.steer) * dir * slipK;
  // yaw: the front tyres pushing right swing the nose right; the rear pushing right swings it left
  const inertia = a * b; // per unit mass (k² ≈ a·b for a car)
  let yawAcc = (-a * Ff * cosd + b * Fr) / inertia;
  // stability assist (like the yaw control in an arcade racer): stops it spinning faster than
  // the grip allows; it backs right off while you're drifting on purpose (handbrake)
  if (hand) s.drift = 1.6;
  else s.drift = Math.max(0, s.drift - h * (throttle > 0 ? 0.5 : 1.2)); // throttle keeps a drift alive
  const assist = hand ? 0.5 : 1 - 0.75 * driftK;
  const maxYaw = ((mu * G) / Math.max(Math.abs(u), 4)) * (hand ? 1.9 : 1 + 0.7 * driftK);
  const excess = Math.abs(s.yawRate) - maxYaw;
  if (excess > 0) yawAcc -= Math.sign(s.yawRate) * excess * 28 * assist;
  // drift angle limiter (the other half of the assist): the body never gets more than about 50°
  // sideways to where it's going, less if you countersteer, so a slide holds instead of spinning.
  // beta > 0: the nose points left of the direction of travel.
  const vel = Math.hypot(u, w);
  if (vel > 5) {
    const beta = Math.atan2(w, Math.abs(u));
    const into = -Math.sign(beta) * steerIn; // +1 steering into the slide, -1 countersteering
    const betaMax = 0.62 + 0.26 * into;
    const over = Math.abs(beta) - betaMax;
    if (over > 0) {
      const growing = Math.max(0, s.yawRate * Math.sign(beta)); // yaw that's still opening the angle
      yawAcc -= Math.sign(beta) * (over * 40 + growing * 14);
    }
  }

  // apply (world frame, so the rotating-frame terms come for free)
  s.vx += (fx * ax + rx * ay) * h;
  s.vz += (fz * ax + rz * ay) * h;
  s.yawRate += yawAcc * h;

  // at walking pace: plain rolling wheels (no slip maths, no creeping sideways)
  // (judged on the whole speed, so a car sliding sideways keeps sliding)
  const k = slipK;
  if (k < 1) {
    const u2 = s.vx * fx + s.vz * fz, w2 = s.vx * rx + s.vz * rz;
    const kin = (-u2 * Math.tan(s.steer)) / L;
    s.yawRate = kin + (s.yawRate - kin) * k;
    const w3 = w2 * k;
    s.vx = fx * u2 + rx * w3;
    s.vz = fz * u2 + rz * w3;
  }
  if (throttle === 0 && !hand && Math.abs(u) < 0.05 && Math.abs(w) < 0.05) { s.vx = 0; s.vz = 0; s.yawRate = 0; }

  s.x += s.vx * h;
  s.z += s.vz * h;
  s.yaw += s.yawRate * h;
  s.sliding = Math.abs(w + s.yawRate * b) * (k > 0 ? 1 : 0);
  s.wheelSpin += (hand ? 0 : u / T.wheelRadius) * h;
}

/** Sideways tyre force for a slip angle: linear up to the peak, then a bit less while sliding. */
function tyre(slip, cap, peak, slideGrip) {
  const x = Math.abs(slip) / peak;
  const f = x <= 1 ? x : Math.max(slideGrip, 1 - (1 - slideGrip) * Math.min(1, (x - 1) / 2));
  return -Math.sign(slip) * f * cap;
}

const _circles = [];

/** Pushes the body out of anything solid; returns the impact speed (m/s) or 0. */
export function collide(s, T, collision, ignore = CAR_IGNORES) {
  let impact = 0;
  for (let iter = 0; iter < 3; iter++) {
    const circles = bodyCircles(s, T, _circles);
    let tx = 0, tz = 0, hits = 0, rot = 0, rotW = 0, hox = 0, hoz = 0;
    for (const c of circles) {
      const q = collision.resolve(c.x, c.z, c.r, ignore); // people and bins never stop a car: it shoves them
      const dx = q.x - c.x, dz = q.z - c.z;
      if (dx * dx + dz * dz < 1e-8) continue;
      tx += dx; tz += dz; hits++;
      // the push at a circle off the centre also turns the car: torque of the push about the centre
      const ox = c.x - s.x, oz = c.z - s.z;
      rot += ox * dz - oz * dx;
      rotW += ox * ox + oz * oz;
      hox += ox; hoz += oz;
    }
    if (!hits) break;
    tx /= hits; tz /= hits;
    // Part of the push moves the car, the rest turns it about its centre (a push on the nose
    // swings the nose away, so a car scraping a wall turns to run along it). Raising the yaw by
    // dy moves a circle at offset (ox, oz) by (oz, -ox)·dy, so the best-fitting turn for the
    // pushes is Σ(oz·dx - ox·dz) / Σ|o|² = -rot / rotW.
    const share = rotW > 1e-6 ? 0.45 : 1;
    s.x += tx * share; s.z += tz * share;
    if (rotW > 1e-6) s.yaw -= clamp(rot / rotW, -0.06, 0.06) * (1 - share) * 1.6;
    const len = Math.hypot(tx, tz);
    const nx = tx / len, nz = tz / len;
    const vn = s.vx * nx + s.vz * nz;
    // where it touched: the middle of the pushed circles, out at their edge
    s.hitX = s.x + hox / hits - nx * T.radius; s.hitZ = s.z + hoz / hits - nz * T.radius;
    s.hitNx = nx; s.hitNz = nz;
    s.scrape = Math.max(s.scrape, Math.abs(s.vx * -nz + s.vz * nx));
    if (vn < 0) {
      impact = Math.max(impact, -vn);
      const jx = -(1 + RESTITUTION) * vn * nx, jz = -(1 + RESTITUTION) * vn * nz;
      s.vx += jx;
      s.vz += jz;
      // the same impulse, landing off-centre, spins the car (box inertia per unit mass)
      hox /= hits; hoz /= hits;
      const inertia = (T.length * T.length + T.width * T.width) / 12;
      s.yawRate = s.yawRate * 0.7 + ((hoz * jx - hox * jz) / inertia) * 0.6;
      // scraping along a wall loses some speed
      const scrape = Math.min(1, -vn * 0.06);
      s.vx *= 1 - scrape * 0.5;
      s.vz *= 1 - scrape * 0.5;
    }
  }
  return Math.max(impact, collideBox(s, T, collision, ignore));
}

/**
 * The body circles leave gaps at the corners and along the sides (~0.4 m), so a lamp post or a
 * wall end can slip in there. This pass pushes the car's real box out of anything still inside it.
 */
function collideBox(s, T, collision, ignore) {
  let impact = 0;
  const hl = T.length / 2 - 0.02, hw = T.width / 2 - 0.02, reach = hl + 1.2;
  for (let iter = 0; iter < 3; iter++) {
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
    let best = 0, nx = 0, nz = 0, ox = 0, oz = 0; // push direction, depth, and where (offset from the centre)
    const consider = (depth, ux, uz, a = null, b = 0) => {
      if (depth <= best) return;
      best = depth; nx = ux; nz = uz;
      if (a === null) {
        // the corner of the box deepest into it
        const sa = -Math.sign(rx * ux + rz * uz) || 1, sb = -Math.sign(fx * ux + fz * uz) || 1;
        a = sa * hw; b = sb * hl;
      }
      ox = rx * a + fx * b; oz = rz * a + fz * b;
    };
    // posts, trunks, bollards, other cars' circles (people never: they don't shove a car)
    collision.eachCircle(s.x, s.z, reach, (c) => {
      if (c.kind && ignore[c.kind]) return;
      const dx = c.x - s.x, dz = c.z - s.z;
      if (dx * dx + dz * dz > (reach + c.r) ** 2) return;
      const a = dx * rx + dz * rz, b = dx * fx + dz * fz; // across, along (car frame)
      const ca = clamp(a, -hw, hw), cb = clamp(b, -hl, hl);
      const ex = a - ca, ez = b - cb, d = Math.hypot(ex, ez);
      if (d > 1e-6) {
        if (d < c.r) { const ua = -ex / d, ub = -ez / d; consider(c.r - d, rx * ua + fx * ub, rz * ua + fz * ub, ca, cb); }
      } else if (hw - Math.abs(a) < hl - Math.abs(b)) {
        consider(hw - Math.abs(a) + c.r, -rx * Math.sign(a || 1), -rz * Math.sign(a || 1), a, b); // centre inside: out sideways
      } else {
        consider(hl - Math.abs(b) + c.r, -fx * Math.sign(b || 1), -fz * Math.sign(b || 1), a, b); // …or out the end
      }
    });
    // walls and fences: box against a segment (separating axes: the wall's normal, the car's two axes)
    collision.eachSegment(s.x, s.z, reach, (g) => {
      if (g.y0 > 1.5) return;
      const o = boxSegment(s, hl, hw, g, _seg);
      if (o) consider(o.depth, o.ux, o.uz);
    });
    if (best <= 1e-4) break;
    // as with the circles: part of the push moves the car, the rest swings it about its centre
    // (raising the yaw by dy moves the contact at (ox, oz) by (oz, -ox)·dy)
    const lever = oz * nx - ox * nz;
    let share = 1;
    if (Math.abs(lever) > 0.3) {
      share = 0.45;
      s.yaw += clamp(((1 - share) * best) / lever, -0.06, 0.06);
    }
    s.x += nx * best * share; s.z += nz * best * share;
    s.hitNx = nx; s.hitNz = nz; s.hitX = s.x + ox; s.hitZ = s.z + oz;
    const vn = s.vx * nx + s.vz * nz;
    if (vn < 0) {
      impact = Math.max(impact, -vn);
      const jx = -(1 + RESTITUTION) * vn * nx, jz = -(1 + RESTITUTION) * vn * nz;
      s.vx += jx; s.vz += jz;
      const inertia = (T.length * T.length + T.width * T.width) / 12;
      s.yawRate = s.yawRate * 0.7 + ((oz * jx - ox * jz) / inertia) * 0.6;
    }
  }
  return impact;
}

const _box = { nx: 0, nz: 0, depth: 0, x: 0, z: 0 }, _seg = { depth: 0, ux: 0, uz: 0 };

/**
 * A box (half-length hl, half-width hw, at s = { x, z, yaw }) against a wall segment
 * { ax, az, bx, bz }: null if apart, else out = { depth, ux, uz }, the shortest way to move the
 * box clear (separating axes: the wall's normal and the box's two axes).
 */
export function boxSegment(s, hl, hw, g, out = { depth: 0, ux: 0, uz: 0 }) {
  const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
  const ax = g.ax - s.x, az = g.az - s.z, bx = g.bx - s.x, bz = g.bz - s.z;
  const len = Math.hypot(bx - ax, bz - az);
  if (len < 1e-6) return null;
  let sep = Infinity, ux = 0, uz = 0;
  const wnx = -(bz - az) / len, wnz = (bx - ax) / len;
  // the wall's own normal: the box against the (zero-thickness) line
  const R = hl * Math.abs(fx * wnx + fz * wnz) + hw * Math.abs(rx * wnx + rz * wnz);
  const d = ax * wnx + az * wnz; // the wall's offset from the box's centre along its normal
  if (R - Math.abs(d) <= 0) return null;
  sep = R - Math.abs(d); ux = d > 0 ? -wnx : wnx; uz = d > 0 ? -wnz : wnz;
  for (const [px, pz, h] of [[fx, fz, hl], [rx, rz, hw]]) {
    const pa = ax * px + az * pz, pb = bx * px + bz * pz;
    const lo = Math.min(pa, pb), hi = Math.max(pa, pb);
    if (hi <= -h || lo >= h) return null; // a gap along this axis: not touching
    const back = h - lo, ahead = hi + h; // how far the box must move along -axis / +axis to clear it
    if (back < sep) { sep = back; ux = -px; uz = -pz; }
    if (ahead < sep) { sep = ahead; ux = px; uz = pz; }
  }
  out.depth = sep; out.ux = ux; out.uz = uz;
  return out;
}

/**
 * Two car bodies as rotated boxes (length × width, at { x, z, yaw }): null if they don't
 * overlap, otherwise out = { nx, nz, depth, x, z }: the shortest way to push a off b
 * (normal from b to a, depth in m) and where they touch (the deepest corner).
 */
export function boxOverlap(a, Ta, b, Tb, out = { nx: 0, nz: 0, depth: 0, x: 0, z: 0 }) {
  const A = box(a, Ta, _ba), B = box(b, Tb, _bb);
  const cx = a.x - b.x, cz = a.z - b.z;
  let depth = Infinity, nx = 0, nz = 0, onA = false;
  for (const [ax, az, mine] of [[A.fx, A.fz, true], [A.rx, A.rz, true], [B.fx, B.fz, false], [B.rx, B.rz, false]]) {
    const ra = A.hl * Math.abs(A.fx * ax + A.fz * az) + A.hw * Math.abs(A.rx * ax + A.rz * az);
    const rb = B.hl * Math.abs(B.fx * ax + B.fz * az) + B.hw * Math.abs(B.rx * ax + B.rz * az);
    const d = cx * ax + cz * az;
    const pen = ra + rb - Math.abs(d);
    if (pen <= 0) return null;
    if (pen < depth) { depth = pen; const sg = d >= 0 ? 1 : -1; nx = ax * sg; nz = az * sg; onA = mine; }
  }
  // the contact: a corner of one box pushed through a face of the other
  let px = 0, pz = 0, bestP = -Infinity;
  const corners = onA ? B : A, sign = onA ? 1 : -1;
  for (const [l, w] of CORNERS) {
    const x = corners.x + corners.fx * corners.hl * l + corners.rx * corners.hw * w;
    const z = corners.z + corners.fz * corners.hl * l + corners.rz * corners.hw * w;
    const p = (x * nx + z * nz) * sign;
    if (p > bestP + 1e-3) { bestP = p; px = x; pz = z; } else if (p > bestP - 1e-3) { px = (px + x) / 2; pz = (pz + z) / 2; }
  }
  out.nx = nx; out.nz = nz; out.depth = depth; out.x = px; out.z = pz;
  return out;
}

const CORNERS = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
const _ba = {}, _bb = {};
function box(s, T, o) {
  o.x = s.x; o.z = s.z;
  o.fx = -Math.sin(s.yaw); o.fz = -Math.cos(s.yaw);
  o.rx = Math.cos(s.yaw); o.rz = -Math.sin(s.yaw);
  o.hl = T.length / 2; o.hw = T.width / 2;
  return o;
}

/**
 * Two cars touching: pushes them apart and swaps momentum (heavier vans shove harder), with
 * a spin from where the hit lands on each. a and b are vehicle states with their types and
 * masses (car 1, van 1.6). Returns the closing speed (m/s) or 0 if they don't touch;
 * out (optional) gets the contact point and normal (pointing from b to a).
 */
export function carContact(a, Ta, ma, b, Tb, mb, out = null) {
  const best = boxOverlap(a, Ta, b, Tb, _box);
  if (!best) return 0;
  const { nx, nz, depth } = best, ia = 1 / ma, ib = 1 / mb, sum = ia + ib;
  // separate in proportion to how easily each one moves
  a.x += nx * depth * (ia / sum); a.z += nz * depth * (ia / sum);
  b.x -= nx * depth * (ib / sum); b.z -= nz * depth * (ib / sum);
  if (out) { out.x = best.x; out.z = best.z; out.nx = nx; out.nz = nz; }
  // relative velocity of the contact point (including spin) along the normal
  const rax = best.x - a.x, raz = best.z - a.z, rbx = best.x - b.x, rbz = best.z - b.z;
  // a point at offset (rx, rz) on a body spinning at yawRate moves at yawRate·(rz, -rx)
  const vax = a.vx + a.yawRate * raz, vaz = a.vz - a.yawRate * rax;
  const vbx = b.vx + b.yawRate * rbz, vbz = b.vz - b.yawRate * rbx;
  const vn = (vax - vbx) * nx + (vaz - vbz) * nz;
  if (vn >= 0) return 0;
  const Ia = (Ta.length ** 2 + Ta.width ** 2) / 12, Ib = (Tb.length ** 2 + Tb.width ** 2) / 12;
  const e = 0.25;
  const j = (-(1 + e) * vn) / sum; // impulse (per unit "mass")
  a.vx += nx * j * ia; a.vz += nz * j * ia;
  b.vx -= nx * j * ib; b.vz -= nz * j * ib;
  // torque: r × J, with yaw positive turning left (r × (nx, nz) in this frame is rz·nx - rx·nz)
  a.yawRate += ((raz * nx - rax * nz) * j * ia) / Ia * 0.6;
  b.yawRate -= ((rbz * nx - rbx * nz) * j * ib) / Ib * 0.6;
  return -vn;
}

/** True if a car of this type at (x, z, yaw) would overlap nothing solid. */
export function fitsAt(collision, T, x, z, yaw) {
  const circles = bodyCircles({ x, z, yaw }, T, []);
  for (const c of circles) {
    if (collision.insideBuilding(c.x, c.z)) return false;
    const q = collision.resolve(c.x, c.z, c.r);
    if (Math.hypot(q.x - c.x, q.z - c.z) > 0.02) return false;
  }
  return true;
}

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}
