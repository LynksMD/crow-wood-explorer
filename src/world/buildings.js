import * as THREE from 'three';
import { MeshBuilder, mulberry32 } from './geometryUtils.js';
import { createWallMaterial, STYLE, MAT } from './buildingShader.js';
import { pointInRing } from './osm.js';
import { collectEntrances } from './shopfronts.js';
import { fitPitchedRoof } from './lidar.js';

/**
 * Turns OpenStreetMap building footprints into British suburban buildings:
 * brick / rendered walls with procedurally placed uPVC windows and front doors facing
 * the street, hipped or gabled concrete-tile roofs with fascias, gutters, ridge tiles and
 * chimney stacks; shops with shopfronts and named fascia signs; garages with up-and-over
 * doors; flat-roofed schools and commercial buildings with parapets.
 */

// Brick tints multiply the (orange-red) photo brick; render tints are paint colours.
// Post-war council-estate brick here is a deep red-brown (see Street View of Barnes Rd / Bancroft Rd)
const BRICK_TINTS = ['#b08a80', '#a8847c', '#a28078', '#b28c82', '#9c7a72', '#b8928a'];
const BUFF_TINTS = ['#ffe7c4', '#f7dcb8'];
const RENDER_TINTS = ['#f4f1ea', '#ece4d2', '#e9e9e4', '#f1e6cf', '#dcd8cf'];
const CLADDING_TINTS = ['#b9bec2', '#a9b3b9', '#b7bdb1', '#c4c2bb'];
// brown and dark-grey interlocking concrete tiles
const TILE_TINTS = ['#c89a84', '#b88e7a', '#a48a7e', '#bc927c', '#968680', '#c09682'];
const SLATE_TINTS = ['#c7cbd1', '#b5b9be'];
const FASCIA = ['#f2f2ee', '#f2f2ee', '#f2f2ee', '#3a3532', '#e9e6df'];

const PITCH = THREE.MathUtils.degToRad(35);
// a brick tint times the brick texture, as it comes out on screen (for flat-coloured brickwork elsewhere)
const BRICK_ON_SCREEN = new THREE.Color(0.56, 0.38, 0.34);

function signedArea(ring) {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, z1] = ring[i], [x2, z2] = ring[(i + 1) % ring.length];
    s += x1 * z2 - x2 * z1;
  }
  return s / 2;
}

function fitRect(ring) {
  let best = null;
  for (let i = 0; i < ring.length; i++) {
    const [x1, z1] = ring[i], [x2, z2] = ring[(i + 1) % ring.length];
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 0.5) continue;
    const ux = (x2 - x1) / len, uz = (z2 - z1) / len;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [x, z] of ring) {
      const u = x * ux + z * uz, v = -x * uz + z * ux;
      minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (!best || area < best.area) best = { area, ux, uz, minU, maxU, minV, maxV };
  }
  return best;
}

function hashId(id) {
  let h = 2166136261;
  const s = String(id);
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const QUAD = [0, 1, 2, 0, 2, 3], TRI = [0, 1, 2];

/** Wall geometry with the per-wall facade attributes. */
class WallBuilder {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.col = []; this.a = []; this.b = []; }
  quad(p0, p1, p2, p3, uvs, color, A, B) {
    // p = [x,y,z]; flat normal from winding
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const idx = p3 ? QUAD : TRI;
    const P = [p0, p1, p2, p3];
    for (const i of idx) {
      const p = P[i], t = uvs[i]; // (no spreads: this runs for every wall vertex in the map)
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(nx, ny, nz);
      this.uv.push(t[0], t[1]);
      this.col.push(color.r, color.g, color.b);
      this.a.push(A[0], A[1], A[2], A[3]);
      this.b.push(B[0], B[1], B[2], B[3]);
    }
  }
  mark() { return this.pos.length / 3; }
  /** As MeshBuilder.rigid: the vertices since `from` are one building, lifted level onto the terrain (drape.js). */
  rigid(from, x, z, opts = {}) {
    const to = this.mark();
    if (to > from) (this.rigids ||= []).push({ from, to, x, z, base: opts.base, feet: opts.feet ?? true });
  }
  build() {
    const g = new THREE.BufferGeometry();
    if (this.rigids) g.userData.rigid = this.rigids;
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aWallA', new THREE.Float32BufferAttribute(this.a, 4));
    g.setAttribute('aWallB', new THREE.Float32BufferAttribute(this.b, 4));
    g.computeBoundingSphere();
    return g;
  }
}

function classify(b, hasShop) {
  const k = b.kind;
  const t = b.tags || {};
  if (k === 'shed' || k === 'hut' || (b.small && b.area < 12)) return 'shed';
  if (['garage', 'garages', 'carport'].includes(k) || b.small) return 'garage';
  if (k === 'church' || k === 'chapel' || t.amenity === 'place_of_worship') return 'church';
  if (hasShop || ['retail', 'commercial', 'supermarket', 'kiosk', 'shop'].includes(k)) return 'shop';
  if (['warehouse', 'industrial', 'factory', 'manufacture', 'storage_tank', 'service'].includes(k)) return 'industrial';
  if (['school', 'hospital', 'civic', 'public', 'office', 'college', 'university', 'kindergarten', 'government', 'community_centre'].includes(k) || t.amenity === 'school') return 'civic';
  if (b.flat && b.area > 600) return 'civic';
  return 'house';
}

