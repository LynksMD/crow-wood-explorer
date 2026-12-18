import * as THREE from 'three';
import { Character } from '../../characters/Character.js';
import { applyPose, resetPose } from '../../characters/poses.js';
import { PERSON_SHOVES } from '../../world/collision.js';
import { sfx } from '../sfx.js';
import { feel } from '../feel.js';
import { clearRider } from './rider.js';
import { OWNER, ownerHit, stabLands, reachable, WARN, DRAWN, CHASE, LOST, STAGGERED, DOWN_FOR_GOOD, STABBED_OFF } from './ownerRules.js';

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const SEE = 110; // m: further off than this he isn't drawn
const RADIUS = 0.35;

/**
 * Every owner is the same lad, from Paddy's photo (2026-12-18): a black balaclava, a black quilted
 * jacket zipped to the chin, black joggers and black runners. The model is a rigged character
 * (assets/characters/surron-lad, `npm run characters -- surron-lad`); LOOK is the cartoon stand-in
 * if it doesn't load.
 */
const MODEL = `${import.meta.env?.BASE_URL ?? '/'}characters/surron-lad/model.glb`;
const LOOK = { skin: '#e9bba6', jacket: '#16171a', trousers: '#141518', shoes: '#17181b', snood: '#141416' };

/**
 * Nobody leaves a £4,000 Sur-Ron about on its own (Paddy, 2026-12-16): every Sur-Ron in
 * location.config.json "bikes" (or any bike with "guard": true; "guard": false turns one off) has
 * its owner sat on it. Each one, here and in the numbers (ownerRules.js):
 *
 *   seated    on his bike, where it's parked. Come close and he tells you to keep walking.
 *             F by the bike ("F take the Sur-Ron") or a punch or kick at him and…
 *   hostile   …he's off it with a knife, and he doesn't stop: he runs you down (as quick as you
 *             sprint), winds up (the knife goes up: step back or hit him first) and stabs. On his
 *             bike and going slowly, he drags you off it. In a car he can't get at you. Ride off on
 *             his bike flat out and he loses you past OWNER.LOSE_AT.
 *   down      out cold, the knife on the floor beside him. He's back by his bike a couple of
 *             minutes later, once you're well away.
 *   back      walking back to his spot; on the bike again once it's there (an abandoned bike goes
 *             back to its spot on its own, src/game/Vehicles.js), stood by it till then.
 *
 * Punches stagger him (and spoil a stab), a kick or the third punch in a row floors him, and he
 * fights on till his health's gone. Knocked out yourself and they all go back to their bikes.
 * Like 20p John, each player has their own owners (nothing goes over the network).
 */
export class Owners {
  constructor({ vehicles, bikes, world, scene, player, camera, brawl, hud }) {
    Object.assign(this, { vehicles, bikes, world, scene, player, camera, brawl, hud });
    this.list = [];
    this.shouts = [];
  }

  async load() {
    let n = 0;
    for (const e of this.bikes.entries) {
      const guard = e.config.guard ?? e.type.kind === 'surron';
      if (!guard) continue;
      const look = LOOK;
      const character = await Character.create({
        id: `bike-owner-${n}`, name: 'Sur-Ron lad', style: 'cartoon', height: 1.76, color: look.jacket, model: MODEL,
        look: {
          skin: look.skin, eyes: '#4a3a2c', brows: '#3b2a1e', hair: { style: 'short', color: '#1d1611' },
          outfit: { top: 'shirt', shirt: look.jacket, trousers: look.trousers, shoes: look.shoes },
        },
      });
      const knife = character.rig ? arm(character) : dress(character, look);
      const holder = new THREE.Group(); // (poseRider puts the character on the saddle in its parent's frame)
      holder.add(character.object);
      this.scene.add(holder);
      const o = {
        n: n++, id: e.id, slot: e.slot, character, holder, knife,
        at: { x: e.slot.x, z: e.slot.z, yaw: e.slot.rot, stuck: 0 },
        state: 'seated', hp: OWNER.HP, speed: 0, cool: 0, wind: -1, thrust: 0, stagger: 0, floor: 0, downT: 0,
        warned: false, nextShout: 0, shout: '', shoutT: 0,
        label: { id: `owner-${e.id}`, kind: 'npc', text: '', position: new THREE.Vector3(), maxDist: 45 },
        dropped: null,
      };
      o.untarget = this.brawl.addTarget({
        object: holder, radius: 0.4,
        canHit: () => holder.visible && o.state !== 'down',
        onHit: (kind, out) => this.hit(o, kind, out),
      });
      // the bike: F by it takes it off him, while he's sat on it (src/game/Vehicles.js interact)
      e.slot.custom.held = () => (o.state === 'seated' ? `F take ${e.slot.custom.label} off him` : '');
      e.slot.custom.take = () => this.turn(o, true);
      this.list.push(o);
    }
  }

