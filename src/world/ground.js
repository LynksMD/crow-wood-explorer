import * as THREE from 'three';
import { GROUND_COLORS, TURF_TINT } from './palette.js';
import { patchWet, WET_KEY } from './wetSurface.js';

/**
 * Macro variation on turf, tens of metres across: drier, yellower patches and lusher, bluer
 * hollows, so a big lawn isn't one flat colour from far away or from above. GLSL, shared by the
 * ground shader and the grass blades (grass.js) so the two always agree. Input: world x, z.
 */
export const TURF_VARIATION = /* glsl */ `
float turfH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float turfNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(turfH(i), turfH(i+vec2(1,0)), f.x), mix(turfH(i+vec2(0,1)), turfH(i+vec2(1,1)), f.x), f.y); }
vec3 turfVariation(vec2 xz){
  float m = turfNoise(xz * 0.031) * 0.62 + turfNoise(xz * 0.093 + 17.0) * 0.38;
  return mix(vec3(0.9, 0.95, 0.97), vec3(1.07, 1.04, 0.9), smoothstep(0.28, 0.78, m));
}`;

/**
 * Ground surface. Two painted maps drive one shader:
 *   - colour map: the tint of each land-use area (park lawn, woodland, gardens…)
 *   - surface mask: R = grass, G = woodland floor / soil, B = hard surface
 * The shader blends photo-scanned grass / leaf-litter / concrete textures by the mask,
 * tinted by the colour map, so areas keep their mapped shapes but look like real ground.
 */

// surface type per land-use: [grass, soil, hard], plus how long the grass is (0–1) for grass blades
const SURFACE = {
  base: [1, 0.15, 0, 0.55],
  residential: [1, 0.05, 0, 0.3],
  grass: [1, 0.05, 0, 0.32],
  park: [1, 0.05, 0, 0.22],
  wood: [0.12, 1, 0, 0.9],
  scrub: [0.7, 0.6, 0, 1],
  pitch: [1, 0.12, 0, 0.12],
  playground: [1, 0.05, 0, 0.2],
  cemetery: [1, 0.05, 0, 0.3],
  allotments: [0.4, 1, 0, 0.6],
  commercial: [0, 0.1, 1, 0],
  industrial: [0.15, 0.3, 1, 0.4],
  construction: [0.2, 1, 0.3, 0.6],
  parking: [0, 0.05, 1, 0],
  school: [0.8, 0.1, 0.4, 0.4],
  water: [0, 1, 0, 0],
  sand: [0, 1, 0.2, 0],
  farmland: [0.6, 1, 0, 0.7],
  plaza: [0, 0.05, 1, 0],
};

const MOWN = new Set(['park', 'pitch', 'grass', 'playground', 'recreation_ground', 'cemetery']);

/** Football etc. on grass; bowls greens and small hard courts (MUGAs) get no white lines. */
export function isGrassPitch(a) {
  const sport = a.sport;
  if (sport === 'bowls' || sport === 'basketball' || sport === 'tennis' || sport === 'skateboard' || sport === 'multi') return false;
  return a.area === undefined || a.area > 1000 || sport === 'soccer' || sport === 'rugby_union' || sport === 'rugby_league';
}

/** Light/dark bands left by a cylinder mower, running along the area's longest side. */
function mowingStripes(ctx, a, { minX, minZ, s }) {
  const ring = a.rings[0];
  let best = 0, ang = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const dx = ring[i + 1][0] - ring[i][0], dz = ring[i + 1][1] - ring[i][1], l = Math.hypot(dx, dz);
    if (l > best) { best = l; ang = Math.atan2(dz, dx); }
  }
  let cx = 0, cz = 0, r = 0;
  for (const [x, z] of ring) { cx += x; cz += z; }
  cx /= ring.length; cz /= ring.length;
  for (const [x, z] of ring) r = Math.max(r, Math.hypot(x - cx, z - cz));
  ctx.save();
  ctx.clip('evenodd');
  ctx.translate((cx - minX) * s, (cz - minZ) * s);
  ctx.rotate(ang);
  const band = (a.kind === 'pitch' ? 5 : 1.6) * s;
  const R = r * s;
  for (let y = -R, k = 0; y < R; y += band, k++) {
    // faint: real stripes are sheen from bent blades, strongest on the pitches
    const pitch = a.kind === 'pitch';
    ctx.fillStyle = k % 2 ? `rgba(255,255,220,${pitch ? 0.04 : 0.03})` : `rgba(0,20,0,${pitch ? 0.035 : 0.025})`;
    ctx.fillRect(-R, y, 2 * R, band);
  }
  ctx.restore();
}

