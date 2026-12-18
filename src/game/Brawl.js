import { STRIKES, COMBO_DOWN, pickTarget, aimYaw, comboCount, strikeOutcome, ballKickYaw, STRUCK_SHOUTS, FLOORED_SHOUTS, UP_SHOUTS, LANO_SHOUTS, HANDBALL } from './strike.js';
import { BALL_RADIUS } from './Ball.js';
import { sfx } from './sfx.js';
import { feel } from './feel.js';
import { hitDamage } from './health.js';

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const KEY = { kick: 'k', punch: 'p' }; // on the wire (server/room.js onAct)
const KIND = { k: 'kick', p: 'punch' };

/**
 * Kicking (X) and punching (V) on foot, anywhere outside a match. (Grabbing, Y, is src/game/grapple:
 * it uses targets(), shout(), feedback() and hitBy() from here.) The numbers and who a strike reaches
 * are in strike.js.
 *
 *  - You swing at once, turning a little towards whoever's nearest in front (forgiving aim); the hit
 *    lands as the fist or foot gets there (STRIKES.windup), on whoever's in front of you then.
 *  - The characters (Lano and the rest, src/characters/Npc.js): a punch staggers them back, the
 *    third punch in a row or any kick puts them on the floor for a couple of seconds. They say so.
 *    Floor Lano while he's out with you and he goes home once he's back up.
 *  - The people on the pavements (src/game/life): the same, then they run off; anyone near who sees
 *    it runs too (Life.hitWalker, the 'fight' alarm). Dogs and crows are never hit.
 *  - The ball: the kick key next to it kicks it the way you kick (not where the camera looks, like F
 *    does); a punch at it is a soft knock and a "Handball!". People in reach come before the ball.
 *  - Online: everyone sees your kicks and punches, and a player you hit is knocked back a step on
 *    their own screen (Player.shove). Not while they're in a lobby game, in a car or on a ride.
 *
 * For other game code (the park keeper's showdown, src/game/DayNight.js):
 *  - addTarget({ object, radius, canHit(), onHit(kind, outcome) }): someone else who can be hit, aimed at
 *    and reached like a character; onHit gets strike.js's strikeOutcome (+ combo) and does the rest.
 *    Returns a function that takes them off the list again.
 *  - hitBy(kind, fromX, fromZ, { damage, by }): a character's punch or kick lands on you (knocked back
 *    away from that point, with the thump and the jolt) and takes `damage` off your health
 *    (src/game/health.js; a player's punch or kick by default); onHurt(kind, outcome) hears about
 *    every hit you take.
 *  - Any Character throws the moves with character.trigger('Punch' | 'Kick'); knocked out is the
 *    'Fall' pose (characters/poses.js applyPose, pitch 0 → 1.45, then resetPose), as Npc.knockDown does.
 */
export class Brawl {
  /**
   * canHit(npc): whether a character can be hit right now (visible, standing, not held by a game);
   * onFloored(npc): a character was knocked down by you; onUp(npc): they're back up.
   */
  constructor({ player, world, npcs = [], life = null, football = null, online = null, hud = null, lano = null, canHit = () => true, onUp = null }) {
    Object.assign(this, { player, world, npcs, life, football, online, hud, lano, canHit, onUp });
    this.cool = 0; // s till the next strike
    this.pending = null; // { kind, t, yaw } a swing on its way
    this.incoming = []; // [{ t, kind, from }] another player's hit on you, landing when their swing does
    this.toastAt = -Infinity;
    this.stats = { thrown: 0, landed: 0, floored: 0 };
    this.last = null; // what the last strike did (tests read it): 'ball' | 'handball' | 'npc' | 'walker' | 'player' | 'extra' | 'miss'
    this.extras = new Set(); // addTarget()
    this.onHurt = null; // (kind, outcome) you were hit (another player, or hitBy)
  }

  /**
   * Someone outside the characters and the crowd who can be hit (the park keeper in a showdown):
   * { object (its position is used), radius = 0.35, canHit = () => true, onHit(kind, outcome) }.
   * outcome: { down, vx, vz, combo }. Returns a function that removes them.
   */
  addTarget(t) {
    const e = { radius: 0.35, canHit: () => true, ...t, combo: { n: 0, at: 0 } };
    this.extras.add(e);
    return () => this.extras.delete(e);
  }

