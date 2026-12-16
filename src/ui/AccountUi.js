import {
  usernameProblem, passwordProblem, confirmProblem, formatRecoveryCode, recoveryCodeProblem,
  errorText, ago, syncLabel,
} from './accountForms.js';

/**
 * Player accounts in the main menu (accounts contract: Client module surface). The Menu makes one
 * of these when it's given an Account; without one, nothing here exists and the menu is as before.
 *
 *   chip        on the first menu screen: "Playing as guest · Save your progress" or
 *               "Signed in as <name>" with the sync state. Opens sign-up or the account panel.
 *   menu steps  account-signup, account-login, account-forgot, account-code (the recovery code,
 *               after sign-up or recovery) and account-panel. Esc goes back, Enter submits.
 *   nudge       a one-time, dismissible note in the game the first time a guest earns something
 *               worth keeping (nudge('stars') / nudge('win'), called from main.js).
 *
 * Guest play is never blocked: every screen has a way straight back to the game.
 *
 * Set by main.js: onOpenMenu(step) opens the menu at a step from inside the game (so the game
 * pauses the way it does for Esc). Defaults to menu.open(step).
 */

const STEPS = ['account-signup', 'account-login', 'account-forgot', 'account-code', 'account-panel'];
const NUDGE_KEY = 'explorer.accountNudge';

const SHOW_BTN = '<button type="button" class="acct-show" aria-pressed="false">Show</button>';

