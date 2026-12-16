import { applyPose, resetPose } from '../../characters/poses.js';

/**
 * Lano joins in. Press L near him and he tags along. While you're on something he
 * helps: pushes your swing, takes the other end of the see-saw, rides the next springer,
 * spins the roundabout, sits next to you on a bench, or stands and watches. Press L again
 * and he wanders back to the cage. Once Bounce takes him over while a match is on.
 */
export class Buddy {
  constructor(kit, npc) {
    this.kit = kit;
    this.npc = npc;
    this.state = 'free'; // free | follow | home
    this.job = null;
    this.ready = false; // got to where the job is done
    this.mounted = null; // { item, slot } when sat on something
    this.stuck = 0;
    this.cool = 0;
    this.pushT = 0;
    this.lineCool = 0;
    this.a = {};
  }

  get following() {
    return this.state === 'follow';
  }

  say(line) {
    if (this.lineCool > 0 || !line) return;
    this.lineCool = 4;
    this.kit.hud.say(this.npc.name, Array.isArray(line) ? line[Math.floor(Math.random() * line.length)] : line);
  }

  toggle() {
    const npc = this.npc;
    if (!npc) return;
    if (this.kit.football?.inMatch) { this.kit.hud.toast('Lano is busy playing Once Bounce.'); return; }
    if (this.state !== 'follow') {
      const d = npc.object.position.distanceTo(this.kit.player.position);
      if (d > 25) { this.kit.hud.toast(`${npc.name} is too far away to hear you. He hangs about by the football cage.`, 3500); return; }
      this.state = 'follow';
      npc.controlled = true;
      this.lineCool = 0;
      this.say(['Go on then, I\'ll come with you.', 'Yeah, go on. Where are we going?']);
      this.setJob(this.kit.ride?.buddyJob?.() || null);
    } else {
      this.dismount();
      this.state = 'home';
      this.job = null;
      this.lineCool = 0;
      this.say('Right, I\'m off back to the cage. Shout if you need me.');
    }
  }

  /** What to do while the player is on something (null: just follow). */
  setJob(job) {
    if (this.state !== 'follow') return;
    this.dismount();
    this.job = job;
    this.ready = false;
    this.pushing = false;
    if (job?.say) { this.lineCool = 0; this.say(job.say); }
  }

  dismount() {
    if (!this.mounted) return;
    const { item, slot } = this.mounted;
    if (item.occ[slot] === 'lano') item.occ[slot] = null;
    this.mounted = null;
    resetPose(this.npc.character);
    // step off to the side of the seat
    const p = this.npc.object.position, w = this.kit.world;
    const f = w.collision.findFreeSpot(p.x + Math.sin(this.npc.facing) * 0.8, p.z + Math.cos(this.npc.facing) * 0.8, 0.35);
    p.set(f.x, w.heightAt(f.x, f.z), f.z);
  }

  /** Released (Once Bounce took him, or the kit was told to stop). */
  release() {
    this.dismount();
    this.state = 'free';
    this.job = null;
    const npc = this.npc;
    if (!npc) return;
    // out of any pose (pushing a swing, sat on a seat): otherwise he'd carry it round the court
    npc.pose = null;
    resetPose(npc.character);
    // back to his own wandering, unless a match on this machine is playing him (an online match
    // doesn't: left controlled, he'd stand frozen for good)
    if (!this.kit.football?.plays?.(npc)) npc.controlled = false;
  }

