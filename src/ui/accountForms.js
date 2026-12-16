/**
 * The account screens' rules and words (src/ui/AccountUi.js), kept free of the DOM so they can be
 * tested. The rules mirror the accounts contract so you hear about a problem as you type; the
 * server still has the last word (it also checks a profanity list and more common passwords).
 */

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 16;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/**
 * The server's reserved names (server/accounts.js RESERVED). The characters' names aren't on it: the friends
 * they're drawn from can have them. "guest" is, because lobbies call people without an account "Guest 1", "Guest 2"…
 */
export const RESERVED_NAMES = ['admin', 'administrator', 'mod', 'moderator', 'system', 'server', 'keeper', 'support', 'root', 'null', 'undefined',
  'staff', 'owner', 'official', 'crowwood', 'guest', 'player', 'anonymous', 'yusuf'];

/** The most common ones, so most of them get caught before the round trip (the server has the full list). */
const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password12', 'password123', '12345678', '123456789', '1234567890', '87654321',
  'qwertyuiop', 'qwerty123', '11111111', '00000000', 'iloveyou', 'abc12345', 'abcd1234', 'letmein1',
  'football', 'baseball', 'sunshine', 'princess', 'whatever', 'trustno1', 'superman', 'starwars',
  'passw0rd', 'welcome1', 'liverpool', 'chelsea1', 'arsenal1', 'monkey123', 'dragon123', 'asdfghjk',
]);

/** null when fine, otherwise a short reason. */
export function usernameProblem(name, reserved = []) {
  if (!name) return 'Pick a username.';
  if (name.length < USERNAME_MIN) return `At least ${USERNAME_MIN} characters.`;
  if (name.length > USERNAME_MAX) return `${USERNAME_MAX} characters at most.`;
  if (/\s/.test(name)) return 'No spaces. Try an underscore instead, like crow_king.';
  if (!/^[a-zA-Z0-9_]+$/.test(name)) return 'Letters, numbers and underscores only.';
  const lower = name.toLowerCase();
  const bare = lower.replace(/[0-9_]+$/, ''); // ("guest_2" is "guest", as on the server)
  if (RESERVED_NAMES.includes(lower) || RESERVED_NAMES.includes(bare) || reserved.some((r) => r.toLowerCase() === lower)) return 'That name is taken by the game. Try another.';
  return null;
}

export function passwordProblem(password, username = '') {
  if (!password) return 'Pick a password.';
  if (password.length < PASSWORD_MIN) return `At least ${PASSWORD_MIN} characters (${PASSWORD_MIN - password.length} more).`;
  if (password.length > PASSWORD_MAX) return `${PASSWORD_MAX} characters at most.`;
  if (username && password.toLowerCase() === username.toLowerCase()) return "Can't be the same as your username.";
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return "That's one of the most common passwords. Pick something harder to guess.";
  return null;
}

export function confirmProblem(password, confirm) {
  if (!confirm) return 'Type the password again.';
  return confirm === password ? null : "The passwords don't match.";
}

/** Recovery codes are 4 groups of 4 (K7QM-2XPA-9FDR-HT4W). Tidy what someone types or pastes. */
export function formatRecoveryCode(text) {
  const raw = String(text).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
  return raw.match(/.{1,4}/g)?.join('-') || '';
}

export function recoveryCodeProblem(code) {
  if (!code) return 'Type your recovery code.';
  return /^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/.test(code) ? null : 'It has 16 letters and numbers, like K7QM-2XPA-9FDR-HT4W.';
}

/**
 * Friendly words for an error from the Account module (AccountError { code, message }) or from
 * fetch. `context` picks the right "doesn't match" message for bad_credentials.
 */
export function errorText(err, context = '') {
  const code = err?.code || (err instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false) ? 'offline' : '');
  switch (code) {
    case 'bad_username': return "That username won't work. Use 3–16 letters, numbers or underscores, and nothing rude.";
    case 'bad_password': return "That password won't work. Use at least 8 characters, not your username, and nothing too common like password123.";
    case 'username_taken': return 'Someone already has that username. Try another, maybe with a number on the end.';
    case 'bad_credentials':
      if (context === 'recover') return "That username and recovery code don't match. Check the code: it's the 16 characters you wrote down.";
      if (context === 'password' || context === 'delete') return "That password isn't right. Try again.";
      return "That username and password don't match. Check them and try again.";
    case 'rate_limited': return 'Too many tries for now. Wait a few minutes, then try again.';
    case 'bad_origin': return 'Your browser sent that from the wrong place, so we blocked it to keep you safe. Reload the page and try again.';
    case 'too_large': return 'That was too much to send. Reload the page and try again.';
    case 'signed_out': return "You've been signed out. Log in again to carry on.";
    case 'conflict': return 'Your progress changed on another device. We merged them; try again.';
    case 'bad_save': return "Your progress couldn't be saved to your account, but it's still safe on this device.";
    case 'offline': return "You're offline. Check your connection and try again. You can keep playing as a guest meanwhile.";
    default: return 'Something went wrong on our end. Try again in a minute.';
  }
}

/** "just now", "5 minutes ago", "yesterday", or a date. */
export function ago(ms, now = Date.now()) {
  if (!ms) return 'not yet';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return m === 1 ? 'a minute ago' : `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 24) return h === 1 ? 'an hour ago' : `${h} hours ago`;
  const d = Math.round(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 7) return `${d} days ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** What the chip in the main menu says under the name. */
export function syncLabel(state) {
  return {
    'signed-in': 'Progress saved ✓',
    syncing: 'Saving…',
    offline: "Offline · we'll save when you're back",
    error: "Couldn't save · open to try again",
  }[state] || '';
}
