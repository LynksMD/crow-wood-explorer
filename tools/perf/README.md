# Performance tools

Scripts for measuring the game's frame rate, stutters and loading time in a real browser and for
checking that optimisations don't change how it looks or plays. They drive Google Chrome in
headless mode with the real GPU (ANGLE on Metal on a Mac), so the numbers are comparable between
runs on the same machine. They are **not** comparable with a normal Chrome window, which renders
through the desktop compositor.

```sh
cd tools/perf && npm install        # puppeteer-core only; the game itself doesn't need it
```

Serve the two builds you want to compare on two ports, e.g. the current commit and your change:

```sh
npx vite build --outDir /tmp/a && (cd /tmp/a && python3 -m http.server 5191) &
# … switch to the candidate …
npx vite build --outDir /tmp/b && (cd /tmp/b && python3 -m http.server 5192) &
```

| Script | What it does |
|---|---|
| `run.sh A B` | The full A/B benchmark: High, Medium and Low, two runs of each build in ABBA order, a 45 s cool-down between runs, then `summarise.py`. About 20 minutes. |
| `bench.mjs <quality> <label> <url> <outDir> [uncapped]` | One run: four fixed views (6 s each) and a 15 s run along a route through the park. Reports average fps, 1%-low fps, p50/p95/p99 and the worst frame time, frames over 33/50 ms, draw calls, triangles, time to the menu, JS heap, GC churn and long tasks. |
| `firstvisit.mjs <quality> <url>` | Opens a fresh page and visits seven areas for the first time, reporting the worst frame after each arrival. Catches stutter from shader compiles and uploads. |
| `loadtime.mjs [url] [runs]` | Load time on a first visit (fresh cache): how long each loading-screen step takes, the `World.build()` step timings, the time until the menu is ready and how many shader programs were linked. Give two URLs separated by a comma for an A/B in ABBA order with medians. |
| `loadprofile.mjs [url] [top] [out.cpuprofile]` | CPU profile of the page load up to menu-ready, listing the hottest functions by self and total time. Build with `vite build --minify false` for readable names. |
| `smoke.mjs <url> [quality]` | Gameplay check with real key presses: walk, run, building collision, kicking the ball, Once Bounce, the playground gate, switching character, the map, cycling quality with G, the menu. Fails on any console error. |
| `storytest.mjs [url] [quality] [shotsDir]` | Story Mode end to end with real key presses: start it from the menu, talk to Lano, climb the pavilion's drainpipe (A/D), walk on the roof, grab the ball, jump down, hand it in (saved progress); a second go with Barry watching, so the PCSOs are called, come round to the pavilion, wait under the roof and catch you; then Free Roam (mission gone, the pipe still climbs, a slip, climbing down). Also times the PCSOs' route grid. Fails on a page error. |
| `brawltest.mjs <url> [outDir]` | Kicking (`X`) and punching (`V`) with real key presses, at midday: punches stagger Lano and the third floors him, he gets up, a kick floors him; the punch really throws the hand forwards; a kicked pedestrian goes down on their back, not through a fence, and others run; `X` kicks the ball the way you face and `V` is a handball. Saves screenshots. Fails on a page error. |
| `johntest.mjs [url] [quality] [shotsDir] [freeroam\|story\|online]` | 20p John with real key presses: the shout and chase, giving up, the cutscene and its answers, paying, the cooldown, the knife scene when you don't pay (stabbed and back at the start, or mash punch to disarm him), his anger carrying over, and the same at phone size. `story` needs a `VITE_STORY=1` build, `online` a lobby server. `SKIP_DRAW=1` only draws for the screenshots, for machines with no GPU. |
| `keepertest.mjs [url]` | The park keeper's night (issue 70), run off the render loop: he starts from the Bancroft Road or the Barnes Road gate (the other one the next night), parks by it, locks every other gate first and his own last without getting stuck or jumping, climbs the fence across the north end where there's no way round, goes out through his own gate at 9:15 and locks it behind him; in a chase he never jumps back to where it started, and out of his torch his meter drains and he loses you. Prints the slowest keeper update (route planning). Exits 1 on a failed check or a page error. |
| `online.mjs <url>` | Two separate headless Chromes play in one lobby against a real lobby server (`npx wrangler dev`, or the deployed address): create a lobby, join by invite link, see each other, walking, map travel, a guest's kick moving the host's ball, a punch knocking the other player back, chat, a gate, a character change, a dropped connection reconnecting into its slot, and leaving. Exits 1 on a failed check or a page error, so CI runs it (`.github/workflows/ci.yml`). `QUALITY` (default `low`), `LOAD_TIMEOUT` and `NET_TIMEOUT` (ms) for slow or busy machines. |
| `shadowtest.mjs <quality> <url>` | Checks the shadow cache (`src/core/ShadowCache.js`) pixel for pixel against a normal shadow redraw, with the player moving and with everything still. |
| `shots.mjs <url> <quality> <outDir> [prefix] [views]` | Screenshots of six fixed views (spawn, park, into the sun, skate pad, street, overview) with the HUD hidden, for before/after look comparisons (see `docs/graphics-skills-plan.md`). |
| `ablate.mjs <quality> <url> [rounds] [view]` | Cost of each rendering feature on one view: switches one thing off at a time in the page (AO, half-res AO, MSAA, shadow redraw, grass, trees, bloom, render scale) and compares each variant's frame time with the unchanged frame directly before and after it, so slow drift (heat, background load) cancels out. `ONLY="ao,msaa"` picks variants; `PCT=0.5` uses the median instead of the 30th percentile. `RAIN=1` starts a full shower first (for the rain streak, splash and wet-ground variants). GPU timer queries don't work on ANGLE/Metal, so this is how costs are attributed. |
| `profile.mjs <quality> <url> [views] [windowMs]` | Per view: frame interval and main-thread time at full size and at 0.25× size. If the frame is much longer than the main-thread time, it waits on the GPU; if it barely shrinks at 0.25×, the cost isn't per pixel (draw calls, shadow map). |
| `realtest.mjs <quality> <url> [settleS] [w] [h]` | The player's view: a **visible** Chrome window (vsync, the screen's own pixel ratio, dynamic resolution on as shipped). Lets the resolution governor settle, then reports fps, the share of frames on time (`onTime`: callback gaps under 18 ms, comparable with earlier passes, though main-thread jitter counts against it; `vsync`: the same from rAF frame timestamps), p95 and worst frame for four views and a 30 s walk, plus the render scale it settled at. Opens a window for about 1.5 minutes. Don't cover it, because macOS throttles hidden windows. `FULL=1` runs it fullscreen instead. macOS sometimes ignores that, and the script then prints a warning: run it again. This is the 60 fps acceptance test (roadmap §6, pass 4). |
| `realplay.mjs <quality> <url> [sectionSeconds=40]` | The game as a player plays it, in a **visible** window with dynamic resolution as shipped: runs the park and estate with held keys (W + Shift) while steering the camera, then the same route in a full shower (rain streaks, splashes, ripples, soaked ground; automated browsers otherwise always get dry weather), then breaks into a parked car and drives it round the estate in the rain. Per section: fps, `missed` (refreshes the frame wasn't ready for: real stutter), `vsync` (as realtest), p95 / worst frame, the render scale the governor held (average and minimum), and a 30 s timeline of fps@scale, which shows the fanless Air throttling as it heats up. `FULL=1` fullscreen, `DRS=0` pins full resolution, `GOVLOG=1` prints the governor's window stats and decisions. Use 120–150 s sections to see sustained (hot) behaviour; realtest's 1.5 minutes only shows a cool machine. |
| `abpair.mjs <urlA> <urlB> [quality] [rounds=6] [views]` | Paired A/B of two builds: both load in one headless Chrome and take turns rendering (only the tab in front draws) in short windows at the same views, so heat and background load hit both alike. Whole runs one after another are skewed 30–50% by throttling on the Air. Prints each build's median frame time per view and B/A per round. `RAIN=1` for a full shower. |
| `hitch.mjs <url> [seconds]` | Hitch hunter. Walks the realtest route headless with the CPU profiler on. For every frame over 40 ms it lists the functions that ran in that frame, by self time. It found the dynamic-resolution canvas reallocation: `setPixelRatio` → `WebGLRenderer.setSize` took 20–90 ms per step. Use it when a walk feels stuttery but the averages look fine. |
| `cutouts.mjs <url> <outDir> [scales]` | Anti-aliasing of alpha-tested cut-outs (the boundary weldmesh fence, goal nets, gate railings, leaves) at the park spot looking north-east. It shoots the same view with SMAA plus the mip-aware alpha test (`src/core/alphaCoverage.js`, as shipped), SMAA plus three's plain cut-out, and 4× MSAA, at each render scale (default 1.25 and 1.75, DPR 2). For motion it also saves a 16-frame dolly (2 cm per frame) of the fence band. |
| `shimmer.py <outDir>` | Scores the cutouts.mjs dollies: mean change between consecutive frames in the fence band (0–255). Lower is steadier. |

`CHROME=/path/to/chrome` overrides the browser path. The scripts turn the game's dynamic resolution off (`explorer.drs = 0`), so every build renders at its level's full size and runs compare like for like. The online lobby logic is covered by
`npm test` (see `docs/online.md`).

Make runs comparable: close other GPU-heavy apps (Blender, other game tabs, other headless
browsers) and keep the machine on power. Check the GPU really is idle first: `ioreg -r -d 1 -c IOAccelerator | grep -o '"Device Utilization %"=[0-9]*'`
should read near 0. A forgotten headless page that keeps rendering (a preview tab, a probe
left running) can hold it at 80–100% and halve every number. An M4 MacBook Air has no fan,
so after a few minutes of full GPU load its clocks drop. Leave a pause between runs. `run.sh` logs the busiest processes before each run, so
contaminated runs can be spotted and repeated. Treat differences of a few percent in average fps
as noise unless they show in both ABBA pairs.
