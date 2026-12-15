import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Hand-made models for the park's landmark props (made in Blender: tools/blender/build_models.py,
 * exported to public/models/<name>.glb).
 *
 * Each model is one mesh with one material whose maps were baked in Blender: base colour (paint,
 * wear, dirt), ORM (ambient occlusion, roughness, metalness) and a normal map, all on the model's
 * own UV atlas. In the game every placement of a model is an instance: all the benches are one
 * InstancedMesh, all the gate piers another, and so on, so a model costs one draw call (plus one
 * for shadows) however many times it's used. Callers record placements with place() while the
 * world is built; World.build() then turns them into meshes with buildMeshes().
 *
 * Collision comes from the model too: objects named COL_box_* become wall segments (a thin
 * box becomes its centre line) and COL_cyl_* become circles, up to the shape's top. A
 * "climb" custom property marks a box the player can vault.
 *
 * Every user has a procedural fallback: if a file is missing or fails to load, the game
 * builds the old version, so a model can be removed or swapped without touching code.
 */
export const MODEL_NAMES = ['youth_shelter', 'skate_quarter', 'cage_goal', 'gate_pier', 'park_bench', 'swing_gate_leaf',
  'cage_rail', 'cage_post', 'cage_post_tall', 'litter_bin', 'court_sign'];

const UP = new THREE.Vector3(0, 1, 0);

class Model {
  constructor(name, scene) {
    this.name = name;
    this.meta = {};
    this.parts = []; // { geometry (in the model's own frame), material }
    this.colliders = [];
    this.instances = [];
    scene.updateMatrixWorld(true);
    const rootNode = scene.getObjectByName(name) || scene;
    try { this.meta = JSON.parse(rootNode.userData?.crow || '{}'); } catch { /* keep defaults */ }
    const toRoot = new THREE.Matrix4().copy(rootNode.matrixWorld).invert();
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3(), eul = new THREE.Euler();
    scene.traverse((o) => {
      if (!o.isMesh) return;
      m.multiplyMatrices(toRoot, o.matrixWorld);
      const nodeName = o.name.startsWith('COL_') ? o.name : o.parent?.name?.startsWith('COL_') ? o.parent.name : '';
      if (nodeName) {
        m.decompose(pos, quat, scl);
        eul.setFromQuaternion(quat, 'YXZ');
        const climb = !!(o.userData?.climb || o.parent?.userData?.climb);
        if (nodeName.startsWith('COL_cyl')) this.colliders.push({ type: 'circle', x: pos.x, z: pos.z, r: Math.max(scl.x, scl.z) / 2, h: pos.y + scl.y / 2 });
        else this.colliders.push({ type: 'box', x: pos.x, z: pos.z, w: scl.x, d: scl.z, rot: eul.y, h: pos.y + scl.y / 2, y0: Math.max(0, pos.y - scl.y / 2), climb });
        return;
      }
      const geometry = o.geometry.clone();
      geometry.applyMatrix4(m);
      geometry.computeBoundingSphere();
      this.parts.push({ geometry, material: o.material });
    });
    this.triangles = this.parts.reduce((n, p) => n + (p.geometry.index ? p.geometry.index.count : p.geometry.attributes.position.count) / 3, 0);
  }

