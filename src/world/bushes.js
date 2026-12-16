import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from './geometryUtils.js';
import { pointInRing, pointInPolygon } from './osm.js';
import { makeHedgeTexture } from './vegetation.js';

/**
 * Bushes round the edges of the park, of all sizes. The big ones you can push into and hide in
 * (the park keeper can't see you in there unless he's right on top of you: src/game/dayNightRules.js
 * hiddenInBush); the rest are solid. None go along a stretch with a fence, railing or gate
 * (metal or otherwise: the garden fences, the park railings), on a path, or on a pitch or
 * playground; they line the open edges and the hedges and walls instead.
 *
 * Along the back-garden fences where the houses' gardens back onto the park the keeper locks,
 * a row of big bushes (placeFenceBushes): the gardens don't just look out over the park, and
 * they're the best places to hide from him.
 *
 * Placed from the map with a fixed seed, so every player (and everyone in a lobby) gets the same
 * bushes in the same places.
 */

export const BUSH = {
  SPACING: [5, 12], // m along the park's edge between bushes
  R: [0.7, 2.1], // m: how wide (radius)
  HIDE_R: 1.25, // m: this wide and…
  HIDE_H: 1.4, // …this tall, and a bush may be one you can get into
  FENCE_CLEAR: 8, // m: no bush this close to a fence, railing or gate (so none stand in front of one)
  GATE_CLEAR: 9, // m kept clear round a gate
  PATH_CLEAR: 1.2, // m off a path's edge
  HIDEOUT_CLEAR: 2.6, // m kept clear round a hide-and-seek spot (its opening too)
};
const FENCES = new Set(['railing', 'mesh', 'lap', 'concrete', 'picket', 'wallrail', 'fence', 'gate', null, undefined]);
/** The back-garden fences (src/world/gardens.js): bushes grow right up against these along the park. */
export const GARDEN_FENCES = new Set(['lap', 'concrete', 'picket']);
export const FENCE_BUSH = { SPACING: [3.5, 7], R: [1.3, 1.85], GAP: 0.25 };

/**
 * Big bushes along the back-garden fences next to the park: for every garden fence (collision
 * segment of a GARDEN_FENCES kind) with `inArea` on one side, bushes on that side, just off the
 * fence. Most are big enough to hide in. ok(x, z, r) as for placeBushes; `taken`: bushes already
 * placed (kept clear of). Returns the same shape as placeBushes.
 */
export function placeFenceBushes(collision, area, inArea, ok, { seed = 0xfe2ce, taken = [], o = FENCE_BUSH } = {}) {
  const rnd = mulberry32(seed), out = [];
  const between = (a, b) => a + (b - a) * rnd();
  const all = () => [...taken, ...out];
  const segs = [];
  const cx = (area.minX + area.maxX) / 2, cz = (area.minZ + area.maxZ) / 2;
  collision.eachSegment(cx, cz, Math.max(area.maxX - area.minX, area.maxZ - area.minZ) / 2 + 10, (s) => { if (GARDEN_FENCES.has(s.kind)) segs.push(s); });
  // (a fixed order: the same bushes for everyone)
  segs.sort((a, b) => a.ax - b.ax || a.az - b.az || a.bx - b.bx || a.bz - b.bz);
  for (const s of segs) {
    const len = Math.hypot(s.bx - s.ax, s.bz - s.az);
    if (len < 1.5) continue;
    const tx = (s.bx - s.ax) / len, tz = (s.bz - s.az) / len;
    for (let t = between(...o.SPACING) / 2; t < len; t += between(...o.SPACING)) {
      const px = s.ax + tx * t, pz = s.az + tz * t;
      const r = between(...o.R);
      for (const side of [1, -1]) {
        const x = px + tz * side * (r + o.GAP), z = pz - tx * side * (r + o.GAP);
        if (!inArea(x, z) || !inArea(px + tz * side * 0.5, pz - tx * side * 0.5)) continue;
        if (!all().every((b) => Math.hypot(b.x - x, b.z - z) > (b.r + r) * 0.92) || !ok(x, z, r)) continue;
        const h = between(1.5, 2.3);
        out.push({ x, z, r, h, hide: rnd() < 0.85, variant: Math.floor(rnd() * 3), rot: rnd() * Math.PI * 2 });
        break;
      }
    }
  }
  return out;
}

/**
 * Bushes along each ring (the park's outline), set in from its edge. ok(x, z, r) says whether a
 * bush of radius r can go at (x, z). Returns [{ x, z, r, h, hide, variant, rot }].
 */
