# Online play: running and hosting the lobby

Online play is a private lobby for up to 4 people, joined by link or code. One small piece of room logic ([`server/room.js`](../server/room.js)) runs in two places:

- **On your machine** for development: `npm run server` (Node + `ws`, port 8787).
- **On Cloudflare** for free hosting: [`server/worker.js`](../server/worker.js), one Durable Object per lobby, plus one that keeps saved profiles. The same Worker also serves the built game, so the game and the lobby share one address.

## What the server does (and doesn't)

The server is a referee, not a simulator. Movement is predicted by each player's browser. The server:

- handles who's in the lobby (4 max), nicknames and characters;
- picks the **ball host**, the player whose browser simulates the cage ball (the lobby creator, then the longest-standing player if they leave). The others predict their own kicks and ease towards the host's ball;
- checks speed and map bounds and sends a correction if a position isn't possible. It allows one map-travel teleport every 3 s;
- rate-limits everything (about 40 messages/s per player; kicks, chat, gates and saves have their own limits) and drops a connection that keeps flooding;
- keeps a dropped player's slot for **30 seconds** so they can reconnect into it;
- relays chat (`T` in game) and the playground gate opening and closing;
- saves each player's **progress** (e.g. Once Bounce games and wins) and **equipped items**, keyed by a private token kept in their browser. Saves happen at most every 20 s and when the player leaves.

Messages are documented in [`shared/protocol.js`](../shared/protocol.js). The tests run with `npm test`; they cover joining, the 4-player limit, reconnecting, host hand-over, kicks, saves, floods and junk input.

## Running it locally

```bash
npm run server   # terminal 1: lobby server on http://localhost:8787 (profiles saved in server/.data/)
npm run dev      # terminal 2: the game; Vite forwards /room/... to the lobby server
```

Then Menu → **Online** → **Create lobby**, and open the invite link in a second browser (or a private window) to join yourself. `VITE_LOBBY_URL=wss://example.com` points the game at a different lobby server.

To try the Cloudflare version locally, run `npx vite build && npx wrangler dev` and open the address it prints.

## Putting it online for free (Cloudflare)

1. Create a free Cloudflare account.
2. `npx wrangler login` (opens the browser once).
3. `npm run deploy` (builds the game, then uploads the Worker, the Durable Objects and the `dist/` files).

Wrangler prints the address, e.g. `https://crow-wood-explorer.<your-subdomain>.workers.dev`. Invite links use whatever address the game was opened from. The settings are in [`wrangler.jsonc`](../wrangler.jsonc). The free plan only allows SQLite-backed Durable Objects, which the migration there asks for.

### How far the free plan goes

These are the Workers Free plan limits for Durable Objects from Cloudflare's pricing page (checked December 2026; they can change):

| Limit (per day) | What uses it here | Roughly |
|---|---|---|
| 100,000 requests | Each player joining is a request; **incoming** WebSocket messages count 1 request per 20 messages (outgoing are free) | 4 players walking about send 15 position updates/s each, and the ball host 15 ball updates/s while it moves: about 75 messages/s → 3.75 requests/s → **about 7 h of busy 4-player play a day**. Standing still drops to 1 update/s each, so a real session goes further. |
| 13,000 GB-s of duration | A lobby object is billed for the whole time anyone is connected, at 128 MB | 13,000 ÷ 0.128 ≈ 101,000 s ≈ **28 lobby-hours a day** |
| 100,000 rows written, 5 GB stored | Profile saves (at most one per player every 20 s) | Not a constraint at this scale |

If a limit is hit, Cloudflare refuses new work until the next day (UTC). Nothing is billed on the free plan. The cheapest way to stretch it would be WebSocket hibernation, which stops billing duration while a lobby is quiet; it isn't used yet.

## Not done yet

- Once Bounce against each other online (online, the cage ball is shared for kicking about, and Once Bounce is single-player).
- Phones and tablets: online works in a mobile browser, but the touch controls haven't been tested on a real device.
- Accounts: a profile lives in one browser. Clearing site data loses the token and starts a new profile.