const TEMPLATE = /* html */ `
<section id="account-signup" class="menu-step acct-step" aria-labelledby="su-title">
  <div class="acct-head"><button type="button" class="link-btn" data-back>‹ Back</button><h2 id="su-title">Save your progress</h2></div>
  <p class="acct-lead">Make a free account to keep your stars, money and records safe, and carry on from any device. Everything you've done so far comes with you.</p>
  <form class="acct-form" data-form="signup" novalidate>
    <label for="su-user">Username</label>
    <input id="su-user" name="username" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="16" aria-describedby="su-user-hint" data-check="username">
    <div id="su-user-hint" class="acct-hint" data-hint="3–16 letters, numbers or underscores."></div>
    <label for="su-pass">Password</label>
    <div class="acct-pass"><input id="su-pass" name="password" type="password" autocomplete="new-password" maxlength="128" aria-describedby="su-pass-hint" data-check="password">${SHOW_BTN}</div>
    <div id="su-pass-hint" class="acct-hint" data-hint="At least 8 characters."></div>
    <label for="su-pass2">Type it again</label>
    <input id="su-pass2" name="confirm" type="password" autocomplete="new-password" maxlength="128" aria-describedby="su-pass2-hint" data-check="confirm">
    <div id="su-pass2-hint" class="acct-hint" data-hint=""></div>
    <div class="acct-error" role="alert"></div>
    <button type="submit" class="menu-btn primary small" data-busy="Creating your account…">Create account</button>
  </form>
  <p class="acct-privacy"><b>What we keep:</b> just a username, your password (scrambled, so not even we can read it) and your game progress. No email, nothing else. You can download or delete it all at any time from your account. <a href="/privacy.html" target="_blank" rel="noopener">Privacy notice</a></p>
  <div class="acct-links">
    <span>Already have an account? <button type="button" class="link-btn inline" data-go="account-login">Log in</button></span>
    <button type="button" class="link-btn" data-guest>Keep playing as a guest</button>
  </div>
</section>

<section id="account-login" class="menu-step acct-step" aria-labelledby="li-title">
  <div class="acct-head"><button type="button" class="link-btn" data-back>‹ Back</button><h2 id="li-title">Log in</h2></div>
  <p class="acct-lead">You'll carry on with your account's own progress: story, free roam, online, money, crows and all. Anything played as a guest here stays with the guest.</p>
  <form class="acct-form" data-form="login" novalidate>
    <label for="li-user">Username</label>
    <input id="li-user" name="username" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="16" data-check="filled">
    <label for="li-pass">Password</label>
    <div class="acct-pass"><input id="li-pass" name="password" type="password" autocomplete="current-password" maxlength="128" data-check="filled">${SHOW_BTN}</div>
    <div class="acct-error" role="alert"></div>
    <button type="submit" class="menu-btn primary small" data-busy="Logging in…">Log in</button>
  </form>
  <div class="acct-links">
    <button type="button" class="link-btn" data-go="account-forgot">Forgot your password?</button>
    <span>New here? <button type="button" class="link-btn inline" data-go="account-signup">Create an account</button></span>
    <button type="button" class="link-btn" data-guest>Keep playing as a guest</button>
  </div>
</section>

<section id="account-forgot" class="menu-step acct-step" aria-labelledby="fp-title">
  <div class="acct-head"><button type="button" class="link-btn" data-back>‹ Back</button><h2 id="fp-title">Forgot your password?</h2></div>
  <p class="acct-lead">Use the recovery code you were given when you made your account, then pick a new password.</p>
  <form class="acct-form" data-form="forgot" novalidate>
    <label for="fp-user">Username</label>
    <input id="fp-user" name="username" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="16" data-check="filled">
    <label for="fp-code">Recovery code</label>
    <input id="fp-code" name="code" class="acct-code-input" autocomplete="one-time-code" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="19" placeholder="XXXX-XXXX-XXXX-XXXX" aria-describedby="fp-code-hint" data-check="code">
    <div id="fp-code-hint" class="acct-hint" data-hint="16 letters and numbers. The dashes go in by themselves."></div>
    <label for="fp-pass">New password</label>
    <div class="acct-pass"><input id="fp-pass" name="password" type="password" autocomplete="new-password" maxlength="128" aria-describedby="fp-pass-hint" data-check="password">${SHOW_BTN}</div>
    <div id="fp-pass-hint" class="acct-hint" data-hint="At least 8 characters."></div>
    <label for="fp-pass2">Type it again</label>
    <input id="fp-pass2" name="confirm" type="password" autocomplete="new-password" maxlength="128" aria-describedby="fp-pass2-hint" data-check="confirm">
    <div id="fp-pass2-hint" class="acct-hint" data-hint=""></div>
    <div class="acct-error" role="alert"></div>
    <button type="submit" class="menu-btn primary small" data-busy="Checking your code…">Set new password</button>
  </form>
  <p class="acct-privacy">Lost your code as well? We don't keep an email, so there's no other way in. You can make a new account and keep playing.</p>
</section>

<section id="account-code" class="menu-step acct-step" aria-labelledby="rc-title" aria-describedby="rc-warn">
  <div class="acct-head"><h2 id="rc-title">Your recovery code</h2></div>
  <p id="rc-warn" class="acct-warn"><b>Write this down and keep it safe.</b> If you forget your password, this code is the only way back into your account. We can't show it again or send it to you.</p>
  <div class="acct-code" id="rc-code" aria-label="Recovery code"></div>
  <button type="button" class="menu-btn small acct-copy" id="rc-copy">Copy code</button>
  <p class="acct-hint">Each code works once. When you use it, you'll get a new one.</p>
  <label class="acct-check"><input type="checkbox" id="rc-ok"> I've written it down somewhere safe</label>
  <button type="button" class="menu-btn primary small" id="rc-continue" disabled>Continue</button>
</section>

<section id="account-panel" class="menu-step acct-step" aria-labelledby="ap-title">
  <div class="acct-head"><button type="button" class="link-btn" data-back>‹ Back</button><h2 id="ap-title">Your account</h2></div>
  <dl class="acct-facts">
    <dt>Username</dt><dd id="ap-user"></dd>
    <dt>Progress</dt><dd><span id="ap-sync"></span> <button type="button" class="link-btn inline" id="ap-sync-now">Save now</button></dd>
    <dt>Member since</dt><dd id="ap-since"></dd>
  </dl>
  <div class="acct-notice" id="ap-notice" role="status"></div>

  <details class="acct-more" id="ap-pw">
    <summary>Change password</summary>
    <form class="acct-form" data-form="password" novalidate>
      <input class="acct-hidden-user" name="username" autocomplete="username" tabindex="-1" aria-hidden="true">
      <label for="ap-old">Current password</label>
      <div class="acct-pass"><input id="ap-old" name="old" type="password" autocomplete="current-password" maxlength="128" data-check="filled">${SHOW_BTN}</div>
      <label for="ap-new">New password</label>
      <input id="ap-new" name="password" type="password" autocomplete="new-password" maxlength="128" aria-describedby="ap-new-hint" data-check="password">
      <div id="ap-new-hint" class="acct-hint" data-hint="At least 8 characters. You'll stay logged in here; other devices are logged out."></div>
      <label for="ap-new2">Type it again</label>
      <input id="ap-new2" name="confirm" type="password" autocomplete="new-password" maxlength="128" aria-describedby="ap-new2-hint" data-check="confirm">
      <div id="ap-new2-hint" class="acct-hint" data-hint=""></div>
      <div class="acct-error" role="alert"></div>
      <button type="submit" class="menu-btn small" data-busy="Changing it…">Change password</button>
    </form>
  </details>

  <button type="button" class="menu-btn small" id="ap-export" data-busy="Getting your data…">Download my data</button>
  <button type="button" class="menu-btn small" id="ap-logout" data-busy="Logging out…">Log out</button>
  <p class="acct-hint">Your progress stays saved in your account. This device goes back to guest play.</p>

  <details class="acct-more danger" id="ap-del">
    <summary>Delete account</summary>
    <form class="acct-form" data-form="delete" novalidate>
      <p class="acct-warn"><b>This can't be undone.</b> Your account, your saved progress and your recovery code are deleted for good, on every device.</p>
      <input class="acct-hidden-user" name="username" autocomplete="username" tabindex="-1" aria-hidden="true">
      <label for="ap-del-pass">Type your password to confirm</label>
      <div class="acct-pass"><input id="ap-del-pass" name="password" type="password" autocomplete="current-password" maxlength="128" data-check="filled">${SHOW_BTN}</div>
      <div class="acct-error" role="alert"></div>
      <button type="submit" class="menu-btn small acct-danger" data-busy="Deleting…">Delete my account</button>
    </form>
  </details>
</section>`;

