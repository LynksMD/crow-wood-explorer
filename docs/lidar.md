# Real heights from LiDAR

`public/data/lidar.json` holds measured heights for the map area, taken from the Environment Agency's open LiDAR (Open Government Licence v3). It is made by `tools/lidar/extract.py` and read by `src/world/lidar.js`. The game works without it and falls back to the old guesses.

## Sources

All three come from the EA's WCS services at 1 m resolution, in British National Grid (EPSG:27700):

| Layer | Used for |
|---|---|
| LIDAR Composite DTM 2022 (1 m) | The ground under each building |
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

## Not used yet: the ground's shape

The map is flat, but the real ground isn't:

- About 34 m at the park, rising to about 43 m in the north-west.
- Falling to about 23–25 m in the south.
- Cut by a north–south valley about 160 m west of the park (20–29 m).

That's about 25 m of relief across the play area. Using it would mean draping the roads, buildings, fences, props and collision over a height field, and every part of the game that assumes y = 0 would need changing. The DTM is in the extractor's cache when someone takes that on.
