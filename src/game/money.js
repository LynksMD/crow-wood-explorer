/**
 * Your money: what you start with, what you've got, and spending it (tested in money.test.mjs).
 *
 * To change what everyone starts with, change START_POUNDS. It isn't saved anywhere, so people
 * who've already played get the difference too.
 *
 * All amounts are whole pence. What's saved (in the Profile, with your other progress) is the total
 * you've ever earned and the total you've ever spent, not a balance: joining a lobby merges this
 * browser's progress with the server's by keeping the higher number (challenges.js mergeValue),
 * which would hand back anything you'd just spent.
 */
export const START_POUNDS = 20;

const EARNED = 'moneyEarned', SPENT = 'moneySpent';
const pence = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0); // (saved data can be hand-edited)

/** 60 → "60p", 370 → "£3.70", 2000 → "£20.00" */
export function formatMoney(p) {
  return p < 100 ? `${p}p` : `£${(p / 100).toFixed(2)}`;
}

export class Money {
  /** profile: Profile (src/net/Online.js). el: where the balance is shown, if anywhere. */
  constructor(profile, el = null, start = START_POUNDS * 100) {
    Object.assign(this, { profile, el, start });
    this.shown = null;
  }

  /** What you've got, in pence. */
  get balance() {
    const p = this.profile.data.progress;
    return Math.max(0, pence(this.start) + pence(p[EARNED]) - pence(p[SPENT]));
  }

  /** Jobs, rewards…: money in. */
  earn(amount) {
    if (pence(amount)) this.profile.add(EARNED, pence(amount));
  }

  /** Pays `amount` if you can afford it. Returns false, taking nothing, if you can't. */
  spend(amount) {
    const cost = pence(amount);
    if (cost > this.balance) return false;
    // (if START_POUNDS was cut to less than you'd spent, the gap isn't a debt to work off)
    const p = this.profile.data.progress, debt = pence(p[SPENT]) - pence(this.start) - pence(p[EARNED]);
    if (debt > 0) this.earn(debt);
    if (cost) this.profile.add(SPENT, cost);
    return true;
  }

  /** Every frame: shows the balance when it's changed (spending, or a lobby's copy of your progress). */
  update() {
    const b = this.balance;
    if (b === this.shown || !this.el) return;
    this.shown = b;
    this.el.textContent = formatMoney(b);
  }
}
