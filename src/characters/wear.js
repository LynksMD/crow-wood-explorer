import * as THREE from 'three';
import { cleanEquipped, itemById } from '../game/cosmetics.js';

/**
 * Cosmetic items on a character (the list of ids is the Profile's `equipped`, see
 * src/game/cosmetics.js). Every item is modelled around a unit head: a sphere of radius 1 at
 * the origin, front towards -z, so one set of shapes fits all the character styles; head()
 * finds where the head is and how big it is.
 */

const mat = (color, roughness = 0.7, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const M = {
  green: mat('#2f7d3a'), greenDark: mat('#1f5a29'), white: mat('#f2f2ea'), red: mat('#c8322d'),
  tan: mat('#c9a66b', 0.85), band: mat('#6b4a2a'), gold: mat('#e6b422', 0.3, 0.85), gem: mat('#4fb3ff', 0.15, 0.1),
  black: mat('#141418', 0.35), lens: mat('#0d1016', 0.15, 0.4), feather: mat('#18181f', 0.4, 0.1), ribbon: mat('#2457c5'),
};

function mesh(geo, material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.scale.set(sx, sy, sz);
  m.castShadow = true;
  return m;
}

const dome = (r, cut = 0.08) => new THREE.SphereGeometry(r, 22, 10, 0, Math.PI * 2, 0, Math.acos(cut));

const BUILD = {
  cap(g) {
    g.add(mesh(dome(1.1, 0.12), M.green));
    g.add(mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.06, 20, 1, false, 0, Math.PI), M.greenDark, 0, 0.18, -0.82, 0.12, Math.PI / 2, 0, 1, 1, 1.15));
    g.add(mesh(new THREE.SphereGeometry(0.1, 8, 6), M.greenDark, 0, 1.1, 0));
  },
  beanie(g) {
    g.add(mesh(dome(1.12, 0.1), M.red, 0, 0.02, 0, 0, 0, 0, 1, 1.12, 1));
    g.add(mesh(new THREE.TorusGeometry(1.08, 0.16, 8, 24), M.white, 0, 0.18, 0, Math.PI / 2));
    g.add(mesh(new THREE.SphereGeometry(0.3, 12, 8), M.white, 0, 1.38, 0));
  },
  bucket(g) {
    g.add(mesh(new THREE.CylinderGeometry(0.85, 1.08, 0.75, 22, 1, true), M.tan, 0, 0.62, 0));
    g.add(mesh(new THREE.CircleGeometry(0.85, 22), M.tan, 0, 0.995, 0, -Math.PI / 2));
    g.add(mesh(new THREE.CylinderGeometry(1.08, 1.55, 0.22, 26, 1, true), M.tan, 0, 0.16, 0));
    g.add(mesh(new THREE.TorusGeometry(1.06, 0.07, 6, 26), M.band, 0, 0.32, 0, Math.PI / 2));
  },
  headband(g) {
    g.add(mesh(new THREE.TorusGeometry(1.0, 0.13, 8, 28), M.white, 0, 0.36, 0, Math.PI / 2 - 0.1));
    g.add(mesh(new THREE.TorusGeometry(1.01, 0.05, 6, 28), M.red, 0, 0.36, 0, Math.PI / 2 - 0.1));
  },
  crown(g) {
    g.add(mesh(new THREE.CylinderGeometry(0.82, 0.78, 0.42, 20, 1, true), M.gold, 0, 0.86, 0));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      g.add(mesh(new THREE.ConeGeometry(0.16, 0.42, 6), M.gold, Math.sin(a) * 0.8, 1.27, Math.cos(a) * 0.8));
      g.add(mesh(new THREE.SphereGeometry(0.08, 8, 6), M.gem, Math.sin(a) * 0.84, 0.86, Math.cos(a) * 0.84));
    }
  },
  feather(g) {
    const f = mesh(new THREE.SphereGeometry(0.5, 10, 8), M.feather, 0.62, 1.15, 0.25, 0, 0, -0.55, 0.16, 1.25, 0.05);
    g.add(f);
    g.add(mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.5, 5), M.white, 0.42, 0.72, 0.25, 0, 0, -0.55));
  },
  shades(g) {
    for (const s of [-1, 1]) {
      g.add(mesh(new THREE.BoxGeometry(0.5, 0.3, 0.06), M.lens, s * 0.36, 0.12, -1.02));
      g.add(mesh(new THREE.BoxGeometry(0.06, 0.07, 0.95), M.black, s * 0.66, 0.2, -0.55));
    }
    g.add(mesh(new THREE.BoxGeometry(0.3, 0.07, 0.06), M.black, 0, 0.22, -1.03));
  },
  specs(g) {
    for (const s of [-1, 1]) {
      g.add(mesh(new THREE.TorusGeometry(0.24, 0.035, 6, 18), M.gold, s * 0.36, 0.12, -1.02));
      g.add(mesh(new THREE.BoxGeometry(0.04, 0.04, 0.95), M.gold, s * 0.62, 0.15, -0.55));
    }
    g.add(mesh(new THREE.TorusGeometry(0.1, 0.03, 5, 10, Math.PI), M.gold, 0, 0.16, -1.04));
  },
  scarf(g) {
    g.add(mesh(new THREE.TorusGeometry(0.72, 0.24, 8, 22), M.green, 0, -1.28, 0, Math.PI / 2));
    g.add(mesh(new THREE.TorusGeometry(0.72, 0.245, 4, 22, Math.PI * 2), M.white, 0, -1.28, 0, Math.PI / 2, 0, 0, 1, 1, 0.35));
    g.add(mesh(new THREE.BoxGeometry(0.34, 1.1, 0.12), M.green, 0.38, -1.85, -0.72, -0.12, 0, 0.08));
    g.add(mesh(new THREE.BoxGeometry(0.35, 0.12, 0.13), M.white, 0.42, -2.25, -0.77, -0.12, 0, 0.08));
  },
  medal(g) {
    for (const s of [-1, 1]) g.add(mesh(new THREE.BoxGeometry(0.12, 1.35, 0.04), M.ribbon, s * 0.28, -1.6, -0.82, -0.32, 0, s * -0.32));
    g.add(mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.07, 18), M.gold, 0, -2.25, -1.05, Math.PI / 2 - 0.25));
  },
};

