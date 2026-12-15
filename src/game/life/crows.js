/**
 * The crows of Crow Wood: small flocks that feed on the park's grass, lift off in a ripple when
 * you run at them (or a dog, a car or a horn comes too close), wheel overhead cawing, then come
 * back down, on the grass or in the treetops. No three.js or DOM here (crows.test.mjs).
 *
 * Flock FSM:  ground ──(threat / restless)──▶ air ──(after a while)──▶ landing ──▶ ground | perch
 *             perch ──(threat close below / after a while)──▶ air
 * Each bird: ground (peck, hop, turn) | fly (steers to the flock's moving goal + its own offset)
 *            | perch. Take-off is staggered by distance from the threat, so the flock lifts
 *            as a wave from the near side.
 */

const ACTIVE_R = 150; // flocks further than this from the player aren't simulated or drawn
const GRAVITY = 9.81;

export class CrowSim {
  /**
   * sites: [{ x, z }] open grass to feed on; perches: [{ x, z, y }] treetops;
   * heightAt(x, z): ground height.
   */
  constructor({ sites, perches = [], rand = Math.random, heightAt = () => 0, flockSize = [6, 11], maxFlocks = sites.length }) {
    this.rand = rand;
    this.heightAt = heightAt;
    this.perches = perches;
    this.sites = sites;
    this.events = []; // { type: 'takeoff' | 'caw', x, y, z, flock }
    this.maxActive = Infinity; // most flocks simulated at once (quality setting)
    this.flocks = sites.slice(0, maxFlocks).map((site, i) => {
      const n = flockSize[0] + Math.floor(rand() * (flockSize[1] - flockSize[0] + 1));
      const f = { id: i, home: site, site, state: 'ground', t: 0, active: false, restless: 40 + rand() * 80, air: null, cawIn: 4 + rand() * 10, birds: [] };
      for (let k = 0; k < n; k++) {
        f.birds.push({
          x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: rand() * 6.28, pitch: 0, roll: 0,
          mode: 'ground', t: 0, delay: 0, act: rand() * 2, hop: 0, hopFrom: null,
          phase: rand() * 6.28, amp: 0, spread: 0, nod: 0, peck: 0,
          ox: (rand() - 0.5) * 9, oy: (rand() - 0.5) * 3, oz: (rand() - 0.5) * 9, // place in the flock when flying
          tx: 0, ty: 0, tz: 0, // landing spot
        });
      }
      this.scatter(f, site);
      return f;
    });
  }

  /** Puts a flock's birds down on the grass around a site. */
  scatter(f, site) {
    f.site = site;
    for (const b of f.birds) {
      const a = this.rand() * 6.28, r = Math.sqrt(this.rand()) * 4.5;
      b.x = site.x + Math.cos(a) * r;
      b.z = site.z + Math.sin(a) * r;
      b.y = this.heightAt(b.x, b.z);
      b.vx = b.vy = b.vz = 0;
      b.mode = 'ground';
      b.spread = 0; b.amp = 0; b.pitch = 0; b.roll = 0;
    }
    f.state = 'ground';
    f.t = 0;
  }

