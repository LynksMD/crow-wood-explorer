import * as THREE from 'three';
import { SwingSet, SeeSaw, Roundabout, Springer, Seats, benchDef } from './equipment.js';
import { SeatRide, Slide, MonkeyBars, Porthole, ArchFrame, Climber } from './rides.js';
import { Skateboard } from './Skateboard.js';
import { Buddy } from './Buddy.js';
import { Hideout, LeafPuffs } from '../hide/Hideout.js';
import * as geo from './geometry.js';
import { applyPose, resetPose } from '../../characters/poses.js';
import { sfx } from '../sfx.js';

const TYPES = { swing: SwingSet, seesaw: SeeSaw, roundabout: Roundabout, springer: Springer, seats: Seats, slide: Slide, monkeybars: MonkeyBars, porthole: Porthole, arch: ArchFrame, climber: Climber, skateboard: Skateboard, hide: Hideout };
const SHOW_WITHIN = 160; // m: moving parts further away than this aren't drawn

/**
 * Everything in the parks you can use: swings, see-saw, roundabout, springers, slide,
 * monkey bars and climbing wall, the porthole panel, the rope frame and its nest swing, the
 * timber climbing trail, the skateboard, and every bench (see equipment.js, rides.js,
 * Skateboard.js). The equipment's frames are part of the static world (world/park.js and
 * world/landmarks.js list what moves in world.playDefs); the moving parts live here.
 *
 * Each frame, update() runs the equipment, then either the player's current ride (on a
 * swing, up a ladder…) or the nearest thing to use ("F sit on the swing"). It returns the
 * prompt to show. Lano joins in with L (Buddy.js). Online, other players' rides come in with
 * their position (`r`/`ra` in the `st` message) and shared state (see-saw, roundabout) in
 * `play` messages.
 */
export class PlayKit {
  constructor({ world, scene, player, hud, profile, football = null, lano = null, vehicles = null }) {
    this.world = world;
    this.vehicles = vehicles; // bins and pedestrians a skater runs into (Skateboard.js)
    this.player = player;
    this.hud = hud;
    this.profile = profile;
    this.football = football;
    this.uniforms = world.uniforms;
    this.online = null;
    this.group = new THREE.Group();
    this.group.name = 'playground';
    scene.add(this.group);
    this.items = [];
    this.byId = new Map();
    const counts = {};
    const add = (def) => {
      const Type = TYPES[def.type];
      if (!Type) return;
      // a playground past the edge of the map can't be reached (the same for every player, so ids still match)
      const b = world.bounds, x = def.x ?? def.seats?.[0]?.x, z = def.z ?? def.seats?.[0]?.z;
      if (b && (x < b.minX + 3 || x > b.maxX - 3 || z < b.minZ + 3 || z > b.maxZ - 3)) return;
      const id = `${def.type}:${(counts[def.type] = (counts[def.type] ?? -1) + 1)}`;
      const item = new Type(this, def, id);
      this.items.push(item);
      this.byId.set(id, item);
    };
    for (const def of world.playDefs || []) add(def);
    for (const b of world.benches || []) add(benchDef(b));
    this.ride = null;
    this.spot = null;
    this.t = 0;
    this.cullTimer = 0;
    this.near = this.items;
    this.a = {};
    this.b = {};
    this.touch = { f: '', jump: '' };
    this.buddy = new Buddy(this, lano);
    // hide and seek (src/game/hide): the dens, log piles and bushes are items here; the game
    // that's on (against Lano, or the lobby's) is hideGame, and leaves fly off them in puffs
    this.hideouts = this.items.filter((it) => it.type === 'hide');
    this.hideGame = null;
    this.puffs = new LeafPuffs(this.group);
    this.remoteSeats = new Map(); // remote id → { item, slot }
    this.remoteBoards = new Map(); // remote id → board mesh
  }

  get riding() {
    return !!this.ride;
  }

  /* ------------------------------------------------------------ getting on and off */

  start(ride) {
    if (this.ride && this.ride !== ride) this.ride.end?.();
    const first = !this.ride;
    this.ride = ride;
    const a = this.player.attached || this.player.attach(ride.pose);
    a.pose = ride.pose;
    this.place();
    // Lano: a new thing to help with (climbing routes keep whatever he was doing)
    if (first || ride.buddyJob) this.buddy.setJob(ride.buddyJob?.() || { kind: 'watch' });
  }

  startSeat(item, slot) {
    if (slot < 0 || !item.free(slot)) return;
    this.start(new SeatRide(this, item, slot));
  }

  /** Off whatever you're on, standing at [x, z] (on the ground or a deck) facing `facing`. */
  stand([x, z], facing = this.player.facing) {
    this.end();
    this.player.detach();
    this.player.teleport(x, z, facing);
  }