export function placeBushes(rings, ok, { seed = 0xb05e5, o = BUSH } = {}) {
  const rnd = mulberry32(seed), out = [];
  const between = (a, b) => a + (b - a) * rnd();
  const free = (x, z, r) => out.every((b) => Math.hypot(b.x - x, b.z - z) > (b.r + r) * 0.92);
  const add = (x, z, r) => {
    const h = Math.max(0.8, Math.min(2.4, r * between(0.85, 1.3)));
    out.push({ x, z, r, h, hide: r >= o.HIDE_R && h >= o.HIDE_H && rnd() < 0.7, variant: Math.floor(rnd() * 3), rot: rnd() * Math.PI * 2 });
  };
  for (const ring of rings) {
    let acc = 0, next = between(...o.SPACING) / 2;
    for (let i = 0; i < ring.length - 1; i++) {
      const [ax, az] = ring[i], [bx, bz] = ring[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.01) continue;
      const tx = (bx - ax) / len, tz = (bz - az) / len;
      while (next <= acc + len) {
        const t = next - acc;
        next += between(...o.SPACING);
        const px = ax + tx * t, pz = az + tz * t;
        // inwards: whichever side of the edge is inside the park
        let nx = tz, nz = -tx;
        if (!pointInRing(px + nx * 2, pz + nz * 2, ring)) { nx = -nx; nz = -nz; }
        // mostly middling, some small, a few big
        const u = rnd(), r = u < 0.3 ? between(o.R[0], 1.0) : u < 0.75 ? between(1.0, 1.5) : between(1.5, o.R[1]);
        // as close to the edge as it can go: further in where a fence or a path is in the way
        for (const inset of [0.4, 1.8, 3.2]) {
          const x = px + nx * (r + inset), z = pz + nz * (r + inset);
          if (!free(x, z, r) || !ok(x, z, r)) continue;
          add(x, z, r);
          // now and then a smaller one beside it: a clump
          if (rnd() < 0.35) {
            const r2 = between(o.R[0], Math.max(o.R[0] + 0.1, r * 0.8)), s = rnd() < 0.5 ? -1 : 1;
            const x2 = x + tx * s * (r + r2 * 0.75), z2 = z + tz * s * (r + r2 * 0.75);
            if (free(x2, z2, r2) && ok(x2, z2, r2)) add(x2, z2, r2);
          }
          break;
        }
      }
      acc += len;
    }
  }
  return out;
}

/**
 * Where a bush can go in the real park: in it, clear of buildings, trees, benches and the like,
 * of paths and roads, of pitches, courts and playgrounds, of gates, of hide and seek's spots, and of fences and railings
 * (it would hide them, or block a way over). Hedges and walls are fine to plant against.
 */
export function bushSpotTest({ world, rings, gates = [], gardens = false }) {
  const col = world.collision;
  const keepOff = world.features.areas.filter((a) => ['pitch', 'playground', 'parking', 'water', 'plaza'].includes(a.kind));
  const gatePoints = [...gates.map((g) => [g.x, g.z]), ...(world.gates?.gates || []).map((g) => g.mid)];
  const inside = (x, z) => rings.some((ring) => pointInRing(x, z, ring));
  return (x, z, r) => {
    // in the park, all of it (round its edge too)
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      if (!inside(x + Math.cos(a) * r * 0.9, z + Math.sin(a) * r * 0.9)) return false;
    }
    if (gatePoints.some(([gx, gz]) => Math.hypot(gx - x, gz - z) < BUSH.GATE_CLEAR + r)) return false;
    if (world.nearHideout?.(x, z, r + BUSH.HIDEOUT_CLEAR)) return false; // (hide and seek's dens, logs and bushes: src/world/hideouts.js)
    const road = world.roadIndex.nearest(x, z, r + BUSH.PATH_CLEAR + 2);
    if (road && road.distance < r + BUSH.PATH_CLEAR) return false;
    for (const a of keepOff) {
      for (let k = 0; k <= 8; k++) {
        const ang = (k / 8) * Math.PI * 2, d = k === 8 ? 0 : r + 1.5;
        if (pointInPolygon(x + Math.cos(ang) * d, z + Math.sin(ang) * d, a.rings)) return false;
      }
    }
    let fenced = false;
    col.eachSegment(x, z, r + BUSH.FENCE_CLEAR + 1, (s) => {
      if (fenced) return;
      const dx = s.bx - s.ax, dz = s.bz - s.az, l2 = dx * dx + dz * dz || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / l2));
      const d = Math.hypot(s.ax + dx * t - x, s.az + dz * t - z);
      // (a hedge or a wall: right up to it; a garden fence too, for the bushes along the gardens)
      const clear = gardens && GARDEN_FENCES.has(s.kind) ? r + 0.1 : FENCES.has(s.kind) ? r + BUSH.FENCE_CLEAR : r + 0.2;
      if (d < clear) fenced = true;
    });
    if (fenced) return false;
    if (col.insideBuilding(x, z) || !col.isFree(x, z, r * 0.9)) return false;
    return true;
  };
}

