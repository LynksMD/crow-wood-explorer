import * as THREE from 'three';
import { loadImage, standeeTexture, faceTexture, placeholderStandee, placeholderFace } from './textures.js';
import { buildCartoon } from './cartoon.js';
import { loadCharacterModel } from './model.js';

/**
 * A character's visual. Two styles, chosen per character in characters.json:
 *
 *  - "standee": the whole photo is a cardboard cut-out that always turns to face
 *               the camera (best with a full-body photo, ideally a transparent PNG).
 *  - "head":    the photo is cropped into a round face on top of a simple 3D body
 *               (best with a head-and-shoulders photo / selfie).
 *  - "cartoon": no photo; a modelled 3D person built from the character's "look"
 *               (hair, glasses, skin, eyes, outfit), see cartoon.js. Dropping a photo
 *               on a cartoon character shows it as a "head" style instead.
 *
 * On top of any style, "model": "<id>/model.glb" uses a rigged, animated model made in
 * Blender (tools/blender/build_characters.py, see docs/characters.md). The style is then
 * only the fallback for when the model can't be loaded.
 *
 * Every character exposes the same API, so the player and NPCs don't care which style is used:
 *   character.object      THREE.Object3D to add to the scene
 *   character.update(dt, { speed, camera, facing, airborne?, vaulting?, pose?, vy? })   pose: 'Sit' | 'Hang' | … (models only)
 *   character.setPhoto(src)   swap the photo at runtime (used by drag-and-drop)
 *   character.trigger(name)   one-off action ('Kick', 'Punch', 'Wave', 'Use')
 */
export class Character {
  constructor(def) {
    this.def = { style: 'standee', height: 1.75, color: '#e4572e', ...def };
    this.object = new THREE.Group();
    this.object.name = `character:${this.def.id}`;
    this.visual = new THREE.Group();
    this.object.add(this.visual);
    this.phase = 0;
    this.addShadowBlob();
  }

  static async create(def) {
    const c = new Character(def);
    if (c.def.model) {
      try {
        c.model = await loadCharacterModel(c.def.model);
      } catch (err) {
        console.warn(`[characters] ${c.def.id}: couldn't load ${c.def.model}, using the "${c.def.style}" style instead.`, err);
      }
    }
    await c.setPhoto(c.def.photo);
    return c;
  }

  /**
   * One-off animation over the walk cycle (Kick, Wave, Use). Models play the clip; the simple
   * styles move an arm (Wave, Use) or the whole cut-out (a little hop), so every style shows it.
   */
  trigger(name) {
    if (this.rig) return this.rig.trigger(name);
    this.shot = { name, t: 0, dur: SHOT_TIME[name] || 0.6 };
  }

