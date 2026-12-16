import { STATS, STAT_MAX, STAT_AVERAGE } from '../characters/stats.js';
import { CharacterPreview } from './CharacterPreview.js';
import { mountWhatsNew } from './whatsNew.js';
import { STORY_ON } from '../game/story/enabled.js';
import { AccountUi } from './AccountUi.js';

/** Game modes on the first menu screen. A mode that isn't `available` shows its badge instead. */
export const MODES = {
  freeroam: { title: 'Free Roam', available: true },
  story: { title: 'Story Mode', available: STORY_ON, badge: 'Coming soon' }, // (off on the site for now: game/story/enabled.js)
  online: { title: 'Online', available: true },
};

/**
 * The main menu (also the loading screen). Three steps, shown one at a time:
 *
 *   modes       Free Roam / Story Mode / Online (+ Resume once you're playing)
 *   characters  pick who to play as: grid, 3D preview, bio and stats
 *   online      name + create / join a lobby (main.js fills this in)
 *   account-*   sign up, log in, forgot password, recovery code, account panel (AccountUi.js;
 *               only when an Account is passed in)
 *
 * Callbacks (set by main.js):
 *   onPick({ mode, characterId })  "Play as …" pressed. mode is 'freeroam', 'story', 'online' or 'switch'
 *                                   (changing character from in the game).
 *   onResume()                      back to the game.
 *   onOnlineBack()                  Esc / Back on the online step.
 *
 * account: an Account (src/account/Account.js, accounts contract) or null for no account UI.
 */
export class Menu {
  constructor({ library, getCharacterId, account = null }) {
    this.library = library;
    this.getCharacterId = getCharacterId;
    this.$ = (id) => document.getElementById(id);
    this.el = this.$('menu');
    this.playing = false;
    this.mode = null; // the mode the character screen is choosing for
    this.selected = null;
    this.onPick = () => {};
    this.onResume = () => {};
    this.onOnlineBack = () => this.show('modes');
    this.preview = null;

    for (const [id, m] of Object.entries(MODES)) {
      const btn = this.$(`btn-${id}`);
      if (!btn) continue;
      if (!m.available) btn.setAttribute('aria-disabled', 'true');
      btn.addEventListener('click', () => { if (m.available) this.chooseMode(id); });
    }
    mountWhatsNew(this.$('whats-new'));
    this.$('btn-resume').addEventListener('click', () => this.onResume());
    this.$('chars-back').addEventListener('click', () => this.back());
    this.$('btn-pick').addEventListener('click', () => this.pick());
    window.addEventListener('keydown', (e) => this.onKey(e));
    this.accountUi = account ? new AccountUi({ menu: this, account }) : null;
  }

  get isOpen() {
    return !this.el.classList.contains('hidden');
  }

  get step() {
    return this.el.dataset.step;
  }

  /**
   * While the park is still being built behind it the menu already works: a slim progress bar
   * shows, and a mode + character picked in the meantime waits (setWaiting) until it's ready.
   */
  setBuilding(on) {
    this.building = on;
    this.el.classList.toggle('building', on);
    if (!on) this.setWaiting(false);
  }

  /** "Play" was pressed before the park was ready: say so, and don't take another press. */
  setWaiting(on) {
    this.waiting = on;
    this.$('btn-pick').disabled = on;
    if (on) this.$('btn-pick-sub').textContent = 'Starting as soon as the park is built…';
  }

  /** Characters are known: enable the buttons and fill in the character grid. */
  async ready() {
    this.el.classList.remove('loading');
    this.el.classList.add('ready');
    for (const [id, m] of Object.entries(MODES)) {
      const btn = this.$(`btn-${id}`);
      if (btn) btn.disabled = !m.available;
    }
    this.$('freeroam-sub').textContent = 'Explore the park and its streets · play Once Bounce in the cage';
    if (STORY_ON) {
      this.$('btn-story').removeAttribute('title');
      this.$('btn-story').removeAttribute('aria-disabled');
      this.$('story-sub').textContent = 'Missions round the park with Lano · first up: get his ball back off the pavilion roof';
    }
    this.preview = new CharacterPreview(this.$('char-preview'), this.library);
    this.buildGrid();
    this.focusFirst();
  }

  open(step = 'modes', { mode } = {}) {
    this.el.classList.remove('hidden');
    if (step === 'characters') this.showCharacters(mode);
    else this.show(step);
  }

  close() {
    this.el.classList.add('hidden');
    this.preview?.stop();
  }

  /** Once you've started, the first screen offers Resume and Esc goes back to the game. */
  setPlaying(playing, { mode, lobby } = {}) {
    this.playing = playing;
    this.$('btn-resume').hidden = !playing;
    if (playing) {
      const who = this.library.get(this.getCharacterId())?.name;
      this.$('resume-sub').textContent = `${mode === 'online' ? `Online · lobby ${lobby}` : MODES[mode]?.title || 'Free Roam'}${who ? ` · as ${who}` : ''}`;
    }
    this.$('freeroam-sub').textContent = playing && mode === 'online'
      ? `Leaves lobby ${lobby} and carries on alone`
      : 'Explore the park and its streets · play Once Bounce in the cage';
  }

  show(step) {
    this.el.dataset.step = step;
    if (step === 'characters') this.preview?.start();
    else this.preview?.stop();
    if (step === 'modes') this.focusFirst();
    if (AccountUi.isStep(step)) this.accountUi?.onShow(step);
  }

  focusFirst() {
    if (this.step !== 'modes' || !this.el.classList.contains('ready')) return;
    (this.playing ? this.$('btn-resume') : this.$('btn-freeroam')).focus();
  }

