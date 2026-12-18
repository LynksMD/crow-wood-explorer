import * as THREE from 'three';
import { loadGlb } from '../core/loadGlb.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { realCharacterModel, HEAD_SCALE } from './realism.js';

/**
 * Rigged character models (public/characters/<id>/model.glb, made by
 * tools/blender/build_characters.py — see docs/characters.md for the full contract):
 *
 *  - +Y up, feet at y = 0, facing -Z, real height in metres;
 *  - one skeleton; clips named Idle, Walk, Run (loops), Jump, Climb, Kick, Wave, Use (one-shots),
 *    optionally Punch (without one, the rig throws the right arm forward itself: Rig.jabPose);
 *    optional held poses Sit, Hang, Slide, Skate, Push, Crouch, Pull, Jiggle and the moving ones
 *    Ladder, Bars, Crawl (loops; character.update({ pose, rate }), see poseClip());
 *  - root node extras: { crow: { kind: 'character', height, clips: { Walk: { speed }, Run: { speed } } } }
 *    where speed is the ground speed (m/s) the cycle was animated for.
 *
 * A missing clip just falls back to the nearest one (Run → Walk → Idle), so a model with only
 * an Idle still works.
 */

// Idle/Walk/Run cycle; the held poses (playground equipment, see poses.js) loop too
const LOOPS = new Set(['Idle', 'Walk', 'Run', 'Sit', 'Flip', 'Hang', 'Slide', 'Skate', 'Push', 'Crouch', 'Crawl', 'Ladder', 'Bars', 'Pull', 'Jiggle']);
const FALLBACK = {
  Run: 'Walk', Walk: 'Idle', Jump: 'Idle', Climb: 'Jump', Sit: 'Idle', Hang: 'Climb', Slide: 'Sit', Skate: 'Idle', Push: 'Idle', Crawl: 'Crouch', Crouch: 'Idle',
  Ladder: 'Climb', Bars: 'Hang', Pull: 'Push', Jiggle: 'Push', Flip: 'Sit',
};
// Held poses whose clip is a moving cycle: they play at the rate the game passes (climbing speed;
// negative = backwards, climbing down) instead of always at 1.
const CYCLES = new Set(['Ladder', 'Crawl', 'Bars']);
/**
 * The clip that shows a game pose. 'Climb' as a pose means going up a ladder, net or frame (the
 * Ladder loop; the Climb clip itself is the 0.6 s fence vault), and 'Hang' while moving along the
 * monkey bars is hand over hand (Bars).
 */
export const poseClip = (pose, speed = 0) => (!pose ? null : pose === 'Climb' ? 'Ladder' : pose === 'Hang' && speed > 0.3 ? 'Bars' : pose);
const cache = new Map();

/** Loads (once per URL) and returns { instance(height) }. Rejects if the file is missing or broken. */
export function loadCharacterModel(url) {
  if (!cache.has(url)) {
    const p = loadGlb(url, { priority: 'high' }).then((gltf) => new CharacterModel(gltf)); // (gzipped in a build: core/loadGlb.js)
    p.catch(() => cache.delete(url)); // let a later attempt retry
    cache.set(url, p);
  }
  return cache.get(url);
}

class CharacterModel {
  constructor(gltf) {
    this.gltf = gltf;
    let meta = null;
    gltf.scene.traverse((o) => { if (!meta && o.userData?.crow) meta = o.userData.crow; });
    this.meta = meta || {};
    realCharacterModel(gltf.scene); // skin, cloth and hair shading (realism.js); copies share it
    const size = new THREE.Box3().setFromObject(gltf.scene).getSize(new THREE.Vector3());
    this.height = this.meta.height || size.y || 1.75;
    this.clips = new Map(gltf.animations.map((c) => [c.name, c]));
    if (!this.clips.size) console.warn('[characters] model has no animations; it will stand still');
  }

