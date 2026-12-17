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
 * The electric and petrol ones wheelie (hold Space); a push bike hops. Petrol ones have to be
 * hot-wired first (`ignition`); the electric ones just switch on.
 */
const common = {
  label: 'bike', bike: true, mass: 0.08, // (with a rider, next to a car's 1)
  width: 0.5, wheelbase: 1.06, wheelRadius: 0.34, cgFront: 0.55, cgHeight: 0.3,
  circles: [0.5, 0, -0.5], radius: 0.3,
  peakSlip: 0.16, rearStiff: 1.3, slideGrip: 0.8, rearDrive: 0.5, handbrakeGrip: 0.4,
  steerRate: 5,
};

/** An electric dirt bike: instant pull, knobbly tyres (good on grass), wheelies. */
const dirt = {
  ...common, electric: true, wheelie: 1, width: 0.56, wheelRadius: 0.31, cgFront: 0.6, cgHeight: 0.42,
  circles: [0.55, 0, -0.55], radius: 0.31, rearDrive: 0.85, brake: 10.5, grip: 10.5, reverseTop: 1.5,
  maxSteer: 0.68, steerFall: 8, rolling: 0.3, drag: 0.0011, hop: 2.6,
};

/** A petrol road bike: road tyres (slippy on grass), has to be hot-wired. */
const road = {
  ...common, petrol: true, ignition: true, roadTyres: true, width: 0.7, cgHeight: 0.48,
  circles: [0.6, 0, -0.6], radius: 0.34, rearDrive: 0.9, reverseTop: 1.2, peakSlip: 0.14,
  rolling: 0.25, hop: 0,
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
    accel: 4.6, top: 24.5, brake: 9, grip: 10, mass: 0.2, maxSteer: 0.62, steerFall: 8, drag: 0.0013, wheelie: 0.8,
  },
  // ≈ 65 mph
  motorbike: {
    ...road, kind: 'motorbike', name: 'motorbike', length: 2.02, wheelbase: 1.33, wheelRadius: 0.31, cgFront: 0.64,
    accel: 6.6, top: 29, brake: 11, grip: 11, mass: 0.22, maxSteer: 0.58, steerFall: 9, drag: 0.001, wheelie: 0.85,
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
  surron: { seat: [0, 0.86, 0.16], grip: [0.36, 1.06, -0.33], head: [0, 0.9, -0.42], rake: 0.42, crank: [0, 0.38, 0.06], crankLength: 0, pedalX: 0.2, lean: 0.6, tail: [0, 0.85, 0.83] },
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

export const LOOP_OUT = 1.22; // rad: past this the bike goes over backwards and you come off
export const WHEELIE_MIN = 0.22; // rad: the front's properly up (it counts, and the steering goes light)

/**
 * One step of a wheelie (hold Space on a motor bike): the throttle lifts the front, gravity brings it
 * down, so tap or feather W to hold it up (the balance point's wherever you keep it); let off and it
 * comes down, S (the back brake) drops it quickly. w: { a: angle (rad, nose up), av: its rate (rad/s) };
 * T.wheelie is how much grunt the bike has for it (a moped barely lifts); it needs a little speed.
 */
export function stepWheelie(w, T, { space = false, throttle = 0, speed = 0, air = false }, dt) {
  const lift = space && !air && speed > 1.2 && throttle > 0 ? (T.wheelie || 0) * 10 * throttle : 0;
  const drop = w.a > 0 || lift ? 7.5 * Math.cos(Math.min(w.a, 1.5)) + (throttle < 0 ? 12 : 0) : 0;
  w.av += (lift - drop) * dt;
  w.av *= Math.exp(-4 * dt);
  w.a += w.av * dt;
  if (w.a <= 0) { w.a = 0; w.av = Math.max(0, w.av); }
  return w;
}
