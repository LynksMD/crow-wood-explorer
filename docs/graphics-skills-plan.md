# Graphics pass from the vendored skills (December 2026)

This pass uses the agent skills in `.claude/skills/` (see `VENDORED.md` there). It started from the build as it was on 14 December 2026 at 15:55. Screenshots are in `docs/screenshots/graphics-pass/`. All of them come from `tools/perf/shots.mjs`, which shows the same six fixed views every time with the HUD hidden.

**Shared work.** The "Crow Wood Performance and Visuals" session was changing the grade, sun, sky, fog and dynamic resolution in the same files (`Graphics.js`, `Atmosphere.js`, `CinematicGrade.js`, `heightFog.js`, `frameGovernor.js`) at the same time. This pass left those areas to that session and covered the rest. The measurements from the skill checks that apply to those areas were passed on to it (see "Lighting findings handed over" below).

## Before: what the skills' checks found

The checks were measured on the High screenshots with `env-look-iteration/scripts/measure.py` and a lit/shade probe.

| Check (skill) | Before | Physical / standard |
|---|---|---|
| Lit:shade on grass, sunlit vs a tree shadow (`env-lighting`) | 1.4–1.6 : 1 after tone mapping | About 5.8 : 1 for a clear sky at 38° (`sun-sky.mjs`: diffuse/direct 0.13). Haze in north-west England lowers this, but 1.5 reads as overcast. |
| Sky near the horizon, looking into the sun (`env-image-and-grade`) | Clipped to pure white (linear luminance 0.995) | It should keep some colour. |
| Tree canopies (`env-vegetation`, `env-temporal-stability`) | (a) A pale speckle of 1-px sky "pin-holes" all over each crown, which shimmers in motion. (b) Whole leaf cards rendered as pale, see-through, sky-coloured sheets ("ghost cards"). | No shimmer, and no grazing-angle sheen standing in for foliage. |
| Ambient occlusion (`env-shadows-ao-gi`) | N8AO multiplies the whole image, so sunlit surfaces near other geometry were darkened as much as shaded ones. | AO applies to indirect light only. |
| Wind (`env-vegetation` → wind.md) | Each tree and grass clump sways on its own sine wave, and there are no gusts across the scene. | Gusts should travel across the scene, with motion pinned at the base. |
| Shadow depth range (`env-shadows-ao-gi`, `threejs-shadow-systems`) | near 10 / far 600 m, bias −0.00025 (≈ 0.15 m of depth) | Fit the range to the casters. Bias is a fraction of the range. |
| Grade (`env-image-and-grade`) | A brightness/contrast S-curve *after* ACES, plus a naive saturation boost | Contrast should be applied before tone mapping and saturation should be gamut-limited. (The other session has since moved its new grade before tone mapping.) |

## Plan (ranked by visible impact per cost)

1. **Tree canopy rendering** (`env-vegetation`, `env-temporal-stability`). Two cheap fixes:
   - Back each leaf cluster in the atlas with a darker inner core, so the gaps between leaves show shaded foliage instead of sky. These gaps were the speckle under alpha-to-coverage.
   - Stop the double-sided "volumetric" normal from facing away from the camera, which caused grazing specular and the ghost cards. The same fix applies to grass blades.

   Cost: none. All presets.
2. **AO on indirect light only** (`env-shadows-ao-gi`):
   - Lit opaque materials write their indirect-light share into the scene buffer's alpha.
   - N8AO's compositor scales the occlusion by that share.
   - The result is exact: `direct + indirect·ao`.

   Cost: a few ALU ops. Medium and High (Low has no AO).
3. **Coherent wind** (`env-vegetation` wind.md, `threejs-procedural-vegetation`): a shared south-westerly gust field that rolls across the park at about 8 m/s, driving tree crowns (pinned at the base, leaning downwind in gusts), hedges and grass. Cost: a few ALU ops per vertex.
4. **Lighting ratio, sky clipping and grade** (`env-lighting`, `env-image-and-grade`, `threejs-exposure-color-grading`): cut the fill to a hazy-but-sunny ratio, keep the horizon from clipping, use one tone map, and put contrast before it. *Handed to the other session, which owns those files.*
5. **Aerial perspective** (`env-sky-atmosphere-clouds`): haze that is warm towards the sun and blue elsewhere. *Handed over too; that session added `heightFog.js`.*
6. **Shadow depth range** (`threejs-shadow-systems`): tighten near/far around the casters so the same bias means less peter-panning. *In `Atmosphere.js`, so this is a suggestion to the owner.*

Not planned, and why:
- **Full botanical trees** (the `env-vegetation` standard): a rebuild, not a pass.
- **Cascaded shadows**: N8AO and the shadow cache already dominate High, and shadows only need about 80 m here.
- **Volumetric clouds**: expensive in WebGL at High's render size.
- **Weather and wet surfaces** (`threejs-precipitation-surfaces`): a good fit for Widnes, but it is a feature with gameplay and UI questions, and its examples are WebGPU.
- **Game feel and camera**: FollowCamera already has smoothing, collision pull-in, lag and an FOV change at speed. The `game-feel` recipes (hit-stop, trauma shake) fit the football kick, but that file is being edited by another session.

