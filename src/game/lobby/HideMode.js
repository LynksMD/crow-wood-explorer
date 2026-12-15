import * as THREE from 'three';
import { nearAnyPoly } from '../../../shared/arena.js';
import { sfx } from '../sfx.js';
import { clock } from './format.js';
import { HideRide } from '../hide/Hideout.js';
import { FIND_TOUCH, arenaPolys, shoutHint } from '../hide/rules.js';

/**
 * Hide and seek for everyone in a lobby, in The Bongs and Crowy (server/games.js → Hide
 * referees). The server picks the seeker at random; everyone meets at The Den.
 *
 *  - Counting: the seeker's screen goes dark and they stay put; everyone else has 45 s to
 *    hide. F crawls into a den, behind a log pile or into the bushes (src/game/hide/Hideout.js):
 *    in one, you're out of sight. Out in the open you can still hide behind things.
 *  - Seeking: a seeker finds you by running into you out in the open, or by looking in the
 *    spot you're in (F next to it). A spot rustles now and then when a seeker is close, and
 *    every 30 s every hider shouts "Coo-ee!" (seekers hear roughly where from).
 *  - Found players join the seekers. Nobody's name shows over their head while they hide.
 */
export class HideMode {
  static kind = 'hide';

  /** setup for the server: The Bongs and Crowy, and the meeting point (The Den). */
  static setup(world) {
    const areas = arenaPolys(world.features.areas);
    const den = world.hideouts?.find((s) => s.main) || world.hideouts?.[0];
    if (!areas.length || !den) return null;
    return { areas, start: [Math.round(den.x * 10) / 10, Math.round(den.z * 10) / 10] };
  }

  constructor(games) {
    this.kind = 'hide';
    this.games = games;
    this.play = games.play;
    this.placed = false;
    this.findAt = 0;
    this.rustleAt = new Map(); // spot → next time it may rustle
    this.blind = document.getElementById('hs-blind');
    // an orange marker over the seekers, so hiders know who to keep away from
    this.markers = [];
    this.play.hideGame = this;
  }

  get me() {
    return this.games.myId;
  }

  /** A game's on: people in hiding spots are out of sight. */
  get on() {
    return !!this.g && (this.g.phase === 'hide' || this.g.phase === 'seek');
  }

  get seeking() {
    return !!this.g?.seekers?.includes(this.me);
  }

  /** I'm a seeker and it's time to look: F at a hiding spot looks in it. */
  get searching() {
    return this.g?.phase === 'seek' && this.seeking;
  }

  /** Hide the name over this player's head? (Hiders' names while a seeker is looking.) */
  hidesLabel(id) {
    const g = this.g;
    return !!g && this.on && this.seeking && !g.seekers.includes(id);
  }

  state(g, prev) {
    const player = this.games.player;
    const wasSeeking = this.seeking;
    this.g = g;
    this.areas = g.areas;
    if (!this.placed && (g.phase === 'ready' || g.phase === 'hide')) {
      this.placed = true;
      this.placeMe(g);
    }
    player.bounds = (x, z) => this.keepIn(x, z);
    for (const [id, r] of this.games.online.remotes) r.badge = g.seekers.includes(id) ? 'Seeker' : null;
    const turned = prev?.k === 'hide' && prev.phase !== g.phase;
    if (turned && g.phase === 'hide') {
      sfx.whistle();
      if (this.seeking) this.games.hud.banner('You\'re seeking!', 'Eyes shut. Count to 45…', 'cpu', 2600);
      else this.games.hud.banner('Hide!', `${this.games.name(g.seeker)} is counting. F to get in a den, behind logs or in the bushes`, 'you', 3200);
    }
    if (turned && g.phase === 'seek') {
      sfx.whistle();
      if (this.seeking) this.games.hud.banner('Coming, ready or not!', 'Run into hiders, or F to look in a hiding spot', 'cpu', 3000);
      else this.games.hud.banner('Coming, ready or not!', `${this.games.name(g.seeker)} is looking. Keep still…`, 'you', 2600);
    }
    if (!wasSeeking && this.seeking && prev && g.phase === 'seek' && this.hiding()) this.play.leave(); // found in my den: out I come
    this.blindfold();
  }