  /** Off with a velocity: flying until you land, then onLand(position). */
  fling(vx, vy, vz, onLand = null) {
    this.end();
    this.player.launch(vx, vy, vz, (pos) => { sfx.land?.(); onLand?.(pos); });
  }

  end() {
    const r = this.ride;
    this.ride = null;
    r?.end?.();
    this.buddy.setJob(null);
  }

  /** Get off straight away (travelling, a match starting, the menu): standing where you are. */
  leave() {
    if (!this.ride) return;
    const p = this.player.position;
    this.stand([p.x, p.z]);
  }

  place() {
    const a = this.ride.anchor(Object.assign(this.a, { rate: 1 })), p = this.player; // (rate: only the climbs set it)
    p.position.set(a.x, a.y, a.z);
    p.facing = a.facing;
    Object.assign(p.attached, { pose: a.pose, pitch: a.pitch, roll: a.roll, hands: a.hands, speed: a.speed, rate: a.rate ?? 1 });
  }

  /* ------------------------------------------------------------ per frame */

  /**
   * @param ctx { input, fPressed, spacePressed, busy } busy: something else has the F key (the ball, a gate, a match)
   * @returns the prompt to show ('' for none)
   */
  update(dt, { input, fPressed, spacePressed, busy = false }) {
    this.t += dt;
    this.cull(dt);
    for (const it of this.near) it.update(dt);
    const frozen = this.player.frozen;
    const ctx = { move: frozen ? { x: 0, y: 0 } : input.move, f: !frozen && fPressed, space: !frozen && spacePressed };
    let prompt = '';
    this.touch.f = this.touch.jump = '';
    if (this.ride) {
      if (!this.player.attached) this.player.attach(this.ride.pose);
      prompt = this.ride.control(dt, ctx) || '';
      if (this.ride) {
        this.place();
        this.touch.f = 'Off';
        this.touch.jump = /Space/.test(prompt) ? (/ollie/i.test(prompt) ? 'Ollie' : /push/i.test(prompt) ? 'Push' : 'Jump') : '';
      }
    } else if (!busy && !this.player.vault) {
      const spot = this.player.grounded ? this.nearestSpot() : null;
      this.spot = spot;
      if (spot) {
        prompt = `F ${spot.label}`;
        this.touch.f = spot.item?.type === 'hide' ? (spot.label.startsWith('look') ? 'Look' : 'Hide') : 'Use';
        if (ctx.f) spot.act();
      }
    }
    this.buddy.update(dt);
    this.puffs.update(dt);
    return prompt;
  }

  /** The closest thing within reach to use (and free to use). */
  nearestSpot() {
    const p = this.player.position;
    let best = null, bd = Infinity;
    for (const it of this.near) {
      if (Math.abs(p.x - it.x) > it.radius + 3 || Math.abs(p.z - it.z) > it.radius + 3) continue;
      for (const s of it.spots) {
        if (Math.abs(p.y - s.y) > 0.5) continue;
        const d = Math.hypot(p.x - s.x, p.z - s.z);
        if (d > s.r || d >= bd) continue;
        if (s.slot !== null && s.slot !== undefined && !it.free(s.slot)) continue;
        if (s.when && !s.when()) continue;
        best = s; bd = d;
      }
      const ds = it.dynamicSpot?.(p.x, p.z, p.y);
      if (ds && ds.dist < bd) { best = ds; bd = ds.dist; }
    }
    return best;
  }

  /** Only run and draw the equipment near the player. */
  cull(dt) {
    this.cullTimer -= dt;
    if (this.cullTimer > 0) return;
    this.cullTimer = 0.5;
    const p = this.player.position;
    this.near = this.items.filter((it) => {
      const near = Math.hypot(p.x - it.x, p.z - it.z) < SHOW_WITHIN + it.radius || it.occ.some(Boolean) || it.riding;
      if (it.group) it.group.visible = near;
      if (it.mesh) it.mesh.visible = near;
      return near;
    });
  }

  nearest(type, from, within, ok = () => true) {
    let best = null, bd = within;
    for (const it of this.items) {
      if (it.type !== type || !ok(it)) continue;
      const d = Math.hypot(it.x - from.x, it.z - from.z);
      if (d < bd) { bd = d; best = it; }
    }
    return best;
  }

  /** Lano: tag along / go home (the L key). */
  toggleBuddy() {
    this.buddy.toggle();
  }

  /** Near Lano and he isn't with you: the talk prompt mentions L. */
  get buddyHint() {
    return this.buddy.npc && !this.buddy.following && !this.football?.inMatch ? ' · L: ask him to come and play' : '';
  }

  /* ------------------------------------------------------------ records */