/* ------------------------------------------------------------------ drawing */

/** A lumpy round bush, 1 m wide (radius) and 1 m tall from the ground, as a few merged blobs. */
function bushGeometry(seed) {
  const rnd = mulberry32(seed);
  const parts = [];
  const lumps = 6 + Math.floor(rnd() * 3);
  for (let i = 0; i < lumps; i++) {
    const a = rnd() * Math.PI * 2, d = i === 0 ? 0 : 0.3 + rnd() * 0.35;
    const s = i === 0 ? 0.72 : 0.38 + rnd() * 0.25;
    const g = new THREE.IcosahedronGeometry(s, 1);
    g.deleteAttribute('uv');
    g.translate(Math.cos(a) * d, s * 0.85 + rnd() * 0.12 + (i === 0 ? 0 : 0.05), Math.sin(a) * d);
    parts.push(g);
  }
  let geo = mergeGeometries(parts);
  geo.deleteAttribute('normal');
  geo = mergeVertices(geo); // (shared corners: smooth, rounded shading rather than facets)
  const p = geo.attributes.position, n = new THREE.Vector3(), v = new THREE.Vector3();
  // a little bumpy, squashed into the unit size, never below the ground
  let maxR = 0, maxY = 0;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = 1 + 0.06 * Math.sin(v.x * 9.1 + v.y * 4.3) * Math.cos(v.z * 8.3 - v.y * 3.1);
    v.multiplyScalar(k);
    v.y = Math.max(0, v.y);
    p.setXYZ(i, v.x, v.y, v.z);
    maxR = Math.max(maxR, Math.hypot(v.x, v.z));
    maxY = Math.max(maxY, v.y);
  }
  geo.scale(1 / maxR, 1 / maxY, 1 / maxR);
  geo.computeVertexNormals();
  // leaf texture wrapped round it; darker underneath and in its hollows
  const uv = new Float32Array(p.count * 2), color = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    n.fromBufferAttribute(geo.attributes.normal, i);
    uv[i * 2] = (Math.atan2(v.z, v.x) / Math.PI) * 4;
    uv[i * 2 + 1] = v.y * 4;
    const shade = 0.45 + 0.55 * Math.min(1, v.y * 1.3) * (0.75 + 0.25 * n.y);
    color[i * 3] = shade * 0.92; color[i * 3 + 1] = shade; color[i * 3 + 2] = shade * 0.85;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
  return geo;
}

/**
 * Draws the bushes (one instanced mesh per shape) and adds the solid ones to the collision. A
 * bush you're inside thins out round you (`hole`: a dithered gap), so you can still see yourself.
 */
export function buildBushes(list, { world, scene }) {
  const group = new THREE.Group();
  group.name = 'park-bushes';
  const hole = { value: new THREE.Vector4(0, 0, 0, 0) }; // x, y, z, radius (0: none)
  const tex = makeHedgeTexture();
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  const mat = new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: 0.92, color: '#dfe9c0', envMapIntensity: 0.35 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHole = hole;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBushW;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 bw = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          bw = instanceMatrix * bw;
        #endif
        vBushW = (modelMatrix * bw).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec4 uHole; varying vec3 vBushW;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        if (uHole.w > 0.0) {
          float d = distance(vBushW, uHole.xyz) / uHole.w;
          float n = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
          if (d < 1.0 && n < 0.75 * (1.0 - d * d)) discard;
        }`);
  };
  mat.customProgramCacheKey = () => 'park-bushes-v1';
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  for (let variant = 0; variant < 3; variant++) {
    const items = list.filter((b) => b.variant === variant);
    if (!items.length) continue;
    const mesh = new THREE.InstancedMesh(bushGeometry(101 + variant * 17), mat, items.length);
    const tint = new THREE.Color();
    items.forEach((b, i) => {
      q.setFromAxisAngle(up, b.rot);
      m.compose(pos.set(b.x, world.heightAt(b.x, b.z) - 0.05, b.z), q, scl.set(b.r, b.h, b.r));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, tint.setHSL(0.24 + ((b.rot * 7) % 1) * 0.06, 0.35, 0.42 + ((b.rot * 13) % 1) * 0.12));
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    mesh.name = `park-bushes-${variant}`;
    group.add(mesh);
  }
  // the solid ones block your way (and, if tall, the keeper's view: they're circles with a height)
  for (const b of list) if (!b.hide) world.collision.addCircle(b.x, b.z, b.r * 0.85, b.h);
  scene.add(group);
  return { group, hole, list, hideable: list.filter((b) => b.hide) };
}
