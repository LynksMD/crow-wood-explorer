import * as THREE from 'three';

/**
 * Facade shader for every building wall. Windows, doors, shopfronts and garage doors are
 * drawn procedurally in the fragment shader from per-wall attributes, so each wall gets a
 * sensible number of window bays for its length without any extra geometry.
 *
 * Attributes (per vertex, constant across a wall):
 *   aWallA = (wall length m, number of bays, door bay or -1, random seed)
 *   aWallB = (material, style, floors, flags)
 *     material: 0 brick, 1 render, 2 timber
 *     style:    0 house, 1 garage, 2 shop, 3 civic, 4 industrial, 5 church, 6 shed
 *     flags:    1 = upper floor rendered, 2 = no openings, 4 = street-facing wall
 * uv = (metres along wall, metres above ground)
 */
export const STYLE = { house: 0, garage: 1, shop: 2, civic: 3, industrial: 4, church: 5, shed: 6, derelict: 7 };
export const MAT = { brick: 0, render: 1, timber: 2 };

export function createWallMaterial(textures) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: textures.get('brick'),
    normalMap: textures.get('brick', 'nor'),
    roughness: 0.9,
    metalness: 0,
  });
  const uniforms = {
    tBrick: { value: textures.get('brick') }, tBrickN: { value: textures.get('brick', 'nor') },
    tRender: { value: textures.get('render') }, tRenderN: { value: textures.get('render', 'nor') },
    tWood: { value: textures.get('wood') }, tWoodN: { value: textures.get('wood', 'nor') },
    uRenderAvg: { value: textures.average('render') },
  };
  const ok = Object.values(uniforms).every((u) => u.value);
  mat.onBeforeCompile = (shader) => {
    if (!ok) return;
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aWallA; attribute vec4 aWallB;
        varying vec4 vA; varying vec4 vB; varying vec2 vW;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        vA = aWallA; vB = aWallB; vW = uv;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_pars_fragment>', `#include <color_pars_fragment>
        ${FACADE_GLSL}`)
      .replace('#include <map_fragment>', `
        Facade F = facade();
        diffuseColor.rgb = F.color;`)
      .replace('#include <color_fragment>', '')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = F.rough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = F.metal;')
      .replace('#include <normal_fragment_maps>', `
        vec3 mapN = F.nrm * 2.0 - 1.0;
        mapN.xy *= normalScale * (1.0 - F.flatN);
        normal = normalize( tbn * mapN );
        if (F.room.z >= 0.0) {
          // each pane sits very slightly off true, so neighbouring panes reflect differently
          float pane = fh(floor(F.room.x * 1.7) + F.room.w * 131.0 + floor(F.room.y * 1.3) * 7.0);
          normal = normalize(normal + (tbn[0] * (pane - 0.5) + tbn[1] * (fh(pane * 17.0) - 0.5)) * 0.06);
        }
        if (F.room.z > 0.0) {
          // the view ray in the wall's frame (tbn: along the wall, up, out), then the room it sees
          vec3 vd = normalize(-vViewPosition);
          vec3 dt = vec3(dot(vd, normalize(tbn[0])), dot(vd, normalize(tbn[1])), dot(vd, normalize(tbn[2])));
          float fres = 0.04 + 0.96 * pow(1.0 - clamp(-dt.z, 0.0, 1.0), 5.0);
          totalEmissiveRadiance += roomRadiance(F, dt) * F.room.z * (1.0 - fres);
        }`)
      // Glass reflects the sky at full strength: the scene's environment light is turned down
      // to act as ambient fill (Atmosphere.js), which left the panes dull.
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        if (F.room.z >= 0.0) {
          // At street level a window mirrors the houses and hedges across the road, not open
          // sky: reflections below ~15° are mostly occluded (a dark brick-and-foliage tone),
          // only steeper ones show the sky (upper windows seen from below).
          vec3 rw = inverseTransformDirection(reflect(-geometryViewDir, normal), viewMatrix);
          float open = smoothstep(0.05, 0.32, rw.y);
          reflectedLight.indirectSpecular = reflectedLight.indirectSpecular * mix(0.18, 1.5, open)
            + vec3(0.05, 0.045, 0.04) * (1.0 - open) * (0.04 + 0.96 * pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 5.0));
        }`);
  };
  mat.customProgramCacheKey = () => 'facade-v8';
  return mat;
}

