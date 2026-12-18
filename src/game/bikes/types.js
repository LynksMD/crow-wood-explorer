/**
 * How the bikes handle (src/game/vehicleSim.js, the cars' physics with a bike's numbers), and where
 * their touch points are (metres from the middle of the wheelbase on the ground, -z forwards), used
 * by the model and by the rider's hands, feet and seat alike. No three.js, so Node can test it.
 *
 * Five kinds:
 *  - pedal      a push bike.
 *  - surron     an electric off-road bike, Sur-Ron Light Bee X sized: 1.87 m long, 1.255 m between
 *               the axles, 19" spoked wheels, about 56 kg, 75 km/h flat out (sur-ron.co.uk spec).
 *  - talaria    its rival, Talaria Sting R MX4 sized: 1.25 m wheelbase, 840 mm seat, about 66 kg,
 *               a touch quicker (84 km/h, de-restricted, as they're mostly ridden round here).
 *  - moped      a 125 cc scooter with a delivery box on the back (12" wheels, step-through).
 *  - motorbike  a 125 cc road bike (17" wheels, tank, twin shocks).
 * They all wheelie (hold Space and W; see stepWheelie), and the push bike and the dirt bikes hop (tap
 * Space). Petrol ones have to be hot-wired first (`ignition`); the electric ones just switch on.
 * Wheelies: `wheelie` is how much grunt it has to lift the front with, `balance` its balance point
 * (rad: where the weight's over the back tyre) and `pop` the kick that gets it up (rad/s).
 */
const common = {
  label: 'bike', bike: true, mass: 0.08, // (with a rider, next to a car's 1)
  width: 0.5, wheelbase: 1.06, wheelRadius: 0.34, cgFront: 0.55, cgHeight: 0.3,
  circles: [0.5, 0, -0.5], radius: 0.3,
  peakSlip: 0.16, rearStiff: 1.3, slideGrip: 0.8, rearDrive: 0.5, handbrakeGrip: 0.4,
  steerRate: 5, balance: 0.92, pop: 1.2,
};

/** An electric dirt bike: instant pull, knobbly tyres (good on grass), wheelies. */
const dirt = {
  ...common, electric: true, wheelie: 1, balance: 0.9, pop: 1.3, width: 0.56, wheelRadius: 0.31, cgFront: 0.6, cgHeight: 0.42,
  circles: [0.55, 0, -0.55], radius: 0.31, rearDrive: 0.85, brake: 10.5, grip: 10.5, reverseTop: 1.5,
  maxSteer: 0.68, steerFall: 8, rolling: 0.3, drag: 0.0011, hop: 2.6,
};

/** A petrol road bike: road tyres (slippy on grass), has to be hot-wired. */
const road = {
  ...common, petrol: true, ignition: true, roadTyres: true, width: 0.7, cgHeight: 0.48,
  circles: [0.6, 0, -0.6], radius: 0.34, rearDrive: 0.9, reverseTop: 1.2, peakSlip: 0.14,
  rolling: 0.25, hop: 0, balance: 0.86, pop: 1.7, // (a clutch to dump)
};

/**
 * Bike ids (Vehicles): FIRST_ID + its place in location.config.json → "bikes" (at most MAX of them), so every
 * game and the lobby server agree which is which.
 */
export const BIKE_FIRST_ID = 2900; // (above the parked cars, under Shep's van at 2990 and the traffic at 3000+)
export const BIKE_MAX = 60;

/** The ids of the push bikes (the paper round's only allowed on one: server/jobs.js checks). */
export const pedalIds = (config) => new Set((config.bikes || []).slice(0, BIKE_MAX).flatMap((b, i) => ((BIKE_TYPES[b.kind] || BIKE_TYPES.pedal).kind === 'pedal' ? [BIKE_FIRST_ID + i] : [])));