## What was done

| # | Change | Files | Presets |
|---|---|---|---|
| 1 | **Canopy fix.** (a) Each leaf cluster in the atlas now sits on a darker, denser core of leaves, so the gaps show shaded foliage instead of sky pin-holes. (b) `FACE_VIEWER`: the shared double-sided normal is bent back to face the camera slightly, which removes the grazing-angle sheen. The same normal fix is used on grass blades. | `src/world/vegetation.js`, `src/world/grass.js` | all |
| 2 | **AO on indirect light only.** A patched `opaque_fragment` chunk writes `indirect ÷ total` luminance to alpha for lit opaque materials. These opt in with an `AO_INDIRECT` define that `tagMaterials()` adds during `warmUp`, so nothing recompiles later. `patchN8AO()` makes the compositor use `mix(colour, colour·ao, (1 − ao)·share)` and write alpha 1. Skinned meshes are skipped: their materials can be shared with the menu's transparent preview canvas. Custom shader, transparent and untagged materials keep full AO, exactly as before. | `src/core/aoIndirect.js` (new), 3 lines in `src/core/Graphics.js` | Medium, High |
| 3 | **Shared wind.** `WIND_GLSL`: a south-westerly gust field (`windGust`) travelling north-east at about 8 m/s. Tree crowns lean downwind in gusts, pinned at the base, and their flutter grows with the gust. Hedges use the same leaf material. Grass uses the same field, so gust waves roll across the lawn and through the trees together. | `src/world/vegetation.js`, `src/world/grass.js` | all (grass blades: Medium and High) |
| – | **Screenshot tool.** `tools/perf/shots.mjs <url> <quality> <outDir>` gives the six fixed views with the HUD hidden. | `tools/perf/shots.mjs` (new) | – |

Items 4–6 of the plan were handed to the session that owns those files. By the time this pass finished, that session had:
- moved the grade before tone mapping;
- replaced the linear fog with a sun-tinted exponential height fog;
- lowered and warmed the sun;
- matched the sky's horizon band to the fog.

Its latest build measures lit:shade 2.2 : 1 on the park view (was 1.6).

### Measured effect

- **Canopy speckle:** the share of pale, sky-coloured pixels inside the near tree's crown (park-west view) fell from 4.9 % to 1.3 % on High (alpha-to-coverage) and from 2.8 % to 1.0 % on Medium. In motion this was the canopy shimmer.
- **AO on sunlit surfaces:** sunlit tarmac and grass beside the mesh fences, the shelter and tree trunks no longer get a dark AO smudge, while the shelter interior and shade keep it (`crop-ao-fence-high.jpg`). Grass in full sun lost the black "fleck" pattern that AO was painting between blades.
- **Frame time:** see the next section. There was no measurable change.

### Frame-time impact

Method: two pages in separate headless Chrome instances (real GPU, 1440×900, device scale 1, vsync off). One was the baseline build and the other was the baseline plus only these changes. Only one page renders at a time: the idle page's `graphics.render` is replaced by a no-op. Each preset alternates base, candidate, base and so on, with 4 s medians after a 1.5 s settle, over 4–5 rounds, at the park-west and skate views.

**The machine was heavily shared during the whole pass.** Other sessions were running 4 or more headless Chromes, and the load average was 40–180, so the absolute numbers swing by 2× between rounds. Only the paired differences mean anything.

| Preset | Paired medians, base → candidate (ms) | Read |
|---|---|---|
| High | 40.5→41.6, 41.0→42.6, 21.1→20.3, 20.6→20.7; 20.9→21.1, 20.7→20.7, 21.1→21.4 | No difference beyond noise (+0.3 ms median, under 1.5 %) |
| Medium | 16.9→14.3, 13.7→13.7, 13.8→13.8 | No difference |
| Low | 10.8→11.2, 10.7→11.7, 11.8→12.1, 14.5→13.6, 13.7→13.2 | No difference (Low has no AO; only the leaf shader changed) |

The new code is a handful of ALU ops: a luminance ratio per lit pixel, one multiply in the AO compositor, and a few sines per foliage vertex. It adds no passes, textures or draw calls. `npm test` (45 tests) passes and `vite build` succeeds.

`tools/perf/smoke.mjs` shows the same 3 failures on the baseline as on this pass ("character switch", "quality cycles", "Esc opens menu"). They come from menu changes in other sessions, not from this pass.

### Scorecard (threejs-aaa-graphics-builder, 0–3)

The scores are for active-play screenshots with the HUD hidden. "After" means the baseline plus this pass; the integrated tree also includes the other session's lighting and grade work.

