import { pointInRing } from './osm.js';

/**
 * 2D collision world (top-down, x/z plane) using a uniform grid.
 * Holds wall segments (building outlines) and circles (tree trunks, props, NPCs).
 */
/** Fences/walls up to this height (m) can be climbed over with Space; hedges never. */
export const CLIMB_MAX = 2.0;
export const canClimb = (kind, h) => kind !== 'hedge' && h <= CLIMB_MAX;

/**
 * What a circle is (circle.kind), heaviest first: a mover passes through the kinds it outweighs
 * and shoves them itself (resolve's `ignore`). No kind: a fixed thing (post, trunk, bollard).
 *   car     parked, loose or traffic cars and vans (~1–1.6 t): shoved by cars, never by people
 *   npc     people simulated here (the characters you can talk to, pedestrians near you): people
 *           shove each other evenly (main.js shovePeople, Life.pushWalkersOffPlayer)
 *   person  other players online (moved by their own game, so a wall here)
 *   bin     wheelie bins (~15 kg, on wheels): shoved by people, knocked flying by cars
 * Relative masses for sharing a push: MASS.
 */
export const MASS = { car: 1, van: 1.6, npc: 0.075, person: 0.075, dog: 0.025, bin: 0.015, ball: 0.0004 };
/** What someone on foot passes through and shoves instead: bins, and people simulated here (npc). */
export const PERSON_SHOVES = { bin: true, npc: true };
/** What a car passes through (and shoves or knocks over itself): everything lighter than a car. */
export const CAR_IGNORES = { npc: true, person: true, bin: true };
/** …and also other cars, when car-against-car is settled by mass instead (vehicleSim carContact). */
export const CAR_IGNORES_CARS = { npc: true, person: true, bin: true, car: true };

export class CollisionWorld {
  constructor(cellSize = 16) {
    this.cell = cellSize;
    this.grid = new Map();
    this.bounds = null; // { minX, maxX, minZ, maxZ }
    this.dynamic = []; // moving circles (NPCs), checked every time
  }

  key(cx, cz) {
    return cx * 73856093 ^ cz * 19349663;
  }

  bucket(cx, cz, create) {
    const k = this.key(cx, cz);
    let b = this.grid.get(k);
    if (!b && create) {
      b = { segs: [], circles: [], polys: [] };
      this.grid.set(k, b);
    }
    return b;
  }

  forCells(minX, minZ, maxX, maxZ, fn) {
    const c = this.cell;
    for (let cx = Math.floor(minX / c); cx <= Math.floor(maxX / c); cx++) {
      for (let cz = Math.floor(minZ / c); cz <= Math.floor(maxZ / c); cz++) fn(cx, cz);
    }
  }