  /** Where the player is, and whether he can get at them: { x, z, onFoot, bike, speed, v }. */
  you() {
    const v = this.vehicles.driving, p = this.player.position;
    if (v) return { x: v.state.x, z: v.state.z, onFoot: false, bike: !!v.bike, speed: Math.hypot(v.state.vx, v.state.vz), v };
    return { x: p.x, z: p.z, onFoot: !this.vehicles.active, bike: false, speed: 0, v: null };
  }

  /**
   * Every frame, after the bikes and the player have moved. ctx: { paused, calm (nothing should
   * start a fight: a lobby game, a cutscene, indoors) }.
   */
  update(dt, { paused = false, calm = false } = {}) {
    if (paused) return;
    const you = this.you(), down = this.player.health?.down;
    for (const o of this.list) {
      o.shoutT = Math.max(0, o.shoutT - dt);
      const d = Math.hypot(you.x - o.at.x, you.z - o.at.z);
      const bike = this.vehicles.live.get(o.id);
      if (o.state === 'seated') this.seated(o, bike, d, dt, calm);
      else if (o.state === 'hostile') {
        if (down || calm) { this.goBack(o); } else this.hostile(o, you, d, dt);
      } else if (o.state === 'back') this.back(o, bike, you, dt, calm);
      else if (o.state === 'down') this.out(o, d, dt);
      if (o.state !== 'seated') this.place(o, dt);
    }
  }

  seated(o, bike, d, dt, calm) {
    // (his bike's been knocked out of its spot, or someone's on it: he gets off)
    if (!bike || bike.driver || !this.bikes.home(o.id)) { this.standUp(o); o.state = 'back'; return; }
    const near = d < SEE;
    o.holder.visible = near;
    if (!near) return;
    o.at.x = bike.state.x; o.at.z = bike.state.z; o.at.yaw = bike.state.yaw;
    o.holder.position.set(0, 0, 0);
    this.vehicles.seatRemote(o.character, o.id, dt, 0);
    if (!calm && d < OWNER.WARN_AT && !o.warned) { o.warned = true; this.say(o, pick(WARN)); }
    if (d > OWNER.WARN_AT * 2) o.warned = false;
  }

  standUp(o) {
    const bike = this.vehicles.live.get(o.id);
    clearRider(o.character);
    if (bike) {
      // (beside the bike, on its left: the side you get off)
      const s = bike.state, rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
      const f = this.world.collision.findFreeSpot(s.x - rx * 0.75, s.z - rz * 0.75, RADIUS);
      o.at.x = f.x; o.at.z = f.z; o.at.yaw = s.yaw;
    }
  }

  /** Off the bike and after you: F took it off him, or you hit him. */
  turn(o, took = false) {
    if (o.state === 'down' || o.state === 'hostile') return;
    if (o.state === 'seated') this.standUp(o);
    o.state = 'hostile';
    o.knife.visible = true;
    o.cool = took ? 0.6 : 0.3;
    o.wind = -1;
    o.nextShout = 3;
    o.at.replan = 0;
    this.say(o, pick(DRAWN));
    sfx.blade?.();
    this.hud?.toast?.('He\'s pulled a knife! Fight him off (V punch, X kick) or run.', 2600);
  }

  hostile(o, you, d, dt) {
    if (d > OWNER.LOSE_AT) { this.say(o, pick(LOST)); this.goBack(o); return; }
    o.cool -= dt;
    if (o.thrust > 0) o.thrust -= dt;
    if (o.floor > 0) { o.floor -= dt; o.speed = 0; if (o.floor <= 0) resetPose(o.character); return; }
    if (o.stagger > 0) { o.stagger -= dt; return; }
    const face = Math.atan2(-(you.x - o.at.x), -(you.z - o.at.z));
    if (o.wind >= 0) {
      // winding up: the knife's up, he's lining you up
      o.wind += dt;
      turnTo(o.at, face, 9, dt);
      o.speed = 0;
      if (o.wind >= OWNER.WINDUP) this.stab(o, you);
      return;
    }
    const canReach = reachable(you);
    if (canReach && d < OWNER.REACH && o.cool <= 0 && !this.world.collision.crossesWall(o.at.x, o.at.z, you.x, you.z)) {
      o.wind = 0;
      return;
    }
    if ((o.nextShout -= dt) <= 0 && d > 4) { o.nextShout = 4 + Math.random() * 3; this.say(o, pick(CHASE)); }
    // (right on top of you he stops and squares up; otherwise he runs you down)
    if (d > 1.0) this.walk(o, you.x, you.z, OWNER.RUN * (this.player.mods?.speed || 1), dt);
    else { o.speed = 0; turnTo(o.at, face, 10, dt); }
  }

