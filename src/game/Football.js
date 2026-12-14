import * as THREE from 'three';
import { Ball, BALL_RADIUS } from './Ball.js';
import * as Rules from './onceBounceRules.js';
import { sfx } from './sfx.js';

const REACH = 1.25; // free roam: how close the ball must be to kick it

/* ---- Once Bounce tuning (forgiving for new players; see README "Once Bounce") ---- */
const G_SCALE = 0.66; // a floatier ball in a match, so there's time to read it and get under it
const TAP_REACH = 1.5; // how close (horizontally) the ball must be for a keepy-uppy
// ball height above the ground (its centre) while it's falling: when a touch counts
const ZONE = { lo: 0.2, perfectLo: 0.42, perfectHi: 0.98, hi: 1.45 };
const CATCH_H = 0.7; // the height keepy-uppies aim to bring the ball back down to
const APEX = { perfect: 2.05, early: 1.95, late: 1.7 }; // how high a keepy-uppy pops it
const TAP_ERR = { perfect: 0.06, early: 0.35, late: 0.6 }; // where it comes down: metres off your feet
const KICK_ERR = { perfect: 0.35, early: 1.0, late: 2.1 }; // how far a return strays from its aim
const SCUFF = { below: 0.28, err: 3.0 }; // a return hit really low (just before it lands) strays further
const AIM = { across: 0.85, depth: 0.55, deep: 0.3 }; // A/D aim towards the side lines, W/S deep/short
const BOUNCE = { vy: 4.6, keep: 0.15 }; // a return's one bounce: up, and most of its speed gone
const LINE = 1.2; // the painted lines are this far in from the cage fence
const SERVE_TOSS = 2.4; // the server drops the ball with a small toss up
const QUALITY_TEXT = { perfect: 'Perfect!', early: 'Good', late: 'Late!' };

/** Key names for prompts: keyboard keys, or the on-screen button labels on a touch screen. */
function keys() {
  return document.body.classList.contains('touch')
    ? { F: 'Tap', Space: 'Return', R: 'Restart', B: 'Leave', aim: 'joystick to aim', rematch: 'Rematch' }
    : { F: 'F', Space: 'Space', R: 'R', B: 'B', aim: 'A/D aim', rematch: 'R or F' };
}

/** Court-space helpers for the cage (u along its length, v across). */
function cageFrame(cage) {
  const { ob } = cage;
  const toUV = (x, z) => [x * ob.ux + z * ob.uz, -x * ob.uz + z * ob.ux];
  return {
    toUV,
    at: ob.at,
    inside: (x, z, inset = 0) => {
      const [u, v] = toUV(x, z);
      return u > ob.u0 + inset && u < ob.u1 - inset && v > ob.v0 + inset && v < ob.v1 - inset;
    },
    clamp: (x, z, inset) => {
      let [u, v] = toUV(x, z);
      u = Math.max(ob.u0 + inset, Math.min(ob.u1 - inset, u));
      v = Math.max(ob.v0 + inset, Math.min(ob.v1 - inset, v));
      return ob.at(u, v);
    },
  };
}

function disc(r) {
  const a = Math.random() * Math.PI * 2, d = r * Math.sqrt(Math.random());
  return [Math.cos(a) * d, Math.sin(a) * d];
}

function ring(inner, outer, color, opacity = 0.9) {
  const g = new THREE.RingGeometry(inner, outer, 48);
  g.rotateX(-Math.PI / 2);
  // drawn like a decal: pulled towards the camera so it wins over the court surface
  // (which is itself offset above the ground)
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -32, toneMapped: false,
  }));
  m.renderOrder = 5;
  m.visible = false;
  return m;
}

/**
 * The football in the cage, free kicks around the park, and the Once Bounce mini-game.
 *
 * Once Bounce (you against Lano, rules in onceBounceRules.js): each player keeps to their
 * half of the cage. On your turn, let the ball bounce once, keep it up with keepy-uppies
 * (F, timed with the ring under the ball), then return it into Lano's half (Space, A/D/W/S to
 * aim). A dropped ball, or a return that lands out, short or hits the fence, loses the point.
 * Six keepy-uppies in one turn is a bonus point. First to 7.
 *
 * During a match the camera is locked behind your end looking down the court at Lano, you
 * can't leave your half, and the ball is kept inside the cage.
 */
