import * as THREE from 'three';

const _dir = new THREE.Vector3();
const _goal = new THREE.Vector3();
const _focus = new THREE.Vector3();
const _lead = new THREE.Vector3();
const SHOULDER = 0.38; // metres to the right of the player's head (on foot)
const LEAD_TIME = 0.11; // seconds of travel the framing looks ahead
const THIN_POST = 0.2; // m: on foot, posts thinner than this don't pull the camera in

/**
 * Third-person orbit camera.
 *  - look input is smoothed (no jerky mouse steps) and zoom eases in/out
 *  - after a moment without manual looking, it drifts back behind the player as they walk
 *  - it pulls in in front of buildings, tree trunks and tall props, so it never clips
 *    into scenery, then eases back out once the view is clear
 *  - the follow point lags slightly behind the player for a softer, more natural feel
 *  - cinematic framing on foot: the view sits a little over the right shoulder (the player
 *    is framed just left of centre) and leads slightly in the direction of travel; sprinting
 *    widens the view a touch. All three ease in and out, and are off in a car or a locked view.
 *    The shoulder offset backs off to zero when it would put the camera into a building.
 */
export class FollowCamera {
  constructor(camera, world) {
    this.camera = camera;
    this.world = world;
    this.yaw = 0;
    this.pitch = 0.28;
    this.goalYaw = 0;
    this.goalPitch = 0.28;
    this.distance = 7.5;
    this.zoomGoal = 7.5;
    this.minDistance = 2.2;
    this.maxDistance = 60;
    this.currentDistance = this.distance;
    this.target = new THREE.Vector3();
    this.idleLook = 10;
    this.bob = 0;
    this.view = null; // a locked mini-game view (see setView)
    this.vehicle = null; // driving: further back, higher, swings in behind the car quicker
    this.baseFov = camera.fov;
    this.shake = 0; // a knock from a crash, decays by itself
    this.shoulder = SHOULDER;
    this.lead = new THREE.Vector3();
    this.attract = false; // slow orbit behind the title menu (setAttract)
  }

  /**
   * Title-screen camera: while the menu is up before play starts, the view turns slowly round
   * the player, a little wider and lower, through the usual collision checks. Off: it swings
   * back behind the player with the zoom and pitch from before.
   */
  setAttract(on) {
    if (on === this.attract) return;
    if (on) this.savedAttract = { pitch: this.goalPitch, zoom: this.zoomGoal };
    else if (this.savedAttract) {
      this.goalPitch = this.savedAttract.pitch;
      this.zoomGoal = this.savedAttract.zoom;
      this.recentre = true;
    }
    this.attract = on;
  }