  addShadowBlob() {
    const tex = new THREE.CanvasTexture((() => {
      const cv = document.createElement('canvas');
      cv.width = cv.height = 64;
      const g = cv.getContext('2d').createRadialGradient(32, 32, 2, 32, 32, 32);
      g.addColorStop(0, 'rgba(0,0,0,0.45)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      const ctx = cv.getContext('2d');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
      return cv;
    })());
    const blob = new THREE.Mesh(
      new THREE.PlaneGeometry(1.2, 1.2).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
    );
    blob.position.y = 0.03;
    blob.renderOrder = 9;
    this.object.add(blob);
  }

  /**
   * Fades the whole character (the follow camera does this when it's pulled in very close, so you
   * never see inside the model). Below 1 the meshes swap to see-through copies of their materials,
   * made once; at 1 they go back to the originals, so normally nothing about the materials changes.
   */
  setOpacity(o) {
    o = Math.round(THREE.MathUtils.clamp(o, 0, 1) * 20) / 20;
    if (o === (this.opacity ?? 1)) return;
    this.opacity = o;
    if (o < 1 && !this.fade) {
      this.fade = [];
      this.visual.traverse((m) => {
        if (!m.isMesh) return;
        const orig = m.material;
        const faded = (Array.isArray(orig) ? orig : [orig]).map((mat) => {
          const f = mat.clone();
          f.transparent = true;
          f.depthWrite = false;
          f.userData.baseOpacity = mat.opacity;
          return f;
        });
        this.fade.push({ mesh: m, orig, faded: Array.isArray(orig) ? faded : faded[0] });
      });
    }
    this.visual.visible = o > 0.02;
    for (const f of this.fade || []) {
      f.mesh.material = o < 1 ? f.faded : f.orig;
      if (o < 1) for (const mat of Array.isArray(f.faded) ? f.faded : [f.faded]) mat.opacity = mat.userData.baseOpacity * o;
    }
  }

  async setPhoto(src) {
    const img = await loadImage(src);
    for (const f of this.fade || []) for (const mat of Array.isArray(f.faded) ? f.faded : [f.faded]) mat.dispose();
    this.fade = null;
    this.opacity = 1;
    this.visual.visible = true;
    this.visual.clear();
    this.rig?.dispose();
    this.card = this.body = this.face = this.rig = null;
    if (this.model && !img) this.buildModel();
    else if (this.def.style === 'cartoon' && !img) this.buildCartoon();
    else if (this.def.style === 'head' || this.def.style === 'cartoon') this.buildHead(img);
    else this.buildStandee(img);
  }

  buildStandee(img) {
    const { height } = this.def;
    const t = img ? standeeTexture(img) : placeholderStandee(this.def.name, this.def.color);
    const h = height / (1 - t.bottomPad * 2); // compensate for outline padding
    const w = h * t.aspect;
    const geo = new THREE.PlaneGeometry(w, h);
    geo.translate(0, h / 2 - t.bottomPad * h, 0);
    const mat = new THREE.MeshStandardMaterial({ map: t.texture, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.8 });
    this.card = new THREE.Mesh(geo, mat);
    this.card.castShadow = true;
    this.card.renderOrder = 10;
    this.visual.add(this.card);
    // thin back so the cut-out reads as cardboard from the side
    const back = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: t.texture, alphaTest: 0.5, color: '#c8b89a', side: THREE.BackSide }));
    back.position.z = -0.015;
    this.visual.add(back);
  }

  buildModel() {
    this.rig = this.model.instance(this.def.height);
    this.visual.add(this.rig.object);
  }

  buildCartoon() {
    const { body, legs, arms } = buildCartoon(this.def.look, this.def.color);
    body.scale.setScalar(this.def.height / 1.75);
    this.body = body;
    this.legs = legs;
    this.arms = arms;
    this.visual.add(body);
  }

  buildHead(img) {
    const { height, color } = this.def;
    const s = height / 1.75;
    const shirt = new THREE.MeshStandardMaterial({ color, roughness: 0.8 });
    const trousers = new THREE.MeshStandardMaterial({ color: '#2f3b52', roughness: 0.9 });
    const skin = new THREE.MeshStandardMaterial({ color: this.def.skin || '#e8bb95', roughness: 0.7 });
    const body = new THREE.Group();
    body.scale.setScalar(s);

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.42, 4, 10), shirt);
    torso.position.y = 1.08;
    const legGeo = new THREE.CapsuleGeometry(0.09, 0.62, 4, 8);
    legGeo.translate(0, -0.38, 0);
    this.legs = [-0.11, 0.11].map((x) => {
      const leg = new THREE.Mesh(legGeo, trousers);
      leg.position.set(x, 0.8, 0);
      return leg;
    });
    const armGeo = new THREE.CapsuleGeometry(0.07, 0.48, 4, 8);
    armGeo.translate(0, -0.28, 0);
    this.arms = [-0.33, 0.33].map((x) => {
      const arm = new THREE.Mesh(armGeo, shirt);
      arm.position.set(x, 1.38, 0);
      return arm;
    });
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.15, 8), skin);
    neck.position.y = 1.47;
    body.add(torso, neck, ...this.legs, ...this.arms);
    body.traverse((o) => { o.castShadow = true; o.renderOrder = 10; });

    // Big round photo face that always looks at the camera (bobble-head style).
    const tex = img ? faceTexture(img, this.def.faceCrop) : placeholderFace(this.def.name, color);
    const faceSize = 0.62 * s;
    this.face = new THREE.Mesh(
      new THREE.CircleGeometry(faceSize / 2, 40),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, side: THREE.DoubleSide }),
    );
    this.face.position.y = 1.47 * s + faceSize / 2;
    this.face.castShadow = true;
    this.face.renderOrder = 11;
    this.body = body;
    this.visual.add(body, this.face);
  }

  /**
   * @param {number} dt seconds
   * @param {{speed:number, camera:THREE.Camera, facing:number, screenDirX?:number, airborne?:boolean, vaulting?:boolean, vy?:number}} s
   *   vy: vertical speed (m/s) if known; models use it to tell a jump from a fall and to size the landing
   */
  update(dt, { speed = 0, camera, facing = 0, screenDirX = 0, airborne = false, vaulting = false, pose = null, vy = null, rate = 1 }) {
    if (this.rig) {
      this.rig.object.rotation.y = facing;
      this.rig.update(dt, { speed, facing, airborne, vaulting, pose, vy, rate });
      this.phase = this.rig.footPhase; // +π per footfall, like the simple styles' walk cycle (footstep sounds use it)
      return;
    }
    const moving = speed > 0.2;
    this.phase += dt * (moving ? 2.2 + speed * 1.6 : 0);
    if (!moving) this.phase = THREE.MathUtils.damp(this.phase, Math.round(this.phase / Math.PI) * Math.PI, 8, dt);
    const swing = Math.sin(this.phase);
    const camPos = camera.getWorldPosition(_v);
    const pos = this.object.getWorldPosition(_v2);
    const toCam = Math.atan2(camPos.x - pos.x, camPos.z - pos.z);

    if (this.card) {
      this.visual.rotation.y = toCam;
      this.visual.position.y = Math.abs(swing) * 0.07 * Math.min(1, speed / 3);
      this.visual.rotation.z = swing * 0.07 * Math.min(1, speed / 3);
      if (this.def.flipWhenWalkingLeft !== false && Math.abs(screenDirX) > 0.3) {
        const target = screenDirX < 0 ? -1 : 1;
        this.visual.scale.x = THREE.MathUtils.damp(this.visual.scale.x, target, 14, dt);
      }
      this.playShot(dt);
    } else if (this.body) {
      this.body.rotation.y = facing;
      const amp = Math.min(1, speed / 3) * 0.7;
      this.legs[0].rotation.x = swing * amp;
      this.legs[1].rotation.x = -swing * amp;
      this.arms[0].rotation.x = -swing * amp * 0.8;
      this.arms[1].rotation.x = swing * amp * 0.8;
      this.body.position.y = Math.abs(swing) * 0.05 * Math.min(1, speed / 3);
      this.playShot(dt);
      if (!this.face) return; // cartoon: the modelled head turns with the body
      this.face.rotation.y = toCam;
      this.face.position.y = this.body.position.y + (1.47 + 0.31) * (this.def.height / 1.75) + Math.sin(this.phase * 2) * 0.02;
    }
  }

  /** A trigger()ed one-off on the simple styles: an arm wave / reach, or a cut-out's hop. */
  playShot(dt) {
    const sh = this.shot;
    if (!sh) return;
    sh.t += dt;
    if (sh.t >= sh.dur) { this.shot = null; return; }
    const e = Math.sin(Math.PI * sh.t / sh.dur); // 0 → 1 → 0
    if (this.card) {
      this.visual.position.y += 0.06 * e;
      this.visual.rotation.z += (sh.name === 'Wave' ? Math.sin(sh.t * 14) * 0.08 : 0.06) * e;
      return;
    }
    const arm = this.arms?.[1]; // right arm
    if (!arm) return;
    if (sh.name === 'Wave') { arm.rotation.z = 2.5 * e; arm.rotation.x = Math.sin(sh.t * 12) * 0.25 * e; }
    else if (sh.name === 'Use') arm.rotation.x = 1.35 * e;
    else if (sh.name === 'Kick') this.legs[1].rotation.x = 1.1 * e; // forwards
    else if (sh.name === 'Punch') {
      // straight out fast, back slower; the body turns into it
      const j = sh.t < sh.dur * 0.3 ? Math.sin((Math.PI / 2) * (sh.t / (sh.dur * 0.3))) : 1 - (sh.t - sh.dur * 0.3) / (sh.dur * 0.7);
      arm.rotation.x = 1.55 * j;
      arm.rotation.z = -0.15 * j;
      this.body.rotation.y += 0.35 * j;
    }
  }
}

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const SHOT_TIME = { Wave: 1.2, Use: 0.7, Kick: 0.5, Punch: 0.36 };