export class Football {
  constructor({ world, scene, player, hud, opponent = null, follow = null }) {
    this.world = world;
    this.player = player;
    this.hud = hud;
    this.follow = follow;
    this.cage = world.cage;
    this.frame = this.cage ? cageFrame(this.cage) : null;
    this.ball = new Ball(world);
    scene.add(this.ball.mesh);
    this.home = this.cage ? this.cage.centre : [player.position.x + 2, player.position.z];
    this.ball.place(this.home[0], this.home[1]);
    this.ball.onTouchdown = (x, z, vy) => this.touchdown(x, z, vy);
    this.ball.onWall = () => this.wall();
    this.opponent = opponent; // an Npc (Lano) who plays the CPU side
    this.m = null; // the Once Bounce match (onceBounceRules state) or null
    // ground rings: where the ball will come down (green: yours, orange: Lano's), where your
    // return is aimed, a timing ring under the ball, and your keepy-uppy reach
    this.marker = ring(0.34, 0.5, '#7dff6b');
    this.marker.name = 'landing-marker';
    this.aimRing = ring(0.5, 0.62, '#ffffff', 0.75);
    this.dropRing = ring(0.86, 1, '#ffffff');
    this.reachRing = ring(TAP_REACH - 0.07, TAP_REACH, '#ffffff', 0.3);
    this.burst = ring(0.8, 1, '#ffffff');
    this.burst.material.depthTest = false;
    this.burstT = 1;
    for (const r of [this.marker, this.aimRing, this.dropRing, this.reachRing, this.burst]) scene.add(r);
    this.prompt = '';
    this.onResult = null; // (won: boolean) when a Once Bounce game ends
    // Online lobbies: one player's game (the "ball host") simulates the shared ball and sends it
    // to the others; everyone else predicts their own kicks and eases towards the host's ball.
    this.net = null; // { role: 'host' | 'guest', sendKick(v, p), sendReset(), otherBodies() }
    this.correction = new THREE.Vector3();
    this.ignoreNetUntil = 0;
  }

  /** Joins (net object) or leaves (null) an online lobby's shared ball. */
  setNet(net) {
    this.net = net;
    this.correction.set(0, 0, 0);
    if (net && this.m) this.endMatch();
  }

  /** Ball state from the ball host (guests only). */
  netBall(p, v) {
    if (this.net?.role !== 'guest' || performance.now() < this.ignoreNetUntil) return;
    const b = this.ball;
    const age = 0.06; // roughly half a round trip
    _t.set(p[0] + v[0] * age, p[1] + v[1] * age, p[2] + v[2] * age);
    b.velocity.set(v[0], v[1], v[2]);
    b.airborne = _t.y - this.world.heightAt(_t.x, _t.z) > 0.2;
    if (_t.distanceTo(b.position) > 2.5) {
      b.position.copy(_t);
      this.correction.set(0, 0, 0);
    } else {
      this.correction.subVectors(_t, b.position);
    }
  }

  /** A kick from another player, applied by the ball host if they're really next to the ball. */
  applyRemoteKick(v, p) {
    if (this.net?.role !== 'host') return;
    const b = this.ball.position;
    if (Math.hypot(b.x - p[0], b.z - p[2]) > 2.6) return;
    this.ball.kick(v[0], v[1], v[2]);
  }

  get inMatch() {
    return !!this.m;
  }

  /** 'intro' | 'serve' | 'juggle' | 'flight' | 'point' | 'over', or null outside a match. */
  get phase() {
    return this.m?.phase ?? null;
  }

  distToBall() {
    const b = this.ball.position, p = this.player.position;
    return Math.hypot(b.x - p.x, b.z - p.z);
  }

  canReach(pos) {
    const b = this.ball.position;
    return Math.hypot(b.x - pos.x, b.z - pos.z) < REACH && b.y - this.world.heightAt(b.x, b.z) < 1.3;
  }

  nearCage(pos, margin = 4) {
    return !!this.frame && this.frame.inside(pos.x, pos.z, -margin);
  }

  /** Free-roam kick in the direction the camera looks, lofted a little. */
  freeKick(yaw) {
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    this.ball.kick(fx * 10.5, 4.2, fz * 10.5);
    if (this.net?.role === 'guest') {
      // show it straight away; the host applies the same kick a moment later
      const p = this.player.position;
      this.net.sendKick([fx * 10.5, 4.2, fz * 10.5], [p.x, p.y, p.z]);
      this.ignoreNetUntil = performance.now() + 450;
      this.correction.set(0, 0, 0);
    }
  }

  resetBall() {
    if (this.net?.role === 'guest') return this.net.sendReset();
    this.ball.place(this.home[0], this.home[1]);
  }

  /* ---------------------------------------------------------- court geometry */

  /** Court-space numbers for the cage: ends, middle, half-length, lines. */
  get court() {
    const { ob } = this.cage;
    return { u0: ob.u0, u1: ob.u1, v0: ob.v0, v1: ob.v1, um: (ob.u0 + ob.u1) / 2, vm: (ob.v0 + ob.v1) / 2, half: ob.L / 2, W: ob.W };
  }

