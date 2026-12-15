# Handoff: graphics-skills, football feel, weather and trees passes

From the "Find Game Agent Skills" session, 2026-12-14 at about 23:00. Nothing was committed and nothing from this work is left running. The full notes are in `docs/graphics-skills-plan.md`, in the first-pass, "Football feel", "Weather" and "Trees pass" sections.

## Checks on the combined working tree (22:5x)

- `npm test`: `ℹ tests 104 / ℹ pass 104 / ℹ fail 0`
- `node --test src/world/trees/trees.test.mjs src/game/feel.test.mjs src/game/weather.test.mjs`: `ℹ tests 24 / ℹ pass 24 / ℹ fail 0`
  - `trees.test.mjs` is **not** covered by the npm test glob. Add `src/world/trees/*.test.mjs` to it.
- `npm run build`: `✓ built`, with only the existing chunk-size warning.

## Files

New:
- `src/core/aoIndirect.js`
- `src/game/feel.js`, `src/game/feel.test.mjs`, `src/game/impactFx.js`, `src/game/weather.test.mjs`
- `src/world/weather.js`, `src/world/weatherState.js`, `src/world/wetSurface.js`
- `src/world/trees/` (`species`, `grow`, `sprites`, `render`, `shaderChunks`, `trees.test.mjs`)
- `tools/perf/shots.mjs`
- `docs/graphics-skills-plan.md`
- `docs/screenshots/graphics-pass/`
- `.claude/skills/`: see `VENDORED.md` and `_licenses/`. Everything there is MIT or Apache-2.0. The total is 32 MB, mostly example images. One option is to commit only `VENDORED.md` and `_licenses/` and gitignore the rest.

Modified:
- `src/world/vegetation.js`: rewritten in the trees pass.
- `src/world/grass.js`: changed in the first pass only (the canopy and back-face normal fix, and shared gusts).
- `Ball.js`, `Football.js`, `sfx.js`, `surfaceMaterial.js`, `ground.js`, `park.js`, `osm.js`, `index.html`, `main.js`
- `src/core/Graphics.js`: changed in the first pass only, before the head agent's freeze. These are the `patchN8AO`/`tagMaterials` hooks, which can be turned off with `?aoindirect=0`.

### Hunks in shared files

- **`main.js`**
  - L24 `import { feel } from './game/feel.js';`
  - L25 `import { Weather } from './world/weather.js';`
  - L198 `const weather = new Weather({ scene, world, graphics, hud, input });`
  - L314 `weather,` in `window.game`
  - L366 `feel.applyCamera(camera);`, after `follow.update`
  - L466 `weather.update(dt, camera);`, before `graphics.render`
- **`osm.js`**
  - L13 `import { speciesFromTags } from './trees/species.js';`
  - L246 `if (t.natural === 'tree') out.trees.push({ x: n.x, z: n.z, species: speciesFromTags(t) });`
- **`park.js`**
  - L437 net colour and height on the goal's back segment, now captured as `back`
  - L718 the same for the 5-a-side goals, with the segment now captured as `s`
- **`index.html`** L219: the U-key weather row in the help table
- **`Ball.js`**
  - L64 `this.onImpact = null;`
  - `onImpact` calls at L158, L174, L209 and L222
- **`Football.js`**
  - imports at L5–7, constructor at L98–101
  - `strikeFeedback` calls at L191 and L410
  - new methods at L508–549
  - L624–625 `this.fx.update(dt); dt *= feel.timeScale();`
- **`sfx.js`**
  - jitter, and the new strike/clang/net/rattle/thud/rain sounds
  - L11 imports from `../audio/mixer.js` and L292 `if (!running()) return null;`. This fixed a "ctx is not defined" error after the sound refactor.
- **`surfaceMaterial.js`**
  - L2 import, L57 `patchWet`, L59 `wetKind`
  - L60 the cache key gains `-${WET_KEY}-${wetKind}`
- **`ground.js`**
  - L3 import, L257 `patchWet`
  - the cache keys at L259 and L275 gain `-${WET_KEY}`
- **Not touched:** `FollowCamera.js`, and `Graphics.js` after the freeze.

## Performance

All measured in headless Chrome at 1440×900 with `drs=0`, comparing builds A/B in alternating runs, on a shared machine.

- **First pass** (AO on indirect light only, canopy fix): no measurable change on any preset. It adds no passes and no draws.
- **Football feel:** runs only on events, so it costs nothing when idle.
- **Weather:**
  - Draws: rain adds 2 draws on High and 1 on Low. The wet-road patch adds none.
  - Frame time: on High, rain costs +0.2 ms over dry weather. Dry weather costs +0.3 ms over weather off, but the paired runs fell on both sides of zero, so re-measure that on a quiet machine.
  - No `discard`. Transient effects set N8AO's `treatAsOpaque`.
- **Trees: over budget in places.**
  - Tree draws fell from 43 to 14–16 in every view.
  - Leaf fragments that survive the alpha test fell from 2.76 to 0.41 per pixel.
  - GPU time per frame, before → after:

    | Preset | park-west | wood |
    |---|---|---|
    | High | 38.8 → 40.0 ms (+1.2) | −0.4 ms |
    | Medium | +0.4 ms | +0.6 ms |
    | Low | −0.2 ms | 5.6 → 6.7 ms (+1.0) |

  - High totals drift by ±4 ms between runs.
  - The extra cost is vertex work: the geometry isn't indexed, and each instance is padded to the largest tree in its draw.
  - Proposed fixes:
    - indexed corners;
    - per-frame CPU culling of the mid and far rings;
    - a lighter near tier on Low.
  - Not checked yet: popping or shimmer between distance tiers while moving.
  - **Recommendation:** if 60 fps on High is the target, hold back `vegetation.js`, `src/world/trees/*` and the two `osm.js` hunks until the vertex fixes land. Weather, football feel and AO-on-indirect don't depend on the tree changes.

## Screenshots

All in `docs/screenshots/graphics-pass/`:
- `pair-*.jpg` and `crop-*.jpg`: first pass
- `weather-{dry,rain}-{high,medium}-*.png`
- `trees-{before,after}-{high,medium}-*.jpg`

## Known gaps

- `weather.overcast` and `weather.wetness` are exposed, but nothing reads them yet. They need wiring into `Atmosphere.js`. Until then a shower looks like a sun-shower, and wet paths glare when you look into a low sun.
- Sunlit grass is still only about 2.2× brighter than shaded grass. Clear sun should give about 5.8×.
- Leaf shadows stay still on purpose, so the shadow cache keeps working.
- `smoke.mjs` has 3 failures (character switch, quality cycles, Esc opens menu). They were already failing before this work.
- Our GPU runs overlapped the perf session's benchmarks twice: a probe that kept rendering, and a 22:19 `measure.mjs` run. We discarded the numbers from both.