export const BIKE_TYPES = {
  // as quick as a sprint and a bit more, without getting out of breath (≈ 24 mph flat out)
  pedal: {
    ...common, kind: 'pedal', name: 'bike', length: 1.7, accel: 4.2, top: 11.5, reverseTop: 1.5, brake: 8.5, grip: 9.5,
    maxSteer: 0.75, steerFall: 6, rolling: 0.25, drag: 0.002, hop: 3.4,
    wheelie: 0.8, balance: 1.0, pop: 1.5, engineBrake: 0.5, // (a yank on the bars and a hard pedal stroke; the rider sits well back; it freewheels)
  },
  // ≈ 47 mph
  surron: {
    ...dirt, kind: 'surron', name: 'Sur-Ron', length: 1.87, wheelbase: 1.255, accel: 8.2, top: 21, mass: 0.11,
  },
  // ≈ 52 mph, and a bit heavier
  talaria: {
    ...dirt, kind: 'talaria', name: 'Talaria', length: 1.9, wheelbase: 1.25, accel: 8.6, top: 23, mass: 0.12, wheelie: 1.05,
  },
  // ≈ 55 mph, gently
  moped: {
    ...road, kind: 'moped', name: 'moped', length: 1.92, wheelbase: 1.32, wheelRadius: 0.255, cgFront: 0.62,
    accel: 4.6, top: 24.5, brake: 9, grip: 10, mass: 0.2, maxSteer: 0.62, steerFall: 8, drag: 0.0013, wheelie: 0.78, pop: 1, balance: 0.8, // (no clutch: it has to be coaxed up)
  },
  // ≈ 65 mph
  motorbike: {
    ...road, kind: 'motorbike', name: 'motorbike', length: 2.02, wheelbase: 1.33, wheelRadius: 0.31, cgFront: 0.64,
    accel: 6.6, top: 29, brake: 11, grip: 11, mass: 0.22, maxSteer: 0.58, steerFall: 9, drag: 0.001, wheelie: 0.9,
  },
};
// (the generic electric bike from before the Sur-Ron and the Talaria: an old config's "electric")
BIKE_TYPES.electric = BIKE_TYPES.surron;

/**
 * Saddle, grips, steering axis (head: its top; rake: how far it leans back, rad) and the cranks, or
 * for the motor ones the footpegs / footboard (crankLength 0: the feet stay put), and the tail light.
 */
export const FIT = {
  pedal: { seat: [0, 0.92, 0.2], grip: [0.3, 1.04, -0.32], head: [0, 0.82, -0.36], rake: 0.32, crank: [0, 0.3, 0.08], crankLength: 0.165, pedalX: 0.13, lean: 0.85, tail: [0, 0.74, 0.24] },
  // (the Sur-Ron's are tools/blender/build_surron.py's: the head over a point 30 cm behind the front axle, as on a Light Bee X)
  surron: { seat: [0, 0.87, 0.16], grip: [0.345, 1.06, -0.27], head: [0, 0.9, -0.33], rake: 0.42, crank: [0, 0.375, 0.06], crankLength: 0, pedalX: 0.2, lean: 0.6, tail: [0, 0.865, 0.9] },
  talaria: { seat: [0, 0.88, 0.17], grip: [0.36, 1.08, -0.32], head: [0, 0.92, -0.41], rake: 0.42, crank: [0, 0.39, 0.06], crankLength: 0, pedalX: 0.2, lean: 0.6, tail: [0, 0.87, 0.86] },
  moped: { seat: [0, 0.8, 0.14], grip: [0.33, 1.06, -0.3], head: [0, 0.98, -0.52], rake: 0.46, crank: [0, 0.33, -0.18], crankLength: 0, pedalX: 0.15, lean: 0.25, tail: [0, 0.72, 0.93] },
  motorbike: { seat: [0, 0.82, 0.16], grip: [0.36, 1.04, -0.3], head: [0, 0.93, -0.48], rake: 0.45, crank: [0, 0.4, 0.14], crankLength: 0, pedalX: 0.18, lean: 0.5, tail: [0, 0.8, 0.93] },
};
FIT.electric = FIT.surron;

/** Where a pedal is (side -1 left, +1 right) with the cranks turned to `angle` (forwards over the top). */
export function pedalAt(fit, side, angle, out = [0, 0, 0]) {
  const a = angle + (side > 0 ? 0 : Math.PI);
  out[0] = side * fit.pedalX;
  out[1] = fit.crank[1] + Math.cos(a) * fit.crankLength;
  out[2] = fit.crank[2] - Math.sin(a) * fit.crankLength;
  return out;
}