  /** Which end each player has: +1 = the u1 end, -1 = the u0 end. */
  sideOf(who) {
    return who === 0 ? this.youSide : -this.youSide;
  }

  /** Whose half (0 you, 1 Lano) the court-space u is in. */
  halfOwner(u) {
    return Math.sign(u - this.court.um) === this.youSide ? 0 : 1;
  }

  inCourt(u, v) {
    const c = this.court, t = LINE - BALL_RADIUS; // touching the line is in
    return u > c.u0 + t && u < c.u1 - t && v > c.v0 + t && v < c.v1 - t;
  }

  /** Keeps (x, z) inside `who`'s half, `inset` metres from the fence and halfway line. */
  clampHalf(who, x, z, inset = 0.45) {
    const c = this.court, s = this.sideOf(who);
    let [u, v] = this.frame.toUV(x, z);
    const lo = s > 0 ? c.um + 0.5 : c.u0 + inset, hi = s > 0 ? c.u1 - inset : c.um - 0.5;
    u = Math.max(lo, Math.min(hi, u));
    v = Math.max(c.v0 + inset, Math.min(c.v1 - inset, v));
    return this.frame.at(u, v);
  }

  /** A spot in `who`'s half: depth 0 (halfway line) … 1 (their end line), across -1 … 1. */
  spot(who, depth, across) {
    const c = this.court, s = this.sideOf(who);
    const len = c.half - LINE, wid = c.W / 2 - LINE;
    return this.frame.at(c.um + s * len * depth, c.vm + across * wid);
  }

  /* ------------------------------------------------------------- the match */

  startMatch() {
    if (!this.cage) return;
    const c = this.court, o = this.opponent;
    // you keep the end you're nearer; Lano takes the other
    const [pu] = this.frame.toUV(this.player.position.x, this.player.position.z);
    this.youSide = pu >= c.um ? 1 : -1;
    this.m = Rules.createMatch();
    this.cpu = { plan: 2, tapAt: 0.7, timer: 0, stumble: false, stretch: 0 };
    this.cool = 0;
    this.aim = { across: 0, depth: AIM.depth };
    // facing down the court towards Lano
    const [ex, ez] = this.frame.at(c.um + this.youSide, c.vm);
    const [mx, mz] = this.frame.at(c.um, c.vm);
    this.viewYaw = Math.atan2(ex - mx, ez - mz);
    const [hx, hz] = this.spot(0, 0.6, 0);
    this.player.teleport(hx, hz, this.viewYaw);
    this.player.bounds = (x, z) => this.clampHalf(0, x, z);
    this.player.noJump = true;
    if (o) {
      o.controlled = true;
      const [ox, oz] = this.spot(1, 0.6, 0);
      o.object.position.set(ox, this.world.heightAt(ox, oz), oz);
      o.facing = this.viewYaw + Math.PI;
    }
    const b = this.ball;
    b.gravityScale = G_SCALE;
    b.container = { toUV: this.frame.toUV, at: this.frame.at, u0: c.u0, u1: c.u1, v0: c.v0, v1: c.v1, top: 7 };
    this.holdBall(0);
    this.follow?.setView({
      yaw: this.viewYaw,
      // on tall (portrait) screens: look down more steeply and pull back so the court still fits across
      get pitch() { const a = window.innerWidth / window.innerHeight; return a >= 1 ? 0.6 : 0.6 + Math.min(0.35, (1 - a) * 0.6); },
      get distance() { const a = window.innerWidth / window.innerHeight; return 20.5 * Math.max(1, Math.pow(1.2 / a, 0.62)); },
      focus: (out) => this.viewFocus(out),
    });
    this.hud.banner(null);
    this.hud.showIntro(true);
    this.syncHud('Read the rules, then Start');
  }

  endMatch() {
    if (!this.m) return;
    this.m = null;
    for (const r of [this.marker, this.aimRing, this.dropRing, this.reachRing]) r.visible = false;
    this.hud.setGame(null);
    this.hud.showIntro(false);
    this.hud.banner(null);
    this.player.bounds = null;
    this.player.noJump = false;
    this.follow?.setView(null);
    const b = this.ball;
    b.gravityScale = 1;
    b.container = null;
    b.place(this.home[0], this.home[1]);
    if (this.opponent) {
      this.opponent.controlled = false;
      this.opponent.goHome();
    }
  }

  /** Start again from 0–0 (R at any time, or after the final whistle). */
  resetMatch() {
    const m = this.m;
    if (!m) return;
    this.hud.showIntro(false);
    Rules.restart(m);
    this.announceServe('New match');
  }