/**
 * @param {object[]} buildings parsed footprints
 * @param {{textures, roadIndex, atlas, shops:{x,z,name,type}[]}} ctx
 */
export function buildBuildings(buildings, { textures, roadIndex, atlas, shops = [] }) {
  const walls = new WallBuilder();
  const tiles = new MeshBuilder(), slates = new MeshBuilder(), flats = new MeshBuilder(), trims = new MeshBuilder(), signs = new MeshBuilder();
  const props = [];
  const entrances = []; // doors into shops and pubs (src/world/shopfronts.js, src/game/interiors)
  const c = new THREE.Color(), rc = new THREE.Color(), fc = new THREE.Color();
  const white = new THREE.Color('#f2f2ee'), gutterBlack = new THREE.Color('#26282a'), coping = new THREE.Color('#bdb8ad');
  const potCol = new THREE.Color('#a4573b'), plant = new THREE.Color('#8f9396');

  const builders = [walls, tiles, slates, flats, trims, signs];
  for (const b of buildings) {
    const marks = builders.map((m) => m.mark());
    const rnd = mulberry32(hashId(b.id));
    const outer = b.rings[0];
    let cx = 0, cz = 0;
    for (const [x, z] of outer) { cx += x; cz += z; }
    cx /= outer.length; cz /= outer.length;
    const myShops = shops.filter((s) => !s.used && pointInRing(s.x, s.z, outer));
    myShops.forEach((s) => (s.used = true));
    const isPub = myShops.some((s) => s.type === 'pub' || s.type === 'bar' || s.type === 'social_club');
    let style = classify(b, myShops.length > 0 && !isPub && !myShops.every((s) => s.type === 'place_of_worship' || s.type === 'social_facility'));
    if (myShops.some((s) => s.type === 'place_of_worship') && b.area > 150) style = 'church';
    const ov = b.override || {}; // location.config.json → "buildings"
    if (ov.style) style = ov.style;
    const S = STYLE[style];

    // material + colour
    let matId = MAT.brick, upperRender = false;
    const r0 = rnd();
    if (style === 'shed') { matId = MAT.timber; c.set('#c9b9a2'); }
    else if (style === 'derelict') { matId = MAT.render; c.set('#6e6961'); } // grubby, smoke-stained render
    else if (style === 'industrial') { matId = MAT.render; c.set(CLADDING_TINTS[Math.floor(rnd() * CLADDING_TINTS.length)]); }
    else if (style === 'civic' && r0 < 0.3) { matId = MAT.render; c.set(RENDER_TINTS[Math.floor(rnd() * RENDER_TINTS.length)]); }
    else if (style === 'civic' || style === 'church') c.set(r0 < 0.6 ? BRICK_TINTS[Math.floor(rnd() * 3)] : BUFF_TINTS[Math.floor(rnd() * BUFF_TINTS.length)]);
    else if (r0 < (style === 'house' ? 0.03 : 0.2) && style !== 'shop') { matId = MAT.render; c.set(RENDER_TINTS[Math.floor(rnd() * RENDER_TINTS.length)]); }
    else {
      c.set(BRICK_TINTS[Math.floor(rnd() * BRICK_TINTS.length)]);
      upperRender = style === 'house' && rnd() < 0.1;
    }

    if (ov.wall) { matId = MAT.render; c.set(ov.wall); upperRender = false; }
    else if (ov.brick) { matId = MAT.brick; c.set(ov.brick); upperRender = false; }

    // heights
    let floors = Math.max(1, Math.round(b.levels || 2));
    if (style === 'garage' || style === 'shed' || style === 'derelict') floors = 1;
    if (style === 'industrial' || style === 'church') floors = 1;
    let H = style === 'garage' ? 2.5 : style === 'shed' ? 2.1
      : style === 'industrial' ? Math.max(5.5, b.height) : style === 'church' ? Math.max(6.5, b.height)
      : style === 'shop' ? 3.3 + (floors - 1) * 2.7 + 0.25
      : style === 'civic' ? 3.4 + (floors - 1) * 3.3 + 0.3
      : floors * 2.7 + 0.25;
    // measured LiDAR roof height (src/world/lidar.js): flat roofs take it as the wall top; pitched
    // roofs keep their storey-height walls and get the pitch that puts the ridge at the real height
    const lid = b.lidar && !ov.levels ? b.lidar : null;
    if (lid && (style === 'garage' || style === 'shed')) H = THREE.MathUtils.clamp(lid.ridge, 2, 3.8);
    let lidPitch = null;
    if (lid && style !== 'garage' && style !== 'shed' && style !== 'derelict') {
      // will the roof below be pitched? (the same test and rectangle as the roof code)
      const r0 = ['house', 'church', 'shop'].includes(style) && b.rings.length === 1 && !b.flat ? fitRect(outer) : null;
      const fit = r0 && b.area / r0.area > 0.76 && r0.area < 1000
        ? fitPitchedRoof(lid.ridge, H, Math.min(r0.maxU - r0.minU, r0.maxV - r0.minV), floors * 2.45 + 0.2) : null;
      if (fit) { H = fit.H; lidPitch = fit.pitch; }
      // a flat top: the measured roof itself if it's flat, else the roof's median height (an odd-
      // shaped pitched building drawn as a block keeps about the real bulk)
      else H = THREE.MathUtils.clamp(lid.flat ? lid.ridge : lid.median, 2.4, 40);
    }

    // front: the wall that faces the nearest street
    const near = roadIndex.nearest(cx, cz, 70, (r) => ['major', 'minor', 'service'].includes(r.kind))
      || roadIndex.nearest(cx, cz, 50, (r) => r.kind === 'path');
    let toRoad = null;
    if (near) {
      const pt = closestOnRoad(near.road, cx, cz);
      const dx = pt[0] - cx, dz = pt[1] - cz, l = Math.hypot(dx, dz) || 1;
      toRoad = [dx / l, dz / l];
    }

    // ---- walls ----
    let frontInfo = null;
    const seed = Math.floor(rnd() * 100); // integer: the shader hashes it
    const bayTarget = style === 'civic' ? 3.6 : style === 'shop' ? 4.2 : style === 'industrial' ? 6 : style === 'church' ? 3.2 : style === 'garage' ? 2.8 : 2.7;
    const rings = b.rings.map((ring, ri) => {
      const area = signedArea(ring);
      return (ri === 0) === area > 0 ? ring.slice().reverse() : ring;
    });
    // choose front edge (outer ring only)
    let frontIdx = -1;
    if (toRoad) {
      let best = 0.35;
      const r = rings[0];
      for (let i = 0; i < r.length; i++) {
        const [ax, az] = r[i], [bx, bz] = r[(i + 1) % r.length];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 2.2) continue;
        const nx = -(bz - az) / len, nz = (bx - ax) / len; // outward for this winding
        const score = (nx * toRoad[0] + nz * toRoad[1]) * Math.min(1, len / 5);
        if (score > best) { best = score; frontIdx = i; }
      }
    }
    rings.forEach((ring, ri) => {
      for (let i = 0; i < ring.length; i++) {
        const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.01) continue;
        const isFront = ri === 0 && i === frontIdx;
        let bays = Math.max(1, Math.round(len / bayTarget));
        if (style === 'garage' && isFront) bays = Math.max(1, Math.round(len / 2.9));
        let doorBay = -1, doorCode = -1;
        if (isFront && style !== 'garage') {
          doorBay = bays >= 2 ? (rnd() < 0.5 ? 0 : bays - 1) : 0;
          if (style === 'shop' || style === 'civic' || style === 'church') doorBay = Math.floor(bays / 2);
          let homes = 1, period = 0;
          // A long house front is a terrace / block of semis mapped as one outline: one front
          // door (and later one front garden) per house, two window bays each.
          if (ov.flats) doorBay = Math.floor(bays / 2); // a block of flats: one common entrance in the middle
          else if (style === 'house' && len > 10.5 && floors <= 3) {
            homes = Math.max(2, Math.round(len / 5.4));
            bays = homes * 2;
            period = 2;
            doorBay = rnd() < 0.5 ? 0 : 1;
          }
          doorCode = doorBay + 100 * period;
          const doors = [];
          for (let k = 0; k < bays; k++) if (period ? (k - doorBay) % period === 0 : k === doorBay) doors.push(((k + 0.5) * len) / bays);
          frontInfo = { ax, az, bx, bz, len, bays, doorBay, homes, doors, nx: -(bz - az) / len, nz: (bx - ax) / len };
        }
        const noOpen = ri > 0 || len < 1.0;
        const flags = (upperRender ? 1 : 0) + (noOpen ? 2 : 0) + (isFront ? 4 : 0);
        walls.quad([ax, 0, az], [bx, 0, bz], [bx, H, bz], [ax, H, az],
          [[0, 0], [len, 0], [len, H], [0, H]], c, [len, bays, doorCode, seed], [matId, S, floors, flags]);
      }
    });
    const plainA = [1, 1, -1, seed], plainB = [matId, S, floors, (upperRender ? 1 : 0) + 2];

    // ---- roof ----
    const pitchedAllowed = ['house', 'church', 'shop'].includes(style) && b.rings.length === 1 && !b.flat;
    const rect = pitchedAllowed ? fitRect(outer) : null;
    const fill = rect ? b.area / rect.area : 0;
    fc.set(FASCIA[Math.floor(rnd() * FASCIA.length)]);
    if (rect && fill > 0.76 && rect.area < 1000) {
      const slate = style === 'church' || rnd() < 0.03;
      rc.set(slate ? SLATE_TINTS[Math.floor(rnd() * SLATE_TINTS.length)] : TILE_TINTS[Math.floor(rnd() * TILE_TINTS.length)]);
      const L = Math.max(rect.maxU - rect.minU, rect.maxV - rect.minV), W = Math.min(rect.maxU - rect.minU, rect.maxV - rect.minV);
      // a roof the LiDAR shows is gabled is never hipped (rnd() is still drawn so the rest of the
      // town's random choices don't shift)
      const hip = ov.hip ?? (style === 'house' && L / W < 1.9 && rnd() < 0.55 && !b.lidar?.gable);
      const pitch = lidPitch ?? (style === 'church' ? THREE.MathUtils.degToRad(48) : PITCH);
      addPitchedRoof({
        walls, roof: slate ? slates : tiles, trims, rect, H, wallColor: c, roofColor: rc, fasciaColor: fc,
        hip, pitch, rnd, plainA, plainB,
        chimney: style === 'house' && b.area > 28 && rnd() < 0.85, potCol, coping, gutter: fc.r > 0.5 ? white : gutterBlack,
        // solar panels: about 3% of homes on the estate have them (EPC register, 651 certificates,
        // Dec 2026); an outline is often a semi or a short terrace, so ~4% of house roofs. Own seed,
        // so it doesn't shift the random choices for every other house.
        solar: style === 'house' && !ov.noSolar && (ov.solar || mulberry32(hashId(b.id) ^ 0x2f6b1d)() < 0.04) ? mulberry32(hashId(b.id) ^ 0x51a7) : null,
      });
    } else {
      const cop = style === 'derelict' ? gutterBlack : coping; // charred
      addFlatRoof({ walls, flats, trims, rings, H, parapet: style !== 'garage' && style !== 'shed' && b.area > 90, plainA, plainB, wallColor: c, coping: cop, fasciaColor: style === 'garage' ? gutterBlack : cop });
      if (['civic', 'shop', 'industrial'].includes(style) && b.area > 450) {
        const n = 1 + Math.floor(rnd() * 3);
        for (let k = 0; k < n; k++) {
          const px = cx + (rnd() - 0.5) * Math.sqrt(b.area) * 0.4, pz = cz + (rnd() - 0.5) * Math.sqrt(b.area) * 0.4;
          if (pointInRing(px, pz, outer)) boxTrim(trims, px, H + 0.45, pz, 1.2 + rnd() * 1.5, 0.9 + rnd() * 0.6, 1 + rnd(), rnd() * Math.PI, plant);
        }
      }
    }

    // remembered for the gardens, fences and drives laid out around each house (estate.js)
    b.style = style; b.front = frontInfo; b.ring = rings[0]; b.H = H;
    // (for the dwarf wall of a conservatory, estate.js: brick is darker on screen than its tint)
    b.wallHex = `#${(matId === MAT.brick ? c.clone().multiply(BRICK_ON_SCREEN) : c).getHexString()}`;
    if (frontInfo) collectEntrances(entrances, b, frontInfo, myShops, ov, style);

    // ---- porch canopy over house doors ----
    if (frontInfo && style === 'house') {
      const { ax, az, bx, bz, len, doors } = frontInfo;
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      const nx = -dz, nz = dx; // outward
      for (const tm of doors) {
        if (rnd() > 0.75) continue;
        const px = ax + dx * tm + nx * 0.45, pz = az + dz * tm + nz * 0.45;
        boxTrim(trims, px, 2.3, pz, 1.6, 0.12, 0.9, Math.atan2(-dz, dx), fc.r > 0.5 ? white : rc);
      }
    }

    // ---- shop parade canopy with plain fascia boards (override "canopy" / "fascias") ----
    if (frontInfo && ov.canopy) {
      const { ax, az, bx, bz, len } = frontInfo;
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      const nx = -dz, nz = dx;
      const rot = Math.atan2(-dz, dx), D = 2.0, col = new THREE.Color(ov.canopy);
      // sloping canopy along the whole ground floor, from 3.6 m at the wall down to 3.0 m
      const P = (t, out, y) => [ax + dx * t + nx * out, y, az + dz * t + nz * out];
      trims.quadToward([nx * 0.3, 1, nz * 0.3], P(0, 0, 3.6), P(len, 0, 3.6), P(len, D, 3.0), P(0, D, 3.0), col);
      trims.quadToward([nx * 0.3, -1, nz * 0.3], P(0, D, 2.96), P(len, D, 2.96), P(len, 0, 3.56), P(0, 0, 3.56), col);
      const fas = ov.fascias || [];
      const seg = len / Math.max(1, fas.length);
      fas.forEach((hex, i) => {
        if (!hex) return;
        const tm = (i + 0.5) * seg;
        boxTrim(trims, ax + dx * tm + nx * (D + 0.03), 2.78, az + dz * tm + nz * (D + 0.03), seg - 0.8, 0.42, 0.06, rot, new THREE.Color(hex));
      });
      // "units": [{ from, to, fascia, text, fg, shutter }] in metres from the left end as seen from
      // the street; text only where it was legible in Street View, roller shutters as flat panels
      for (const u of ov.units || []) {
        const t0 = Math.max(0, u.from), t1 = Math.min(len, u.to), w = t1 - t0, tm = (t0 + t1) / 2;
        if (w < 0.3) continue;
        const ux = ax + dx * tm, uz = az + dz * tm;
        if (u.fascia) boxTrim(trims, ux + nx * (D + 0.03), 2.78, uz + nz * (D + 0.03), w - 0.3, 0.42, 0.06, rot, new THREE.Color(u.fascia));
        if (u.text && atlas) {
          const rect = atlas.fascia(u.text, u.fascia || '#ffffff', u.fg || '#ffffff');
          if (rect) {
            let hgt = 0.36, sw = rect.aspect * hgt;
            if (sw > w - 0.5) { sw = w - 0.5; hgt = sw / rect.aspect; }
            const ox = ux + nx * (D + 0.065), oz = uz + nz * (D + 0.065), y = 2.78 - hgt / 2, hw = sw / 2; // boxTrim y is a centre: the board spans 2.57..2.99
            signs.quadToward([nx, 0, nz],
              [ox - dx * hw, y, oz - dz * hw, rect.u0, rect.v0], [ox + dx * hw, y, oz + dz * hw, rect.u1, rect.v0],
              [ox + dx * hw, y + hgt, oz + dz * hw, rect.u1, rect.v1], [ox - dx * hw, y + hgt, oz - dz * hw, rect.u0, rect.v1]);
          }
        }
        if (u.shutter) {
          const col = new THREE.Color(u.shutter);
          boxTrim(trims, ux + nx * 0.08, 1.3, uz + nz * 0.08, w - 0.5, 2.5, 0.08, rot, col);
          boxTrim(trims, ux + nx * 0.14, 2.42, uz + nz * 0.14, w - 0.4, 0.26, 0.2, rot, col.clone().multiplyScalar(0.8));
        }
      }
      boxTrim(trims, ax + dx * (len / 2) + nx * (D + 0.01), 2.98, az + dz * (len / 2) + nz * (D + 0.01), len, 0.06, 0.05, rot, col);
    }

    // ---- named fascia signs (shops, pubs, takeaways…) ----
    if (frontInfo && atlas && myShops.length) {
      const named = myShops.filter((s) => s.type !== 'social_facility');
      const { ax, az, bx, bz, len, bays } = frontInfo;
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      const nx = -dz, nz = dx;
      if (style === 'church') {
        const p = named[0];
        if (p) props.push({ kind: 'noticeboard', x: (ax + bx) / 2 + nx * 2.5, z: (az + bz) / 2 + nz * 2.5, rot: Math.atan2(nx, nz) + Math.PI, title: p.name });
      } else {
        const per = Math.max(1, Math.floor(bays / Math.max(1, named.length)));
        named.slice(0, bays).forEach((s, i) => {
          const [bg, fg] = signColours(s.type, s.name);
          const rect = atlas.fascia(s.name, bg, fg);
          if (!rect) return;
          const bayW = len / bays;
          const avail = per * bayW - 0.3;
          let hgt = style === 'shop' ? 0.44 : 0.5;
          let w = rect.aspect * hgt;
          if (w > avail) { w = avail; hgt = w / rect.aspect; }
          const centre = (i * per + per / 2) * bayW;
          const y = style === 'shop' ? 2.78 + (0.46 - hgt) / 2 : Math.min(H - 0.7, 2.55);
          const ox = ax + dx * centre + nx * 0.04, oz = az + dz * centre + nz * 0.04;
          const hw = w / 2;
          signs.quadToward([nx, 0, nz],
            [ox - dx * hw, y, oz - dz * hw, rect.u0, rect.v0], [ox + dx * hw, y, oz + dz * hw, rect.u1, rect.v0],
            [ox + dx * hw, y + hgt, oz + dz * hw, rect.u1, rect.v1], [ox - dx * hw, y + hgt, oz - dz * hw, rect.u0, rect.v1]);
        });
      }
    }
    // on the real ground (drape.js) each building is lifted level as one piece: most of the way
    // up to the highest ground under it, so a door on the uphill side isn't buried, and the walls
    // reach down to the ground where it falls away
    const base = (t) => {
      let lo = Infinity, hi = -Infinity;
      for (const [x, z] of outer) { const y = t.ground(x, z); lo = Math.min(lo, y); hi = Math.max(hi, y); }
      const yc = t.ground(cx, cz);
      lo = Math.min(lo, yc); hi = Math.max(hi, yc);
      return lo + 0.8 * (hi - lo) - 0.05;
    };
    builders.forEach((m, i) => m.rigid(marks[i], cx, cz, { base }));
  }

  const meshes = [];
  const wallMesh = new THREE.Mesh(walls.build(), createWallMaterial(textures));
  wallMesh.name = 'building-walls';
  meshes.push(wallMesh);
  const tileMat = roofMaterial(textures, 'roof', 2.6);
  const slateMat = roofMaterial(textures, 'slate', 2.2);
  if (!tiles.empty) meshes.push(Object.assign(new THREE.Mesh(tiles.build(), tileMat), { name: 'roofs-tile' }));
  if (!slates.empty) meshes.push(Object.assign(new THREE.Mesh(slates.build(), slateMat), { name: 'roofs-slate' }));
  if (!flats.empty) {
    const felt = new THREE.MeshStandardMaterial({ vertexColors: true, map: textures.get('asphalt'), normalMap: textures.get('asphalt', 'nor'), roughness: 0.85 });
    meshes.push(Object.assign(new THREE.Mesh(flats.build(), felt), { name: 'roofs-flat' }));
  }
  if (!trims.empty) meshes.push(Object.assign(new THREE.Mesh(trims.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 })), { name: 'building-trims' }));
  if (!signs.empty && atlas) meshes.push(Object.assign(new THREE.Mesh(signs.build(), atlas.useIn(new THREE.MeshStandardMaterial({ roughness: 0.45 }))), { name: 'shop-signs' }));
  for (const m of meshes) {
    m.castShadow = m.name !== 'shop-signs';
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
  }
  return { meshes, props, entrances };
}

