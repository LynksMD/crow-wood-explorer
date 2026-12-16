import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { realPeople, SURF } from './realism.js';

/**
 * A modelled cartoon person (style "cartoon" in characters.json): the same simple capsule
 * body as the "head" style, but with a real 3D head instead of a photo disc. The head has
 * hair, eyes, brows, nose, mouth, ears and optional glasses. Everything is drawn from the
 * character's "look":
 *
 *   look: {
 *     skin, eyes,                          colours
 *     hair:    { color, style: "curly" | "short", volume },
 *     glasses: { color } | null,
 *     beard:   { color } | null           a short, trimmed full beard and moustache
 *     outfit:  { top: "blazer" | "shirt", jacket, shirt, tie, badge, trousers, shoes }
 *   }
 *
 * The model faces -z (the same way Npc and Player turn the body).
 */

const STD = (color, roughness = 0.8, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...extra });

/** Tiny deterministic random so the curls are the same every load. */
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function box(w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

function ball(r, mat, x, y, z, sx = 1, sy = 1, sz = 1, seg = 12) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, seg, Math.max(6, seg * 0.75)), mat);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  return m;
}

/** A mop of curls: lumpy balls scattered over the top, sides and back of the head, plus a curly fringe. */
function curlyHair(head, color, volume = 1) {
  const { cx, cy, cz, rx, ry, rz } = head;
  const base = new THREE.Color(color);
  const shades = [base.clone().multiplyScalar(0.78), base.clone(), base.clone().lerp(new THREE.Color('#a0714a'), 0.25)];
  const rand = rng(7);
  const geos = [];
  const add = (dir, lift, r) => {
    const g = new THREE.IcosahedronGeometry(r, 1);
    const side = dir.y < 0.45 ? 0.9 : 1; // cut shorter at the sides than on top
    const px = cx + dir.x * (rx + lift) * side, py = cy + dir.y * (ry + lift * 1.25), pz = cz + dir.z * (rz + lift);
    g.translate(px, py, pz);
    const col = shades[Math.floor(rand() * shades.length)];
    const n = g.attributes.position.count, c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    geos.push(g);
  };
  // where hair grows on a unit sphere round the head (front is -z)
  const grows = (d) => {
    if (d.y < -0.45) return false; // nothing under the jaw
    if (d.z < -0.25 && d.y < 0.5) return false; // keep the face clear below the hairline
    if (d.z < 0.15 && d.y < 0.05 && Math.abs(d.x) > 0.6) return d.y > -0.1; // short at the ears
    return true;
  };
  // two layers of a Fibonacci sphere: a close layer for cover, a looser outer layer for volume on top
  const layers = [[220, 0.022, 0.04], [130, 0.06 * volume, 0.045]];
  for (const [n, lift, r] of layers) {
    for (let i = 0; i < n; i++) {
      const y = 1 - (2 * (i + 0.5)) / n, rad = Math.sqrt(1 - y * y), t = i * 2.39996323;
      const d = new THREE.Vector3(Math.cos(t) * rad, y, Math.sin(t) * rad);
      if (!grows(d)) continue;
      if (lift > 0.04 && d.y < 0.3) continue; // the big volume sits on top
      add(d, lift + (rand() - 0.5) * 0.02, r * (0.85 + rand() * 0.35));
    }
  }
  // curly fringe falling over the forehead
  for (let k = 0; k < 9; k++) {
    const a = -0.75 + (1.5 * k) / 8, d = new THREE.Vector3(Math.sin(a) * 0.62, 0.5 + Math.abs(a) * 0.1, -Math.cos(a) * 0.78).normalize();
    add(d, 0.015 + rand() * 0.012, 0.038 + rand() * 0.01);
  }
  const mesh = new THREE.Mesh(mergeGeometries(geos), realPeople(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), SURF.hair));
  // a solid cap under the curls so no scalp shows between them
  const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14, 0, Math.PI * 2, 0, 1.25), STD(base.clone().multiplyScalar(0.7), 0.95));
  cap.scale.set(rx + 0.02, ry + 0.02, rz + 0.02);
  cap.position.set(cx, cy + 0.01, cz);
  const g = new THREE.Group();
  g.add(mesh, cap);
  return g;
}

function shortHair(head, color) {
  const { cx, cy, cz, rx, ry, rz } = head;
  const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14, 0, Math.PI * 2, 0, 1.3), realPeople(STD(color, 0.9), SURF.hair));
  cap.scale.set(rx + 0.015, ry + 0.015, rz + 0.015);
  cap.position.set(cx, cy + 0.01, cz);
  return cap;
}

