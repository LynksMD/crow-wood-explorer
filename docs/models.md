# Park models (Blender)

Most of the world is generated from map data in code. The pieces players notice most around the park are hand-made models, built and textured in Blender:

| Model | File | Where it's used | Triangles | Atlas | Reference |
|---|---|---|---|---|---|
| Youth shelter ("the hut") | `youth_shelter.glb` | `shelter` extra (Bongs end) | 7,650 | 2048 | 2025 aerial (octagon, about 4.6 m, blue roof); July 2015 Street View, zoom-5 crop (shallow blue roof, wide eaves, dark-blue posts and barred panels). Bench and panel heights estimated; construction details are typical, not seen (see below). |
| Quarter pipe | `skate_quarter.glb` | `skate_ramp` extra, `"style": "quarter"` | 5,678 | 2048 | Same crop: galvanised box with a tall mesh guard rail on the deck. Aerial: about 4.5 × 2.2 m, face to the south. Height 1.2 m and transition radius 1.6 m estimated. Placed twice, as the two matching sides of the mini ramp. |
| Kicker | `skate_kicker.glb` | not loaded: no `"style": "kicker"` ramp is left on the map | 488 | 1024 | Out of `MODEL_NAMES` since the Bongs mini ramp became two matching quarter pipes; add it back there if a kicker returns. |
| Cage goal | `cage_goal.glb` | both goals of the football cage | 3,618 | 1024 | 2026 photo of the courts (yellow posts, basketball posts) and your description. |
| Gate pier | `gate_pier.glb` | every `park_gate` (Bongs and south entrances) | 868 | 1024 | 2015 and 2025 Street View: red-brick piers with pale stone caps. |
| Park bench | `park_bench.glb` | every bench (instanced) | 1,716 | 1024 | Generic UK park bench, same footprint as before. |
| Cage railing bay | `cage_rail.glb` | every bay of the football cage's railing, stretched post to post | 684 | 512 | 2026 photo (low blue vertical-bar railing); build as the playground's blue railing in 2021 Street View. |
| Cage post / corner post | `cage_post.glb`, `cage_post_tall.glb` | the cage's yellow posts (1.25 m; 2.0 m at the corners) | 604 each | 512 | 2026 photo (chunky yellow posts, taller at the corners). |
| Litter bin | `litter_bin.glb` | every `bin` prop (instanced), plus one by the cage exit | 1,314 | 512 | Same dark-green hooded bin with a gold band as the old procedural one. A bin at the courts is in the 2026 photo; its exact spot isn't known. |
| "No dogs" sign | `court_sign.glb` | on the cage railing beside the first goal's exit | 825 | 512 | A no-dogs sign at the courts is in the 2026 photo; its size, mounting and exact spot are estimated. |
| Playground gate leaf | `swing_gate_leaf.glb` | the self-closing playground gate (it swings) | 1,012 | 512 | Your description; yellow like the play-area gate in 2015 Street View. |

Not modelled, on purpose:
- **Signs.** The legible ones (the "20 ZONE" sign, street plates, the "crow wood park" panels on the pavilion) need the game's text atlas for their lettering.
- **Repeated or distant scenery** (garden fences, lamp posts, railings, houses) stays generated: there are thousands of them.

## Park detail pass (December 2026)

A second pass on the pieces that make the park recognisable, keeping the game's look (chunky, readable shapes) but with believable construction and wear:

- **Football cage.** The railing and posts were procedural (a textured quad and plain boxes). They're now models:
  - **Railing bays:** flat top rail, bottom rail about 0.1 m up, 21 mm round bars about 110 mm apart, and end stiles.
  - **Posts:** 120 mm box-section posts on bolted base plates, with fin plates the bays bolt to and black caps.

  `park.js` fits one bay between each pair of posts (`railBays`), and fits the bays on the angled panels beside the exits too. The collision is unchanged: `FenceKit.run(..., { draw: false })` still adds exactly the same wall segments, and courtPosts the same post circles.
- **Cage goal:**
  - bolted base plates and domed post caps;
  - a support frame behind the backboard;
  - a backboard with a red target outline, corner bolts and a few faint ball marks;
  - a ring on a bracket with braces;
  - a zig-zag galvanised chain net instead of white strings.
- **The hut:**
  - profiled roof sheet (ribs) with hip cappings and a drip edge;
  - rafters and a purlin ring under the roof, knee braces at the eaves;
  - round posts on bolted base plates, round-bar panels;
  - three-slat benches on cantilever brackets;
  - a low concrete base, 3 cm high.

  Collision shapes are unchanged.