function roofMaterial(textures, name, tile) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: textures.get(name),
    normalMap: textures.get(name, 'nor'),
    roughness: 0.93,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    // Tame the moss in the scanned tiles: partly desaturate before tinting.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
       float l = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
       diffuseColor.rgb = mix(diffuseColor.rgb, vec3(l), 0.55) * vec3(1.06, 0.98, 0.9); // warm brown-grey concrete tile`,
    );
  };
  mat.envMapIntensity = 0.3; // matt concrete tiles: don't mirror the blue sky
  mat.customProgramCacheKey = () => `roof-${name}`;
  mat.userData.tile = tile;
  return mat;
}

function closestOnRoad(road, x, z) {
  let best = road.points[0], bd = Infinity;
  for (let i = 0; i < road.points.length - 1; i++) {
    const [ax, az] = road.points[i], [bx, bz] = road.points[i + 1];
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    const px = ax + dx * t, pz = az + dz * t;
    const d = (px - x) ** 2 + (pz - z) ** 2;
    if (d < bd) { bd = d; best = [px, pz]; }
  }
  return best;
}

/** Box in the trim mesh, rotated `rot` about Y. */
function boxTrim(mb, x, y, z, w, h, d, rot, color) {
  const cs = Math.cos(rot), sn = Math.sin(rot);
  const P = (lx, ly, lz) => [x + lx * cs + lz * sn, y + ly, z - lx * sn + lz * cs];
  const hw = w / 2, hd = d / 2, hh = h / 2;
  const p = [P(-hw, -hh, -hd), P(hw, -hh, -hd), P(hw, -hh, hd), P(-hw, -hh, hd), P(-hw, hh, -hd), P(hw, hh, -hd), P(hw, hh, hd), P(-hw, hh, hd)];
  const faces = [[4, 7, 6, 5, [0, 1, 0]], [0, 1, 2, 3, [0, -1, 0]], [3, 2, 6, 7, [sn, 0, cs]], [1, 0, 4, 5, [-sn, 0, -cs]], [2, 1, 5, 6, [cs, 0, -sn]], [0, 3, 7, 4, [-cs, 0, sn]]];
  for (const [a, b, c2, d2, n] of faces) mb.quadToward(n, p[a], p[b], p[c2], p[d2], color);
}