/** Thick rectangular frames: a rim round each lens, a bridge and arms back to the ears. */
function glasses(head, color) {
  const { cx, cy, rx, rz } = head;
  const mat = STD(color, 0.35, { metalness: 0.1 });
  const g = new THREE.Group();
  const y = cy + 0.015, z = -rz - 0.018, w = 0.088, h = 0.062, t = 0.015;
  for (const s of [-1, 1]) {
    const x = s * 0.06;
    g.add(box(w, t * 1.3, t, mat, x, y + h / 2, z)); // heavier top rim
    g.add(box(w, t * 0.9, t, mat, x, y - h / 2, z));
    g.add(box(t, h, t, mat, x - w / 2, y, z));
    g.add(box(t, h, t, mat, x + w / 2, y, z));
    g.add(box(rx - 0.1, t, t, mat, s * (0.104 + (rx - 0.104) / 2), y + h / 2 - 0.006, z)); // hinge out to the side of the head
    g.add(box(t * 0.8, t * 0.9, rz + 0.01, mat, s * (rx - 0.004), y + h / 2 - 0.006, z / 2 + 0.008));
  }
  g.add(box(0.034, t * 0.9, t, mat, 0, y + h / 2 - 0.012, z));
  // faint lenses
  const lens = new THREE.MeshStandardMaterial({ color: '#dfe9ee', roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.18, depthWrite: false });
  for (const s of [-1, 1]) {
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(w - t, h - t), lens);
    pane.position.set(s * 0.06, y, z + 0.002);
    pane.rotation.y = Math.PI;
    pane.castShadow = false;
    g.add(pane);
  }
  g.position.x = cx;
  return g;
}