| Category | Before | After | Evidence |
|---|---|---|---|
| Art direction | 1.5 | 1.5 | A coherent real-place look; not changed by this pass. |
| Hero / player | 1 | 1 | The photo cut-out character in the baseline. The integrated tree now has a rigged model from another session. |
| Obstacles (fences, buildings, traversal) | 1.5 | 1.5 | Unchanged. |
| Interactables (ball, gates, cage) | 1.5 | 1.5 | Unchanged; not in these views. |
| World / environment | 2 | 2 | Dense, layered streets and park on real footprints. |
| Materials / textures | 2 | 2 | Scanned PBR. Foliage no longer reads as speckled sheets. |
| Lighting / render | 1.5 | 2 | AO now sits in the shade and contacts only. In the integrated tree, the lit:shade ratio and haze are also improved by the other session. |
| VFX / motion | 1 | 1.5 | Coherent travelling gusts through the trees and grass. No event VFX work. |
| UI / HUD | 1.5 | 1.5 | Not in scope. |
| Performance evidence | 2 | 2 | Interleaved ablation, with the noise stated. |
| **Average** | **1.55** | **1.7** | Not "premium" (≥ 2 in every category) yet. The gaps are the hero, interactables and VFX/motion. |

### Screenshots

In `docs/screenshots/graphics-pass/`:
- `pair-high-*.jpg` and `pair-medium-*.jpg`: before (left) and after (right) for six views.
- `crop-canopy-high.jpg`: the canopy speckle and ghost cards, before and after.
- `crop-ao-fence-high.jpg`: AO on sunlit tarmac by the fence and shelter, before and after.
- `integrated-high-*.jpg`: the full working tree, including the other session's grade, fog and sun changes.

## What's left (next steps)

- **Lighting ratio** (`env-lighting`): even integrated, lit:shade is about 2.2 : 1 against about 5–6 : 1 for a clear sky. Cutting the hemisphere and environment fill further would make it read as sunny rather than bright-overcast. This belongs to the owner of `Atmosphere.js`.
- **Shadow depth range** (`threejs-shadow-systems`): the shadow camera is still near 10 / far 600 m with bias −0.00025, about 0.15 m of depth bias. Fitting near/far to about 180–420 m around the focus would cut that to about 0.06 m and tighten contacts. It would need a `shadowtest.mjs` run, because the shadow cache depends on the camera.
- **Leaf shadows** don't move with the wind: the shadow depth pass has no sway. The crown lean is at most about 10 cm, so this is barely visible. Moving shadows would also stop the shadow cache from reusing tree shadows.
- **A few pale cards remain** on Medium, where cards are seen exactly edge-on. A view-angle fade for cards near edge-on would remove them.
- **Botanical trees** (`env-vegetation` standard): branching that carries the leaf cards, and wind pinned per branch. This is a large job.
- **Weather** and **game feel**: done in a later pass, see the two sections below.
- **Volumetric clouds and cloud shadows** (`env-sky-atmosphere-clouds`): probably too expensive for High at this render size without a half-resolution, temporally stable path.

## Football feel

Skills: `game-feel` (tiers, trauma shake, hit-stop rules, reduced motion), `threejs-gameplay-systems` → `references/game-feel.md` (hit-stop on gameplay delta only, FOV punch, pitch-varied audio), `camera-systems` (shake is an additive offset applied after the rig, never written into the follow target), `audio-design` (SFX variation: small seeded pitch and volume jitter).

