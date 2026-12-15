#!/usr/bin/env node
// Checks a built character model against the game's contract (see docs/characters.md).
//
//   npm run check-character -- <id> [<id> ...]     (no ids: every public/characters/<id>/model.glb)
//   node scripts/check-character.mjs <id> --json    machine-readable report
//
// Pure node, no dependencies: parses the GLB container and its JSON chunk, and reads the
// position / joint / weight accessors from the binary chunk. Exits 1 if any check fails.
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'public', 'characters');
const REQUIRED_CLIPS = ['Idle', 'Walk', 'Run', 'Jump', 'Climb', 'Kick'];
const OPTIONAL_CLIPS = ['Wave', 'Sit', 'Hang', 'Slide', 'Skate', 'Push', 'Crouch'];
const MAX_TRIS = 15000;
const MAX_BYTES = 3 * 1024 * 1024;

function parseGlb(buf) {
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB file (bad magic)');
  if (buf.readUInt32LE(4) !== 2) throw new Error(`unsupported glTF container version ${buf.readUInt32LE(4)}`);
  let off = 12, json = null, bin = null;
  while (off < buf.length) {
    const len = buf.readUInt32LE(off), type = buf.readUInt32LE(off + 4);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8'));
    else if (type === 0x004e4942) bin = data;
    off += 8 + len;
  }
  if (!json) throw new Error('GLB has no JSON chunk');
  return { json, bin };
}

const COMPONENTS = { 5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] };
const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

/** Accessor as an array of tuples (normalised integers are scaled to 0..1). */
function readAccessor(gltf, bin, index) {
  const acc = gltf.accessors[index];
  const view = gltf.bufferViews[acc.bufferView];
  const [Type, bytes] = COMPONENTS[acc.componentType];
  const n = SIZES[acc.type];
  const stride = view.byteStride || n * bytes;
  const base = (view.byteOffset || 0) + (acc.byteOffset || 0);
  const max = { 5121: 255, 5123: 65535, 5125: 4294967295 }[acc.componentType];
  const out = [];
  for (let i = 0; i < acc.count; i++) {
    const arr = new Type(bin.buffer.slice(bin.byteOffset + base + i * stride, bin.byteOffset + base + i * stride + n * bytes));
    const t = Array.from(arr);
    out.push(acc.normalized && max ? t.map((v) => v / max) : t);
  }
  return out;
}

