/**
 * How the park keeper gets about the park (src/game/DayNight.js): a grid of 2 m squares over the
 * part he locks, and A* across it. He goes over the grass, round fences, hedges, walls and trees
 * (the collision map), never through a gate (in and out through his own gate he walks himself),
 * and the path is pulled straight wherever there's a clear line, so he walks like a person, not
 * along the squares. The park's mapped footpaths alone don't join its corners up, so routes along
 * them went out of the park and round the streets, or through walls (issue 70).
 *
 *   new NavGrid({ minX, maxX, minZ, maxZ, cell, allowed(x, z), free(x, z), blocked(ax, az, bx, bz) })
 *   allowed: a square he may be in (the park, and the bit inside each gate); free: nothing solid
 *   there (worked out once a square, so leave out anything that moves or opens); blocked: a
 *   straight step from a to b isn't allowed (through a wall, or a gate, open or not); cost (optional):
 *   extra metres a step from a to b counts as (over a fence he can climb: only if there's no way round).
 *   grid.path(ax, az, bx, bz) → [[x, z], …] from a to b, or null if there's no way.
 */
import { segmentsCross } from './dayNightRules.js';

/**
 * True when a straight step a–b goes through the gateway `seg` ({ ax, az, bx, bz }), taken a little
 * wider at both ends (`pad` m) so a line can't slip through right where the gate meets its post.
 */
export function throughGate(ax, az, bx, bz, seg, pad = 0.6) {
  const dx = seg.bx - seg.ax, dz = seg.bz - seg.az, l = Math.hypot(dx, dz) || 1, ux = (dx / l) * pad, uz = (dz / l) * pad;
  return segmentsCross(ax, az, bx, bz, seg.ax - ux, seg.az - uz, seg.bx + ux, seg.bz + uz);
}

export class NavGrid {
  constructor({ minX, maxX, minZ, maxZ, cell = 2, allowed, free, blocked, cost = null, maxVisit = 40000 }) {
    Object.assign(this, { minX, minZ, cell, allowed, free, blocked, cost, maxVisit });
    this.w = Math.max(1, Math.ceil((maxX - minX) / cell));
    this.h = Math.max(1, Math.ceil((maxZ - minZ) / cell));
    this.state = new Uint8Array(this.w * this.h); // 0 not yet known, 1 open, 2 shut
  }

  cx(x) { return Math.floor((x - this.minX) / this.cell); }
  cz(z) { return Math.floor((z - this.minZ) / this.cell); }
  x(i) { return this.minX + ((i % this.w) + 0.5) * this.cell; }
  z(i) { return this.minZ + (Math.floor(i / this.w) + 0.5) * this.cell; }

  /** Whether square i is somewhere he can stand (worked out the first time it's asked). */
  open(i) {
    let s = this.state[i];
    if (!s) {
      const x = this.x(i), z = this.z(i);
      s = this.allowed(x, z) && this.free(x, z) ? 1 : 2;
      this.state[i] = s;
    }
    return s === 1;
  }

  /** Works out the next `n` squares ahead of time (open() caches them); true once they're all done. */
  warm(n) {
    const end = Math.min(this.state.length, (this.warmed || 0) + n);
    for (let i = this.warmed || 0; i < end; i++) this.open(i);
    this.warmed = end;
    return end >= this.state.length;
  }

