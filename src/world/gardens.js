/**
 * Whose back garden is whose (tested in fences.test.mjs; no three.js). A plot runs straight back
 * from its house's rear wall. Where two rows of houses meet at a corner, or stand back to back,
 * their plots would overlap and every fence of one would cut through the other's, so each spot
 * belongs to the house whose rear wall is nearer, with one fence where the two meet.
 *
 * A plot: { px, pz: one end of the rear wall, ux, uz: along it, ox, oz: straight back from it,
 *           l: its length, at: [[metres along, how deep the garden is there], …] in order }
 */

/** How deep the plot is `a` metres along its rear wall. */
export function depthAt(g, a) {
  const at = g.at;
  for (let i = 1; i < at.length; i++) {
    if (a > at[i][0] && i < at.length - 1) continue;
    const [a0, d0] = at[i - 1], [a1, d1] = at[i];
    return a1 - a0 < 1e-6 ? d1 : d0 + (d1 - d0) * Math.max(0, Math.min(1, (a - a0) / (a1 - a0)));
  }
  return at[0][1];
}

export const behind = (g, x, z) => (x - g.px) * g.ox + (z - g.pz) * g.oz; // metres straight back from the rear wall
export function inPlot(g, x, z, pad = 0) {
  const d = behind(g, x, z), a = (x - g.px) * g.ux + (z - g.pz) * g.uz;
  return a >= -pad && a <= g.l + pad && d >= -pad && d <= depthAt(g, a) + pad;
}

/** The other plots that could overlap each one: sets g.near. */
export function findNeighbours(plots) {
  for (const g of plots) {
    const deep = Math.max(...g.at.map((q) => q[1]));
    g.r = Math.hypot(g.l, deep) / 2;
    g.cx = g.px + (g.ux * g.l + g.ox * deep) / 2;
    g.cz = g.pz + (g.uz * g.l + g.oz * deep) / 2;
    g.near = [];
  }
  for (let i = 0; i < plots.length; i++) for (let j = i + 1; j < plots.length; j++) {
    const a = plots[i], b = plots[j];
    if (Math.hypot(a.cx - b.cx, a.cz - b.cz) < a.r + b.r) { a.near.push(b); b.near.push(a); }
  }
}

/** True when (x, z), on or in g's plot, is really another house's garden. */
export const taken = (g, x, z, except = null) => {
  const d = behind(g, x, z);
  return g.near.some((o) => o !== except && behind(o, x, z) < d - 0.1 && inPlot(o, x, z, -0.05));
};

/** The line two overlapping plots meet along, [x0, z0, x1, z1], or null (side by side, or not overlapping). */
export function meeting(a, b, step = 0.25) {
  if (a.ox * b.ox + a.oz * b.oz > 0.9) return null;
  // the same distance from both rear walls: a straight line
  const nx = a.ox - b.ox, nz = a.oz - b.oz, n = nx * nx + nz * nz;
  const c = a.px * a.ox + a.pz * a.oz - b.px * b.ox - b.pz * b.oz;
  const mx = (a.cx + b.cx) / 2, mz = (a.cz + b.cz) / 2, off = (c - mx * nx - mz * nz) / n;
  const x = mx + nx * off, z = mz + nz * off, dx = -nz / Math.sqrt(n), dz = nx / Math.sqrt(n);
  let t0 = null, t1 = null;
  for (let t = -45; t <= 45; t += step) {
    if (!inPlot(a, x + dx * t, z + dz * t) || !inPlot(b, x + dx * t, z + dz * t)) continue;
    t0 ??= t;
    t1 = t;
  }
  return t0 === null || t1 - t0 < 1 ? null : [x + dx * t0, z + dz * t0, x + dx * t1, z + dz * t1];
}
