import * as THREE from 'three';

const _dir = new THREE.Vector3();
const _goal = new THREE.Vector3();

/**
 * Third-person orbit camera.
 *  - look input is smoothed (no jerky mouse steps) and zoom eases in/out
 *  - after a moment without manual looking, it drifts back behind the player as they walk
 *  - it pulls in in front of buildings, tree trunks and tall props, so it never clips
 *    into scenery, then eases back out once the view is clear
 *  - the follow point lags slightly behind the player for a softer, more natural feel
 */
export class FollowCamera {
  constructor(camera, world) {
    this.camera = camera;
    this.world = world;
    this.yaw = 0;
    this.pitch = 0.32;
    this.goalYaw = 0;
    this.goalPitch = 0.32;
    this.distance = 7.5;
    this.zoomGoal = 7.5;
    this.minDistance = 2.2;
    this.maxDistance = 60;
    this.currentDistance = this.distance;
    this.target = new THREE.Vector3();
    this.idleLook = 10;
    this.bob = 0;
    this.view = null; // a locked mini-game view (see setView)
  }

  /**
   * Locks the camera for a mini-game, or (null) hands it back to the player.
   * view: { yaw, pitch, distance, focus: (out: Vector3) => Vector3 } — a fixed direction and
   * distance; the camera only slides to keep `focus` (e.g. the court, both players and the
   * ball) in the middle of the picture. Mouse / touch look and zoom are ignored meanwhile.
   */
  setView(view) {
    if (view && !this.view) this.saved = { pitch: this.goalPitch, zoom: this.zoomGoal };
    if (!view && this.view && this.saved) {
      this.goalYaw = this.yaw;
      this.goalPitch = this.saved.pitch;
      this.zoomGoal = this.saved.zoom;
      this.idleLook = 0;
    }
    this.view = view;
  }

  /** Snap straight behind the player (after teleports / at start). */
  reset(player) {
    this.yaw = this.goalYaw = player.facing;
    this.target.set(player.position.x, player.position.y + 1.45, player.position.z);
    this.currentDistance = this.distance;
  }

  update(dt, player, input) {
    if (this.view) return this.updateView(dt, player, input);
    const { dx, dy, zoom } = input.consume();
    const looking = Math.abs(dx) + Math.abs(dy) > 0 || input.keyOrbit !== 0;
    this.goalYaw -= dx * 0.0048;
    this.goalPitch = THREE.MathUtils.clamp(this.goalPitch + dy * 0.0038, -0.2, 1.45);
    this.goalYaw += input.keyOrbit * 1.9 * dt;
    if (zoom) this.zoomGoal = THREE.MathUtils.clamp(this.zoomGoal * Math.pow(1.12, zoom), this.minDistance, this.maxDistance);
    this.idleLook = looking ? 0 : this.idleLook + dt;

    // Ease back behind the player while they walk forwards and the user isn't steering the view.
    const mv = input.move;
    if (this.idleLook > 1.4 && player.speed > 1 && mv.y >= -0.1) {
      let diff = player.facing - this.goalYaw;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      if (Math.abs(diff) < 2.2) this.goalYaw += diff * (1 - Math.exp(-0.9 * dt)) * Math.min(1, player.speed / 4);
    }

    // Smooth look + zoom
    const kLook = 1 - Math.exp(-20 * dt);
    this.yaw += (this.goalYaw - this.yaw) * kLook;
    this.pitch += (this.goalPitch - this.pitch) * kLook;
    this.distance += (this.zoomGoal - this.distance) * (1 - Math.exp(-10 * dt));

    // Follow point: shoulder height, slightly lagging, with a gentle bob while moving
    this.bob += dt * player.speed * 1.9;
    const bobY = Math.sin(this.bob) * 0.025 * Math.min(1, player.speed / 4);
    _goal.set(player.position.x, player.position.y + 1.45 + bobY, player.position.z);
    this.target.lerp(_goal, 1 - Math.exp(-11 * dt));
    if (this.target.distanceTo(_goal) > 20) this.target.copy(_goal); // after teleports

    const cp = Math.cos(this.pitch);
    _dir.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);

    // March out from the follow point; stop short of anything solid.
    const col = this.world.collision;
    let allowed = this.distance;
    for (let d = 0.4; d <= this.distance; d += 0.25) {
      const x = this.target.x + _dir.x * d, y = this.target.y + _dir.y * d, z = this.target.z + _dir.z * d;
      if (y < 0.25 || col.blocksCamera(x, y, z, 0.32)) {
        allowed = Math.max(0.6, d - 0.35);
        break;
      }
    }
    // Pull in fast, ease out slowly.
    const rate = allowed < this.currentDistance ? 30 : 3;
    this.currentDistance += (allowed - this.currentDistance) * (1 - Math.exp(-rate * dt));
    this.currentDistance = Math.min(this.currentDistance, allowed + 0.05);

    this.camera.position.copy(this.target).addScaledVector(_dir, this.currentDistance);
    if (this.camera.position.y < 0.35) this.camera.position.y = 0.35;
    this.camera.lookAt(this.target);

    // Fade the player model when the camera gets really close, instead of seeing inside it.
    player.character?.setOpacity?.(THREE.MathUtils.smoothstep(this.currentDistance, 0.7, 1.6));
  }

  updateView(dt, player, input) {
    input.consume(); // look / zoom input is ignored while the view is locked
    const v = this.view;
    let dyaw = v.yaw - this.yaw;
    dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    const k = 1 - Math.exp(-4 * dt); // a smooth swing into position, then steady
    this.yaw += dyaw * k;
    this.goalYaw = this.yaw;
    this.pitch += (v.pitch - this.pitch) * k;
    this.distance += (v.distance - this.distance) * k;
    this.currentDistance = this.distance;
    v.focus(_goal);
    this.target.lerp(_goal, 1 - Math.exp(-5 * dt));
    const cp = Math.cos(this.pitch);
    _dir.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
    this.camera.position.copy(this.target).addScaledVector(_dir, this.distance);
    this.camera.lookAt(this.target);
    player.character?.setOpacity?.(1);
  }
}