  update(dt) {
    const npc = this.npc;
    if (!npc) return;
    this.lineCool -= dt;
    if (npc.down || npc.reel) return; // knocked over (a car, a kick) or staggering: picks up where they were once they're back up
    if (this.kit.football?.inMatch) { if (this.state !== 'free') this.release(); return; }
    if (this.state === 'free') return;
    npc.controlled = true;
    const pos = npc.object.position, player = this.kit.player.position;
    let pose = null, speed = 0;
    const a = this.a;

    if (this.state === 'home') {
      if (this.walkTo(npc.home.x, npc.home.y, dt)) {
        this.state = 'free';
        npc.controlled = false;
        npc.target = null;
        npc.driveSpeed = 0;
      }
      return;
    }

    const job = this.kit.ride ? this.job : null;
    if (!job) {
      if (this.mounted) this.dismount();
      // tag along behind and to the left
      const f = this.kit.player.facing, fx = -Math.sin(f), fz = -Math.cos(f);
      const tx = player.x - fx * 1.7 - fz * 1.0, tz = player.z - fz * 1.7 + fx * 1.0;
      if (Math.hypot(tx - pos.x, tz - pos.z) > 0.8 || Math.hypot(player.x - pos.x, player.z - pos.z) > 3.5) this.walkTo(tx, tz, dt);
      else { npc.driveSpeed = 0; this.face(player.x, player.z); }
    } else if (job.kind === 'mount') {
      if (!this.mounted) {
        if (!job.item.free(job.slot)) { this.job = { kind: 'watch' }; return; }
        job.item.anchor(job.slot, a);
        if (this.walkTo(a.x, a.z, dt, 1.2)) { job.item.occ[job.slot] = 'lano'; this.mounted = { item: job.item, slot: job.slot }; }
      }
      if (this.mounted) {
        job.item.anchor(job.slot, a);
        pos.set(a.x, a.y, a.z);
        npc.facing = a.facing;
        npc.driveSpeed = 0;
        pose = a.pose;
      }
    } else if (job.kind === 'push') {
      if (!this.ready) this.ready = this.walkTo(job.x, job.z, dt);
      else { npc.facing = job.facing; npc.driveSpeed = 0; pose = job.act(dt, this); }
    } else if (job.kind === 'run') {
      if (!this.ready) this.ready = this.walkTo(job.x, job.z, dt);
      else {
        const r = job.update(dt, this);
        pos.set(r.x, this.kit.world.heightAt(r.x, r.z), r.z);
        npc.facing = r.facing;
        npc.driveSpeed = r.speed;
        pose = r.pose;
        speed = r.speed;
      }
    } else {
      // watch from a couple of metres away
      const dx = pos.x - player.x, dz = pos.z - player.z, d = Math.hypot(dx, dz) || 1;
      if (d > 4 || d < 1.5) this.walkTo(player.x + (dx / d) * 2.6, player.z + (dz / d) * 2.6, dt);
      else { npc.driveSpeed = 0; this.face(player.x, player.z); }
      if (Math.random() < dt * 0.05) this.say(['Go on!', 'Nice one!', 'Careful!', 'Show-off.']);
    }

    // pose after Npc.update has run the character's walk cycle this frame
    npc.pose = pose;
    if (pose) applyPose(npc.character, pose, { pitch: this.mounted ? a.pitch : 0, roll: this.mounted ? a.roll : 0, facing: npc.facing, t: this.kit.t, hands: this.mounted ? a.hands : 'lap', moving: speed });
    else resetPose(npc.character);
  }

  face(x, z) {
    const p = this.npc.object.position;
    this.npc.facing = Math.atan2(-(x - p.x), -(z - p.z));
  }

  /** One step towards (x, z); true once there. Pops over anything he gets stuck behind. */
  walkTo(x, z, dt, near = 0.3) {
    const npc = this.npc, pos = npc.object.position, w = this.kit.world;
    const dx = x - pos.x, dz = z - pos.z, d = Math.hypot(dx, dz);
    if (d < near) { npc.driveSpeed = 0; this.stuck = 0; return true; }
    const sp = d > 8 ? 6.5 : d > 2.5 ? 4 : 2.4, step = Math.min(d, sp * dt);
    npc.collider.disabled = true;
    let res = w.collision.resolve(pos.x + (dx / d) * step, pos.z + (dz / d) * step, 0.35);
    npc.collider.disabled = false;
    const gy = w.heightAt(res.x, res.z);
    if (gy - pos.y > 0.45) res = { x: pos.x, z: pos.z };
    const moved = Math.hypot(res.x - pos.x, res.z - pos.z);
    this.stuck = moved < step * 0.3 ? this.stuck + dt : Math.max(0, this.stuck - dt);
    if (this.stuck > 1.2 || d > 40) {
      const f = w.collision.findFreeSpot(x, z, 0.35);
      pos.set(f.x, w.heightAt(f.x, f.z), f.z);
      this.stuck = 0;
      npc.driveSpeed = 0;
      return Math.hypot(f.x - x, f.z - z) < Math.max(near, 0.6);
    }
    pos.set(res.x, w.heightAt(res.x, res.z), res.z);
    npc.facing = Math.atan2(-dx, -dz);
    npc.driveSpeed = sp;
    return false;
  }
}