  /** Camera focus: mostly your half of the court, leaning towards you and the ball. */
  viewFocus(out) {
    const c = this.court, p = this.player.position, b = this.ball.position;
    const [ax, az] = this.frame.at(c.um + this.youSide * c.half * 0.12, c.vm);
    out.set(ax * 0.6 + p.x * 0.2 + b.x * 0.2, this.world.heightAt(ax, az) + 0.6, az * 0.6 + p.z * 0.2 + b.z * 0.2);
    return out;
  }

  /** The server holds the ball in front of them. */
  holdBall(who) {
    const o = who === 0 ? this.player.position : this.opponent.object.position;
    const f = who === 0 ? this.viewYaw : this.viewYaw + Math.PI;
    const x = o.x - Math.sin(f) * 0.45, z = o.z - Math.cos(f) * 0.45;
    this.ball.position.set(x, this.world.heightAt(x, z) + 1.05, z);
    this.ball.velocity.set(0, 0, 0);
    this.ball.airborne = true;
    this.ball.lastTouch = 0;
  }

  announceServe(title = null) {
    const m = this.m;
    this.hud.banner(title || (m.server === 0 ? 'Your serve' : 'Lano\'s serve'), m.server === 0 ? `${keys().F === 'F' ? 'F drops the ball' : 'Drop the ball'} — then keep it up` : 'Get ready to let it bounce once', m.server === 0 ? 'you' : 'cpu', 1600);
    this.cpu.timer = 1.4;
    this.cpu.stumble = false;
    this.planCpuTurn();
    for (const r of [this.marker, this.aimRing]) r.visible = false;
    sfx.whistle();
  }

  /** Ball height above the ground, and whether a touch now counts (and how well timed). */
  zone() {
    const b = this.ball, h = b.position.y - this.world.heightAt(b.position.x, b.position.z);
    const vy = b.velocity.y;
    if (vy > 0.6) return { h, ok: false, why: 'rising' };
    if (h > ZONE.hi) return { h, ok: false, why: 'high' };
    if (h < ZONE.lo) return { h, ok: false, why: 'low' };
    return { h, ok: true, q: h > ZONE.perfectHi ? 'early' : h >= ZONE.perfectLo ? 'perfect' : 'late' };
  }

  /** Pops the ball up so it comes back down by (x, z). */
  pop(x, z, q) {
    const b = this.ball, g = b.gravity;
    const h0 = b.position.y - this.world.heightAt(b.position.x, b.position.z);
    const vy = Math.sqrt(2 * g * Math.max(0.3, APEX[q] - h0));
    const t = (vy + Math.sqrt(Math.max(0, vy * vy + 2 * g * (h0 - CATCH_H)))) / g;
    const [ex, ez] = disc(TAP_ERR[q]);
    b.velocity.set((x + ex - b.position.x) / t, vy, (z + ez - b.position.z) / t);
    b.airborne = true;
    b.lastTouch = 0;
  }

  /** A return by `who` to (tx, tz) in the other half (before scatter); shows where it'll come down. */
  launch(who, tx, tz, err) {
    const [ex, ez] = disc(err);
    tx += ex; tz += ez;
    const b = this.ball;
    const d = Math.hypot(tx - b.position.x, tz - b.position.z);
    b.launchTo(tx, tz, 1.3 + d * 0.02);
    sfx.kick();
    // where the receiver should stand: just past the bounce, where it falls to catching height
    const pred = b.predict()[0];
    if (!pred) return;
    const [pu, pv] = this.frame.toUV(pred.x, pred.z);
    let [cx, cz] = [pred.x, pred.z];
    if (this.inCourt(pu, pv) && this.halfOwner(pu) !== who) {
      const g = b.gravity, vy = BOUNCE.vy;
      const t = (vy + Math.sqrt(Math.max(0, vy * vy - 2 * g * (CATCH_H - BALL_RADIUS)))) / g;
      cx += b.velocity.x * BOUNCE.keep * t;
      cz += b.velocity.z * BOUNCE.keep * t;
    }
    this.catchSpot = [cx, cz];
    this.marker.position.set(cx, this.world.heightAt(cx, cz) + 0.07, cz);
    this.marker.material.color.set(who === 1 ? '#7dff6b' : '#ffb347');
    this.marker.visible = true;
    this.aimRing.visible = false;
  }

