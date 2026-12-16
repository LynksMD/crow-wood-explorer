/**
 * Where Shep's van and tent go (pure maths, so it's testable without the game: spots.test.mjs).
 *
 * Model coordinates, like every vehicle here: +x to the right, forward is -z, and an object turned
 * by `yaw` (three.js rotation.y) has its forward along (-sin yaw, -cos yaw).
 */

/** World (wx, wz) → the model coordinates (x right, z backwards) of something at (px, pz) turned by yaw. */
export function toLocal(wx, wz, px, pz, yaw) {
  const dx = wx - px, dz = wz - pz, c = Math.cos(yaw), s = Math.sin(yaw);
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}

/** Model (x, z) of something at (px, pz) turned by yaw → world [wx, wz]. */
export function toWorld(x, z, px, pz, yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [px + x * c + z * s, pz - x * s + z * c];
}

/**
 * A kerbside parking spot on `road` ({ points: [[x, z]…], width }) near (x, z): on the side of the
 * road the player's on, facing the way traffic goes on that side (UK: kerb on the van's left).
 * `closest(seg, x, z)` → { d, px, pz } (CollisionWorld.closest); `ok(spot)` says if the van fits.
 */
export function kerbSpot(road, x, z, closest, ok) {
  let best = null;
  const pts = road.points;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const c = closest({ ax, az, bx, bz }, x, z);
    if (!best || c.d < best.c.d) best = { c, ax, az, bx, bz };
  }
  if (!best) return null;
  const len = Math.hypot(best.bx - best.ax, best.bz - best.az) || 1;
  const dx = (best.bx - best.ax) / len, dz = (best.bz - best.az) / len;
  const rx = -dz, rz = dx; // right of the road's direction
  const side = (x - best.c.px) * rx + (z - best.c.pz) * rz >= 0 ? 1 : -1;
  const off = Math.max(0, (road.width || 6) / 2 - 1.15);
  const kx = best.c.px + rx * side * off, kz = best.c.pz + rz * side * off;
  // kerb on the right of the road's direction → face against it, so the kerb's on the van's left
  const hx = side > 0 ? -dx : dx, hz = side > 0 ? -dz : dz;
  const yaw = Math.atan2(-hx, -hz);
  for (const t of [0, 4, -4, 8, -8, 12, -12, 17, -17, 23, -23]) {
    const s = { x: kx + dx * t, z: kz + dz * t, yaw };
    if (ok(s)) return s;
  }
  return null;
}

/**
 * Places to pitch the tent near a van at `van` ({ x, z, yaw }), best first: on its left (the
 * kerb side), its right, behind it, a bit further out, then round the van out to ~13 m (door
 * towards the van), for when it's parked on a street. Each comes with the points of its footprint
 * (and the table and chair) to check for room: { x, z, yaw, camp, points: [[wx, wz]…] }.
 */
export function tentSpots(van, VAN, TENT) {
  const side = VAN.width / 2 + TENT.half + 0.9;
  // [x, z] beside the van, and which side of the tent the table and chair go (-1 left, away from the van)
  const local = [[-side, 0.3, -1], [side, 0.3, 1], [0, VAN.length / 2 + 1.4 - TENT.front, -1], [-side - 1.6, 0.3, -1], [side + 1.6, 0.3, 1]];
  const foot = [];
  for (const fx of [-TENT.half, 0, TENT.half]) for (const fz of [TENT.front, -1, 0, 1, TENT.back]) foot.push([fx, fz]);
  const spot = (x, z, yaw, camp) => {
    // (and the table and chair)
    const all = [...foot, [camp * (TENT.half + 0.9), TENT.front - 0.2], [camp * (TENT.half + 1.1), TENT.front + 0.6]];
    return { x, z, yaw, camp, points: all.map(([fx, fz]) => toWorld(fx, fz, x, z, yaw)) };
  };
  const out = local.map(([lx, lz, camp]) => spot(...toWorld(lx, lz, van.x, van.z, van.yaw), van.yaw, camp));
  for (const d of [7, 10, 13]) {
    for (let i = 0; i < 16; i++) {
      const a = van.yaw + Math.PI / 2 + (i / 16) * Math.PI * 2; // (starting on the van's left)
      const x = van.x - Math.sin(a) * d, z = van.z - Math.cos(a) * d;
      out.push(spot(x, z, Math.atan2(-(van.x - x), -(van.z - z)), -1));
    }
  }
  return out;
}
