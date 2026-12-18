# Real heights from LiDAR

`public/data/lidar.json` holds measured heights for the map area, taken from the Environment Agency's open LiDAR (Open Government Licence v3). It is made by `tools/lidar/extract.py` and read by `src/world/lidar.js`. The game works without it and falls back to the old guesses.

## Sources

All three come from the EA's WCS services at 1 m resolution, in British National Grid (EPSG:27700):

| Layer | Used for |
|---|---|
| LIDAR Composite DTM 2022 (1 m) | The ground under each building, and the shape of the ground across the whole map (`public/data/terrain.bin`) |
| LIDAR Composite first-return DSM 2022 (1 m) | Roof heights (the DSM minus the ground) |
| Vegetation Object Model 2022 | Tree crowns, with buildings already removed. It is also used to mask branches that hang over roofs |

The OSM footprints and the LiDAR grid line up to about half a metre. Shifting the footprints over the height model gives the most overlap at no shift.

The survey for this area post-dates the 2019 park works, because the new pavilion is in it. It is a winter (leaf-off) survey, though, and it misses the saplings planted with the scheme. That's why the hand-placed trees in `location.config.json` (from the 2025 aerial) are kept, and LiDAR trees within a few metres of them are skipped.

## What the game does with it

- **Buildings:** `[ridge, median roof, flat]` (plus `1` for a clearly gabled roof) per OSM id, in metres above the ground.
  - Storeys come from the ridge: under 6.3 m is a bungalow, under 9.6 m is two storeys, under 12.5 m is three. A flat roof gets about 3 m per storey.
  - Pitched roofs keep storey-height walls, and their pitch is set so the ridge lands at the measured height (17–52°, plus 0.25 m because the 1 m grid shaves the ridge line). Walls may come down to about 2.45 m per storey for low-eaved houses.
  - Flat roofs take the measured height as the top of the wall.
  - A tower or spire more than 6 m above the median is ignored, and the main roof is built instead.
  - Low huts under 3.4 m (not tagged as houses) become garages or sheds.
  - Footprints that are mostly open ground (demolished buildings) are left as guessed.
  - Heights or levels from OSM tags or from `location.config.json` → `buildings` always win.
  - **Roof shape:** a house whose roof is clearly gabled gets a fourth value, `1`, and is never hipped. That's 97 houses, and about 45 of them were being drawn hipped by the random choice. The extractor fits each house-sized roof (5.5–11 m wide, close to a rectangle) in its own frame as `h = top − drop · max(|v|/(W/2), t₁/e₁, t₂/e₂)`. It grid-searches how far each end's slope reaches in: `e = 0` is a gable wall, `e ≈ W/2` a hip. A party wall shared with the next outline counts as a gable.
    - Hipped and mixed results aren't used. Checked by eye against hillshades, and against a second method that samples the ridge height at each end, the gable calls agreed (96 of 97) and looked right. The hip calls were right only about two times in three, which is little better than the random 55%. Those roofs stay random.
    - `hip` in `location.config.json` → `buildings` still wins.
- **Trees:** `[lat, lon, height, crown radius]`, the local maxima of the smoothed Vegetation Object Model. A peak inside a taller neighbour's crown is merged into it.
  - In `World.plantLidarTrees`, these replace the random scatter in parks, greens and gardens. The mapped woods and scrub keep their dense scatter.
  - Trees are skipped on roads, inside or next to buildings, on pitches, courts and paved areas, and next to hand-placed or OSM trees. Every other crown the survey found (3 m and up) is planted: checked against the 2025 aerial, even the 3–6 m garden ones sit on real trees, because the winter survey under-reads leafy crowns.
  - The species fits the setting and height (street, garden or park), and the model is scaled to the measured height.

## Regenerating

```sh
python3 -m venv /tmp/lidar-venv && /tmp/lidar-venv/bin/pip install numpy scipy pyproj tifffile matplotlib
PROJ_NETWORK=ON /tmp/lidar-venv/bin/python -I tools/lidar/extract.py /tmp/lidar-cache
```

