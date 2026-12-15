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
| `smoke.mjs <url> [quality]` | Gameplay check with real key presses: walk, run, building collision, kicking the ball, Once Bounce, the playground gate, switching character, the map, cycling quality with G, the menu. Fails on any console error. |
| `online.mjs <url>` | Two separate headless Chromes play in one lobby against a real lobby server (`npx wrangler dev`, or the deployed address): create a lobby, join by invite link, see each other, walking, map travel, a guest's kick moving the host's ball, chat, a gate, a character change, a dropped connection reconnecting into its slot, and leaving. Exits 1 on a failed check or a page error, so CI runs it (`.github/workflows/ci.yml`). `QUALITY` (default `low`), `LOAD_TIMEOUT` and `NET_TIMEOUT` (ms) for slow or busy machines. |
| `shadowtest.mjs <quality> <url>` | Checks the shadow cache (`src/core/ShadowCache.js`) pixel for pixel against a normal shadow redraw, with the player moving and with everything still. |
| `shots.mjs <url> <quality> <outDir> [prefix] [views]` | Screenshots of six fixed views (spawn, park, into the sun, skate pad, street, overview) with the HUD hidden, for before/after look comparisons (see `docs/graphics-skills-plan.md`). |
| `ablate.mjs <quality> <url> [rounds] [view]` | Cost of each rendering feature on one view: switches one thing off at a time in the page (AO, half-res AO, MSAA, shadow redraw, grass, trees, bloom, render scale) and compares each variant's frame time with the unchanged frame directly before and after it, so slow drift (heat, background load) cancels out. `ONLY="ao,msaa"` picks variants; `PCT=0.5` uses the median instead of the 30th percentile. GPU timer queries don't work on ANGLE/Metal, so this is how costs are attributed. |

`CHROME=/path/to/chrome` overrides the browser path. The scripts turn the game's dynamic resolution off (`explorer.drs = 0`), so every build renders at its level's full size and runs compare like for like. The online lobby logic is covered by
`npm test` (see `docs/online.md`).

Make runs comparable: close other GPU-heavy apps (Blender, other game tabs, other headless
browsers) and keep the machine on power. `run.sh` logs the busiest processes before each run, so
contaminated runs can be spotted and repeated. Treat differences of a few percent in average fps
as noise unless they show in both ABBA pairs.
