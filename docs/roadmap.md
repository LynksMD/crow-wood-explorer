# Crow Wood Explorer — roadmap to a small online open-world game

Goal: turn the single-player Crow Wood Park explorer into a small **online, open-world game for you and a few friends**, keeping the cartoony style and the real Crow Wood Park setting. Story Mode and GTA-*inspired* freedom (vehicles, items, optional stylised combat) come later. All world content, characters, names, missions and visuals stay original; GTA is only a reference for the *kind* of open-world activities, nothing is copied.

The immediate priority is a **stable, playable Online Mode**. Everything below is ordered so each phase only depends on the ones before it.

---

## 1. Where the project is today

| Area | Current state |
|---|---|
| **Technology** | Static web app: Vite 8, three.js 0.187, `postprocessing` + N8AO (ambient occlusion), no framework. Builds to plain files (`npm run build` → `dist/`). Online lobby: `server/` (Node `ws` locally, Cloudflare Worker + Durable Objects for hosting). Landmark props modelled in Blender (`tools/blender/`, GLB in `public/models/`). |
| **World data** | OpenStreetMap extract (`public/data/map.osm.json`) for a ~1.1 km square centred on the park, plus hand-placed corrections and landmarks in `location.config.json`. The whole 3D world (≈2,000 buildings, roads, gardens, park kit, trees) is generated in the browser at load (≈5–10 s on an M4 MacBook). |
| **Modes** | Main menu on load: pick a mode (**Free Roam**, **Story Mode** (first mission: *Ball on the Roof*), **Online**), then a character on the character screen (3D preview, bio, five stats that change movement and football). `Esc` / **Menu** returns to the menu, `C` to the character screen. Characters can be rigged Blender models (see [`characters.md`](characters.md)). |
| **Controls** | `WASD`/arrows walk, `Shift` run, `Space` jump (next to a low fence: climb over it), mouse drag or `Q`/`E` look, wheel zoom, `F`/`Enter` kick the ball, open a gate or talk, `T` chat online, `B` Once Bounce (in a match: `F` keepy-uppy, `Space` return, `A`/`D` aim), `R` restart match / return ball, `M` map, `C` switch character, `G` graphics quality, `H` help, `` ` `` FPS readout, `Esc` menu. Touch joystick plus contextual Jump/Climb, Kick/Open/Talk, Once Bounce and Reset buttons on touch screens. |
| **Movement** | `src/player/Player.js`: kinematic character, camera-relative, walk 4.2 m/s, run 8.5 m/s, jump ≈0.75 m, sub-stepped collision so it can't tunnel; climbs fences up to 2 m (not hedges) only when there's a free landing spot. Third-person follow camera that stays out of buildings. |
| **Map boundary** | The wider streets are kept (your call). The playable area is the generated square; collision clamps you to it. Rear-garden fences now follow the real park boundary; overlapping gardens are shared out (`src/world/gardens.js`), and gaps between fences, gates and railings along it are closed (`src/world/parkEdge.js`, `World.closeParkEdge`). |
| **Collisions** | `src/world/collision.js`: 2D grid of wall segments (with height, a "climbable" flag and overhead-only pieces), circles (posts, trunks, props, NPCs) and building footprints. Used by the player, the NPCs, the camera and the football. Mapped fences, walls and hedges are solid, with gaps where footpaths cross them. |
| **Activities** | Football cage (in and out through the openings beside the goals, or climb the railing), kick wall, a self-closing playground gate (`F`), a football you can kick and dribble anywhere, **Once Bounce** v Lano (CPU), talking NPC. |
| **Performance** | GPU-bound (game logic takes under 1 ms a frame). On an Apple M4 MacBook Air at 1440×900 (Retina): Low now holds 60 fps, Medium about 38 fps, High about 16–17 fps. High is limited by full-screen effects (full-resolution ambient occlusion, 4× MSAA, 4096 shadow map), which were kept as they are. See §6. |

Everything needed for multiplayer that the game *doesn't* have yet: a server, player identity, a network protocol, and a way to run the collision world and the ball physics without a browser.

---

## 2. Decisions (your answers, December 2026)

| # | Question | Your answer | What it changes |
|---|---|---|---|
| A1 | Players per lobby | **No more than 4** | Lobby cap is 4 (`MAX_PLAYERS`). |
| A2 | Access control | **Nickname + room link is enough** | No accounts or passwords. |
| A3 | Phones | **Not yet** | Desktop first. Touch buttons exist for the single-player actions but online isn't a phone target. |
| A4 | Hosting budget | **£0** | Cloudflare Workers + Durable Objects on the free plan instead of a VPS (see §3 and [`online.md`](online.md)). |
| A5 | What persists | **Progress and equipped items** | Saved per player (private token in the browser, profile on the server). Done for Once Bounce games/wins; the equipped list is stored and ready for items. |
| A6 | Combat | **Yes, GTA-style, with only one gun** | Phase 7 rewritten: one original, cartoony, fictional weapon. |
| A7 | First version | **Private lobby, see each other, football — plus enterable shops and pubs, more detailed shop/pub exteriors, and stealing and driving cars** | Shops/pubs and cars move up (Phases 5a and 5b). Lobby + football is built (Phase 3). |

The original assumptions are kept below for reference.

| # | Assumption | Question for you |
|---|---|---|
| A1 | **2–6 players** per lobby, all friends; no matchmaking with strangers. | How many people would realistically play at once? |
| A2 | **No accounts**: you pick a nickname and character when you join; a private room code/link is the only access control. | Is a shared link enough, or do you want a password per room? |
| A3 | Desktop browsers first (Chrome, Safari, Edge, Firefox); phones "work but aren't the target". | Do friends need to play on phones? |
| A4 | A **small paid server** (≈£5–10/month VPS or container host) is acceptable. Free tiers that sleep when idle are OK for testing. | What hosting budget / provider do you prefer? |
| A5 | Lobby state (items, scores, vehicle positions) **resets when a lobby ends** in the first versions. | Do you want anything to persist between sessions? |
| A6 | Combat is **opt-in per lobby and stylised** (water balloons / foam blasters / snowballs), if at all. | Do you want combat at all, and if so, what tone? |
| A7 | Your message stopped at "For the first version…". I've assumed the first version is: *private lobby + see each other move + play football / Once Bounce together*, without vehicles, items or combat. | What did you want to say about the first version? |

---

## 3. Networking approach (recommendation)

> **Update (built):** with a £0 budget the lobby runs as one Cloudflare Durable Object per room (free plan), with the same room logic also runnable in Node for local testing (`server/room.js`, `npm run server`). The server is a *referee* (membership, validation, rate limits, reconnect, profiles), and the cage ball is simulated by one player's browser (the *ball host*) rather than on the server, which keeps the free-plan request count low. Details and limits: [`online.md`](online.md). The original recommendation follows.

**Recommended: one authoritative room server in Node.js using [Colyseus](https://colyseus.io/)** (or the plain `ws` library if you want fewer dependencies), hosted on a small always-on VPS/container with HTTPS/WSS.

| Option | How it works | Pros | Cons |
|---|---|---|---|
| **Authoritative WebSocket room server (Colyseus / `ws`)** ✅ | Each lobby is a "room" on a Node process. Clients send inputs/positions; the server owns shared state and broadcasts at 15–20 Hz. | Same language as the game (can reuse `collision.js`, `Ball.js`); rooms, join-by-code and reconnection tokens built in (Colyseus); server decides disputes, so it's consistent and hard to cheat; easy to reason about. | Needs a server to host and keep running; one region means some players have higher ping (UK friends → UK/EU server is fine). |
| Peer-to-peer WebRTC (one player hosts) | Browsers connect directly; the host's browser acts as the server. Only a small signalling service is needed. | Almost no hosting; low latency on good connections. | NAT traversal fails for some networks (needs a TURN relay, which costs anyway); the host can cheat; if the host leaves or sleeps the lobby dies; harder to debug. |
| Managed realtime (Cloudflare Durable Objects / PartyKit, Supabase Realtime, Firebase) | A hosted "room" object per lobby, WebSockets, pay per use. | No server to manage; scales to zero; global. | Vendor-specific runtime and limits; authoritative physics is awkward on some (Firebase/Supabase are data-sync, not game servers). Durable Objects are a good second choice. |

**What hosting needs:** a Linux box or container (1 vCPU / 512 MB is plenty for a few rooms) running Node 20+, a domain or subdomain with TLS (Caddy or the host's proxy) so browsers can use `wss://`, and the static game files (same box, or Netlify/GitHub Pages pointing at the server). Fly.io, Railway, Render or a £5 VPS (Hetzner, DigitalOcean) all work. Budget: £0–10/month.

