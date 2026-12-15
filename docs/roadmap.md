# Crow Wood Explorer — roadmap to a small online open-world game

Goal: turn the single-player Crow Wood Park explorer into a small **online, open-world game for you and a few friends**, keeping the cartoony style and the real Crow Wood Park setting. Story Mode and GTA-*inspired* freedom (vehicles, items, optional stylised combat) come later. All world content, characters, names, missions and visuals stay original; GTA is only a reference for the *kind* of open-world activities, nothing is copied.

The immediate priority is a **stable, playable Online Mode**. Everything below is ordered so each phase only depends on the ones before it.

---

## 1. Where the project is today

| Area | Current state |
|---|---|
| **Technology** | Static web app: Vite 8, three.js 0.187, `postprocessing` + N8AO (ambient occlusion), no framework. Builds to plain files (`npm run build` → `dist/`). Online lobby: `server/` (Node `ws` locally, Cloudflare Worker + Durable Objects for hosting). Landmark props modelled in Blender (`tools/blender/`, GLB in `public/models/`). |
| **World data** | OpenStreetMap extract (`public/data/map.osm.json`) for a ~1.1 km square centred on the park, plus hand-placed corrections and landmarks in `location.config.json`. The whole 3D world (≈2,000 buildings, roads, gardens, park kit, trees) is generated in the browser at load (≈5–10 s on an M4 MacBook). |
| **Modes** | Main menu on load: pick a mode (**Free Roam**, **Story Mode** *Coming soon*, **Online**), then a character on the character screen (3D preview, bio, five stats that change movement and football). `Esc` / **Menu** returns to the menu, `C` to the character screen. Characters can be rigged Blender models (see [`characters.md`](characters.md)). |
| **Controls** | `WASD`/arrows walk, `Shift` run, `Space` jump (next to a low fence: climb over it), mouse drag or `Q`/`E` look, wheel zoom, `F`/`Enter` kick the ball, open a gate or talk, `T` chat online, `B` Once Bounce (in a match: `F` keepy-uppy, `Space` return, `A`/`D` aim), `R` restart match / return ball, `M` map, `C` switch character, `G` graphics quality, `H` help, `` ` `` FPS readout, `Esc` menu. Touch joystick plus contextual Jump/Climb, Kick/Open/Talk, Once Bounce and Reset buttons on touch screens. |
| **Movement** | `src/player/Player.js`: kinematic character, camera-relative, walk 4.2 m/s, run 8.5 m/s, jump ≈0.75 m, sub-stepped collision so it can't tunnel; climbs fences up to 2 m (not hedges) only when there's a free landing spot. Third-person follow camera that stays out of buildings. |
| **Map boundary** | The wider streets are kept (your call). The playable area is the generated square; collision clamps you to it. Rear-garden fences now follow the real park boundary. |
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
- **Online:** a new `in` message tells the lobby which building you're in; the server checks inside positions are in the rooms zone and that you come out near where you went in (else puts you back at that door), and refuses it during a lobby game that holds you in place. Others see you only if they're in the same building; from the street your name hangs by the door, "(inside)".
- **Tests:** `npm test` (lobby rules for `in`), `tools/perf/shoptest.mjs` (real key presses in headless Chrome: a door of each kind, in, walk, buy, camera stays in the room, out by the same door, a shut unit stays shut).
- **Not built yet:** Blender models for the exteriors; NPC customers; sitting on the pub seats; playing pool or darts.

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

### Phase 8 — Story Mode  *(LATER — keep "Coming soon" until Online Mode is stable)*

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