  /**
   * ctx: { focus: { x, z }, threats: [{ x, z, speed, kind: 'player' | 'car' | 'dog' | 'person' | 'horn' }] }
   */
  step(dt, ctx) {
    const focus = ctx.focus, threats = ctx.threats || [];
    let active = 0;
    for (const f of this.flocks) if (f.active) active++;
    for (const f of this.flocks) {
      let near = Math.hypot(f.site.x - focus.x, f.site.z - focus.z) < ACTIVE_R;
      if (near && !f.active) { if (active >= this.maxActive) near = false; else active++; }
      if (!near) {
        // out of range: reset quietly to its home patch, so it's there when you come back
        if (f.active || f.state !== 'ground') { if (f.active) active--; this.scatter(f, f.home); f.active = false; }
        continue;
      }
      f.active = true;
      f.t += dt;
      if (f.state === 'ground' || f.state === 'perch') {
        const threat = this.threatened(f, threats);
        f.restless -= dt;
        if (threat || f.restless <= 0 || (f.state === 'perch' && f.t > 25 + this.rand() * 20)) this.takeOff(f, threat);
      } else if (f.state === 'air' && f.t > f.air.time) {
        this.chooseLanding(f, threats);
      }
      if ((f.cawIn -= dt) <= 0) {
        f.cawIn = 7 + this.rand() * 14;
        const b = f.birds[Math.floor(this.rand() * f.birds.length)];
        this.events.push({ type: 'caw', x: b.x, y: b.y, z: b.z, flock: f });
      }
      if (f.state === 'air') {
        f.air.angle += f.air.dir * dt * 0.42;
        f.air.gx = f.air.cx + Math.cos(f.air.angle) * f.air.radius;
        f.air.gz = f.air.cz + Math.sin(f.air.angle) * f.air.radius;
      }
      let landed = 0;
      for (const b of f.birds) {
        b.t += dt;
        if (b.mode === 'ground') this.groundBird(f, b, dt);
        else if (b.mode === 'perch') this.perchBird(b, dt);
        else this.flyBird(f, b, dt);
        if (b.mode === 'ground' || b.mode === 'perch') landed++;
      }
      if (f.state === 'landing' && landed === f.birds.length) {
        f.state = f.landOn === 'perch' ? 'perch' : 'ground';
        f.t = 0;
        f.restless = 50 + this.rand() * 90;
      }
    }
  }

  /** The nearest thing scary enough to put the flock up, or null. */
  threatened(f, threats) {
    const perched = f.state === 'perch';
    let best = null, bestD = Infinity;
    for (const t of threats) {
      const d = Math.hypot(t.x - f.site.x, t.z - f.site.z);
      if (d > 30) continue;
      // nearest bird, not the flock's centre
      let dn = Infinity;
      for (const b of f.birds) dn = Math.min(dn, Math.hypot(t.x - b.x, t.z - b.z));
      let r;
      if (t.kind === 'horn') r = perched ? 15 : 25;
      else if (perched) r = t.speed > 2.8 ? 5 : 0; // only running right underneath
      else if (t.kind === 'player') r = t.speed > 2.8 ? 8 : t.speed > 0.6 ? 3.5 : 2.2;
      else if (t.kind === 'car') r = t.speed > 2 ? 12 : 0;
      else if (t.kind === 'dog') r = 5.5;
      else r = t.speed > 2.5 ? 5 : 1.8; // people
      if (dn < r && dn < bestD) { best = t; bestD = dn; }
    }
    return best;
  }

  takeOff(f, threat) {
    const from = threat || { x: f.site.x + (this.rand() - 0.5), z: f.site.z + (this.rand() - 0.5) };
    // away from the threat, circling 10–18 m up
    let ax = f.site.x - from.x, az = f.site.z - from.z;
    const al = Math.hypot(ax, az) || 1;
    ax /= al; az /= al;
    const away = threat ? 14 + this.rand() * 10 : 4;
    const cx = f.site.x + ax * away, cz = f.site.z + az * away;
    f.air = {
      cx, cz, radius: 9 + this.rand() * 7, angle: Math.atan2(f.site.z - cz, f.site.x - cx),
      dir: this.rand() < 0.5 ? 1 : -1, alt: 11 + this.rand() * 8, time: 7 + this.rand() * 8, gx: 0, gz: 0,
    };
    f.air.gx = f.air.cx + Math.cos(f.air.angle) * f.air.radius;
    f.air.gz = f.air.cz + Math.sin(f.air.angle) * f.air.radius;
    f.state = 'air';
    f.t = 0;
    // a ripple: nearest birds go first
    for (const b of f.birds) {
      const d = Math.hypot(b.x - from.x, b.z - from.z);
      b.delay = (threat ? Math.max(0, d - 1) * 0.05 : 0.4) + this.rand() * 0.25;
      b.mode = 'fly';
      b.t = 0;
      b.launched = false;
    }
    let mx = 0, mz = 0;
    for (const b of f.birds) { mx += b.x; mz += b.z; }
    const n = f.birds.length;
    this.events.push({ type: 'takeoff', x: mx / n, y: this.heightAt(mx / n, mz / n) + 1, z: mz / n, flock: f, startled: !!threat });
  }

