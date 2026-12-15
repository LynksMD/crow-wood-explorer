# Sound

How the game sounds, and where to change it.

## The mix

One `AudioContext` (src/audio/mixer.js) with five buses:

```
sfx ─────────────────────┐
ambience ─► muffle ──────┤
ui ──────────────────────┼─► master ─► limiter ─► speakers
music ─► musicDuck ──────┘
```

- Every sound plays into a bus. Nothing connects to the speakers directly, so the sliders reach everything.
- **Sliders** (menu → Sound): Volume, Music, Effects, Surroundings, Menu sounds, and Mute (or press **N**).
  They're saved in `localStorage["explorer.audio"]` and squared before use, so the whole slider travel is audible.
- **muffle** is a low-pass on the ambience bus. It closes when you're in a car (900 Hz) or indoors in a shop or the pub (450 Hz, half level), and the rain goes through it too.
- **musicDuck** dips the music without touching the player's Music slider (`duckMusic(level)`).
- The **limiter** is a safety net for pile-ups, not the mixer.
- Audio starts on the first key press or tap, because browsers block it before that. Until then every sound quietly does nothing.

## What plays where

| What | Where | How |
| --- | --- | --- |
| Football, playground, car crashes, alarm, horn | src/game/sfx.js | synthesised |
| Car doors, starter motor, engine winding down | src/game/sfx.js | samples (`car`) |
| Engine | `sfx.engine()` | recorded loop pitched with the revs, plus a synth growl under load |
| Footsteps | src/audio/Soundscape.js → `sfx.step(surface, strength, wet)` | samples: grass, hard (paving/tarmac), gravel, soft (earth in the woods), wood (standing on equipment); splash layer when the ground is wet |
| Ambience beds | src/audio/Soundscape.js | birds, wind and road traffic loops, mixed by zone and weather |
| Rain | src/world/weather.js → `sfx.rain()` | synthesised, on the ambience bus |
| Crows, traffic horns, flocks taking off | `sfx.caw/honk/flap` | synthesised, positional |
| Other players' footsteps and cars | src/audio/Soundscape.js | positional |
| Menu music and clicks | src/audio/Soundscape.js | samples |

### Positional sound

`sfx.at(pos).anything()` plays any sfx at a world position (`{x, y, z}` in metres). It's panned, and it fades with distance from the listener, which sits at the player's head and faces where the camera looks. The defaults are full volume within 4 m and silence past 120 m; `sfx.at(pos, { ref, max })` changes them.
For a continuous sound that moves, use `sfx.engine({ pos })` and call `setPosition(pos)` each frame.

### Zones

`zoneAt(world, x, z)` in src/audio/surfaces.js gives four 0–1 values from the map data, cached per 12 m cell:

- **woods**: inside a mapped wood or scrub, or among lots of trees. Birds get louder and the wind becomes the hiss of leaves.
- **traffic**: how loud the roads are. Main roads carry 160 m; estate streets carry 60 m and are quieter. Far traffic is low-passed to a rumble.
- **street**: on or right beside a road. Birds thin out.
- **open**: neither. This is the open park, where you hear the wind.

Rain silences most of the birds, and cloud brings the wind up. Tune the numbers in `Soundscape.bedMix()`.
`window.game.sound.mix` shows the current values in the console.

### Footstep surfaces

`surfaceAt(world, x, z, above)` checks these in order:

1. Standing on something more than 25 cm up → wood.
2. On a mapped road or path → by its surface tag (tarmac → hard, gravel → gravel, earth → soft in the woods and gravel elsewhere).
3. The ground painter's hard mask → hard.
4. The smallest mapped area: car park and plaza → hard, wood and scrub → soft.
5. Anything else → grass.

The results are cached per square metre. Indoors, footsteps are always hard.

Footsteps follow the walk cycle (`Character.phase`, one step per half cycle), so they land when the feet do. A landing after more than 0.25 s in the air gives a double thud.

## Samples

All samples are CC0 and listed in public/audio/CREDITS.md. They're built by `tools/audio/build.sh <sources> [ffmpeg]`, which:

- trims, levels (EBU R128) and encodes to MP3, which every browser decodes;
- packs short takes into fixed 0.5 s slots in one file per set ("sprites");
- cuts loops with a crossfade from their own tail into their head, then wraps them in a pad copied from the other end. The game loops between the pads, so the MP3 encoder delay never lands on the seam.

To rebuild one file: `ONLY=amb-birds tools/audio/build.sh …`.

The whole set is about 2.5 MB. Files load after the first key press, so they never hold up the world loading.
