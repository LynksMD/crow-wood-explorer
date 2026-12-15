import * as THREE from 'three';
import { GROUND_COLORS } from './palette.js';
import { patchWet, WET_KEY } from './wetSurface.js';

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
    ctx.fillStyle = k % 2 ? 'rgba(255,255,220,0.07)' : 'rgba(0,20,0,0.06)';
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
  const shaped = !!terrain?.shapes.length;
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
        float lum(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }`,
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
        vec3 f = texture2D(uForest, wuv / 3.2).rgb;
        vec3 h = texture2D(uHard, wuv / 3.0).rgb;
        vec3 tinted = base.rgb * (surfW.r * g / uGrassAvg + surfW.g * f / uForestAvg + surfW.b * h / uHardAvg);
        // keep some of the real photo colour for richness
        vec3 photo = (surfW.r * g + surfW.g * f + surfW.b * h) * (lum(base.rgb) / max(lum(surfW.r * uGrassAvg + surfW.g * uForestAvg + surfW.b * uHardAvg), 1e-3));
        diffuseColor.rgb *= mix(tinted, photo, 0.3 - 0.18 * surfW.r);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `vec3 mapN = (texture2D(uGrassN, wuv / 2.6).xyz * surfW.r + texture2D(uForestN, wuv / 3.2).xyz * surfW.g + texture2D(uHardN, wuv / 3.0).xyz * surfW.b) * 2.0 - 1.0;
        mapN.xy *= normalScale;
        normal = normalize( tbn * mapN );`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = mix(roughness, 0.9, surfW.b);`,
      );
    patchWet(shader, 'ground', 'uMapMin + vec2(vMapUv.x, 1.0 - vMapUv.y) * uMapSize'); // rain (wetSurface.js)
  };
  mat.customProgramCacheKey = () => `ground-v3-${shaped}-${WET_KEY}`;

  const geo = new THREE.PlaneGeometry(mapSize, mapSize, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'ground';
  mesh.matrixAutoUpdate = false;

  const extra = [];
  const pg = terrain?.patchGeometry(mapMin, mapSize);
  if (pg) {
    const pm = new THREE.MeshStandardMaterial({ map: colorTex, normalMap: mat.normalMap, normalScale: mat.normalScale, roughness: 0.95, metalness: 0 });
    pm.defines = { GROUND_PATCH: '' };
    pm.polygonOffset = true; pm.polygonOffsetFactor = -1; pm.polygonOffsetUnits = -2; // wins over the plane where they overlap
    pm.onBeforeCompile = mat.onBeforeCompile;
    pm.customProgramCacheKey = () => `ground-v3-patch-${shaped}-${WET_KEY}`;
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
  const surround = new THREE.Mesh(outer, new THREE.MeshStandardMaterial({ color: '#5a7a37', roughness: 1 }));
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