/** Polyline shifted sideways (positive = left of travel, as in roads.js). */
function offsetLine(pts, off) {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    return [p[0] + (dz / l) * off, p[1] - (dx / l) * off];
  });
}

function paint(features, { minX, minZ, size, pixels, blur, mode }) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = pixels;
  const ctx = canvas.getContext('2d', { willReadFrequently: mode === 'mask' });
  const s = pixels / size;
  const style = (kind) => {
    if (mode === 'color') return GROUND_COLORS[kind] || GROUND_COLORS.base;
    const [g, so, h, len] = SURFACE[kind] || SURFACE.base;
    // grass channel carries grass length in its value (so blades know how tall to be)
    return `rgb(${Math.round(g * (90 + 165 * len))},${Math.round(so * 255)},${Math.round(h * 255)})`;
  };
  ctx.fillStyle = style('base');
  ctx.fillRect(0, 0, pixels, pixels);
  for (const a of features.areas) {
    ctx.fillStyle = style(a.kind);
    ctx.beginPath();
    for (const ring of a.rings) {
      ring.forEach(([x, z], i) => (i ? ctx.lineTo((x - minX) * s, (z - minZ) * s) : ctx.moveTo((x - minX) * s, (z - minZ) * s)));
      ctx.closePath();
    }
    ctx.fill('evenodd');
    if (mode === 'color' && MOWN.has(a.kind)) mowingStripes(ctx, a, { minX, minZ, s });
    if (a.kind === 'pitch' && mode === 'color' && isGrassPitch(a)) {
      ctx.strokeStyle = 'rgba(245,245,235,0.9)';
      ctx.lineWidth = Math.max(1, 0.12 * s);
      ctx.stroke();
    }
  }
  if (mode === 'mask') {
    // Carriageways, pavements and buildings are hard ground: keeps grass blades off them.
    const hardStyle = 'rgb(0,0,255)';
    ctx.strokeStyle = hardStyle;
    ctx.fillStyle = hardStyle;
    ctx.lineCap = ctx.lineJoin = 'round';
    const line = (pts) => {
      ctx.beginPath();
      pts.forEach(([x, z], i) => (i ? ctx.lineTo((x - minX) * s, (z - minZ) * s) : ctx.moveTo((x - minX) * s, (z - minZ) * s)));
      ctx.stroke();
    };
    for (const r of features.roads) {
      const paved = r.kind === 'major' || r.kind === 'minor';
      if (paved && r.verge) {
        // grass verge between kerb and footway: mask the carriageway and each footway, not the verge
        ctx.lineWidth = (r.width + 0.8) * s;
        line(r.points);
        const off = r.width / 2 + 0.3 + r.verge + 1.0;
        ctx.lineWidth = 2.2 * s;
        for (const side of [1, -1]) line(offsetLine(r.points, off * side));
        continue;
      }
      ctx.lineWidth = (r.width + (paved ? 4.4 : 0.5)) * s;
      line(r.points);
    }
    for (const b of features.buildings) {
      ctx.beginPath();
      b.rings[0].forEach(([x, z], i) => (i ? ctx.lineTo((x - minX) * s, (z - minZ) * s) : ctx.moveTo((x - minX) * s, (z - minZ) * s)));
      ctx.closePath();
      ctx.fill();
    }
  }
  if (blur) {
    // soften every edge in a single pass (per-shape filters are very slow)
    const copy = document.createElement('canvas');
    copy.width = copy.height = pixels;
    copy.getContext('2d').drawImage(canvas, 0, 0);
    ctx.filter = `blur(${blur}px)`;
    ctx.drawImage(copy, 0, 0);
    ctx.filter = 'none';
  }
  if (mode === 'color') {
    // Large soft variation so big lawns aren't one flat colour (worn patches, damp areas).
    const small = document.createElement('canvas');
    small.width = small.height = 128;
    const sctx = small.getContext('2d');
    const img = sctx.createImageData(128, 128);
    let seed = 99;
    for (let i = 0; i < img.data.length; i += 4) {
      seed = (seed * 16807) % 2147483647;
      const v = 105 + (seed % 50);
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    sctx.putImageData(img, 0, 0);
    ctx.save();
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = 0.28;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(small, 0, 0, pixels, pixels);
    ctx.restore();
  }
  return canvas;
}