  /** Keeps your best (Profile progress, saved with your Once Bounce stats). */
  record(key, value, label, unit, digits = 1, quiet = false) {
    this.onRecord?.(key, value); // every attempt counts towards challenges (src/game/ChallengeBoard.js)
    const fmt = (v) => v.toFixed(digits);
    const p = this.profile.data.progress, best = p[key] || 0;
    if (value > best + 1e-6) {
      p[key] = Math.round(value * 100) / 100;
      this.profile.store();
      this.profile.onChange?.();
      this.hud.banner('New record!', `${label}: ${fmt(value)}${unit}${best ? ` (was ${fmt(best)}${unit})` : ''}`, 'you', 2600);
      sfx.bonus?.();
    } else if (!quiet) {
      this.hud.pop(`${label}: ${fmt(value)}${unit} · best ${fmt(best)}${unit}`, 'good');
    }
  }

  /** "Swing jump 5.2 m · Slide 9.8 mph …" for the help panel. */
  recordsText() {
    const p = this.profile.data.progress, out = [];
    if (p.swingJump) out.push(`Swing jump ${p.swingJump.toFixed(1)} m`);
    if (p.megaSwing) out.push(`Mega swing ${p.megaSwing.toFixed(1)} m`);
    if (p.megaFlips) out.push(`Most flips stuck ${p.megaFlips}`);
    if (p.slideSpeed) out.push(`Slide ${p.slideSpeed.toFixed(1)} mph`);
    if (p.roundaboutSpins) out.push(`Roundabout ${p.roundaboutSpins} spins`);
    if (p.monkeyBars) out.push(`Monkey bars crossed ${p.monkeyBars}×`);
    if (p.skateAir) out.push(`Skate air ${p.skateAir.toFixed(2)} s`);
    if (p.skateSpin) out.push(`Skate spin ${p.skateSpin}°`);
    return out.join(' · ');
  }

  /* ------------------------------------------------------------ online */

  /** What I'm on, for my `st` message: { r, ra } or null. */
  netRide() {
    return this.ride?.net?.() || null;
  }

  /** Shared state (see-saw tilt, roundabout spin) to everyone, a few times a second at most. */
  share(item) {
    if (!this.online?.active || !item.netState) return;
    if (this.t - (item.sharedAt || -1) < 0.2) return;
    item.sharedAt = this.t;
    this.online.sendPlay(item.id, item.netState().map((n) => Math.round(n * 1000) / 1000));
  }

  onPlay(m) {
    this.byId.get(m.id)?.applyNet?.(m.s);
  }

  /** After the lobby has moved everyone: put other players on their seats and in their poses. */
  afterNet() {
    for (const [id, o] of this.remoteSeats) if (o.item.occ[o.slot] === `r:${id}`) o.item.occ[o.slot] = null;
    this.remoteSeats.clear();
    const seen = new Set();
    for (const r of this.online?.remotes?.values() || []) {
      if (!r.character) continue;
      if (r.onBike) { r.pose = null; continue; } // (sat on it by Vehicles.seatRemote, not a pose to undo)
      const ride = r.ride;
      let pose = null;
      if (ride && /^[a-z]+:\d+\/\d$/.test(ride)) {
        const [id, s] = ride.split('/'), slot = Number(s), item = this.byId.get(id);
        if (item && (!item.occ[slot] || item.occ[slot] === `r:${r.id}`)) {
          item.occ[slot] = `r:${r.id}`;
          this.remoteSeats.set(r.id, { item, slot });
          item.applyRide?.(slot, r.rideA);
          const a = item.anchor(slot, this.b);
          r.object.position.set(a.x, a.y, a.z);
          pose = a.pose;
          applyPose(r.character, pose, { pitch: a.pitch, roll: a.roll, facing: a.facing, t: this.t, hands: a.hands });
          // in a hiding spot during hide and seek: out of sight, name and all
          if (item.type === 'hide' && this.hideGame?.on) { r.character.object.visible = false; r.labelHidden = true; }
        }
      } else if (ride && ride.startsWith('p:')) {
        pose = ride.slice(2);
        applyPose(r.character, pose, { facing: r.rideA?.[0] ?? r.facing, pitch: r.rideA?.[1] || 0, t: this.t, moving: r.speed > 0.2 ? 1 : 0 });
      } else if (ride === 'skate') {
        pose = 'Skate';
        const yaw = r.rideA?.[0] ?? r.facing, pitch = r.rideA?.[1] || 0;
        let board = this.remoteBoards.get(r.id);
        if (!board) { board = geo.meshOf(geo.skateboard, this.uniforms); this.group.add(board); this.remoteBoards.set(r.id, board); }
        board.visible = true;
        board.position.set(r.object.position.x, r.object.position.y - 0.1, r.object.position.z);
        board.rotation.set(pitch, yaw, 0, 'YXZ');
        seen.add(r.id);
        applyPose(r.character, pose, { facing: yaw, pitch, t: this.t });
      }
      if (!pose && r.character.posed) resetPose(r.character);
      r.pose = pose;
    }
    for (const [id, board] of this.remoteBoards) if (!seen.has(id)) board.visible = false;
  }
}