/** How fast the cranks turn (rad/s) at a ground speed: the gears keep it between a plod and a spin. */
export const cadence = (speed) => (speed < 0.2 ? 0 : Math.min(2, 0.7 + speed * 0.12) * Math.PI * 2);

/** How far a bike leans (radians, + = right side up, i.e. leaning left) to hold a turn of sideways acceleration a (right +). */
export const leanFor = (a) => -Math.max(-0.75, Math.min(0.75, Math.atan(a / 9.81)));

/** A ledge too tall to ride up: it rises more than a kerb, and steeper than the steepest ramp. */
export const tooSteep = (rise, moved) => rise > Math.max(0.22, moved * 4.5);

/* ------------------------------------------------------------------ wheelies */

export const LOOP_OUT = 1.32; // rad (≈ 76°): past this the bike goes over backwards and you come off
export const WHEELIE_MIN = 0.22; // rad: the front's properly up (it counts, and you steer by leaning)
export const SIDE_MAX = 0.42; // rad: lean further than this on the back wheel and the front has to come down

const GRAVITY = 5.4; // rad/s²: how hard the front falls from flat (less as it nears the balance point)
const LIFT = 11; // rad/s²: what full throttle lifts with (× the bike's `wheelie` grunt)
const LEAN_BACK = 1.6; // rad/s²: the rider's weight thrown back (Space), most at the start
const LEAN_FORWARD = 4.5; // rad/s²: let go of Space with the front up and you lean over the bars
const REAR_BRAKE = 13; // rad/s²: S, the back brake: the classic way to save one going over
const SIDE_FALL = 5; // rad/s² per rad of lean: on one wheel it falls over sideways…
const SIDE_IN = 2.6; // rad/s²: …and A/D shift your weight to catch it
const MIN_SPEED = 0.7; // m/s: slower than this there's nothing to lift it with

/**
 * How much the back wheel can lift the front at this speed (1 off the line, falling towards the top
 * speed: a bike's out of puff, or in a tall gear, up there).
 */
export const pull = (speed, T) => Math.max(0.45, Math.min(1, 1.15 - 0.7 * (speed / T.top)));

export const newWheelie = () => ({ a: 0, av: 0, lean: 0, lv: 0, grip: 0, sway: 0, armed: true, down: 0, landed: 0 });

/**
 * One step of a wheelie, modelled on the real thing (and on how the good bike games play it):
 *  - hold Space to throw your weight back and W to open the throttle: the back wheel's drive lifts
 *    the front. A keyboard's W is on or off, so it works a twist grip (`grip`) that opens over about
 *    a fifth of a second and snaps shut, so taps and holds feather it.
 *  - gravity pulls the front back down, less and less as it nears the bike's balance point
 *    (T.balance, where the weight's right over the back tyre), and past it, it pulls it over
 *    backwards: there's a sweet spot to hover in with a feathered throttle, and too far you loop it
 *    (LOOP_OUT) unless you dab the back brake (S), which brings the front down hard.
 *  - getting it up: open the throttle and lean back at the same moment and it pops (a clutch dump on
 *    a petrol bike, a yank on the bars and a pedal stroke on a push bike, T.pop); it's easiest at low
 *    speed, and harder up near the top speed (`pull`).
 *  - on one wheel it also wants to fall over sideways (more slowly the faster you're going), nudged by
 *    the bumps (`sway`); A/D shift your weight to keep it upright, and how you lean is how it turns.
 *    Lean past SIDE_MAX and the front has to come down.
 *  - in the air, the throttle lifts the nose and the brake drops it (the back wheel's spin), so you can
 *    land on the back wheel and ride it out.
 * w: newWheelie(); a: nose up (rad), lean: + right side down (rad), down > 0: being forced down (s),
 * landed: how fast the front came down (rad/s) on the step it touched, else 0.
 * rand: a 0–1 random source (tests pass a seeded one). Returns w.
 */