export function buildGround(features, { mapMin, mapSize, textures, anisotropy, terrain = null }) {
  const opts = { minX: mapMin.x, minZ: mapMin.z, size: mapSize };
  const colorCanvas = paint(features, { ...opts, pixels: 4096, blur: 1.2, mode: 'color' });
  const maskCanvas = paint(features, { ...opts, pixels: 2048, blur: 1.5, mode: 'mask' });

  const colorTex = new THREE.CanvasTexture(colorCanvas);
  colorTex.colorSpace = THREE.SRGBColorSpace;
  colorTex.anisotropy = anisotropy;
  const maskTex = new THREE.CanvasTexture(maskCanvas);
  maskTex.anisotropy = anisotropy;

  const grass = textures.get('grass'), forest = textures.get('forest'), hard = textures.get('slabs');
  const mat = new THREE.MeshStandardMaterial({
    map: colorTex,
    normalMap: textures.get('grass', 'nor') || null,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughness: 0.95,
    metalness: 0,
  });
  mat.color.setRGB(...TURF_TINT);
  const uniforms = {
    uMask: { value: maskTex },
    uGrass: { value: grass },
    uForest: { value: forest },
    uHard: { value: hard },
    uGrassN: { value: textures.get('grass', 'nor') },
    uForestN: { value: textures.get('forest', 'nor') },
    uHardN: { value: textures.get('slabs', 'nor') },
    uGrassAvg: { value: textures.average('grass') },
    uForestAvg: { value: textures.average('forest') },
    uHardAvg: { value: textures.average('slabs') },
    uMapSize: { value: mapSize },
    uMapMin: { value: new THREE.Vector2(mapMin.x, mapMin.z) },
    uShapes: { value: terrain ? terrain.uniformArray() : [] },
  };
  // Holes under mounds and dips (terrain patches fill them) are cut into the plane's geometry.
  // They used to be a `discard` in the ground shader, and any discard switches off the Apple
  // GPU's hidden-surface removal for that draw: the ground covers half the screen, so every
  // ground pixel later hidden by grass, hedges or walls was shaded anyway. The shader path is
  // kept only as a fallback for overlapping shapes, which a single shape with holes can't express.
  const shapes = terrain?.shapes || [];
  const overlap = shapes.some((a, i) => shapes.some((b, j) => j > i && Math.hypot(a.x - b.x, a.z - b.z) < a.radius + b.radius));
  const shaped = shapes.length > 0 && overlap;
  const hasTex = !!(grass && forest && hard && mat.normalMap);
  mat.onBeforeCompile = (shader) => {
    if (!hasTex) return;
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uMask, uGrass, uForest, uHard, uGrassN, uForestN, uHardN;
        uniform vec3 uGrassAvg, uForestAvg, uHardAvg;
        uniform float uMapSize;
        uniform vec2 uMapMin;
        ${shaped ? 'uniform vec4 uShapes[8];' : ''}
        vec3 surfW;
        vec2 wuv;
        vec3 gUseW;
        // The woodland-floor and paving layers aren't sampled where their mask weight is small:
        // they stand in at their average colour and a flat normal. Lawns carry ~5% woodland floor
        // (SURFACE.park etc.) and no paving, so most of the map read four textures (colour +
        // normal of each) that added nothing visible. Between 6% and 14% the layer's texture
        // detail fades in, so there's no edge where it starts being sampled. That fade is also why
        // plain texture() is safe inside the branch: where the branch splits a pixel quad (the
        // only place its derivatives could be off) the sample's weight is ~0. (textureGrad
        // would avoid that, but ANGLE/Metal drops anisotropic filtering with it: blurry lawns.)
        float gUse(float w) { return smoothstep(0.06, 0.14, w); }
        float lum(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
        ${TURF_VARIATION}`,
      )
      .replace(
        '#include <map_fragment>',
        `${shaped ? `#ifndef GROUND_PATCH
        {
          // the flat plane is cut away under mounds and dips; terrain patches fill the holes
          vec2 wp = uMapMin + vec2(vMapUv.x, 1.0 - vMapUv.y) * uMapSize;
          for (int i = 0; i < 8; i++) if (uShapes[i].w > 0.5 && distance(wp, uShapes[i].xy) < uShapes[i].z - 0.12) discard; // patch overlaps the cut a little: no seam
        }
        #endif` : ''}
        vec4 base = texture2D(map, vMapUv);
        vec3 m = texture2D(uMask, vMapUv).rgb;
        m.r = clamp(texture2D(uMask, vMapUv).r * 2.5, 0.0, 1.0);
        surfW = m / max(m.r + m.g + m.b, 1e-3);
        wuv = vMapUv * uMapSize;
        // two scales of each texture break up visible tiling
        vec3 g = texture2D(uGrass, wuv / 2.6).rgb * mix(0.75, 1.25, texture2D(uGrass, wuv / 23.0).g / max(uGrassAvg.g, 1e-3) * 0.5);
        vec3 f = uForestAvg, h = uHardAvg;
        gUseW = vec3(1.0, gUse(surfW.g), gUse(surfW.b));
        if (gUseW.g > 0.0) f = mix(f, texture2D(uForest, wuv / 3.2).rgb, gUseW.g);
        if (gUseW.b > 0.0) h = mix(h, texture2D(uHard, wuv / 3.0).rgb, gUseW.b);
        vec3 tinted = base.rgb * (surfW.r * g / uGrassAvg + surfW.g * f / uForestAvg + surfW.b * h / uHardAvg);
        // keep some of the real photo colour for richness
        vec3 photo = (surfW.r * g + surfW.g * f + surfW.b * h) * (lum(base.rgb) / max(lum(surfW.r * uGrassAvg + surfW.g * uForestAvg + surfW.b * uHardAvg), 1e-3));
        diffuseColor.rgb *= mix(tinted, photo, 0.3 - 0.18 * surfW.r);
        // Macro variation on turf, tens of metres across: drier, yellower patches and lusher,
        // bluer hollows, so a big lawn isn't one flat colour from far away or from above.
        // The grass blades use the same field (TURF_VARIATION in grass.js), so they match.
        diffuseColor.rgb *= mix(vec3(1.0), turfVariation(uMapMin + vec2(vMapUv.x, 1.0 - vMapUv.y) * uMapSize), surfW.r);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `const vec3 FLAT_N = vec3(0.5, 0.5, 1.0);
        vec3 nG = texture2D(uGrassN, wuv / 2.6).xyz, nF = FLAT_N, nH = FLAT_N;
        if (gUseW.g > 0.0) nF = mix(nF, texture2D(uForestN, wuv / 3.2).xyz, gUseW.g);
        if (gUseW.b > 0.0) nH = mix(nH, texture2D(uHardN, wuv / 3.0).xyz, gUseW.b);
        vec3 mapN = (nG * surfW.r + nF * surfW.g + nH * surfW.b) * 2.0 - 1.0;
        mapN.xy *= normalScale;
        normal = normalize( tbn * mapN );`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = mix(roughness, 0.9, surfW.b);`,
      );
    patchWet(shader, 'ground', 'uMapMin + vec2(vMapUv.x, 1.0 - vMapUv.y) * uMapSize'); // rain (wetSurface.js)
  };
  mat.customProgramCacheKey = () => `ground-v5-${shaped}-${WET_KEY}`;

  let geo;
  if (shapes.length && !overlap) {
    const plane = new THREE.Shape(), x0 = mapMin.x, y0 = mapMin.z, x1 = x0 + mapSize, y1 = y0 + mapSize;
    plane.moveTo(x0, y0); plane.lineTo(x1, y0); plane.lineTo(x1, y1); plane.lineTo(x0, y1); plane.closePath();
    for (const sh of shapes) {
      // same edge as the old discard (radius − 0.12, so the patch overlaps it); the polygon's
      // vertices sit just outside that circle so its chords don't cut into it
      const n = Math.max(48, Math.ceil(sh.radius * 3)), r = (sh.radius - 0.12) / Math.cos(Math.PI / n);
      const hole = new THREE.Path();
      for (let k = 0; k < n; k++) { const a = (-k / n) * Math.PI * 2; (k ? hole.lineTo : hole.moveTo).call(hole, sh.x + Math.cos(a) * r, -sh.z + Math.sin(a) * r); }
      hole.closePath();
      plane.holes.push(hole);
    }
    geo = new THREE.ShapeGeometry(plane, 1);
    // uvs as on the plane it replaces: (0,0)–(1,1) across the map, v up the shape's y (= −z)
    const p = geo.attributes.position, uv = geo.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) - x0) / mapSize, (p.getY(i) - y0) / mapSize);
    geo.rotateX(-Math.PI / 2);
  } else {
    geo = new THREE.PlaneGeometry(mapSize, mapSize, 1, 1);
    geo.rotateX(-Math.PI / 2);
  }
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'ground';
  mesh.matrixAutoUpdate = false;

  const extra = [];
  const pg = terrain?.patchGeometry(mapMin, mapSize);
  if (pg) {
    const pm = new THREE.MeshStandardMaterial({ map: colorTex, normalMap: mat.normalMap, normalScale: mat.normalScale, roughness: 0.95, metalness: 0 });
    pm.color.setRGB(...TURF_TINT);
    pm.defines = { GROUND_PATCH: '' };
    pm.polygonOffset = true; pm.polygonOffsetFactor = -1; pm.polygonOffsetUnits = -2; // wins over the plane where they overlap
    pm.onBeforeCompile = mat.onBeforeCompile;
    pm.customProgramCacheKey = () => `ground-v5-patch-${shaped}-${WET_KEY}`;
    const patch = new THREE.Mesh(pg, pm);
    patch.receiveShadow = patch.castShadow = true;
    patch.name = 'ground-shapes';
    patch.matrixAutoUpdate = false;
    extra.push(patch);
  }

  // a wide flat skirt just under the map; holes under dips so it doesn't cover them
  const skirt = new THREE.Shape(), S = mapSize * 4;
  skirt.moveTo(-S, -S); skirt.lineTo(S, -S); skirt.lineTo(S, S); skirt.lineTo(-S, S); skirt.closePath();
  for (const sh of terrain?.shapes || []) if (sh.height < 0) skirt.holes.push(new THREE.Path().absarc(sh.x, -sh.z, sh.radius - 0.05, 0, Math.PI * 2, true));
  const outer = new THREE.ShapeGeometry(skirt, 24);
  outer.rotateX(-Math.PI / 2);
  outer.translate(0, -0.08, 0);
  const surround = new THREE.Mesh(outer, new THREE.MeshStandardMaterial({ color: new THREE.Color('#5a7a37').multiply(new THREE.Color(...TURF_TINT)), roughness: 1 }));
  surround.receiveShadow = true;
  surround.name = 'surround';

  // CPU copies for grass placement / colour sampling
  const maskData = maskCanvas.getContext('2d').getImageData(0, 0, maskCanvas.width, maskCanvas.height);
  const small = document.createElement('canvas');
  small.width = small.height = 1024;
  small.getContext('2d').drawImage(colorCanvas, 0, 0, 1024, 1024);
  const colorData = small.getContext('2d').getImageData(0, 0, 1024, 1024);

  return {
    meshes: [mesh, ...extra, surround],
    /** Samples the surface at world (x, z): { grass (0–1 length or 0), soil, hard, color [r,g,b] 0–255 }. */
    sample(x, z) {
      const u = (x - mapMin.x) / mapSize, v = (z - mapMin.z) / mapSize;
      if (u < 0 || v < 0 || u >= 1 || v >= 1) return null;
      const mi = (Math.floor(v * maskData.height) * maskData.width + Math.floor(u * maskData.width)) * 4;
      const ci = (Math.floor(v * 1024) * 1024 + Math.floor(u * 1024)) * 4;
      return {
        grass: maskData.data[mi] / 255,
        soil: maskData.data[mi + 1] / 255,
        hard: maskData.data[mi + 2] / 255,
        color: [colorData.data[ci], colorData.data[ci + 1], colorData.data[ci + 2]],
      };
    },
  };
}