  chooseMode(mode) {
    this.showCharacters(mode);
  }

  /** mode: 'freeroam' | 'story' | 'online' | 'switch'. note: optional line above the grid (an invite). */
  showCharacters(mode, note = '') {
    this.mode = mode;
    this.$('chars-mode').textContent = mode === 'switch' ? 'Change character' : MODES[mode]?.title || '';
    this.$('chars-note').textContent = note;
    this.$('chars-note').hidden = !note;
    this.show('characters');
    this.select(this.getCharacterId() || this.library.playable[0]?.id, true);
  }

  buildGrid() {
    const grid = this.$('char-grid');
    grid.textContent = '';
    for (const def of this.library.playable) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'char-card';
      card.dataset.id = def.id;
      card.setAttribute('role', 'option');
      card.style.setProperty('--char', def.color || '#7cc36a');
      const img = document.createElement('img');
      img.alt = '';
      img.draggable = false;
      const name = document.createElement('span');
      name.className = 'char-card-name';
      name.textContent = def.name;
      if (def.admin) name.classList.add('admin-name');
      card.append(img, name);
      card.addEventListener('click', () => this.select(def.id));
      card.addEventListener('dblclick', () => { this.select(def.id); this.pick(); });
      grid.appendChild(card);
      this.setThumb(img, def);
    }
    this.$('chars-count').textContent = `${this.library.playable.length} character${this.library.playable.length === 1 ? '' : 's'}`;
  }

  /** portrait.png if the character has one, otherwise a still rendered from its 3D model. */
  async setThumb(img, def) {
    const render = async () => { img.src = await this.preview.thumbnail(def.id); };
    if (def.portrait) {
      img.onerror = () => { img.onerror = null; render(); };
      img.decoding = 'async';
      img.fetchPriority = 'low'; // (after the park's own downloads: the loading screen waits on those)
      img.src = def.portrait;
    } else await render();
  }

  select(id, focus = false) {
    const def = this.library.get(id) || this.library.playable[0];
    if (!def) return;
    this.selected = def.id;
    for (const card of this.$('char-grid').children) {
      const on = card.dataset.id === def.id;
      card.classList.toggle('selected', on);
      card.setAttribute('aria-selected', on);
      if (on && focus) card.focus();
    }
    this.$('cd-name').textContent = def.name;
    this.$('cd-name').classList.toggle('admin-name', !!def.admin);
    this.$('cd-tagline').textContent = def.tagline || '';
    this.$('cd-bio').textContent = def.bio || '';
    this.$('cd-bio').hidden = !def.bio;
    this.renderStats(def.stats);
    const current = def.id === this.getCharacterId() && this.mode === 'switch';
    this.$('btn-pick-label').textContent = current ? `Keep playing as ${def.name}` : `Play as ${def.name}`;
    this.$('btn-pick-sub').textContent = {
      freeroam: 'Start Free Roam', story: 'Start Story Mode: Ball on the Roof', online: 'Then create or join a lobby', switch: 'Back to the game',
    }[this.mode] || '';
    this.preview?.show(def.id);
  }

  renderStats(stats) {
    const list = this.$('cd-stats');
    list.textContent = '';
    for (const s of STATS) {
      const v = stats[s.key];
      const li = document.createElement('li');
      li.className = v > STAT_AVERAGE ? 'up' : v < STAT_AVERAGE ? 'down' : '';
      li.title = s.affects;
      li.innerHTML = `<span class="stat-label"></span><span class="stat-bar"><i style="width:${(v / STAT_MAX) * 100}%"></i><b style="left:${(STAT_AVERAGE / STAT_MAX) * 100}%"></b></span><span class="stat-value">${v}</span><span class="stat-affects"></span>`;
      li.querySelector('.stat-label').textContent = s.label;
      li.querySelector('.stat-affects').textContent = s.affects;
      list.appendChild(li);
    }
  }

  pick() {
    if (!this.selected || this.waiting) return;
    this.onPick({ mode: this.mode, characterId: this.selected });
  }

  back() {
    if (this.mode === 'switch') this.onResume();
    else this.show('modes');
  }

  move(dir) {
    const cards = [...this.$('char-grid').children];
    const i = cards.findIndex((c) => c.dataset.id === this.selected);
    const cols = Math.max(1, Math.round(this.$('char-grid').clientWidth / (cards[0]?.offsetWidth || 1)));
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[dir];
    const next = cards[Math.min(cards.length - 1, Math.max(0, i + step))];
    if (next) this.select(next.dataset.id, true);
  }

  onKey(e) {
    if (!this.isOpen || !this.el.classList.contains('ready')) return;
    const step = this.step;
    if (AccountUi.isStep(step)) return this.accountUi?.onKey(e); // (Esc goes back even from a text field)
    if (e.target instanceof HTMLInputElement) return;
    if (step === 'modes') {
      if (e.code === 'Escape' && this.playing) { e.preventDefault(); this.onResume(); }
      // Enter on nothing in particular: same as before, straight to Free Roam's character screen
      if (e.code === 'Enter' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); this.chooseMode('freeroam'); }
    } else if (step === 'characters') {
      if (e.code === 'Escape') { e.preventDefault(); this.back(); }
      if (e.code === 'Enter' && !(e.target instanceof HTMLButtonElement && !e.target.classList.contains('char-card'))) { e.preventDefault(); this.pick(); }
      if (e.code.startsWith('Arrow')) { e.preventDefault(); this.move(e.code); }
    } else if (step === 'online' && e.code === 'Escape') {
      e.preventDefault();
      this.onOnlineBack();
    }
  }
}