  /** A new copy (own skeleton and animation state; meshes and textures are shared). */
  instance(height = this.height) {
    return new Rig(this, height);
  }
}

// How the rig moves between its clips (seconds, radians)
const FADE = 0.18; // cross-fade between states: on foot ↔ in the air ↔ climbing ↔ a held pose
const LAND_FADE = 0.1; // back from the air pose on touchdown (snappier, the knee-dip covers it)
const SHOT_IN = 0.08, SHOT_OUT = 0.2; // a Kick or Wave over the top
const COYOTE = 0.1; // off the ground this long without jumping (a kerb) before the air pose shows
const LAND_TIME = 0.36; // a landing's knee-dip, down and back up
const MAX_BANK = 0.26; // lean into a turn
const MAX_PITCH = 0.14; // lean forwards speeding up, back when pulling up
const MAX_LOOK = 0.4; // the head turns into a turn ahead of the body
// A punch for models without a Punch clip (src/game/Brawl.js): the right arm thrown straight out in
// front, the chest turning into it, then pulled back. Seconds: out, held, back.
const JAB = { out: 0.09, hold: 0.06, back: 0.2, twist: 0.38 };

const { clamp, damp, lerp } = THREE.MathUtils;
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const approach = (v, to, step) => (v < to ? Math.min(to, v + step) : Math.max(to, v - step));

/**
 * One character's copy of a model, and the layer that turns the game's movement into animation:
 *
 *  - On foot, Idle, Walk and Run play together, weighted by speed, and Walk and Run share one step
 *    phase so the feet stay in step through the blend. The cycle rate follows the ground speed.
 *  - States (on foot, in the air, climbing a fence, a held pose) cross-fade by weight; Kick and
 *    Wave fade in over whatever is playing and back out.
 *  - Jumping plays Jump from the take-off; walking off an edge skips straight to the air pose.
 *    Touching down dips the knees (the Crouch clip), more for a longer fall, less at a run.
 *  - On top of the clips: the body banks into turns, leans forwards speeding up and back when
 *    pulling up, and the head looks into a turn. All of it comes from how speed and facing change,
 *    so NPCs and online players get it too.
 */