| Change | Files |
|---|---|
| **Hit-stop.** A hard strike (60–80 ms, scaled by the ball's speed off the foot) or a post/crossbar hit (50–90 ms) freezes the ball game: `Football.update` multiplies its `dt` by `feel.timeScale()` (0.04 during a stop). Timed in real time, so it always ends; overlapping stops never cut each other short; capped at 0.15 s. Taps and landings never stop the game. | `src/game/feel.js` (new), `src/game/Football.js` |
| **Camera kick.** Trauma 0..1, decaying linearly in real time (1.6/s); the camera moves by trauma², so even the hardest strike is ≈ 14 % of the maximum (6 cm, 0.6° pitch/yaw, 0.8° roll), through summed sines, not random noise. Hard strikes add an FOV punch of 1–3° (τ 0.18 s), applied through `camera.zoom` so it never fights the follow camera's own FOV easing. Impacts kick the camera only within 12 m of the player. Lano's strikes at the far end barely move it. | `src/game/feel.js`, one line in `src/main.js` |
| **Reduced motion.** `prefers-reduced-motion: reduce` (or `?shake=0`) turns the shake and FOV punch off; the hit-stop stays (it's a pause, not motion). | `src/game/feel.js` |
| **Impact cues.** Pooled, one draw call each, nothing drawn when idle. Struck or hard-landing ball: grey dust off tarmac, torn blades and a soil puff off grass, water spray off wet ground (reads `uWet` from the weather). Into a goal net: a small patch of net bulges and rings out (`net-ripple`); the merged net panels can't move, so the patch is a transient overlay that fades into them at its pinned edges. Nets are found by a `net` colour tag on their collision segments (`park.js`: pitch goal backs and the cage goal's mesh back). | `src/game/impactFx.js` (new), `src/game/Ball.js` (`onImpact` events: ground, wall/net, post), 2 tags in `src/world/park.js` |
| **Sounds.** `sfx.strike(s)` (fuller thump and sharper slap when hit hard; free-roam kicks were silent before), `clang` (post/crossbar), `net`, `rattle` (fence), `thud` (hard landing, with a splash when wet). `kick`/`bounce` and the new ones get seeded ±5–15 % pitch/volume jitter. | `src/game/sfx.js` |
| **Tests.** Trauma decay reaches 0 within 1/decay s, trauma cap, trauma² curve, smooth wobble, FOV punch decays to exactly 0 and `zoomForPunch` matches a real FOV, strike/impact tiers, overlapping hit-stops, and the camera returning exactly to rest. | `src/game/feel.test.mjs` (new) |

Checked in a headless run (`High`, free-roam kick in the cage): the ball moved 2 cm in the first 37 ms after the kick (hit-stop), `camera.zoom` 0.975 → 0.996 over 0.8 s (FOV punch decaying), 8 puffs spawned; a 13.8 m/s shot at the cage goal post registered as `post` (r 0.09 m → clang), a shot into the goal's mesh back as a net hit, and the ripple showed for its ~1 s life. No console errors.

## Weather

Skills: `threejs-precipitation-surfaces` (one weather envelope driving particles, surface mask, normals and roughness together; wrapped camera-local rain volume; puddles by world-space mask with analytic ripple normals; splashes only on up-facing surfaces), `env-materials` (wet albedo 0.3–0.6 darker and lower roughness; specular antialiasing from normal variance), `env-temporal-stability` (rain must hold up in motion: world-anchored drops, faded wrap faces, a 1-pixel width floor with alpha compensation instead of sub-pixel shimmer; ripples faded by pixel footprint; one clock for everything). The skill's examples are WebGPU/TSL, and the rain example has GPL-licensed parts: nothing was copied; the method was re-implemented as WebGL `onBeforeCompile` chunks.

**State** (`src/world/weatherState.js`, pure, unit-tested in `src/game/weather.test.mjs`): seeded Widnes showers. The first comes after 2.5–5.5 min, then dry spells of 1.7–7 min and showers of 45–150 s at 35–100 % strength, easing in over ~18 s and out over ~30 s, heavier and lighter in waves. Cloud builds a minute before and clears 1.5 min after. The ground soaks in about 30 s and dries over about 4 min. The seed is today's date (`?wseed=` overrides).

**Controls.** `?weather=rain|dry|auto` (automated browsers default to `dry`, so existing benchmarks don't change), `?weather=off` compiles nothing (A/B), and <kbd>U</kbd> cycles auto → rain → dry (help panel updated; U was free).

**Read-only outputs for the sky/lighting owner** (`window.game.weather`):
- `weather.overcast` (0..1): cloud cover. It leads the rain and lingers after it. Intended for `Atmosphere.js`: dim and soften the sun, raise the sky's grey, thicken the haze. **Not wired**: that file belongs to the "Crow Wood Performance and Visuals" session. Until it is, showers fall in sunshine, and wet tarmac looking into a low sun glares (physically right for a sun-shower, but brighter than a real overcast shower).
- `weather.wetness` (0..1): how wet the ground is (also the shared `uWet` uniform).
- `weather.rain` (0..1): rain falling now.

| Change | Files |
|---|---|
| **Wet surfaces.** One shared uniform set (`weatherUniforms`), patched into every road, pavement, kerb, path, marking, court and skate surface (`surfaceMaterial`) and the ground plane, inside a `uWet > 0` uniform branch: no recompile when the weather changes and no cost when dry. Wet: albedo × 0.5 (asphalt) to × 0.72 (grass), roughness down to 0.32–0.4 (grass stays matte), normal map partly filled. Puddles: a world-space low-frequency field, biased along carriageway gutters (the strip's edge coordinate), growing with wetness and shrinking as it dries; inside them roughness 0.04, the flat water normal, and the environment reflection at the sky's real brightness (×2; the scene's environment is dimmed to 0.3 as fill). Ripples: analytic expanding rings, 2 layers, one per cell with random centre and phase; the slope comes from the ring's own derivative; faded out by the pixel footprint before they alias; off on Low. Specular antialiasing from `fwidth(normal)`. Materials of different wet kinds get different program cache keys. | `src/world/wetSurface.js` (new), `surfaceMaterial.js`, `ground.js` |
| **Rain.** One instanced draw of up to 6000 streaks computed on the GPU: a world-anchored lattice wrapped into a 26 × 15 × 26 m box round (and a little ahead of) the camera, faded at the box faces, so there are no seams and drops keep their world position while the camera moves. Streak length = 1/20 s of fall (8.5 m/s, wind from the south-west), never thinner than 1.3 px (alpha thinned to match), faded within 2 m of the lens. Density follows the rain strength. | `src/world/weather.js` (new) |
| **Splashes.** Up to 160 crowns of droplets (procedural, no texture), each 0.32 s, respawned on the CPU at random points within 11 m ahead of the camera on hard ground only (rain soaks into grass). | `src/world/weather.js` |
| **Sound.** Looping filtered noise whose level and brightness follow the rain; only after the first key press or tap has unlocked audio. | `src/game/sfx.js` |
| **Presets** (in `weather.js`, keyed by the Graphics level name; `Graphics.js` unchanged): High 6000 streaks, 160 splashes, ripples; Medium 4000, 100, ripples; Low 2200 streaks, wet ground and puddles, no ripples or splashes. | `src/world/weather.js` |

### Frame-time impact

Method: one build served statically, headless Chrome on the real GPU, 1440×900, device scale 1, vsync off, `drs=0` (`scratchpad/weatherperf.mjs`, modelled on `tools/perf/ablate.mjs`). Medians of 2 s windows after a settle window, in ABBA order (the first High run and the Medium run were AB only).
- **Dry cost:** two browsers, `?weather=off` (the wet chunks aren't compiled at all) and `?weather=dry`, rendering in turn (the idle one's `graphics.render` is a no-op).
- **Rain cost:** in the `dry` page, rain forced on (0.85, fully wet, puddles, ripples, splashes) against dry, interleaved.

**The machine was heavily shared.** The load average swung between 4 and 200 during the runs, other sessions' headless Chromes were running, and some windows read 30–48 ms. Only the paired differences mean anything.

| Preset, view | Dry: off → dry, paired medians (ms) | Rain: dry → rain, paired medians (ms) |
|---|---|---|
| High, street (run 1) | 32.5→33.9, 48.1→46.6, 26.0→25.2, 24.9→25.3 (+ one 26.7→46.1 outlier) | 25.2→27.1, 24.3→25.2, 25.1→25.5, 25.1→25.1, 25.1→25.5: median **+0.4** |
| High, street (run 2, ABBA, quiet at the start) | 25.6→25.9, 25.3→25.1, 25.2→25.4, 25.3→26.5, 25.0→26.0, 24.7→24.4, 24.5→25.0: median +0.3 | 25.7→25.7, 26.0→25.2, 25.7→24.8, 25.7→26.3 (quiet); the last 4 were under load: median **−0.9** |
| High, spawn (ABBA) | 24.3→26.8, 25.1→25.6, 24.9→24.3, 24.8→25.5, 25.0→25.5: median +0.5 | 25.1→25.0, 25.9→24.7, 25.9→25.4, 25.5→25.1, 24.7→25.3, 25.1→24.3: median **−0.4** |
| High, street (run 3, final build: no `discard`, rain kept out of N8AO's mask) | 25.5→26.4, 25.3→25.8, 25.0→24.9, 24.8→25.1, 25.0→25.1, 25.2→25.0: median +0.3 | 24.8→25.3, 24.9→26.0, 25.2→25.3, 24.9→24.9, 25.0→24.6, 25.2→25.4: median **+0.2** |
| Medium, street | 22.6→23.9, 23.5→23.6, 23.5→22.6, 22.3→23.4, 22.3→22.3: median +0.1 | 22.1→22.5, 24.2→25.4, 30.9→30.6, 32.9→27.0, 22.9→22.8: median **−0.1** |

Read:
- **Rain** costs no more than about 0.4 ms on High. That is under the 0.7 ms budget, and in most sets it can't be told apart from noise. The streaks are one instanced draw of thin quads, the splashes another, and the ripples run only inside puddles.
- **Dry** weather: the paired medians are +0.1 to +0.5 ms, but the individual pairs fall on both sides of zero, and the two sides run in two separate browser instances. When dry, the wet code is skipped by one uniform branch, and the hidden rain meshes aren't drawn. A remaining effect, if any, would come from the larger shader (register pressure). Worth re-checking on a quiet machine with `tools/perf/run.sh` against a build with `?weather=off`.
- **Draw calls** (`renderer.info.render.calls`, 10 frames per state, High, street view, 1440×900): dry 930, rain 932, so +2 (one draw for the streaks, one for the splashes). On Low it's 826 vs 827, +1 (no splashes). The wet-road patch adds no draws. At first it was +4 on High: N8AO's transparency-aware AO re-rendered every transparent, non-depth-writing mesh into its mask. The rain, splashes, puffs and net ripple now set `userData.treatAsOpaque` (N8AO's own opt-out), so each draws once.
- **No `discard`:** the rain, splash, puff and net-ripple shaders have no `discard` and no alpha test. They use plain alpha blending with `depthWrite: false`. The image is identical, since the dropped fragments had alpha < 0.01.
- Low was not measured: the machine was too busy. Low has fewer streaks, no splashes and no ripples, so it costs less than Medium.

### Screenshots

In `docs/screenshots/graphics-pass/`: `weather-<dry|rain>-<high|medium>-<view>.png` for the spawn, street, skate-bongs and into-sun views (`tools/perf/shots.mjs` with `?weather=dry` / `?weather=rain`).

What they show (`rain` = forced shower, fully wet):
- **street:** the tarmac is darker; puddles lie along the kerb and in the low spots and mirror the sky, with rings on them; streaks show over the brick; the grass is darker, not shiny.
- **spawn:** the apron and the court are wet; a large sky-mirror puddle lies on the apron; splashes show as small crowns on the tarmac.
- **into-sun:** the paths glare towards the low sun. This is a sun-shower until `overcast` dims the sun (see "What's left").
- **skate-bongs:** the skate pad and paths are wet; the lawns are only darker.

In motion, panning across the street in rain (`scratchpad/feelcheck.mjs`): the streaks keep their world position and parallax, there's no seam where the volume wraps, and no shimmer on distant streaks (1-pixel floor). The ripples stay inside the puddles and fade out with distance instead of aliasing.

### Tried and dropped

- **Glossy wet grass**: the first version dropped grass roughness and boosted its sky reflection; lawns turned milky white at grazing angles. Wet grass is now only darker.
- **Wet roughness 0.2 on tarmac**: the sun's highlight smeared across whole roads into a low sun. Raised to 0.32 (asphalt), 0.36–0.4 (concrete, slabs, kerbs); only standing water is a mirror.
- **Puddles covering ~35 % of the road**: too much; now about 20 % at full wetness, plus the gutters.
- **Freezing the kicker's animation during hit-stop**: the ball is struck at the start of the Kick clip, so the freeze would hold the wind-up, not the contact. Only the ball game freezes.
- **Rain audio from the weather timer**: it created an AudioContext before any user gesture (a console error in headless Chrome). It now waits for the unlock.

### What's left

- `Atmosphere.js` (other owner): wire `weather.overcast` into the sun intensity, sky colour, fog density and shadow softness. This is the biggest missing piece of the look.
- Reflections are the sky only (no SSR or planar reflections), so puddles don't show buildings or trees. A planar reflection of the near scene would cost more than this budget.
- Rain falls under the youth shelter and the pavilion roof, and into car interiors: no occlusion map yet. A top-down depth map of roofs near the camera would fix both rain and splashes.
- Roofs, walls, props, cars and characters don't get wet. The same `patchWet` chunk could go into `buildingShader.js` (roofs: gloss only) and the prop material.
- The net ripple overlay doesn't hide the static net behind it, so a few frames show a double mesh where it bulges.
- Online lobbies don't share the weather: each player runs their own timeline (same seed per day, but from their own start time).

## Trees pass (botanical trees, December 2026)

This pass replaces the blob crowns with trees that have real structure, following `env-vegetation` (structure, tiers, wind), `threejs-procedural-vegetation` (the structured-ash growth method, ported from TSL to plain JS plus `onBeforeCompile`), `env-temporal-stability` (tier hand-over, edge-on cards) and `three-best-practices` (draw calls and instancing).

### What changed

| # | Change | Files |
|---|---|---|
| 1 | **Species archetypes.** Eleven seeded growth tables: oak, sycamore, ash, silver birch, horse chestnut, young lime, Lombardy poplar, young street tree, garden conifer, hawthorn (small tree) and a multi-stem hawthorn shrub (`bush`). The old species names still work, so `location.config.json` and `park.js` are unchanged. OSM `genus` / `species` / `taxon` / `species:en` / `leaf_type` tags map to an archetype (`speciesFromTags`). Crow Wood's own OSM trees are untagged, so placement falls back to the per-setting tables in `pickSpecies`, which now include ash, horse chestnut and hawthorn. | `src/world/trees/species.js`, `src/world/vegetation.js`, one hook in `src/world/osm.js` |
| 2 | **Growth.** Trunk → limbs → branches → twigs, grown from a queue as in the ash method. Children sit at stratified slots along the parent with shuffled azimuths. There is a terminal continuation per level, and gnarliness is stronger on thin wood, with phototropism and droop. Each child is sunk inside its parent, with a radius taken from the parent's radius at that point. The trunk has a root flare, and big species have surface roots diving into the ground. Leaf cards are sprigs (a twig tip with real-sized leaves) attached on the outer part of every final-level branch, the last at its tip. | `src/world/trees/grow.js` |
| 3 | **Sprig atlas.** One cell per leaf type, each a twig with leaves of that species: lobed oak, palmate sycamore, pinnate ash, small birch, palmate-compound horse chestnut, heart-shaped lime, small lobed hawthorn, and needle sprays. Each has a darker inner layer so gaps show shaded foliage, not sky pin-holes. The mip chain keeps alpha-tested coverage per cell, so canopies don't thin out with distance and leaves don't vanish from the shadow map. | `src/world/trees/sprites.js` |
| 4 | **Variants and draw calls.** Three seeded individuals per species, three tiers each, baked once into two float textures (a vertex pool and a corner list, about 9 MB). The vertex shader pulls each vertex by `gl_VertexID` from the instance's own variant range, so one `InstancedMesh` draws any mix of species. Every tree in a draw is padded to its largest tree, so the near tier is split into big trees and small ones (shrubs, hawthorns, saplings). The far ring is split into 8 azimuth sectors that the renderer culls whole. Tree draws: **14–16 in the measured views, against 26–43 before.** Instances are ordered nearest first, so the depth test rejects leaves behind nearer crowns before they are shaded. | `src/world/trees/render.js`, `src/world/vegetation.js` |
| 5 | **Tiers, kept lean.** *Near:* full structure, hexagonal cards hugging the sprig, twigs as straight 3-sided cones. *Mid:* trunk and the 6 thickest limbs as straight tubes, about a sixth of the cards enlarged. *Far:* trunk only, 10–16 big cards. Each card subset keeps the outermost card in 14 directions plus the lowest, highest and widest one. Enlarged cards are pulled in along the crown ellipsoid's normal and kept above the crown's lowest leaf and inside its reach. Small crowns get more, smaller cards. So the envelope holds, and leaf area per tree matches the old crowns species by species (below), so overdraw doesn't grow. Near → mid is at a fifth of the preset's `treeNear` (High 36 m), but in a wood it pulls in, gliding, so it never holds more than `treeNear`/12 big trees (High 15, Low 6; a shrub counts a quarter). Mid → far is at `treeNear`. Leaf cards hand over by a dithered cross-fade over a band, each card with its own threshold softened by screen noise. Wood swaps at the band centre (there the tiers differ only by sub-pixel twigs). Instance lists are rebuilt every 10 m, with a 12 m overlap. | `grow.js`, `render.js`, `vegetation.js` |
| 6 | **Wind per hierarchy level**, still driven by the shared travelling gust field (`windGust`), so trees, hedges and grass move as one wind. The trunk bends as one stiff lever (quadratic in height, about 0.1–0.5 % of the tree's height). Limbs sway at about 0.25 Hz with their own phase, growing along the limb and carried rigidly by their branches. Branches and twigs bob at about 0.6 Hz in the limb's frame. Cards flutter at about 1.8 Hz about their attachment, along their normal. The weights are baked per vertex (`limbW`, `branchW`, `leafW`) and are equal across each ring and at each card's attachment, so nothing shears. Amplitudes come from the tree's own height, never from world height. | `render.js` (`WIND`), `grow.js` |
| 7 | **Edge-on card fade, and one discard only.** Leaf cards within about 17° of edge-on fade their alpha (geometric normal from screen derivatives, no vertex data); the alpha test then shrinks them from their ragged edges inwards. This removes the pale edge-on streaks on Medium. The edge fade, the tier dither and the near-camera fade all only lower alpha ahead of the material's single alpha test (the old near-camera fade was a second `discard`, now gone from hedges too); the bark has no `discard` at all, so it keeps the GPU's hidden-surface removal. | `src/world/trees/shaderChunks.js` (`EDGE_FADE`), `render.js`, `vegetation.js` |
| 8 | **Shadows.** Trees inside the sun's shadow area cast exactly once, from the near or mid tier: a per-instance flag, set when the lists are rebuilt. The depth pass has no wind and no dither, and its inputs change only when the instance lists are rewritten (which bumps `instanceMatrix.version`). So `ShadowCache` keeps treating trees as static and stays pixel-identical. | `render.js`, `vegetation.js` |
| – | **Checks.** `node --test src/world/trees/trees.test.mjs` checks, for every species and three seeds, that every branch starts inside its parent, roots enter the ground, every card is attached at its twig, and far and mid tiers hold the crown envelope and leaf area. It also prints the per-tier triangle budgets. It is not in `npm test`'s glob (`package.json` is shared), so run it directly. | `src/world/trees/trees.test.mjs` |

Leaf area per tree, m² of card (mean of three seeds; near / mid / far) against the old crowns (near "hi" / far "lo"):
- oak: 488 / 548 / 570 vs 547 / 575
- sycamore: about 450–510 vs 466 / 490
- birch: 162 / 179 / 191 vs 178 / 161
- lime: 202 / 226 / 223 vs 208 / 219
- poplar: 433 / 479 / 487 vs 548 / 512
- bush: 52 / 57 / 58 vs 53 / 48

Per-tier triangles (wood + leaves, seed 1):

| Species | Near | Mid | Far |
|---|---|---|---|
| oak | 2540 + 1740 | 76 + 140 | 8 + 20 |
| birch | 2412 + 1408 | 86 + 114 | 8 + 28 |
| poplar | 3162 + 1680 | 96 + 170 | 8 + 32 |
| bush | 594 + 480 | 46 + 64 | 8 + 32 |

### Budget and frame time

The foliage budget from the perf session:
- **One `discard` per leaf draw**: the alpha test. The tier dither, the edge fade and the near-camera fade only lower alpha in front of it. Bark has no `discard`.
- **Draw calls**: see the table.
- **Leaf overdraw**: well below before. At park-west, High, leaf fragments that survive the alpha test went from 2.76 to 0.41 per screen pixel over all layers (0.66 → 0.12 after the depth test). Rasterised leaf fragments went from 3.18 to 1.53; in the wood view, 2.32 → 1.07. This is counted by drawing only the tree leaves additively into a float target and summing.

**Frame time.** `scratchpad/probe/measure.mjs` serves both builds and loads each in its own headless Chrome at 1440×900 with `drs=0`. The baseline is the pre-pass snapshot; the candidate is the same snapshot plus this pass's files only. Both pages stay frozen except while measured, and vsync is off while they render, which keeps the GPU's clocks up. They take turns, three or four rounds per view. GPU time per frame comes from `EXT_disjoint_timer_query_webgl2` around `graphics.render`. Each round measures trees shown, then trees hidden, so "tree cost" is the median of the on − off difference. Final build, machine idle:

| Preset, view | Tree draws before → after | GPU ms/frame before → after | Tree cost before → after |
|---|---|---|---|
| High, park-west | 43 → 14 | 38.8 → 40.0 (+1.2) | 4.9 → 6.2 (+1.3) |
| High, wood | 43 → 14 | 36.9 → 36.5 (−0.4) | 4.3 → 4.2 (−0.2) |
| Medium, park-west | 35 → 14 | 23.8 → 24.2 (+0.4) | 3.4 → 3.9 (+0.5) |
| Medium, wood | 43 → 14 | 22.4 → 23.1 (+0.6) | 3.7 → 4.6 (+1.0) |
| Low, park-west | 26 → 14 | 6.2 → 5.9 (−0.2) | 1.3 → 1.0 (−0.2) |
| Low, wood | 28 → 16 | 5.6 → 6.7 (+1.0) | 1.4 → 2.2 (+0.7) |

The absolute High numbers drift by ±4 ms between runs (time of day and sky move on), but within a run the pairs are tight. An earlier High run of the same tiers gave park-west +0.7 ms and wood +1.4 ms.

**This is over budget in places**: High park-west by about +1 ms, Medium wood by about +0.6 ms, Low wood by about +1 ms. The cost isn't fragments. Breaking it down by hiding one tier at a time (Low wood, final build): near ≈ 0.7 ms, mid ≈ 0.6, far ≈ 0.7. Bark ≈ 0.8 ms despite being opaque and cheap per pixel. It is **vertex work**: the corners aren't indexed (no vertex reuse), and every tree in a draw runs as many vertex-shader invocations as the draw's largest tree. On a tile-based GPU every vertex's outputs are also written out before rasterising. The first version ran 5–7 M tree vertex invocations a frame, against about 0.8 M for the old trees, at roughly 3× their GPU cost. The cuts listed above brought it to about parity in open park views on Low and High. Dense woods are still the weak spot.

### Tried and dropped

- **Six draws total** (one per tier and part): every tree was padded to the largest tree of its tier, which meant 5–7 M vertex invocations a frame and about 3× the old trees' GPU time. It was replaced by size-split draws, far sectors and leaner tiers.
- **16 far sectors** instead of 8: more draws, no measurable gain on Low.
- **Richer mid and far tiers** (mid with branches and half the cards; far with limbs and 14 % of the cards): they looked better at 40–180 m but cost too much vertex work.
- **Mid and far rings split into 8 azimuth sectors each**: a 45° wedge reaching 1 km has a bounding sphere the frustum nearly always touches, so the mid sectors culled almost nothing and added draws. Only the far sectors were kept.
- **Dithered cross-fade on the bark**: it needs a `discard`, which turns off hidden-surface removal for the whole opaque draw. The bark now switches at the band centre in the vertex shader.
- **Shader mip-alpha boost on tree cards** (`1 + mip·0.35`): it guessed the wrong mip for a 2048-wide atlas and thickened cards unevenly. A coverage-preserving mip chain baked once in `sprites.js` replaced it. The hedges keep the boost.
- **Anisotropic far cards for narrow crowns** (taller rather than wider): the poplar's tilted 9 m cards reached further out than square ones. Its far crown is allowed to be up to 2 m wider than its column instead (under 10 px beyond 180 m).
- **Leaf-shadow sway**: wind in the depth pass would change the shadow map every frame and defeat `ShadowCache` for every tree in the shadow area. Shadows stay static; near leaves move a few centimetres at most, inside the shadow's own softness.
- **BatchedMesh**: no per-instance attributes for the tier band, wind phase or cast flag, and multi-draw is emulated on ANGLE/Metal.

### What's left

- **Bring the vertex work down to budget** (High park-west, Medium and Low in woods). In order of payoff:
  1. indexed corner lists, giving vertex reuse (about 2–3× fewer invocations for tubes and cards);
  2. per-frame CPU culling of the far and mid rings into a short list of tree indices, with per-tree data in a texture, so trees outside the view never reach the vertex shader;
  3. on Low, twig tubes only on High (a second, lighter near library).
- A motion check across the tier bands, especially the bark swap on Low (see Screenshots).
- `src/world/trees/trees.test.mjs` is not in `npm test`'s glob, because `package.json` is shared. Request for the head thread: add `src/world/trees/*.test.mjs` to the `test` script.
- The far tier is plain enlarged cards. An octahedral impostor would hold the silhouette with fewer vertices beyond 180 m.
- Crow Wood's OSM trees have no `genus` or `leaf_type` tags. Tagging the real oaks and sycamores in OSM would make the species mapping take over from the per-setting tables.

### Screenshots

In `docs/screenshots/graphics-pass/`:
- `trees-<before|after>-<high|medium>-<view>.jpg`, for the views park-west, overview, tree-ground (a lime close up from 1.6 m), tree-40m (the same lime from 40 m) and wood-60m (the wood south-west of the park from 60 m).
- Taken by `scratchpad/probe/treeshots.mjs`: `tools/perf/shots.mjs`'s views plus the free-camera close-ups.

**Before:** dark, dense green balls on a stick, with the same blob at every size.

**After:**
- park and street trees have visible trunks, forks and limbs, and sprigs at the tips;
- birches read as white stems;
- the wood is a stand of separate trees with flared trunks and shrubs under them;
- the Lombardy poplars are tall, narrow columns.

The crowns are lighter and more open than the blobs, with the same leaf area spread more thinly. Not yet checked in motion with a recording: walking or driving across the near and far bands, to look for popping or shimmer. The design leans on a dithered card hand-over across a band 5–14 m wide, plus a bark swap where the twigs that differ are under a pixel or so. On Low, the near edge can sit at 12 m, where a bark swap could show; that is the first thing to look at.
