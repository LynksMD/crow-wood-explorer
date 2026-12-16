/**
 * How the bikes handle (src/game/vehicleSim.js, the cars' physics with a bike's numbers), and where
 * their touch points are (metres from the middle of the wheelbase on the ground, -z forwards), used
 * by the model and by the rider's hands, feet and seat alike. No three.js, so Node can test it.
 */
const common = {
  label: 'bike', bike: true, mass: 0.08, // (with a rider, next to a car's 1)
  width: 0.5, wheelbase: 1.06, wheelRadius: 0.34, cgFront: 0.55, cgHeight: 0.3,
  circles: [0.5, 0, -0.5], radius: 0.3,
  peakSlip: 0.16, rearStiff: 1.3, slideGrip: 0.8, rearDrive: 0.5, handbrakeGrip: 0.4,
  steerRate: 5,
};

export const BIKE_TYPES = {
  // as quick as a sprint and a bit more, without getting out of breath (≈ 24 mph flat out)
  pedal: {
    ...common, length: 1.7, accel: 4.2, top: 11.5, reverseTop: 1.5, brake: 8.5, grip: 9.5,
    maxSteer: 0.75, steerFall: 6, rolling: 0.25, drag: 0.002, hop: 3.4,
  },
  // an electric off-road bike: ≈ 38 mph, pegs instead of pedals
  electric: {
    ...common, length: 1.8, accel: 6.5, top: 18, reverseTop: 1.5, brake: 10, grip: 10.5, mass: 0.12,
    maxSteer: 0.7, steerFall: 7, rolling: 0.3, drag: 0.0015, hop: 2.8, electric: true,
  },
};

/** Saddle, grips, steering axis and cranks. */
export const FIT = {
  pedal: { seat: [0, 0.92, 0.2], grip: [0.3, 1.04, -0.32], head: [0, 0.82, -0.36], crank: [0, 0.3, 0.08], crankLength: 0.165, pedalX: 0.13, lean: 0.85 },
  electric: { seat: [0, 0.86, 0.16], grip: [0.35, 1.08, -0.34], head: [0, 0.84, -0.36], crank: [0, 0.36, 0.06], crankLength: 0.02, pedalX: 0.2, lean: 0.6 },
};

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