  /**
   * After the player and the characters have moved. ctx: { kick, punch (pressed this frame), allowed
   * (on foot, not on a ride, in a match or a car), hittable (you can be knocked back by another player) }.
   */
  update(dt, { kick = false, punch = false, allowed = false, hittable = allowed } = {}) {
    this.cool -= dt;
    for (let i = this.incoming.length - 1; i >= 0; i--) {
      const h = this.incoming[i];
      if ((h.t -= dt) > 0) continue;
      this.incoming.splice(i, 1);
      if (hittable) this.takeHit(h);
    }
    if (this.pending && (this.pending.t -= dt) <= 0) {
      const p = this.pending;
      this.pending = null;
      if (allowed) this.land(p); // (got in a car or on a swing mid-swing: it never lands)
    }
    if (!allowed || this.cool > 0) return;
    const kind = kick ? 'kick' : punch ? 'punch' : null;
    if (kind) this.strike(kind);
  }

  /** Everyone a strike could reach: [{ x, z, r, npc | walker | remote }]. */
  targets() {
    const out = [];
    for (const n of this.npcs) {
      if (!this.canHit(n)) continue;
      const q = n.object.position;
      out.push({ x: q.x, z: q.z, r: 0.35, npc: n });
    }
    if (this.life) out.push(...this.life.strikeTargets());
    if (this.online?.active) out.push(...this.online.strikeTargets());
    for (const e of this.extras) {
      if (!e.canHit()) continue;
      const q = e.object.position;
      out.push({ x: q.x, z: q.z, r: e.radius, extra: e });
    }
    return out;
  }

  /** Throws a kick or a punch now. Returns what it went at: 'ball' | 'handball' | 'swing'. */
  strike(kind) {
    const S = STRIKES[kind], player = this.player, p = player.position;
    this.cool = S.cooldown;
    this.stats.thrown++;
    const hit = pickTarget(p.x, p.z, player.facing, this.targets(), S);
    // the ball, when there's nobody in reach to hit instead
    const fb = this.football;
    if (!hit && fb && !fb.inMatch) {
      const b = fb.ball.position;
      const h = b.y - BALL_RADIUS - this.world.heightAt(b.x, b.z);
      const yaw = ballKickYaw(p.x, p.z, player.facing, { x: b.x, z: b.z, h }, S.reach);
      if (yaw !== null) {
        player.facing = yaw;
        if (kind === 'kick') fb.freeKick(yaw);
        else {
          fb.freeKick(yaw, { power: 0.45, clip: 'Punch' });
          this.hud?.pop?.(pick(HANDBALL), 'warn');
        }
        this.online?.sendAct?.(KEY[kind]);
        this.last = kind === 'kick' ? 'ball' : 'handball';
        return this.last;
      }
    }
    const yaw = aimYaw(player.facing, hit);
    player.facing = yaw;
    player.character.trigger?.(S.clip);
    sfx.swish(kind === 'kick');
    this.pending = { kind, t: S.windup, yaw };
    return 'swing';
  }

  /** The fist or foot gets there: whoever's in front of it now takes it. */
  land({ kind, yaw }) {
    const S = STRIKES[kind], p = this.player.position;
    // (no turning now: straight ahead, a little further for someone stepping away)
    const hit = pickTarget(p.x, p.z, yaw, this.targets(), { reach: S.reach + 0.15, cone: S.cone }, 0);
    if (!hit) {
      this.online?.sendAct?.(KEY[kind]);
      this.last = 'miss';
      return null;
    }
    const t = hit.target, now = performance.now() / 1000;
    // the Brawling stat (src/characters/stats.js): how hard it lands, and how many punches floor them
    const power = this.player.mods?.hit ?? 1, downAt = this.player.mods?.knockdown ?? COMBO_DOWN;
    let floored = false;
    if (t.npc) {
      const n = t.npc;
      const o = strikeOutcome(kind, hit.yaw, { power, downAt, combo: kind === 'punch' ? comboCount(n.combo, now) : 0 });
      if (o.down && n.knockDown(o.vx, o.vz)) {
        floored = true;
        n.combo.n = 0;
        n.onUp = (who) => { this.shout(who, who === this.lano ? LANO_SHOUTS : UP_SHOUTS); this.onUp?.(who); };
      } else if (!o.down) n.stagger(o.vx, o.vz);
      this.shout(n, n === this.lano ? LANO_SHOUTS : floored ? FLOORED_SHOUTS : STRUCK_SHOUTS);
      this.life?.sawFight(t.x, t.z);
      this.last = 'npc';
    } else if (t.walker) {
      const w = t.walker;
      w.combo ||= { n: 0, at: 0 };
      const o = strikeOutcome(kind, hit.yaw, { power, downAt, combo: kind === 'punch' ? comboCount(w.combo, now) : 0 });
      this.life.hitWalker(w, o.vx, o.vz, o.down);
      floored = o.down;
      if (o.down) w.combo.n = 0;
      this.last = 'walker';
    } else if (t.extra) {
      const e = t.extra, combo = kind === 'punch' ? comboCount(e.combo, now) : 0;
      const o = strikeOutcome(kind, hit.yaw, { power, downAt, combo });
      if (o.down) e.combo.n = 0;
      e.onHit?.(kind, { ...o, combo });
      floored = o.down;
      this.last = 'extra';
    } else {
      this.last = 'player'; // their own game knocks them back (takeHit, on their screen)
    }
    this.online?.sendAct?.(KEY[kind], t.remote ?? null);
    this.stats.landed++;
    if (floored) this.stats.floored++;
    this.feedback(kind, t.x, t.z, floored);
    return t;
  }

