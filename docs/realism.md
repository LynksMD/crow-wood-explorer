# Realism pass: the image and the people (December 2026)

Goal from Paddy: get the game to *feel* closer to a modern open-world game (he named GTA 6), for
both the graphics and the people. This pass changes how the frame is finished and how people
are shaded and built. It doesn't add new geometry to the world or new post-processing passes.
Everything new runs inside shaders that were already running.

Before/after screenshots come from `tools/perf/shots.mjs` (world) and `tools/perf/peopleshots.mjs`
(people, new) with `?time=17:00`. The in-game clock follows real time, so without that parameter
two runs a few minutes apart don't match.

## The image

| Change | Where | Cost |
|---|---|---|
| **Grade.** Contrast up (0.28 → 0.34). The split tone leans further: teal shade, gold sun. Over-saturated "video game" greens are pulled towards olive and lose some of their excess saturation. Blues get deeper. Vibrance goes up (0.08 → 0.2). | `src/core/CinematicGrade.js` (`CinematicGradeEffect`) | a few ALU ops in the existing colour pass |
| **Film.** Fine animated grain, strongest in the mid-tones, at ~1.5% of the signal (under SMAA's edge threshold). Plus a printed-film toe (deep shadows held just off black, slightly cool) and a warm shoulder. `?grain=0` turns the grain off. | `CinematicGrade.js` (`FilmEffect`), after the tone curve in the same pass | ~10 ALU ops per pixel |
| **Sky reflections on smooth surfaces.** The environment light stays low (0.22) for deep shade, which also left glass, car paint, wet tarmac and glossy kit reflecting a sky a quarter as bright as it is. Reflections are now up to 2.6× stronger on mirror-smooth surfaces, falling to 1× (unchanged) at roughness 1. Grass, brick and dry tarmac look as before. `?specibl=0` turns it off. | `src/core/specularIBL.js` (patches three's `getIBLRadiance`) | one multiply |
| **Sun and sky.** Golden sun (`#ffdfb6`, 4.3, was `#ffe7c7`, 4.0). Fuller fair-weather cumulus (coverage 0.42, density 0.62, were 0.32 and 0.55). The vignette is a touch stronger. | `src/world/Atmosphere.js`, `Graphics.js` | none |
| **Tone curve A/B.** `?tonemap=agx` or `?tonemap=aces` swaps the tone curve for comparisons. Khronos PBR Neutral stays the default: AgX and ACES both looked greyer here. | `Graphics.js` | none |

Tried and dropped: a deeper sky (more Rayleigh scattering, less turbidity). The environment map
is captured from the same sky, so the ambient fill went up and the shade washed out. A stronger
bloom put a veil over the whole frame.

## People

### Skin, cloth and hair shading (all people)

`src/characters/realism.js` patches a standard material (`realPeople()`), with no textures or
extra passes:

- **Skin.** Wrapped, red-shifted light past the terminator: light scattering under the skin, so a
  cheek turning away from the sun glows instead of going grey. Also a soft sheen, faint
  blotching and, close up, pores.
- **Cloth.** A velvet-like sheen at grazing angles (fibres catching the light), soft creases,
  uneven dye and wear, and a weave close up.
- **Hair.** Streaks along the strands, and a highlight stretched across them (Kajiya–Kay, with a
  second coloured lobe).

The detail is procedural in the model's own bind-pose space, so it sticks to the body as it
animates. Fine detail fades out before it gets smaller than a pixel, so nothing shimmers at
gameplay distance.

Which surface is which:

- **Rigged friends' models** (`model.glb`) have one vertex-coloured material, so
  `classifySurfaces()` works it out when the model loads:
  - the skin colour is the commonest colour on the hands;
  - the hair colour is the commonest non-skin colour at the back of the head, at ear height
    (under any cap's brim);
  - each vertex is then skin, hair (only if it moves with the head) or cloth.

  No model files changed.
- **Modelled cartoon people** (the keepers, the shopkeeper, 20p John, the bike lads): the
  materials are tagged where `cartoon.js` makes them.
- **Pavement walkers:** the shading comes from the part's tint (see below).

`?realpeople=debug` paints cloth red, skin green and hair blue, to check the classification.
`?realpeople=0` turns the whole people side of this pass off (shading and head scale).

### Head proportion (rigged models)

The friends' models are built with big, friendly heads, about 1 : 4.5 of their height. Real
adults are nearer 1 : 7. The `head` bone is scaled to 0.88 after the animation clips
(`HEAD_SCALE` in `realism.js`, applied in `model.js`). That's about 1 : 5. Faces stay as
modelled. Hats, glasses and cosmetics hang off the head bone, so they follow.

### Pavement walkers rebuilt

The walkers used to be about fifteen boxes. `personGeometry()` in `src/game/life/meshes.js`
now builds a person from tapered limbs and lathed bodies:

- **Body:** a pelvis and a torso with waist, ribcage, chest and shoulders; knees and elbows;
  hands with thumbs; trainers with soles.
- **Head:** skull and jaw, nose, ears, eyes, brows and a mouth.
- **Motion:**
  - legs bend at the knee as they swing through;
  - elbows bend more on the forward swing;
  - the body drops as the legs open, so the planted foot stays on the ground (the bob of a
    real walk);
  - shoulders turn against the arm swing.
- **Variety** (per-instance `iVar`):
  - four hair styles: short, long, a bun, or a beanie in the top's colour;
  - shorts (skin shins), for 18% of walkers;
  - a hood bunched at the neck;
  - white or dark trainers.

  The variety comes from its own hash, so the life simulation's random sequence is unchanged.
- **Shadows** now walk too: a rigged depth material (`personDepthMaterial`). Before, the shadow
  was of the unanimated model.
- **Size:** about 3.9k triangles per walker (18 at most on High). The per-part values are packed
  into one `aPart` vec4, because WebGL allows only 16 vertex attributes.

## Checking it

- `npm test` (all pass).
- `node tools/perf/shots.mjs "<url>?time=17:00" high <dir>` and
  `node tools/perf/peopleshots.mjs "<url>?time=17:00" high <dir> [prefix] [ids]`. The second one
  takes every playable character face-on and at three-quarters, then the three nearest walkers.
- `?shadercheck=1` in a production build reports shader errors. The first version of the walker
  shader went over the 16-attribute limit and drew nothing, with no error in a normal build.