- **Quarter pipe:**
  - a smoother transition (20 steps, same profile as `landmarks.js`);
  - riding sheet overhanging recessed side cheeks, with an angle-iron frame, braces and skid runners;
  - a steel toe plate;
  - a 60 mm coping on a welded support;
  - a guard rail of 48 mm tube with top, mid and bottom rails, bar infill and flanged posts;
  - three graffiti tags on the face.

  Collision is unchanged.
- **Kicker:** the same build in small.
- **Bench:** splayed legs with a stretcher, a scrolled armrest and a back that leans back. Same footprint and seat.
- **Path edging** (`surfaceMaterial.js`, `parkpath`), in the shader with no geometry:
  - paler precast concrete edging in ~915 mm units with joints;
  - a dark line where the tarmac meets it;
  - grass and grit creeping onto the outer edge;
  - grime on the tarmac near the edges, and the odd patch repair.

**Approximations:**
- The hut's roof ribs, rafters, bracing and bench build, and the ramps' frames, are typical of steel youth shelters and modular galvanised ramps. The references are too small or old to show them.
- The graffiti shapes are invented. The 2015 crop only shows that one unit's face had tags.
- The no-dogs sign and the cage bin are placed by the first goal's exit; their real spots aren't known.
- The cage railing's blue is the colour the game already used.

## How they're made

[`tools/blender/build_models.py`](../tools/blender/build_models.py) builds every model from numbers in the script, bakes its materials and exports one GLB each:

```bash
npm run fetch:bake-textures   # once: the CC0 source textures (assets/textures-src, ~40 MB, not committed)
npm run models                # = Blender -b --python tools/blender/build_models.py  (about 3 minutes on an M-series GPU)
CROW_QUICK=1 npm run models   # quarter-size atlases, few samples: for trying changes; don't ship these
CROW_ONLY=gate_pier,park_bench npm run models   # rebuild just these
```

It writes:
- `public/models/<name>.glb`: what the game loads (mesh, collision and the baked maps as WebP);
- `assets/blender/bake/<name>_{col,orm,nrm}.png`: the baked maps (regenerated, not committed);
- `assets/blender/crow_wood_props.blend`: the models with their source materials, one collection each, for editing by hand.

Tested with Blender 5.3. On another OS, change the path in `package.json`.

### The pipeline

1. **Geometry** from the numbers in the script. Boxes and bars get bevel weights; a Bevel modifier (2 segments, up to 15 mm, hardened normals) rounds their edges so they catch the light like rolled steel, brick and timber do. Tubes are smooth-shaded, everything else flat with sharp edges.
2. **UV atlas:** smart project + pack, a few texels of margin.
3. **Bake** (Cycles, GPU if there is one) from the source materials into three maps on the atlas:
   - base colour,
   - ORM: R ambient occlusion (against a ground plane), G roughness, B metalness,
   - a tangent-space normal map.
4. **Export:** one glTF material per model using the baked maps, with tangents, WebP at quality 92, single-sided.

### Source materials

