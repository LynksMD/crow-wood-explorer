import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { models } from './models.js';

const OPEN_ANGLE = 1.75; // ~100°
const SWING_SPEED = 3.2; // rad/s
const AUTO_CLOSE = 5; // s with nobody near → swings shut (self-closing play-area gate)
const REACH = 1.7; // m from the middle of the gateway

/**
 * Working gates (e.g. the playground's self-closing gate): F next to one opens or closes it.
 * A closed gate is solid; an open one is a solid leaf swung into the playground.
 * Gates live in the scene (not the merged world) because they move.
 */
export class SwingGates {
  constructor(collision, ground = () => 0) {
    this.collision = collision;
    this.ground = ground; // the gates hang on the real ground (terrain.js)
    this.group = new THREE.Group();
    this.group.name = 'swing-gates';
    this.gates = [];
    this.onToggle = null; // (index, open) — the online lobby shares gate states
  }

  add({ hx, hz, ux, uz, inx, inz, width, height = 1.0, tint = '#e3b51e' }) {
    const pivot = new THREE.Group();
    pivot.position.set(hx, this.ground(hx, hz), hz);
    const base = Math.atan2(-uz, ux); // rotation.y that points local +x along the fence
    pivot.rotation.y = base;
    pivot.add(leafMesh(width, height, tint));
    this.group.add(pivot);
    // which way of turning swings the leaf into the playground
    const sign = (-Math.sin(base)) * inx + (-Math.cos(base)) * inz > 0 ? 1 : -1;
    const tipAt = (a) => [hx + Math.cos(base + a) * width, hz - Math.sin(base + a) * width];
    const [cx, cz] = tipAt(0), [ox, oz] = tipAt(sign * OPEN_ANGLE);
    const closedSeg = this.collision.addSegment(hx, hz, cx, cz, { h: height, vault: true });
    const openSeg = this.collision.addSegment(hx, hz, ox, oz, { h: height, vault: false });
    openSeg.off = true;
    const g = { pivot, base, sign, angle: 0, target: 0, closedSeg, openSeg, width, mid: [(hx + cx) / 2, (hz + cz) / 2], idle: 0, index: this.gates.length };
    this.gates.push(g);
    return g;
  }

  /** The gate within reach of a position (or null). */
  near(pos) {
    let best = null, bd = REACH;
    for (const g of this.gates) {
      const d = Math.hypot(pos.x - g.mid[0], pos.z - g.mid[1]);
      if (d < bd) { bd = d; best = g; }
    }
    return best;
  }

  isOpen(g) {
    return g.target !== 0;
  }

  toggle(g, open = !this.isOpen(g), fromNetwork = false) {
    g.target = open ? g.sign * OPEN_ANGLE : 0;
    g.idle = 0;
    // the leaf's collision moves with it: open → leaf blocks the swing area, closed → the gateway
    g.closedSeg.off = open;
    g.openSeg.off = !open;
    if (!fromNetwork) this.onToggle?.(g.index, open);
  }

  /** people: positions that keep a gate from swinging shut on them. */
  update(dt, people = []) {
    for (const g of this.gates) {
      if (g.angle !== g.target) {
        const step = SWING_SPEED * dt;
        g.angle = Math.abs(g.target - g.angle) <= step ? g.target : g.angle + Math.sign(g.target - g.angle) * step;
        g.pivot.rotation.y = g.base + g.angle;
        g.pivot.updateMatrixWorld();
      }
      if (g.target !== 0) {
        const someoneNear = people.some((p) => Math.hypot(p.x - g.mid[0], p.z - g.mid[1]) < 2.6);
        g.idle = someoneNear ? 0 : g.idle + dt;
        if (g.idle > AUTO_CLOSE) this.toggle(g, false, true);
      }
    }
  }
}

/** Yellow steel gate leaf: frame, vertical bars, a latch box; hinge at the origin, along +x. */
function leafMesh(w, h, tint) {
  const M = models.get('swing_gate_leaf');
  if (M) {
    const mesh = M.mesh({ sx: w / (M.meta.width || w), sy: h / (M.meta.height || h) });
    mesh.name = 'swing-gate';
    return mesh;
  }
  const parts = [];
  const box = (x, y, sx, sy, sz = 0.04) => {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    g.translate(x, y, 0);
    parts.push(g);
  };
  const W = w - 0.06;
  box(0.03 + W / 2, 0.1, W, 0.045); // bottom rail
  box(0.03 + W / 2, h - 0.02, W, 0.045); // top rail
  box(0.03, h / 2 + 0.02, 0.05, h - 0.04); // hinge stile
  box(w - 0.03, h / 2 + 0.02, 0.05, h - 0.04); // latch stile
  for (let x = 0.15; x < W - 0.05; x += 0.12) box(x, h / 2 + 0.04, 0.022, h - 0.16, 0.022);
  box(w - 0.04, h * 0.78, 0.1, 0.12, 0.08); // latch
  const geo = mergeGeometries(parts);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: tint, roughness: 0.5, metalness: 0.25 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'swing-gate';
  return mesh;
}
