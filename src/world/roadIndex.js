/** Spatial index of road/path centrelines for "what street am I on?" and placement checks. */
export class RoadIndex {
  constructor(roads, cell = 25) {
    this.cell = cell;
    this.grid = new Map();
    for (const road of roads) {
      for (let i = 0; i < road.points.length - 1; i++) {
        const [ax, az] = road.points[i], [bx, bz] = road.points[i + 1];
        const seg = { ax, az, bx, bz, road };
        const pad = road.width / 2;
        for (let cx = Math.floor((Math.min(ax, bx) - pad) / cell); cx <= Math.floor((Math.max(ax, bx) + pad) / cell); cx++) {
          for (let cz = Math.floor((Math.min(az, bz) - pad) / cell); cz <= Math.floor((Math.max(az, bz) + pad) / cell); cz++) {
            const k = `${cx},${cz}`;
            if (!this.grid.has(k)) this.grid.set(k, []);
            this.grid.get(k).push(seg);
          }
        }
      }
    }
  }

  /** Returns { road, distance } of the nearest road within maxDist, optionally filtered. */
  nearest(x, z, maxDist = 30, filter = null) {
    let best = null, bestD = maxDist;
    const c = this.cell;
    const r = Math.ceil(maxDist / c);
    const cx0 = Math.floor(x / c), cz0 = Math.floor(z / c);
    for (let cx = cx0 - r; cx <= cx0 + r; cx++) {
      for (let cz = cz0 - r; cz <= cz0 + r; cz++) {
        const segs = this.grid.get(`${cx},${cz}`);
        if (!segs) continue;
        for (const s of segs) {
          if (filter && !filter(s.road)) continue;
          const d = distToSegment(x, z, s) - s.road.width / 2;
          if (d < bestD) { bestD = d; best = s.road; }
        }
      }
    }
    return best ? { road: best, distance: Math.max(0, bestD) } : null;
  }

  /** True if (x, z) is within `margin` metres of any road/path surface. */
  isNear(x, z, margin = 1) {
    const segs = this.grid.get(`${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`);
    if (!segs) return false;
    for (const s of segs) if (distToSegment(x, z, s) < s.road.width / 2 + margin) return true;
    return false;
  }
}

function distToSegment(x, z, s) {
  const dx = s.bx - s.ax, dz = s.bz - s.az;
  const len2 = dx * dx + dz * dz || 1e-9;
  const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / len2));
  return Math.hypot(x - (s.ax + dx * t), z - (s.az + dz * t));
}
