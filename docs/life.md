# Ambient life: people, dogs, traffic and crows

`src/game/life/` fills the estate and the park with life that reacts to you. Everything is local to
each player's game; nothing goes over the network.

| What | Where they go | What they react to |
|---|---|---|
| **Pedestrians** | Pavements of real streets (OSM `sidewalk` tags, `roads.js sidewalks()`), footpaths through the park; they cross at junctions | Car theft or an alarm nearby: shout and run. A car about to hit them: dive aside. Hit: knocked flat, get up, have a go at you, run. Stand near and they might say hello. |
| **Dog walkers** | Same, but prefer park paths | The dog trots on a lead, sniffs when they stop, looks at you and wags when you're close, barks when there's trouble |
| **Traffic** | Real road graph (major + minor roads, one-way streets respected), driving on the left | Slows for bends, queues, gives way to the main road at junctions, pulls out round parked cars and people at the road edge, stops and honks at you standing in the lane, honks at the alarm, gets shunted when you ram it (then honks, the driver shouts, and it drives on) |
| **Crows** | Feeding patches on the park's open grass, treetops | Run at them, or a dog, a car or a horn comes close: the flock lifts off as a wave from the near side, circles cawing, then lands back on the grass or roosts in the trees. They also move about on their own now and then. |

## How it's built

- `network.js`: the OSM ways are split at junctions into a lane graph (`Network`, `laneAt`). Two graphs:
  carriageways for cars and everything walkable for people.
- `traffic.js`, `walkers.js`, `crows.js`: the AI, as plain JS with no three.js, run headless by
  `sims.test.mjs`. Each follows the `game-ai` layering: perceive → decide (a small FSM) → path (lane
  and distance along it) → steer (pure pursuit, or chasing a point) → move.
- `meshes.js`: one `InstancedMesh` per kind, sharing one vertex-animated material. Legs, arms, wings,
  heads and tails are posed in the vertex shader from a per-instance `iAnim`. Each person, dog and
  bird is a slot with its own colours.
- `Life.js` connects it all to the game. Agents spawn out of view 40–165 m from the player and are
  removed once they're well behind. Traffic reuses the parked cars' geometry and materials, so no
  new shaders. A few nearby people and cars become solid to you on foot, through dynamic collision
  circles. Sounds use the positional `sfx.at(pos)` API, with engine notes for the two nearest cars.
- Junctions: one car at a time holds a junction's box; a side-road car waits for main-road traffic.
  For gridlock nothing else untangles (merging lanes right at a junction), a car that has waited
  10 s creeps through. Out of view, stuck cars are simply respawned.
- Parked cars: if they're on your side and you need the other side to get past, you wait for whoever's
  coming (`giveWay`). A car about to touch something backs up and tries a wider line. Traffic that has got
  nowhere for 10 s is removed, unless it's waiting for somebody in the road (`heldUp`).

## Budget

Draw calls: people 1, dogs 1, leads 1, crows 1, traffic 4 (car and van, body and trim). Shadows: the
crowds are flagged `userData.shadowDynamic` so ShadowCache redraws them each frame instead of rebuilding
its static cache. Dogs cast shadows on High only, walkers on High and Medium. Crows never do.

| Quality | Walkers | Dogs | Cars | Crow flocks |
|---|---|---|---|---|
| High | 18 | 6 | 9 | 5 |
| Medium | 14 | 4 | 7 | 4 |
| Low | 9 | 3 | 5 | 3 |

The per-frame update allocates nothing. `game.life.stats.ms` shows its smoothed CPU time. To switch it
off for benchmarking or ablation, set `localStorage['explorer.life'] = '0'` and reload.

## Tests

`npm test` runs `src/game/life/network.test.mjs` and `sims.test.mjs`. They cover junction priority,
queueing without contact, edging round parked cars, shunted cars recovering, 14 cars driving the real
map for two minutes (no one stuck, no collisions), 30 walkers staying on their paths, flee, dodge and
knock-down, and crows taking off as a ripple and landing again.
