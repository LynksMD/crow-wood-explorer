import * as THREE from 'three';
import { Character } from '../../characters/Character.js';
import { buildRooms } from './rooms.js';
import { formatMoney } from '../money.js';
import { sfx } from '../sfx.js';
import { STOCK, served, shelfAt, effect } from './stock.js';
import { ShopMenu } from './ShopMenu.js';

const DOOR_REACH = 1.7; // how close to a shop door you need to be (from its middle, out on the pavement)
const EXIT_REACH = 1.3;
const COUNTER_REACH = 1.6;
const FADE = 0.22; // seconds to black, and the same back
const SIGN_TEXT = { shop: 'Groceries · Off Licence', takeaway: 'Fish & Chips', pub: 'Free House', house: 'Home' };

/**
 * Going into shops, takeaways and pubs (Phase 5a). `F` at a door: a short fade, and you're
 * inside that building's kind of room (src/game/interiors/rooms.js); `F` at the door inside
 * brings you back out onto the pavement. The street carries on meanwhile (cars, the ball,
 * other players); it just isn't drawn while you're inside.
 *
 * While inside:
 *  - the player and camera use the room's own collision (walls, counters, tables) instead of
 *    the map's;
 *  - everything outdoors is hidden (one flag per top-level object, put back on the way out), the
 *    sun is turned off and the sky fill turned warm and even, since the rooms carry their lamp
 *    light baked in;
 *  - streaming (grass, tree detail), the minimap and the position readout follow the door, so
 *    nothing reloads when you come back out;
 *  - online, the lobby is told which building you're in (`in`); others see a label at its door.
 */
export class Interiors {
  constructor({ world, scene, player, follow, hud, atmosphere, graphics }) {
    Object.assign(this, { world, scene, player, follow, hud, atmosphere, graphics });
    this.play = null; // PlayKit (Lano waits outside), set by main
    this.jobs = null; // Jobs (Raj's paper round), set by main
    this.money = null; // Money (what's in your pocket), set by main
    this.online = null; // Online (tell the lobby which building we're in), set by main
    this.entrances = (world.entrances || []).filter((e) => e.kind || e.shut);
    this.byId = new Map(this.entrances.filter((e) => e.id).map((e) => [e.id, e]));
    this.rooms = buildRooms();
    for (const r of Object.values(this.rooms)) {
      r.world = { collision: r.collision, heightAt: r.heightAt, isRoom: true };
      scene.add(r.group);
    }
    this.current = null; // { entrance, room } while inside
    this.fade = null; // { t, dir, then } during the fade
    this.hidden = new Map(); // what we hid on the way in → whether it was showing
    this.menu = null; // ShopMenu: what's on the shelf you're looking at
    this.lineIndex = {};
    this.overlay = document.createElement('div');
    Object.assign(this.overlay.style, { position: 'fixed', inset: '0', background: '#050505', opacity: '0', pointerEvents: 'none', zIndex: '40', transition: 'none' });
    document.body.appendChild(this.overlay);
    this._v = new THREE.Vector3();
  }