  /** Back down: the home patch if it's quiet now, otherwise another patch nearby, or the trees. */
  chooseLanding(f, threats) {
    const quiet = (s) => !threats.some((t) => (t.kind === 'player' || t.kind === 'dog' || t.kind === 'car') && Math.hypot(t.x - s.x, t.z - s.z) < 14);
    const sites = this.sites.filter((s) => Math.hypot(s.x - f.site.x, s.z - f.site.z) < 90 && quiet(s) && !this.flocks.some((o) => o !== f && o.site === s && o.state !== 'air'));
    const trees = this.perches.filter((p) => Math.hypot(p.x - f.air.cx, p.z - f.air.cz) < 45);
    const roost = trees.length >= 2 && this.rand() < (quiet(f.site) ? 0.3 : 0.65);
    f.state = 'landing';
    f.t = 0;
    if (roost) {
      f.landOn = 'perch';
      const picks = [];
      for (let k = 0; k < Math.min(3, trees.length); k++) picks.push(trees[Math.floor(this.rand() * trees.length)]);
      for (const b of f.birds) {
        const tr = picks[Math.floor(this.rand() * picks.length)];
        const a = this.rand() * 6.28, r = this.rand() * (tr.r || 1.5) * 0.6;
        b.tx = tr.x + Math.cos(a) * r; b.tz = tr.z + Math.sin(a) * r; b.ty = tr.y - this.rand() * 1.2;
        b.mode = 'land';
      }
      f.site = { x: picks[0].x, z: picks[0].z };
    } else {
      f.landOn = 'ground';
      const site = quiet(f.home) ? f.home : sites.length ? sites[Math.floor(this.rand() * sites.length)] : f.home;
      f.site = site;
      for (const b of f.birds) {
        const a = this.rand() * 6.28, r = Math.sqrt(this.rand()) * 4.5;
        b.tx = site.x + Math.cos(a) * r; b.tz = site.z + Math.sin(a) * r; b.ty = this.heightAt(b.tx, b.tz);
        b.mode = 'land';
      }
    }
  }

  groundBird(f, b, dt) {
    b.spread += (0 - b.spread) * Math.min(1, dt * 8);
    b.amp = 0;
    b.pitch += (0 - b.pitch) * Math.min(1, dt * 6);
    b.roll = 0;
    if (b.hop > 0) {
      // a two-footed hop
      b.hop -= dt;
      const k = 1 - Math.max(0, b.hop) / 0.26;
      b.x = b.hopFrom.x + (b.hopTo.x - b.hopFrom.x) * k;
      b.z = b.hopFrom.z + (b.hopTo.z - b.hopFrom.z) * k;
      b.y = this.heightAt(b.x, b.z) + Math.sin(k * Math.PI) * 0.09;
      if (b.hop <= 0) b.y = this.heightAt(b.x, b.z);
    } else if ((b.act -= dt) <= 0) {
      const r = this.rand();
      if (r < 0.45) b.peck = 0.5 + this.rand() * 0.6; // peck at the grass
      else if (r < 0.8) {
        // hop on, wandering, but drift back towards the flock's patch
        const toX = f.site.x - b.x, toZ = f.site.z - b.z, far = Math.hypot(toX, toZ) > 5;
        const yaw = far ? Math.atan2(-toX, -toZ) + (this.rand() - 0.5) : b.yaw + (this.rand() - 0.5) * 1.6;
        const len = 0.25 + this.rand() * 0.45;
        b.yaw = yaw;
        b.hopFrom = b.hopFrom || { x: 0, z: 0 };
        b.hopTo = b.hopTo || { x: 0, z: 0 };
        b.hopFrom.x = b.x; b.hopFrom.z = b.z;
        b.hopTo.x = b.x - Math.sin(yaw) * len; b.hopTo.z = b.z - Math.cos(yaw) * len;
        b.hop = 0.26;
      } else b.yaw += (this.rand() - 0.5) * 2.2; // look round
      b.act = 0.4 + this.rand() * 1.6;
    }
    if (b.peck > 0) {
      b.peck -= dt;
      b.nod = 0.75 * Math.max(0, Math.sin(b.peck * 18));
    } else b.nod *= Math.exp(-dt * 10);
  }