  /** A thump where it landed, and a jolt of the camera (no slow-down: that's the ball game's). */
  feedback(kind, x, z, floored) {
    const s = kind === 'kick' ? 0.85 : floored ? 0.75 : 0.5;
    const y = this.world.heightAt(x, z) + 1.1;
    (sfx.at?.({ x, y, z }) || sfx).whack?.(s);
    feel.fire({ trauma: kind === 'kick' || floored ? 0.24 : 0.15, stop: 0, fov: 0 });
  }

  /** A character says something about it: a shout over their head (src/game/life), or the speech box. */
  shout(npc, lines) {
    const text = pick(lines);
    if (this.life?.enabled) this.life.shout(npc.object.position, text, (npc.character?.def?.height || 1.75) + 0.45);
    else this.hud?.say?.(npc.name, text);
  }

  /* ------------------------------------------------------------------ online */

  /** Another player kicked or punched (Online.js 'act'): show it; if it was at you, it lands on you. */
  remoteAct(remote, a, to, myId) {
    const kind = KIND[a];
    if (!kind || !remote) return;
    remote.character?.trigger?.(STRIKES[kind].clip);
    const q = remote.object?.position;
    if (q) (sfx.at?.(q) || sfx).swish?.(kind === 'kick');
    if (to != null && to === myId) this.incoming.push({ t: STRIKES[kind].windup, kind, from: remote });
  }

  /**
   * A punch or kick from (fromX, fromZ) lands on you (a character fighting you: the park keeper):
   * knocked back away from there, with the thump and the jolt, and it takes `damage` off your
   * health (by: what it says hurt you; the keeper passes his own). Returns the outcome (onHurt
   * hears it too), or null if it can't move you (on a ride, mid-climb).
   */
  hitBy(kind, fromX, fromZ, { damage = hitDamage(kind), by = kind } = {}) {
    if (!STRIKES[kind]) return null;
    const p = this.player.position;
    let dx = p.x - fromX, dz = p.z - fromZ;
    const d = Math.hypot(dx, dz);
    if (d < 1e-3) { dx = Math.sin(this.player.facing); dz = Math.cos(this.player.facing); } else { dx /= d; dz /= d; }
    const o = strikeOutcome(kind, Math.atan2(-dx, -dz), { combo: 1 });
    const push = kind === 'kick' ? 0.8 : 1; // (you don't go down: a big shove instead)
    if (!this.player.shove(o.vx * push, o.vz * push)) return null;
    this.feedback(kind, p.x, p.z, false);
    this.player.health?.damage(damage, by);
    this.onHurt?.(kind, o);
    return o;
  }

  /** Hit by another player: knocked back, away from them. */
  takeHit({ kind, from }) {
    const p = this.player.position, q = from.object?.position;
    if (!q) return;
    if (Math.hypot(p.x - q.x, p.z - q.z) > 4) return; // they're not really next to you any more (the server checked, a moment ago)
    if (!this.hitBy(kind, q.x, q.z)) return;
    const now = performance.now();
    if (now - this.toastAt > 2500) {
      this.toastAt = now;
      this.hud?.toast?.(`${from.name || 'Someone'} ${kind === 'kick' ? 'kicked' : 'punched'} you!`, 1800);
    }
  }
}