  /** The thrust: lands if you're still close and in front of him. */
  stab(o, you) {
    o.wind = -1;
    o.thrust = 0.22;
    o.cool = OWNER.COOLDOWN;
    sfx.at?.({ x: o.at.x, y: 1.2, z: o.at.z }, { ref: 6, max: 40 })?.swish?.(false);
    if (!reachable(you) || !stabLands(o.at.x, o.at.z, o.at.yaw, you.x, you.z)) return false;
    const health = this.player.health;
    if (you.bike) {
      // dragged off it
      this.vehicles.throwOff(pick(STABBED_OFF));
      health?.damage(OWNER.STAB, 'knife');
      sfx.boom?.(0.6);
    } else if (!this.brawl.hitBy('punch', o.at.x, o.at.z, { damage: OWNER.STAB, by: 'knife' })) {
      return false;
    }
    sfx.whack?.(0.9);
    feel.fire?.({ trauma: 0.45, stop: 0.06, fov: 0 });
    return true;
  }

  /** You hit him (Brawl, a target like the park keeper). */
  hit(o, kind, out) {
    if (o.state === 'down') return;
    const { damage, floor } = ownerHit(kind, out.down);
    o.hp -= damage;
    o.wind = -1; // (a hit spoils his stab)
    if (o.state !== 'hostile') this.turn(o);
    // knocked back a step
    const k = floor ? 0.5 : 0.25;
    this.shove(o, out.vx * k, out.vz * k);
    if (o.hp <= 0) { this.knockOut(o); return; }
    if (floor) { o.floor = OWNER.FLOORED; o.downT = 0; }
    else { o.stagger = OWNER.STAGGER; if (Math.random() < 0.3) this.say(o, pick(STAGGERED)); }
  }

  knockOut(o) {
    o.state = 'down';
    o.hp = 0;
    o.downT = 0;
    o.floor = 0;
    o.speed = 0;
    o.knife.visible = false;
    this.say(o, pick(DOWN_FOR_GOOD));
    // the knife on the floor beside him
    const k = o.knife.clone(true);
    k.visible = true;
    k.position.set(o.at.x + Math.cos(o.at.yaw) * 0.6, this.world.heightAt(o.at.x, o.at.z) + 0.02, o.at.z - Math.sin(o.at.yaw) * 0.6);
    k.rotation.set(Math.PI / 2, 0, Math.random() * 6.28);
    this.scene.add(k);
    o.dropped = k;
    sfx.clang?.(0.35);
    this.hud?.toast?.('He\'s down. The Sur-Ron\'s yours… for now.', 2400);
  }

  /** Out cold: back by his bike a while later, once you're well away. */
  out(o, d, dt) {
    o.downT += dt;
    if (o.downT < OWNER.BACK_AFTER || d < OWNER.AWAY) return;
    o.dropped?.removeFromParent();
    o.dropped = null;
    resetPose(o.character);
    o.hp = OWNER.HP;
    o.at.x = o.slot.x; o.at.z = o.slot.z;
    const f = this.world.collision.findFreeSpot(o.at.x + 0.8, o.at.z, RADIUS);
    o.at.x = f.x; o.at.z = f.z;
    o.state = 'back';
  }

  goBack(o) {
    o.state = 'back';
    o.wind = -1;
    o.knife.visible = false;
    o.at.replan = 0;
    o.warned = true; // (he's just been at you: no "keep walking" as he sits back down)
  }

  back(o, bike, you, dt, calm) {
    // (on his bike while he's walking back: he goes for you again)
    if (!calm && you.v && you.v.slot.id === o.id) { this.turn(o); return; }
    const home = this.bikes.home(o.id) && bike && !bike.driver;
    const tx = home ? bike.state.x : o.slot.x, tz = home ? bike.state.z : o.slot.z;
    const d = Math.hypot(tx - o.at.x, tz - o.at.z);
    if (d > 1.1) { this.walk(o, tx, tz, OWNER.WALK, dt); return; }
    o.speed = 0;
    if (home) { o.state = 'seated'; o.holder.position.set(0, 0, 0); }
  }