  /** Adds a building footprint: every ring edge becomes a wall; the polygon is kept for camera tests. */
  addPolygon(rings, height = 10) {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const [x, z] of rings[0]) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const poly = { rings, height, minX, minZ, maxX, maxZ };
    this.forCells(minX, minZ, maxX, maxZ, (cx, cz) => this.bucket(cx, cz, true).polys.push(poly));
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const seg = { ax: a[0], az: a[1], bx: b[0], bz: b[1], h: height, vault: false };
        this.forCells(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]),
          (cx, cz) => this.bucket(cx, cz, true).segs.push(seg));
      }
    }
  }

  /**
   * A thin wall (fence, railing, garden wall) the player can't walk through.
   * h: height in metres (the ball can fly over lower ones); vault: low enough to climb over.
   */
  addSegment(ax, az, bx, bz, { h = 2.5, vault = false, y0 = 0, kind = null } = {}) {
    if (Math.hypot(bx - ax, bz - az) < 1e-4) return null;
    // y0 > 0: starts overhead (only stops the ball); off: an open gate; kind: what it is, where known
    // ('railing', 'mesh', 'hedge', 'wall', 'gate'…: FenceKit's types)
    const seg = { ax, az, bx, bz, h, vault, y0, off: false, kind };
    this.forCells(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), (cx, cz) => this.bucket(cx, cz, true).segs.push(seg));
    return seg;
  }

  /** Calls fn(seg) once for every wall segment within `pad` of the box around (x, z). */
  eachSegment(x, z, pad, fn) {
    const seen = new Set();
    this.forCells(x - pad, z - pad, x + pad, z + pad, (cx, cz) => {
      const b = this.bucket(cx, cz, false);
      if (!b) return;
      for (const s of b.segs) if (!seen.has(s)) { seen.add(s); if (!s.off) fn(s); }
    });
  }

  /** Calls fn(circle) once for every static circle near (x, z), then the dynamic ones. */
  eachCircle(x, z, pad, fn) {
    const seen = new Set();
    this.forCells(x - pad, z - pad, x + pad, z + pad, (cx, cz) => {
      const b = this.bucket(cx, cz, false);
      if (!b) return;
      for (const c of b.circles) if (!seen.has(c) && !c.disabled) { seen.add(c); fn(c); }
    });
    for (const c of this.dynamic) if (!c.disabled) fn(c);
  }

  /** Closest point on a segment to (x, z): { px, pz, d, t }. */
  static closest(s, x, z) {
    const dx = s.bx - s.ax, dz = s.bz - s.az;
    const len2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / len2));
    const px = s.ax + dx * t, pz = s.az + dz * t;
    return { px, pz, t, d: Math.hypot(x - px, z - pz) };
  }

  /** True if the straight line a→b crosses any wall segment other than `except`. */
  crossesWall(ax, az, bx, bz, except = null) {
    let hit = false;
    const mx = (ax + bx) / 2, mz = (az + bz) / 2, pad = Math.hypot(bx - ax, bz - az) / 2 + 0.1;
    this.eachSegment(mx, mz, pad, (s) => {
      if (hit || s === except) return;
      if (segmentsIntersect(ax, az, bx, bz, s.ax, s.az, s.bx, s.bz)) hit = true;
    });
    return hit;
  }

  /**
   * A circle that can move (update its x/z directly); set `disabled` to ignore it temporarily.
   * kind (see KINDS): what it is, so heavier things can pass through and shove it instead.
   */
  addDynamicCircle(x, z, r, { kind = null } = {}) {
    const c = { x, z, r, disabled: false, kind };
    this.dynamic.push(c);
    return c;
  }

  addCircle(x, z, r, height = 3) {
    const c = { x, z, r, height };
    this.forCells(x - r, z - r, x + r, z + r, (cx, cz) => this.bucket(cx, cz, true).circles.push(c));
    return c;
  }

  /** Moves a circle made by addCircle (a pushed wheelie bin), re-filing it when it changes cells. */
  moveCircle(c, x, z) {
    const r = c.r, k = this.cell, f = Math.floor;
    const same = f((c.x - r) / k) === f((x - r) / k) && f((c.x + r) / k) === f((x + r) / k)
      && f((c.z - r) / k) === f((z - r) / k) && f((c.z + r) / k) === f((z + r) / k);
    if (!same) {
      this.forCells(c.x - r, c.z - r, c.x + r, c.z + r, (cx, cz) => {
        const b = this.bucket(cx, cz, false), i = b ? b.circles.indexOf(c) : -1;
        if (i >= 0) b.circles.splice(i, 1);
      });
      this.forCells(x - r, z - r, x + r, z + r, (cx, cz) => this.bucket(cx, cz, true).circles.push(c));
    }
    c.x = x; c.z = z;
  }

  /**
   * Pushes a circle at (x, z) with radius r out of any overlapping walls/circles.
   * Returns the corrected position. ignore: { kind: true } for the kinds of circle (KINDS) the
   * mover is heavy enough to shove rather than be stopped by (it then shoves them itself).
   */
  resolve(x, z, r, ignore = null) {
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      const seen = new Set();
      this.forCells(x - r, z - r, x + r, z + r, (cx, cz) => {
        const b = this.bucket(cx, cz, false);
        if (!b) return;
        for (const s of b.segs) {
          if (seen.has(s) || s.y0 > 1.5 || s.off) continue;
          seen.add(s);
          const dx = s.bx - s.ax, dz = s.bz - s.az;
          const len2 = dx * dx + dz * dz || 1e-9;
          let t = ((x - s.ax) * dx + (z - s.az) * dz) / len2;
          t = Math.max(0, Math.min(1, t));
          const px = s.ax + dx * t, pz = s.az + dz * t;
          const ox = x - px, oz = z - pz;
          const d2 = ox * ox + oz * oz;
          if (d2 < r * r) {
            const d = Math.sqrt(d2) || 1e-6;
            const push = r - d;
            x += (ox / d) * push;
            z += (oz / d) * push;
            moved = true;
          }
        }
        for (const c of b.circles) {
          if (seen.has(c) || c.disabled || (ignore && c.kind && ignore[c.kind])) continue;
          seen.add(c);
          const ox = x - c.x, oz = z - c.z;
          const rr = r + c.r;
          const d2 = ox * ox + oz * oz;
          if (d2 < rr * rr) {
            const d = Math.sqrt(d2) || 1e-6;
            x += (ox / d) * (rr - d);
            z += (oz / d) * (rr - d);
            moved = true;
          }
        }
      });
      for (const c of this.dynamic) {
        if (c.disabled || (ignore && c.kind && ignore[c.kind])) continue;
        const ox = x - c.x, oz = z - c.z;
        const rr = r + c.r;
        const d2 = ox * ox + oz * oz;
        if (d2 < rr * rr) {
          const d = Math.sqrt(d2) || 1e-6;
          x += (ox / d) * (rr - d);
          z += (oz / d) * (rr - d);
          moved = true;
        }
      }
      if (!moved) break;
    }
    if (this.bounds) {
      x = Math.max(this.bounds.minX, Math.min(this.bounds.maxX, x));
      z = Math.max(this.bounds.minZ, Math.min(this.bounds.maxZ, z));
    }
    return { x, z };
  }

  /** True if a circle of radius r at (x, z) overlaps nothing solid (walls, posts, trees, people). */
  isFree(x, z, r) {
    if (this.insideBuilding(x, z)) return false;
    const p = this.resolve(x, z, r);
    return Math.hypot(p.x - x, p.z - z) < 0.02;
  }

  /** True if (x, z) is inside a building footprint (optionally only one taller than y). */
  insideBuilding(x, z, y = -Infinity) {
    const b = this.bucket(Math.floor(x / this.cell), Math.floor(z / this.cell), false);
    if (!b) return false;
    if (y > -Infinity && this.groundAt) y -= this.groundAt(x, z); // heights are above the ground
    for (const p of b.polys) {
      if (p.height < y || x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
      if (!pointInRing(x, z, p.rings[0])) continue;
      let inHole = false;
      for (let i = 1; i < p.rings.length; i++) if (pointInRing(x, z, p.rings[i])) inHole = true;
      if (!inHole) return true;
    }
    return false;
  }

  /**
   * True if a small sphere (radius pad) at (x, y, z) would intersect a building, tree trunk or
   * tall prop. Used by the camera so it never ends up inside scenery. Circles thinner than minR,
   * and see-through ones (open play-equipment frames, `see`), don't count.
   */
  blocksCamera(x, y, z, pad = 0.3, minR = 0) {
    if (this.insideBuilding(x, z, y - pad)) return true;
    for (const [ox, oz] of [[pad, 0], [-pad, 0], [0, pad], [0, -pad]]) if (this.insideBuilding(x + ox, z + oz, y - pad)) return true;
    const b = this.bucket(Math.floor(x / this.cell), Math.floor(z / this.cell), false);
    if (b) {
      const above = this.groundAt ? y - this.groundAt(x, z) : y;
      for (const c of b.circles) {
        if (c.disabled || c.see || above - pad > c.height || c.r < minR) continue; // (see: open play equipment)
        const rr = c.r + pad;
        if ((x - c.x) ** 2 + (z - c.z) ** 2 < rr * rr) return true;
      }
    }
    return false;
  }

  /** Finds the nearest free spot to (x, z), spiralling outwards. */
  findFreeSpot(x, z, r = 0.5) {
    for (let radius = 0; radius < 200; radius += 2) {
      const steps = Math.max(1, Math.round(radius * 1.5));
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const px = x + Math.cos(a) * radius, pz = z + Math.sin(a) * radius;
        if (!this.insideBuilding(px, pz)) {
          const res = this.resolve(px, pz, r);
          if (!this.insideBuilding(res.x, res.z)) return res;
        }
      }
    }
    return { x, z };
  }
}

function segmentsIntersect(ax, az, bx, bz, cx, cz, dx, dz) {
  const d1 = (dx - cx) * (az - cz) - (dz - cz) * (ax - cx);
  const d2 = (dx - cx) * (bz - cz) - (dz - cz) * (bx - cx);
  const d3 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  const d4 = (bx - ax) * (dz - az) - (bz - az) * (dx - ax);
  return d1 * d2 < 0 && d3 * d4 < 0;
}