  /** Everyone round The Den: the seeker at the start, the rest in a ring. */
  placeMe(g) {
    const [cx, cz] = g.start;
    const i = g.ids.indexOf(this.me), n = g.ids.length;
    const ang = (i / Math.max(1, n)) * Math.PI * 2, r = g.seeker === this.me ? 0 : 5;
    let x = cx + Math.cos(ang) * r, z = cz + Math.sin(ang) * r;
    if (!nearAnyPoly(x, z, g.areas)) { x = cx; z = cz; }
    this.play.leave();
    const p = this.games.player;
    p.teleport(x, z, Math.atan2(-(cx - x), -(cz - z)) || p.facing);
    this.games.online.travelled();
    this.games.hud.toast(g.seeker === this.me ? 'You\'re the seeker! You\'ll count with your eyes shut.' : `${this.games.name(g.seeker)} is the seeker. Get ready to hide!`, 4000);
  }

  /** Player.bounds: in the area you stay in it; the seeker stays put while counting. */
  keepIn(x, z) {
    const p = this.games.player.position, a = this.areas, g = this.g;
    if (!a || !g) return [x, z];
    if ((g.phase === 'ready' || g.phase === 'hide') && g.seeker === this.me) return [p.x, p.z];
    if (nearAnyPoly(x, z, a) || !nearAnyPoly(p.x, p.z, a)) return [x, z];
    if (nearAnyPoly(x, p.z, a)) return [x, p.z];
    if (nearAnyPoly(p.x, z, a)) return [p.x, z];
    return [p.x, p.z];
  }

  /** The seeker can't see while counting. */
  blindfold() {
    const g = this.g, on = !!g && g.phase === 'hide' && g.seeker === this.me;
    if (!this.blind) return;
    this.blind.hidden = !on;
    if (on) {
      this.blind.querySelector('.hs-blind-count').textContent = Math.ceil((this.games.left ?? 0) / 1000);
      this.blind.querySelector('.hs-blind-sub').textContent = 'Everyone else is hiding. Then find them: run into them, or look in the dens, behind the log piles and in the bushes.';
    }
  }

  /** The hiding spot I'm in, or null. */
  hiding() {
    return this.play.ride instanceof HideRide ? this.play.ride.item : null;
  }

  /** The hiding spot another player is in, or null. */
  spotOf(r) {
    const m = /^(hide:\d+)\/0$/.exec(r?.ride || '');
    return m ? this.play.byId.get(m[1]) || null : null;
  }

  event(e) {
    const games = this.games, me = this.me, hud = games.hud;
    if (e.e === 'found') {
      if (e.id === me) {
        sfx.pointLost();
        hud.banner('Found!', `${games.name(e.by)} found you. Now help them look`, 'cpu', 2600);
        if (this.hiding()) this.play.leave();
      } else if (e.by === me) {
        sfx.pointWon();
        hud.banner(`Found ${games.name(e.id)}!`, 'They\'re seeking with you now', 'you', 2000);
      } else {
        hud.toast(`${games.name(e.by)} found ${games.name(e.id)}`);
      }
    } else if (e.e === 'shout' && Array.isArray(e.at)) {
      const p = games.player.position;
      for (const [x, z] of e.at.slice(0, 4)) sfx.at({ x, y: 1.4, z }, { ref: 8, max: 400 }).cooee();
      if (this.seeking) {
        const hints = e.at.slice(0, 3).map(([x, z]) => shoutHint(p, { x, z }));
        hud.toast(`Coo-ee! ${e.at.length === 1 ? 'Someone shouted' : 'Shouts'} ${hints.join('; ')}`, 5000);
      } else {
        hud.toast('Coo-ee! (Everyone hiding shouts, so the seekers know roughly where to look.)', 3500);
      }
    } else if (e.e === 'seeker') {
      hud.toast(e.id === me ? 'The seeker left: you\'re seeking now!' : `The seeker left: ${games.name(e.id)} is seeking now`, 4000);
    }
  }

  /** F at a hiding spot while I'm seeking: is anyone hiding in it? */
  search(item) {
    if (!this.searching) return;
    this.games.player.character.trigger?.('Use');
    const g = this.g;
    for (const [id, r] of this.games.online.remotes) {
      if (g.seekers.includes(id) || !g.ids.includes(id) || this.spotOf(r) !== item) continue;
      this.games.send({ a: 'find', id });
      item.rustle(true);
      return;
    }
    sfx.rustle();
    this.games.hud.pop(`Nobody ${item.where}`, 'warn');
  }

  hid() {}