  /** You press F (tap) or Space (return). */
  touch(kind) {
    const m = this.m, p = this.player.position, b = this.ball.position;
    if (this.cool > 0) return;
    if (m.phase === 'flight' && m.turn === 0 && !m.bounced) {
      this.hud.pop('Let it bounce once first!', 'warn');
      this.cool = 0.25;
      return;
    }
    if (kind === 'return' && !Rules.canReturn(m, 0)) {
      const need = m.minTouches - m.touches;
      this.hud.pop(`${need} more keepy-upp${need === 1 ? 'y' : 'ies'} first`, 'warn');
      sfx.miss();
      this.cool = 0.15;
      return;
    }
    const z = this.zone();
    if (!z.ok) {
      this.hud.pop(z.why === 'low' ? 'Too late!' : 'Too early — wait for green', 'warn');
      sfx.miss();
      this.cool = 0.3; // no mashing
      return;
    }
    if (Math.hypot(b.x - p.x, b.z - p.z) > TAP_REACH) {
      this.hud.pop('Too far — get under it!', 'warn');
      this.cool = 0.2;
      return;
    }
    this.player.facing = this.viewYaw;
    if (kind === 'tap') {
      const r = Rules.tap(m, 0);
      if (!r.ok) return;
      // pops straight up, coming down just in front of you
      this.pop(p.x - Math.sin(this.viewYaw) * 0.2, p.z - Math.cos(this.viewYaw) * 0.2, z.q);
      this.tapFeedback(0, z.q, r);
    } else {
      Rules.kick(m, 0);
      const [tx, tz] = this.spot(1, this.aim.depth, this.aim.across);
      this.launch(0, tx, tz, z.h < SCUFF.below ? SCUFF.err : KICK_ERR[z.q]);
      // the further Lano has to run for it, the likelier the first touch goes wrong
      const o = this.opponent?.object.position;
      if (o && this.catchSpot) this.cpu.stretch = Math.hypot(this.catchSpot[0] - o.x, this.catchSpot[1] - o.z);
      const text = { perfect: 'Perfect return!', early: 'Return!', late: 'Scuffed it…' };
      this.hud.pop(text[z.q], z.q === 'perfect' ? 'perfect' : z.q === 'late' ? 'warn' : 'good');
      this.flash(z.q);
    }
  }

  tapFeedback(who, q, r) {
    const n = this.m.touches;
    sfx.tap(n, q === 'perfect');
    this.flash(q);
    if (who === 0) this.hud.pop(`${QUALITY_TEXT[q]} ×${n}`, q === 'perfect' ? 'perfect' : q === 'late' ? 'warn' : 'good');
    if (r.bonus) {
      sfx.bonus();
      this.hud.pop(who === 0 ? `★ Trick bonus! +1 (${n} keepy-uppies)` : '★ Lano\'s trick bonus +1', who === 0 ? 'bonus' : 'warn');
    }
    if (r.over) this.matchOver();
  }

  /** A quick ring around the ball when it's touched. */
  flash(q) {
    this.burstT = 0;
    this.burst.material.color.set(q === 'perfect' ? '#7dff6b' : q === 'late' ? '#ffb347' : '#ffffff');
  }

  /** The ball landed (Ball.onTouchdown). May return the bounce to use instead of the normal one. */
  touchdown(x, z) {
    const m = this.m;
    if (!m || (m.phase !== 'flight' && m.phase !== 'juggle')) return null;
    const [u, v] = this.frame.toUV(x, z);
    const first = m.phase === 'flight' && !m.bounced;
    const res = Rules.landed(m, { inCourt: this.inCourt(u, v), half: this.halfOwner(u) });
    if (res) { this.pointOver(res); return null; }
    if (first && m.bounced) {
      sfx.bounce();
      this.marker.visible = false;
      return { ...BOUNCE }; // a tame, predictable bounce up near the green ring
    }
    return null;
  }

  wall() {
    if (!this.m) return;
    const res = Rules.hitFence(this.m);
    if (res) this.pointOver(res);
  }

  pointOver(res) {
    const m = this.m;
    for (const r of [this.marker, this.aimRing]) r.visible = false;
    if (m.phase === 'over') return this.matchOver(res);
    if (res.winner === 0) sfx.pointWon(); else sfx.pointLost();
    this.hud.banner(res.winner === 0 ? 'Your point!' : 'Lano\'s point', res.text, res.winner === 0 ? 'you' : 'cpu', 2400);
    this.pointTimer = 2.6;
  }

  matchOver(res = null) {
    const m = this.m, won = m.winner === 0;
    for (const r of [this.marker, this.aimRing]) r.visible = false;
    won ? sfx.win() : sfx.pointLost();
    const why = res ? `${res.text} ` : '';
    this.hud.banner(won ? 'You win!' : 'Lano wins', `${why}Final score ${m.score[0]}–${m.score[1]} · ${keys().rematch} rematch · ${keys().B} to stop`, won ? 'you' : 'cpu', 0);
    this.onResult?.(won);
  }

  /* ------------------------------------------------------------- per frame */

