import * as THREE from 'three';
import { applyPose, resetPose } from '../../characters/poses.js';
import { FIT, pedalAt } from './types.js';

/**
 * Puts a character on a bike: hips on the saddle, back leaning forwards, hands on the grips and feet
 * on the pedals as they go round and the bars turn. It starts from the Sit pose; a rigged model's
 * arms and legs are then reached to the bike (two-bone IK), the simple styles just swing theirs.
 * Every joint is set outright, never added to, because the mixer leaves bones alone while their
 * clip isn't changing. Call after character.update(dt, { pose: 'Sit' }) with the bike already placed.
 */
export function poseRider(character, v) {
  const kind = v.type.kind || (v.type.electric ? 'surron' : 'pedal'), fit = FIT[kind], root = character.object;
  // (the chassis: the bike less its wheelie, which tips it up about the back tyre)
  const g = v.chassis || v.group, up = v.chassis ? v.chassis.rotation.x : 0;
  const crank = v.crank;
  applyPose(character, 'Sit', { pitch: v.group.rotation.x + up, facing: v.group.rotation.y, roll: v.group.rotation.z, hands: 'handles' });
  v.group.updateWorldMatrix(true, true);
  // the character hangs off its own parent (the player, or someone online): put its root on the saddle
  root.parent.updateWorldMatrix(true, false);
  root.position.copy(root.parent.worldToLocal(g.localToWorld(_t.set(...fit.seat))));
  const rig = character.rig;
  if (!rig) {
    const swing = fit.crankLength ? Math.sin(crank) * 0.3 : 0;
    if (character.legs) { character.legs[0].rotation.x = 0.95 - swing; character.legs[1].rotation.x = 0.95 + swing; }
    return;
  }
  const b = bones(rig);
  if (!b) return;
  // on the back wheel the rider hangs on at arm's length and sits more upright than the bike, still
  // looking ahead (the torso comes forward over the tank by most of the wheelie, the head the rest)
  b.spine.quaternion.setFromAxisAngle(X, fit.lean * 0.6 + up * 0.4);
  b.chest.quaternion.setFromAxisAngle(X, fit.lean * 0.4 + up * 0.2);
  b.neck.quaternion.setFromAxisAngle(X, -fit.lean * 0.45 + up * 0.2);
  b.head.quaternion.setFromAxisAngle(X, -fit.lean * 0.35 + up * 0.15); // (looking where you're going)
  root.updateWorldMatrix(false, true);
  g.matrixWorld.extractBasis(_right, _up, _fwd);
  _fwd.negate();
  _hint.copy(_fwd).add(_up).normalize(); // the front of every limb bone faces this way, from hanging down to straight out
  for (const limb of b.arms) {
    const s = sideOf(limb.upper, g);
    v.model.grip(s, _target).addScaledVector(_up, 0.02).addScaledVector(_fwd, -0.05);
    _pole.copy(_up).multiplyScalar(-0.8).addScaledVector(_right, s).addScaledVector(_fwd, -0.2).normalize();
    reach(limb, _target, _pole);
  }
  for (const limb of b.legs) {
    const s = sideOf(limb.upper, g);
    g.localToWorld(_target.set(...pedalAt(fit, s, crank, _p))).addScaledVector(_up, 0.1).addScaledVector(_fwd, -0.07); // (the ankle: above and behind the ball of the foot)
    _pole.copy(_fwd).addScaledVector(_up, 0.6).addScaledVector(_right, s * 0.12).normalize();
    reach(limb, _target, _pole);
    // the sole stays level on the pedal
    _y.copy(_fwd).addScaledVector(_up, -0.42).normalize();
    aim(limb.end, _y, _up);
  }
}

/** Off the bike: upright again, and every bone back to what the clips say. */
export function clearRider(character) {
  if (!character) return;
  resetPose(character);
  character.object.position.set(0, 0, 0);
  character.rig?.mixer.stopAllAction(); // (it starts whatever's due again on the next update)
}

/** A two-bone limb's joint: how far along from the root to the target, and how far out, the elbow or knee goes. */
export function elbow(l1, l2, dist) {
  const d = Math.max(Math.abs(l1 - l2) + 1e-3, Math.min(l1 + l2 - 1e-3, dist));
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  return { d, along, out: Math.sqrt(Math.max(0, l1 * l1 - along * along)) };
}

function bones(rig) {
  if (rig.riderBones !== undefined) return rig.riderBones;
  const get = (n) => rig.object.getObjectByName(n);
  const limb = (a, b, c) => ({ upper: get(a), lower: get(b), end: get(c) });
  const b = {
    spine: get('spine'), chest: get('chest'), neck: get('neck'), head: get('head'),
    arms: ['L', 'R'].map((s) => limb(`upper_arm_${s}`, `forearm_${s}`, `hand_${s}`)),
    legs: ['L', 'R'].map((s) => limb(`thigh_${s}`, `shin_${s}`, `foot_${s}`)),
  };
  const all = [b.spine, b.chest, b.neck, b.head, ...[...b.arms, ...b.legs].flatMap((l) => [l.upper, l.lower, l.end])];
  return (rig.riderBones = all.every(Boolean) ? b : null); // (some other skeleton: it just sits)
}

const sideOf = (bone, g) => (g.worldToLocal(bone.getWorldPosition(_a)).x < 0 ? -1 : 1);

function reach({ upper, lower, end }, target, pole) {
  upper.getWorldPosition(_a);
  const l1 = _b.setFromMatrixPosition(lower.matrixWorld).distanceTo(_a), l2 = _c.setFromMatrixPosition(end.matrixWorld).distanceTo(_b);
  _dir.copy(target).sub(_a);
  const e = elbow(l1, l2, _dir.length());
  _dir.normalize();
  _out.copy(pole).addScaledVector(_dir, -pole.dot(_dir)).normalize();
  _b.copy(_a).addScaledVector(_dir, e.along).addScaledVector(_out, e.out); // the joint
  _c.copy(_a).addScaledVector(_dir, e.d);
  aim(upper, _y.copy(_b).sub(_a).normalize(), _hint);
  aim(lower, _y.copy(_c).sub(_b).normalize(), _hint);
}

/** Points a bone's length (+y) along `dir` in the world, its front (+z) as near `front` as it goes. */
function aim(bone, dir, front) {
  _z.copy(front).addScaledVector(dir, -front.dot(dir)).normalize();
  _x.crossVectors(dir, _z);
  _q.setFromRotationMatrix(_m.makeBasis(_x, dir, _z));
  bone.parent.getWorldQuaternion(_pq).invert();
  bone.quaternion.copy(_pq.multiply(_q));
  bone.updateWorldMatrix(false, true);
}

const X = new THREE.Vector3(1, 0, 0);
const _p = [0, 0, 0], _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _pq = new THREE.Quaternion();
const [_t, _a, _b, _c, _x, _y, _z, _dir, _out, _up, _fwd, _right, _hint, _target, _pole] = Array.from({ length: 15 }, () => new THREE.Vector3());