const FACADE_GLSL = /* glsl */ `
uniform sampler2D tBrick, tBrickN, tRender, tRenderN, tWood, tWoodN;
uniform vec3 uRenderAvg;
varying vec4 vA; varying vec4 vB; varying vec2 vW;
// room: window glass only — (x across the bay from its centre m, height in the storey m,
//   how much of the room shows through 0–1, room seed); room.z < 0 = not window glass.
// roomDim: (bay width, storey height, room depth) in metres.
struct Facade { vec3 color; float rough; float metal; float flatN; vec3 nrm; vec4 room; vec3 roomDim; };

float fh(float n){ return fract(sin(n * 12.9898) * 43758.5453); }
float box(vec2 p, vec2 lo, vec2 hi){ return step(lo.x, p.x) * step(p.x, hi.x) * step(lo.y, p.y) * step(p.y, hi.y); }

Facade facade() {
  float u = vW.x, h = vW.y;
  // per-wall values are constant across each wall but interpolation adds tiny errors:
  // round the integer ones so comparisons and hashes are stable (otherwise windows sparkle)
  vec4 B = floor(vB + 0.5);
  float len = vA.x, bays = max(floor(vA.y + 0.5), 1.0), doorBay = floor(vA.z + 0.5), seed = floor(vA.w + 0.5);
  float doorPeriod = 0.0; // terraces: a front door every doorPeriod bays (encoded as doorBay + 100 * period)
  if (doorBay >= 100.0) { doorPeriod = floor(doorBay / 100.0); doorBay -= doorPeriod * 100.0; }
  float matId = B.x, style = B.y, floors = B.z, flags = B.w;
  bool upperRender = mod(flags, 2.0) > 0.5;
  bool noWin = mod(floor(flags / 2.0), 2.0) > 0.5;
  bool front = mod(floor(flags / 4.0), 2.0) > 0.5;

  // floor heights by building type
  float g0 = style == 2.0 ? 3.3 : style == 3.0 ? 3.4 : 2.7;   // ground floor height
  float fH = style == 3.0 ? 3.3 : 2.7;                          // upper floors
  float fi = h < g0 ? 0.0 : 1.0 + floor((h - g0) / fH);
  float ly = h < g0 ? h : mod(h - g0, fH);
  float fTop = fi < 0.5 ? g0 : fH;

  // ---- wall surface ----
  vec3 tint = vColor.rgb;
  vec3 col; vec3 nrm; float rough = 0.92;
  bool useRender = matId > 0.5 && matId < 1.5 || (upperRender && h > g0 + 0.12);
  if (matId > 1.5) {
    vec2 tuv = vec2(u, h) / 1.6;
    col = texture2D(tWood, tuv.yx).rgb * tint; nrm = texture2D(tWoodN, tuv.yx).xyz; rough = 0.85;
  } else if (useRender) {
    vec2 tuv = vec2(u, h) / 2.2;
    vec3 rt = texture2D(tRender, tuv).rgb / max(uRenderAvg, vec3(0.05));
    vec3 rtint = upperRender && matId < 0.5 ? vec3(0.86, 0.84, 0.78) : tint;
    col = mix(vec3(1.0), rt, 0.55) * rtint; nrm = texture2D(tRenderN, tuv).xyz; rough = 0.95;
  } else {
    vec2 tuv = vec2(u, h) / 1.25;
    col = texture2D(tBrick, tuv).rgb * tint; nrm = texture2D(tBrickN, tuv).xyz;
    if (h < 0.32) col *= 0.72; // engineering-brick plinth / damp course
  }
  // weathering: darker near the ground, slight streaks
  col *= mix(0.84, 1.0, smoothstep(0.0, 0.7, h));
  col *= 0.95 + 0.08 * fh(floor(u * 0.7) + seed);
  if (style == 7.0) {
    // fire-damaged: smoke-blackened from the eaves down in uneven tongues, grime at the foot
    float n = fh(floor(u * 1.7) + seed) * 0.6 + fh(floor(u * 0.45) + seed * 3.0) * 0.4;
    col *= mix(1.0, 0.2, smoothstep(2.7 - n * 2.3, 3.0, h) * (0.55 + 0.45 * n));
    col *= mix(0.65, 1.0, smoothstep(0.0, 0.6, h));
  }

  Facade F = Facade(col, rough, 0.0, 0.0, nrm, vec4(0.0, 0.0, -1.0, 0.0), vec3(1.0));
  if (noWin || fi >= floors) return F;

  float bayW = len / bays;
  float bay = floor(u / bayW);
  float lx = (fract(u / bayW) - 0.5) * bayW;
  vec2 p = vec2(lx, ly);
  float r1 = fh(bay * 7.13 + fi * 3.71 + seed * 11.0);
  float r2 = fh(bay * 1.91 + fi * 9.17 + seed * 5.0);
  float bseed = fh(seed * 3.3);

  // frame colour: mostly white uPVC, some brown or anthracite
  vec3 frameCol = bseed < 0.72 ? vec3(0.93, 0.93, 0.91) : bseed < 0.88 ? vec3(0.22, 0.15, 0.10) : vec3(0.17, 0.18, 0.19);

  bool isDoor = front && fi < 0.5 && doorBay > -0.5 && (doorPeriod > 0.5 ? mod(bay - doorBay, doorPeriod) < 0.5 : abs(bay - doorBay) < 0.5);

  // ---- garage / industrial doors ----
  if ((style == 1.0 && front) || (style == 4.0 && isDoor)) {
    float dw = style == 1.0 ? min(1.2, bayW * 0.5 - 0.15) : min(2.2, bayW * 0.5 - 0.3);
    float dh = style == 1.0 ? 2.05 : 4.2;
    if (abs(lx) < dw && h < dh) {
      float rib = style == 1.0 ? smoothstep(0.0, 0.03, abs(fract(h / 0.25) - 0.5) - 0.42) : smoothstep(0.0, 0.02, abs(fract(h / 0.09) - 0.5) - 0.4);
      vec3 dc = style == 1.0 ? (r1 < 0.5 ? vec3(0.9, 0.9, 0.88) : r1 < 0.75 ? vec3(0.55, 0.57, 0.58) : vec3(0.25, 0.3, 0.36)) : vec3(0.6, 0.62, 0.63);
      F.color = dc * (0.85 + 0.15 * (1.0 - rib));
      F.rough = 0.45; F.metal = style == 1.0 ? 0.2 : 0.5; F.flatN = 0.9;
      if (abs(lx) > dw - 0.06 || h > dh - 0.06) F.color = frameCol * 0.9;
      return F;
    }
  }
  if (style == 1.0 || style == 6.0) return F;

  // ---- shopfronts ----
  if (style == 2.0 && front && fi < 0.5) {
    float sw = bayW * 0.5 - 0.18;
    if (ly > 2.75 && ly < 3.25 && abs(lx) < bayW * 0.5 - 0.02) { F.color = vec3(0.1, 0.11, 0.12); F.rough = 0.4; F.flatN = 1.0; return F; } // fascia board
    if (abs(lx) < sw && ly < 2.7) {
      if (ly < 0.45) { F.color = vec3(0.16, 0.17, 0.18); F.rough = 0.3; F.flatN = 1.0; return F; } // stall riser
      float mull = step(abs(fract((lx + sw) / 1.1) - 0.5), 0.03) + step(abs(ly - 2.25), 0.03) + step(sw - 0.05, abs(lx)) + step(ly, 0.5) + step(2.65, ly);
      bool door = isDoor && abs(lx) < 0.55 && ly < 2.25;
      vec3 inside = mix(vec3(0.18, 0.17, 0.15), vec3(0.55, 0.5, 0.42), smoothstep(0.4, 2.2, ly) * (0.4 + 0.6 * r2));
      F.color = mull > 0.5 ? vec3(0.2, 0.21, 0.22) : (door ? inside * 0.7 : inside);
      F.rough = mull > 0.5 ? 0.4 : 0.06; F.metal = mull > 0.5 ? 0.3 : 0.35; F.flatN = 1.0;
      return F;
    }
  }

  // ---- front door ----
  if (isDoor && style != 4.0) {
    float dw = style == 3.0 ? 0.95 : 0.5, dh = style == 3.0 ? 2.3 : 2.05;
    if (style == 5.0) { dw = 0.8; dh = 2.9; }
    vec2 q = p;
    bool arch = style == 5.0 && q.y > dh - dw && length(vec2(q.x, q.y - (dh - dw))) > dw;
    if (abs(q.x) < dw + 0.07 && q.y < dh + 0.07 && !arch) {
      vec3 doorCols[7] = vec3[7](vec3(0.92), vec3(0.08, 0.08, 0.09), vec3(0.30, 0.05, 0.05), vec3(0.08, 0.13, 0.28), vec3(0.1, 0.24, 0.16), vec3(0.32, 0.33, 0.35), vec3(0.42, 0.27, 0.15));
      // most council-house doors are white uPVC; a few painted composite ones
      float dr = fh(seed * 17.0);
      vec3 dc = dr < 0.62 ? doorCols[0] : doorCols[1 + int(floor((dr - 0.62) / 0.38 * 5.99))];
      if (style == 3.0 || style == 2.0) dc = vec3(0.25, 0.26, 0.27);
      bool edge = abs(q.x) > dw || q.y > dh;
      bool glass = (style == 3.0 && abs(q.x) > 0.04) || (abs(q.x) < dw - 0.13 && q.y > dh * 0.62 && q.y < dh - 0.12);
      F.color = edge ? frameCol : glass ? vec3(0.12, 0.14, 0.16) : dc;
      F.rough = glass ? 0.08 : 0.35; F.metal = glass ? 0.3 : 0.05; F.flatN = 1.0;
      if (!edge && !glass && abs(q.x - (dw - 0.12)) < 0.03 && abs(q.y - 1.0) < 0.06) { F.color = vec3(0.75, 0.65, 0.35); F.metal = 0.9; F.rough = 0.25; }
      return F;
    }
  }

  // ---- windows ----
  float hw, s0, s1;
  if (style == 3.0) { hw = bayW * 0.5 - 0.3; s0 = 0.85; s1 = fTop - 0.55; }
  else if (style == 4.0) { hw = bayW * 0.35; s0 = 2.4; s1 = 3.1; }
  else if (style == 5.0) { hw = 0.38; s0 = 1.4; s1 = 5.2; }
  else { hw = min(bayW * 0.31, 0.85); s0 = fi < 0.5 ? 0.9 : 0.85; s1 = fi < 0.5 ? 2.15 : 2.05; }
  // vary: small windows on side/back walls, some blank bays
  bool blank = front ? r1 < 0.04 : r1 < 0.42;
  if (!front && r2 < 0.3 && style == 0.0) { hw *= 0.55; s0 = s1 - 0.75; }
  if (blank || hw < 0.25 || (isDoor && abs(lx) < 1.0)) return F;

  bool inWin = abs(lx) < hw && ly > s0 && ly < s1;
  if (style == 7.0) {
    // derelict / fire-damaged: soot plumes licking up the wall above each opening,
    // and the windows either boarded with weathered ply or burnt-out black holes
    float plume = (1.0 - smoothstep(0.0, hw + 0.5 + (ly - s1) * 0.35, abs(lx))) * step(s0, ly) * (1.0 - smoothstep(s1, s1 + 1.6, ly));
    float burnt = step(0.45, fh(bay * 5.3 + seed));
    F.color *= 1.0 - 0.8 * plume * burnt * (0.7 + 0.3 * fh(floor(ly * 6.0) + floor(lx * 5.0) * 3.0));
    if (inWin) {
      if (burnt > 0.5) { F.color = vec3(0.025, 0.022, 0.02); F.rough = 0.95; F.metal = 0.0; F.flatN = 1.0; return F; }
      float plank = floor((ly - s0) / 0.3);
      F.color = vec3(0.52, 0.45, 0.34) * (0.75 + 0.25 * fh(plank + bay * 9.0)) * (abs(fract((ly - s0) / 0.3) - 0.5) > 0.46 ? 0.5 : 1.0);
      F.rough = 0.9; F.metal = 0.0; F.flatN = 0.8;
      return F;
    }
    return F;
  }
  bool churchArch = style == 5.0 && ly > s1 - hw && length(vec2(lx, ly - (s1 - hw))) > hw;
  if (inWin && !churchArch) {
    float f = 0.065;
    float transom = s0 + (s1 - s0) * 0.7;
    bool bar = abs(ly - transom) < 0.03 || (hw > 0.5 && abs(lx) < 0.03) || (style == 3.0 && abs(fract(lx / 0.9 + 0.5) - 0.5) * 0.9 < 0.03);
    if (style == 5.0) bar = abs(fract(ly / 0.45) - 0.5) < 0.04 || abs(lx) < 0.025;
    bool frame = abs(lx) > hw - f || ly < s0 + f || ly > s1 - f || bar;
    if (frame) { F.color = style == 5.0 ? vec3(0.18) : frameCol; F.rough = 0.4; F.flatN = 1.0; return F; }
    // glass with whatever is behind it: net curtains, drawn curtains, dark rooms
    // The pane itself is near-black: what you see is the sky reflected in it (stronger at a
    // glancing angle) plus the room behind it (interior mapping, added in roomRadiance below).
    vec3 glass = vec3(0.012, 0.014, 0.016);
    float wr = fh(bay * 3.1 + fi * 17.0 + seed * 7.0);
    float see = 1.0;
    if (style == 0.0) {
      if (wr < 0.35) { glass = mix(glass, vec3(0.62, 0.62, 0.6), 0.55); see = 0.22; }  // net curtain
      else if (wr < 0.6 && abs(lx) > hw * 0.45) {                                   // curtains at the sides
        vec3 cc[4] = vec3[4](vec3(0.45, 0.38, 0.3), vec3(0.3, 0.32, 0.42), vec3(0.55, 0.5, 0.42), vec3(0.42, 0.2, 0.2));
        glass = cc[int(floor(fh(wr * 31.0) * 3.99))] * 0.45; see = 0.0;
      } else if (wr < 0.7 && ly > s1 - (s1 - s0) * 0.3) { glass = vec3(0.5, 0.48, 0.44) * 0.5; see = 0.0; } // blind
    }
    if (style == 5.0) { glass = mix(vec3(0.15, 0.2, 0.3), vec3(0.35, 0.25, 0.15), fh(floor(ly / 0.45) + floor(lx * 4.0))); see = 0.0; }
    F.color = glass; F.rough = see > 0.5 ? 0.03 : 0.3; F.metal = 0.0; F.flatN = 1.0;
    F.room = vec4(lx, ly, see, wr); F.roomDim = vec3(bayW, fTop, style == 3.0 ? 6.0 : 3.8);
    return F;
  }
  // sill below and soldier-course lintel above (brick houses)
  if (abs(lx) < hw + 0.07 && ly > s0 - 0.08 && ly <= s0 && style != 5.0) { F.color = vec3(0.72, 0.7, 0.66); F.rough = 0.7; F.flatN = 0.7; return F; }
  if (!useRender && matId < 0.5 && abs(lx) < hw + 0.1 && ly >= s1 && ly < s1 + 0.16 && style != 5.0) F.color *= 0.82;
  return F;
}

// Interior mapping: the room behind a window, traced as a box (side walls, floor, ceiling and
// back wall) from where the view ray crosses the pane, so it shifts with parallax as you walk
// past. dt = view ray in the wall's frame (x along the wall, y up, z out of the wall).
// Daylit rooms are far dimmer than the street outside; light falls off away from the window.
vec3 roomRadiance(Facade F, vec3 dt) {
  // A room is wider than its window (3.4–4.6 m) and the window sits off-centre in it, so at an
  // angle you look across the room, not straight into a side wall.
  float W = max(F.roomDim.x * 1.4, 3.4 + 1.2 * fh(F.room.w * 7.0)), H = F.roomDim.y, D = F.roomDim.z, seed = F.room.w;
  float off = (fh(seed * 11.0) - 0.5) * (W - F.roomDim.x) * 0.8;
  vec3 p0 = vec3(F.room.x + W * 0.5 + off, F.room.y, 0.0);
  dt.z = min(dt.z, -1e-3);
  float tx = dt.x > 0.0 ? (W - p0.x) / max(dt.x, 1e-4) : -p0.x / min(dt.x, -1e-4);
  float ty = dt.y > 0.0 ? (H - p0.y) / max(dt.y, 1e-4) : -p0.y / min(dt.y, -1e-4);
  float tz = D / -dt.z;
  float t = min(tz, min(tx, ty));
  vec3 hp = p0 + dt * t;               // hit point, z from 0 (window) to -D (back wall)
  float depth = clamp(-hp.z / D, 0.0, 1.0);
  vec3 wallCols[5] = vec3[5](vec3(0.78, 0.72, 0.6), vec3(0.62, 0.66, 0.68), vec3(0.72, 0.62, 0.52), vec3(0.6, 0.64, 0.52), vec3(0.8, 0.78, 0.74));
  vec3 wall = wallCols[int(floor(fh(seed * 13.0) * 4.99))];
  vec3 c;
  if (t == ty && dt.y < 0.0) {        // floor: carpet or boards
    c = fh(seed * 5.0) < 0.6 ? vec3(0.32, 0.27, 0.22) : vec3(0.45, 0.33, 0.22);
    c *= 0.85 + 0.15 * fh(floor(hp.x * 3.0) + floor(hp.z * 3.0) * 7.0);
  } else if (t == ty) {               // ceiling, with a light fitting
    c = vec3(0.86, 0.85, 0.82) * 0.8;
    c *= 1.0 - 0.6 * step(length(vec2(hp.x - W * 0.5, hp.z + D * 0.5)), 0.12);
  } else if (t == tz) {               // back wall: a door, a picture, furniture against it
    c = wall;
    float doorX = W * (0.15 + 0.6 * fh(seed * 3.0));
    if (abs(hp.x - doorX) < 0.42 && hp.y < 2.0) c = fh(seed * 9.0) < 0.5 ? vec3(0.85, 0.84, 0.8) : vec3(0.36, 0.25, 0.16);
    else if (hp.y < 0.85 && fh(seed * 21.0) < 0.65) c = vec3(0.16, 0.14, 0.13) * (1.2 + fh(seed * 2.0)); // sofa / sideboard
    else if (abs(hp.y - 1.6) < 0.25 && abs(hp.x - (W - doorX)) < 0.3 && fh(seed * 41.0) < 0.5) c = vec3(0.2, 0.25, 0.3);  // picture
  } else {                             // side walls
    c = wall * 0.9;
    if (hp.y < 0.9 && depth > 0.35 && fh(seed * 27.0 + step(W * 0.5, hp.x)) < 0.4) c = vec3(0.3, 0.24, 0.18); // cupboard / bed
  }
  // daylight from the window: bright near it, dim at the back, the floor by the sill brightest
  float lightAmt = mix(0.17, 0.045, smoothstep(0.0, 1.0, depth));
  if (t == ty && dt.y < 0.0) lightAmt *= 1.0 + 1.5 * (1.0 - smoothstep(0.0, 0.5, depth));
  // a few rooms have the lights on
  if (fh(seed * 57.0) < 0.12) { lightAmt += 0.08; c *= vec3(1.1, 0.98, 0.8); }
  return c * lightAmt;
}
`;