  /** One step towards (x, z), sliding round walls; off to one side for a bit when he's stuck. */
  walk(o, tx, tz, speed, dt) {
    const a = o.at, col = this.world.collision;
    let dx = tx - a.x, dz = tz - a.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.05) return;
    dx /= d; dz /= d;
    if (a.stuck > 0.5 && !(a.detourT > 0)) {
      const free = (s) => col.isFree(a.x - dz * s * 1.2, a.z + dx * s * 1.2, RADIUS);
      a.side = free(a.side || 1) ? a.side || 1 : -(a.side || 1);
      a.detourT = 0.9;
    }
    if (a.detourT > 0) {
      a.detourT -= dt;
      const ex = dx * 0.3 - dz * a.side, ez = dz * 0.3 + dx * a.side, l = Math.hypot(ex, ez);
      dx = ex / l; dz = ez / l;
    }
    const bx = a.x, bz = a.z, step = Math.min(d, speed * dt), n = Math.max(1, Math.ceil(step / 0.2));
    for (let i = 0; i < n; i++) {
      const r = col.resolve(a.x + (dx * step) / n, a.z + (dz * step) / n, RADIUS, PERSON_SHOVES);
      if (col.insideBuilding(r.x, r.z)) break;
      a.x = r.x; a.z = r.z;
    }
    const moved = Math.hypot(a.x - bx, a.z - bz);
    a.stuck = moved < step * 0.3 ? a.stuck + dt : 0;
    o.speed = dt > 0 ? moved / dt : 0;
    if (moved > 0.01 * dt) turnTo(a, Math.atan2(-(a.x - bx), -(a.z - bz)), 12, dt);
  }

  shove(o, vx, vz) {
    const a = o.at, r = this.world.collision.resolve(a.x + vx * 0.25, a.z + vz * 0.25, RADIUS, PERSON_SHOVES);
    if (!this.world.collision.insideBuilding(r.x, r.z)) { a.x = r.x; a.z = r.z; }
  }

  /** Him on foot: placed, animated, the knife arm. */
  place(o, dt) {
    const c = o.character, a = o.at, p = this.player.position;
    const near = Math.hypot(a.x - p.x, a.z - p.z) < SEE;
    o.holder.visible = near;
    if (!near) return;
    o.holder.position.set(a.x, this.world.heightAt(a.x, a.z), a.z);
    c.update(dt, { speed: o.speed, camera: this.camera, facing: a.yaw });
    if (o.state === 'down') { applyPose(c, 'Fall', { pitch: 1.45 * Math.min(1, o.downT / 0.6), facing: a.yaw, t: o.downT }); return; }
    if (o.floor > 0) { const t = OWNER.FLOORED - o.floor; applyPose(c, 'Fall', { pitch: 1.45 * Math.min(1, t / 0.35, o.floor / 0.35), facing: a.yaw, t }); return; }
    if (c.rig) { this.knifeArm(o, c.rig); return; }
    const hand = c.arms?.[1];
    if (!hand || o.state !== 'hostile') return;
    // the knife hand: held low and forward, up over his shoulder winding up, then thrust in
    if (o.wind >= 0) hand.rotation.x = 0.6 + 2.2 * Math.min(1, o.wind / (OWNER.WINDUP * 0.6));
    else if (o.thrust > 0) hand.rotation.x = 1.5 - 0.3 * (o.thrust / 0.22);
    else hand.rotation.x = Math.max(hand.rotation.x, 0.6);
    if (o.stagger > 0) c.body.rotation.x = -0.25 * Math.sin(Math.PI * o.stagger / OWNER.STAGGER);
    else c.body.rotation.x = 0;
  }

  /**
   * The model's knife arm, over its clips: raised up and back over the shoulder winding up, then the
   * thrust (the rig's own punch, Rig.jabPose).
   */
  knifeArm(o, rig) {
    if (o.state !== 'hostile') return;
    if (o.thrust > 0 && !o.thrown) { o.thrown = true; rig.trigger('Punch'); }
    if (o.thrust <= 0) o.thrown = false;
    if (o.wind < 0 || !rig.arm) return;
    const w = Math.min(1, o.wind / (OWNER.WINDUP * 0.6));
    const arm = rig.arm;
    rig.object.getWorldQuaternion(_q);
    _up.set(0, 1, 0).applyQuaternion(_q);
    _back.set(0, 0, 1).applyQuaternion(_q);
    arm.updateWorldMatrix(true, false);
    arm.getWorldQuaternion(_bone);
    _dir.set(0, 1, 0).applyQuaternion(_bone);
    _aim.copy(_up).multiplyScalar(0.85).addScaledVector(_back, 0.45).normalize();
    _to.copy(_dir).lerp(_aim, w).normalize();
    _q2.setFromUnitVectors(_dir, _to);
    arm.parent.getWorldQuaternion(_parent).invert();
    arm.quaternion.copy(_parent.multiply(_q2.multiply(_bone)));
  }

  say(o, text) {
    o.shout = text;
    o.shoutT = 2.6;
  }

  /** What they're saying, over their heads (HUD.updateLabels). */
  labels() {
    this.shouts.length = 0;
    for (const o of this.list) {
      if (o.shoutT <= 0 || !o.holder.visible) continue;
      const l = o.label;
      l.text = `“${o.shout}”`;
      l.position.set(o.at.x, this.world.heightAt(o.at.x, o.at.z) + 2.25, o.at.z);
      this.shouts.push(l);
    }
    return this.shouts;
  }

  /** (Tests and tools: anyone after you right now.) */
  get after() {
    return this.list.filter((o) => o.state === 'hostile').length;
  }
}

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _bone = new THREE.Quaternion(), _parent = new THREE.Quaternion();
const [_up, _back, _dir, _aim, _to] = Array.from({ length: 5 }, () => new THREE.Vector3());