`PROJ_NETWORK=ON` lets PROJ fetch the OSTN15 grid. Without it, the WGS84 → OSGB conversion falls back to a Helmert fit that is a few metres out. Run it again after `npm run fetch-map`, because the buildings are keyed by OSM id.

## The ground's shape

The map follows the real ground. The relief is about 31 m across the drawn area:

- The pavilion, courts and bowling green sit on a plateau at about 36.5–38 m.
- A bank about 2 m high runs down from it along x ≈ 20–40 to the big field and the wooden playground (about 34–35 m). There's a 2.5 m grassy mound by the timber swing at about (2, −57).
- The ground rises to about 43 m in the north-west and falls to 23–25 m in the south.
- A road runs in a cutting about 8 m deep through the north–south valley about 200 m west of the park, under the cycle bridges.

### The data

`tools/lidar/terrain.py` makes `public/data/terrain.bin` from the 1 m DTM:

1. Gaps are filled from the nearest cell.
2. It's smoothed with a Gaussian of sigma 1 m, which takes out kerb-sized steps and cars that slipped through.
3. It's sampled every 2 m over the whole map (729 × 729 samples from −728 to +728 m), in metres above the ground at the spawn point (36.35 m AOD).

The file is gzip of a 24-byte header (`CWT1`, then n, step, minX, minZ and the datum) followed by int16 centimetres, delta-coded along each row. It's about 400 KB. `src/world/terrain.js` loads it (`terrainReady`, using `DecompressionStream`), and `Terrain.ground(x, z)` interpolates it over the same triangles the ground mesh draws. If the file can't be loaded (in Node tests, or if the fetch fails), the map is flat as before, with the hand-made `ground_shape` mound and dip.

### How the world sits on it

- **The ground** (`src/world/ground.js`) is the 2 m grid, cut into 208 m tiles that share one vertex buffer. Each tile has four levels of detail (2, 4, 8 and 16 m), picked by distance just before it's drawn: full detail within 200 m, then 450 m and 800 m. Every level keeps the tile's border at full detail, so tiles never crack where they meet (`groundTiles.test.mjs`). A skirt carries the map's edge outwards.
- **Everything else is still built flat** and then put on the ground by `src/world/drape.js`, which runs on each finished mesh (`World.handOver`):
  - **Instanced meshes** (props, cars, lamps, trees, the Blender models) are lifted per instance, so they stay upright.
  - **Merged meshes** (roads, pavements, kerbs, paths, fences, walls, hedges) are draped vertex by vertex. Triangles are first split only where the ground under them bends more than 2.5 cm above or 8 cm below a straight line, so flat or evenly sloping ground costs nothing extra. Draped surfaces sit 3 cm up (`DRAPE_LIFT`).
  - **Rigid pieces** are lifted level as one: houses, the pavilion, play equipment, goals, gates. The builder marks them with `MeshBuilder.mark()` and `rigid()`. A house sits at 80% of the way from its lowest to its highest corner. Its walls reach down to the ground on the low side, like a real house's plinth.
  - **Objects placed round their own origin** are lifted as a whole.
  - Anything with `userData.onTerrain` (the ground, grass, hideouts, trees) is left alone.
- **Bridges** (OSM `bridge=yes`) span in a straight line between the ground at each end (`roads.js` `bridgeDeck`), with concrete sides and parapets. `Terrain.addDeck` registers them, so `heightAt(x, z, y)` puts you on the deck when you're near its height, and in the cutting when you're under it.
- **Platforms** (the pavilion terrace, the café floor, ramps) sit at a fixed height above the ground at an anchor point, so they stay level. **Bumps** (speed humps) add to the ground.
- **Game code** asks `world.heightAt(x, z)` for the ground: the player, NPCs, the ball, vehicles, the play equipment's seats and climbing routes, the camera, labels and markers.

### Regenerating the ground

```sh
PROJ_NETWORK=ON /tmp/lidar-venv/bin/python -I tools/lidar/terrain.py /tmp/lidar-cache
```

This uses the same venv and cache as `extract.py`. The datum is the ground at `spawn` in `location.config.json`, so moving the spawn moves the whole map up or down (everything is relative, so nothing else needs changing).