  /** The people behind the counters (cartoon characters; built before the shader warm-up). */
  async loadStaff() {
    await Promise.all(Object.values(this.rooms).map(async (room) => {
      const def = room.staffDef;
      if (!def) return;
      const character = await Character.create(def);
      if (def.apron && character.body) {
        const apron = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.62, 0.03), new THREE.MeshStandardMaterial({ color: def.apron, roughness: 0.8 }));
        apron.position.set(0, 0.92, -0.2);
        character.body.add(apron);
      }
      const o = character.object;
      o.position.set(room.staff.x - room.group.position.x, 0, room.staff.z - room.group.position.z);
      room.group.add(o);
      room.staffCharacter = character;
      room.staffName = def.name;
    }));
  }

  get inside() {
    return !!this.current;
  }

  /** The building we're in, as the lobby knows it ('pub:w350342616'), or null on the street. */
  get spaceId() {
    return this.current?.entrance.id ?? null;
  }

  get busy() {
    return !!this.fade;
  }

  /** Where the outside world should centre itself (streaming, the minimap): the door while we're in. */
  focus(pos) {
    if (!this.current) return pos;
    const e = this.current.entrance;
    return this._v.set(e.x + e.nx * 1.2, this.world.heightAt(e.x, e.z), e.z + e.nz * 1.2);
  }

  /** For the HUD's "where" line while inside. */
  describe() {
    if (!this.current) return null;
    const n = this.current.entrance.name;
    return { area: n.charAt(0).toUpperCase() + n.slice(1), street: null };
  }

  /** The street door of a building (for other players' "inside" labels). */
  doorOf(id) {
    const e = this.byId.get(id);
    return e ? { x: e.x + e.nx * 0.8, z: e.z + e.nz * 0.8, y: this.world.heightAt(e.x, e.z), name: e.name } : null;
  }

  /** The nearest door you're standing at, out on the pavement in front of it. */
  doorNear(p) {
    let best = null, bestD = DOOR_REACH;
    for (const e of this.entrances) {
      const ox = e.x + e.nx * 0.6, oz = e.z + e.nz * 0.6;
      const d = Math.hypot(p.x - ox, p.z - oz);
      if (d >= bestD) continue;
      if ((p.x - e.x) * e.nx + (p.z - e.z) * e.nz < 0.1) continue; // (not from round the back)
      best = e; bestD = d;
    }
    return best;
  }

  /**
   * The prompt for whatever's in reach (a door, the exit, the counter), acting on F.
   * `free`: nothing else wants F and we're on foot. Returns the prompt text or null.
   */
  interact(fPressed, free) {
    if (this.fade || this.menu?.open) return '';
    const p = this.player.position;
    if (this.current) {
      const { room } = this.current;
      if (Math.hypot(p.x - room.exit.x, p.z - room.exit.z) < EXIT_REACH) {
        if (fPressed) this.leave();
        return 'F go back outside';
      }
      if (room.counter && Math.hypot(p.x - room.counter.x, p.z - room.counter.z) < COUNTER_REACH) {
        const work = this.jobs?.at[room.kind];
        if (fPressed) { if (work) this.ask(); else this.browse('counter'); }
        return work ? `F talk to ${room.staffName}` : `F buy from ${room.staffName}`;
      }
      const shelf = shelfAt(room.shelves, p.x, p.z, this.player.facing);
      if (shelf) {
        if (fPressed) this.browse(shelf.id);
        const { title } = STOCK[room.kind][shelf.id];
        return `F buy ${title.charAt(0).toLowerCase()}${title.slice(1)}`;
      }
      return null;
    }
    if (!free) return null;
    const e = this.doorNear(p);
    if (!e) return null;
    if (e.shut) {
      if (fPressed) this.hud.toast(e.shutter ? 'The shutter\'s down. Nobody\'s in.' : 'It\'s locked.');
      return e.shutter ? 'Shut (the shutter\'s down)' : 'Shut';
    }
    if (fPressed) this.enter(e);
    return `F go into ${e.name}`;
  }

  /** Opens the menu for a shelf, a fridge or the counter (stock.js). */
  browse(id) {
    this.open(STOCK[this.current.room.kind][id]);
  }

  open(what) {
    this.menu ||= new ShopMenu({ player: this.player, money: this.money });
    this.menu.onBuy = (item) => (item.go ? item.go() || '' : this.buy(item));
    this.menu.show(what);
  }

  /** At a counter with work going (src/game/jobs): are you buying, or after a job? */
  ask() {
    const { room, entrance } = this.current, title = room.staffName;
    const back = { name: 'Back', go: () => this.ask() };
    const yes = (job) => () => { this.menu.close(); this.hud.say(title, this.jobs.take(job, entrance), 6000); };
    // (told what the job is, and what's awkward about it, before saying yes)
    const about = (o) => () => this.open({ title: o.name, brief: `${title}: ${o.brief}`, items: [{ name: o.yes, go: yes(o.job) }, { name: 'Not today', go: () => this.ask() }] });
    const work = () => {
      const jobs = this.jobs.offers(room.kind, entrance);
      this.open({
        title, brief: `${title}: ${jobs.length ? 'Might have. Have a look.' : 'Nothing going here at the moment, sorry.'}`,
        items: [...jobs.map((o) => ({ name: o.name, pay: o.pay, go: about(o) })), back],
      });
    };
    this.open({
      title, brief: `${title}: What can I do for you?`,
      items: [{ name: 'Buy something', go: () => this.browse('counter') }, { name: 'Got any jobs going?', go: work }],
    });
  }

  /** Returns what they say about it. */
  buy(item) {
    const { room } = this.current, who = room.staffName;
    if (item.over18 && this.player.character?.def?.under18) return `${who}: Not in that uniform, you're not. Nice try.`;
    if (!this.money.spend(item.price)) return `${who}: That's ${formatMoney(item.price)}. You're ${formatMoney(item.price - this.money.balance)} short, sorry.`;
    this.player.character?.trigger?.('Use'); // hand it over the counter
    sfx.ui('confirm');
    const got = this.use(item);
    return `${who}: ${served(room.kind)}${got && ` (${got})`}`;
  }

  /** Eaten or drunk there and then (there's nowhere to carry it yet). Returns what it did for you. */
  use(item) {
    const { health } = this.player, was = health.hp;
    if (item.health) this.player.eat(item.health);
    if (item.stamina) this.player.addStamina(item.stamina);
    // (alcohol, tobacco and vapes have neither: they don't do anything yet)
    if (item.health) return health.hp > was ? `+${Math.ceil(health.hp - was)} health` : 'health already full';
    return effect(item);
  }

  /* ------------------------------------------------------------ in and out */

  enter(e) {
    if (this.fade || this.current || !e?.kind) return;
    this.player.character?.trigger?.('Use'); // a push on the door
    this.startFade(() => this.goIn(e));
  }

  leave() {
    if (this.fade || !this.current) return;
    this.player.character?.trigger?.('Use');
    this.startFade(() => this.goOut());
  }

  /** Out at once, no fade (travelling on the map, the lobby putting us somewhere else). */
  leaveNow({ tell = true } = {}) {
    if (!this.current) return;
    this.menu?.close();
    this.fade = null;
    this.overlay.style.opacity = '0';
    this.player.frozen = this.frozenBefore ?? false;
    this.goOut({ tell });
  }

  startFade(then) {
    this.frozenBefore = this.player.frozen;
    this.player.frozen = true;
    this.fade = { t: 0, dir: 1, then };
  }

  goIn(e) {
    const room = this.rooms[e.kind];
    if (!room) return;
    this.current = { entrance: e, room };
    this.play?.leave();
    // Lano waits by the door rather than walking off across the map to find us
    const buddy = this.play?.buddy;
    this.buddyWaiting = !!buddy?.following;
    if (this.buddyWaiting) {
      buddy.release();
      const npc = buddy.npc;
      npc.controlled = true;
      npc.driveSpeed = 0;
      npc.pose = null;
      const t = e.t + (e.t > 1.5 ? -1.3 : 1.3), bx = e.ax + e.dx * t + e.nx * 1.0, bz = e.az + e.dz * t + e.nz * 1.0;
      const f = this.world.collision.findFreeSpot(bx, bz, 0.4);
      npc.object.position.set(f.x, this.world.heightAt(f.x, f.z), f.z);
      npc.facing = Math.atan2(-(e.x - f.x), -(e.z - f.z)); // facing the door
    }

    room.sign(e.named ? e.name : SIGN_TEXT[e.kind]);
    // the street goes dark (not drawn), the room lights up
    this.hidden = new Map();
    this.hideStreet();
    room.group.visible = true;
    const a = this.atmosphere, s = this.scene;
    this.savedLight = {
      sun: a.sun.intensity, hemi: a.hemi.intensity, sky: a.hemi.color.clone(), ground: a.hemi.groundColor.clone(),
      env: s.environmentIntensity, fog: s.fog?.density,
    };
    a.sun.intensity = 0;
    a.hemi.color.set('#fff1dc');
    a.hemi.groundColor.set('#8a7660');
    a.hemi.intensity = 1.6;
    s.environmentIntensity = 0.22;
    if (s.fog) s.fog.density = 0;
    this.graphics.shadowCache?.invalidate();

    this.player.world = room.world;
    this.follow.world = room.world;
    this.player.teleport(room.spawn.x, room.spawn.z, room.spawn.facing);
    this.savedZoom = this.follow.zoomGoal;
    this.follow.zoomGoal = Math.min(this.follow.zoomGoal, 4.2);
    this.follow.reset(this.player);
    this.online?.enterSpace(e.id);
    this.hud.banner(e.name.charAt(0).toUpperCase() + e.name.slice(1), 'F at the door to go back out', '', 1800);
  }

  goOut({ tell = true } = {}) {
    const cur = this.current;
    if (!cur) return;
    const { entrance: e, room } = cur;
    this.current = null;
    room.group.visible = false;
    for (const [o, was] of this.hidden) o.visible = was;
    this.hidden = new Map();
    const a = this.atmosphere, s = this.scene, L = this.savedLight;
    if (L) {
      a.sun.intensity = L.sun;
      a.hemi.intensity = L.hemi;
      a.hemi.color.copy(L.sky);
      a.hemi.groundColor.copy(L.ground);
      s.environmentIntensity = L.env;
      if (s.fog && L.fog !== undefined) s.fog.density = L.fog;
    }
    this.graphics.shadowCache?.invalidate();

    this.player.world = this.world;
    this.follow.world = this.world;
    // back on the pavement, just outside the door, facing the street
    this.player.teleport(e.x + e.nx * 1.0, e.z + e.nz * 1.0, Math.atan2(-e.nx, -e.nz));
    this.follow.zoomGoal = this.savedZoom ?? this.follow.zoomGoal;
    this.follow.reset(this.player);
    if (this.buddyWaiting && this.play?.buddy?.npc) {
      const b = this.play.buddy;
      b.state = 'follow';
      b.npc.controlled = true;
      b.lineCool = 0;
      b.say(['Took your time!', 'Get us anything?', 'Right, where next?']);
    }
    this.buddyWaiting = false;
    if (tell) this.online?.enterSpace(null);
  }

  /** Hides every top-level object that isn't the room, us, other players or a light (remembering whether it showed). */
  hideStreet() {
    const room = this.current?.room;
    for (const o of this.scene.children) {
      if (o === room?.group || o === this.player.object || o.isLight || o === this.atmosphere.sun.target || o.name.startsWith('remote:')) continue;
      if (!this.hidden.has(o)) this.hidden.set(o, o.visible);
      o.visible = false;
    }
  }

  /** The lobby put us somewhere (a correction): if that's out on the street, we're no longer inside. */
  onFix(p) {
    if (this.current && p[0] < 575) this.leaveNow({ tell: false });
  }

  /* ------------------------------------------------------------ per frame */

  update(dt, camera) {
    if (this.fade) {
      const f = this.fade;
      f.t += (dt / FADE) * f.dir;
      if (f.dir > 0 && f.t >= 1) {
        f.t = 1;
        f.then();
        f.dir = -1;
      } else if (f.dir < 0 && f.t <= 0) {
        this.fade = null;
        this.player.frozen = this.frozenBefore ?? false;
      }
      this.overlay.style.opacity = String(Math.max(0, Math.min(1, f?.t ?? 0)));
      if (!this.fade) this.overlay.style.opacity = '0';
    }
    if (!this.current) return;
    // things the street's own code shows again (rain, a car's lights, new arrivals) stay hidden in here
    this.hideStreet();
    const { room } = this.current;
    const c = room.staffCharacter;
    if (c) {
      // face whoever's at the counter, otherwise the shop floor
      const p = this.player.position, sx = room.staff.x, sz = room.staff.z;
      const near = Math.hypot(p.x - sx, p.z - sz) < 4;
      const want = near ? Math.atan2(-(p.x - sx), -(p.z - sz)) : room.staff.facing;
      let d = want - (room.staffFacing ?? room.staff.facing);
      d = Math.atan2(Math.sin(d), Math.cos(d));
      room.staffFacing = (room.staffFacing ?? room.staff.facing) + d * (1 - Math.exp(-6 * dt));
      c.update(dt, { speed: 0, camera, facing: room.staffFacing });
    }
  }
}