function nodeMatrix(node) {
  // only TRS is used by the Blender exporter; compose to a 4x4 (column-major)
  if (node.matrix) return node.matrix;
  const [x, y, z, w] = node.rotation || [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale || [1, 1, 1];
  const [tx, ty, tz] = node.translation || [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}
const mul = (a, b) => {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
const apply = (m, [x, y, z]) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];

export function checkCharacter(id) {
  const path = join(DIR, id, 'model.glb');
  const errors = [], warnings = [], info = { id, path };
  if (!existsSync(path)) return { ...info, ok: false, errors: [`missing ${path} (build it: npm run characters -- ${id})`], warnings };
  const bytes = statSync(path).size;
  info.bytes = bytes;
  const { json: gltf, bin } = parseGlb(readFileSync(path));

  // world matrices of every node
  const parent = {};
  (gltf.nodes || []).forEach((n, i) => (n.children || []).forEach((c) => (parent[c] = i)));
  const world = (i) => (parent[i] === undefined ? nodeMatrix(gltf.nodes[i]) : mul(world(parent[i]), nodeMatrix(gltf.nodes[i])));

  // metadata on the root node
  const scene = gltf.scenes[gltf.scene || 0];
  const roots = scene.nodes.map((i) => gltf.nodes[i]);
  const metaNode = roots.find((n) => n.extras?.crow) || gltf.nodes.find((n) => n.extras?.crow);
  let meta = metaNode?.extras?.crow;
  if (typeof meta === 'string') {
    warnings.push('crow extras is a JSON string, expected an object');
    try { meta = JSON.parse(meta); } catch { meta = null; }
  }
  if (!meta) errors.push('no crow metadata in the root node extras');
  else {
    if (meta.kind !== 'character') errors.push(`crow.kind is ${JSON.stringify(meta.kind)}, expected "character"`);
    if (meta.id && meta.id !== id) warnings.push(`crow.id is "${meta.id}" but the folder is "${id}"`);
    if (!(meta.height > 0)) errors.push('crow.height missing');
    for (const c of ['Walk', 'Run']) if (!(meta.clips?.[c]?.speed > 0)) errors.push(`crow.clips.${c}.speed missing`);
  }
  info.meta = meta;

  // animations
  const clips = (gltf.animations || []).map((a) => {
    let dur = 0;
    for (const s of a.samplers) dur = Math.max(dur, gltf.accessors[s.input].max?.[0] || 0);
    return { name: a.name, channels: a.channels.length, duration: +dur.toFixed(3) };
  });
  info.clips = clips;
  const names = new Set(clips.map((c) => c.name));
  for (const c of REQUIRED_CLIPS) if (!names.has(c)) errors.push(`missing clip ${c}`);
  for (const c of OPTIONAL_CLIPS) if (!names.has(c)) warnings.push(`no ${c} clip (optional)`);

  // skins / meshes / triangles / bounds
  const skins = gltf.skins || [];
  info.skins = skins.length;
  if (skins.length !== 1) errors.push(`expected exactly one skin, found ${skins.length}`);
  info.bones = skins[0] ? skins[0].joints.map((j) => gltf.nodes[j].name) : [];
  let tris = 0;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let footSum = 0, footN = 0;
  const footJoints = new Set(skins[0] ? skins[0].joints.map((j, k) => (/^foot/i.test(gltf.nodes[j].name) ? k : -1)).filter((k) => k >= 0) : []);
  const attrs = new Set();
  gltf.nodes.forEach((node, ni) => {
    if (node.mesh === undefined) return;
    // skinned meshes are drawn in their skeleton's space: the exporter bakes positions in the
    // armature's bind space, so use the parent's world matrix (the node's own is ignored)
    const m = node.skin !== undefined ? (parent[ni] !== undefined ? world(parent[ni]) : nodeMatrix({})) : world(ni);
    for (const prim of gltf.meshes[node.mesh].primitives) {
      Object.keys(prim.attributes).forEach((a) => attrs.add(a));
      const mode = prim.mode ?? 4;
      if (mode !== 4) warnings.push(`primitive mode ${mode} (not triangles)`);
      tris += prim.indices !== undefined ? gltf.accessors[prim.indices].count / 3 : gltf.accessors[prim.attributes.POSITION].count / 3;
      if (!bin) continue;
      const pos = readAccessor(gltf, bin, prim.attributes.POSITION).map((p) => apply(m, p));
      for (const p of pos) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
      if (prim.attributes.JOINTS_0 !== undefined && footJoints.size) {
        const J = readAccessor(gltf, bin, prim.attributes.JOINTS_0), Wt = readAccessor(gltf, bin, prim.attributes.WEIGHTS_0);
        pos.forEach((p, i) => { if (J[i].some((j, k) => footJoints.has(j) && Wt[i][k] > 0.5)) { footSum += p[2]; footN++; } });
      }
    }
  });
  info.triangles = tris;
  info.attributes = [...attrs].sort();
  info.bounds = { min: min.map((v) => +v.toFixed(3)), max: max.map((v) => +v.toFixed(3)), size: max.map((v, k) => +(v - min[k]).toFixed(3)) };
  if (tris >= MAX_TRIS) errors.push(`${tris} triangles (limit ${MAX_TRIS})`);
  if (bytes >= MAX_BYTES) errors.push(`${(bytes / 1048576).toFixed(2)} MB (limit 3 MB)`);
  if (Math.abs(min[1]) > 0.02) errors.push(`feet are at y = ${min[1].toFixed(3)}, expected 0`);
  if (meta?.height > 0) {
    const h = max[1] - min[1];
    if (Math.abs(h - meta.height) / meta.height > 0.03) errors.push(`model is ${h.toFixed(3)} m tall but crow.height is ${meta.height}`);
  }
  // facing: the shoes stick out in front of the ankles, so foot-skinned vertices sit at -Z
  if (footN) {
    info.footMeanZ = +(footSum / footN).toFixed(3);
    if (info.footMeanZ >= 0) errors.push(`faces +Z (feet point to z = ${info.footMeanZ}); the game expects -Z`);
  } else warnings.push('could not find foot bones to verify the facing');
  if (!attrs.has('COLOR_0')) warnings.push('no vertex colours (COLOR_0)');
  info.materials = (gltf.materials || []).map((m) => m.name);
  return { ...info, ok: errors.length === 0, errors, warnings };
}

// ------------------------------------------------------------------ CLI
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  let ids = args.filter((a) => !a.startsWith('--'));
  if (!ids.length) ids = existsSync(DIR) ? readdirSync(DIR).filter((d) => existsSync(join(DIR, d, 'model.glb'))) : [];
  if (!ids.length) {
    console.error('no character models found in public/characters/*/model.glb');
    process.exit(1);
  }
  let bad = 0;
  const reports = ids.map((id) => {
    let r;
    try { r = checkCharacter(id); } catch (e) { r = { id, ok: false, errors: [e.message], warnings: [] }; }
    if (!r.ok) bad++;
    return r;
  });
  if (asJson) console.log(JSON.stringify(reports, null, 2));
  else for (const r of reports) {
    console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.id}`);
    if (r.triangles !== undefined) {
      const s = r.bounds.size;
      console.log(`     ${r.triangles} triangles, ${(r.bytes / 1024).toFixed(0)} KB, ${r.skins} skin, ${r.bones.length} bones, materials: ${r.materials.join(', ')}`);
      console.log(`     size ${s[0]} x ${s[1]} x ${s[2]} m (crow.height ${r.meta?.height}), feet y ${r.bounds.min[1]}, foot z ${r.footMeanZ} (front is -Z)`);
      console.log(`     clips: ${r.clips.map((c) => `${c.name} ${c.duration}s`).join(', ')}`);
    }
    for (const e of r.errors) console.log(`     error: ${e}`);
    for (const w of r.warnings) console.log(`     warning: ${w}`);
  }
  process.exit(bad ? 1 : 0);
}