  perchBird(b, dt) {
    b.spread += (0 - b.spread) * Math.min(1, dt * 8);
    b.amp = 0;
    b.pitch *= Math.exp(-dt * 6);
    b.roll = 0;
    if ((b.act -= dt) <= 0) { b.yaw += (this.rand() - 0.5) * 1.4; b.act = 1 + this.rand() * 3; }
    b.nod = 0.15 * Math.max(0, Math.sin(b.t * 0.7));
  }

  flyBird(f, b, dt) {
    if (b.mode === 'fly' && !b.launched) {
      if (b.t < b.delay) { this.groundBird(f, b, dt); return; }
      // jump into the air
      b.launched = true;
      const a = f.air;
      let ax = a.gx - b.x, az = a.gz - b.z;
      const al = Math.hypot(ax, az) || 1;
      b.vx = (ax / al) * 3; b.vz = (az / al) * 3; b.vy = 4.5 + this.rand() * 1.5;
      b.nod = 0;
    }
    let gx, gy, gz, arrive = false;
    if (b.mode === 'land') {
      gx = b.tx; gy = b.ty; gz = b.tz; arrive = true;
    } else {
      const a = f.air;
      gx = a.gx + b.ox; gz = a.gz + b.oz;
      gy = this.heightAt(a.gx, a.gz) + a.alt + b.oy;
    }
    const dx = gx - b.x, dy = gy - b.y, dz = gz - b.z;
    const dist = Math.hypot(dx, dy, dz);
    // steer: seek (arrive when landing) with a top speed
    const top = arrive ? Math.min(9, 1.2 + dist * 0.9) : 9.5;
    const k = dist > 1e-4 ? top / dist : 0;
    let ax = (dx * k - b.vx) * 2.2, ay = (dy * k - b.vy) * 2.2, az = (dz * k - b.vz) * 2.2;
    const am = Math.hypot(ax, ay, az), maxA = 14;
    if (am > maxA) { ax *= maxA / am; ay *= maxA / am; az *= maxA / am; }
    // banking: sideways acceleration relative to heading
    const fx = -Math.sin(b.yaw), fz = -Math.cos(b.yaw);
    const lateral = ax * fz - az * fx;
    b.vx += ax * dt; b.vy += ay * dt; b.vz += az * dt;
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    const ground = this.heightAt(b.x, b.z);
    if (b.y < ground) { b.y = ground; if (b.vy < 0) b.vy = 0; }
    const hs = Math.hypot(b.vx, b.vz);
    if (hs > 0.3) b.yaw += wrap(Math.atan2(-b.vx, -b.vz) - b.yaw) * Math.min(1, dt * 6);
    b.pitch = Math.atan2(b.vy, Math.max(hs, 0.5)) * 0.6;
    b.roll += (Math.max(-0.7, Math.min(0.7, -lateral * 0.06)) - b.roll) * Math.min(1, dt * 4);
    // wings: beat hard climbing or slow, glide when dropping or cruising fast
    const flapping = b.vy > -0.3 || hs < 6 || arrive;
    b.amp += ((flapping ? 0.95 : 0.12) - b.amp) * Math.min(1, dt * 5);
    b.spread += (1 - b.spread) * Math.min(1, dt * 10);
    b.phase += dt * (flapping ? 17 : 4);
    if (arrive && dist < 0.35) {
      b.mode = f.landOn === 'perch' ? 'perch' : 'ground';
      b.x = gx; b.y = gy; b.z = gz;
      b.vx = b.vy = b.vz = 0;
      b.act = 0.5 + this.rand();
      b.t = 0;
    }
  }

  /** Every bird of every active flock: (bird) callbacks for drawing. */
  forEachBird(fn) {
    for (const f of this.flocks) if (f.active) for (const b of f.birds) fn(b, f);
  }
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export { ACTIVE_R as CROW_RANGE, GRAVITY };