  /** The nearest open square to (x, z) he can step straight to from there, within `reach` squares; -1 if none. */
  snap(x, z, reach = 4) {
    const cx = this.cx(x), cz = this.cz(z);
    let best = -1, bd = Infinity;
    for (let dz = -reach; dz <= reach; dz++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const gx = cx + dx, gz = cz + dz;
        if (gx < 0 || gz < 0 || gx >= this.w || gz >= this.h) continue;
        const i = gz * this.w + gx;
        if (!this.open(i)) continue;
        const d = Math.hypot(this.x(i) - x, this.z(i) - z);
        if (d < bd && !this.blocked(x, z, this.x(i), this.z(i))) { bd = d; best = i; }
      }
    }
    return best;
  }

  /** A clear straight walk from a to b: nothing in the way, and every square along it open. */
  clear(ax, az, bx, bz) {
    if (this.blocked(ax, az, bx, bz) || (this.cost && this.cost(ax, az, bx, bz) > 0)) return false;
    const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d / (this.cell * 0.5));
    for (let k = 1; k < n; k++) {
      const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n;
      const gx = this.cx(x), gz = this.cz(z);
      if (gx < 0 || gz < 0 || gx >= this.w || gz >= this.h || !this.open(gz * this.w + gx)) return false;
    }
    return true;
  }

  path(ax, az, bx, bz) {
    const s = this.snap(ax, az), e = this.snap(bx, bz);
    if (s < 0 || e < 0) return null;
    const cells = this.search(s, e);
    if (!cells) return null;
    const pts = [[ax, az], ...cells.map((i) => [this.x(i), this.z(i)]), [bx, bz]];
    return this.straighten(pts);
  }

  /** A* from square s to square e (8 ways, no cutting corners); the squares in order, or null. */
  search(s, e) {
    const { w } = this, ex = this.x(e), ez = this.z(e), c = this.cell;
    const g = new Map([[s, 0]]), via = new Map(), done = new Set();
    const h = (i) => { const dx = Math.abs(this.x(i) - ex), dz = Math.abs(this.z(i) - ez); return Math.max(dx, dz) + 0.414 * Math.min(dx, dz); };
    const heap = new Heap();
    heap.push(s, h(s));
    let visits = 0;
    while (heap.size) {
      const cur = heap.pop();
      if (cur === e) break;
      if (done.has(cur)) continue;
      done.add(cur);
      if (++visits > this.maxVisit) return null;
      const gx = cur % w, gz = (cur - gx) / w, x0 = this.x(cur), z0 = this.z(cur);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const nx = gx + dx, nz = gz + dz;
          if (nx < 0 || nz < 0 || nx >= w || nz >= this.h) continue;
          const n = nz * w + nx;
          if (done.has(n) || !this.open(n)) continue;
          if (dx && dz && (!this.open(gz * w + nx) || !this.open(nz * w + gx))) continue; // (not round a corner)
          if (this.blocked(x0, z0, this.x(n), this.z(n))) continue;
          const cost = g.get(cur) + (dx && dz ? c * 1.414 : c) + (this.cost ? this.cost(x0, z0, this.x(n), this.z(n)) : 0);
          if (cost < (g.get(n) ?? Infinity)) {
            g.set(n, cost);
            via.set(n, cur);
            heap.push(n, cost + h(n));
          }
        }
      }
    }
    if (s !== e && !via.has(e)) return null;
    const out = [];
    for (let i = e; i !== s; i = via.get(i)) out.push(i);
    out.push(s);
    return out.reverse();
  }

  /** Pulls the path straight: from each point, on to the furthest one there's a clear line to. */
  straighten(pts) {
    const out = [pts[0]];
    let i = 0;
    while (i < pts.length - 1) {
      let j = Math.min(pts.length - 1, i + 60);
      while (j > i + 1 && !this.clear(pts[i][0], pts[i][1], pts[j][0], pts[j][1])) j--;
      out.push(pts[j]);
      i = j;
    }
    return out;
  }
}

/** A small binary min-heap of (item, priority). */
class Heap {
  constructor() { this.items = []; this.pri = []; }
  get size() { return this.items.length; }
  push(item, p) {
    const a = this.items, q = this.pri;
    let i = a.length;
    a.push(item); q.push(p);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (q[up] <= p) break;
      a[i] = a[up]; q[i] = q[up];
      i = up;
    }
    a[i] = item; q[i] = p;
  }
  pop() {
    const a = this.items, q = this.pri, top = a[0], last = a.pop(), lp = q.pop();
    if (a.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, mp = lp;
        if (l < a.length && q[l] < mp) { m = l; mp = q[l]; }
        if (r < a.length && q[r] < mp) { m = r; mp = q[r]; }
        if (m === i) break;
        a[i] = a[m]; q[i] = q[m];
        i = m;
      }
      a[i] = last; q[i] = lp;
    }
    return top;
  }
}
