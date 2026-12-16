/**
 * The park's edge: which paths really lead out through it, and the gaps left in its fence (tested
 * in fences.test.mjs; no three.js). The edge is made of several things that don't know about each
 * other (mapped railings, gates, hedges, the back fences of the gardens), so they don't always
 * quite meet. World.closeParkEdge puts panels in what edgeGaps finds.
 */

/**
 * Does a path carry on out of the park after crossing its edge at `P`, between points i-1 and i?
 * dir: 1 when its later points are the outside ones, -1 the earlier. Some just stop at the fence.
 */
export function leadsOut(road, i, P, dir, roads, min = 4) {
  const pts = road.points;
  let far = 0, [x, z] = P, k = dir > 0 ? i : i - 1;
  for (; k >= 0 && k < pts.length; k += dir) {
    far += Math.hypot(pts[k][0] - x, pts[k][1] - z);
    [x, z] = pts[k];
    if (far >= min) return true;
  }
  return roads.some((r) => r !== road && r.points.some((q) => Math.hypot(q[0] - x, q[1] - z) < 0.5)); // (or joins another way there)
}

/**
 * Gaps in the fence along a ring: [{ points, length }]. At each step along it:
 *   cover(x, z, nx, nz) → [x, z] of the fence or wall that closes it just there (n: across the
 *                  edge; one that only ends nearby doesn't), or null
 *   open(x, z)  → true where it should be open (a path through it)
 *   edge(x, z, nx, nz) → false where the ring isn't the edge (park on both sides)
 * Only gaps up to `max` m that start or end at a fence are gaps; longer ones are simply open.
 */
export function edgeGaps(ring, { cover, open, edge, max = 18, step = 0.25 }) {
  const pts = [];
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length], len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-6) continue;
    const n = Math.max(1, Math.ceil(len / step)), nx = (bz - az) / len, nz = -(bx - ax) / len;
    for (let k = 0; k < n; k++) {
      const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n;
      const at = !edge(x, z, nx, nz) ? 'in' : open(x, z) ? 'open' : cover(x, z, nx, nz) || 'gap';
      pts.push({ x, z, at, corner: k === 0 });
    }
  }
  const N = pts.length, start = pts.findIndex((p) => p.at !== 'gap');
  if (start < 0) return [];
  const out = [];
  for (let i = 1; i <= N; i++) {
    if (pts[(start + i) % N].at !== 'gap') continue;
    const before = pts[(start + i - 1) % N], points = [];
    let p = pts[(start + i) % N];
    for (let first = true; p.at === 'gap'; first = false) {
      if (first || p.corner) points.push([p.x, p.z]);
      p = pts[(start + ++i) % N];
    }
    points.push([p.x, p.z]);
    // from the fence on one side to the fence on the other
    if (Array.isArray(before.at)) points.unshift(before.at);
    if (Array.isArray(p.at)) points.push(p.at);
    if (!Array.isArray(before.at) && !Array.isArray(p.at)) continue;
    let length = 0;
    for (let k = 1; k < points.length; k++) length += Math.hypot(points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1]);
    if (length > 0.3 && length <= max) out.push({ points, length });
  }
  return out;
}

/** Where a–b crosses c–d, or null. */
export function crossing(a, b, c, d) {
  const r = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
  if (!r) return null;
  const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / r, u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / r;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])] : null;
}

/** The nearest point to (x, z) on a segment. */
export function nearestOn(s, x, z) {
  const ex = s.bx - s.ax, ez = s.bz - s.az, l = ex * ex + ez * ez;
  const t = l ? Math.max(0, Math.min(1, ((x - s.ax) * ex + (z - s.az) * ez) / l)) : 0;
  return [s.ax + ex * t, s.az + ez * t];
}