function addFlatRoof({ walls, flats, trims, rings, H, parapet, plainA, plainB, wallColor, coping, fasciaColor }) {
  const contour = rings[0].map(([x, z]) => new THREE.Vector2(x, z));
  const holes = rings.slice(1).map((r) => r.map(([x, z]) => new THREE.Vector2(x, z)));
  let faces = [];
  try { faces = THREE.ShapeUtils.triangulateShape(contour, holes); } catch { /* skip */ }
  const all = contour.concat(...holes);
  const y = H + 0.01;
  const felt = new THREE.Color('#5c5a58');
  for (const [i, j, k] of faces) {
    const a = all[i], b = all[j], c = all[k];
    if (!a || !b || !c) continue;
    flats.triToward([0, 1, 0], [a.x, y, a.y, a.x / 3, a.y / 3], [b.x, y, b.y, b.x / 3, b.y / 3], [c.x, y, c.y, c.x / 3, c.y / 3], felt);
  }
  // parapet (or a slim fascia band on garages)
  const ring = rings[0];
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.01) continue;
    const nx = -(bz - az) / len, nz = (bx - ax) / len;
    if (parapet) {
      const t = 0.25, ph = 0.55;
      const ix = nx * t, iz = nz * t;
      walls.quad([ax, H, az], [bx, H, bz], [bx, H + ph, bz], [ax, H + ph, az], [[0, H], [len, H], [len, H + ph], [0, H + ph]], wallColor, plainA, plainB);
      walls.quad([bx - ix, H, bz - iz], [ax - ix, H, az - iz], [ax - ix, H + ph, az - iz], [bx - ix, H + ph, bz - iz], [[0, H], [len, H], [len, H + ph], [0, H + ph]], wallColor, plainA, plainB);
      trims.quadToward([0, 1, 0], [ax + nx * 0.03, H + ph, az + nz * 0.03], [bx + nx * 0.03, H + ph, bz + nz * 0.03], [bx - ix * 1.1, H + ph, bz - iz * 1.1], [ax - ix * 1.1, H + ph, az - iz * 1.1], coping);
    } else {
      const o = 0.06;
      trims.quadToward([nx, 0, nz], [ax + nx * o, H - 0.22, az + nz * o], [bx + nx * o, H - 0.22, bz + nz * o], [bx + nx * o, H + 0.06, bz + nz * o], [ax + nx * o, H + 0.06, az + nz * o], fasciaColor);
    }
  }
}