class Rig {
  constructor(model, height) {
    this.model = model;
    const scale = height / model.height;
    this.object = new THREE.Group();
    this.object.name = 'rig';
    this.object.rotation.order = 'YXZ'; // facing, then lean forwards/back, then bank
    const scene = SkeletonUtils.clone(model.gltf.scene);
    scene.scale.setScalar(scale);
    scene.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.renderOrder = 10;
      if (o.isSkinnedMesh) o.frustumCulled = false; // its bounds are the bind pose, not the animated one
    });
    this.object.add(scene);
    this.neck = scene.getObjectByName('neck');
    this.head = scene.getObjectByName('head');
    // photo-built heads are already real size (crow.headScale 1); modelled ones get the realism shrink
    this.headScale = model.meta.headScale ?? HEAD_SCALE;
    this.chest = scene.getObjectByName('chest');
    this.arm = scene.getObjectByName('upper_arm_R');
    this.forearm = scene.getObjectByName('forearm_R');
    this.armL = scene.getObjectByName('upper_arm_L');
    this.forearmL = scene.getObjectByName('forearm_L');
    this.jab = null; // { t } a punch thrown by hand (no Punch clip)

    this.mixer = new THREE.AnimationMixer(scene);
    this.actions = {};
    for (const [name, clip] of model.clips) {
      const a = this.mixer.clipAction(clip);
      if (!LOOPS.has(name)) {
        a.setLoop(THREE.LoopOnce, 1);
        a.clampWhenFinished = true;
      }
      a.setEffectiveWeight(0);
      this.actions[name] = a;
    }
    // Walk and Run are timed by hand (the shared step phase), not by the mixer's clock
    this.cycle = [this.actions.Walk, this.actions.Run].filter(Boolean);
    for (const a of this.cycle) a.setEffectiveTimeScale(0);
    const clips = model.meta.clips || {};
    // ground speed each cycle was animated for, scaled with the character's size (longer legs, longer strides)
    this.refSpeed = { Walk: (clips.Walk?.speed || 4.2) * scale, Run: (clips.Run?.speed || 8.5) * scale };

    this.state = 'loco'; // 'loco' | 'air' | 'climb' | 'pose:<clip>'
    this.groups = new Map([['loco', 1]]); // each state's share while they cross-fade
    this.fade = FADE;
    this.phase = 0; // 0–1 through the Walk/Run step cycle
    this.laps = 0; // whole step cycles walked (two footfalls each, see footPhase)
    this.airT = 0; // seconds off the ground
    this.fallSpeed = 0; // m/s downwards, last we knew, while in the air
    this.land = null; // { t, amp } the knee-dip after touching down
    this.oneShot = null; // a Kick or Wave over the top
    this.shotW = 0;
    this.facing = null;
    this.speed = 0;
    this.yawRate = 0; // rad/s, + = turning left
    this.accel = 0; // m/s², along the way we're going
    this.bank = this.pitch = this.look = 0;
    this.weights = new Map();
    this.update(0, {});
  }

  /**
   * Footfalls for footstep sounds: grows by π per step, a foot landing at each multiple of π
   * (the builder strikes the left foot at phase 0 of Walk and Run, the right at 0.5).
   * Only advances while walking or running on the ground.
   */
  get footPhase() {
    return (this.laps + this.phase) * 2 * Math.PI;
  }

  /** The clip to play for a name, or the nearest one the model has (see FALLBACK). */
  pick(name) {
    while (name && !this.actions[name]) name = FALLBACK[name];
    return name ? this.actions[name] : Object.values(this.actions)[0] || null;
  }

  trigger(name) {
    const a = this.actions[name];
    if (!a && name === 'Punch' && this.arm) { this.jab = { t: 0 }; return; }
    if (!a) return;
    if (this.oneShot && this.oneShot !== a) this.oneShot.stop();
    a.reset();
    a.setEffectiveTimeScale(1);
    this.oneShot = a; // its weight ramps up from wherever the last one left it
  }

  /**
   * @param {number} dt seconds
   * @param {{speed?:number, facing?:number, airborne?:boolean, vaulting?:boolean, pose?:string|null, vy?:number}} s
   *   vy: vertical speed (m/s, + = up) if the caller knows it; it tells a jump from a fall and sizes the landing
   */
  update(dt, { speed = 0, facing = null, airborne = false, vaulting = false, pose = null, vy = null, rate = 1 }) {
    this.track(dt, speed, facing);
    const clip = poseClip(pose, speed);

    // in the air: a jump shows at once, stepping off a kerb only once it's clearly a fall
    if (airborne && !pose && !vaulting) {
      this.airT += dt;
      if (vy !== null) this.fallSpeed = Math.max(0, -vy);
    }
    const inAir = airborne && !pose && !vaulting && (this.airT > COYOTE || (vy ?? 0) > 0.5);
    if (!inAir && this.state === 'air' && !pose && !vaulting) {
      // touchdown: without a vertical speed, guess the fall from the time in the air
      this.landed(vy !== null || this.fallSpeed > 0 ? this.fallSpeed : Math.min(12, this.airT * 9), speed);
    }
    if (!airborne) { this.airT = 0; this.fallSpeed = 0; }

    const state = clip ? `pose:${clip}` : vaulting ? 'climb' : inAir ? 'air' : 'loco';
    if (state !== this.state) this.enter(state, vy);
    if (state !== 'loco') this.land = null;
    if (clip && CYCLES.has(clip)) {
      const a = this.pick(clip);
      if (a && LOOPS.has(a.getClip().name)) a.setEffectiveTimeScale(rate);
    }

    this.blend(dt, speed);
    this.mixer.update(dt);
    if (this.head && this.headScale !== 1) this.head.scale.setScalar(this.headScale); // (after the clips, in case they key scale)
    this.lean(dt, speed);
    if (this.jab) this.jabPose(dt);
  }

  /**
   * Both arms out in front, round someone (grappling, poses.js 'Grapple' and 'Pin'), on top of the
   * clips like the jab: called after update(). drop: how far down they point (0 level, 1 straight down).
   */
  reachPose(drop = 0) {
    this.object.getWorldQuaternion(_body);
    const fwd = _fwd.set(0, 0, -1).applyQuaternion(_body);
    const up = _up.set(0, 1, 0).applyQuaternion(_body);
    const right = _right.crossVectors(fwd, up);
    const mid = (this.chest || this.arm?.parent)?.getWorldPosition(_c);
    for (const [arm, fore] of [[this.arm, this.forearm], [this.armL, this.forearmL]]) {
      if (!arm || !mid) continue;
      arm.updateWorldMatrix(true, false);
      const side = arm.getWorldPosition(_a).sub(mid).dot(right) >= 0 ? 1 : -1;
      arm.getWorldQuaternion(_bone);
      const dir = _a.set(0, 1, 0).applyQuaternion(_bone);
      const aim = _b.copy(fwd).addScaledVector(up, -drop * 1.6).addScaledVector(right, -0.6 * side).normalize();
      _q.setFromUnitVectors(dir, aim);
      arm.parent.getWorldQuaternion(_parent).invert();
      arm.quaternion.copy(_parent.multiply(_q.multiply(_bone)));
      fore?.quaternion.slerp(_ident, 0.25); // (elbows bent, round them)
    }
  }

  /** How far through a hand-thrown punch we are: 0 (arm where the clips put it) … 1 (fully out). */
  jabWeight() {
    const t = this.jab.t;
    if (t < JAB.out) return smooth(t, 0, JAB.out);
    if (t < JAB.out + JAB.hold) return 1;
    return 1 - smooth(t, JAB.out + JAB.hold, JAB.out + JAB.hold + JAB.back);
  }

  /**
   * A punch on top of whatever the clips are doing: the chest turns the right shoulder forwards, the
   * upper arm swings to point straight ahead at shoulder height and the elbow straightens.
   */
  jabPose(dt) {
    this.jab.t += dt;
    if (this.jab.t >= JAB.out + JAB.hold + JAB.back) { this.jab = null; return; }
    const w = this.jabWeight();
    if (w <= 0) return;
    this.object.getWorldQuaternion(_body);
    const fwd = _fwd.set(0, 0, -1).applyQuaternion(_body);
    const up = _up.set(0, 1, 0).applyQuaternion(_body);
    const right = _right.crossVectors(fwd, up);
    // which side the arm really is on (it's named for the model's own right; the rig is turned round)
    this.arm.getWorldPosition(_a);
    (this.chest || this.arm.parent).getWorldPosition(_b);
    const side = _a.sub(_b).dot(right) >= 0 ? 1 : -1;
    if (this.chest?.parent) {
      // turn the chest so that shoulder comes forwards
      this.chest.parent.getWorldQuaternion(_parent).invert();
      _axis.copy(up).applyQuaternion(_parent);
      this.chest.quaternion.premultiply(_q.setFromAxisAngle(_axis, JAB.twist * w * side));
    }
    // the upper arm: from wherever it hangs to straight out in front (a touch up, in towards the middle)
    const arm = this.arm;
    arm.updateWorldMatrix(true, false);
    arm.getWorldQuaternion(_bone);
    const dir = _a.set(0, 1, 0).applyQuaternion(_bone);
    const aim = _b.copy(fwd).addScaledVector(up, 0.1).addScaledVector(right, -0.18 * side).normalize();
    const to = _c.copy(dir).lerp(aim, w).normalize();
    _q.setFromUnitVectors(dir, to);
    arm.parent.getWorldQuaternion(_parent).invert();
    arm.quaternion.copy(_parent.multiply(_q.multiply(_bone)));
    // a straight arm: the forearm lines up with the upper arm
    this.forearm?.quaternion.slerp(_ident, w * 0.9);
  }

  /** How fast we're turning and speeding up, smoothed (they come from speed and facing alone). */
  track(dt, speed, facing) {
    if (dt <= 0) return;
    let rate = 0;
    if (facing !== null && this.facing !== null) {
      const d = Math.atan2(Math.sin(facing - this.facing), Math.cos(facing - this.facing));
      rate = Math.abs(d) > 1.2 ? 0 : d / dt; // more than that in one frame is a snap (teleport, respawn)
    }
    this.facing = facing;
    this.yawRate = damp(this.yawRate, clamp(rate, -8, 8), 10, dt);
    this.accel = damp(this.accel, clamp((speed - this.speed) / dt, -40, 40), 8, dt);
    this.speed = speed;
  }

  enter(state, vy) {
    this.fade = this.state === 'air' && state === 'loco' ? LAND_FADE : FADE;
    this.state = state;
    if (!this.groups.has(state)) this.groups.set(state, 0);
    const a = state === 'air' ? this.pick('Jump') : state === 'climb' ? this.pick('Climb') : state.startsWith('pose:') ? this.pick(state.slice(5)) : null;
    if (!a || this.cycle.includes(a)) return;
    a.reset();
    // a jump plays from the take-off; stepping off an edge goes straight to the air pose
    if (state === 'air' && (vy ?? 0) < 1 && a.getClip().name === 'Jump') a.time = a.getClip().duration * 0.55;
  }

  landed(impact, speed) {
    // a normal jump lands at ~5 m/s; a drop off the play deck at 7+. Running through it softens the dip.
    const amp = clamp((impact - 1.5) / 11, 0, 0.55) * (1 - 0.45 * smooth(speed, 2.5, 8));
    this.land = amp > 0.06 ? { t: 0, amp } : null;
  }

  /** Works out every clip's weight this frame. They always add up to 1, so no bind pose leaks through. */
  blend(dt, speed) {
    // states fade towards the current one
    const step = dt > 0 ? dt / this.fade : 0;
    let total = 0;
    for (const [g, w] of this.groups) {
      const v = approach(w, g === this.state ? 1 : 0, step);
      if (v <= 0 && g !== this.state) this.groups.delete(g);
      else { this.groups.set(g, v); total += v; }
    }

    // a Kick or Wave: in quickly, out over the last SHOT_OUT seconds (holding its last frame)
    if (this.oneShot) {
      const a = this.oneShot, ending = a.time >= a.getClip().duration - SHOT_OUT;
      this.shotW = approach(this.shotW, ending ? 0 : 1, dt > 0 ? dt / (ending ? SHOT_OUT : SHOT_IN) : 0);
      if (ending && this.shotW <= 0) { a.stop(); this.oneShot = null; }
    } else this.shotW = 0;

    const w = this.weights;
    w.clear();
    const add = (a, x) => { if (a && x > 0) w.set(a, (w.get(a) || 0) + x); };
    let rest = 1 - this.shotW;
    add(this.oneShot, this.shotW);
    const dip = this.dip(dt) * rest * (this.groups.get('loco') || 0);
    add(this.pick('Crouch'), dip);
    rest -= dip;

    for (const [g, gw] of this.groups) {
      const x = (gw / (total || 1)) * rest;
      if (g === 'loco') this.locomotion(dt, speed, x, add);
      else if (g === 'air') add(this.pick('Jump'), x);
      else if (g === 'climb') add(this.pick('Climb'), x);
      else add(this.pick(g.slice(5)), x);
    }

    for (const a of Object.values(this.actions)) {
      const x = w.get(a) || 0;
      if (x > 1e-3) {
        if (!a.isScheduled()) a.play();
        a.setEffectiveWeight(x);
      } else if (a.isScheduled()) a.stop();
    }
  }

  /** Idle → Walk → Run by speed, Walk and Run sharing one step phase. */
  locomotion(dt, speed, x, add) {
    const { Walk: walkRef, Run: runRef } = this.refSpeed;
    const walk = this.pick('Walk'), run = this.pick('Run');
    const moving = smooth(speed, 0.15, 0.9);
    const running = smooth(speed, lerp(walkRef, runRef, 0.3), lerp(walkRef, runRef, 0.75));
    // the cycle runs at the rate that keeps the planted foot on the ground at this speed
    const rate = (ref, a) => (a ? clamp(speed / ref, 0.45, 1.8) / a.getClip().duration : 0);
    // it only turns over on foot and moving: standing or in the air the cycle isn't showing anyway,
    // and this way the footfall count (footPhase) stays exactly on the visible steps
    const p = this.phase + (this.state === 'loco' && moving > 0 ? dt * lerp(rate(walkRef, walk), rate(runRef, run), running) : 0);
    this.laps += Math.floor(p);
    this.phase = p % 1;
    for (const a of this.cycle) a.time = this.phase * a.getClip().duration;
    add(this.pick('Idle'), x * (1 - moving));
    add(walk, x * moving * (1 - running));
    add(run, x * moving * running);
  }

  /** The knee-dip's weight: down fast, back up slower. */
  dip(dt) {
    const l = this.land;
    if (!l) return 0;
    l.t += dt;
    const t = l.t / LAND_TIME;
    if (t >= 1) { this.land = null; return 0; }
    return l.amp * (t < 0.2 ? smooth(t, 0, 0.2) : 1 - smooth(t, 0.2, 1));
  }

  /** Bank into turns, lean with speeding up / pulling up, head into the turn: on top of the clips. */
  lean(dt, speed) {
    let bank = 0, pitch = 0, look = 0;
    if (this.state === 'loco' || this.state === 'air') {
      // the lean a runner needs to hold a turn (centripetal acceleration v·ω against gravity), toned down
      bank = clamp(Math.atan((speed * this.yawRate) / 9.8) * 0.55, -MAX_BANK, MAX_BANK) * (this.state === 'air' ? 0.5 : 1);
      if (this.state === 'loco') pitch = -MAX_PITCH * Math.tanh(this.accel / 12) * smooth(speed, 0.3, 2);
      look = clamp(this.yawRate * 0.18, -MAX_LOOK, MAX_LOOK) * smooth(speed, 0.3, 2);
    }
    const k = dt > 0 ? dt : 1;
    this.bank = damp(this.bank, bank, 8, k);
    this.pitch = damp(this.pitch, pitch, 6, k);
    this.look = damp(this.look, look, 6, k);
    this.object.rotation.x = this.pitch;
    this.object.rotation.z = this.bank;

    // the head turns into the turn and stays a little more level than the leaning body
    if (Math.abs(this.look) + Math.abs(this.bank) < 1e-3) return;
    this.object.getWorldQuaternion(_body);
    for (const [bone, share] of [[this.neck, 0.4], [this.head, 0.6]]) {
      if (!bone?.parent) continue;
      bone.parent.getWorldQuaternion(_parent).invert();
      _axis.set(0, 1, 0).applyQuaternion(_body).applyQuaternion(_parent);
      bone.quaternion.premultiply(_q.setFromAxisAngle(_axis, this.look * share));
      _axis.set(0, 0, 1).applyQuaternion(_body).applyQuaternion(_parent);
      bone.quaternion.premultiply(_q.setFromAxisAngle(_axis, -this.bank * 0.45 * share));
    }
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mixer.getRoot());
  }
}

const _body = new THREE.Quaternion();
const _bone = new THREE.Quaternion();
const _ident = new THREE.Quaternion();
const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _parent = new THREE.Quaternion();
const _q = new THREE.Quaternion();
const _axis = new THREE.Vector3();