  /** Transform for a placement at (x, z) turned by rot (three.js rotation.y: local +x maps to (cos, -sin)), scaled per axis. */
  matrix(x = 0, z = 0, rot = 0, { sx = 1, sy = 1, sz = 1, y = 0 } = {}) {
    return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(UP, rot), new THREE.Vector3(sx, sy, sz));
  }

  /** Record a placement; drawn as one instance of this model once the world is built. */
  place(x, z, rot = 0, opts = {}) {
    this.instances.push(this.matrix(x, z, rot, opts));
  }

  /** A stand-alone copy for something that moves (e.g. a gate leaf). Shares geometry and material. */
  mesh({ sx = 1, sy = 1, sz = 1 } = {}) {
    const g = new THREE.Group();
    for (const p of this.parts) {
      const mesh = new THREE.Mesh(p.geometry, p.material);
      mesh.scale.set(sx, sy, sz);
      mesh.castShadow = mesh.receiveShadow = true;
      g.add(mesh);
    }
    return g;
  }

  /** Add the model's collision shapes to the world at (x, z, rot) with the same scale as place(). */
  addColliders(collision, x, z, rot = 0, { sx = 1, sy = 1, sz = 1 } = {}) {
    const c = Math.cos(rot), s = Math.sin(rot);
    const W = (lx, lz) => [x + lx * sx * c + lz * sz * s, z - lx * sx * s + lz * sz * c];
    for (const k of this.colliders) {
      if (k.type === 'circle') {
        const [cx, cz] = W(k.x, k.z);
        collision.addCircle(cx, cz, k.r * Math.max(sx, sz), k.h * sy);
        continue;
      }
      const kc = Math.cos(k.rot), ks = Math.sin(k.rot);
      const L = (u, v) => W(k.x + u * kc + v * ks, k.z - u * ks + v * kc); // box-local (u along w, v along d)
      const opts = { h: k.h * sy, vault: k.climb };
      if (k.y0 > 0.05) opts.y0 = k.y0 * sy;
      const w = k.w / 2, d = k.d / 2;
      if (Math.min(k.w * sx, k.d * sz) < 0.3) {
        // thin: one segment along its long axis
        const [ax, az] = k.w * sx >= k.d * sz ? L(-w, 0) : L(0, -d);
        const [bx, bz] = k.w * sx >= k.d * sz ? L(w, 0) : L(0, d);
        collision.addSegment(ax, az, bx, bz, opts);
      } else {
        const q = [L(-w, -d), L(w, -d), L(w, d), L(-w, d)];
        for (let i = 0; i < 4; i++) collision.addSegment(...q[i], ...q[(i + 1) % 4], opts);
      }
    }
  }
}

/** The loaded models by name. Empty until load() resolves; callers fall back when get() is null. */
export const models = {
  byName: new Map(),
  failed: [],
  /** Loads every model once; later calls share the same promise (main.js starts it at page load). */
  load(base = import.meta.env?.BASE_URL ?? '/') {
    this.loading ||= this.loadAll(base);
    return this.loading;
  },
  async loadAll(base) {
    // ?nomodels: use the built-in versions (for comparing looks and performance)
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('nomodels')) return this;
    const loader = new GLTFLoader();
    await Promise.all(MODEL_NAMES.map(async (name) => {
      try {
        const gltf = await loader.loadAsync(`${base}models/${name}.glb`);
        this.byName.set(name, new Model(name, gltf.scene));
      } catch (err) {
        this.failed.push(name);
        console.warn(`[models] ${name}.glb not loaded, using the built-in version:`, err?.message || err);
      }
    }));
    return this;
  },
  get(name) {
    return this.byName.get(name) || null;
  },
  /** Sharper textures at grazing angles (the ramps and paths are mostly seen that way). */
  setAnisotropy(a) {
    for (const m of this.byName.values()) {
      for (const p of m.parts) {
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) {
          const t = p.material[key];
          if (t && t.anisotropy !== a) { t.anisotropy = a; t.needsUpdate = true; }
        }
      }
    }
  },
  /** One InstancedMesh per model part for every placement recorded with place(). */
  buildMeshes() {
    const out = [];
    for (const m of this.byName.values()) {
      if (!m.instances.length) continue;
      for (const p of m.parts) {
        const mesh = new THREE.InstancedMesh(p.geometry, p.material, m.instances.length);
        m.instances.forEach((mat, i) => mesh.setMatrixAt(i, mat));
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.computeBoundingSphere();
        mesh.name = `model-${m.name}`;
        out.push(mesh);
      }
      m.instances = []; // placements belong to this world
    }
    return out;
  },
  stats() {
    return [...this.byName.values()].map((m) => ({ name: m.name, triangles: m.triangles, colliders: m.colliders.length, instances: m.instances.length }));
  },
};