/** The kitchen knife in the model's right hand (hidden till he pulls it), along the hand past the fingers. */
function arm(character) {
  const hand = character.rig.object.getObjectByName('hand_R');
  const knife = makeKnife();
  knife.position.set(0, 0.07, 0.0);
  knife.rotation.set(0, 0, 0);
  hand.add(knife);
  return knife;
}

function makeKnife() {
  const knife = new THREE.Group();
  knife.name = 'knife';
  knife.visible = false;
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.11, 0.032), new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.6 }));
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.2, 0.038), new THREE.MeshStandardMaterial({ color: '#d4d8dc', metalness: 0.85, roughness: 0.25 }));
  handle.position.y = 0.0;
  blade.position.set(0, 0.15, 0.004);
  handle.castShadow = blade.castShadow = true;
  knife.add(handle, blade);
  return knife;
}

function turnTo(a, yaw, rate, dt) {
  const d = yaw - a.yaw;
  a.yaw += Math.atan2(Math.sin(d), Math.cos(d)) * (1 - Math.exp(-rate * dt));
}

/**
 * A dark puffer over the shirt, the hood up, a snood over the bottom of his face, and a kitchen
 * knife in his right hand (hidden till he pulls it). Returns the knife.
 */
function dress(character, look) {
  const { body, arms } = character;
  const mat = (color, roughness = 0.75) => new THREE.MeshStandardMaterial({ color, roughness });
  const mesh = (geo, m, x, y, z, sx = 1, sy = 1, sz = 1) => {
    const o = new THREE.Mesh(geo, m);
    o.position.set(x, y, z);
    o.scale.set(sx, sy, sz);
    o.castShadow = true;
    return o;
  };
  const jacket = mat(look.jacket, 0.55), snood = mat(look.snood, 0.9);
  const ball = new THREE.SphereGeometry(1, 16, 10);
  body.add(
    mesh(new THREE.CapsuleGeometry(0.27, 0.36, 6, 16), jacket, 0, 1.1, 0, 0.97, 1, 0.86), // the puffer
    mesh(new THREE.TorusGeometry(0.2, 0.05, 8, 16), jacket, 0, 1.05, 0, 1.25, 1, 1.05).rotateX(Math.PI / 2), // a quilted band
    mesh(ball, jacket, 0, 1.36, 0, 0.34, 0.11, 0.15), // shoulders
    mesh(new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), jacket, 0, 1.69, 0.03, 0.17, 0.2, 0.19), // the hood, up
    mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.13, 16), snood, 0, 1.57, -0.005), // the snood, up over his chin
  );
  for (const arm of arms) arm.add(mesh(new THREE.CapsuleGeometry(0.07, 0.36, 4, 10), jacket, 0, -0.24, 0));
  const knife = new THREE.Group();
  knife.name = 'knife';
  knife.visible = false;
  knife.position.set(0, -0.62, 0);
  knife.add(
    mesh(new THREE.BoxGeometry(0.028, 0.11, 0.032), mat('#141414', 0.6), 0, -0.03, 0), // handle
    mesh(new THREE.BoxGeometry(0.007, 0.2, 0.038), new THREE.MeshStandardMaterial({ color: '#d4d8dc', metalness: 0.85, roughness: 0.25 }), 0, -0.18, 0.004), // blade
  );
  arms[1].add(knife);
  return knife;
}
