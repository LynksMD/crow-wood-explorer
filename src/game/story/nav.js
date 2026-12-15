import { MASS } from '../../world/collision.js';

const MOVABLE = Object.fromEntries(Object.keys(MASS).map((k) => [k, true]));

/**
 * Ways round fences and buildings for the PCSOs (Pcso.js): a walkability grid over the area
 * round the pavilion, from the collision world, and A* on it. No three.js (story.test.mjs runs it).
 *
 * The grid is built the first time it's needed (a few tens of milliseconds) and then kept: the
 * park's fences and buildings don't move. Gates count as open or shut as they were then.
 */
export class NavGrid {
  /** collision: CollisionWorld; (cx, cz) the middle; half: m each way; cell: m; r: clearance. */
  constructor(collision, cx, cz, { half = 90, cell = 1, r = 0.42 } = {}) {
    Object.assign(this, { collision, cell, r });
    this.n = Math.ceil((half * 2) / cell);
    this.x0 = cx - half;
    this.z0 = cz - half;
    this.free = null;
  }

  build() {
    if (this.free) return;
    const { n, collision: col, r } = this;
    this.free = new Uint8Array(n * n);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = this.x0 + (i + 0.5) * this.cell, z = this.z0 + (j + 0.5) * this.cell;
        // (walls, posts and trees only: people, cars and bins move, and get shoved aside)
        const p = col.insideBuilding(x, z) ? null : col.resolve(x, z, r, MOVABLE);
        this.free[j * n + i] = p && Math.hypot(p.x - x, p.z - z) < 0.02 ? 1 : 0;
      }
    }
    // steps that cross a thin wall (a fence on the line between two cells' centres): bit 0 east,
    // 1 south, 2 south-east, 3 south-west, from each cell
    this.wall = new Uint8Array(n * n);
    const c = this.cell, X = (i) => this.x0 + (i + 0.5) * c, Z = (j) => this.z0 + (j + 0.5) * c;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        if (!this.free[k]) continue;
        let bits = 0;
        if (i + 1 < n && col.crossesWall(X(i), Z(j), X(i + 1), Z(j))) bits |= 1;
        if (j + 1 < n && col.crossesWall(X(i), Z(j), X(i), Z(j + 1))) bits |= 2;
        if (i + 1 < n && j + 1 < n && col.crossesWall(X(i), Z(j), X(i + 1), Z(j + 1))) bits |= 4;
        if (i > 0 && j + 1 < n && col.crossesWall(X(i), Z(j), X(i - 1), Z(j + 1))) bits |= 8;
        this.wall[k] = bits;
      }
    }
    this.g = new Float32Array(n * n);
    this.came = new Int32Array(n * n);
    this.seen = new Uint32Array(n * n); // search number a cell was last touched in
    this.search = 0;
  }

  /** Can you step from cell k by (di, dj) without crossing a wall? (Both cells already free.) */
  open(k, di, dj) {
    const n = this.n, w = this.wall;
    if (dj === 0) return di > 0 ? !(w[k] & 1) : !(w[k - 1] & 1);
    if (di === 0) return dj > 0 ? !(w[k] & 2) : !(w[k - n] & 2);
    if (di === dj) return di > 0 ? !(w[k] & 4) : !(w[k - n - 1] & 4);
    return dj > 0 ? !(w[k] & 8) : !(w[k - n + 1] & 8);
  }

  cellOf(x, z) {
    const i = Math.floor((x - this.x0) / this.cell), j = Math.floor((z - this.z0) / this.cell);
    return i < 0 || j < 0 || i >= this.n || j >= this.n ? -1 : j * this.n + i;
  }

  centre(k) {
    const i = k % this.n, j = (k - i) / this.n;
    return [this.x0 + (i + 0.5) * this.cell, this.z0 + (j + 0.5) * this.cell];
  }

  /** The nearest walkable cell to (x, z), within `max` cells, or -1. */
  nearestFree(x, z, max = 12) {
    const k = this.cellOf(x, z);
    if (k < 0) return -1;
    if (this.free[k]) return k;
    const n = this.n, i0 = k % n, j0 = (k - i0) / n;
    for (let rad = 1; rad <= max; rad++) {
      let best = -1, bd = Infinity;
      for (let dj = -rad; dj <= rad; dj++) {
        for (let di = -rad; di <= rad; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== rad) continue;
          const i = i0 + di, j = j0 + dj;
          if (i < 0 || j < 0 || i >= n || j >= n || !this.free[j * n + i]) continue;
          const d = di * di + dj * dj;
          if (d < bd) { bd = d; best = j * n + i; }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /**
   * Waypoints [[x, z], …] from (ax, az) to near (bx, bz), going round what's solid; the last one
   * is (bx, bz) itself if that's walkable. null if either end is off the grid or there's no way.
   */
  path(ax, az, bx, bz, maxExpand = 20000) {
    this.build();
    const s = this.nearestFree(ax, az, 3), t = this.nearestFree(bx, bz, 14);
    if (s < 0 || t < 0) return null;
    if (s === t) return [[bx, bz]];
    const n = this.n, free = this.free, g = this.g, came = this.came, seen = this.seen;
    const id = ++this.search;
    const ti = t % n, tj = (t - ti) / n;
    const h = (k) => { const i = k % n, j = (k - i) / n, dx = Math.abs(i - ti), dz = Math.abs(j - tj); return Math.max(dx, dz) + 0.414 * Math.min(dx, dz); };
    const heap = new Heap();
    g[s] = 0; came[s] = -1; seen[s] = id;
    heap.push(s, h(s));
    let expanded = 0, found = false;
    while (heap.size) {
      const k = heap.pop();
      if (k === t) { found = true; break; }
      if (++expanded > maxExpand) break;
      const i = k % n, j = (k - i) / n;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const a = i + di, b = j + dj;
          if (a < 0 || b < 0 || a >= n || b >= n) continue;
          const m = b * n + a;
          if (!free[m]) continue;
          if (di && dj && (!free[j * n + a] || !free[b * n + i])) continue; // no cutting corners
          if (!this.open(k, di, dj)) continue; // a fence in between
          // a diagonal also needs both ways round its corner open (so it can't slip through where two fences meet)
          if (di && dj && !(this.open(k, di, 0) && this.open(k + di, 0, dj) && this.open(k, 0, dj) && this.open(k + dj * n, di, 0))) continue;
          const cost = g[k] + (di && dj ? 1.414 : 1);
          if (seen[m] === id && cost >= g[m]) continue;
          seen[m] = id; g[m] = cost; came[m] = k;
          heap.push(m, cost + h(m));
        }
      }
    }
    if (!found) return null;
    const cells = [];
    for (let k = t; k !== -1; k = came[k]) cells.push(k);
    cells.reverse();
    // keep only the corners: drop a cell while the straight line past it stays walkable
    const pts = [];
    let from = cells[0];
    for (let q = 1; q < cells.length; q++) {
      if (q === cells.length - 1 || !this.clearLine(from, cells[q + 1])) { pts.push(this.centre(cells[q])); from = cells[q]; }
    }
    if (free[this.cellOf(bx, bz)] === 1) pts[pts.length - 1] = [bx, bz];
    return pts;
  }

  /** Every cell along the line between two cells' centres is walkable. */
  clearLine(a, b) {
    const [ax, az] = this.centre(a), [bx, bz] = this.centre(b);
    if (this.collision.crossesWall(ax, az, bx, bz)) return false;
    const d = Math.hypot(bx - ax, bz - az), steps = Math.ceil(d / (this.cell * 0.4));
    for (let q = 1; q < steps; q++) {
      const k = this.cellOf(ax + ((bx - ax) * q) / steps, az + ((bz - az) * q) / steps);
      if (k < 0 || !this.free[k]) return false;
    }
    return true;
  }
}

/** A small binary min-heap of (item, priority). */
class Heap {
  constructor() { this.items = []; this.pri = []; }
  get size() { return this.items.length; }
  push(item, p) {
    const it = this.items, pr = this.pri;
    let i = it.length;
    it.push(item); pr.push(p);
    while (i > 0) {
      const par = (i - 1) >> 1;
      if (pr[par] <= p) break;
      it[i] = it[par]; pr[i] = pr[par]; i = par;
    }
    it[i] = item; pr[i] = p;
  }
  pop() {
    const it = this.items, pr = this.pri, top = it[0];
    const lastI = it.pop(), lastP = pr.pop();
    if (it.length) {
      let i = 0;
      const n = it.length;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, mp = lastP;
        if (l < n && pr[l] < mp) { m = l; mp = pr[l]; }
        if (r < n && pr[r] < mp) { m = r; mp = pr[r]; }
        if (m === i) break;
        it[i] = it[m]; pr[i] = pr[m]; i = m;
      }
      it[i] = lastI; pr[i] = lastP;
    }
    return top;
  }
}