  update(dt) {
    const g = this.g, games = this.games;
    if (!g) return '';
    this.blindfold();
    this.updateMarkers(g);
    const now = performance.now();
    // hiding spots with someone in them rustle now and then when a seeker's close
    if (g.phase === 'seek') {
      const p = games.player.position;
      const spots = [];
      for (const [id, r] of games.online.remotes) if (!g.seekers.includes(id) && g.ids.includes(id)) { const s = this.spotOf(r); if (s) spots.push(s); }
      if (!this.seeking && this.hiding()) spots.push(this.hiding());
      for (const s of spots) {
        const near = this.seeking ? Math.hypot(p.x - s.x, p.z - s.z) : this.nearestSeeker(s);
        if (near > 20 || (this.rustleAt.get(s) || 0) > now) continue;
        this.rustleAt.set(s, now + 6000 + Math.random() * 6000);
        s.rustle(near < 8);
      }
    }
    if (g.phase === 'ready') return g.seeker === this.me ? 'You\'re the seeker…' : 'Get ready to hide!';
    if (g.phase === 'hide') {
      if (g.seeker === this.me) return 'Eyes shut! Counting…';
      if (this.seeking) return 'You\'re seeking: wait for the count';
      const h = this.hiding();
      return h ? `Hiding ${h.where}. Keep still! (F come out)` : 'Hide! F to get in a den, behind logs or in the bushes';
    }
    if (g.phase !== 'seek') return '';
    if (!this.seeking) {
      const h = this.hiding();
      return h ? `Hiding ${h.where}. Keep still…` : 'Stay hidden! (F in a den, behind logs or in the bushes)';
    }
    // seeking: running into someone out in the open finds them
    const p = games.player.position;
    let best = null, bd = FIND_TOUCH;
    for (const id of g.ids) {
      if (g.seekers.includes(id)) continue;
      const r = games.online.remotes.get(id);
      if (!r || this.spotOf(r)) continue;
      const q = r.object.position, d = Math.hypot(q.x - p.x, q.z - p.z);
      if (d < bd) { best = id; bd = d; }
    }
    if (best !== null && now - this.findAt > 400) {
      this.findAt = now;
      games.send({ a: 'find', id: best });
    }
    const left = g.ids.filter((id) => !g.seekers.includes(id)).length;
    return `Find them! ${left} still hiding. Run into them, or F to look in a hiding spot`;
  }

  nearestSeeker(s) {
    let best = Infinity;
    for (const id of this.g.seekers) {
      const q = this.games.posOf(id);
      if (q) best = Math.min(best, Math.hypot(q.x - s.x, q.z - s.z));
    }
    return best;
  }

  updateMarkers(g) {
    const ids = g.phase === 'over' ? [] : g.seekers.filter((id) => id !== this.me);
    while (this.markers.length < ids.length) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.55, 14), new THREE.MeshBasicMaterial({ color: '#ff9f1c', toneMapped: false }));
      cone.rotation.x = Math.PI;
      cone.name = 'hide-seeker-marker';
      this.games.scene.add(cone);
      this.markers.push(cone);
    }
    const bob = Math.sin(performance.now() / 180) * 0.08;
    this.markers.forEach((m, i) => {
      const q = i < ids.length ? this.games.posOf(ids[i]) : null;
      m.visible = !!q;
      if (q) { m.position.set(q.x, q.y + 2.45 + bob, q.z); m.updateMatrixWorld(); }
    });
  }

  info() {
    const g = this.g, games = this.games;
    if (!g || g.phase === 'over') return null;
    const hiders = g.ids.filter((id) => !g.seekers.includes(id)).length;
    const lines = [g.seeker === this.me ? 'You\'re the seeker' : `Seeker: ${games.name(g.seeker)}`];
    if (g.phase === 'seek') lines.push(`${hiders} still hiding · ${Object.keys(g.found || {}).length} found`);
    if (this.seeking && g.seeker !== this.me) lines.push('You\'re seeking now');
    return { title: 'Hide and seek', lines };
  }

  clockText() {
    const left = this.games.left;
    if (left == null) return '';
    if (this.g?.phase === 'ready') return `Starts in ${Math.ceil(left / 1000)}`;
    if (this.g?.phase === 'hide') return `Hide! ${Math.ceil(left / 1000)}`;
    return clock(left + 999);
  }

  dispose() {
    this.games.player.bounds = null;
    if (this.blind) this.blind.hidden = true;
    for (const m of this.markers) { m.removeFromParent(); m.geometry.dispose(); m.material.dispose(); }
    this.markers = [];
    for (const r of this.games.online.remotes.values()) r.badge = null;
    if (this.play.hideGame === this) this.play.hideGame = null;
  }
}