const protos = new Map();
function proto(id) {
  if (!protos.has(id)) {
    const g = new THREE.Group();
    g.name = `wear:${id}`;
    BUILD[id]?.(g);
    protos.set(id, g);
  }
  return protos.get(id);
}

const _m = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _q = new THREE.Quaternion();

/**
 * Where the head is: { parent, matrix } puts the unit head in `parent`'s space.
 * Rigged models: the `head` bone. Cartoon and photo-head styles: their body group.
 * Standees (a flat photo card): the top of the card.
 */
function head(character) {
  const def = character.def, s = (def.height || 1.75) / 1.75;
  if (character.rig) {
    let bone = null;
    character.rig.object.traverse((o) => { if (!bone && o.isBone && /^head$/i.test(o.name)) bone = o; });
    if (!bone) character.rig.object.traverse((o) => { if (!bone && o.isBone && /head/i.test(o.name)) bone = o; });
    if (bone) {
      // the unit head, upright and facing the character's front, expressed in the bone's space
      character.object.updateMatrixWorld(true);
      const root = character.object.matrixWorld;
      bone.getWorldPosition(_p);
      _m.copy(root).invert();
      _p.applyMatrix4(_m); // bone position in character space
      _p.y += 0.11 * s;
      const r = 0.13 * s;
      _m.compose(_p, _q.identity(), _s.set(r, r * 1.1, r));
      _m.premultiply(root); // → world
      _inv.copy(bone.matrixWorld).invert();
      return { parent: bone, matrix: _inv.multiply(_m).clone() };
    }
  }
  if (character.body && character.def.style !== 'standee') {
    const photo = !!character.face;
    // body space is already scaled by s
    const m = photo
      ? new THREE.Matrix4().compose(_p.set(0, 1.78, 0), _q.identity(), _s.set(0.3, 0.3, 0.3))
      : new THREE.Matrix4().compose(_p.set(0, 1.725, 0), _q.identity(), _s.set(0.155, 0.19, 0.165));
    const curls = character.def.look?.hair?.style === 'curly' ? 1.18 : 1;
    if (!photo && curls !== 1) m.multiply(new THREE.Matrix4().makeScale(curls, curls, curls));
    return { parent: character.body, matrix: m };
  }
  const r = 0.14 * s;
  return { parent: character.visual, matrix: new THREE.Matrix4().compose(_p.set(0, (def.height || 1.75) - r, 0), _q.identity(), _s.set(r, r, r)) };
}

function attached(character, group) {
  for (let o = group; o; o = o.parent) if (o === character.object) return true;
  return false;
}

/** Dress `character` in the items `ids` (cheap to call every frame: it only rebuilds on change). */
export function wear(character, ids) {
  if (!character) return;
  const list = cleanEquipped(ids);
  const key = list.join(',');
  const w = character.userWear;
  if (w && w.key === key && (!w.group || attached(character, w.group))) return;
  w?.group?.removeFromParent();
  character.userWear = { key, group: null };
  if (!list.length) return;
  const at = head(character);
  const group = new THREE.Group();
  group.name = 'wear';
  group.matrixAutoUpdate = false;
  group.matrix.copy(at.matrix);
  for (const id of list) if (itemById(id)) group.add(proto(id).clone());
  at.parent.add(group);
  group.updateMatrixWorld(true);
  character.userWear.group = group;
}
