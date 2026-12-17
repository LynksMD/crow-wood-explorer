# Player accounts: the server

Accounts are optional. Guests play as before, with progress in the browser and a token profile for lobbies. A player who signs up gets a **username + password** account, and their progress is saved on the server and follows them to any browser.

**Progress belongs to the account.** Everything the game keeps (Story Mode, free roam, online: money earned and spent, crows, stars and challenges, records, cosmetics, the character you play) is one save, `save.data` below, held per account. [`src/account/Account.js`](../src/account/Account.js) decides what a browser shows:

- **Sign-up** moves what was just played as a guest into the new account (it's the same person). It moves, not copies: the browser's guest save and the old pre-account keys are cleared, so after log-out the browser is a fresh guest.
- **Log-in** (and recovery) loads only that account's progress. Nothing of the browser's guest is mixed in. The guest save is put aside and comes back on log-out, so on a shared computer nobody's progress ends up in someone else's account. (If the account hasn't picked a character yet, it keeps the one being played.)
- **Log-out** puts the guest save back. Nothing of the account is left in the browser. Recovery is through a **one-time recovery code** shown at sign-up. There's no email and no personal data.

The logic is in [`server/accounts.js`](../server/accounts.js). It runs in two places, like the lobby:

- **Cloudflare**: one Durable Object, `Accounts` ([`server/worker.js`](../server/worker.js), `idFromName('accounts')`), on its SQLite storage (`SqlStore`). The Worker sends every `/api/*` request to it.
- **Your machine**: `npm run server` ([`server/dev.mjs`](../server/dev.mjs)) on an in-memory store that's written to `server/.data/accounts.json`. Vite forwards `/api/*` to it.

It uses only web-standard globals (`Request`, `Response`, `crypto.subtle`), so `node --test` runs all of it: `server/accounts.test.mjs`.

## The HTTP API

All JSON. Errors are `{ "error": "<code>", "message": "<human text>" }`. Every response has `Cache-Control: no-store`.

| Method + path | Body | Success | Errors |
|---|---|---|---|
| POST /api/auth/signup | `{ username, password, guestToken? }` | 201 `{ user, recoveryCode, save }` + cookie | 400 `bad_username` / `bad_password`, 409 `username_taken`, 429 |
| POST /api/auth/login | `{ username, password }` | 200 `{ user, save }` + cookie | 401 `bad_credentials`, 429 |
| POST /api/auth/logout | `{}` | 204 + a clearing cookie | |
| POST /api/auth/recover | `{ username, recoveryCode, newPassword }` | 200 `{ user, recoveryCode, save }` + cookie | 401 `bad_credentials`, 400 `bad_password`, 429 |
| POST /api/auth/password | `{ oldPassword, newPassword }` (signed in) | 200 `{ user }` + a new cookie | 401 `signed_out` / `bad_credentials`, 400 `bad_password`, 429 |
| GET /api/me | | 200 `{ user, save, verified }` | 401 `signed_out` |
| PUT /api/save | `{ rev, data }` (signed in) | 200 `{ save }` (the stored, cleaned copy) | 409 `conflict` + `save` (the server's copy), 400 `bad_save`, 401, 429 |
| DELETE /api/account | `{ password }` (signed in) | 204, everything deleted, cookie cleared | 401 |
| GET /api/account/export | (signed in) | 200: everything kept about you (no hashes) | 401 |

- `user` = `{ id, username, createdAt }`. `id` is random and never the username.
- `save` = `{ rev, data, updatedAt }`. `rev` starts at 0 and goes up by one on each accepted PUT and on each lobby save (below).
- `verified` = `{ progress, equipped }`: what lobbies have seen the player earn (read-only; see "Trust").
- Every POST/PUT/DELETE must be `Content-Type: application/json` from this site's own page. `Origin` must equal the request's own origin (scheme, host and port), and a `Sec-Fetch-Site` other than `same-origin` is refused. Anything else gets **403 `bad_origin`**. That's the CSRF guard: a form or a script on another site can't make a signed-in browser do anything. Bodies over 64 KiB get **413 `too_large`**, checked as the body streams in, whatever `Content-Length` says.
- Unknown `/api/*` paths get 404 `not_found`; a known path with the wrong method gets 405.

## Usernames and passwords

- **Username**: 3–16 of `a-z A-Z 0-9 _`. Anything else is refused, so there are no unicode lookalikes (Cyrillic "а", full-width letters, zero-width spaces). The display case is kept. Uniqueness is checked on a **skeleton**: lower case with `0→o`, `1/i→l`, `3→e`, `4→a`, `5→s`, `7→t`, `8→b` and no underscores. Once `CrowKing` exists, `crowking`, `Cr0wK1ng` and `crow_king` are all taken. Reserved: admin, administrator, mod, moderator, system, server, keeper, support, root, null, undefined, a few more staff-like names, and **guest** (lobbies call people without an account "Guest 1", "Guest 2"…, so no username can look like one: `Guest1` and `guest_2` are refused too). The characters' names (bobby, ben, shep…) are **not** reserved: the friends they're drawn from can take them, once each, since lookalikes still count as taken (`b0bby` once `Bobby` exists). A short profanity list is refused. Unambiguous words are refused anywhere in a name. Short ones that also occur inside ordinary words are refused only as the whole name, so "Dickson" and "Peacock_7" are fine. Lookalikes count here too.
- **Password**: 8–128 characters. Not the username (in any case), and not one of the ~150 most common passwords.
- **Hashing**: PBKDF2-SHA256, 100,000 iterations (the Workers maximum), a 16-byte random salt per user. It's stored as `pbkdf2$100000$<salt>$<hash>` and compared in constant time. A log-in for an unknown username is checked against a dummy hash, so it takes as long as a wrong password and gets the same `bad_credentials`.
- **Recovery code**: `XXXX-XXXX-XXXX-XXXX` from 32 characters (no 0/O/1/I). Case, spaces and dashes don't matter when it's typed. Only its SHA-256 is stored. Using it sets a new password, ends every session and gives a **new** code. The old one never works again, even if two recoveries race.

## Sessions

- The token is 32 random bytes (base64url) in the cookie `cw_session=…; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000`. On `http://localhost` and in `npm run server`, `Secure` is left out. Only **SHA-256(token)** is stored, with the user id, when it was made, when it was last seen and when it expires.
- Sessions last 30 days, sliding: the expiry moves on (and the cookie is sent again) at most once a day.
- Log-out deletes that session. A password change or a recovery deletes **all** the user's sessions, then issues a new one.

## Rate limits

In the Durable Object (token buckets, exact):

| What | Limit |
|---|---|
| Sign-up | 5 an hour per address (`CF-Connecting-IP`; "local" if missing). A made account and a "taken" answer both count, so names can't be probed quickly |
| Log-in, recovery, and the password checks when signed in | 30 attempts per 15 min per address; 10 failures per 15 min per username **from one address** (that address then gets 429 even with the right password, but the owner signing in from anywhere else doesn't, so knowing someone's username isn't enough to lock them out); and a backstop of 100 failures per 15 min per username from everywhere, after which everyone waits |
| PUT /api/save | 1 per 5 s per user, bursts of 3 |

In front of that, the Worker has `AUTH_LIMIT`, a Workers rate-limit binding (namespace 1003 in [`wrangler.jsonc`](../wrangler.jsonc)): 20 a minute per address on sign-up, log-in and recovery, answered without waking the Durable Object. Bindings count per Cloudflare location and aren't exact, so the exact counts stay in the DO. `/api/*` is routed before, and exempt from, the site-wide `SITE_LIMIT`.

## Saves

`save.data` is at most 48 KiB of JSON:

```json
{ "v": 1, "profile": { "progress": {}, "equipped": [] }, "character": "bobby", "name": "nickname", "story": {}, "friends": {}, "records": {} }
```

The server keeps only what it understands:

- `profile` always goes through `fairProfile` (server/room.js + [`server/fairplay.js`](../server/fairplay.js)). That means no money nobody could earn, unbelievable records dropped, stars capped, only the 24 crows, and only cosmetics the progress has unlocked. Money spent never goes down, even if a save leaves it out.
- `character` must be a character id. `name` goes through the lobby's `cleanName`. It's no longer shown anywhere (lobbies use your username) and is only kept so older saves still load.
- `story` (≤ 24 KiB) and `friends` (≤ 16 KiB) must be plain JSON: depth ≤ 6, ≤ 200 keys per object, ≤ 500 items per array, strings ≤ 500 characters. Keys like `__proto__` and `constructor` are dropped.
- `records`: numbers only, at most 32, each under its ceiling.
- Unknown top-level keys are dropped. A section over its cap, or a save over 48 KiB, is refused with 400 `bad_save`.

**Conflicts**: a PUT must carry the `rev` it was based on. If the server's `rev` differs, the answer is 409 `conflict` with the server's copy, and the browser merges and tries again. The merge rules are in the shared contract (`mergeValue` in src/game/challenges.js).

## Trust: `verified` progress

Each account also has a **server-only** `verified` `{ progress, equipped }`:

- **Only lobby saves write it**, and the guest claim at sign-up (below). That's progress the lobby server saw being earned (room.js; the anti-cheat work adds `witnessed()`). It's merged into `verified`, so two lobbies at once can't wind it back.
- PUT /api/save never touches it. A script that PUTs inflated progress changes only the player's own copy (`data.profile`).
- When an account player joins a lobby, their lobby profile is **`verified`**. That's what other players see: records on the friends leaderboard and the cosmetics they wear.
- A lobby save is also merged into the player's own `data.profile` (raising `rev`), so a browser's next PUT gets a 409 and merges it in. Nothing is lost.
- `GET /api/me` and the export return `verified` read-only, for showing "lobby records".

## Lobbies

On `/room/<code>` the Worker:

1. removes any client-sent `X-Account-Id` header, and the cookie;
2. sets `X-Account-Id` to the user's id if the `cw_session` cookie resolves to a live session **and** the handshake's `Origin` is this site (so another site can't open a signed-in socket with a visitor's cookie);
3. forwards the handshake to the lobby. (This is `lobbyHeaders` in server/accounts.js; `npm run server` does the same.)

The lobby (`Room.connect(conn, { accountId })`) loads a signed-in player's profile from the account (`verified`) and saves back to it. Guests keep the token path exactly as before. A token gets a player back into their slot only when they're signed in as the same account, or are a guest for a guest's slot. `welcome` has `account: { username }` or `null`, and `name`: what the lobby calls you. In a lobby a signed-in player **is** their username, and a guest is "Guest 1", "Guest 2"… (the lowest number free there). The name a browser sends in `hello` is ignored.

**Guest claim**: sign-up can carry the browser's `explorer.token`. If the Profiles DO has a profile for it, it goes into the new account the way a lobby save does (`saveProfile`, through `fairProfile`): into `data.profile` **and** `verified`, since only lobbies write a token's profile, so it's progress the server saw earned. It's deleted from the token, and the token is marked claimed (`x:<token>`): it's never saved to again, and a browser that joins with it gets a new token. So it can't be claimed twice, even by a lobby that still had the guest saving it when they leave.

## Storage (the Accounts Durable Object)

| Table | Columns |
|---|---|
| users | id, username, lower (unique), skeleton (unique), pass, recovery (SHA-256), created_at |
| sessions | hash (SHA-256 of the token), user_id, created, last_seen, expires |
| saves | user_id, rev, data (JSON), updated_at |
| verified | user_id, data (JSON), updated_at |
| rate_limits | key, tokens, at |

Expired sessions and old rate-limit rows are pruned at most once an hour, when a request comes in. Deleting an account removes its rows from every table. The migration is `v2` (`new_sqlite_classes: ["Accounts"]`) in wrangler.jsonc.

Every read-then-write (a username check and the insert, a rev check and the save, a recovery-code check and the new code) does both with no `await` in between. A Durable Object can run another request while one awaits a password hash, so this is what stops two requests interleaving there.

## Running it

```bash
npm run server   # terminal 1: lobby + accounts on http://localhost:8787 (data in server/.data/)
npm run dev      # terminal 2: the game; Vite forwards /room and /api
npm test         # includes server/accounts.test.mjs
```

To run the Cloudflare version locally: `npx vite build && npx wrangler dev --port 8795`. Then, for example:

```bash
O=http://localhost:8795
curl -si $O/api/auth/signup -H "Origin: $O" -H 'Content-Type: application/json' -c jar \
  -d '{"username":"Tester_1","password":"a fine password"}'
curl -s $O/api/me -b jar
```

Delete `server/.data/accounts.json` (dev) or `.wrangler/state` (wrangler dev) to start again.

## Known limits

- **Locking someone out**: 10 wrong passwords for a username from one address in 15 minutes blocks that address only. Only 100 failures from everywhere block the owner too, for a while. That's the price of stopping password guessing spread over many addresses.
- **One Durable Object**: every account request goes through one object, and each password hash takes tens of milliseconds of its CPU. That's plenty for a friends' game, and the per-address limits stop anyone filling its queue.
- **A lost recovery code plus a forgotten password** means the account is gone. There's no email, by design.