  /** Driving mode on (a vehicle with .speed) or off (null). */
  setVehicle(vehicle) {
    if (vehicle && !this.vehicle) {
      this.savedZoom = this.zoomGoal;
      this.zoomGoal = Math.max(this.zoomGoal, vehicle.bike ? 7 : vehicle.type?.length > 4.5 ? 11 : 9.5);
      this.goalPitch = Math.min(this.goalPitch, 0.3);
    } else if (!vehicle && this.vehicle) {
      this.zoomGoal = this.savedZoom ?? 7.5;
    }
    this.vehicle = vehicle;
    this.idleLook = 10;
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
    this.lead.set(0, 0, 0);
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
    if (this.attract) {
      this.goalYaw += dt * 0.07;
      this.goalPitch = 0.16;
      this.zoomGoal = 12;
    } else if (this.recentre) {
      this.recentre = false;
      let diff = player.facing - this.goalYaw;
      this.goalYaw += Math.atan2(Math.sin(diff), Math.cos(diff));
    }

    // Ease back behind the player while they walk forwards and the user isn't steering the view.
    const mv = input.move;
    if (this.vehicle) {
      // behind the car whenever you're not looking around (also when braking or reversing)
      if (this.idleLook > 0.7) {
        // in a slide, look partly where the car is going rather than where its nose points
        let heading = player.facing;
        const v = player.velocity;
        if (v && player.speed > 5 && -Math.sin(heading) * v.x - Math.cos(heading) * v.z > 0) {
          const d = Math.atan2(-v.x, -v.z) - heading;
          heading += Math.atan2(Math.sin(d), Math.cos(d)) * 0.55;
        }
        let diff = heading - this.goalYaw;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        this.goalYaw += diff * (1 - Math.exp(-2.6 * dt)) * Math.min(1, 0.25 + player.speed / 6);
      }
    } else if (this.idleLook > 1.4 && player.speed > 1 && mv.y >= -0.1) {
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
    const bobY = this.vehicle ? 0 : Math.sin(this.bob) * 0.025 * Math.min(1, player.speed / 4);
    _goal.set(player.position.x, player.position.y + (this.vehicle ? 1.7 : 1.45) + bobY, player.position.z);
    // in a car the follow point keeps up (no lag that lets the car run away from the camera)
    this.target.lerp(_goal, 1 - Math.exp(-(this.vehicle ? 18 : 11) * dt));
    if (this.target.distanceTo(_goal) > 20) this.target.copy(_goal); // after teleports

    const cp = Math.cos(this.pitch);
    _dir.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
    const col = this.world.collision;

    // Framing point: over the shoulder (camera-right is (cos yaw, 0, -sin yaw)) and a little
    // ahead of where the player is heading.
    const onFoot = !this.vehicle;
    const v = player.velocity;
    _lead.set(onFoot && v ? v.x * LEAD_TIME : 0, 0, onFoot && v ? v.z * LEAD_TIME : 0);
    if (_lead.lengthSq() > 0.64) _lead.setLength(0.8);
    this.lead.lerp(_lead, 1 - Math.exp(-2.5 * dt));
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    // narrower on portrait screens, where the same offset would push the player far off centre
    let shoulderGoal = onFoot ? SHOULDER * Math.min(1, this.camera.aspect / 1.4) : 0;
    if (shoulderGoal && col.blocksCamera(this.target.x + rx * shoulderGoal, this.target.y, this.target.z + rz * shoulderGoal, 0.25)) shoulderGoal = 0;
    this.shoulder += (shoulderGoal - this.shoulder) * (1 - Math.exp(-4 * dt));
    _focus.set(this.target.x + rx * this.shoulder + this.lead.x, this.target.y, this.target.z + rz * this.shoulder + this.lead.z);

    // March out from the framing point; stop short of anything solid.
    let allowed = this.distance;
    for (let d = 0.4; d <= this.distance; d += 0.25) {
      const x = _focus.x + _dir.x * d, y = _focus.y + _dir.y * d, z = _focus.z + _dir.z * d;
      // thin things don't yank the camera in: in a car lamp posts, bollards and thin trunks flashing
      // past; on foot posts and poles (a monkey-bar upright behind you put the camera in your head)
      if (y < (this.world.heightAt?.(x, z) ?? 0) + 0.25 || col.blocksCamera(x, y, z, 0.32, this.vehicle ? 0.5 : THIN_POST)) {
        allowed = Math.max(0.6, d - 0.35);
        break;
      }
    }
    // Pull in fast, ease out slowly.
    const rate = allowed < this.currentDistance ? 30 : 3;
    this.currentDistance += (allowed - this.currentDistance) * (1 - Math.exp(-rate * dt));
    this.currentDistance = Math.min(this.currentDistance, allowed + 0.05);

    this.camera.position.copy(_focus).addScaledVector(_dir, this.currentDistance);
    const floor = (this.world.heightAt?.(this.camera.position.x, this.camera.position.z) ?? 0) + 0.35; // not into the hill behind you
    if (this.camera.position.y < floor) this.camera.position.y = floor;
    if (this.shake > 0.001) {
      const s = this.shake * 0.35;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.camera.position.z += (Math.random() - 0.5) * s;
      this.shake *= Math.exp(-7 * dt);
    }
    this.camera.lookAt(_focus);
    // a slightly wider view at speed (a car, or sprinting on foot)
    const fov = this.baseFov + (this.vehicle ? Math.min(14, Math.max(0, player.speed - 6) * 0.5) : Math.min(4, Math.max(0, player.speed - 5) * 1.2));
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-3 * dt));
      this.camera.updateProjectionMatrix();
    }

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
    // the sprint widening and any knock wear off here too (else a run into the cage keeps +4° all match)
    this.shake *= Math.exp(-7 * dt);
    if (Math.abs(this.camera.fov - this.baseFov) > 0.05) {
      this.camera.fov += (this.baseFov - this.camera.fov) * (1 - Math.exp(-3 * dt));
      this.camera.updateProjectionMatrix();
    }
    player.character?.setOpacity?.(1);
  }
}