Each `crow_<name>` material is a procedural recipe (`MATS` and the recipe functions at the top of the script), some over CC0 photo-scanned textures from [Poly Haven](https://polyhaven.com):

| Recipe | Used for | What's in it |
|---|---|---|
| `paint` | hut frame, panels, roof; goal posts; gate leaf; bench ends | Slightly mottled paint with real scratch roughness (`blue_metal_plate` scan), orange-peel bump, chips on edges and the odd spot showing bare galvanised steel or rust (or a set undercoat colour). |
| `galv` | ramp cheeks, frames, rails | Hot-dip galvanised spangle, dull zinc patina, white-rust streaks. With `seams`: sheet joints every 1.22 m with bolt heads. With `ride`: rubber wheel marks along the line you ride, and a polished lane. |
| `plate` | quarter-pipe deck | Diamond tread plate (`metal_plate` scan, 0.5 m tile) re-toned to galvanised. |
| `steel` | coping | Bright steel worn smooth by grinding. |
| `brick` | gate piers | `red_brick` scan at true size (1.4 m tile, 65 mm courses), with a darker engineering-brick plinth and algae near the ground. |
| `stone` | pier caps | Concrete scan re-toned to pale reconstituted stone, with lichen. |
| `wood` | bench slats | `fine_grained_wood` scan, grain along the slats, silvered by the weather. |

Every recipe also gets **grime**: dirt in sheltered corners (from ambient occlusion), splash-back near the ground and faint rain streaks.

Conventions:

- **Units and axes.** Metres. The script writes in game coordinates (x right, y up, z towards the model's front) and converts to Blender's Z-up; the glTF exporter converts back. The shelter's open front, the ramps' riding face and the goal's ring side are all towards +z, so `rotation` in `location.config.json` means the same as before.
- **One root empty per model,** named after it, with a `crow` custom property (JSON) giving its native size, e.g. `{"radius": 2.3}` or `{"width": 4.5, "length": 2.2, "height": 1.2}`. The game uses it to fit the model to the size in the config, so one model serves every placement.
- **Materials** are named `crow_<name>` (`navy_steel`, `galv`, `yellow_paint`, `brick`, …), defined once in `MATS` at the top of the script. Change a colour there and every model using it changes on the next bake.
- **Collision** is part of the model: invisible objects named `COL_box_*` (scaled unit cubes) and `COL_cyl_*` (unit cylinders). In the game:
  - a box becomes wall segments up to its top (a thin box becomes one centre line);
  - a cylinder becomes a post;
  - a `climb` custom property set to 1 makes a box vaultable.

  Models whose collision is gameplay (the cage goal's mouth and exit, the swinging gate) say `"collision": "game"`, and the game keeps handling it in code.
- **Every model is built at the origin.** The bake hides the others while it bakes one.
- **The ramps' riding surface** (the bit you run up) is a height profile in `landmarks.js`. The model is built to the same profile, so if you reshape the curve, change both.

## How the game loads them

[`src/world/models.js`](../src/world/models.js) loads every GLB before the world is built ("Loading park models" on the loading screen):

- **Recording placements.** While the world is built, `models.get(name)` returns the model and `M.place(x, z, rot, { sx, sy, sz, y })` records a placement. `rot` is three.js `rotation.y`, and the scale fits the model to the configured size. `M.addColliders(collision, x, z, rot, scale)` adds its collision at the same spot.
- **Drawing.** `World.build()` then calls `models.buildMeshes()`, which draws every placement of a model as one `InstancedMesh`: one draw call per model (plus its shadow pass), however many there are. Like the rest of the world, these are split into map tiles for culling.
- **Moving parts.** Something that moves (the gate leaf) uses `M.mesh({ sx, sy })`, a standalone copy sharing the geometry and material.
- **Materials.** These are standard three.js PBR materials with the baked maps (base colour, roughness, metalness, AO, normal). Anisotropic filtering is the same as the ground's.

**Fallback:** if a model file is missing or fails to load, the console says so and the game builds its old procedural version. `?nomodels` in the address forces that, for comparing looks and speed.

## Checked in the game (14 December 2026)

- **Looks:** close-up screenshots on High of each model in place (hut inside and out, quarter pipe, kicker, goal, Bongs gate piers, bench), compared with the flat-coloured versions.
- **Collision** (headless Chrome, Medium):
  - the hut's back panels stop you, and you can walk in through its open front;
  - you ride up the quarter pipe's face to the deck (1.2 m);
  - the ramp's back stops you.
- **Performance** at the Bongs end with the hut, both ramps and the gate in view (Medium, 1280×800, DPR 1, headless Chrome on an Apple M4 Mac):

  | | Draw calls | Triangles | fps |
  |---|---|---|---|
  | Baked models | 845 | 1,103,390 | 59.3 |
  | `?nomodels` | 837 | 1,030,944 | 55.3 |

  The fps difference is noise; the cost is 8 draw calls and about 70,000 triangles.
- **Downloads:** 4.2 MB for all seven GLBs. **GPU memory** for their textures is about 200 MB once mipmapped (each 2048 model about 67 MB, each 1024 about 17 MB).

### Detail pass, checked 14 December 2026

These checks compared two frozen builds of the same working tree: one before the detail pass and one with only its files changed. Both ran in headless Chrome at 1280×800, DPR 1, on an Apple M4 Mac.

- **Collision:** every wall segment and post within 60 m of the cage and 25 m of the Bongs end was dumped from both builds. All 105 wall segments are identical. The only new circle is the cage bin.
- **Walk tests,** passing in both builds:
  - the cage's long-side railing stops you, and the climb prompt shows there;
  - you can walk in through the exit beside the goal;
  - the goal's mesh back stops you;
  - the hut's back blocks you, and you can walk in through its front;
  - you ride up the quarter pipe, and its back stops you;
  - `B` starts Once Bounce in the cage.

  There were no page errors.
- **Size:** downloads are now 5.2 MB for all twelve GLBs. The five new 512 atlases (colour, ORM and normal) add an estimated 20 MB of GPU memory, with mipmaps.

**Performance.** Each build ran 4 times, interleaved, with a fresh browser per run. There were two spots:

- the Bongs end, at (−20, −40) looking west;
- 14 m out from the cage's centre, looking along it.

These runs had the frame-rate cap off, so the cost of each frame shows. Each cell is the mean, with the range across the 4 runs in brackets:

| Run | Bongs end fps | Cage fps | Cage triangles | Cage draw calls |
|---|---|---|---|---|
| High, before | 55.4 (53.0–58.2) | 61.0 (58.9–64.6) | 1.22 M | 823 |
| High, after | 54.6 (52.3–57.5) | 59.8 (57.6–62.2) | 1.28 M | 837 |
| Medium, before | 97.2 (97.0–97.5) | 95.0 (90.4–101.0) | 1.08 M | 799 |
| Medium, after | 96.9 (95.8–97.4) | 96.9 (93.6–98.8) | 1.15 M | 834 |

- The High differences (−1 to −2%) are inside the run-to-run ranges.
- Medium shows no measurable difference.
- With the normal frame-rate cap on Medium, both builds held 60 fps at both spots.
- At the Bongs end, draw calls stayed at 764 on High. On Medium they went from 737 to 710, probably because bins are now instanced.

## Replacing or improving a model

- **Small change** (a size, a colour, more bars): edit the numbers in `build_models.py` and run `npm run models` (or `CROW_ONLY=<name>`).
- **New model:**
  1. Write a function in the "the models" section using `Builder` (`box`, `bar`, `tube`, `face`, `solid`), `col_box`/`col_cyl` and `MATS` names.
  2. Add the function to `MODELS` and give the model an `ATLAS` size.
  3. Add the name to `MODEL_NAMES` in `models.js`, and place it with `models.get('<name>')?.place(...)`, keeping a procedural fallback.
- **Hand-modelled replacement:**
  1. Open `assets/blender/crow_wood_props.blend`. Model inside the model's collection and keep:
     - the root empty's name and its `crow` property;
     - the front towards −Y in Blender (+z in the game);
     - the origin at ground level;
     - `COL_*` objects for anything that should block you;
     - **one material** with base colour, ORM and normal maps on one UV map.
  2. Export just that collection as **glTF Binary (.glb)** to `public/models/<name>.glb`, with:
     - **Include → Custom Properties** ticked;
     - **+Y Up** on;
     - **Tangents** on;
     - images as WebP.
  3. Take the model out of `MODELS` in `build_models.py`, or the next `npm run models` will overwrite its GLB.

Budgets that keep the game fast:
- **One material and one mesh per model:** each model is one instanced draw call.
- **Triangles:** up to about 2,000 for anything repeated a lot, and up to about 8,000 for a one-off landmark. Instancing makes the count cheap; the bevels are most of it.
- **Atlas:** 2048 only for the big walk-in pieces (hut, quarter pipe), 1024 for anything you get close to, 512 for small parts. Each 2048 atlas costs about 67 MB of GPU memory once mipmapped (3 maps), and each 1024 about 17 MB.

## The Sur-Ron (December 2026)

Every Sur-Ron is `public/models/surron.glb`, built by `npm run surron` (`tools/blender/build_surron.py`; `-- --render DIR --scheme crowy` also renders it). It's a moving vehicle, not a placed model, so it works differently from the ones above:

- **Four nodes:** the frame, the steering (fork, bars, number board, front mudguard) and the two wheels. `src/game/bikes/surron.js` turns the steering into the steering axis' frame from `FIT.surron` (`src/game/bikes/types.js`), and the build is made round those touch points, so change both together.
- **No textures.** Material names are roles (frame, anodised, seat, rubber, graphics…). The game paints each bike's vertex colours from its colour scheme (`SURRON_SCHEMES`, which must match `SCHEMES` in the build script), and an `aRM` attribute carries roughness, metalness and glow. Every Sur-Ron shares one material: 4 draw calls a bike. About 48k triangles.
- **Schemes:** `crowy` (blue frame and rims, orange anodised parts: the two nearest the park), `raw`, `stealth`, `acid`, `red`, `purple`. A bike's `"scheme"` in `location.config.json` → `bikes` picks one (default `raw`).
- **Fallback:** if the GLB doesn't load (or `?nomodels`), the old procedural Sur-Ron is built.
- Tests: `src/game/surron.test.mjs` (every scheme, wheel size and ground contact, the grips, seat and pegs where `FIT` says, and the nearest two are `crowy`), `tools/perf/biketest.mjs`, `tools/perf/ownertest.mjs`.