/** Returns { body, legs, arms } in the same layout as the "head" style (unit height 1.75). */
export function buildCartoon(look = {}, fallbackColor = '#3a86c8') {
  const o = look.outfit || {};
  const skin = realPeople(STD(look.skin || '#efc8ad', 0.65), SURF.skin);
  const jacket = realPeople(STD(o.jacket || o.shirt || fallbackColor, 0.85), SURF.cloth);
  const shirt = realPeople(STD(o.shirt || '#ffffff', 0.75), SURF.cloth);
  const trousers = realPeople(STD(o.trousers || '#2f3b52', 0.9), SURF.cloth);
  const shoes = STD(o.shoes || '#1b1b1d', 0.45);
  const blazer = o.top === 'blazer';
  const body = new THREE.Group();

  // torso: a slim capsule (the blazer, or the shirt if there's no jacket)
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.23, 0.44, 4, 12), blazer ? jacket : shirt);
  torso.scale.set(0.9, 1, 0.78);
  torso.position.y = 1.08;
  body.add(torso);
  const front = -0.18; // torso front surface, chest height
  if (blazer) {
    // shirt "V" between the lapels, collar points, tie with knot and a small crest, lapels, buttons, badge
    const v = new THREE.Shape();
    v.moveTo(-0.085, 0); v.lineTo(0.085, 0); v.lineTo(0, -0.27); v.closePath();
    const vee = new THREE.Mesh(new THREE.ShapeGeometry(v), shirt);
    vee.position.set(0, 1.45, front - 0.004);
    vee.rotation.set(-0.12, Math.PI, 0);
    body.add(vee);
    for (const s of [-1, 1]) {
      const collar = box(0.055, 0.035, 0.02, shirt, s * 0.04, 1.44, front + 0.02);
      collar.rotation.z = s * 0.5;
      body.add(collar);
      const lapel = box(0.03, 0.3, 0.018, STD(new THREE.Color(o.jacket).multiplyScalar(0.75), 0.8), s * 0.046, 1.3, front - 0.01);
      lapel.rotation.z = -s * 0.3;
      body.add(lapel);
    }
    if (o.tie) {
      const tie = STD(o.tie, 0.6);
      body.add(box(0.05, 0.045, 0.02, tie, 0, 1.415, front - 0.014));
      const blade = box(0.046, 0.22, 0.012, tie, 0, 1.28, front - 0.012);
      blade.rotation.x = -0.08;
      body.add(blade);
      body.add(ball(0.012, STD('#e9e4da', 0.5), 0, 1.33, front - 0.024, 1, 1, 0.4, 8)); // crest on the tie
    }
    for (const y of [1.03, 0.93]) body.add(ball(0.011, STD('#0f1220', 0.4), 0, y, front - 0.005, 1, 1, 0.5, 8));
    if (o.badge) {
      body.add(box(0.05, 0.058, 0.01, STD(o.badge, 0.5), -0.1, 1.3, front + 0.012));
      body.add(box(0.034, 0.04, 0.012, STD('#d9b44a', 0.4, { metalness: 0.3 }), -0.1, 1.302, front + 0.008));
    }
  }

  // legs (hinged at the hip) with shoes
  const legGeo = new THREE.CapsuleGeometry(0.082, 0.62, 4, 10);
  legGeo.translate(0, -0.38, 0);
  const legs = [-0.1, 0.1].map((x) => {
    const leg = new THREE.Mesh(legGeo, trousers);
    leg.position.set(x, 0.8, 0);
    const shoe = box(0.11, 0.075, 0.24, shoes, 0, -0.765, -0.045);
    leg.add(shoe);
    leg.add(ball(0.055, shoes, 0, -0.765, -0.15, 1, 0.68, 0.8, 10)); // rounded toe
    return leg;
  });
  // arms (hinged at the shoulder): sleeve, a shirt cuff, a hand
  const armGeo = new THREE.CapsuleGeometry(0.064, 0.48, 4, 10);
  armGeo.translate(0, -0.28, 0);
  const arms = [-0.29, 0.29].map((x) => {
    const arm = new THREE.Mesh(armGeo, blazer ? jacket : shirt);
    arm.position.set(x, 1.38, 0);
    if (blazer) {
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 10), shirt);
      cuff.position.y = -0.565;
      arm.add(cuff);
    }
    arm.add(ball(0.05, skin, 0, -0.62, 0, 0.85, 1.1, 0.9, 10));
    return arm;
  });
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.064, 0.16, 10), skin);
  neck.position.y = 1.47;
  body.add(neck, ...legs, ...arms);

  // head: a long, narrow egg
  const head = { cx: 0, cy: 1.72, cz: 0, rx: 0.145, ry: 0.19, rz: 0.158 };
  body.add(ball(1, skin, head.cx, head.cy, head.cz, head.rx, head.ry, head.rz, 24));
  for (const s of [-1, 1]) body.add(ball(0.034, skin, s * (head.rx + 0.004), head.cy - 0.005, 0.005, 0.45, 1, 0.8, 10)); // ears
  // eyes: white, coloured iris, pupil, and a straight brow above each
  const eyeY = head.cy + 0.012, eyeZ = -head.rz + 0.016;
  for (const s of [-1, 1]) {
    const x = s * 0.056;
    body.add(ball(0.024, STD('#f6f4ef', 0.4), x, eyeY, eyeZ, 1, 0.9, 0.5, 12));
    body.add(ball(0.014, STD(look.eyes || '#6d8796', 0.35), x, eyeY - 0.002, eyeZ - 0.01, 1, 1, 0.4, 10));
    body.add(ball(0.0075, STD('#1c1c1e', 0.3), x, eyeY - 0.002, eyeZ - 0.0145, 1, 1, 0.4, 8));
    const brow = box(0.058, 0.011, 0.012, STD(look.brows || look.hair?.color || '#4a2f1e', 0.9), x, eyeY + 0.062, -head.rz + 0.005);
    brow.rotation.z = s * -0.06;
    body.add(brow);
  }
  body.add(ball(0.021, skin, 0, head.cy - 0.03, -head.rz - 0.006, 0.75, 1.45, 0.9, 10)); // nose
  body.add(box(0.05, 0.009, 0.01, STD(look.lips || '#b8706a', 0.6), 0, head.cy - 0.083, -head.rz + 0.022)); // mouth

  const hair = look.hair || {};
  if (hair.style === 'curly') body.add(curlyHair(head, hair.color || '#5a3a24', hair.volume ?? 1));
  else if (hair.color) body.add(shortHair(head, hair.color));
  if (look.glasses) body.add(glasses(head, look.glasses.color || '#2a2a2e'));
  if (look.beard) {
    // short and trimmed: round the jaw and chin, under the mouth, with a moustache above it
    const bm = STD(look.beard.color || hair.color || '#2a2320', 0.95);
    body.add(ball(1, bm, 0, head.cy - 0.135, 0.004, head.rx * 1.035, 0.085, head.rz * 0.97, 20));
    const tache = box(0.075, 0.016, 0.014, bm, 0, head.cy - 0.066, -head.rz + 0.016);
    tache.rotation.x = -0.25;
    body.add(tache);
  }

  body.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.renderOrder = 10; } });
  return { body, legs, arms };
}