  /**
   * kickPressed: F this frame (free roam: only when the ball's in reach). yaw: camera yaw (aim).
   * In a match: fPressed / spacePressed and move ({x, y} input) drive the game.
   * Returns the prompt to show.
   */
  update(dt, { kickPressed, fPressed = kickPressed, spacePressed = false, move = { x: 0, y: 0 }, yaw }) {
    if (this.m) return this.updateMatch(dt, { fPressed, spacePressed, move });
    const p = this.player.position;
    const bodies = [{ x: p.x, z: p.z, vx: this.player.velocity.x, vz: this.player.velocity.z, r: 0.38 }];
    if (this.net) bodies.push(...this.net.otherBodies());
    this.ball.update(dt, bodies);
    if (this.net?.role === 'guest' && this.correction.lengthSq() > 1e-6) {
      // ease out the difference from the host's ball over ~0.1 s
      const k = 1 - Math.exp(-12 * dt);
      this.ball.position.addScaledVector(this.correction, k);
      this.correction.multiplyScalar(1 - k);
    }

    const reach = this.canReach(p);
    let prompt = '';
    // lost it somewhere? bring it back
    const [hx, hz] = this.home;
    if (this.net?.role !== 'guest' && Math.hypot(this.ball.position.x - hx, this.ball.position.z - hz) > 70 && this.ball.lastTouch > 4) {
      this.resetBall();
      this.hud.toast('The ball is back in the cage.');
    }
    if (reach) {
      prompt = this.nearCage(p) && !this.net ? 'F kick the ball · B play Once Bounce with Lano' : 'F kick the ball';
      if (kickPressed) { this.freeKick(yaw); prompt = ''; }
    } else if (this.frame?.inside(p.x, p.z)) {
      prompt = this.net ? 'R bring the ball back to the middle' : 'B play Once Bounce with Lano · R bring the ball back';
    } else if (this.distToBall() < 4) {
      prompt = 'Walk up to the ball and press F to kick';
    }
    return prompt;
  }

  updateMatch(dt, { fPressed, spacePressed, move }) {
    const m = this.m;
    this.cool -= dt;
    // aim for your return: A/D left/right, W deep, S short (centre and mid-depth by default)
    // (wide and deep aims land near the lines: harder for Lano to reach, but a mistimed kick goes out)
    this.aim.across = THREE.MathUtils.damp(this.aim.across, -Math.sign(move.x) * AIM.across, 14, dt);
    this.aim.depth = THREE.MathUtils.damp(this.aim.depth, AIM.depth + Math.sign(move.y) * AIM.deep, 14, dt);

    if (m.phase === 'intro' || m.phase === 'serve') this.holdBall(m.phase === 'intro' ? 0 : m.server);
    else this.ball.update(dt, []);
    if (!this.m) return ''; // (a callback may have ended it)

    if (fPressed || spacePressed) {
      if (m.phase === 'intro') {
        this.hud.showIntro(false);
        Rules.startPoint(m);
        this.announceServe();
      } else if (m.phase === 'over') {
        this.resetMatch();
      } else if (m.phase === 'serve' && m.server === 0) {
        if (fPressed) this.serve(0);
        else this.hud.pop(`${keys().F === 'F' ? 'F' : 'Drop'} drops the ball to serve`, 'warn');
      } else if (m.turn === 0 && (m.phase === 'juggle' || m.phase === 'flight')) {
        this.touch(spacePressed ? 'return' : 'tap');
      }
    }

    this.updateCpu(dt);

    if (m.phase === 'point') {
      this.pointTimer -= dt;
      if (this.pointTimer <= 0) { Rules.startPoint(m); this.announceServe(); }
    }
    // safety net: a ball nobody can get to (it shouldn't happen inside the walls) replays the point
    if ((m.phase === 'juggle' || m.phase === 'flight') && this.ball.lastTouch > 8) {
      this.hud.toast('Ball stuck — replay the point.');
      Rules.startPoint(m);
      this.announceServe();
    }

    return this.updateRings(dt);
  }

  serve(who) {
    const m = this.m;
    if (!Rules.release(m, who).ok) return;
    this.ball.velocity.set(0, SERVE_TOSS, 0);
    this.ball.airborne = true;
    this.ball.lastTouch = 0;
    sfx.tap(0);
  }

