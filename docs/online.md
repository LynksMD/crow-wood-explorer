# Online play: running and hosting the lobby

Online play is a private lobby for up to 4 people, joined by link or code. One small piece of room logic ([`server/room.js`](../server/room.js)) runs in two places:

- **On your machine** for development: `npm run server` (Node + `ws`, port 8787).
- **On Cloudflare** for free hosting: [`server/worker.js`](../server/worker.js), one Durable Object per lobby, plus one that keeps saved profiles. The same Worker also serves the built game, so the game and the lobby share one address.

## What the server does (and doesn't)

The server is a referee, not a simulator. Movement is predicted by each player's browser. The server:

- handles who's in the lobby (4 max), their names and characters. The **server** names everyone: a signed-in player shows as their account username ([accounts.md](accounts.md)), and anyone without an account is "Guest 1", "Guest 2", "Guest 3"… (the lowest number free in that lobby, kept if they drop out and reconnect into their slot). Whatever name a browser sends is ignored; The gold admin name is the server's too: only a player signed in to an account in `ADMIN_ACCOUNTS` (`shared/protocol.js`, `Patrick`) gets `admin: 1`, whichever character they play;
- picks the **ball host**, the player whose browser simulates the cage ball (the lobby creator, then the longest-standing player if they leave). The others predict their own kicks and ease towards the host's ball;
- checks speed and map bounds and sends a correction if a position isn't possible. It allows one map-travel teleport every 3 s;
- rate-limits everything (about 40 messages/s per player; kicks, chat, gates and saves have their own limits) and drops a connection that keeps flooding;
- keeps a dropped player's slot for **30 seconds** so they can reconnect into it;
- relays chat (`T` in game) and the playground gate opening and closing;
- relays the **play equipment**: each position update says what the player is on (`r`, e.g. `swing:1/0`, `p:Hang`, `skate`) and how it's swinging or tilting (`ra`), and `play` messages carry the shared state of the see-saws and roundabouts (whoever pushes sends it; at most about 8 a second per player). The server checks the ids and numbers and passes them on; the browsers do the physics;
- tracks which **shop or pub** each player is inside (`in`, Phase 5a). The rooms are built past the map's east edge, so the jump in is allowed when the new position is there; coming out must be within 30 m of where they went in (otherwise they're put back at that door). Position updates carry the building (`in` on `pl`), so other browsers draw someone only when they're in the same place, and show "(inside)" at the door from the street. Map travel takes a player out. Refused while a lobby game holds players in place;
- saves each player's **progress** (e.g. Once Bounce games and wins) and **equipped items**, keyed by a private token kept in their browser. Saves happen at most every 20 s and when the player leaves;
- checks saved progress is **believable** ([`server/fairplay.js`](../server/fairplay.js)) whenever it's saved or loaded, because a browser can be made to send anything (the dev console, edited localStorage, a hand-made message). No save can claim a fortune (past a daily limit of money earned since the jobs came in), and money spent can't be wound back. Online, money is the server's own count: see **Money, online** below. Records far past anything seen in play are dropped, stars are capped at what every challenge since the park opened would have paid, crows at the 24 that exist, and only unlocked cosmetics can be worn. Only real cars get car speed. What someone does to their own single-player game can't be stopped, but it stays out of saves, the friends leaderboard and other players' games;
- referees the **lobby games** (below);
- tells each player the **park clock** (day and night, [`DayNight.js`](../src/game/DayNight.js)) in `welcome`. There's one clock for everyone, worked out from the server's time (`parkClock` in shared/protocol.js: an hour every 10 real minutes, in minutes since Monday 00:00, so everyone also agrees on the day of the week). Every lobby has the same time of day, Anyone in a lobby can skip time for everyone in it (Z sends `wait`): the night to 8 am, or the day to 19:55, just before the keeper locks up. The server only moves that lobby's clock forwards, only into the morning (07:55–11:00) or the early evening (17:00–20:00), so a skip never lands in the dark, at most once every 3 s, and sends everyone in it `clock`. Each browser runs the clock on from `welcome`, so a browser whose own clock is wrong still agrees. For testing, `PARK_CLOCK_AT=20:00 npm run server` (the keeper's shift: 20:00 to 21:15) starts the dev server's park clock at that time of day;
- passes on the **park keeper**. The host's browser runs him, like the cage ball, hunting everyone in the lobby (except anyone in a lobby game such as cage football, till it's over), and streams him (`kp`, up to 10/s: where he is, his torch, his state, which gates are locked, his van, who he's chasing, how sure he is he's seen each player, the last line he said so everyone sees and hears it, and how far through his prayer he is). The server checks it comes from the host and makes sense, keeps the last one for whoever joins, and passes it on. When he catches someone the host sends `kc`; it only counts at night (on the lobby's clock), while his state says he's chasing that very player, not within 2 s of him jumping further than he can run (a host can't drop him on someone), and if the server last saw that player within 6 m of him; and then that player's browser runs a showdown with him (`sd` start and end: the host's browser holds him there meanwhile). Lose and they're put outside the park; win (no sooner than a few seconds in) and the server tells everyone he's out for the night, so every browser sends him home and opens the gates, and anyone joining before 8 am hears of it in `welcome` (`down`). If the host leaves, the next host's browser takes him over from where he was.

Messages are documented in [`shared/protocol.js`](../shared/protocol.js). The tests run with `npm test`; they cover joining, the 4-player limit, reconnecting, host hand-over, kicks, play equipment, the shared park clock and the keeper, saves, floods, junk input and the lobby games.

### Fair play and abuse

A browser can be made to send anything, so the server assumes some player is running a script. Besides the checks above:

- **Connections**: a lobby holds at most 12 sockets (players, reconnects and ones still saying hello); more are closed at once (4009). On Cloudflare, each address can open at most 60 lobby connections a minute (the `JOIN_LIMIT` rate limit in `wrangler.jsonc`), which stops guessing lobby codes and flooding the free plan's daily limits. Locally (`npm run server`) there's no per-address limit.
- **Movement**: the speed check counts at most 3 s of movement per update, so going quiet and then "walking" across the map in one message is corrected like any other teleport (map travel is still one jump every 3 s).
- **Race**: once a racer is on the grid they stay within 40 m of the start till the lights go green, and checkpoints only count for someone the server saw at the start.
- **Keeper and showdowns**: catches as above. A showdown can only start (and only be won) at night, before anyone has beaten him that night, and the host's own one only while his state says he's chasing or fighting. The fight runs in the caught player's game, which reports each punch or kick that lands on him (`sd {a:'hit'}`). A win only counts with enough damage to floor him (SHOWDOWN.HIM), and no sooner than those strikes could have been thrown (each strike's cooldown, with 30% slack for lag). A game that doesn't send hits can't win online.
- **Saved progress, online**: on top of the ceilings, progress only goes up past what the server already kept when the server saw it earned ([`server/fairplay.js`](../server/fairplay.js) `witnessed`). A record needs the player to have been on the right thing in the last 30 s: a swing, the slide, the roundabout, the skateboard, or the driver's seat for a drift. Stars (4 a minute), crows (2 a minute) and Once Bounce games and wins (1 a minute) come no faster than that while you're in the lobby, and keeper wins only from showdowns the server saw. Progress made offline stays in your own browser but only reaches the leaderboard once it's earned again online.
- **Money, online** ([`server/jobs.js`](../server/jobs.js), tests in `server/jobs.test.mjs`): the money the server keeps for you (your lobby profile, or your account's `verified`) is only wages it saw you earn, the way a record needs it to have seen you on the swing. Jobs are the only way to earn, so your game tells the server how each one goes (`job`): `start` at the counter (the job, the shop's door and the stops it picked: the houses or cars, in the order it picked them), `do` as each stop is done (its index), `done` at the end (whether your game says you got the bonus), `end` to pack it in. The server takes the start only while it has you inside the right kind of place (a shop for papers and car washing, a takeaway for leaflets), with that door near where it saw you go in, and stops that keep to the job's own rules (how many, how far from the door and from each other: the same `*Rules.js` the game picks them with). It pays a stop, there and then, with the job's own pay, if in the last 2.5 s it saw you within reach of it (plus 3 m for lag), on a push bike for papers (the push bikes' ids come from `location.config.json`) or on foot for the others, each stop once, and no sooner than you could have got there from where it saw you at the last one (or from the shop door) at 14 m/s on a bike or 11 m/s on foot, less 0.5 s for lag, plus 3.6 s of scrubbing a car. The bonus needs every stop done, your game saying you were quick, the server's own clock agreeing (within the bonus time × 1.25 + 20 s, not counting time indoors, since your game's clock stops for menus) and no map travel after the clock started. Amounts always come from the rules, never from a message, and the money in a `save` is ignored. Spending: what your game says you've spent since you joined comes off (`onlineMoney` in `fairplay.js`), never taking you below nothing and never wound back; what you spent on your own before you joined came out of what you earned on your own, which the server never saw either. On your own (no lobby) nobody's watching, so that money stays in your own game: it's yours to spend there, and it's kept in your browser and your account's own save, but it isn't in what the server keeps. And only real stops pay: the server has no map, but it keeps a list of every front door and parked car the jobs can use ([`shared/jobSpots.json`](../shared/jobSpots.json), to 10 cm), so a round of made-up doors bunched up where you could throw at them all from one spot earns nothing. The list is written from the game by `node tools/perf/jobspots.mjs <url>`: run it after changing the map, the buildings or the parked cars ([`tools/perf/jobtest.mjs`](../tools/perf/jobtest.mjs) fails when it's out of date). A stop that isn't on it isn't paid, nor is that round's bonus. [`tools/perf/onlinejobtest.mjs`](../tools/perf/onlinejobtest.mjs) does a real round in a lobby and checks the server paid all of it.
- **Ball**: a ball that moves further than it can fly between updates was teleported, so it can't score in the cage, and a Once Bounce landing doesn't count, for 1.5 s.
- **Once Bounce landings**: the other player's game watches the same ball and says where it saw it land (`seen`). A landing that would win the reporter the point waits up to 1.5 s for that. If the two games disagree, the point is played again. A witness who disagrees more than twice in a match isn't asked again that match. With no word at all (an older game), the report stands.
- **Cars**: only a car you drove in the last 2 minutes (within 60 m), one you shunted while driving (within 30 m, still locked), or Shep's van if you're Shep, can be reported parked.
- **Car reset (R)**: putting your car back on the road is a jump of a few metres the speed check would correct, so the game announces it (`rs`). The server takes it only from the driver of that car, with it (nearly) stopped (4 m/s or less), at most 20 m from where it last saw them, once every 3 s, and only where a lobby game in progress allows (the race grid; no cars in tag or hide and seek). It isn't map travel, so it works during a race. The server has no map, so it can't check the spot is a road; the reach and the wait keep it from being a teleport (and no movement is checked against walls anyway). Passengers move with the car. `CAR_RESET` in `shared/protocol.js`; tests in `server/room.test.mjs` and `server/games.test.mjs`, and [`tools/perf/carresettest.mjs`](../tools/perf/carresettest.mjs) in two browsers.
- **Names**: the server picks them (above), so nobody can call themselves "Paddy" or "Admin". The same account signed in from two browsers at once is "Name" and "Name (2)".
- **Ball reset**: one "ball back in the cage" request per player every 3 s.
- **Text**: chat loses control, zero-width and direction-flipping characters (so nobody can pass as "Paddy" with a hidden character, or reverse a chat line), and a letter keeps at most 3 accents (no "zalgo" smears). The game shows all of it as plain text, never HTML.
- **Saves**: `__proto__`, `constructor` and `prototype` keys are dropped.
- **Requests**: the game's files are served by Cloudflare without running the Worker (free and unlimited). Anything else that reaches the Worker (`/health`, missing paths) is limited to 120 a minute per address (`SITE_LIMIT`).

What's still the browsers' word (a game for friends, where the browsers do the physics): the ball host's ball in the cage, a smoothly faked Once Bounce ball, and a showdown or record faked exactly as a perfect player would play it.

## Lobby games

The lobby host starts a game for everyone from the lobby box. [`server/games.js`](../server/games.js) referees one game at a time. The browsers still do the physics and the moving about. The server owns who plays, whose turn it is, the score and the clock, and it checks each claim against what it knows before it counts:

| Game | Who simulates what | What the server checks |
|---|---|---|
| **Once Bounce** (player v player) | Whoever's turn it is simulates the ball and streams it (`gb`, 15/s); they report their own keepy-uppies, returns and where the ball lands | The rules from [`onceBounceRules.js`](../src/game/onceBounceRules.js) run on the server: only the right player can serve, tap or return, and only the ball's current owner can say where it landed. A return must start where the server last saw the kicker. Keepy-uppies closer together than 250 ms don't count. A ball left alone for 10 s replays the point, and not serving for 20 s gives the point away. Winner stays on, and the rest queue. |
| **Tag** in The Bongs | Each browser moves its own player; "it" reports a tag when they run into someone | A tag counts only if the server last saw the two players within 2.6 m of each other, there are no tag-backs for 3 s, and the time each player spends as "it" is kept on the server. Once in the wood you can't leave it (a correction puts you back), and cars and map travel are refused. |
| **Car race** | Each browser drives its own car and reports passing a checkpoint | Checkpoints count only in order, and only if the server last saw the racer within 22 m of that checkpoint. The server keeps the times. Map travel is refused. |
| **Cage football** | The ball host's browser (it already simulates the shared ball) reports goals | A goal counts only if the last ball position the host sent was at that goal. The server keeps the score and the clock, and calls kick-offs. |
| **Hide and seek** in The Bongs and the park | Each browser moves its own player and hides them in a spot (sent as the ride `hide:N`); a seeker reports a find | The server picks the seeker at random and keeps the clock. While counting, the seeker can't move more than 4 m from where they started. A find counts only from a seeker, during the seek phase, for an unfound hider the server last saw within 4.5 m of the seeker; found players become seekers. Hider shouts carry positions blurred by 16 m. Once in the arena you can't leave it, and cars and map travel are refused. If the seeker leaves, another player takes over. |

When a game moves people (to their end of the cage, into the wood, onto the grid, to The Den), the server lets each player make one map jump without the 3 s wait. The game's setup (the arena outline, the route, the goals) comes from the host's browser, which has the map; the server checks that it is sensible (inside the map, checkpoints at least 30 m apart, goals 10–80 m apart). Someone could still lie about their own ball landing, but these are games for friends. Messages: `g`, `ge`, `gb` and `gno` in [`shared/protocol.js`](../shared/protocol.js). The tests are in `server/games.test.mjs`.

## Running it locally

```bash
npm run server   # terminal 1: lobby server on http://localhost:8787 (profiles saved in server/.data/)
npm run dev      # terminal 2: the game; Vite forwards /room/... to the lobby server
```

Then Menu → **Online** → **Create lobby**, and open the invite link in a second browser (or a private window) to join yourself. `VITE_LOBBY_URL=wss://example.com` points the game at a different lobby server.

To try the Cloudflare version locally, run `npx vite build && npx wrangler dev` and open the address it prints.

### The two-browser test

[`tools/perf/online.mjs`](../tools/perf/online.mjs) plays a real session with two separate headless Chromes. One creates a lobby and the other joins by the invite link. It then checks that they see each other, walking and map travel, the shared ball (the guest kicks, the host's ball moves), chat, a gate, a character change, a dropped connection reconnecting into its slot, and leaving:

```bash
npx vite build && npx wrangler dev --port 8791        # terminal 1
cd tools/perf && npm install && node online.mjs http://127.0.0.1:8791/   # terminal 2
```

Point it at the deployed address to check the live site. GitHub Actions runs it on every push (`.github/workflows/ci.yml`), after `npm test` and the build.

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

- Phones and tablets: online works in a mobile browser, but the touch controls haven't been tested on a real device.
- Guests: a guest's profile lives in one browser, so clearing site data loses the token and starts a new profile. Player accounts (username + password, progress saved on the server, `/api/*` in the same Worker) fix that; see [accounts.md](accounts.md).
