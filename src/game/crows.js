import * as THREE from 'three';
import { rng } from './challenges.js';
import { CROW_COUNT } from './cosmetics.js';
import { sfx } from './sfx.js';

const PICK_R = 1.5; // m: walk (or drive) this close to pick one up
const SHOW_WITHIN = 140; // m: further away they aren't drawn

/**
 * Hidden crows: CROW_COUNT small carved crows tucked beside paths, behind trees and near
 * benches all over the map. They're placed from the world itself with a fixed seed, so every
 * player has them in the same places (crow i is the same crow for everyone). Which ones
 * you've found is a bit set in Profile.progress.crowBits.
 */
export function placeCrows(world, count = CROW_COUNT) {
  const rand = rng('crows:v1');
  const b = world.bounds, col = world.collision;
  const water = (world.features.areas || []).filter((a) => a.kind === 'water');
  const inWater = (x, z) => water.some((a) => inRing(x, z, a.rings[0]));
  const ok = (x, z) => x > b.minX + 8 && x < b.maxX - 8 && z > b.minZ + 8 && z < b.maxZ - 8
    && !col.insideBuilding(x, z) && col.isFree(x, z, 0.45) && !inWater(x, z);

  const cands = [];
  const add = (x, z, kind) => { if (ok(x, z)) cands.push({ x, z, kind }); };
  // beside footpaths, a step off the edge
  for (const r of world.features.roads || []) {
    if (r.kind !== 'path' && r.kind !== 'track' && r.kind !== 'dirt') continue;
    const pts = r.points;
    for (let i = 0; i < pts.length - 1; i += 2) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const L = Math.hypot(bx - ax, bz - az) || 1, side = rand() < 0.5 ? -1 : 1, off = (r.width || 2) / 2 + 1.2;
      add((ax + bx) / 2 + (-(bz - az) / L) * off * side, (az + bz) / 2 + ((bx - ax) / L) * off * side, 'path');
    }
  }
  // behind tree trunks (every few trees: there are thousands)
  const trees = world.treeList || [];
  for (let i = 0; i < trees.length; i += 5) {
    const t = trees[i];
    if (t.species === 'bush') continue;
    const a = rand() * Math.PI * 2;
    add(t.x + Math.cos(a) * 1.1, t.z + Math.sin(a) * 1.1, 'tree');
  }
  for (const s of world.benches || []) add(s.x + (rand() - 0.5) * 2.4, s.z + (rand() - 0.5) * 2.4, 'bench');
  for (const s of world.bins || []) add(s.x + 0.7, s.z + 0.4, 'bin');
  if (!cands.length) return [];

  // spread out: farthest-point sampling from a fixed start, so they're all over the map
  const out = [cands[Math.floor(rand() * cands.length)]];
  const dist = cands.map((c) => Math.hypot(c.x - out[0].x, c.z - out[0].z));
  while (out.length < count && out.length < cands.length) {
    let bi = 0;
    for (let i = 1; i < cands.length; i++) if (dist[i] > dist[bi]) bi = i;
    const c = cands[bi];
    out.push(c);
    for (let i = 0; i < cands.length; i++) dist[i] = Math.min(dist[i], Math.hypot(cands[i].x - c.x, cands[i].z - c.z));
  }
  return out.map((c, id) => ({ id, x: c.x, z: c.z, y: world.heightAt(c.x, c.z), kind: c.kind, yaw: rand() * Math.PI * 2 }));
}

function inRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** One little crow on a plinth: glossy black body, gold beak and eye ring (merged into one geometry). */
function crowGeometry() {
  const parts = [];
  const add = (g, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
    g = g.toNonIndexed();
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)));
    const c = new THREE.Color(color), n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(col, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.deleteAttribute('uv');
    parts.push(g);
  };
  const black = '#16161c', gold = '#f2b81c';
  add(new THREE.CylinderGeometry(0.2, 0.24, 0.08, 14), gold, 0, 0.04, 0); // plinth
  add(new THREE.SphereGeometry(0.16, 12, 9), black, 0, 0.27, 0.02, 0.5, 0, 0, 0.85, 0.8, 1.25); // body
  add(new THREE.SphereGeometry(0.1, 12, 9), black, 0, 0.42, -0.12); // head
  add(new THREE.ConeGeometry(0.035, 0.13, 8), gold, 0, 0.41, -0.26, -Math.PI / 2); // beak
  add(new THREE.BoxGeometry(0.16, 0.025, 0.2), black, 0, 0.31, 0.24, -0.5); // tail
  for (const s of [-1, 1]) {
    add(new THREE.SphereGeometry(0.11, 8, 6), black, s * 0.12, 0.29, 0.05, 0.4, 0, s * 0.3, 0.35, 0.7, 1.4); // wing
    add(new THREE.SphereGeometry(0.024, 6, 5), gold, s * 0.065, 0.45, -0.19); // eye
    add(new THREE.CylinderGeometry(0.012, 0.012, 0.1, 4), gold, s * 0.05, 0.12, 0.02); // leg
  }
  const merged = mergeGeometries(parts);
  merged.computeVertexNormals();
  return merged;
}

function mergeGeometries(list) {
  let n = 0;
  for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    col.set(g.attributes.color.array, o * 3);
    o += g.attributes.position.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** The crows in the scene: drawn as one instanced mesh, picked up by walking into them. */
export class Crows {
  constructor({ world, scene, getBits }) {
    this.world = world;
    this.getBits = getBits; // () => the found bit set
    this.list = placeCrows(world);
    this.onFound = null; // (crow) => void
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.25 });
    this.mesh = new THREE.InstancedMesh(crowGeometry(), material, Math.max(1, this.list.length));
    this.mesh.name = 'crows';
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false; // spread over the whole map; hidden by distance instead
    this.mesh.count = 0;
    scene.add(this.mesh);
    // a soft glint above each nearby crow, so a sharp eye can spot one from a distance
    const glint = new THREE.SpriteMaterial({ map: glintTexture(), color: '#ffe9a0', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.glints = this.list.map(() => { const s = new THREE.Sprite(glint); s.scale.setScalar(0.7); s.visible = false; scene.add(s); return s; });
    this.t = 0;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._v = new THREE.Vector3();
    this._s = new THREE.Vector3(1.4, 1.4, 1.4); // ~0.7 m tall: easy to miss in long grass, not invisible
  }

  get total() {
    return this.list.length;
  }

  found(id) {
    return ((this.getBits() >>> id) & 1) === 1;
  }

  /** The nearest crow you haven't found, or null. */
  nearestUnfound(x, z) {
    let best = null, bd = Infinity;
    for (const c of this.list) {
      if (this.found(c.id)) continue;
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < bd) { bd = d; best = c; }
    }
    return best ? { crow: best, d: bd } : null;
  }

  update(dt, pos) {
    this.t += dt;
    let n = 0;
    for (const c of this.list) {
      const glint = this.glints[c.id];
      if (this.found(c.id)) { glint.visible = false; continue; }
      const dx = c.x - pos.x, dz = c.z - pos.z, d = Math.hypot(dx, dz);
      if (d < PICK_R && Math.abs(pos.y - c.y) < 2.5) {
        this.onFound?.(c);
        sfx.bonus?.();
        glint.visible = false;
        continue;
      }
      if (d > SHOW_WITHIN) { glint.visible = false; continue; }
      const bob = Math.sin(this.t * 2 + c.id) * 0.04;
      this._e.set(0, c.yaw + this.t * 0.6, 0);
      this._m.compose(this._v.set(c.x, c.y + 0.02 + bob, c.z), this._q.setFromEuler(this._e), this._s);
      this.mesh.setMatrixAt(n++, this._m);
      glint.visible = d > 6 && d < 45;
      glint.position.set(c.x, c.y + 1.0 + bob, c.z);
    }
    if (this.glints.length) this.glints[0].material.opacity = 0.5 + 0.4 * Math.sin(this.t * 3);
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

function glintTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.25, 'rgba(255,240,180,0.5)');
  r.addColorStop(1, 'rgba(255,240,180,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = 'rgba(255,255,255,0.9)';
  g.fillRect(30, 4, 4, 56);
  g.fillRect(4, 30, 56, 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
