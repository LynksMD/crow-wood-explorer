# Characters

Everything about the people you can play as: the menus, the stats, and how a friend's photos become a playable, animated 3D character.

## The quick version: adding a friend

1. `npm run new-character -- sam "Sam" --height 1.78` scaffolds the files.
2. Put their photos in `assets/characters/sam/refs/`. They stay on your machine: see [Reference photos are private](#reference-photos-are-private).
3. Fill in `assets/characters/sam/model.json` (hair, clothes, colours) from the photos, as in [Turning photos into a spec](#turning-photos-into-a-spec).
4. `npm run characters -- sam`, then `npm run check-character -- sam`.
5. Add Sam to `public/characters/characters.json` with a `tagline`, a `bio`, `stats`, `"portrait": "sam/portrait.png"` and `"model": "sam/model.glb"`.
6. `npm test` checks the entry: ids, stat ranges and budget, and that the files exist. Refresh the game: Sam is on the character screen.

## Modes and the character screen

The menu (`src/ui/Menu.js`) is a few steps, one at a time:

| Step | What's on it | Where it goes |
|---|---|---|
| **Modes** | Resume (once you're playing), **Free Roam**, **Story Mode** (*Coming soon*), **Online** | a mode → the character screen |
| **Characters** | a card per playable character (portrait, or a render of the model), a turning 3D preview (drag to spin), tagline, bio, stat bars | **Play as …**: Free Roam starts; Online goes on to the lobby form |
| **Online** | name, create a lobby, or join with a code | into the lobby |

- `C` or the **Change** button opens the character screen mid-game ("Change character" mode). Picking someone swaps your model and stats on the spot. Online, the other players see the change.
- An invite link (`?room=CROW-XXXXX`) goes straight to the character screen with an "invited" note, then to the lobby form with the code filled in.
- **Adding a mode:** add it to `MODES` in `src/ui/Menu.js`, add a `btn-<id>` button to `#step-modes` in `index.html`, and handle the new `mode` in `menu.onPick` in `src/main.js`. `available: false` shows it greyed out with its badge, as Story Mode is now.
- The last character you picked is remembered in the browser (`localStorage` key `explorer.character`). The first time, `"player"` in `characters.json` is selected.

## Stats

Every character has seven stats from 0 to 10, in `characters.json`:

```json
"stats": { "pace": 5, "stamina": 6, "hops": 5, "touch": 8, "power": 6, "brawl": 5, "hunger": 6 }
```

**6 is average** and plays exactly as the game did before stats existed. The seven may add up to **42 or less** (`STAT_BUDGET`), so a 9 somewhere costs points elsewhere. `npm test` rejects a character over budget or out of range. Missing stats count as 6.

**Legends** skip the budget: `"legend": true` on a character lets its stats add up to anything (still 0–10 each). Bobby has Pace, Stamina, Strength and Brawling at 10. Patrick, the game's admin, has every stat at 10 except Hunger, which stays at 6 (above 6 is a drawback: you get peckish). Keep it rare, or the budget stops meaning anything.

**The admin:** `"admin": true` (Patrick only) makes the character's name glow gold on the character card and detail panel. Anyone can play as Patrick, but the gold player name goes with the admin **account**, not the character: only someone signed in to an account in `ADMIN_ACCOUNTS` (`shared/protocol.js`: `Patrick`) gets the gold name on the HUD, over their head online and in the lobby list, whichever character they play. Online, the lobby server sets it from the signed-in account (`admin: 1` in `welcome` and on each player), so it can't be faked from the browser (`.admin-name` and `.label-admin` in `src/style.css`).

| Stat | Changes | At 0 | At 6 | At 10 |
|---|---|---|---|---|
| **Pace** | walking and sprinting speed | ×0.79 | 4.2 / 8.5 m/s | ×1.14 |
| **Stamina** | how long you can sprint from a full bar, and how long the bar takes to refill | 4 s / 12 s | 16 s / 9 s | 24 s / 7 s |
| **Hops** | take-off speed (jump height goes with its square), and fence-climb time | ×0.76 / ×1.36 | ×1 | ×1.16 / ×0.76 |
| **Touch** | Once Bounce: width of the *Perfect* timing band, how far returns stray from the aim; reach for kicking the ball | ×0.58 / ×1.42 / ×0.82 | ×1 | ×1.28 / ×0.72 / ×1.12 |
| **Strength** (`power`) | how hard you kick the ball in free roam | ×0.64 | ×1 | ×1.24 |
| **Brawling** (`brawl`) | punches and kicks on people: how far they're thrown (`mods.hit`), and how many punches in a row floor them (`mods.knockdown`) | ×0.52, 4 | ×1, 3 | ×1.32, 2 |
| **Hunger** (`hunger`) | above 6 you get *peckish* after a while without food (`mods.peckishAfter`), and sprints last only 60% as long until you eat. Buying anything at a counter (shop, chippy, pub) counts as eating: it refills stamina by `mods.feed` and resets the clock | never peckish, refills 25% | never peckish, refills 70% | peckish after 2 min, refills 100% |

- **Sprinting** (`Shift`) drains stamina, and anything else refills it. The bar next to your name shows only while it isn't full. Run it to empty and you're *winded* (the bar turns orange): no sprinting until it's back to 30%.
- All the numbers come from one function, `modifiers()` in `src/characters/stats.js`. The player gets them as `player.mods` when its character is set (`Player.setCharacter` → `setStats`), and `Football.js` reads `player.mods.timing`, `.accuracy`, `.reach` and `.kick`. Punching and kicking people (`src/game/Brawl.js`, being built in the kick-punch work) should scale its push by `player.mods.hit` and use `player.mods.knockdown` in place of `COMBO_DOWN`. Until then, Brawling shows on the character screen but changes nothing. Lano, the CPU opponent in Once Bounce, isn't affected by stats.
- **Online:** each player's stats only change their own movement and kicks. The fastest possible character (Pace 10, 9.7 m/s) is inside the server's speed check (13 m/s), and a test keeps it that way.
- **Adding a stat** (say *Driving* for the cars, or *Charm* for Story Mode):
  1. Add it to `STATS` in `stats.js`, with a label and what it affects (shown on the character screen).
  2. Return a multiplier for it from `modifiers()`, and use that multiplier wherever it applies.
  3. Give every character a value, and decide whether `STAT_BUDGET` should go up (each new stat at average adds 6).

## A character's own things: Shep's van and tent

Play as Shep and his red van with the white racing stripes is parked near you (kerbside on the
nearest road, or on the grass). It's his, so F gets straight in with no breaking in. Wander more
than 160 m from it, or travel by the map, and it turns up near you again. Switch to someone else
and it goes with Shep. The tent lives in the boot: at the back of the van, F lifts the tailgate
and pitches the tent on clear grass beside it, with the camp table and chair. Inside the tent, F
has a kip (stamina full). Next to it, F packs it away again.

- Code: `src/game/shepVan/` (`model.js` builds the van, `tent.js` the tent, `ShepVan.js` the
  rules, `spots.js` where they go). `src/game/Vehicles.js` takes one-off vehicles through
  `vehicles.extraSlots` (their own model and size, id 2990 online). Tests are in
  `src/game/shepVan.test.mjs` and `tools/perf/shepvantest.mjs` (in the browser).
- The plate is Shep's real registration, `WA69 SMV`. He gave permission for it (2026-12-16). The
  badge is a plain round one (no maker's logo), and there's nothing on the dashboard.
- The van is 4.9 m long (`VAN.k` squeezes the drawn model). The tent shows only in your own game,
  not online.

## How the game plays the models

`src/characters/model.js` loads a character's `model.glb` once and gives every player, NPC, online player and character-screen preview its own copy: own skeleton and animation mixer, with the meshes shared.
- **States, every frame:** climbing a fence → `Climb`; a held pose → that clip; in the air → `Jump`; otherwise on foot. States cross-fade by weight over 0.18 s (0.1 s on touchdown), and every clip's weight adds up to 1, so the bind pose never shows through.
- **On foot, `Idle`, `Walk` and `Run` play together**, weighted by speed:
  - Idle → Walk over 0.15–0.9 m/s;
  - Walk → Run from 30% to 75% of the way between the two reference speeds.

  Walk and Run share one step phase, so the feet stay in step through the blend; the builder keys both from the same planted-foot timing.
- **Footfalls:** `character.phase` grows by π per footfall, with a foot landing at every multiple of π (left foot at phase 0 of Walk and Run, right at 0.5). It only advances while on foot and moving. Footstep sounds use it, the same as the simple styles' walk cycle. The cycle rate follows the actual ground speed, so a Pace 10 character's legs keep up with the ground.
- **Jumps and landings:**
  - A jump plays `Jump` from the take-off.
  - Walking off an edge skips straight to the air pose. A moment off the ground (a kerb, 0.1 s) doesn't show it at all.
  - On touchdown the knees dip: `Crouch` is blended in for 0.36 s. The dip is deeper the harder the landing and softer at a run.
  - Pass `vy` (vertical speed) to `character.update` for this. Without it, the fall is guessed from the time in the air.
- **Lean, on top of the clips:**
  - the body banks into turns, about half the lean a real runner needs, at most 15°;
  - it leans forwards when speeding up and back when pulling up;
  - the head looks into a turn and stays a little more level than the body.

  All of it comes from how speed and facing change, so NPCs and online players get it too. Poses and climbing turn it off.
- **One-off clips:** `character.trigger('Kick')` fades a clip in over whatever is playing (0.08 s) and back out over its last 0.2 s. The game triggers `Kick` for free-roam kicks and Once Bounce returns. `Wave` is there for later.
- **Tests:** `src/characters/rig.test.mjs` runs all of this headless on Lano's GLB (`friend`) (`npm test`).
- **Held poses** (playground equipment, cars): `character.update(dt, { pose: 'Sit', rate })` holds a pose clip instead of the walk cycle. The poses are `Sit`, `Hang`, `Slide`, `Skate`, `Push`, `Pull`, `Jiggle`, `Crouch`, `Crawl` and `Climb`. Two poses map to other clips (`poseClip()` in model.js). `Climb` as a pose means going up a ladder, net or frame, so it plays the `Ladder` loop; the `Climb` clip itself is the 0.6 s fence vault, and holding it froze the model upright, gliding up the frame. `Hang` while moving along the monkey bars plays `Bars`. The moving cycles (`Ladder`, `Crawl`, `Bars`) run at `rate`: the game sets it from the climbing speed, and makes it negative to climb down or go back along the bars. A missing clip falls back to a near one (Ladder → Climb, Bars → Hang, Pull/Jiggle → Push, Hang → Climb, Slide → Sit, Crawl → Crouch, the rest → Idle).
- **Interaction one-shots:** `character.trigger('Use')` reaches out and back (gates, shop doors, the counter), and `trigger('Wave')` plays when you talk to someone; they wave back. The simple styles do a version of these too (an arm on cartoon and photo-head bodies, a hop on a cut-out).
- **Height:** the model is scaled to the `height` in `characters.json`, so it can differ from the spec's. Walk and Run reference speeds scale with it.
- **If the GLB is missing or broken,** the console says so and the character falls back to its `style` (`standee`, `head` or `cartoon`). Keep a sensible `style` on every character with a model.
- **The character screen** shows `portrait` if it's set and the file loads. Otherwise it renders a head-and-shoulders still from the character itself (`CharacterPreview.thumbnail`), so placeholders get a picture too.

## Building the 3D model (Blender)

Every playable character can have a rigged, animated, cartoon-style 3D model, built in Blender from a short spec. One command makes the model and the select-screen pictures.

| File | What it is |
|---|---|
| `assets/characters/<id>/model.json` | The spec: height, build and look (committed) |
| `assets/characters/<id>/refs/` | Reference photos. **Git-ignored. Never commit them** (see below). |
| `public/characters/<id>/model.glb` | The model the game loads |
| `public/characters/<id>/portrait.png` | 512×640, transparent background, head and shoulders, 3/4 view |
| `public/characters/<id>/fullbody.png` | 512×1024, transparent background, full body, 3/4 view |

### Adding a friend

```sh
npm run new-character -- sam "Sam" --height 1.78   # scaffolds the spec and folders, prints the characters.json entry
# put photos in assets/characters/sam/refs/, then edit assets/characters/sam/model.json
npm run characters -- sam                           # build model.glb + portrait.png + fullbody.png
npm run check-character -- sam                      # verify the GLB against the game's contract
```

Then add the printed entry (`"model": "sam/model.glb", "portrait": "sam/portrait.png"`) to `public/characters/characters.json`. The scaffold never edits that file.

Other ways to run it:
- `npm run characters` builds every spec.
- `npm run characters -- sam --no-renders` rebuilds only the GLB (a few seconds).
- `npm run characters -- sam --contact /some/dir` also renders a contact sheet of animation frames, for checking the clips.
- `npm run characters -- sam --face /some/dir` also renders face close-ups (front, 3/4, side), for working on a likeness.
- `npm run characters -- sam --detail /some/dir` also renders outfit close-ups (`sam-detail-chest`, `-back`, `-feet`, `-feet-side`, `-cap`), for checking clothing detail.
- `--blend` also saves `assets/characters/sam/model.blend` (git-ignored), to open in Blender.

The first render of a session takes a minute or more while EEVEE compiles its shaders; after that it's about 30–60 s per character.

The builder exits non-zero and names the field when a spec is bad, e.g. `look.hair.style must be one of short, curly, ...`.

### Reference photos are private

This repository is **public**, and the reference photos are of real people. `assets/characters/*/refs/` is in `.gitignore`, so photos dropped there stay on your machine.
- Don't move them anywhere else in the repo.
- Don't put a real photo in `public/` (everything there is deployed).

The spec's `notes` field is committed, so keep it to a description of what the model should look like ("short dark hair, round glasses, usually in a grey hoodie"). No surnames, addresses or anything else personal.

### The spec

```jsonc
{
  "id": "friend",              // = the folder name; lower-case letters, digits, - and _
  "name": "Lano",              // display name
  "height": 1.85,              // metres (1.0–2.3). The model's bounding box, hair included, is exactly this tall.
  "build": "average",          // "slim" | "average" | "broad"
  "headScale": 1.0,            // 0.8–1.3: bigger = more cartoony
  "notes": "what the reference photos show (not used by the build)",
  "look": {
    "skin": "#efc6ab",         // colours are "#rrggbb"
    "eyes": "#7590a0",         // iris
    "brows": "#5a3a26",        // default: hair colour
    "lips": "#b0645e",         // default: a darker shade of the skin
    "cheeks": null,            // or "#e0695c": soft rosy cheeks
    "real": false,             // true: real proportions, a modelled head at real size (not the cartoon's big one) on the "real" body
    "freckles": false,         // a dusting of freckles over the nose and cheeks; or a density 0–3 (true = 1).
                               //   Above 1 they're darker and spread over the forehead and onto bare legs too
    "face": {                  // optional; leave it out for the plain cartoon face
      "jaw": 1.0,              // 0.8–1.4: width of the lower face (higher = rounder)
      "eyes": 1.0,             // 0.7–1.2: eye size
      "lids": 0.0,             // 0–0.6: upper lids over the eyes, with a lash line
      "brow": null,            // or { "arch": 0.5, "weight": 1.0 }: tapered, arched brows
      "nose": 1.0,             // 0.8–1.5: nose size (adds nostril wings when set)
      "ears": 1.0,             // 0.8–1.4: ear size
      "earsOut": 0.0,          // 0–1: how far the ears stick out
      "smile": "smile",        // "smile" | "grin" (open, teeth showing) | "flat" | "smirk" (closed, right corner up)
      "braces": false          // braces on a grin
    },
    "hair": { "style": "curly", "color": "#5e3d27", "volume": 1.0, "fringe": null },
        // style: short | curly | long | buzz | bald | ponytail | bun | quiff | crop | mop
        // crop: a short textured top with a fringe of locks, faded back and sides
        // mop: a short cut, close sides with the ears showing, the top combed into one smooth swoop from a right parting across the forehead to the left temple (Patrick)
        // volume 0–2: how much it stands up (curly, short, quiff)
        // fringe: "swept" (short, quiff): a heavy fringe swept from a right parting to the left brow; under a cap it hangs out below the front
    "beard": null,             // or { "style": "stubble" | "short" | "full" | "moustache" | "goatee", "color": "#...", "weight": 1.0, "width": 1.0 }
                               //    weight 0.3–1.5: how thick the moustache line is (0.5 = thin and wispy)
                               //    width 0.8–1.6: how far it reaches (1.3 = broad, out past the mouth corners)
    "glasses": { "color": "#2c2c31", "shape": "square" },   // or null; shape: square | round
    "hat": null,               // or { "style": "cap" | "beanie" | "balaclava", "color": "#...", "pompom": false, "patch": null, "embroidery": null }
                               //    balaclava: knitted, the whole head and neck, an eye slot; no hair, beard, ears or mouth
                               //    patch: cap only, a coloured logo patch on the front of the crown (e.g. "#c8262c")
                               //    embroidery: cap only, four colours ["#wheels", "#rider", "#skin", "#bike"]: an embroidered motorbike and rider
    "outfit": {
      "top": "blazer",         // tshirt | hoodie | shirt | blazer | jacket | puffer
      "shirt": "#a9cbee",      // t-shirt / shirt colour, and the shirt under a blazer, jacket or puffer
      "jacket": "#1f2438",     // hoodie / blazer / jacket / puffer colour
      "lining": null,          // puffer only: the lining along the open front (e.g. "#ec7a24")
      "trim": null,            // jacket only: coloured piping down both sides of the zip (e.g. "#d42a32")
      "zip": null,             // jacket only: a coloured zip, wide tape and a pull (e.g. "#d8262e"); default plain metal
      "openNeck": false,       // jacket only: unzipped a little, the shirt showing in a V at the throat
      "livery": null,          // jacket only: team-kit graphics, { "panel", "stripes", "logos", "emblem": [red, gold] }:
                               //   a diagonal panel, a fading column of speed stripes down the right front,
                               //   sponsor lettering on the chest and right sleeve, a badge on the right shoulder
      "fit": "regular",        // or "baggy": oversized, fuller in the body and sleeves, a little longer
      "hood": null,            // puffer: the hood bunched behind the neck; jacket: hood down, this colour lining the collar
      "collar": null,          // jacket only: "high", a funnel collar zipped to the chin (the hood rolled up behind it)
      "quilted": false,        // jacket only: stitched horizontal baffles, a quilted hybrid
      "chestZip": false,       // jacket only: a zipped chest pocket on the left
      "sleevePatch": null,     // jacket only: a two-colour badge on the outside of the left sleeve (e.g. ["#6f4434", "#8c877c"])
      "tie": "#7e1f2e",        // or null (shirt and blazer)
      "badge": "#8a2432",      // or null: a crest on the left chest (blazer, jacket, hoodie)
      "spaceDye": null,        // tshirt only: a space-dye marl, broken horizontal streaks in these colours over the shirt colour
                               //   (e.g. ["#161618", "#77777a", "#b4b4b6"])
      "tab": null,             // tshirt only: a small woven tab on the left chest (e.g. "#e8742a")
      "legs": "trousers",      // trousers | shorts
      "trousers": "#2d2f33",   // trousers or shorts colour
      "legStripe": null,       // shorts only: a reflective strip up the outside seam (e.g. "#d9dadc")
      "cuffs": false,          // trousers only: tapered joggers, ribbed cuffs at the ankle with the socks showing below
      "logo": null,            // trousers only: a small logo stroke on the left thigh in this colour
      "socks": "#f2f2f2",      // seen with shorts, or below cuffed joggers
      "footwear": "shoes",     // shoes | trainers | boots
      "shoes": "#18181a",
      "soles": "#f4f4f2",      // default: white for trainers, dark otherwise
      "accent": null,          // trainers: the side stripe; with toe, the bands beside the laces and the air units
      "toe": null,             // trainers: a layered runner, dark mudguard round the toe, graded panels, white laces
      "pods": false            // trainers: a running shoe on a sole of separate cushioning pods, with a heel tab
    }
  }
}
```

The examples are `assets/characters/friend/model.json` (Lano: curly hair, glasses, blazer, tie and badge), `assets/characters/bobby/model.json` (Bobby: the full `face` block, cheeks and freckles, crop hair, an open puffer), `assets/characters/shep/model.json` (Shep: a cap with a red patch, a thin moustache, a hoodie and joggers) `assets/characters/patrick/model.json` (Patrick: the `mop` hair, a broad moustache with `width`, a grin, a `spaceDye` tee with an orange `tab`, navy layered runners) and `assets/characters/ben/model.json` (Ben: heavy freckles, a swept fringe under a cap with embroidery, a smirk, a baggy team jacket with `livery`, shorts with a reflective strip, layered trainers). `assets/characters/surron-lad/model.json` is an NPC, not in `characters.json`: every Sur-Ron owner (`src/game/bikes/Owners.js`) is this lad: `real` proportions, a `balaclava`, a quilted jacket with a `high` collar, cuffed joggers with a `logo`, runners with `pods`.

### Turning photos into a spec

Pick colours from the photos: skin in good light, hair (the mid-tone, not the highlights), the clothes they usually wear. Then:
- **Height:** what they tell you. Most people are 1.6–1.9 m.
- **Build:** slim, average or broad. It changes the width of the shoulders, chest and limbs.
- **Hair:** pick the nearest style. `volume` pushes curls, quiffs and short hair up and out.

The model is a cartoon, so aim for "you can tell who it is from across the park", not a likeness. Build it, look at `portrait.png`, adjust, and build again.

For the face, the `face` block is where a likeness comes from: the shape of the smile, how heavy the lids are, the brows, nose and ears. `npm run characters -- sam --face /tmp/faces` renders front, 3/4 and side close-ups of the head (`sam-face-*.png`). They're for checking your work, so keep them out of the repo.

### Photo heads (Patrick)

A character can have a head built from a selfie video instead of the modelled one. Patrick's is: `"photoHead": {"dir": "photohead", "scale": 1.06}` in `assets/characters/patrick/model.json`.
- `dir` is a folder next to the spec. It holds:
  - `head.json`: the mesh parts in head coordinates;
  - `head.jpg`: a 2048×1024 texture atlas (face, skull, ears, hair shell);
  - `strands.png`: alpha-cut strands for the hair cards.

  They are made from the video, so they are committed. The video itself stays in `refs/`.
- `scale` sizes the head against the body (1.0 = the size measured from the video).
- With a photo head the builder also makes the body "real":
  - a slimmer frame;
  - a lower crew neck, tilted up at the nape;
  - a loose tee with separate sleeves;
  - textured cloth (a knitted space-dye marl and washed denim, made by the builder). The colours still come from the spec's outfit.
- The GLB then has textured materials too: `Face`, `Hair`, `HairCards` (alpha-tested), `Tee` and `Jeans`, besides `Body` and `Gloss`. The game gives the cloth the same shader as `Body` (`src/characters/realism.js`).

**Making one** (`tools/photohead/`): you need Python 3.12 with `mediapipe opencv-python scipy pillow numpy`, and macOS for the frame grab.
1. Film a slow selfie video, turning the head left and right, in even light. Portrait 1080×1920 (the scripts assume that size). Put it in `refs/`.
2. Make a work dir outside the repo. It needs a `venv/`, and an `mp/` folder holding these MediaPipe files:
   - `face_landmarker.task`;
   - `selfie_multiclass.tflite` (the 256×256 selfie multiclass segmenter);
   - `canonical_face_model.obj` (from mediapipe's `face_geometry/data`).
3. Copy `assets/characters/patrick/photohead/pipeline.json` into the new character's `photohead/` and adjust it:
   - `frames`: how many frames to grab;
   - `best`: the sharpest frontal frame, which owns the face texture;
   - `finalize`: skin and hair targets (linear sRGB), how much lamp light to take out, how wide the face blends into the plain skin;
   - `strands`: the hair card colour.
4. `tools/photohead/run.sh <id> refs/video.mov <work dir>`. A step number as the last argument restarts from that step. The steps are:
   1. frames;
   2. landmarks;
   3. averaged 3D face, cameras and masks;
   4. perspective cameras;
   5. raw hairline;
   6. hairline and hair shell fit;
   7. texture projection;
   8. texture clean-up and strand texture;
   9. export.
5. `npm run characters -- <id> --face /tmp/faces` and look at the close-ups.

The hairline shaping in `hairfit.py` (the fringe down to the brows, the hair over the tops of the ears) and the card mix in `geom.py` are tuned for Patrick's hair; change them for someone else's. `check_poses.py` renders a built model in any clips (Blender) to check the sleeves, shoulders and neck with the arms up.

### What's in the GLB (the contract with the game)

- **Axes and size:** glTF binary, +Y up, feet on y = 0, **facing −Z**, real height in metres.
  - The builder works in three.js coordinates and converts them for Blender (three.js (x, y, z) → Blender (x, −z, y)). The glTF exporter converts back, so the game sees the same numbers.
  - The character's right hand side is +X.
  - `npm run check-character` verifies the facing: the shoes stick out in front of the ankles, so it checks that the foot-skinned vertices average to z < 0.
- **Mesh and skeleton:** one skinned mesh, one skin, up to 4 bone influences per vertex. Weights blend smoothly at the elbows, knees and spine.
- **Bones:** `root` → `hips` → `spine` → `chest` → `neck` → `head`
  - `chest` → `shoulder_L|R` → `upper_arm_L|R` → `forearm_L|R` → `hand_L|R`
  - `hips` → `thigh_L|R` → `shin_L|R` → `foot_L|R`
  - `_L` is the character's left (−X). The names have no dots, so three.js leaves them as they are.
- **Materials:** three standard PBR materials, all colour from vertex colours (`COLOR_0`):
  - `Body`, matte;
  - `Gloss`: eyes, glasses frames, buttons, leather shoes;
  - `Lens`: alpha-blended; only present when the character wears glasses.

  No textures. That's 2–3 draw calls per character. (A photo-head character adds textured materials: see [Photo heads](#photo-heads-patrick).)
- **Clips** (30 fps, in place, no root motion; every clip keys every bone):

  | Clip | Kind | Length | Notes |
  |---|---|---|---|
  | `Idle` | loop | 3 s | breathing, weight shift, a glance round |
  | `Walk` | loop | ~0.53 s | authored for **4.2 m/s**: the planted foot moves at exactly that speed |
  | `Run` | loop | ~0.47 s | authored for **8.5 m/s** |
  | `Jump` | one-shot | 0.4 s | take-off into an air pose; hold the last frame while airborne |
  | `Climb` | one-shot | 0.6 s | hands on the rail, knees tucked through, landing. Height stays put: the game moves the body over the rail. |
  | `Kick` | one-shot | 0.5 s | right foot; contact at about frame 8 (0.27 s) |
  | `Wave` | one-shot | 1.2 s | right hand |
  | `Use` | one-shot | 0.7 s | right hand reaches out at chest height and back (a gate, a door, a counter) |
  | `Sit` | loop (hold) | 2 s | thighs forward, hands up at swing-chain height |
  | `Hang` | loop (hold) | 2 s | arms straight up (monkey bars) |
  | `Slide` | loop (hold) | 2 s | sitting, legs out, leaning back, arms out |
  | `Skate` | loop (hold) | 2 s | side-on: the body faces +X (to the right of travel), left foot leading, knees bent, arms out |
  | `Push` | loop (hold) | 2 s | arms straight forward, one foot back |
  | `Crouch` | loop (hold) | 2 s | squat, feet planted |
  | `Ladder` | loop (cycle) | 1 s | climbing a ladder/net facing it: one hand reaches while the opposite knee comes up, then the other side. About 0.7 m a loop; the game sets the rate (backwards to climb down). |
  | `Bars` | loop (cycle) | 1 s | hand over hand along the monkey bars, the body swinging; hands at about the `Hang` grip |
  | `Crawl` | loop (cycle) | 1 s | hands and knees, knees on y = 0, opposite hand and knee together (about 0.55 m a loop) |
  | `Pull` | loop | 1 s | leaning back, both hands hauling (a driver out of a car) |
  | `Jiggle` | loop | 0.53 s | right hand rattling a door handle, left hand on the roof |

  Stride and cadence come from each character's leg length, so taller characters take slightly slower steps at the same speed. The Walk/Run cycle lengths change with height for the same reason.
- **Metadata:** the root node (an empty named after the id) carries this in its glTF extras:

  ```json
  { "crow": { "kind": "character", "id": "friend", "name": "Lano", "height": 1.85, "forward": "-Z", "version": 1,
              "clips": { "Walk": { "loop": true, "duration": 0.533, "speed": 4.2 }, "Run": { "...": "...", "speed": 8.5 }, "...": {} },
              "poses": { "Sit": { "seat": 0.762 }, "Slide": { "seat": 0.743 }, "Hang": { "grip": 1.878 } } } }
  ```

  - `seat` is the height of the seat surface under the character in Sit/Slide.
  - `grip` is the height of the hands (the bar) in Hang.
  - Both are in metres from the root at the model's own height, so scale them with the model. To sit a character on a bench whose top is at y = b, put the root at b − seat; to hang from a bar at y = h, put it at h − grip.

### How it's built

`tools/blender/build_characters.py` is self-contained: no add-ons, no textures, no network.
1. It builds the body from simple shapes, the same visual language as `src/characters/cartoon.js`:
   - lathed torso, limbs and shoes;
   - an egg-shaped head with eyes, brows, nose, smiling mouth and ears placed on its surface;
   - hair shells that are thin at the hairline and fuller on top, plus curls, fringes and buns;
   - clothing details as thin patches following the torso surface: lapels, tie, pocket, badge, zip.

   Every vertex gets bone weights as it's made, and all of it becomes one mesh.
2. It builds the skeleton and checks its rotation conventions with a quick pose test, failing loudly if Blender's bone axes ever change.
3. It keys every clip, every frame:
   - **Walk/Run:** planted-foot 2-bone IK, with toe roll and hip bob, sway and twist.
   - **Other clips:** key poses with Catmull-Rom interpolation. The feet are put back on the ground where a pose needs it.
4. It exports with `export_animation_mode='ACTIONS'`, so each Blender action becomes its own glTF animation.
5. It renders the pictures with EEVEE.

**Blender 5.x notes.**
- Actions are layered (slots). Assigning a fresh action and calling `keyframe_insert` creates its slot, and `ACTIONS` export picks up every action, as long as each has `use_fake_user`.
- `Material.use_nodes` is deprecated (a harmless warning).
- The EEVEE engine id is `BLENDER_EEVEE`.
- A Python exception in a `--python` script does not change Blender's exit code, so the builder ends with `os._exit(1)` itself on failure.