const CHIP = /* html */ `
<button type="button" id="acct-chip" class="acct-chip">
  <span class="acct-avatar" aria-hidden="true"></span>
  <span class="acct-chip-text"><span class="acct-chip-title"></span><span class="acct-chip-sub"></span></span>
  <span class="acct-chip-go" aria-hidden="true">›</span>
</button>
<div id="acct-notice" class="acct-notice" role="status"></div>`;

const NUDGE = /* html */ `
<div id="acct-nudge" class="panel" role="region" aria-labelledby="acct-nudge-title" hidden>
  <button type="button" class="acct-nudge-x" aria-label="Not now">×</button>
  <div class="acct-nudge-title" id="acct-nudge-title"></div>
  <p>Make a free account so you don't lose it. It takes a few seconds, and you can keep playing as a guest.</p>
  <div class="acct-nudge-btns"><button type="button" class="acct-nudge-save">Save my progress</button><button type="button" class="acct-nudge-later">Not now</button></div>
</div>`;

const NUDGE_TITLES = {
  stars: 'Nice one: your first stars ★',
  win: 'You won! 🏆',
};

const html = (s) => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content; };

export class AccountUi {
  /**
   * menu: the Menu. account: an Account (or the dev fake). reserved: extra names nobody can take
   * (the character ids).
   */
  constructor({ menu, account, reserved = [] }) {
    this.menu = menu;
    this.account = account;
    this.reserved = reserved;
    this.onOpenMenu = (step) => menu.open(step);
    this.recoveryCode = '';

    const card = menu.el.querySelector('.menu-card');
    card.append(html(TEMPLATE));
    const modes = menu.$('step-modes');
    modes.querySelector('.menu-buttons').after(html(CHIP));
    document.body.append(html(NUDGE));

    this.$ = (id) => document.getElementById(id);
    this.chip = this.$('acct-chip');
    this.chip.addEventListener('click', () => this.menu.show(this.account.user ? 'account-panel' : 'account-signup'));

    for (const sec of STEPS.map((s) => this.$(s))) {
      sec.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', () => this.back()));
      sec.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => this.menu.show(b.dataset.go)));
      sec.querySelectorAll('[data-guest]').forEach((b) => b.addEventListener('click', () => this.toGame()));
      sec.querySelectorAll('.acct-show').forEach((b) => b.addEventListener('click', () => this.togglePasswords(b)));
    }
    for (const form of card.querySelectorAll('form.acct-form')) this.setUpForm(form);

    this.$('rc-copy').addEventListener('click', () => this.copyCode());
    this.$('rc-ok').addEventListener('change', (e) => { this.$('rc-continue').disabled = !e.target.checked; });
    this.$('rc-continue').addEventListener('click', () => this.leaveCode());
    this.$('ap-sync-now').addEventListener('click', () => this.account.syncNow().catch((e) => this.notice('ap-notice', errorText(e), true)));
    this.$('ap-logout').addEventListener('click', (e) => this.logOut(e.currentTarget));
    this.$('ap-export').addEventListener('click', (e) => this.exportData(e.currentTarget));

    const nudge = this.$('acct-nudge');
    nudge.querySelector('.acct-nudge-save').addEventListener('click', () => { this.hideNudge(); this.onOpenMenu('account-signup'); });
    nudge.querySelector('.acct-nudge-later').addEventListener('click', () => this.hideNudge());
    nudge.querySelector('.acct-nudge-x').addEventListener('click', () => this.hideNudge());

    account.addEventListener('change', () => this.render());
    this.render();
    setInterval(() => { if (this.menu.isOpen && this.menu.step === 'account-panel') this.renderPanel(); }, 30000);
  }

  static isStep(step) {
    return STEPS.includes(step);
  }

  // --- chip + panel ---------------------------------------------------------------------------

  render() {
    const { user, state } = this.account;
    const title = this.chip.querySelector('.acct-chip-title');
    const sub = this.chip.querySelector('.acct-chip-sub');
    const avatar = this.chip.querySelector('.acct-avatar');
    this.chip.dataset.state = user ? state : 'guest';
    if (user) {
      title.textContent = `Signed in as ${user.username}`;
      sub.textContent = syncLabel(state);
      avatar.textContent = user.username[0].toUpperCase();
      this.chip.setAttribute('aria-label', `Signed in as ${user.username}. ${syncLabel(state)}. Open your account`);
    } else {
      title.textContent = 'Playing as guest';
      sub.textContent = 'Save your progress: make a free account';
      avatar.textContent = '';
      this.chip.setAttribute('aria-label', 'Playing as guest. Save your progress: make a free account or log in');
    }
    if (user) this.renderPanel();
    // signed out from under the panel (e.g. the session ran out): back to the first screen
    if (!user && this.menu.step === 'account-panel') this.menu.show('modes');
  }

  renderPanel() {
    const { user, state, lastSyncedAt } = this.account;
    if (!user) return;
    this.$('ap-user').textContent = user.username;
    this.$('ap-since').textContent = user.createdAt ? new Date(user.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    const sync = this.$('ap-sync');
    sync.dataset.state = state;
    sync.textContent = {
      syncing: 'Saving…',
      offline: `Offline. Last saved ${ago(lastSyncedAt)}; we'll save again when you're back online.`,
      error: `Couldn't save just now. Last saved ${ago(lastSyncedAt)}.`,
    }[state] || `Saved ${ago(lastSyncedAt)} ✓`;
    this.$('ap-sync-now').hidden = state === 'syncing';
    this.$('ap-sync-now').textContent = state === 'error' || state === 'offline' ? 'Try again' : 'Save now';
    for (const el of document.querySelectorAll('#account-panel .acct-hidden-user')) el.defaultValue = el.value = user.username; // (for password managers)
  }

  notice(id, text, bad = false) {
    const el = this.$(id);
    el.textContent = text || '';
    el.classList.toggle('bad', bad);
  }

  // --- moving between steps -------------------------------------------------------------------

  /** Called by Menu.show for an account step. */
  onShow(step) {
    const sec = this.$(step);
    for (const form of sec.querySelectorAll('form')) this.resetForm(form);
    for (const d of sec.querySelectorAll('details')) d.open = false;
    if (step === 'account-panel') { this.renderPanel(); this.notice('ap-notice', ''); }
    if (step === 'account-code') {
      this.$('rc-code').textContent = this.recoveryCode;
      this.$('rc-ok').checked = false;
      this.$('rc-continue').disabled = true;
      this.$('rc-copy').textContent = 'Copy code';
    }
    if (step === 'account-forgot') this.$('fp-user').value ||= this.$('li-user').value;
    this.notice('acct-notice', '');
    // focus the first thing to fill in (or, on the code screen, the code itself)
    requestAnimationFrame(() => {
      const first = step === 'account-code' ? this.$('rc-copy') : sec.querySelector('form input:not(.acct-hidden-user), button.menu-btn');
      first?.focus({ preventScroll: false });
    });
  }

  back() {
    const step = this.menu.step;
    if (step === 'account-code') return; // (only Continue leaves it, once the box is ticked)
    if (step === 'account-forgot') return this.menu.show('account-login');
    this.menu.show('modes');
    this.chip.focus();
  }

  /** "Keep playing as a guest": straight back to the game if you're in one, else the first screen. */
  toGame() {
    if (this.menu.playing) this.menu.onResume();
    else { this.menu.show('modes'); this.chip.focus(); }
  }

  leaveCode() {
    if (!this.$('rc-ok').checked) return;
    this.recoveryCode = '';
    this.$('rc-code').textContent = '';
    this.menu.show('modes');
    this.notice('acct-notice', `You're signed in as ${this.account.user?.username}. Your progress is saved to your account.`);
    this.chip.focus();
  }

  /** Esc / Enter on an account step (from Menu.onKey). Enter in a form submits it on its own. */
  onKey(e) {
    if (e.code === 'Escape') {
      e.preventDefault();
      if (this.menu.step === 'account-code') { if (this.$('rc-ok').checked) this.leaveCode(); return; }
      this.back();
    }
  }

  // --- forms ----------------------------------------------------------------------------------

  setUpForm(form) {
    for (const input of form.querySelectorAll('input[data-check]')) {
      input.addEventListener('input', () => {
        if (input.name === 'code') {
          const at = input.selectionStart === input.value.length;
          input.value = formatRecoveryCode(input.value);
          if (at) input.setSelectionRange(input.value.length, input.value.length);
        }
        if (input.dataset.touched) this.check(form, input);
        // the confirm field follows the password as it changes
        const confirm = form.querySelector('[data-check="confirm"]');
        if (input.dataset.check === 'password' && confirm?.dataset.touched) this.check(form, confirm);
        if (input.dataset.check === 'username') { const pw = form.querySelector('[data-check="password"]'); if (pw?.dataset.touched) this.check(form, pw); }
        form.querySelector('.acct-error').textContent = '';
      });
      input.addEventListener('blur', () => {
        if (!input.value || input.dataset.check === 'filled') return; // (don't nag about an empty field you tabbed through)
        input.dataset.touched = '1';
        this.check(form, input);
      });
    }
    form.addEventListener('submit', (e) => { e.preventDefault(); this.submit(form); });
  }

  resetForm(form) {
    form.reset();
    form.querySelector('.acct-error').textContent = '';
    for (const input of form.querySelectorAll('input[data-check]')) {
      delete input.dataset.touched;
      input.removeAttribute('aria-invalid');
    }
    for (const hint of form.querySelectorAll('.acct-hint[data-hint]')) { hint.textContent = hint.dataset.hint; hint.className = 'acct-hint'; }
    for (const b of form.querySelectorAll('.acct-show')) { b.textContent = 'Show'; b.setAttribute('aria-pressed', 'false'); }
    for (const pw of form.querySelectorAll('input[type="text"][autocomplete$="password"]')) pw.type = 'password';
  }

  /** null if the field is fine, otherwise why not. Shows it under the field. */
  check(form, input) {
    const v = input.value;
    const username = form.querySelector('input[name="username"]')?.value || this.account.user?.username || '';
    const pw = form.querySelector('[data-check="password"]')?.value || '';
    const problem = {
      username: () => usernameProblem(v.trim(), this.reserved),
      password: () => passwordProblem(v, username),
      confirm: () => confirmProblem(pw, v),
      code: () => recoveryCodeProblem(v),
      filled: () => (v ? null : `Type your ${input.name === 'username' ? 'username' : 'password'}.`),
    }[input.dataset.check]();
    if (problem) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    const hint = form.querySelector(`#${input.getAttribute('aria-describedby')?.split(' ')[0]}`);
    if (hint) {
      hint.textContent = problem || (input.dataset.check === 'filled' ? hint.dataset.hint : '✓ Looks good');
      hint.className = `acct-hint ${problem ? 'bad' : 'good'}`;
    }
    return problem;
  }

  togglePasswords(btn) {
    const show = btn.getAttribute('aria-pressed') !== 'true';
    const form = btn.closest('form');
    for (const input of form.querySelectorAll('input[autocomplete$="password"]')) input.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', String(show));
    btn.textContent = show ? 'Hide' : 'Show';
    btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  }

  async submit(form) {
    if (form.getAttribute('aria-busy') === 'true') return;
    const error = form.querySelector('.acct-error');
    error.textContent = '';
    // check every field, focus the first that isn't right
    let first = null;
    for (const input of form.querySelectorAll('input[data-check]')) {
      input.dataset.touched = '1';
      const problem = this.check(form, input);
      if (problem && !first) first = input;
    }
    if (first) {
      first.focus();
      const hint = first.getAttribute('aria-describedby');
      error.textContent = hint ? 'Check the highlighted fields.' : this.check(form, first);
      return;
    }
    const f = Object.fromEntries(new FormData(form));
    const kind = form.dataset.form;
    const btn = form.querySelector('[type="submit"]');
    const label = btn.textContent;
    form.setAttribute('aria-busy', 'true');
    btn.disabled = true;
    btn.textContent = btn.dataset.busy;
    try {
      if (kind === 'signup') {
        const { recoveryCode } = await this.account.signUp(f.username.trim(), f.password);
        this.showCode(recoveryCode);
      } else if (kind === 'login') {
        await this.account.logIn(f.username.trim(), f.password);
        this.menu.show('modes');
        this.notice('acct-notice', `Welcome back, ${this.account.user?.username}. Your progress is loaded.`);
        this.chip.focus();
      } else if (kind === 'forgot') {
        const { recoveryCode } = await this.account.recover(f.username.trim(), f.code, f.password);
        this.showCode(recoveryCode);
      } else if (kind === 'password') {
        await this.account.changePassword(f.old, f.password);
        this.resetForm(form);
        form.closest('details').open = false;
        this.notice('ap-notice', 'Password changed. Any other devices are logged out.');
        this.$('ap-logout').focus();
      } else if (kind === 'delete') {
        await this.account.deleteAccount(f.password);
        this.menu.show('modes');
        this.notice('acct-notice', 'Your account and everything saved in it are deleted. You can keep playing as a guest.');
        this.chip.focus();
      }
    } catch (e) {
      error.textContent = errorText(e, { password: 'password', delete: 'delete', forgot: 'recover' }[kind]);
      const field = { username_taken: 'username', bad_username: 'username', bad_password: 'password' }[e?.code];
      const input = field && form.querySelector(`input[name="${field}"]`);
      if (input) { input.setAttribute('aria-invalid', 'true'); input.focus(); }
    } finally {
      form.removeAttribute('aria-busy');
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  showCode(code) {
    this.recoveryCode = code;
    this.menu.show('account-code');
  }

  async copyCode() {
    const btn = this.$('rc-copy');
    try {
      await navigator.clipboard.writeText(this.recoveryCode);
    } catch {
      // (no clipboard API, e.g. not https): select it so a long-press / Cmd+C copies it
      const range = document.createRange();
      range.selectNodeContents(this.$('rc-code'));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      try { document.execCommand('copy'); } catch { /* still selected */ }
    }
    btn.textContent = 'Copied ✓';
    setTimeout(() => { btn.textContent = 'Copy code'; }, 2500);
  }

  /** Everything the server keeps about you, as a .json file (GET /api/account/export). */
  async exportData(btn) {
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = btn.dataset.busy;
    try {
      const data = await this.account.exportData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `crow-wood-explorer-${this.account.user?.username || 'account'}.json`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      this.notice('ap-notice', 'Your data is downloading as a .json file.');
    } catch (e) {
      this.notice('ap-notice', errorText(e), true);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  async logOut(btn) {
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = btn.dataset.busy;
    try {
      const name = this.account.user?.username;
      await this.account.logOut();
      this.menu.show('modes');
      this.notice('acct-notice', `Logged out of ${name}. Your progress is safe in your account; this device is back to guest play.`);
      this.chip.focus();
    } catch (e) {
      this.notice('ap-notice', errorText(e), true);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  // --- the one-time nudge for guests ----------------------------------------------------------

  /** A guest just earned something worth keeping ('stars' | 'win'): suggest an account, once. */
  nudge(kind = 'stars') {
    if (this.account.user || this.menu.isOpen) return;
    try {
      if (localStorage.getItem(NUDGE_KEY)) return;
      localStorage.setItem(NUDGE_KEY, String(Date.now()));
    } catch { if (this.nudged) return; }
    this.nudged = true;
    const el = this.$('acct-nudge');
    el.querySelector('.acct-nudge-title').textContent = NUDGE_TITLES[kind] || NUDGE_TITLES.stars;
    el.hidden = false;
    clearTimeout(this.nudgeTimer);
    this.nudgeTimer = setTimeout(() => this.hideNudge(), 30000);
  }

  hideNudge() {
    clearTimeout(this.nudgeTimer);
    const el = this.$('acct-nudge');
    if (el.contains(document.activeElement)) document.activeElement.blur(); // (so Space doesn't press it again)
    el.hidden = true;
  }
}
