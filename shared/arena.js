/** Polygon helpers shared by the tag and hide-and-seek arena checks on the server (server/games.js) and in the game. */

/** Is (x, z) inside the polygon [[x, z]…]? */
export function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from (x, z) to the polygon's edge. */
export function distToPoly(x, z, poly) {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j], [bx, bz] = poly[i];
    const L2 = (bx - ax) ** 2 + (bz - az) ** 2 || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / L2));
    best = Math.min(best, Math.hypot(ax + (bx - ax) * t - x, az + (bz - az) * t - z));
  }
  return best;
}

/** Inside the polygon, or no more than `margin` metres outside it. */
export function nearPoly(x, z, poly, margin) {
  return pointInPoly(x, z, poly) || distToPoly(x, z, poly) <= margin;
}

/** Inside (or within `margin` metres of) any of the polygons: hide and seek's play area is The Bongs and Crowy. */
export function nearAnyPoly(x, z, polys, margin = 0) {
  return polys.some((poly) => (margin > 0 ? nearPoly(x, z, poly, margin) : pointInPoly(x, z, poly)));
}