**Tick and sync model (first release):**

- Server tick **20 Hz**; snapshots to clients at 15–20 Hz; clients render other players **~100 ms in the past** and interpolate (smooth, hides jitter).
- **Your own movement is predicted locally** (it already is: the game runs your player at full frame rate). You send your position + velocity + animation state 15–20×/s; the server **validates** and relays it. If it rejects a move, it sends a correction and your client snaps/blends back.
- **Shared objects are server-owned**: the football, Once Bounce scores, vehicles, items. Clients send *requests* ("kick at this direction", "enter vehicle 3", "pick up item 17"); the server decides and broadcasts the result.

---

## 4. Phases

Legend: **NOW** = build next; **LATER** = after Online Mode is stable.

### Phase 1 — Stable single-player foundation  *(NOW — done in this pass)*

**Goal:** smooth, reliable movement and the park's activities working before anything goes online.

**Main work (done):**
- Performance: mesh tiling for culling, no per-frame matrix updates for the static world, tree shadow casters limited to the shadow area, grass level of detail, bloom really skipped when off, FPS/diagnostic readout (`` ` `` or `?fps`).
- Collisions: fences/walls/hedges solid with gaps at paths; heights on walls; climbable low fences with safe-landing checks; goal nets solid; overhead goal frame.
- Football cage: entrances through the goal openings at both ends; climb the railing anywhere there's room. *(Since changed: the goals are closed and you go in and out beside them, as at the real cage.)*
- Football + Once Bounce v Lano, with start/reset/stop keys and a scoreboard.
- Main menu: Free Roam / Story Mode (Coming soon); back to the menu with `Esc` or the **Menu** button; graphics and character choice remembered.

**Risks:** fanless laptops throttle under sustained GPU load; frame rate varies by window size and display scaling.

**Acceptance criteria:**
- [x] Free Roam reachable from the menu; Story Mode visibly unavailable.
- [x] Flood-fill test from the spawn reaches every park area, both courts, the bowls green, the skate pad and all surrounding streets, and nothing private (gardens) is reachable by walking.
- [x] You can walk into and out of the cage through either goal, and climb out over the railing.
- [x] Once Bounce can be started, played to 7, restarted and stopped (locked court camera, keepy-uppies, rules card).
- [x] Measured before/after frame rate on the same machine (see §6).

### Phase 2 — Make the game "network-ready" (still single-player)  *(NOW)*

**Goal:** split the code so the parts the server needs run without a browser, and add the things online play depends on.

**Main work:**
1. **Headless collision data:** add a build step (`npm run export-collision`) that loads the world in Node (or a headless page) and writes `collision.json` (segments with heights/flags, circles, building polygons, terrain bumps, cage geometry). The server loads that instead of building meshes.
2. **Pure simulation modules:** make `collision.js`, `Ball.js` and the Once Bounce rules (done: `src/game/onceBounceRules.js`, tested in Node) free of DOM/three.js scene code so they run in Node. Keep three.js math only (or swap for tiny vector helpers).
3. **Fixed-timestep simulation** for the ball and rules (e.g. 60 Hz sub-steps) so client and server agree.
4. **Player state struct**: `{ id, name, character, x, y, z, vx, vz, facing, anim, vault }` used for both local play and network messages.
5. **Character choice for remote players**: other players render as their chosen character (existing `CharacterLibrary`).

**Dependencies/risks:** World generation is currently mixed with mesh building (`World.js`); extracting collision may need a "collision only" build path. Keep the exported data versioned with the map so client and server never disagree.

**Acceptance criteria:**
- `node server/sim-test.mjs` loads `collision.json`, simulates a kicked ball and a Once Bounce rally, and produces the same bounces as the browser (within a few cm).
- No change in single-player behaviour or frame rate.

### Phase 3 — Online lobbies (first Online Mode release)  *(BUILT — tested locally, not yet deployed)*

**Status:** built with plain WebSockets (no Colyseus) and a 4-player cap. Menu → **Online** (create / join by code or `?room=` link, nickname, copy link), remote players with name tags and interpolation, join/leave toasts, 30 s reconnect into the same slot, "lobby full", chat (`T`), shared cage ball, shared playground gate, saved profiles. Checked with automated two-to-five-browser runs against the local Node server and the local Cloudflare runtime (`wrangler dev`): join by link, movement (≈0.01 m error), guest kicks, reconnect, full lobby, wrong code, leave and ball-host hand-over, gate sync. Deploying needs your Cloudflare login (`npx wrangler login`, `npm run deploy`). Phase 2's headless split wasn't needed for this design and is deferred.


**Goal:** you and friends join the same private lobby from a link or room code and see each other moving in real time.

**Main work:**
- `server/` package: Colyseus (or `ws`) room `"park"`; max players **6** (configurable); join by **room code** (e.g. `CROW-4821`) or link `https://…/?room=CROW-4821`.
- Menu: **Online** button → *Create lobby* / *Join with code*; nickname + character picker; copy-link button.
- Show remote players with name tags; interpolate positions; play walk/run/jump/vault animations from the received state.
- **Join/leave/reconnect:** toasts ("Sam joined"); on a dropped connection, the client retries for 30 s with a reconnection token and the server keeps the slot; after that the player is removed.
- **Full lobby:** clear message ("This lobby is full (6/6)") and a button back to the menu.
- Small chat or emote wheel (optional, cheap and useful).
- Server deployed to the chosen host with WSS; health endpoint; basic logs.

**Dependencies/risks:** hosting choice (A4); Safari WebSocket quirks behind some proxies; time sync (use server timestamps in snapshots).

**Acceptance criteria:**
- Three browsers (two machines) join one lobby by code and by link; each sees the others move smoothly (no visible stutter at 100–150 ms ping).
- Closing a tab removes that player within 5 s for others; reloading within 30 s rejoins as the same player.
- A 7th join attempt gets the "lobby full" message.
- Single-player Free Roam still works offline with no server.

### Phase 4 — Multiplayer correctness for shared activities  *(PARTLY BUILT)*

**Status:** server-side speed and bounds checks with corrections, one map-travel teleport per 3 s, rate limits for every message type, kicks accepted only near the kicker's last position, ball host hand-over. Once Bounce between players is built: the server runs the rules, keeps the score and turn order, and queues the rest, winner staying on (`server/games.js`). There are also lobby games: tag, a car race and cage football (see [`docs/online.md`](online.md#lobby-games)). Not built: latency compensation. The ball is host-simulated, not server-simulated (see §3).


**Goal:** everyone sees the same football, the same Once Bounce score and consistent positions, with basic cheat resistance but no over-engineering.

**Server-authoritative state:**

| State | Owner | Why |
|---|---|---|
| Your own position/animation | Client predicts, **server validates** | Responsive movement; server rejects impossible moves. |
| Football position/velocity | **Server simulates** (Ball.js at 60 Hz) | Only one ball; clients send "kick" requests. |
| Once Bounce matches, scores, turn order | **Server** | Prevents disagreements over faults and points. |
| Lobby membership, names, character choices | **Server** | Single source of truth. |
| Cosmetic effects (dust, sounds) | Client | Not gameplay-relevant. |

**Validation (cheap and sufficient for friends):**
- Max speed check: reject moves faster than run speed × 1.3 (vault/jump allowance); clamp to the map bounds; reject positions inside building footprints.
- Rate limits: ≤ 30 movement messages/s, ≤ 5 kicks/s; kicks only accepted within 1.5 m of the server ball.
- Message schema validation (types and ranges); ignore unknown fields.

**Latency handling:**
- Remote players: interpolation buffer (~100 ms).
- Ball: client shows the server ball with interpolation; when *you* kick, show the kick immediately (local prediction) and blend to the server result.
- Server-side "lag compensation" for kicks: accept a kick if the ball was within reach at the client's reported time (within 150 ms).

**Multiplayer Once Bounce:** 2–4 players take turns in a fixed order; same rules; CPU Lano fills in when you're alone.

**Acceptance criteria:**
- Two players kicking the same ball see the same bounces and the same score.
- A modified client sending teleports or super-speed is corrected by the server.
- With 150 ms simulated latency, kicking still feels responsive and no point is scored differently on two screens.

### Phase 5a — Enterable shops and pubs, more detailed exteriors  *(BUILT — single-player and online)*

**Status (December 2026):** walk up to the door of a pub, a takeaway or a corner shop and press `F`: a short fade and you're inside; `F` at the door inside brings you back out on the pavement by the same door.

- **Which doors:** every mapped pub / bar / social club, takeaway / café / restaurant and convenience-type shop on the map with a street front (the four named pubs, Cam Lee, Budgens, Morrisons Daily, Spar…), plus the Bancroft Road parade units marked `"enter"` in `location.config.json` (two pale-fascia units, guessed as a corner shop and a chippy because their fascias aren't legible, and KHL Domestics). The purple roller-shutter unit is marked `"shut"` and says so. Hairdressers, the bookies, pharmacies and so on stay shut. 20 doors in all (19 open). There's one room per kind, so restaurants and cafés (Saffron, Ireland's deli) use the chippy room, and Aldi and Waterfields (a bakery) the corner shop.
- **Exteriors** (`src/world/shopfronts.js`): door surrounds, glazed or panelled door leaves, steps, sills over the stall risers, mullions and transoms, A-boards on the pavement, an "open" light in takeaway windows; pubs get a hanging sign with their mapped name on both faces, carriage lanterns, hanging baskets and picnic benches where the forecourt has room (solid). Procedural rather than Blender models for now: one merged mesh plus the shared sign atlas, so 2 draw calls for all of them.
- **Interiors** (`src/game/interiors/rooms.js`): one original room per kind, built at start-up (compiled in the warm-up, so nothing loads or hitches on entry), placed past the map's east edge (x ≈ 600). Corner shop: aisles of packets, chillers, a freezer chest, the counter with the till and the gantry behind, a newspaper rack. Chippy: the red counter with a lit hot cabinet, fryer range and hood, a menu board, a bench, a drinks fridge, stools at a ledge. Pub: the bar with pumps, a mirror and bottles, bar stools, a fire, banquettes, tables, a pool table, a dartboard, a carpet. The building's name goes on a sign inside. Someone behind each counter (Raj, Bev, Mick); `F` at the counter buys something (chips and curry sauce, a can of pop, a pint of lemonade…).
- **How it works** (`src/game/interiors/Interiors.js`): inside, the player and camera use the room's own collision (walls, counters, tables; the camera stays under the ceiling); the street is hidden from the renderer but keeps running (cars, the ball, other players); the sun is turned off and the sky fill turned warm, with the room's lamps baked into its vertex colours, so no lights are added and nothing recompiles. Grass/tree streaming, the minimap and the position readout stay on the door. Lano waits by the door if he was with you. Map travel takes you straight out.
- **Jobs** (`src/game/jobs`): at a corner shop's counter you can ask for work as well as buy things. Raj's are a paper round (pedal bikes only) and washing cars (on foot, all four sides); Bev's at the chippy is leaflets (on foot). More can be listed in `Jobs.js`.
- **Online:** a new `in` message tells the lobby which building you're in; the server checks inside positions are in the rooms zone and that you come out near where you went in (else puts you back at that door), and refuses it during a lobby game that holds you in place. Others see you only if they're in the same building; from the street your name hangs by the door, "(inside)".
- **Tests:** `npm test` (lobby rules for `in`), `tools/perf/shoptest.mjs` (real key presses in headless Chrome: a door of each kind, in, walk, buy, camera stays in the room, out by the same door, a shut unit stays shut).
- **Not built yet:** Blender models for the exteriors; NPC customers; sitting on the pub seats; playing pool or darts.

- **Stocked shelves (December 2026):** each shelf, fridge and counter has its own things to buy (`src/game/interiors/stock.js`, menu in `ShopMenu.js`). Drinks add extra stamina. Food heals by each item's own `health` (`Player.eat`). Alcohol, tobacco and vapes have no effect yet.

The original plan follows.

**Goal:** walk into the shop parade units and the pub; their outsides read as real shopfronts.

- **Exteriors:** shopfront frames, stall risers, signage boards (only lettering that's legible in references), canopies, roller shutters, door recesses, hanging pub sign, picnic benches; built as models where players see them up close (same pipeline as the park models, [`models.md`](models.md)).
- **Interiors:** one small hand-built interior per building type (corner shop, takeaway, pub bar), entered through the real door: `F` at the door, a short fade, the interior loads as its own small scene and the street keeps running (online positions keep updating). Counters, shelves, a bar, seating, an NPC behind the counter.
- **Online:** players inside a building are shown as "inside" to others; the server tracks which space each player is in.
- **Risks:** draw calls and memory for interiors (load on demand, unload on exit); reference photos for interiors don't exist, so they are generic and original.

### Phase 5b — Vehicles: driving and taking cars  *(BUILT — single-player and online, without Rough play)*

**Status (December 2026):** all 574 parked cars and 79 vans on the estate can be taken. Walk up to one and press `F`: a 1.3 s "jiggle the door" (about one in three set the alarm off), then you're in. `W`/`S` accelerate / brake then reverse, `A`/`D` steer, `Space` handbrake, `X` horn, `R` back onto the nearest road, `F` get out (below about 15 mph; the car rolls on without you). Speedo in mph. The camera pulls back, swings in behind the car and widens a little with speed.

- **Physics** (`src/game/vehicleSim.js`, Node-tested): a two-axle tyre model (slip angles, weight transfer, friction circle) tuned for arcade fun: 0–60 in about 5 s, turn-in in under a quarter of a second, "smart" steering so full lock on a keyboard gives the most grip rather than a plough. A stability assist stops ordinary cornering spinning the car; a handbrake flick switches on "drift mode" for a moment, where the throttle keeps the tail out and a drift-angle limiter holds the slide at about 50° (less if you countersteer), so flick + `W` + steer carries ~17 m/s round a 90° junction. Less grip and more drag on grass; a 3-circle body against the collision grid in sub-steps (can't tunnel through a fence at top speed, even at 20 fps); hits bounce and turn the car, scraping along a wall swings it parallel. Cars can't climb onto raised platforms (terrace, café floor, skate ramps). Top speed about 80 mph for cars, 65 for vans.
- **Feel and feedback** (playtest, December 2026: the first version was a slow boat with no feedback and nothing to do). Now: skid marks (black on tarmac, brown ruts on grass; a 2,400-quad ring buffer), tyre smoke / grass dust, sparks on hits and wall scrapes, brake and reversing lights (`src/game/carFx.js`, all precompiled at warm-up); parked cars you hit get shoved (they wake up as loose, still-locked cars, with momentum swapped, vans heavier); wheelie bins go flying and lie where they land (the 30 most recent; local only); the park's mounds launch you at speed (landing thump, dust, camera shake); drift points count up under the speedo and bank when the slide ends ("Drift 1,240 · new best!", best kept in localStorage; crashing loses it), plus "Air 0.8 s" pop-ups. In a car the camera looks partly along a slide and ignores lamp posts and thin trunks flashing past.
- **Rendering:** a taken car's parked instance is hidden and it's redrawn as count-1 InstancedMeshes sharing the parked cars' geometry and materials, so no new shaders compile mid-game; wheels spin and steer, the body dips under braking and rolls in corners.
- **After you get out:** the car stays where you left it, solid (people and the ball bump into it), unlocked (get straight back in). With nobody within 30 m for 2 minutes it goes back to its parking spot.
- **Online** (deviation from the plan below, for the free-tier budget): the driver's own game simulates the car and sends it as their position (`st` with `m:'car', v:<car id>`, speed-checked at 40 m/s by the server); others draw it interpolated like a player. The server locks each car to one driver (a second gets `carx`), and remembers where cars were left (`car` messages; late joiners get them in `welcome`). Cars push the ball for everyone. Not built: *Rough play* swap, damage.
- **Bikes** (`src/game/bikes`, issue #44): push bikes, Sur-Ron and Talaria electric dirt bikes, delivery mopeds and motorbikes, parked outside the shops, chippies and pubs (anchored to their doors) and at the skate pad: `location.config.json` → `bikes`. Petrol ones are hot-wired; motor ones wheelie (shared online). One-off vehicles of the same system, so online sharing, traffic and crashes come with it; the rider's hands and feet are reached to the bars and pedals on any character. They ride up ramps, hop, and throw you off in a hard crash. Tests: `src/game/bikes.test.mjs`, `tools/perf/biketest.mjs`, and a step in `online.mjs`.
- **Tests:** `npm test` (physics + lobby rules), `tools/perf/cartest.mjs` (real key presses in headless Chrome: break in, drive, steer, crash into a house, back on the road, get out, get back in).

The original plan follows.


**Goal:** drive the parked cars on the estate, and take one that someone else is in (a fictional game rule, cartoony, no injury).

**Main work:**
- Vehicle definition data (`vehicles.json`: model, seats, top speed, acceleration, turning radius, collision box).
- Simple arcade physics: oriented box vs collision segments/circles, speed-dependent steering, handbrake; heights from `heightAt`; vehicles can't climb fences.
- **Enter/exit:** walk up to a door, `F` to get in when free; `F` to get out, placed at the nearest free spot (reuse `findFreeSpot`).
- **Controls while driving:** `W`/`S` accelerate/brake-reverse, `A`/`D` steer, `Space` handbrake, `F` get out, camera pulls back.
- **Players vs vehicles:** vehicles push players aside at low speed; no injury in the first version (the player is nudged out of the way).
- **Availability/ownership:** vehicles spawn at fixed spots and are *free* when empty; the server locks the driver seat to one player; an empty vehicle respawns at its spot after 2 minutes idle.
- **Taking ("stealing") a car (fictional rule):** any parked car on the estate can be entered with `F` after a short cartoon "jiggle the door" animation. In lobbies with *Rough play* turned on, pressing `F` at an occupied vehicle starts a 2-second cartoon "swap" (both players see it); the driver is popped out safely beside it. With *Rough play* off (default), occupied vehicles can't be taken. This is purely an in-game rule.
- **Online sync:** the server simulates vehicles (same as the ball), the driver's client predicts its own vehicle and sends inputs; others interpolate.

**Risks:** vehicle physics on the narrow footpaths; collisions with the tiled world; network smoothing at speed.

**Acceptance criteria:** two players see the same vehicle positions; entering an occupied vehicle is refused (or swaps with *Rough play* on); vehicles can't pass fences or buildings; exiting never places a player inside scenery.

### Phase 6 — Inventory and items  *(LATER)*

**Goal:** a simple inventory with pick-up/drop items (footballs, frisbees, a kite, cones for making goals, a speaker…).

**Main work:**
- `items.json`: `{ id, name, icon, model, stackable, maxStack, use }`.
- World items: `{ uid, itemId, x, y, z }`, server-owned; pickup with `F` within 1.5 m; drop with `X`; hotbar `1`–`5`, inventory panel `Tab`.
- Server validates pickup distance and ownership; item transfers are server events.
- **Persistence:** first version **resets items when the lobby ends** (explicit choice). Later: optional save of each player's inventory per nickname (simple JSON/SQLite on the server).

**Acceptance criteria:** two players can't pick up the same item; dropped items appear for everyone; inventories reset when the lobby is closed (until persistence is added).

### Phase 7 — Combat with one gun  *(LATER, opt-in per lobby)*

Your answer: GTA-style, with only **one gun**. It will be one original, cartoony, fictional weapon (bright, toy-like design, comic hit effects), not a real-world gun. Players knocked down get back up at a respawn point; no gore, never aimed at NPCs like Lano; off by default and switched on per lobby.

- **Equip/use:** item in the hotbar; left click / `F` to throw/fire; ammo refills at a tap or bucket.
- **Cooldown:** per item (e.g. 0.6 s), enforced by the server.
- **Hit detection:** server-side sphere sweep against player capsules using positions rewound by the shooter's latency (≤150 ms).
- **Effect:** "soaked" meter; when full, a splash animation and respawn at the park gate after 5 s. No gore, no injury effects.
- **Safety boundaries:** off by default; lobby host toggles *Water fight*; safe zones (pavilion terrace, playgrounds) where nothing can be thrown; never targets NPCs like Lano.

**Acceptance criteria:** hits agree on all screens; cooldowns can't be bypassed by a modified client; turning the toggle off disables all throwing immediately.

### Phase 8 — Story Mode  *(STARTED: the first mission is in)*

Done (December 2026, issue #41): Story Mode on the menu, a mode layer (`src/game/story/Story.js`) that only runs in Story Mode, and the first mission, **Ball on the Roof**: talk to Lano, climb the pavilion's drainpipe (a grip mini-game), grab his ball off the roof without being seen, and take it back. Witnesses (passers-by and Barry the keeper) ring the PCSOs, who chase you round the park's fences. Progress and best times are saved in localStorage. The missions are written in code for now, not `missions/*.json`. Still to come: more missions and co-op.


- Data-driven missions (`missions/*.json`): triggers (enter area, talk to NPC, collect item, win Once Bounce), objectives, dialogue lines, rewards.
- A **mode layer** on top of the same world: Story Mode loads mission state and NPC scripts; Free Roam and Online never load it, so they're unaffected.
- Original characters (Lano and new locals), original storylines set around the park and streets.
- Start single-player; co-op missions later by running the mission state on the server.

**Acceptance criteria:** the first mission can be started from the menu, completed and replayed, and Free Roam/Online are byte-for-byte unchanged when Story Mode isn't selected.

---

## 5. Build now vs later

| Now (in order) | Later |
|---|---|
| Phase 1 — foundation ✅ | Phase 6 — inventory & items (equipped items already persist) |
| Phase 3 — online lobbies ✅ (deploy pending) | Phase 7 — one-gun combat (opt-in) |
| Phase 4 — shared-state correctness (partly) | Phase 8 — Story Mode |
| Phase 5a — shops and pubs (interiors, exteriors) | Phase 2 — headless split (only if the server ever simulates) |
| Phase 5b — driving and taking cars ✅ (Rough play swap not yet) | |

---

## 6. Performance measurements (Phase 1)

Same machine, same build of the map, old and new builds run alternately with 45 s cool-down pauses, so heat affects both equally.

- **Machine:** Apple M4 MacBook Air (fanless), Chrome 159 headless with the real GPU (ANGLE on Metal).
- **Window:** 1440×900 at 2× display scaling.
- **Scenes:** four fixed views (spawn by the pavilion apron, park centre looking west, skate area, Barnes Road) plus a 10 s walking route.
- **Runs:** High, two runs each with the normal 60 Hz frame cap and two uncapped; Medium and Low, one capped run each. Figures are mean fps over the five scenes, with the 95th-percentile frame time in brackets.

| Quality | Before | After | Change |
|---|---|---|---|
| High (capped at 60 Hz) | 16.0 fps (p95 about 78 ms) | 16.6 fps (p95 about 72 ms) | +4%, fewer slow frames |
| High (uncapped) | 17.0 fps (p95 80–112 ms) | 16.1 fps (p95 67–79 ms) | No clear gain in average; worst frames much shorter |
| Medium | 31.2 fps | 38.2 fps | +22% |
| Low | 48.3 fps | 60.0 fps (at the 60 Hz cap) | at least +24% |

On High this machine is limited by per-pixel work at 2520×1575 render size: switching geometry such as grass, trees or tiling on and off at one view changed the frame time by only 1–3 ms out of about 70. The only things that would make High much faster are lower render resolution, half-resolution ambient occlusion or less MSAA, and those cost image quality, so they weren't changed.

### Performance pass 2: stutter (December 2026)

Measured with `tools/perf` (see its README): Chrome 159 headless with the real GPU on the same M4 MacBook Air, 1440×900 at 2× scaling, frame rate uncapped. The before and after builds were made from the same tree (including the new textured park models) and run interleaved in ABBA order with 45 s cool-downs, two runs each. Average fps is over four fixed views; "walk" is a 15 s run through the park.

| | Before | After |
|---|---|---|
| **First visit to an area** (worst frame, High) | 157–209 ms freeze at spawn, park centre and Barnes Rd | ≤ 44 ms everywhere (no freeze) |
| First visit (worst frame, Medium) | 36–74 ms | ≤ 19 ms |
| Walk, High: worst frame / frames over 50 ms / long tasks | 166 ms / 42 / 42 | 81 ms / 24 / 24 |
| Walk, High: 1%-low fps | 9.9 | 12.5 |
| Walk, Medium: worst frame / 1%-low fps | 84 ms / 32.7 | 28 ms / 41.8 |
| Standing views, average fps (High / Medium / Low) | 27.5 / 80.3 / 158 | 28.2 / 83.9 / 162 |
| Time to the menu | 1.90–1.96 s | 1.78–1.87 s |

What changed:

- **Shaders and uploads at load** (`Graphics.warmUp`). The old `renderer.compile()` built every shader for the screen, but the scene renders into the post-processing buffer, so none of them were used and each area compiled its shaders (and the shadow depth shaders) the first time you saw it. Now everything is compiled for the right target and drawn once, hidden, behind the loading screen. Side effect: all geometry and textures are on the GPU from the start, rather than as you explore.
- **Shadow cache** (`src/core/ShadowCache.js`). The shadow map is drawn once per frame. Before, N8AO's transparency pass redrew it twice more on Medium and High. While the sun's shadow camera stands still, the static casters come from a cached copy and only moving ones (characters, ball, gates) are redrawn. The image is pixel-identical (`tools/perf/shadowtest.mjs`). Moving objects are detected automatically. `?shadowcache=0` turns it off.
- **Grass rebuilds** (`grass.js`). The per-cell ground lookups are cached in a ring buffer, so a rebuild after walking 5 m only samples the new cells. Spikes over 8 ms went from about 15 to 1 per 15 s walk on High.

Not changed: on High, N8AO ambient occlusion is about half the frame (≈ 25 of 52 ms), and the shadow map about a fifth. Making High much faster needs half-resolution AO or a lower render scale, which are visible trade-offs. N8AO's transparency mode stays on: turning it off speckles the bus-shelter glass with AO from the grass behind it. Differences of 2–5% in standing-view averages are within the run-to-run noise. GPU memory wasn't measurable in this setup.

### Performance and visuals pass 3 (December 2026)

Measured with `tools/perf/run.sh` (results in `tools/perf/results/20261214-1655`), on the same machine and setup as pass 2: 1440×900 at 2× scaling, frame rate uncapped, ABBA order, two runs each. The "before" build is the tree as it stood before this pass; the "after" build adds only this pass's files. Dynamic resolution is off in both (`explorer.drs=0`), so they render at the same resolution. **Caveat:** other sessions were using the machine heavily during the A/B (load averages 140–466), so absolute numbers are well below pass 2's. Compare before and after only within this table.

| | Before | After |
|---|---|---|
| High, standing views: average fps / 1%-low / p95 frame | 12.5 / 7.3 / 100 ms | 16.8 / 8.6 / 85 ms |
| High, walk: average fps / 1%-low / p95 frame / worst frame | 12.9 / 5.6 / 142 ms / 191 ms | 19.4 / 7.6 / 84 ms / 137 ms |
| High, walk: frames over 50 ms | 178 | 153 |
| High, first visit to an area: worst frame (quiet machine, 2 runs each) | 53–67 ms | 44–56 ms |
| Medium, standing / walk average fps | 31.2 / 27.1 | 32.5 / 28.8 |
| Low, standing / walk average fps | 103.5 / 96.5 | 103.1 / 95.6 |
| Draw calls, park view (High / Low) | 839 / 795 | 720 / 661 |
| Triangles drawn, park view (High) | 1.19 M | 0.98 M |
| Geometries / JS heap (High) | 2018 / 248 MB | 2018 / 232 MB |

Medium's bad-frame numbers came out worse in the "after" runs (standing 1%-low 16.4 → 12.1 fps, worst arrival frame 130 → 319 ms), while its averages and frames over 50 ms improved. With the contention this is probably noise, but it hasn't been confirmed. Low is within the noise. The GPU and CPU shares couldn't be separated (timer queries don't work on ANGLE/Metal), so `tools/perf/ablate.mjs` toggles one feature at a time in adjacent frame pairs instead. On the old High at the park view, half-resolution AO was 35–59% faster and render scale 1.25 about 50% faster; MSAA, the shadow redraw, grass and bloom were within the noise.

What changed:

- **Half-resolution AO on High** (`Graphics.js`). N8AO's own depth-aware upsampling, with transparency mode still on. This was the largest single cost found by ablation, and the change is hard to see at 2× scaling.
- **Dynamic resolution** (`src/core/frameGovernor.js`, with tests). Uses 1.5 s median frame windows. It lowers the render scale quickly when frames are slow and raises it only after four good windows. A scale that failed is held off for 20 s, doubling each time up to 160 s, so it doesn't oscillate. It never goes below 0.72× on High, 0.8× on Medium or 0.75× on Low, and never above the user's chosen level. It makes at most one automatic level drop, and none if the user picked the level. It replaces the old "40 fps for 25 s" rule. `?drs=0` turns it off; the perf overlay shows the current scale.
- **Distance culling repaired** (`chunking.js`). Merged tiles lost their `drawDistance` when copied, so the culler never hid them. Fine detail parts (bin wheels, car and fence trim) now also stop drawing sooner: wheelie-bin wheels drawn at the park view went from 359 k to 38 k triangles, fence posts from 352 k to 99 k.
- **Atmosphere** (`Atmosphere.js`, `heightFog.js`). Late-afternoon sun (31° up). The fog thins with height and picks up sun colour toward the sun, done as a fog shader-chunk override with no new uniforms or shader variants. The horizon has a haze band. Sky fill is lower and the sun brighter, so lit and shaded areas read apart. The shadow camera's depth range is fitted to 150–450 m, so the depth bias is about 6 cm rather than 15 cm.
- **Grade** (`CinematicGrade.js`). One effect before tone mapping: gentle contrast in log space, a cool-shadow and warm-highlight split, and limited vibrance. It replaces the old hue/saturation and brightness/contrast passes. ACES and the vignette come after it.
- **Camera** (`FollowCamera.js`). On foot the camera frames from over the shoulder; the offset narrows on portrait screens, and the camera centres when it's against a wall or in a vehicle. Framing leads slightly in the direction of travel, and the FOV widens slightly when sprinting. The title menu shows a slow orbit. The locked Once Bounce view is unchanged.

Trade-offs: half-resolution AO softens contact darkening slightly on High. Dynamic resolution can lower High to 0.72× when the GPU is busy, and `?drs=0` keeps full resolution. Lit to shaded grass is about 2.2:1. A clear sky would be nearer 5–6:1, but shade that dark reads badly after ACES, so it was left there.

Not measured: GPU memory, real phones (only a 390×844 touch emulation was checked, on Low), and a quiet-machine A/B of the whole table.

Next opportunities: frustum-cull tree instances per tile (`vegetation.js`); the grass mesh has `frustumCulled = false`; look into Medium's arrival frames; rerun the full A/B on a quiet machine.

### Performance pass 4: High at 60 fps on the M4 Air (December 2026)

Goal: High holds 60 fps in a real browser window on a fanless M4 MacBook Air (Chrome 159, Retina at 2×, vsync on, dynamic resolution on as shipped). Measured with `tools/perf/realtest.mjs` in ABBA order. Each run first waits for the GPU to be idle (`ioreg` utilisation under 10%), with 45 s pauses between runs. "Before" is the tree as it stood before this pass; "after" adds only this pass's files. On time means frames shown on the next refresh (under 18 ms).

| High, as shipped | Before: fps (on time) | After: fps (on time) |
|---|---|---|
| Window 1470×687, park / spawn / street / skate | 46.8 / 53.7 / 55.0 / 48.7 (2–41%) | 60 / 60 / 60 / 60 (92–99%) |
| Window 1470×687, 30 s walk | 46.9 (2%) | 60 (91%) |
| Window: render scale held | 1.75 | 1.75 |
| Fullscreen 1470×863, park / spawn / street / skate | 44.3 / 51.4 / 52.4 / 46.2 (0–22%) | 59.9 / 60 / 60 / 60 (93–99%) |
| Fullscreen, 30 s walk | 45.3 (0.5%) | 59.4 (86%) |
| Fullscreen: render scale | 1.75 → 1.625 | 1.75 → 1.5 during the walk |

The old governor aimed for 50 fps, so before this pass High stayed at full resolution and ran at 44–55 fps. Fixed-scale measurements came from headless Chrome at 1440×900, 2× and 2520×1575 px, park view, on a quiet machine:
- whole frame: 42–46 ms before, ~37 ms after the AO, MSAA and bloom fixes;
- floor at a tiny render scale: 12.7 ms before, ~8 ms after the tile change;
- main thread: 11–16 ms before, 4–5 ms after.

Fenced pass timing showed the scene render was ~28 ms with 4× MSAA and ~20 ms without it. Hiding one category at a time saved about 8 ms for the ground, 7 ms for trees, 8 ms for buildings and 7 ms for props, fences and cars.

What changed:

- **No MSAA on High; SMAA instead** (`Graphics.js`). 4× MSAA cost 7–9 ms at 2520×1575 and never smoothed the alpha-tested edges (foliage, fences) anyway. The post-processing output buffer had also inherited the MSAA samples; it doesn't now.
- **Sharpen when the resolution drops** (`Sharpen.js`). Contrast-adaptive, applied in the same pass as the grade, and only below full resolution. Strength follows the stretch factor.
- **Dynamic resolution aims for 60 fps** (`frameGovernor.js`, 9 tests). "Slow" is the trimmed mean over 17.3 ms (under ~57.5 fps). The old gap between "slow" (18 ms) and "good" (17.3 ms) let 55–57 fps sit unjudged; a test now covers it. High can go down to 0.6 of 1.75 (about 1× CSS px). Scales that proved too slow are held off for 30 s, doubling to 8 minutes.
- **Shadow map restored in patches** (`ShadowCache.js`). The cached static map used to be copied back in full every frame: 4096², about 128 MB of traffic, up to 1.6 ms. Now only the rectangles the moving casters covered last frame are copied back. Skinned characters use their bones' extent plus 0.6 m; instanced crowds use one sphere per instance. It falls back to a full copy over half the map or without usable bounds. It was checked texel for texel against a full redraw on 59 frames of walking. A negative control (no restore) failed on all 59, so the check can catch a missed patch.
- **Shadow box with 4 m hysteresis** (`Atmosphere.js`). Snapped to texels, so the static cache survives walking.
- **AO without its transparency search** (`Graphics.js`, `props.js`). N8AO walked the whole scene every frame to auto-detect transparency, then rendered the scene twice more. Glass now writes depth, so this is off.
- **Bloom bright-pass at half resolution.**
- **Fewer draw calls** (`chunking.js`, `World.js`). 192 m tiles, and 384 m for roads and paths: 647 → 356 draws in the park view's main pass. `?cell=` overrides the tile size for A/B tests.
- **Ground holes in the mesh** (`ground.js`). Holes under mounds and dips are cut into the geometry rather than discarded in the shader, so Apple's hidden-surface removal works on the ground. The shader path remains as a fallback for overlapping holes. This one wasn't timed on its own (contention).

Real-window paired ablation (fullscreen, scale 1.75, DRS off; each variant against the frames just before and after it) of what remains:

| Change | Δ ms |
|---|---|
| AO off | −4.6 |
| Anisotropy 8 → 2 | −1.6 |
| Shadow map 4096 → 2048 | −1.6 |
| Bloom off | −1.2 |
| AO 'Performance' mode | −1.0 |
| Anisotropy 8 → 4 | −0.6 |

None was needed, so High keeps all of them.

Trade-offs:
- SMAA shimmers slightly more than MSAA on thin distant rails and gates.
- In fullscreen High trims to 1.5–1.625× on the busiest views, with the sharpen covering most of the softness.
- A hot machine steps down further. The Air throttles after a few minutes of full GPU load.

Not measured:
- GPU memory.
- Battery power (all runs on AC).
- External displays at 1×.
- Machines other than this M4 Air.
- Long sessions beyond ~2 minutes per run, so the effect of throttling on the settled scale is only partly seen.

How to rerun: `node tools/perf/realtest.mjs high <url> 30` (window), or `FULL=1 node tools/perf/realtest.mjs high <url> 30` (fullscreen; it warns if macOS ignored the request). Check `ioreg -r -d 1 -c IOAccelerator | grep -oE '"Device Utilization %"=[0-9]+'` is near 0 first: other browser tabs and probes were found holding the GPU at 70–100%.

### Performance and realism pass 5: smoothness and the look (December 2026)

Goal: High should feel smooth on the M4 Air (no hitches, not just a good average) and look closer to a modern game. This pass includes pass 4 (above, which was never merged on its own), plus the shadow-cache fixes from the perf thread in main.

Real window, High as shipped (dynamic resolution on, vsync), Chrome 159 on the M4 Air at 2×, run on a quiet GPU (`ioreg` under 10%). Order: candidate, then base, 45 s apart, run twice. Base is main's working tree before pass 4. `vsync` is the share of frames on consecutive refreshes, from rAF timestamps (`tools/perf/realtest.mjs`).

| Window 1470×687 | Base: fps | After: fps | After: vsync | Base → after: worst frame on the walk |
|---|---|---|---|---|
| park / spawn / street / skate, run 1 | 43.4 / 50.0 / 51.0 / 44.6 | 60 / 60 / 60 / 60 | 92–93% | — |
| 30 s walk, run 1 | 46.1 | 59.7 | 91.5% | 99 → 25 ms |
| park / spawn / street / skate, run 2 | 45.9 / 52.5 / 52.9 / 45.0 | 60 / 60 / 60 / 59.3 | 90–94% | — |
| 30 s walk, run 2 | 45.7 | 58.2 | 89.9% | 134 → 27 ms |

Against main as merged (65bff96: pass 3, 4× MSAA on High and the shadow-cache fix) in the same window, same order: park / spawn / street / skate went from 48.3 / 55.4 / 51.6 / 50.3 fps to 60 / 60 / 60 / 60, and the walk from 49.7 fps (worst frame 128.5 ms) to 59.7 fps (worst 26.5 ms). The render scale stayed at the full 1.75 throughout.

The render scale settled at 1.375–1.75. macOS refused fullscreen in every attempt; at 1200×643 the result was 60 fps in every view and 59.5 on the walk (base: 46–55). Headless, the 30 s walk had 0 frames over 40 ms (`tools/perf/hitch.mjs`). First visits to seven areas: worst frame 18–27 ms (base 26–32), none over 100 ms.

What changed:

- **Dynamic resolution no longer resizes the canvas** (`Graphics.js` resize / applyRenderScale). Each governor step called `setPixelRatio` and the browser reallocated the WebGL drawing buffer: 20–93 ms, a visible hitch every few seconds while walking (found with `hitch.mjs`). Now the canvas stays at the level's full size and only the post-processing targets follow the scale. The last pass upscales as it draws. A scale change costs 0.2–0.3 ms. Code that needs the scene's pixel size reads `graphics.renderScale()` or `renderer.drawHeight`, not `getPixelRatio()`.
- **Shadow cache actually caches** (`ShadowCache.js`; the instance part was found here and in the perf thread at the same time). Animated instanced meshes, such as the crows' instance matrices rewritten every frame, counted as a change to the static set, and post-processing passes invalidated the cache. Together these rebuilt the 4096² map every frame. Now animated instances count as moving casters, and only renders that draw the sun's map can invalidate it. Cache reuse when standing still went from 0 to 100% of frames. Checked texel for texel against a normal redraw (`shadowtest.mjs`): 12 of 12 frames identical.
- **Cheaper AO** (`Graphics.js`). N8AO's depth mip atlas is off (−2 ms) and High uses 12 samples instead of 16 (−1.8 ms). Paired ablation in a real window; screenshots looked identical.
- **Shader compile and upload off the critical path** (`Graphics.warmUp`). The scene and post-processing programs compile in parallel (`compileAsync` with KHR_parallel_shader_compile), and meshes the first frame didn't draw upload in small batches over the next frames. Blocking warm-up went from 1.2–2.8 s to ~0.86 s.
- **Anti-aliasing for cut-outs without MSAA** (`src/core/alphaCoverage.js`). With SMAA in place of 4× MSAA, alpha-to-coverage was gone: distant fences broke into dashes, goal nets went moiré and gate railings striped. Wire fences, nets and railings now fade from a crisp cut-out to blended mip coverage at distance, sampled from the conservative (worst-axis) mip so panels seen edge-on don't stripe. Leaves keep their coverage as they minify. The park gates' 2 cm bar boxes are now a textured panel (`landmarks.js` barPanel), because sub-pixel geometry is something SMAA can't fix. Motion shimmer in the fence band (`cutouts.mjs` plus `shimmer.py`; lower is steadier):

  | Render scale | 4× MSAA | SMAA, plain cut-out | SMAA + alphaCoverage |
  |---|---|---|---|
  | 1.25 | 3.70 | 3.82 | 3.33 |
  | 1.75 | 3.35 | 3.76 | 3.14 |

  Still open: the youth shelter's bar sides (a Blender model with real bars) moiré at distance.
- **The look.**
  - Tone mapping is Khronos PBR Neutral rather than ACES, so the sky stays blue instead of clipping to white and colours keep their hue.
  - The grade has more contrast (0.14 → 0.28) and less vibrance (0.16 → 0.08).
  - A clearer late-afternoon sky: turbidity 2.4, rayleigh 2.2, fewer clouds, sky exposure 0.5. The fog is lighter and bluer.
  - Lighting: sun 4.0, hemisphere fill 0.08, environment 0.22. Lit-to-shade contrast is close to a real sunny afternoon.
  - Turf: a shared tint (`palette.js` TURF_TINT) and a large-scale variation (worn and lush patches) used by both the ground and the grass blades, so the two match; softer mowing stripes.
  - Trees vary more in tint from one to the next.
- **Interior-mapped windows** (`buildingShader.js`). Glass is dark and glossy, with a parallax room traced behind each pane: floor, ceiling light, back wall with door and furniture, side cupboards. About 12% of rooms are lit. Curtains, blinds and net curtains hide or soften the room. Reflections fade near the horizon, where neighbouring houses would block the sky. All this is in the façade shader, with no extra geometry or draws.

How to rerun: `node tools/perf/realtest.mjs high <url> 25` (check `ioreg` first: orphaned game tabs in other sessions' browsers held the GPU at 85% during this pass), `node tools/perf/hitch.mjs <url> 30`, `node tools/perf/cutouts.mjs <url> <dir>` then `python3 tools/perf/shimmer.py <dir>`.

### Performance pass 6: 60 fps on High in long sessions (December 2026)

Goal: High holds 60 fps the way a player plays it, not only in a short test on a cool machine: running through the park, in a shower, driving, for several minutes, on the fanless M4 MacBook Air (Chrome 159, fullscreen 1470×863 at 2×, vsync, dynamic resolution on).

What earlier passes didn't see:
- **Heat.** Pinned at High's full 1.75×, a frame costs ~16 ms on a cool Air (after this pass), but the GPU throttles after about two minutes: 58.5 → 59.4 → 56.7 → 47 → 41.5 fps over the first 2.5 minutes, ~43 fps in the shower after that (`DRS=0 FULL=1 node tools/perf/realplay.mjs high <url> 150`). realtest.mjs runs ~1.5 minutes, so it only ever measured a cool machine. In long play the frame rate held at 60 because dynamic resolution traded resolution for it: on main High settled at 1.16–1.44× (as low as 1.05×), i.e. about half of High's pixels.
- **Rain.** Automated browsers get dry weather (`navigator.webdriver`), so no benchmark had run in rain. Measured now: rain streaks, splashes and wet ground cost ~0 ms (ablate.mjs `RAIN=1`).
- **Stray game tabs.** Three forgotten game tabs from other sessions' tests, in the shared headless browser on port 9482, held the GPU at 88% when this pass started. Anyone playing then got roughly half the frame rate. They were closed.

Long-session A/B, realplay.mjs, 90 s per section, ABBA (candidate, main, main, candidate), 75 s pauses. Each cell is the average render scale the governor held for 60 fps (the frame rate itself was 59.0–59.9 for both builds, refreshes missed 0.3–1.8%):

| Section | main | This pass |
|---|---|---|
| Running, dry | 1.44 / 1.44 | 1.65 / 1.61 |
| Running, full shower | 1.17 / 1.16 | 1.61 / 1.24 |
| Driving in the shower | 1.35 / 1.36 | 1.58 / 1.44 |

Averaged over both runs: 1.63 vs 1.44 dry, 1.43 vs 1.17 in rain, 1.51 vs 1.36 driving. That is 11–22% more resolution per axis in the same heat, or 24–49% more pixels. A final run with the view-jump hold (below): 1.65 / 1.30 / 1.45.

Cool-machine costs (headless 2520×1575, paired ablation and `tools/perf/abpair.mjs`):
- **Ground shader** (`ground.js`): it read ten textures per pixel, including the woodland-floor and paving colour and normal maps on lawns, where their weight is ~5% (SURFACE.park etc.) or 0. Those layers are now sampled only above a 6% weight, fading in to 14%, and stand in at their average colour and a flat normal below that. Park view −18%, street −7%, skate area −4% of the frame. The only visible change is the 5% leaf-litter detail in lawns: about 1% less fine detail (edge energy). (`textureGrad` was tried first and dropped: on ANGLE/Metal it loses anisotropic filtering and blurs the lawns.)
- **AO upsample** (`aoUpsample.js`): N8AO's half-res → full-res compositor did ~28 texture reads per pixel (a 9-read normal and a 3×3 bilateral). It now uses a 4-read normal and a 2×2 joint-bilateral (bilinear) upsample with the same weights: −0.5 ms, no visible change in side-by-side crops. A unit test checks the patch still applies to the installed N8AO. `?aoupsample=0` turns it off.
- **Bloom from quarter size** (`Graphics.js`): the faint, wide glow's blur chain starts at quarter size, with intensity 0.11 → 0.10 to keep the same brightness (within a level of 255): −0.5 ms. `?bloomq=0` turns it off.
- **Governor hold on view jumps** (`frameGovernor.js` `hold()`, `Graphics.render`): when the camera jumps more than 20 m in a frame (map travel, doors, games), the next two 1.5 s windows aren't judged. The streaming and shadow redraw after a jump stepped the scale down two or three times, then the backoff kept those scales out for minutes. Two new tests.

Measured but not changed: SMAA Medium (−0.2 ms, weaker on long edges), sky drawn after the opaque pass (−0.1 ms), anisotropy 8 → 4 (−0.9 ms, blurrier ground at grazing angles), AO denoise or sample cuts (−0.2 to −0.7 ms, noisier). AO is still the largest single post cost (~3 ms of ~14 ms, cool).

Limits: on this Air, High at the full 1.75× stays at 60 only while the machine is cool (about two minutes). After that it settles around 1.3–1.65× depending on the scene, sharpened (Sharpen.js). Holding 1.75× indefinitely would need a frame of ~12 ms cool, about a quarter less than now, and that can't be done without visibly cutting AO, bloom or anti-aliasing. Not measured: battery power (all runs on AC), other Macs, external displays.

How to rerun: `FULL=1 node tools/perf/realplay.mjs high <url> 90` (long play, as shipped); add `DRS=0` to see the heat at full resolution, `GOVLOG=1` for the governor's decisions. `node tools/perf/abpair.mjs <urlA> <urlB>` compares two builds without heat skewing them. Check `ioreg` first, and look for stray game tabs: `curl -s localhost:9482/json/list`.

### Performance pass 7: 120 Hz screens and CPU cost per frame (December 2026)

Goal: High at 120 fps on 120 Hz screens, and on weak laptops ("potatoes"). Two walls:
- **CPU.** At 120 fps a frame has 8.3 ms. With the GPU taken out of the picture (a 320×200 render, vsync-capped so the main thread never waits on the GPU, `tools/perf/cpuprof.mjs`), the M4 Air spent ~3.3 ms of main-thread work per frame, nearly all of it three.js preparing draws. A laptop CPU 2.5–3× slower spends 8–10 ms, so it can't reach 120 whatever its GPU does.
- **The target.** Dynamic resolution always aimed for 60 fps. On a 120 Hz screen High sat at full resolution and ran at whatever it managed.

CPU, measured with `cpuprof.mjs` at 320×200, ABBA ×3 (before / after / after / before …), on a busy machine (other sessions' tests, ~80% GPU from browser tabs). Results agreed run to run within ~0.2 ms:

| | Before | After |
|---|---|---|
| Main thread busy per frame (spawn, standing then running) | 3.12 / 3.35 / 3.33 ms | 2.78 / 2.88 / 2.75 ms (−14%) |
| Shader-program lookups per frame (`getProgram`) | ~38 | 4 |
| Main-pass draws at the spawn | 340 | 327 |

What changed:

- **Transparent double-sided materials drawn once** (`Graphics.singlePass`). three.js draws a transparent `DoubleSide` material twice, back faces then front faces, and marks it for recompilation before each half. So every frame it looked the program up again twice per mesh: ~30 lookups for the wire fences, railings and glass, plus twice their draws. These are thin panels, so each pixel only ever shows one side, and `forceSinglePass` draws the same image. A sweep every 30 frames catches materials added later (characters' glasses, faded characters).
- **Shadow cache: only the moving casters are walked** (`ShadowCache.js`). The moving-caster pass handed three.js the whole scene (~1,600 objects) to find the dozen that move, after switching `castShadow` off on ~570 static ones and back on again. It now draws from a stand-in root holding only the moving casters. The per-object tracking moved from a WeakMap to a property on the object (the lookup was most of the walk). Skinned and instanced casters get their own depth materials, so the shared one doesn't switch programs between skinned, instanced and plain casters. `shadowtest.mjs`: 0 pixels differ from a full redraw.
- **World matrices only where they can change** (`Graphics.updateVisibleMatrices`, `World.js`). three.js walked all ~1,600 objects every frame: the ~1,000 in the static world, and ~400 hidden ones (off-duty PCSOs and keeper, the shop and pub interiors, night-only props), which recomputed their matrices anyway. The world group is now skipped (`matrixWorldAutoUpdate = false`, so anything added to it later must update its own matrix). Hidden subtrees are skipped too and catch up the frame they're shown.
- **Aim for the display's refresh rate** (`src/core/refreshRate.js`, 8 tests; `frameGovernor.setTarget`, 2 tests). The refresh rate is timed from animation frames while the downloads run, and raised later if 30 frames in a row come clearly faster. Dynamic resolution aims for it, up to 120 fps, so a 120 Hz screen aims for 120 and a 60 Hz one (the M4 Air) for 60 as before. Phones stay at 60 (sharpness, battery, heat). `?fps=60` / `localStorage explorer.fps` (`60`, `120`, `144`, `max`) override it. The perf overlay (`` ` ``) shows the aim and the detected Hz.
- **More resolution headroom when aiming above 75 fps** (`Graphics.setGovernorBounds`). A level may then go down to half size per axis (0.5×) before it gives up a feature. On a 1080p laptop High renders between 960×540 and 1920×1080, sharpened (`Sharpen.js`). At 60 fps nothing changed.

Not done, and why:
- **Per-pixel cost.** At 1× on the M4 the frame (~9 ms uncapped headless) barely moves with any one effect off (paired `ablate.mjs DPR=1`, noisy: other sessions' browser tests ran throughout). There, the frame is set by fixed per-frame cost, not by any one effect. A weak GPU gets to 120 through the resolution headroom above. The four remaining program lookups come from materials shared between instanced and plain meshes. Splitting them means cloning materials that other code holds references to.
- **Not measured:** a real 120 Hz screen (this Air is 60 Hz; the 120 Hz path was checked with unit tests, and in headless Chrome with the frame cap off it detected a faster rate and switched the target), a real weak laptop, and a quiet-GPU A/B of frame rates.

How to rerun: `W=320 H=200 DPR=1 TOP=0 node tools/perf/cpuprof.mjs <url> high 10` (ABBA between builds), `W=320 H=200 DPR=1 node tools/perf/sysprof.mjs <url>` for the per-system split, `THROTTLE=3` on sysprof for a weak CPU.