const PANEL = new THREE.Color('#1c2431'), PANEL_SEAM = new THREE.Color('#596270');

function addPitchedRoof({ walls, roof, trims, rect, H, wallColor, roofColor, fasciaColor, hip, pitch, rnd, plainA, plainB, chimney, potCol, coping, gutter, solar }) {
  let { ux, uz, minU, maxU, minV, maxV } = rect;
  if (maxV - minV > maxU - minU) {
    [ux, uz] = [-uz, ux];
    [minU, maxU, minV, maxV] = [minV, maxV, -maxU, -minU];
  }
  const L = maxU - minU, W = maxV - minV;
  const cu = (minU + maxU) / 2, cv = (minV + maxV) / 2;
  const half = W / 2;
  const rise = THREE.MathUtils.clamp(half * Math.tan(pitch), 1.1, 6);
  const slope = rise / half;
  const over = 0.32;
  const eaveY = H - over * slope;
  const ridgeY = H + rise;
  const T = 2.6; // texture tile in metres
  const P = (a, c, y, tu = 0, tv = 0) => {
    const u = cu + a, v = cv + c;
    return [u * ux - v * uz, y, u * uz + v * ux, tu, tv];
  };
  const dirAcross = [-uz, ux], dirAlong = [ux, uz];
  const La = L / 2 + (hip ? over : 0.22);
  const Wa = half + over;
  const slopeLen = Math.hypot(Wa, ridgeY - eaveY);
  // ridge half-length: gable runs the full length, hip is shortened by the end slopes
  const rl = hip ? Math.max(0, L / 2 - half) : La;

  for (const s of [1, -1]) {
    const up = [dirAcross[0] * s * 0.6, 1, dirAcross[1] * s * 0.6];
    // main slopes (trapezoid for hip, rectangle for gable)
    roof.quadToward(up,
      P(-La, s * Wa, eaveY, -La / T, 0), P(La, s * Wa, eaveY, La / T, 0),
      P(rl, 0, ridgeY, rl / T, slopeLen / T), P(-rl, 0, ridgeY, -rl / T, slopeLen / T), roofColor);
    // fascia + soffit + gutter along the eaves
    const fy = eaveY - 0.2;
    trims.quadToward([dirAcross[0] * s, 0, dirAcross[1] * s], P(-La, s * Wa, fy), P(La, s * Wa, fy), P(La, s * Wa, eaveY + 0.02), P(-La, s * Wa, eaveY + 0.02), fasciaColor);
    trims.quadToward([0, -1, 0], P(-La, s * half, fy), P(La, s * half, fy), P(La, s * Wa, fy), P(-La, s * Wa, fy), fasciaColor);
    trims.quadToward([dirAcross[0] * s, 0.3, dirAcross[1] * s], P(-La, s * (Wa + 0.1), fy + 0.02), P(La, s * (Wa + 0.1), fy + 0.02), P(La, s * (Wa + 0.1), fy + 0.14), P(-La, s * (Wa + 0.1), fy + 0.14), gutter);
  }
  // downpipe at one corner
  const dp = rnd() < 0.5 ? 1 : -1;
  const pipe = P(dp * (L / 2 - 0.15), half + 0.07, 0);
  boxTrim(trims, pipe[0], (fyOf(eaveY) + 0) / 2, pipe[2], 0.08, fyOf(eaveY), 0.08, Math.atan2(-uz, ux), gutter);

  if (hip) {
    for (const s of [1, -1]) {
      const up = [dirAlong[0] * s * 0.6, 1, dirAlong[1] * s * 0.6];
      const endSlope = Math.hypot(La - rl, ridgeY - eaveY);
      roof.triToward(up, P(s * La, -Wa, eaveY, -Wa / T, 0), P(s * La, Wa, eaveY, Wa / T, 0), P(s * rl, 0, ridgeY, 0, endSlope / T), roofColor);
      const fy = eaveY - 0.2;
      trims.quadToward([dirAlong[0] * s, 0, dirAlong[1] * s], P(s * La, -Wa, fy), P(s * La, Wa, fy), P(s * La, Wa, eaveY + 0.02), P(s * La, -Wa, eaveY + 0.02), fasciaColor);
      trims.quadToward([0, -1, 0], P(s * (L / 2), -half, fy), P(s * (L / 2), half, fy), P(s * La, Wa, fy), P(s * La, -Wa, fy), fasciaColor);
      // hip ridge tiles
      for (const c of [1, -1]) ridgeStrip(trims, P(s * La, c * Wa, eaveY + 0.05), P(s * rl, 0, ridgeY + 0.05), roofColor);
    }
  } else {
    for (const s of [1, -1]) {
      const a = (s * L) / 2;
      // gable end wall (plain brick continues up to the ridge)
      const g0 = P(a, -half, H), g1 = P(a, half, H), g2 = P(a, 0, ridgeY);
      const tri = s > 0 ? [g1, g0, g2] : [g0, g1, g2]; // wound to face outwards
      walls.quad(tri[0].slice(0, 3), tri[1].slice(0, 3), tri[2].slice(0, 3), null, [[0, H], [W, H], [W / 2, ridgeY]], wallColor, plainA, plainB);
      // barge boards along the verge
      for (const c of [1, -1]) {
        const e0 = P(s * La, c * Wa, eaveY - 0.18), e1 = P(s * La, 0, ridgeY - 0.18), e2 = P(s * La, 0, ridgeY + 0.04), e3 = P(s * La, c * Wa, eaveY + 0.04);
        trims.quadToward([dirAlong[0] * s, 0, dirAlong[1] * s], e0, e1, e2, e3, fasciaColor);
      }
    }
  }
  // ridge tiles
  if (rl > 0.05) ridgeStrip(trims, P(-rl, 0, ridgeY + 0.05), P(rl, 0, ridgeY + 0.05), roofColor, true);

  // solar panel array on the slope that faces most nearly south (+z), one home's worth (≤ 4.2 m)
  if (solar) {
    const s = dirAcross[1] >= 0 ? 1 : -1;
    const f0 = 0.3, f1 = 0.85; // across the slope, as fractions of the way from ridge to eaves
    const room = (hip ? rl + (La - rl) * f0 : L / 2 - 0.5) - 0.25; // half-length free at the panel's top edge
    const len = Math.min(4.2, 2 * room);
    if (len > 1.6) {
      const a0 = (solar() - 0.5) * (2 * room - len);
      const yAt = (f) => ridgeY - f * (ridgeY - eaveY) + 0.09;
      const up = [dirAcross[0] * s * 0.6, 1, dirAcross[1] * s * 0.6];
      const Q = (a, f) => P(a, s * f * Wa, yAt(f));
      trims.quadToward(up, Q(a0 - len / 2, f1), Q(a0 + len / 2, f1), Q(a0 + len / 2, f0), Q(a0 - len / 2, f0), PANEL);
      const n = Math.max(2, Math.round(len / 1.05)); // seams between panels, and one across
      for (let k = 1; k < n; k++) {
        const a = a0 - len / 2 + (k * len) / n;
        trims.quadToward(up, P(a - 0.02, s * f1 * Wa, yAt(f1) + 0.005), P(a + 0.02, s * f1 * Wa, yAt(f1) + 0.005), P(a + 0.02, s * f0 * Wa, yAt(f0) + 0.005), P(a - 0.02, s * f0 * Wa, yAt(f0) + 0.005), PANEL_SEAM);
      }
      const fm = (f0 + f1) / 2;
      trims.quadToward(up, P(a0 - len / 2, s * (fm + 0.01) * Wa, yAt(fm + 0.01) + 0.005), P(a0 + len / 2, s * (fm + 0.01) * Wa, yAt(fm + 0.01) + 0.005), P(a0 + len / 2, s * (fm - 0.01) * Wa, yAt(fm - 0.01) + 0.005), P(a0 - len / 2, s * (fm - 0.01) * Wa, yAt(fm - 0.01) + 0.005), PANEL_SEAM);
    }
  }

  // chimney stacks: one per ~8.5 m of terrace, on the ridge
  if (chimney) {
    const n = Math.max(1, Math.round(L / 8.5));
    for (let k = 0; k < n; k++) {
      let a;
      if (n === 1) a = hip ? (rnd() - 0.5) * rl : (rnd() < 0.5 ? -1 : 1) * (L / 2 - 0.5);
      else a = -L / 2 + (k + 0.5) * (L / n);
      const cw = 0.62, cd = 1.0, top = ridgeY + 1.05, bot = ridgeY - 1.0;
      const corners = [P(a - cw / 2, -cd / 2, 0), P(a + cw / 2, -cd / 2, 0), P(a + cw / 2, cd / 2, 0), P(a - cw / 2, cd / 2, 0)];
      for (let i = 0; i < 4; i++) {
        const p0 = corners[i], p1 = corners[(i + 1) % 4];
        const ew = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
        walls.quad([p1[0], bot, p1[2]], [p0[0], bot, p0[2]], [p0[0], top, p0[2]], [p1[0], top, p1[2]], [[ew, bot], [0, bot], [0, top], [ew, top]], wallColor, plainA, plainB);
      }
      const cc = P(a, 0, 0);
      boxTrim(trims, cc[0], top + 0.04, cc[2], cw + 0.08, 0.08, cd + 0.08, Math.atan2(-uz, ux), coping);
      const pots = rnd() < 0.5 ? 1 : 2;
      for (let pi = 0; pi < pots; pi++) {
        const pp = P(a, pots === 1 ? 0 : (pi - 0.5) * 0.45, 0);
        boxTrim(trims, pp[0], top + 0.3, pp[2], 0.2, 0.45, 0.2, Math.atan2(-uz, ux) + 0.78, potCol);
      }
    }
  }
}

