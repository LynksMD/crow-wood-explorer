import * as C from './challenges.js';
import { ITEMS, SLOTS, unlocked, cleanEquipped, toggle as toggleItem, itemById } from './cosmetics.js';
import { Crows } from './crows.js';
import { wear } from '../characters/wear.js';
import { sfx } from './sfx.js';
import { getSaveStore } from '../account/SaveStore.js';

const MAX_FRIENDS = 30;

/**
 * Goals and progression: the challenge board (J), the "Today" tracker under the minimap, the
 * hidden crows, the wardrobe (cosmetics you unlock) and the friends leaderboard.
 *
 * The game reports what you do with note(event, value) (see challenges.js EVENTS): PlayKit's
 * records, drifts banked in Vehicles, Once Bounce results, crows found. Everything is saved in
 * Profile.progress / Profile.equipped, so it's kept between visits and, online, on the lobby
 * server too. Friends' records come with them when they're in your lobby
 * (server/room.js sends `rec`) and are remembered for the leaderboard (the save's `friends`
 * section, src/account/SaveStore.js, which goes to your account when you're signed in).
 */
/** "Guest 1", "Guest 2"…: what lobbies call people without an account (account usernames have no spaces). */
export const isGuestName = (name) => /^Guest \d+$/.test(name);

export class ChallengeBoard {
  constructor({ hud, profile, world, scene, player, online, minimap }) {
    Object.assign(this, { hud, profile, world, player, online });
    this.crows = new Crows({ world, scene, getBits: () => this.p.crowBits || 0 });
    this.crows.onFound = (c) => this.foundCrow(c);
    this.tab = 'challenges';
    this.open = false;
    this.checkTimer = 0;
    this.friendTimer = 0;
    this.friends = loadFriends();
    this.load();
    this.lastUnlocked = unlocked(this.p);
    this.$ = (id) => document.getElementById(id);
    this.bindUi();
    minimap?.addLayer?.((ctx, view) => this.drawMap(ctx, view));
    this.renderTracker();
    // signed in or out (src/account/Account.js): the whole save is swapped, so read it again
    getSaveStore().addEventListener('replace', () => {
      this.friends = loadFriends();
      this.sync();
      this.lastUnlocked = unlocked(this.p);
      this.renderTracker();
      if (this.open) this.render();
    });
  }

  get p() {
    return this.profile.data.progress;
  }

  /* ------------------------------------------------------------------ state */

  /** Today's and this week's challenges and how far you've got (a new day starts fresh). */
  load() {
    this.today = C.dayKey();
    this.week = C.weekKey();
    const noCrows = this.crows.total > 0 && C.popCount(this.p.crowBits || 0) >= this.crows.total;
    this.sets = {
      day: { list: C.pick('day', this.today, { noCrows: noCrows || !this.crows.total }), slot: C.parseSlot(this.p.day, this.today) },
      week: { list: C.pick('week', this.week, { noCrows: noCrows || !this.crows.total }), slot: C.parseSlot(this.p.week, this.week) },
    };
  }

  /** Re-read the saved slots: joining a lobby can merge in progress made on another device. */
  sync() {
    this.sets.day.slot = C.parseSlot(this.p.day, this.today);
    this.sets.week.slot = C.parseSlot(this.p.week, this.week);
  }

  save() {
    this.p.day = C.formatSlot(this.sets.day.slot);
    this.p.week = C.formatSlot(this.sets.week.slot);
    this.profile.data.equipped = cleanEquipped(this.profile.data.equipped);
    this.profile.store();
    this.profile.onChange?.();
    // anything new in the wardrobe?
    const now = unlocked(this.p);
    for (const id of now) {
      if (!this.lastUnlocked.has(id)) this.hud.toast(`New in your wardrobe: ${itemById(id).name}. Press J to wear it.`, 5000);
    }
    this.lastUnlocked = now;
    this.renderTracker();
    if (this.open) this.render();
  }