export function stepWheelie(w, T, { space = false, throttle = 0, steer = 0, speed = 0, air = false } = {}, dt, rand = Math.random) {
  const bp = T.balance || 0.9, phi = Math.PI / 2 - bp;
  const on = !air && speed > MIN_SPEED;
  // the twist grip: opens over ~0.2 s, shuts in ~0.12 s
  const want = space && on && throttle > 0 && w.down <= 0 ? throttle : 0;
  w.grip = want > w.grip ? Math.min(want, w.grip + dt * 5) : Math.max(want, w.grip - dt * 8);
  // the pop: throttle and Space together, from flat
  if (w.a < 0.05 && (!space || throttle <= 0)) w.armed = true;
  if (w.armed && space && throttle > 0 && on && w.a < 0.05 && w.down <= 0) {
    w.armed = false;
    w.av += (T.pop || 1.2) * pull(speed, T);
  }
  let acc = 0;
  if (air) {
    // nothing touching: leaning back on the gas, the back wheel's spin tips it up (to the balance point
    // at most); the brake tips it down; otherwise the nose slowly follows the flight
    acc = space && throttle > 0 ? 2.8 * throttle : throttle < 0 ? 6 * throttle : w.a > 0 ? -1.5 : 0;
    if (w.a >= bp && acc > 0) acc = 0;
  } else if (w.a > 0 || w.grip > 0) {
    const a = Math.min(w.a, 1.5);
    acc = -GRAVITY * Math.cos(a + phi) / Math.cos(phi);
    acc += (T.wheelie || 0) * LIFT * w.grip * pull(speed, T);
    if (space && w.down <= 0) acc += LEAN_BACK * Math.max(0, 1 - a / bp);
    else if (w.a > 0) acc -= LEAN_FORWARD;
    if (w.a > 0 && throttle <= 0) acc -= T.engineBrake ?? 1.5; // (off the throttle, the engine braking the back wheel tips it down)
    if (throttle < 0) acc += REAR_BRAKE * throttle; // (the brake's -1)
    if (w.down > 0) acc -= REAR_BRAKE;
    if (!on && w.a > 0) acc -= 6; // (rolled to a stop: it comes down)
  }
  const was = w.a;
  w.av += acc * dt;
  w.av *= Math.exp(-5 * dt); // (heavy: it rises and falls over a good fraction of a second, so it can be caught)
  w.a += w.av * dt;
  if (air && w.a > bp) { w.a = bp; w.av = Math.min(0, w.av); }
  w.landed = was > 0 && w.a <= 0 ? -w.av : 0;
  if (w.a <= 0) { w.a = 0; w.av = Math.max(0, w.av); }
  w.down = Math.max(0, w.down - dt);
  // side to side
  if (w.a > WHEELIE_MIN * 0.5 && !air) {
    // the bumps: a slowly wandering push (an Ornstein–Uhlenbeck walk)
    w.sway += (-w.sway * 1.6 + (rand() * 2 - 1) * 8) * dt;
    const fall = SIDE_FALL / (1 + speed / 9);
    w.lv += (fall * Math.sin(w.lean) + w.sway * 0.55 + SIDE_IN * Math.max(-1, Math.min(1, steer))) * dt;
    w.lv *= Math.exp(-1.8 * dt);
    w.lean += w.lv * dt;
    if (Math.abs(w.lean) > SIDE_MAX) { w.down = 0.5; w.lv *= 0.3; } // lost it sideways: the front goes down
    w.lean = Math.max(-SIDE_MAX, Math.min(SIDE_MAX, w.lean));
  } else {
    // both wheels down (or flying): upright again
    const k = Math.exp(-7 * dt);
    w.lean *= k; w.lv *= k; w.sway *= k;
  }
  return w;
}

/**
 * Riding on the back wheel you steer by leaning: the bars barely matter. The steering a wheelie
 * gives the sim (src/game/vehicleSim.js), from the lean and a little of the input.
 */
export const wheelieSteer = (w, steer) => Math.max(-1, Math.min(1, (w.lean / SIDE_MAX) * 0.65 + steer * 0.12));

/** Hovering on the balance point (just under it, or a touch past): the skill a wheelie's scored on. */
export const inSweetSpot = (a, T) => a > (T.balance || 0.9) - 0.2 && a < (T.balance || 0.9) + 0.08;