function fyOf(eaveY) {
  return eaveY - 0.2;
}

/** Half-round ridge capping as a shallow inverted V between two points. */
function ridgeStrip(mb, a, b, color, horizontal = false) {
  const dx = b[0] - a[0], dz = b[2] - a[2], l = Math.hypot(dx, dz) || 1;
  const nx = -dz / l, nz = dx / l, w = 0.13;
  const top = (p) => [p[0], p[1] + 0.06, p[2]];
  const side = (p, s) => [p[0] + nx * w * s, p[1] - (horizontal ? 0.02 : 0.03), p[2] + nz * w * s];
  mb.quadToward([nx, 1, nz], side(a, 1), side(b, 1), top(b), top(a), color);
  mb.quadToward([-nx, 1, -nz], side(a, -1), side(b, -1), top(b), top(a), color);
}

function signColours(type, name) {
  const h = [...name].reduce((a, ch) => a + ch.charCodeAt(0), 0);
  const pick = (arr) => arr[h % arr.length];
  if (['pub', 'bar', 'social_club'].includes(type)) return pick([['#1f3b2c', '#e8d39a'], ['#4a1820', '#ead7a0'], ['#1c2438', '#e6cf96']]);
  if (['fast_food', 'restaurant', 'cafe'].includes(type)) return pick([['#b3261e', '#ffffff'], ['#1d1d1f', '#f4c542'], ['#f2efe6', '#7a1f1f']]);
  if (['pharmacy', 'chemist', 'dentist', 'doctors'].includes(type)) return pick([['#1f6f4a', '#ffffff'], ['#ffffff', '#1f6f4a']]);
  if (['hairdresser', 'beauty', 'dry_cleaning', 'laundry'].includes(type)) return pick([['#111111', '#f2f2f2'], ['#f2f2f2', '#222222'], ['#5a2a52', '#ffffff']]);
  if (['post_office'].includes(type)) return [['#c8102e', '#ffffff']][0];
  return pick([['#1d3f75', '#ffffff'], ['#f2f2ee', '#1d3f75'], ['#2b2b2b', '#ffffff'], ['#0f5c3a', '#ffffff']]);
}