  /** Something happened that challenges care about: ev from challenges.js EVENTS. */
  note(ev, amount = 1) {
    if (C.dayKey() !== this.today || C.weekKey() !== this.week) this.rollover();
    if (ev === 'drift' && amount > (this.p.driftBest || 0)) this.p.driftBest = Math.round(amount);
    this.sync();
    let stars = 0;
    const done = [];
    for (const period of ['day', 'week']) {
      const set = this.sets[period];
      const r = C.step(set.list, set.slot.values, ev, amount);
      set.slot.values = r.values;
      for (const i of r.completed) {
        stars += period === 'day' ? C.STARS.day : C.STARS.week;
        done.push(`${period === 'day' ? 'Daily' : 'Weekly'} challenge done: ${set.list[i].text}`);
      }
      if (r.all) {
        stars += period === 'day' ? C.STARS.dayAll : C.STARS.weekAll;
        done.push(period === 'day' ? 'All of today\'s challenges done' : 'All of this week\'s challenges done');
      }
      if (period === 'day' && r.completed.length) this.p.streak = C.bumpStreak(this.p.streak, this.today);
    }
    if (stars) {
      this.p.stars = (this.p.stars || 0) + stars;
      this.hud.toast(`★ ${done.join(' · ')} · +${stars} star${stars > 1 ? 's' : ''}`, 4500);
      (done.length > 1 ? sfx.win : sfx.bonus)?.();
      this.flash = 1.2;
      this.onStars?.(stars);
    }
    this.save();
  }

  rollover() {
    const newDay = C.dayKey() !== this.today;
    this.load();
    this.renderTracker();
    if (this.open) this.render();
    if (newDay) this.hud.toast('New daily challenges are up. Press J to see them.', 4500);
  }

  foundCrow(c) {
    this.p.crowBits = ((this.p.crowBits || 0) | (1 << c.id)) >>> 0;
    const n = C.popCount(this.p.crowBits), total = this.crows.total;
    const where = this.world.describe?.(c.x, c.z);
    const place = where?.street || where?.area || '';
    this.hud.banner(n === total ? 'Every crow found!' : 'You found a crow!', `${n} of ${total}${place ? ` · ${place}` : ''}`, 'you', 2600);
    this.note('crow', 1);
  }

  /* ------------------------------------------------------------------ per frame */

  update(dt) {
    this.crows.update(dt, this.player.position);
    // what you're wearing, on whoever you're playing as (and on everyone else in the lobby)
    wear(this.player.character, this.profile.data.equipped);
    if (this.online?.remotes) for (const r of this.online.remotes.values()) if (r.character) wear(r.character, r.eq || []);
    this.checkTimer -= dt;
    if (this.checkTimer <= 0) {
      this.checkTimer = 5;
      if (C.dayKey() !== this.today || C.weekKey() !== this.week) this.rollover();
      else this.renderTracker(); // (picks up progress merged from the lobby server; only redraws on change)
    }
    this.friendTimer -= dt;
    if (this.friendTimer <= 0) {
      this.friendTimer = 2;
      this.rememberFriends();
    }
    if (this.flash > 0) {
      this.flash -= dt;
      this.$('goals')?.classList.toggle('flash', this.flash > 0);
    }
  }

  /**
   * Friends in the lobby with records: remember them (by name) for the leaderboard. Not guests: "Guest 2" is just
   * whoever had no account in that lobby (server/room.js guestName), so they show only while they're here.
   */
  rememberFriends() {
    if (!this.online?.active) return;
    let changed = false;
    for (const r of this.online.remotes.values()) {
      if (!r.rec || !r.name || isGuestName(r.name)) continue;
      const key = r.name.toLowerCase();
      const old = this.friends[key];
      const rec = C.cleanRecords(r.rec);
      if (old && JSON.stringify(old.rec) === JSON.stringify(rec) && Date.now() - old.seen < 600000) continue;
      this.friends[key] = { name: r.name, rec, seen: Date.now() };
      changed = true;
    }
    if (!changed) return;
    const keep = Object.entries(this.friends).sort((a, b) => b[1].seen - a[1].seen).slice(0, MAX_FRIENDS);
    this.friends = Object.fromEntries(keep);
    getSaveStore().set('friends', { ...this.friends });
    if (this.open && this.tab === 'friends') this.render();
  }

