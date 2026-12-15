import * as THREE from 'three';
import { GAME } from '../../../shared/protocol.js';
import { pointInPoly } from '../../../shared/arena.js';
import { sfx } from '../sfx.js';
import { clock } from './format.js';

const ARENA_NAME = /^the bongs$/i;

/**
 * Tag in The Bongs. Everyone is moved into the wood; whoever is "it" waits a few seconds, then
 * chases. Running into someone tags them (the server checks you really were that close), and
 * they can't tag you straight back. You can't leave the wood until it's over. Least time as
 * "it" wins.
 */
export class TagMode {
  static kind = 'tag';

  /** The Bongs' outline from the map, cut down to at most 48 corners: [[x, z]…]. */
  static arena(world) {
    const area = world.features.areas.find((a) => ARENA_NAME.test(a.name || ''));
    const ring = area?.rings?.[0];
    if (!ring || ring.length < 3) return null;
    const pts = ring.map((p) => (Array.isArray(p) ? p : [p.x, p.z]));
    if (pts.length > 1 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts.pop();
    const step = Math.ceil(pts.length / 48);
    return pts.filter((_, i) => i % step === 0).map(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]);
  }

  constructor(games) {
    this.kind = 'tag';
    this.games = games;
    this.arena = null;
    this.placed = false;
    this.tagAt = 0;
    // a red marker over whoever is "it"
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.55, 14), new THREE.MeshBasicMaterial({ color: '#ff3b30', toneMapped: false }));
    cone.rotation.x = Math.PI; // point down at them
    cone.name = 'tag-it-marker';
    cone.visible = false;
    this.marker = cone;
    games.scene.add(cone);
  }

  get me() {
    return this.games.myId;
  }

  state(g, prev) {
    const player = this.games.player;
    this.g = g;
    this.arena = g.arena;
    // who can't be tagged yet (no tag-backs), as local times
    const now = performance.now();
    this.immuneUntil = Object.fromEntries(Object.entries(g.immune || {}).map(([id, ms]) => [id, now + ms]));
    if (!this.placed && (g.phase === 'ready' || g.phase === 'play')) {
      this.placed = true;
      this.placeMe(g);
    }
    // in the wood you stay in the wood (sliding along the edge); "it" waits at the start
    player.bounds = (x, z) => this.keepIn(x, z);
    // name tags: who's it
    for (const [id, r] of this.games.online.remotes) r.badge = id === g.it ? 'IT' : null;
    if (prev && prev.k === 'tag' && prev.phase === 'ready' && g.phase === 'play') {
      sfx.whistle();
      this.games.hud.banner(g.it === this.me ? 'You\'re it!' : `${this.games.name(g.it)} is it!`, g.it === this.me ? 'Run into someone to tag them' : 'Run!', g.it === this.me ? 'cpu' : 'you', 2200);
    }
  }

  placeMe(g) {
    const a = g.arena;
    let cx = 0, cz = 0;
    for (const [x, z] of a) { cx += x; cz += z; }
    cx /= a.length; cz /= a.length;
    // (the corners' average can be outside a bent wood: then the nearest point inside it)
    if (!pointInPoly(cx, cz, a)) {
      let best = null, bestD = Infinity;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const [x, z] of a) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      for (let x = x0; x <= x1; x += 2) {
        for (let z = z0; z <= z1; z += 2) {
          const d = Math.hypot(x - cx, z - cz);
          if (d < bestD && pointInPoly(x, z, a) && pointInPoly(x + 3, z, a) && pointInPoly(x - 3, z, a) && pointInPoly(x, z + 3, a) && pointInPoly(x, z - 3, a)) { best = [x, z]; bestD = d; }
        }
      }
      if (best) [cx, cz] = best;
    }
    // spread out round the middle (the one who's it in the middle)
    const i = g.ids.indexOf(this.me), n = g.ids.length;
    const ang = (i / n) * Math.PI * 2, r = g.it === this.me ? 0 : 9;
    let x = cx + Math.cos(ang) * r, z = cz + Math.sin(ang) * r;
    if (!pointInPoly(x, z, a)) { x = cx; z = cz; }
    const p = this.games.player;
    p.teleport(x, z, Math.atan2(-(cx - x), -(cz - z)) || p.facing);
    this.games.online.travelled();
    this.games.hud.toast(g.it === this.me ? 'You\'re it! Wait for the whistle, then tag someone.' : `${this.games.name(g.it)} is it. Run when the whistle goes!`, 4000);
  }

  /** Player.bounds: stay inside the wood (once in), and "it" stays put until the whistle. */
  keepIn(x, z) {
    const p = this.games.player.position, a = this.arena, g = this.g;
    if (!a || !g) return [x, z];
    if (g.phase === 'ready' && g.it === this.me) return [p.x, p.z];
    if (pointInPoly(x, z, a) || !pointInPoly(p.x, p.z, a)) return [x, z];
    if (pointInPoly(x, p.z, a)) return [x, p.z];
    if (pointInPoly(p.x, z, a)) return [p.x, z];
    return [p.x, p.z];
  }

  event(e) {
    const games = this.games, me = this.me;
    if (e.e !== 'tag') return;
    if (e.to === me) {
      sfx.pointLost();
      games.hud.banner('You\'re it!', e.by != null ? `${games.name(e.by)} got you` : 'Tag someone!', 'cpu', 1800);
    } else if (e.by === me) {
      sfx.pointWon();
      games.hud.banner(`Tagged ${games.name(e.to)}!`, 'No tag-backs for 3 seconds. Run!', 'you', 1800);
    } else {
      games.hud.toast(e.by != null ? `${games.name(e.by)} tagged ${games.name(e.to)}` : `${games.name(e.to)} is it now`);
    }
  }

  update() {
    const g = this.g, games = this.games;
    if (!g) return '';
    // the marker over whoever's it
    const itPos = games.posOf(g.it);
    this.marker.visible = !!itPos && g.phase !== 'over';
    if (itPos) {
      const bob = Math.sin(performance.now() / 180) * 0.08;
      this.marker.position.set(itPos.x, itPos.y + 2.45 + bob, itPos.z);
      this.marker.updateMatrixWorld();
    }
    if (g.phase === 'ready') return g.it === this.me ? 'You\'re it: wait for the whistle…' : 'Get away from whoever\'s it!';
    if (g.phase !== 'play') return '';
    if (g.it !== this.me) return `${games.name(g.it)} is it. Run!`;
    // I'm it: running into someone tags them
    const p = games.player.position, now = performance.now();
    let best = null, bestD = GAME.tagTouch;
    for (const id of g.ids) {
      if (id === this.me || (this.immuneUntil?.[id] || 0) > now) continue;
      const q = games.posOf(id);
      if (!q) continue;
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      if (d < bestD) { best = id; bestD = d; }
    }
    if (best !== null && now - this.tagAt > 350) {
      this.tagAt = now;
      games.send({ a: 'tag', id: best });
    }
    return 'You\'re it! Run into someone to tag them';
  }

  info() {
    const g = this.g, games = this.games;
    if (!g || g.phase === 'over') return null;
    const lines = [g.it === this.me ? 'You\'re it!' : `It: ${games.name(g.it)}`];
    const mine = g.itMs?.[this.me];
    if (mine != null) lines.push(`Your time as it: ${clock(mine)}`);
    return { title: 'Tag in The Bongs', lines };
  }

  clockText() {
    const left = this.games.left;
    if (left == null) return '';
    return this.g?.phase === 'ready' ? `Starts in ${Math.ceil(left / 1000)}` : clock(left + 999);
  }

  dispose() {
    this.games.player.bounds = null;
    this.marker.removeFromParent();
    this.marker.geometry.dispose();
    this.marker.material.dispose();
    for (const r of this.games.online.remotes.values()) r.badge = null;
  }
}