  /** Rings + HUD for this frame; returns the prompt (the one thing to do right now). */
  updateRings(dt) {
    const m = this.m, b = this.ball.position, p = this.player.position;
    const z = this.zone();
    const myBall = m.turn === 0 && (m.phase === 'juggle' || (m.phase === 'flight' && m.bounced));
    const dist = Math.hypot(b.x - p.x, b.z - p.z);
    const inReach = dist < TAP_REACH;

    // timing ring under the ball: shrinks as it falls; green = perfect, yellow = good, orange = late
    const dr = this.dropRing;
    dr.visible = myBall;
    if (myBall) {
      const r = 0.24 + Math.max(0, z.h - CATCH_H) * 0.55;
      dr.scale.setScalar(r);
      dr.position.set(b.x, this.world.heightAt(b.x, b.z) + 0.06, b.z);
      dr.material.color.set(!z.ok ? '#ffffff' : z.q === 'perfect' ? '#7dff6b' : z.q === 'early' ? '#ffe14d' : '#ffb347');
      dr.material.opacity = z.ok ? 0.95 : 0.55;
    }
    // your reach: green when a touch would count right now
    const rr = this.reachRing;
    rr.visible = myBall || (m.phase === 'flight' && m.turn === 0);
    if (rr.visible) {
      rr.position.set(p.x, p.y + 0.06, p.z);
      const good = myBall && z.ok && inReach;
      rr.material.color.set(good ? '#7dff6b' : myBall && z.ok ? '#ff6b6b' : '#ffffff');
      rr.material.opacity = good ? 0.85 : 0.3;
    }
    // where your return will go
    const canRet = Rules.canReturn(m, 0);
    this.aimRing.visible = canRet;
    if (canRet) {
      const [ax, az] = this.spot(1, this.aim.depth, this.aim.across);
      this.aimRing.position.set(ax, this.world.heightAt(ax, az) + 0.07, az);
    }
    // touch flash
    this.burstT += dt;
    const bt = this.burstT / 0.35;
    this.burst.visible = bt < 1;
    if (this.burst.visible) {
      this.burst.position.copy(b);
      this.burst.scale.setScalar(0.25 + bt * 0.6);
      this.burst.material.opacity = 0.9 * (1 - bt);
    }

    // what to do now
    const K = keys();
    const tapIt = K.F === 'F' ? 'F — tap it up!' : 'Tap it up!';
    let status = '', prompt = '';
    const left = m.minTouches - m.touches;
    if (m.phase === 'intro') status = 'Read the rules, then Start';
    else if (m.phase === 'serve') {
      status = m.server === 0 ? 'Drop the ball, then keep it up' : 'Watch Lano serve — be ready to move';
      if (m.server === 0) prompt = K.F === 'F' ? 'F — drop the ball and keep it up' : 'Drop — then keep it up';
    } else if (m.phase === 'flight' && m.turn === 0) {
      status = m.bounced ? 'It bounced — catch it with a keepy-uppy!' : 'Incoming! Get to the green ring and let it bounce once';
      prompt = m.bounced ? (z.ok && inReach ? tapIt : 'Get under the ball') : '';
    } else if (m.phase === 'juggle' && m.turn === 0) {
      status = left > 0 ? `Keep it up! ${left} more before you can return it` : m.touches < m.bonusTouches && !m.bonusTaken
        ? `${K.Space} to return it, or keep going: ${m.bonusTouches} for ★ +1` : `${K.Space} to return it (${K.aim})`;
      prompt = z.ok && inReach ? (left > 0 ? tapIt : `${K.F} keep it up · ${K.Space} send it`) : !inReach && z.ok ? 'Get under the ball!' : '';
    } else if (m.turn === 1) {
      status = m.phase === 'juggle' ? `Lano's turn — ${m.touches} keepy-upp${m.touches === 1 ? 'y' : 'ies'}` : 'Lano\'s turn';
    } else if (m.phase === 'point') status = m.lastPoint?.text || '';
    else if (m.phase === 'over') status = `${m.winner === 0 ? 'You win!' : 'Lano wins.'} ${K.rematch} rematch · ${K.B} to stop`;
    this.syncHud(status);
    return prompt;
  }

  syncHud(status) {
    const m = this.m;
    this.hud.setGame({
      score: m.score, target: m.winScore, status, turn: m.turn, phase: m.phase,
      touches: m.touches, minTouches: m.minTouches, bonusTouches: m.bonusTouches, bonusTaken: m.bonusTaken,
    });
  }

  /* ------------------------------------------------------------------ Lano */

  /** How many keepy-uppies Lano will do this turn (sometimes going for the bonus). */
  planCpuTurn() {
    const m = this.m, behind = m.score[1] < m.score[0];
    this.cpu.plan = Math.random() < (behind ? 0.3 : 0.15) ? m.bonusTouches : 2 + (Math.random() < 0.45 ? 1 : 0);
    this.cpu.tapAt = 0.5 + Math.random() * 0.4;
  }