  /* ------------------------------------------------------------------ UI */

  bindUi() {
    this.$('board-close')?.addEventListener('click', () => this.toggle(false));
    this.$('btn-board')?.addEventListener('click', (e) => { e.currentTarget.blur(); this.toggle(); });
    this.$('goals')?.addEventListener('click', () => this.toggle(true));
    for (const b of document.querySelectorAll('#board-tabs button')) {
      b.addEventListener('click', () => { this.tab = b.dataset.tab; this.render(); });
    }
  }

  toggle(force) {
    this.open = force ?? !this.open;
    this.$('board')?.classList.toggle('open', this.open);
    if (this.open) this.render();
  }

  /** The small "Today" list under the minimap. */
  renderTracker() {
    const el = this.$('goals');
    if (!el) return;
    this.sync();
    const { list, slot } = this.sets.day;
    const key = list.map((ch, i) => `${ch.id}:${slot.values[i]}`).join('|') + (this.p.stars || 0);
    if (key === this.trackerKey) return;
    this.trackerKey = key;
    el.replaceChildren();
    const allDone = list.every((ch, i) => C.isDone(ch, slot.values[i]));
    const doneCount = list.filter((ch, i) => C.isDone(ch, slot.values[i])).length;
    // collapsed it's just this line; it opens up on hover, and for a few seconds when something changes
    const head = h('div', 'goals-head', `Today ${doneCount}/${list.length}`);
    head.append(h('span', 'goals-stars', `★ ${this.p.stars || 0}`));
    el.append(head);
    // (not straight away on a phone: it'd sit on top of Lano's guide)
    if (this.trackerShown || window.innerWidth > 640) this.peek(this.trackerShown ? 6 : 8);
    this.trackerShown = true;
    if (allDone) {
      el.append(h('div', 'goal done', 'All done! New ones tomorrow.'));
    } else {
      list.forEach((ch, i) => {
        const v = slot.values[i], done = C.isDone(ch, v);
        const row = h('div', `goal${done ? ' done' : ''}`, `${done ? '✓' : '○'} ${ch.text}`);
        if (!done && v > 0) row.append(h('small', '', ` ${progressText(ch, v)}`));
        el.append(row);
      });
    }
    el.append(h('div', 'goals-key', 'J: challenge board'));
  }

  /** Open the "Today" list up for a few seconds (it's a single line otherwise). */
  peek(seconds) {
    const el = this.$('goals');
    if (!el) return;
    el.classList.add('peek');
    clearTimeout(this.peekTimer);
    this.peekTimer = setTimeout(() => el.classList.remove('peek'), seconds * 1000);
  }

  render() {
    const body = this.$('board-body');
    if (!body) return;
    for (const b of document.querySelectorAll('#board-tabs button')) b.classList.toggle('on', b.dataset.tab === this.tab);
    body.replaceChildren();
    this.sync();
    if (this.tab === 'challenges') this.renderChallenges(body);
    if (this.tab === 'crows') this.renderCrows(body);
    if (this.tab === 'wardrobe') this.renderWardrobe(body);
    if (this.tab === 'friends') this.renderFriends(body);
  }

