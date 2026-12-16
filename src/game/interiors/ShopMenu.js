import { formatMoney } from '../money.js';
import { effect } from './stock.js';

/**
 * What's on the shelf in front of you, with prices: 1–9 (or a tap) buys, F or Esc puts it away.
 * You stand still while it's open. Interiors.js opens it and does the selling (onBuy). It asks about
 * work too: an item with go() is something to say instead of something to buy (src/game/jobs).
 */
export class ShopMenu {
  constructor({ player, money }) {
    Object.assign(this, { player, money });
    this.el = document.getElementById('shop-menu');
    this.list = this.el.querySelector('.shop-items');
    this.said = this.el.querySelector('.shop-said');
    this.onBuy = null; // (item) => what to say about it
    this.items = null; // what's on show, or null: shut
    this.el.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      b.blur();
      if (b.dataset.i) this.buy(+b.dataset.i); else this.close();
    });
  }

  get open() {
    return !!this.items;
  }

  show({ title, items, brief = '' }) {
    this.items = items;
    this.el.querySelector('.game-title').textContent = title;
    this.said.textContent = '';
    this.el.querySelector('.shop-brief').textContent = brief;
    this.list.replaceChildren(...items.map((it, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.i = i;
      const key = Object.assign(document.createElement('kbd'), { className: 'on-keys', textContent: i + 1 });
      const name = Object.assign(document.createElement('span'), { textContent: it.name });
      const tag = it.over18 ? '18+' : effect(it);
      if (tag) name.append(' ', Object.assign(document.createElement('small'), { textContent: tag }));
      b.append(key, name, Object.assign(document.createElement('b'), { textContent: it.price ? formatMoney(it.price) : it.pay ? `up to ${formatMoney(it.pay)}` : '' }));
      return b;
    }));
    this.refresh();
    this.el.hidden = false;
    this.player.frozen = true;
  }

  close() {
    if (!this.open) return;
    this.items = null;
    this.el.hidden = true;
    this.player.frozen = false;
  }

  buy(i) {
    const it = this.items?.[i];
    if (!it) return;
    this.said.textContent = this.onBuy(it);
    if (this.open) this.refresh(); // (saying yes to a job shuts it)
  }

  /** What you've got, and what you can't afford greyed out (still pressable: you're told how much you're short). */
  refresh() {
    this.el.querySelector('.shop-cash').textContent = formatMoney(this.money.balance);
    for (const [i, b] of [...this.list.children].entries()) b.classList.toggle('dear', this.items[i].price > this.money.balance);
  }

  /** While it's open the keys are the menu's (before anything else in the frame reads them). */
  grabKeys(input) {
    if (!this.open) return;
    this.player.frozen = true; // (closing the main menu would let you go)
    const was = (k) => input.wasPressed(k);
    for (let n = 1; n <= 9; n++) if (was(`Digit${n}`) || was(`Numpad${n}`)) this.buy(n - 1);
    if (was('KeyF') || was('Enter') || was('Escape')) this.close();
    input.pressed.clear();
  }
}