  updateCpu(dt) {
    const m = this.m, o = this.opponent;
    if (!o) return;
    const pos = o.object.position, cpu = this.cpu, b = this.ball.position;
    let [tx, tz] = this.spot(1, 0.6, 0);
    let face = this.viewYaw + Math.PI; // towards you
    if (m.phase === 'serve' && m.server === 1) {
      [tx, tz] = [pos.x, pos.z];
      cpu.timer -= dt;
      if (cpu.timer <= 0) this.serve(1);
    } else if (m.turn === 1 && m.phase === 'flight' && !m.bounced && this.catchSpot) {
      [tx, tz] = this.catchSpot;
    } else if (m.turn === 1 && (m.phase === 'juggle' || m.phase === 'flight')) {
      // under where the ball will be at catching height
      const g = this.ball.gravity, h = b.y - this.world.heightAt(b.x, b.z), vy = this.ball.velocity.y;
      const t = Math.max(0, (vy + Math.sqrt(Math.max(0, vy * vy + 2 * g * (h - CATCH_H)))) / g);
      tx = b.x + this.ball.velocity.x * t;
      tz = b.z + this.ball.velocity.z * t;
      const z = this.zone();
      if (z.ok && z.h <= cpu.tapAt && Math.hypot(b.x - pos.x, b.z - pos.z) < TAP_REACH * 0.9 && !cpu.stumble) this.cpuTouch(z);
    } else if (m.phase === 'flight' && m.turn === 0) {
      // drift back to the middle of the half and watch
      [tx, tz] = this.spot(1, 0.55, 0);
    }
    if (m.phase === 'juggle' || m.phase === 'flight') face = Math.atan2(-(b.x - pos.x), -(b.z - pos.z));
    [tx, tz] = this.clampHalf(1, tx, tz);
    const dx = tx - pos.x, dz = tz - pos.z, d = Math.hypot(dx, dz);
    let speed = 0;
    if (d > 0.12) {
      speed = Math.min(cpu.stumble ? 2.2 : 6, d * 4);
      const step = Math.min(d, speed * dt);
      pos.x += (dx / d) * step;
      pos.z += (dz / d) * step;
      pos.y = this.world.heightAt(pos.x, pos.z);
      if (d > 0.6) face = Math.atan2(-dx, -dz);
    }
    o.facing = face;
    o.driveSpeed = speed;
  }

  cpuTouch(z) {
    const m = this.m, cpu = this.cpu, pos = this.opponent.object.position;
    if (m.phase === 'juggle' && m.touches >= cpu.plan && Rules.canReturn(m, 1)) {
      Rules.kick(m, 1);
      // aim near you early in a rally, wider as it goes on; now and then a miskick
      const p = this.player.position;
      const reachOut = Math.min(2.5 + m.rally * 0.7, 7.5);
      const [ex, ez] = disc(reachOut);
      let [tx, tz] = this.frame.toUV(p.x + ex, p.z + ez);
      const c = this.court, s = this.youSide, inset = LINE + 2.2;
      tx = s > 0 ? Math.max(c.um + 3.5, Math.min(c.u1 - inset, tx)) : Math.min(c.um - 3.5, Math.max(c.u0 + inset, tx));
      tz = Math.max(c.v0 + inset, Math.min(c.v1 - inset, tz));
      const [wx, wz] = this.frame.at(tx, tz);
      this.launch(1, wx, wz, Math.random() < 0.08 ? 3.6 : 0.45);
      this.planCpuTurn();
      return;
    }
    // each keepy-uppy has a small chance to go wrong, more the longer Lano keeps going
    // (and Lano tires as a rally goes on, so long rallies end in a mistake)
    let risk = 0.02 + 0.045 * Math.max(0, m.touches - 3) + 0.04 * Math.max(0, m.rally - 4);
    if (m.phase === 'flight') { risk += Math.min(0.3, 0.045 * Math.max(0, cpu.stretch - 3)); cpu.stretch = 0; }
    risk = Math.min(risk, 0.5);
    const r = Rules.tap(m, 1);
    if (!r.ok) return;
    if (Math.random() < risk) {
      cpu.stumble = true; // mis-hit: it flies off and Lano can't get there in time
      const [ex, ez] = disc(0.5);
      this.pop(pos.x + ex * 2 + Math.sign(ex || 1) * 2.4, pos.z + ez * 2 + Math.sign(ez || 1) * 2.4, 'late');
      sfx.tap(m.touches);
    } else {
      this.pop(pos.x + Math.sin(this.viewYaw) * 0.2, pos.z + Math.cos(this.viewYaw) * 0.2, z.q === 'late' ? 'early' : 'perfect');
      this.tapFeedback(1, 'perfect', r);
    }
    cpu.tapAt = 0.5 + Math.random() * 0.4;
  }
}

export { BALL_RADIUS };

const _t = new THREE.Vector3();