  renderChallenges(body) {
    const streak = C.currentStreak(this.p.streak, this.today);
    body.append(h('p', 'board-summary', `★ ${this.p.stars || 0} stars${streak > 1 ? ` · ${streak}-day streak` : ''} · stars unlock things to wear`));
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (7 - ((now.getDay() + 6) % 7)));
    const section = (title, period, left, each, all) => {
      const { list, slot } = this.sets[period];
      const head = h('div', 'board-section', title);
      head.append(h('span', 'board-left', `new ones in ${left}`));
      body.append(head);
      const ul = h('ul', 'challenge-list');
      list.forEach((ch, i) => {
        const v = slot.values[i], done = C.isDone(ch, v);
        const li = h('li', done ? 'done' : '');
        li.append(h('span', 'ch-tick', done ? '✓' : ''), h('span', 'ch-text', ch.text), h('span', 'ch-reward', `+${each}★`));
        const bar = h('div', 'ch-bar');
        const fill = h('i');
        fill.style.width = `${Math.round(C.fraction(ch, v) * 100)}%`;
        bar.append(fill);
        li.append(bar, h('span', 'ch-prog', progressText(ch, v)));
        ul.append(li);
      });
      body.append(ul);
      const finished = list.every((ch, i) => C.isDone(ch, slot.values[i]));
      body.append(h('p', `ch-bonus${finished ? ' done' : ''}`, finished ? `All done: bonus +${all}★ earned` : `Finish all three for a bonus +${all}★`));
    };
    section('Today', 'day', untilText(midnight - now), C.STARS.day, C.STARS.dayAll);
    section('This week', 'week', untilText(monday - now), C.STARS.week, C.STARS.weekAll);
    body.append(h('div', 'board-section', 'Your records'));
    const rec = C.recordsOf(this.p);
    const list = h('ul', 'record-list');
    for (const r of C.RECORDS) {
      if (r.key === 'stars') continue;
      const li = h('li');
      li.append(h('span', '', r.label), h('b', '', rec[r.key] ? fmt(r, rec[r.key]) : '–'));
      list.append(li);
    }
    body.append(list);
  }

  renderCrows(body) {
    const total = this.crows.total, n = C.popCount(this.p.crowBits || 0);
    body.append(h('p', 'board-summary', `${n} of ${total} hidden crows found. They're tucked beside paths, behind trees and near benches all over the map. Look for a glint.`));
    const grid = h('div', 'crow-grid');
    for (const c of this.crows.list) {
      const found = this.crows.found(c.id);
      const cell = h('div', `crow-cell${found ? ' found' : ''}`, found ? String(c.id + 1) : '?');
      const where = found ? this.world.describe?.(c.x, c.z) : null;
      cell.title = found ? (where?.street || where?.area || 'Found') : 'Not found yet';
      grid.append(cell);
    }
    body.append(grid);
    const near = this.crows.nearestUnfound(this.player.position.x, this.player.position.z);
    if (near) {
      const where = this.world.describe?.(near.crow.x, near.crow.z);
      const dist = near.d < 40 ? 'very close' : `about ${Math.round(near.d / 10) * 10} m ${compass(near.crow.x - this.player.position.x, near.crow.z - this.player.position.z)}`;
      body.append(h('p', 'crow-hint', `Hint: the nearest one you haven't found is ${dist}${where?.area ? `, in ${where.area}` : ''}${where?.street ? ` near ${where.street}` : ''}.`));
    } else if (total) {
      body.append(h('p', 'crow-hint', 'You found them all. Crow King!'));
    }
  }

  renderWardrobe(body) {
    const have = unlocked(this.p);
    const on = new Set(cleanEquipped(this.profile.data.equipped));
    body.append(h('p', 'board-summary', `${have.size} of ${ITEMS.length} unlocked. What you wear is saved, and friends in your lobby see it.`));
    for (const [slot, title] of Object.entries(SLOTS)) {
      body.append(h('div', 'board-section', title));
      const grid = h('div', 'wardrobe');
      for (const item of ITEMS.filter((i) => i.slot === slot)) {
        const got = have.has(item.id), wearing = on.has(item.id);
        const b = h('button', `ward-item${got ? '' : ' locked'}${wearing ? ' on' : ''}`);
        b.type = 'button';
        b.disabled = !got;
        b.append(h('b', '', item.name), h('small', '', got ? (wearing ? 'Wearing · click to take off' : 'Click to wear') : `Locked: ${item.need}`));
        b.addEventListener('click', () => {
          this.profile.data.equipped = toggleItem(this.profile.data.equipped, item.id);
          this.save();
          this.online?.equipChanged?.();
        });
        grid.append(b);
      }
      body.append(grid);
    }
  }

  renderFriends(body) {
    const here = new Map();
    if (this.online?.active) for (const r of this.online.remotes.values()) if (r.name) here.set(r.name.toLowerCase(), r);
    const people = [{ name: 'You', you: true, rec: C.recordsOf(this.p) }];
    for (const [key, f] of Object.entries(this.friends)) {
      const live = here.get(key);
      people.push({ name: f.name, rec: live?.rec ? C.cleanRecords(live.rec) : f.rec, online: !!live });
    }
    for (const [key, r] of here) if (!this.friends[key] && r.rec) people.push({ name: r.name, rec: C.cleanRecords(r.rec), online: true }); // (guests here now)
    if (people.length === 1) {
      body.append(h('p', 'board-summary', 'Play online with friends (Menu → Online) and their records show up here. Friends you\'ve played with are remembered in this browser.'));
    } else {
      body.append(h('p', 'board-summary', `You and ${people.length - 1} friend${people.length > 2 ? 's' : ''} you've played with online. Records update while you're in a lobby together.`));
    }
    const grid = h('div', 'board-ranks');
    for (const r of C.RECORDS) {
      const rows = C.rank(r.key, people);
      if (!rows.length) continue;
      const box = h('div', 'rank-box');
      box.append(h('div', 'rank-title', r.label));
      const ol = h('ol');
      for (const row of rows.slice(0, 5)) {
        const li = h('li', row.you ? 'you' : '');
        li.append(h('span', '', row.name), row.online ? h('em', '', ' here') : '', h('b', '', fmt(r, row.value)));
        ol.append(li);
      }
      box.append(ol);
      grid.append(box);
    }
    if (!grid.children.length) grid.append(h('p', 'board-summary', 'No records yet. Have a go on the swings!'));
    body.append(grid);
  }

  /** Found crows on the full map (the ones you haven't found stay hidden). */
  drawMap(ctx, view) {
    if (!view.big) return;
    ctx.fillStyle = '#16161c';
    ctx.strokeStyle = '#f2b81c';
    ctx.lineWidth = 2 * (view.dpr || 1);
    for (const c of this.crows.list) {
      if (!this.crows.found(c.id)) continue;
      const [x, y] = view.at(c.x, c.z);
      ctx.beginPath();
      ctx.arc(x, y, 5 * (view.dpr || 1), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
}

/* ------------------------------------------------------------------ helpers */

function h(tag, cls = '', text = '') {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

const UNITS = { swingJump: ' m', slideSpeed: ' mph', roundaboutSpins: '', skateAir: ' s', skateSpin: '°', drift: '' };

function progressText(ch, v) {
  if (ch.kind === 'best') {
    const u = UNITS[ch.ev] ?? '';
    const d = ch.ev === 'skateAir' ? 2 : ch.ev === 'swingJump' || ch.ev === 'slideSpeed' ? 1 : 0;
    return v > 0 ? `best ${v.toFixed(d)}${u} / ${ch.target}${u}` : `0 / ${ch.target}${u}`;
  }
  return `${Math.min(Math.round(v), ch.target).toLocaleString('en-GB')} / ${ch.target.toLocaleString('en-GB')}`;
}

function fmt(r, v) {
  return `${r.digits ? v.toFixed(r.digits) : Math.round(v).toLocaleString('en-GB')}${r.unit}`;
}

function untilText(ms) {
  const hrs = Math.floor(ms / 3600000);
  if (hrs >= 48) return `${Math.round(hrs / 24)} days`;
  if (hrs >= 1) return `${hrs} h ${Math.floor((ms % 3600000) / 60000)} min`;
  return `${Math.max(1, Math.ceil(ms / 60000))} min`;
}

/** Map direction to a point dx, dz away (+z is south on this map, -z north). */
function compass(dx, dz) {
  const a = (Math.atan2(dx, -dz) * 180) / Math.PI;
  return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(((a + 360) % 360) / 45) % 8];
}

function loadFriends() {
  try {
    const raw = getSaveStore().get('friends');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    // only well-formed entries: a corrupt one would throw in the leaderboard every refresh
    const out = {};
    for (const [k, f] of Object.entries(raw)) {
      if (!f || typeof f !== 'object' || typeof f.name !== 'string') continue;
      out[k] = { name: f.name, rec: C.cleanRecords(f.rec), seen: Number(f.seen) || 0 };
    }
    return out;
  } catch { return {}; }
}
