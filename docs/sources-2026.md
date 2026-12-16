# Crow Wood Park — sources and freshness, December 2026

This file checks how current the map is, feature by feature, against the newest evidence that could be found on 16 December 2026. It catalogues every source with its licence and lists what's still needed. It extends [`visual-reference.md`](visual-reference.md), which keeps the observations themselves, and [`lidar.md`](lidar.md).

Positions are game metres: x east, z south, centred on 53.3776, −2.7150 (`src/core/geo.js`). To convert, lat = 53.3776 − z / 111319.5 and lon = −2.7150 + x / 66406.

**Licence classes:**
- **SHIP:** the data may go into the repo and the game (OGL, ODbL, CC-BY, CC-BY-SA, and Paddy's own photos and measurements). Record the attribution.
- **REFERENCE:** look only. Use it to confirm that something exists or what colour it is, but never trace, copy or bundle it. This covers Google, Apple, Bing, Esri imagery, news, social media, and council web pages and planning documents that aren't published under the OGL.

**Confidence** is high, medium or low, as defined in `visual-reference.md`. When sources disagree, the newest dated one wins, and the disagreement is noted.

## Freshness audit

Status: **OK** means the newest evidence is from 2025 or later. **STALE** means the newest evidence is from before 2025. **UNKNOWN** means there's no real evidence; the game's version is a guess. Dates are capture dates where known.

| Feature group | Game source now | Newest evidence (date) | Confidence | Status |
|---|---|---|---|---|
| Pavilion: south front, glass café box, terrace | `glass_pavilion` (landmarks.js) | Planning 26/00168 site photo and plans (winter 2025–26, uploaded May 2026); HBC café photos (about Feb 2026); council photo from the terrace (20 Aug 2026) | High | OK |
| Pavilion: north and west façades | landmarks.js (north wall now light-grey render) | Planning 22/00403/NMA, approved 1 Sep 2022: north and east walls rendered light grey, grilles on 2 windows | Medium (approved; built not confirmed) | STALE |
| Pavilion: café signage, opening-hours board | Not modelled | Lease terms (Feb 2026) say hours must be shown outside; no legible photo | — | UNKNOWN |
| Café trading | Text only (no game effect) | FSA rating 5, inspected 4 Aug 2026 | High | OK |
| Courts and cage (fence, goals, exits, kick wall, bench) | park.js; `kick_wall`, `bench` extras | HBC photos (about Feb 2026); Paddy (Dec 2026) | High | OK |
| Court extras (Street Snooker panel, signs, bin) | Not modelled | Flickr (2017); the 2016 park plan shows "street snooker" | Low | STALE |
| Junior play area: railing, yellow gate, planted bed | park.js (generated: light-blue railing, yellow gate, cordyline bed) | Council photos, planning 26/00326/COND (20 Aug 2026) | High | OK |
| Junior play area: individual kit | park.js (generated: galvanised arch frame with nets, swings, springers) | Same photos: an arch frame with nets and swings, a red play panel at the north-west corner, a blue seat or see-saw. Only partly visible | Medium | OK for what's visible; the layout is UNKNOWN |
| Cycle stands (new in 2026) | `cycle_stand` extras (added in this pass) | Same photos (20 Aug 2026); condition signed off 6 Oct 2026 | High that they exist; low for the exact spot | OK |
| Wooden playground: swing and climbing trail | `timber_swing`, `timber_climber` | 2025-05-02 aerial (swing beam); HBC photo (about Feb 2026, climbing trail) | High that they exist; low for the trail layout | OK |
| Wooden playground: mound | `ground_shape` | Street View, July 2015 only | Medium | STALE |
| Dip east of the wooden playground | `ground_shape` | Paddy (Dec 2026); position estimated | Low | OK (exists), UNKNOWN (position) |
| Skate pad, ramps | `surface`, `skate_ramp` | 2025-05-02 aerial; Paddy (Dec 2026); the 2016 plan places a skate ramp and youth shelter at the Bongs entrance | High (layout), low (sizes) | OK |
| Youth shelter ("the hut") colour and panels | `shelter` | Street View July 2015 (blue roof, dark-blue posts); aerial 2025 (blue octagon) | Medium | STALE (colours and panels) |
| South (Barnes Road) gate | `park_gate` | Street View 2025; OS Open Greenspace access point (2026-10) agrees within 1 m; the 2016 drawings give 3.2 m gates against 2.6 m in Street View | High (position), medium (width) | OK |
| Bongs gate | `park_gate` | Street View July 2015 (pier); the 2016 permission and 2018 scheme say new gates went in | Medium | STALE |
| Bancroft Road gate | `park_gate`, `bollards` | OS Open Greenspace access point (2026-10) agrees within 2 m; gate locking reinstated Sept 2026 (HBC news) | High (position), low (look) | OK (position), UNKNOWN (look) |
| Second playground self-closing gate | Not placed | Paddy (Dec 2026): "somewhere on the other side" | — | UNKNOWN |
| West boundary fence (weldmesh, 1.9 m) | `barriers` overrides | Street View 2015; council photo (20 Aug 2026) shows dark-green weldmesh along the far west side of the big field | Medium (colour and type; height not measurable) | OK |
| Bowling-green fence | park.js | Arcus (2019); Paddy (Dec 2026) | High | OK |
| Park outline (where the park ends) | OSM w24960026, last edited **2008** (Potlatch) | It covers only the eastern half (x 40…138). OS Open Greenspace 2026-10 draws a far bigger "Crow Wood Park" that also takes in the Bongs and Moorfield | Low | STALE |
| Paths and their surfaces | OSM; `footpath` extras | OSM surface tags from Aug 2026 (Mapbox imagery); aerial 2025 | High | OK |
| Shop parade: building, canopy, fascia colours | `buildings.w1354519470` | Street View, watermarked 2026 | High | OK |
| Shop parade: what each unit is | Config guesses: corner shop, takeaway | FSA: a convenience store on Bancroft Road (rated 2 Nov 2026); **no takeaway** on Bancroft Road; a childcare business on Bancroft Road (rated Nov 2024) | Medium | OK, but the "takeaway" guess conflicts (see Discrepancies) |
| Road surfaces (concrete Barnes Road, tarmac elsewhere) | `roads` overrides | Street View 2025 | High | OK |
| Bancroft Road yellow lines | `roads.markings` | Street View, watermarked 2026 | High | OK |
| Red entry treatment, "20 ZONE" sign | `surface`, `road_sign` | Street View, watermarked 2019. OSM tags the streets 20 mph (2021) | Medium | STALE |
| Traffic calming (Belmont Road: 3 humps, 2 tables; 21 across the drawn map) | **Now modelled** from OSM: raised humps and tables with white triangles, which cars drive over | OSM, Sept 2026 (from street-level imagery) | Medium | OK |
| Bus stops (Barnes Road ×2, Bancroft Road) | OSM nodes → `bus_stop` props | NaPTAN (Dec 2026 extract; no real dates); OSM 2023–26; bustimes.org (services 26, 27, 27A, 26A) | High (positions within about 5 m) | OK |
| Bus stop 068000000347 (Bishops Way, westbound) | **Not in OSM or the game** | NaPTAN lists it as active; bustimes says the 26A uses it | Low (physical pole not seen) | UNKNOWN |
| Bus-stop pole colour, "BUS STOP" road markings | Galvanised pole; no markings | Street View 2025 (green pole?), older imagery (markings) | Medium / low | STALE |
| Moorfield: grass, rugby pitch, security fence | `areas` overrides | Paddy (Dec 2026); OS Open Greenspace (2026-10) has a playing field there; Sentinel-2 (12 Jul 2026) shows faint lines, not resolvable | Medium (state), low (which pitch) | OK (state), UNKNOWN (which pitch) |
| Moorfield clubhouse | `buildings` (`derelict`, now red brick) | Planning photo (7 Oct 2022): red brick, pitched roof; demolition refused 26 Jun 2025; Paddy (Dec 2026): burnt out | Medium | OK (still standing) |
| New homes on Crow Wood Lane ("Crow Wood Gardens", 13 homes) | **Not in OSM or the game** | Planning 24/00458/FUL (approved May 2025); HBC news (26 Aug 2026): residents from Dec 2026 | High that they exist; position not known | UNKNOWN |
| Estate house heights | EA LiDAR (`lidar.json`) | NLP flight 11 Feb 2021 / 2022 composite. No newer survey exists | High | STALE (the newest available; houses rarely change) |
| Estate roof shapes (hip vs gable) | buildings.js picks at random (55% hip for squarish houses) | LiDAR DSM prototype (2021 flight), not shipped | Low | UNKNOWN |
| Estate front gardens, walls, porches, house colours | estate.js and buildings.js rules | Street View 2025 | Medium | OK (as rules) |
| Trees: park, hand-placed | `tree`, `tree_row` extras | Aerial 2025-05-02 | Medium | OK |
| Trees: everywhere else | LiDAR VOM (`lidar.json`) | NLP 2021 (leaf-off). No newer survey | Medium | STALE (the newest available) |
| Tree preservation orders | n/a | TPO 38 (1989): 3 groups at about x 400–440, z 70 (east edge of the map); none in the park | High | OK |

**Summary:** 39 rows. 24 are OK (4 of them with a part still UNKNOWN), 10 are STALE (3 only because no newer survey exists anywhere), and 5 are UNKNOWN. The walkaround kit below is built around the STALE and UNKNOWN items.

## What changed since the last pass (headline findings)

1. **OSM hasn't changed** since the bundled fetch of 13 Dec 2026 (0 elements added, removed or edited). So the LiDAR extractor doesn't need re-running. OSM's edit history shows a street-level survey in Sept 2026 (traffic calming on Belmont Road, bus-stop tags, shops on Moorfield Road) and a surface-tagging pass in Aug 2026.
2. **No newer aerial exists.** Esri Wayback's newest capture over the park is still 2025-05-02 in every release up to 2026-11-18. There's no newer LiDAR either: the National LiDAR Programme last flew here on 11 Feb 2021.
3. **Council planning documents gave the best new evidence:** the café is the glazed Park Room; 3 Sheffield stands went in by the play area in Aug 2026; the pavilion's rear walls were rendered light grey in 2022; the Moorfield clubhouse is red brick and still standing after two refused demolitions; and 13 new homes are on Crow Wood Lane.
4. **OS Open Greenspace (OGL) access points** independently confirm the Bancroft Road gate, the south gate and the two north-west field entrances, each within 1–5 m.
5. **FSA ratings (OGL)** confirm that The Glass Nook café and a Bancroft Road convenience store are trading. They also show no takeaway on Bancroft Road.

## Source catalogue

### SHIP: open data (may go into the game)

| Source | What it gave | Date | Licence and attribution | Used for |
|---|---|---|---|---|
| OpenStreetMap via Overpass (`npm run fetch-map`) | Roads, buildings, areas, POIs | Fetched 16 Dec 2026; identical to the bundled 13 Dec file | ODbL. "© OpenStreetMap contributors" (already in the menu credit) | Base map (unchanged) |
| OSM edit history (OSM API, Overpass `out meta`) | When each feature was last edited, and from what | 2008–2026 | ODbL | Freshness audit |
| EA National LiDAR Programme and composite DTM/DSM/VOM (DEFRA) | Heights; roof-shape prototype | Flown 11 Feb 2021; composite 2022 | OGL v3. "Environment Agency LiDAR" (already credited) | Existing `lidar.json`; prototype only |
| OS Open Greenspace | Park extents, 15 access points, play spaces, playing fields | Release 2026-10 | OGL. "Contains OS data © Crown copyright and database right 2026" if it is ever bundled | Confirming gate positions (nothing bundled) |
| NaPTAN (DfT) | Bus stops: ATCO codes, names, positions, bearings | Extract 16 Dec 2026 (dates in the file are placeholders) | OGL | Bus-stop check (nothing bundled) |
| Food Standards Agency ratings API | Food businesses trading, with inspection dates | Ratings 2017–2026 | OGL | Shop-parade and café check |
| planning.data.gov.uk (Halton's data) | Tree preservation orders | TPO 38, confirmed 1 Sep 1989 | OGL | Freshness audit |
| Sentinel-2 L2A (Element84 Earth Search, Planetary Computer crops) | 10 m colour scenes | 30 Apr, 12 Jul, 12 Nov 2026 | Copernicus open licence; "Contains modified Copernicus Sentinel data 2026" | Moorfield check (not resolvable) |
| DfT road traffic counts | Daily traffic | A557: 28,648 vehicles/day (2025, estimated); Moorfield Road: about 4,200/day (2019) | OGL | Traffic density (no change made) |
| Census 2021 TS045 (Nomis) | Car availability | 2021 | OGL | Parked-car density (no change made) |
| KartaView | Street-level photos | — | CC-BY-SA 4.0 | **None within 500 m of the park** |
| Mapillary | Street-level photos | — | CC-BY-SA 4.0 | **Not checked**: needs a login or token |

**Not open, or open with strings attached:**
- **HM Land Registry INSPIRE polygons** (Halton file, 10.2 MB, published 6 Dec 2026). The download is under the OGL, but reusing the geometry carries an OS copyright notice, and HMLR advises asking OS before passing it on. So treat garden-fence lines derived from it as **REFERENCE** until confirmed. The polygons are indicative extents, not legal boundaries.
- **EPC register** (get-energy-performance-data.communities.gov.uk, free GOV.UK One Login bearer token, Paddy's). OGL, except that the address fields are restricted to energy-related purposes, so **only whole-estate percentages are used and nothing per-address is stored or shipped.** Results are under "EPC: what the estate's houses are" below.
- **OS NGD Buildings** (roof shape, material, age). Mostly a paid product. **Not used: Paddy wants free data only.**

### REFERENCE: look, don't extract

| Source | What it gave | Date |
|---|---|---|
| Halton BC planning register (pa.halton.gov.uk): 26/00168/HBCFUL, 26/00326/COND, 16/00518/HBCFUL, 19/00264/NMA, 22/00403/NMA, 22/00528/DEM, 23/00319/FUL, 23/00459/FUL, 24/00458/FUL | Café layout and materials; cycle-stand photos; the 2016 park plan; pavilion render change; Moorfield clubhouse photo and refusals; Crow Wood Lane homes | 2016–2026 (dates below) |
| HBC newsroom | 2018 scheme; Feb 2026 café call; 26 Aug 2026 Crow Wood Gardens; 18 Sep 2026 gate locking reinstated | 2018–2026 |
| Esri World Imagery Wayback (110 releases since 2019) | Capture timeline (below) | Newest capture 2025-05-02 |
| bustimes.org | Services at the Barnes Road and Bishops Way stops | Read 16 Dec 2026 |
| Brit Brief, Ground News (citing Cheshire Live / Runcorn & Widnes World) | Café approval; Moorfield refusal | 8 Jul 2026; 11 Aug 2025 |
| Arcus Consulting | Pavilion design | Undated (2019) |
| Google Street View | Everything already in visual-reference.md; nothing new fetched in this pass | 2015–2026 watermarks |

Searched for but not found: a play-equipment supplier case study; YouTube, TikTok or drone videos; reviews of The Glass Nook; a dated report of the Moorfield fire; any traffic regulation order for the Belmont Road traffic calming (OSM, Sept 2026), the 20 mph zone or the Bancroft Road yellow lines. Halton's committee papers site and the Public Notice Portal didn't load.

## Evidence by source

### OSM: diff and edit history

`npm run fetch-map` was first run into a scratch copy (the script with its output path changed). The result was 17,080 elements, the same as the bundle: **no element was added, removed, retagged or moved.**

Afterwards, `scripts/fetch-map.mjs` gained `traffic_calming` in its node filter. Before that, humps on a road came down as bare road nodes, with their tags stripped. **The bundled `public/data/map.osm.json` was then replaced** by a fresh fetch (16 Dec 2026 21:42 UTC): 17,109 elements. The 29 extra entries are tagged copies of road nodes (26 traffic-calming nodes, plus crossings and barriers already present). Roads, buildings and areas are identical, so `lidar.json` doesn't need regenerating. `node scripts/check-map.mjs` gives identical output apart from the fetch date.

Last-edit dates for features near the park:

| Feature | OSM id | Last edited | Note |
|---|---|---|---|
| Crow Wood Park outline | w24960026 | 2008-08-02 (v4, Potlatch 0.9c) | Eastern half only; see "Proposed OSM edits" |
| The Bongs outline | w25199935 | 2022-09-08 | Swallows the west half of Crow Wood Park |
| Big field, wooden playground, west boundary fences | w1092922263, w1108810458, w1092922264/5 | 2022 | |
| Skate pitch | w955737015 | 2021-06-18 | |
| Courts, junior playground | w1005829124/5/6 | 2021-11-24 | |
| Bowling green | w907313879 | 2021-02-15 | |
| Park paths | w966273477/8 | 2026-08-31 | Surface tags from Mapbox imagery |
| Buildings near the park | 107 ways | 2025-01 to 2026-08 | Building traces from Mapbox (Jan 2025); UPRN split (Aug 2025); postcode import (Aug 2026). No building was tagged with roof shape, levels or material |
| Bishops Way, Crow Wood Lane | w24958022, w26402688 | 2026-09-18 | Street-level survey changeset 189232700 |
| Traffic calming, Belmont Road (w28008926) | nodes 14195624855/6/7/61, 307545382 | 2026-09-18 | Humps at about (450, 140), (480, 140) and (508, 141); tables at (415, 141) and (542, 142) |

**The shop parade's shops aren't tagged in OSM at all.** The parade building has no `shop=*` nodes.

### Dated aerials (Esri Wayback, REFERENCE)

| First release showing it | Capture | Sensor / provider | Resolution |
|---|---|---|---|
| ≤ 2019-01-09 | 2016-09-11 | WV03, DigitalGlobe | 0.31 m |
| 2019-10-30 (zoom 17 only) | 2018-09-27 | Vivid | 0.31 m |
| 2020-03-23 | 2019-09-21 | WV02, Maxar | 0.5 m |
| 2023-03-15 | 2020-05-07 | WV03, Maxar | 0.31 m |
| 2025-11-20 → 2026-11-18 (latest) | **2025-05-02** | WV02, Vantor | 0.5 m |

So the 2025-05-02 image that visual-reference.md already uses is still the newest. The 2019-09-21 capture is the first to postdate the pavilion rebuild, and 2020-05-07 is a sharper 0.31 m one. Both could help with small post-2019 items if anyone compares them by eye; neither is newer.

**Sentinel-2:** clear 2026 scenes exist (30 Apr, 12 Jul, 12 Nov). At 10 m they show the tree belts and open grass but can't tell a pitch from plain grass. On 12 Jul, faint straight lines show in the browned grass north of Bishops Way (about 53.380–53.381, −2.714…−2.712); they could be mowing or markings.

### LiDAR

- **Nothing newer than 2021/2022.** The DEFRA catalogue for 5 km tile SJ5085 ("SJ58nw") lists the National LiDAR Programme flight of 11 Feb 2021 (point cloud, DTM, DSM, VOM), the 2022 composites, and older point clouds from 2010–2016. The park is in 1 km square SJ5286.
- **NLP point cloud:** one LAZ for the whole 5 × 5 km tile, 50.7 million points, about 2 points/m². The size wasn't measured (estimated at 150–250 MB) and it wasn't downloaded. The URL pattern is `https://environment.data.gov.uk/tiles/collections/survey/national_lidar_programme_point_cloud/2021/1/SJ5085`. At that density, roof planes and hip vs gable are resolvable; chimneys, dormers and garden walls are not.
- **Roof-shape prototype (not shipped).** It used the 1 m first-return DSM that `tools/lidar/extract.py` already downloads.
  - **Method:** for each house outline, fit the smallest enclosing rectangle and compare the roof height 1.5 m in from each end wall with the ridge and with the slope 1.5 m in from the long walls. On a gable, the end stays at ridge height (score ≈ 0); on a hip it drops to the slope height (score ≈ 1). Ends shared with a neighbouring outline are ignored.
  - **Result:** of 865 houses, 305 came out gable, 194 hip, 309 mixed and 57 mid-terrace. The scores are clearly bimodal, peaking at 0 and spreading from 0.6 up.
  - **Accuracy:** hillshade checks put gable calls right almost every time, but only 6–8 of 12 random hip calls. Many "mixed" results are outlines that include a porch or extension.
  - **Verdict:** a real signal, but not good enough to replace the random choice yet. The next step is the NLP point cloud (fitting roof planes), or ship only the confident gable calls. The script is kept out of the repo; the method above is enough to redo it.

### Open data checks

- **OS Open Greenspace (2026-10) access points**, as game x, z:

  | Game x, z | Matches |
  |---|---|
  | (167.3, −33.7) | Bancroft Road gate; config has (166.0, −34.9) |
  | (30.5, 61.7) | South gate; config has (30.6, 62.5) |
  | (−17.3, −121.0) | Kissing gate n271203568 |
  | (9.5, −138.3) | North-west field gate; config has (10, −140) |
  | (−4.4, −130.1) | North-west field entrance |
  | (241, −407), (256, −379) | Moorfield club entrance |
  | (−163, 18), (−62, 97), (−81, 253), (−68, 528), (−35, 425) | The Bongs |

  **The Bongs gate (−44.5, −28.8) isn't an access point**, because OS treats the Bongs and Crow Wood Park as one site. OS also maps an "Other Sports Facility" at about (93, −11), the courts.
- **NaPTAN:**

  | Stop | NaPTAN | OSM / game | Agreement |
  |---|---|---|---|
  | 068000000349 "Barnes Road" | (152.1, 42.3) | (150.9, 43.0) | Within 1.5 m |
  | 068000000348 "Barnes Road" | (153.4, 67.9) | (151.6, 63.7) | 4.6 m apart |
  | 068000000346 | "Bancroft Road" at (173.3, −105.8) | Named "Bishops Way", at (173.7, −96.6) | **Name differs; 9 m apart** |
  | 068000000347 "Bancroft Road" (on Bishops Way, westbound) | (193.9, −136.9) | **Missing** | — |

  The OSM node for 068000000346 carries `naptan:CommonName=Bancroft Road` but `name=Bishops Way`. The Sept 2026 OSM survey retagged nearby stops but didn't add 068000000347, which weakly suggests no pole is visible there.
- **FSA:**
  - The Glass Nook, café, Crow Wood Park WA8 3LR, rated 5 on 4 Aug 2026.
  - Bancroft Convenience Store, Bancroft Road, 5 (2 Nov 2026).
  - Funky Monkeys, childcare, Bancroft Road, 5 (25 Nov 2024).
  - Nothing on Bishops Way. No takeaway, café or pub on Bancroft Road.
  - Nearest pub: The Crows Nest, Moorfield Road (5, Nov 2025). Nearest takeaways: Cam Lee, Moorfield Road; Curry Spot, Halton View Road; Maries Chippy, Millfield Road.
- **EPC: what the estate's houses are** (fetched 16 Dec 2026). The newest certificate per home for the 42 postcodes that have buildings in the play area: **651 homes**, certificates lodged 2008–2026 (13% in 2026).

  | Field | Result |
  |---|---|
  | Build era | 1950–66: 47%; 1930–49: 25%; 1967–75: 12%; 1900–29: 8%; later: about 5% |
  | Built form | Semi-detached house 32%; mid-terrace 22%; end-terrace 15%; bungalows (semi, detached, end-terrace) 15%; detached house 6%; flats and maisonettes about 8% |
  | Walls | Cavity brick 79% (60% filled); solid brick 18% (the 1930s semis); external insulation or system-built under 1% each |
  | Roof | Pitched 78%; at least one flat-roofed part 13% (mostly rear extensions); rooms in the roof 4% |
  | Windows | uPVC double glazing on nearly all that record it |
  | Extensions and add-ons | 40% have at least one extension; 12% have a conservatory; **3% have solar panels** |

  What it means for the game:
  - The existing house rules already fit: brick walls; render only about 3% (with 10% upper-floor render, which EPC can't see); uPVC double glazing; bungalows found from the LiDAR heights.
  - The one visible thing missing was **solar panels**, now added on about 4% of house roofs (an outline is often a semi or short terrace, so that's close to 3% of homes).
  - Not done: conservatories (12%) and rear extensions (40%). Both sit behind the houses, mostly out of sight from the streets; they'd need new geometry.
  - EPC doesn't record hip vs gable.

- **Car availability (Census 2021):**
  - The output area west and south of the park (Barnes Road, Smyth Road): 33% of households have no car, against 24% for Halton.
  - North of the park (Bancroft Road north, Moorfield): 17%.
  - So kerbside parking should be lighter on Barnes Road than further north. Noted, not changed.

### Council records (REFERENCE unless marked)

| Reference | Date | What it says about the place |
|---|---|---|
| 16/00518/HBCFUL | Approved 5 Jan 2017 | New pavilion; new gates and piers at the Bongs and Barnes Road entrances (brick piers, sandstone-effect caps, mild-steel double gates **about 3.2 m** wide). The Oct 2016 park plan shows a skate ramp and youth shelter at the Bongs entrance, adventure play NW, ornamental garden, bowling green NE, plaza, play area, MUGA, street snooker, junior pitch and avenue trees |
| 19/00264/NMA | 19 Jun 2019 | Pavilion elevations revised |
| 22/00403/NMA | Approved 1 Sep 2022 | North (rear) and east walls rendered light grey; dark-grey (RAL 7015) perforated grilles on 2 windows; a green wall planned on the north wall |
| 26/00168/HBCFUL | Approved 29 Jun 2026 | The café is the existing glazed "Park Room" (33.5 m²): counter on the north wall, about 5 tables, takeaway, seasonal daylight hours. No external changes. Materials: copper glazed facing brick, membrane flat roof, slim dark-grey frames, structural glazing, smooth concrete paving. CCTV under the canopy |
| 26/00326/COND | Photos 20 Aug 2026; signed off 6 Oct 2026 | 3 stainless Sheffield stands on the tarmac by the play area's north railing (uncovered, despite the condition). The photos also show the light-blue play-area railing, a yellow gate, a red play panel, a galvanised arch frame, goals on the big field and dark-green weldmesh on the west side |
| 22/00528/DEM; 23/00319/FUL; 23/00459/FUL | Refused 3 Nov 2022; 26 Jun 2025; 25 Jun 2025 | Moorfield clubhouse: red brick, pitched roof, "The Moorfield" sign, green railings (photo 7 Oct 2022). Derelict, with antisocial behaviour (2023 letter). Both demolition and the Bellway housing scheme were refused; no appeal listed |
| 24/00458/FUL | Approved 7 May 2025 | 10 flats and 3 bungalows for supported living, east side of Crow Wood Lane ("Crow Wood Gardens"; HBC news 26 Aug 2026: residents from Dec 2026) |
| 23/00213 | — | 16-bed extension at the care home on Crow Wood Lane |
| 19/00581/CBT | 6 Jan 2020 | BT phone box removed at the Bishops Way / Moorfield Road junction. It was never in OSM; the game's one phone box is a different BT kiosk far to the south-west, at about (−490, 654) |
| TPO 38 (planning.data.gov.uk, **SHIP**) | 1989 | Three tree groups near 53.3770, −2.7084…−2.7090 (about x 400–440, z 70). No TPO in the park |
| HBC newsroom | 18 Sep 2026 | Overnight gate locking reinstated at Crow Wood Park |

## Discrepancies (newest dated evidence wins)

| Topic | Older | Newer | What the game does |
|---|---|---|---|
| South gate width | 2016 drawings: double gates about 3.2 m | Street View 2025: opening about 2.6 m | Keeps 2.6 m. Tape it (shot list) |
| Pavilion brick | Arcus 2019 photos: dark charcoal | 2026 application form: "copper glazed facing brick" | Keeps dark charcoal. A glazed brick can read dark with a sheen; check on site |
| Pavilion north wall | 2019: brick | 2022 NMA: light-grey render | **Changed to render** (medium: approval, not a photo) |
| Parade unit 2 "takeaway" | Config guess (Phase 5a interiors) | FSA 2026: no takeaway on Bancroft Road | **Kept on purpose** (Paddy, 16 Dec 2026): it's a game choice |
| Bus stop 068000000346 | OSM: "Bishops Way" | NaPTAN: "Bancroft Road" | No in-game effect (flags show "Bus stop" only). Proposed OSM fix |
| Park extent | OSM 2008: eastern half | OS Open Greenspace 2026-10: one big park including the Bongs and Moorfield | Unchanged. Proposed OSM edit |
| Cycle parking | Condition: "covered" | Photos Aug 2026: uncovered | Uncovered, as built |

## Proposed OSM edits (for Paddy to make or approve)

Only Paddy's own survey, Mapillary photos, or other OSM-compatible open sources (OS OpenData such as Open Greenspace, NaPTAN) count as sources. Never Google, Apple, Bing Streetside screenshots, or council planning drawings.

| # | Edit | Evidence that OSM accepts | Status |
|---|---|---|---|
| 1 | Extend **Crow Wood Park** (w24960026, 2008) west to the boundary fences w1092922264/5, so it takes in the wooden playground, the big field and the skate end. Cut that area out of **The Bongs** (w25199935), for example by making The Bongs a multipolygon. Not every mapper will agree where the boundary sits (OS Open Greenspace treats the two as one park), so open a note or ask on the forum first | OS Open Greenspace 2026-10 (OGL, OSM-compatible); the boundary fences already in OSM; Paddy's survey | Ready to discuss |
| 2 | Fix the name of stop 068000000346 (n8939664331): `name=Bancroft Road` to match NaPTAN's CommonName (the street is Bancroft Road) | NaPTAN (OGL, OSM-compatible) | Ready |
| 3 | Add stop 068000000347, westbound on Bishops Way near (193.9, −136.9), **only after Paddy confirms the pole is there** | NaPTAN plus survey | Needs survey |
| 4 | Tag the shop parade's units (`shop=convenience`, etc.) with names | Survey (photo shot list #9). FSA confirms a convenience store trades there | Needs survey |
| 5 | Add the pavilion café: `amenity=cafe`, `name=The Glass Nook` on the pavilion (no building is mapped there at all; trace it from the OSM-allowed Bing/Esri layers in iD, or from the survey) | Survey; FSA (OGL) for the name | Ready, with survey |
| 6 | Add the 3 cycle stands: `amenity=bicycle_parking`, `bicycle_parking=stands`, `capacity=6` | Survey (the council photos are REFERENCE) | Needs survey |
| 7 | Add "Crow Wood Gardens" (13 homes, Crow Wood Lane) once built | Survey, or a later imagery layer that OSM allows | Needs survey |
| 8 | `check_date` tags on the park features Paddy surveys, so the next audit can see they're current | Survey | Any time |

## Paddy's walkaround kit

One visit resolves most of the STALE and UNKNOWN rows above. The items are in order of value. Positions are game metres (x east, z south). Photograph in daylight, with the phone's location turned on so each photo carries GPS and a timestamp. **Don't photograph people, children in the play areas, number plates or the fronts of private houses.** Frame shots so no one is in them, or wait until they've moved on.

### Shot list

| # | What | Where (game x, z) | Why (row it resolves) |
|---|---|---|---|
| 1 | The junior play area: one wide shot from each of its four corners, then one close shot per piece of kit (frame, slide, springers, roundabout, swings, nest swing), showing its colours | Fenced playground north of the main path, by the pavilion (x 38…61, z −21…18) | **Junior play kit: UNKNOWN.** The game generates generic kit there. Four corner shots are enough to place every piece. Include the 3 cycle stands by the north railing (one shot with the railing corner in frame) to fix their position. |
| 2 | The wooden playground: wide shots from the yellow gate and from the far (west) side; the climbing trail end-on; whether the grassy mound is still there | Wooden playground (x −21…15, z −82…−34), gate at (51, −21) | **Climbing trail layout: estimated. Mound: STALE (2015 only).** |
| 3 | The hut and both ramps: each ramp side-on (so the profile shows) and face-on; the hut from two sides, showing posts, panels and roof colour; the bins; any graffiti | Bongs end: hut (−43, −44), ramps (−40, −54) and (−42, −48) | **Hut colour: STALE (2015). Ramp size and height: estimated.** |
| 4 | The second self-closing playground gate | "Somewhere on the other side of the park" | **Second gate: UNKNOWN.** One photo with GPS fixes it. |
| 5 | The pavilion's north and west sides, the back door, the café sign and the opening-hours board (close enough to read) | Pavilion (57, −44); the garden path behind it | **Pavilion north/west façades and café signage: UNKNOWN.** |
| 6 | The Bongs gate: both piers and the gate, from the park side and from the Bongs side | (−44.5, −28.8) | **Bongs gate: STALE (2015).** The 2018 scheme says it was replaced. |
| 7 | The Bancroft Road park gate at the end of the alley, from the alley and from the park | (166, −35) | **Bancroft Road gate: estimated** (issue #73). |
| 8 | The west boundary fence: one shot along it, and one close up with something for scale | Along x ≈ −50, z −65…15 | **West boundary fence: STALE (2015).** |
| 9 | The shop parade straight on, from across Bancroft Road. Take it in two or three overlapping frames so every fascia can be read | Parade front (x ≈ 167, z −28…−5) | **Parade fascias: only KHL Domestics is legible.** |
| 10 | The courts: the Street Snooker panel (if it's still there), the signs, the bin and the kick wall | Cage (85, −12), kick wall (101, 5) | **Court extras: open.** |
| 11 | Both Barnes Road bus stops (pole, flag, any shelter) and any "BUS STOP" road markings on Bancroft Road. Check whether there's a westbound stop pole on Bishops Way just east of Bancroft Road | (152, 64), (151, 43); Bancroft Road; Bishops Way near (194, −137) | **Bus-stop pole colour; "BUS STOP" boxes: STALE. Stop 068000000347: UNKNOWN** (NaPTAN lists it; OSM doesn't). |
| 12 | The "20 ZONE" sign and the red entry treatment at the Bancroft Road / Bishops Way junction | (176, −129) | **Sign and red surface: STALE (2019 watermark).** |
| 13 | Moorfield: the rugby pitch fence, seen from Bishops Way or a public path; the clubhouse from the public side only | Moorfield (x 117…221, z −387…−303) | **Which pitch is the rugby pitch, and which buildings are the clubhouse: guesses.** Only from public land. |
| 14 | The block-paved forecourt and railings at the flats next to the parade, from the pavement | Flats w1354519471, south of the parade | **Still open.** |
| 15 | The new "Crow Wood Gardens" homes on Crow Wood Lane, from the road: where they sit and roughly what they look like | East side of Crow Wood Lane, which runs north–south at x ≈ 210–420, z −90…430 (exact site unknown) | **New since the 2025 aerial; not in OSM.** |
| 16 | The traffic humps and tables on Belmont Road | About (415–542, 140) | **In OSM since Sept 2026, not drawn in the game.** |

### Tape measurements

A 5 m tape is enough. Write each one down next to the photo number.

| Measure | Where | Current guess in the game |
|---|---|---|
| Cage goal: width, crossbar height, and the depth of the exit gap beside it | Cage, both ends | Crossbar about 2 m |
| Cage railing height, and the height of the yellow corner posts | Cage | 1.0–1.2 m |
| Kick wall: width and height | Open court, house end | 5 × 2.4 m |
| Skate ramp: deck height, width, and length from lip to toe; the flat between the two sides | Bongs end | 1.2 m high, 4.5 × 2.2 m, 3.8 m flat |
| Big-field goals: width and crossbar height | Big field | 3.66 m junior goals, picked from the pitch size |
| Pavilion terrace: the height of each step, and the number of steps | Pavilion front | 0.3 m in two steps |
| Gate openings: south gate, Bongs gate, Bancroft Road gate, both playground gates | As above | 2.6 m, 3 m, 3 m, 1.2 m |
| Bowling-green fence and west boundary fence heights | East and west sides | 2.4 m and 1.9 m |
| Hut: across the flats of the octagon, and the eaves height | Bongs end | 4.6 m across |

### Worth a phone 3D scan

An iPhone with LiDAR (Polycam, Scaniverse or the built-in Measure app) does these well. Export them as `.glb` or `.usdz`. They become Paddy's own data, so they can ship.

- The hut (walk round it once at arm's length).
- One skate ramp (side-on profile matters most).
- One cage goal with its railing and exit.
- The pavilion's south-west and north-east corners (for wall and roof heights).

### One slow video walk

Walk the park loop once, slowly, phone held upright, starting and ending at the Bancroft Road gate: alley → courts → pavilion → junior play area → wooden playground → Bongs end → big field → south gate → back along the main path. About 10 minutes. Leave GPS on. A geotagged video lets every position in this file be checked in one sitting.

### Make it open evidence: upload to Mapillary

Uploading the photos (not the people shots; Mapillary blurs faces and plates automatically, but it's better not to take them) to Mapillary makes them open (CC-BY-SA 4.0), dated and positioned. Then:

- They can be cited here as SHIP evidence.
- They become a valid source for OSM edits (Mapillary is allowed in OSM; Google is not).
- Other mappers can use them too.

The Mapillary app on the phone can capture as you walk, or upload the photos afterwards from mapillary.com/desktop-uploader.

## Decisions (Paddy, 16 Dec 2026)

- **Free data only.** Anything paid (for example OS NGD Buildings) is out.
- **No contact with the council:** no FOI request or email to the parks team. The play-area plan and the asset register stay unknown unless they turn up in public documents.
- **The proposed OSM edits are fine.** They're listed below for whoever does them, with an OSM account and a survey where marked.
- **Bobs House stays.** Its real-life occupant has given permission.
- **The parade's walk-in takeaway stays**, even though no takeaway trades on Bancroft Road.
- **Draw the traffic calming:** done (below).
- **EPC data: yes.** Paddy provided a free key, and only aggregates are used (see "EPC: what the estate's houses are").

## Terrain: feasibility note (not in scope; not started)

**What's real.** The EA 2022 composite DTM (OGL v3, 1 m, already cached by `tools/lidar/extract.py`) shows about 25 m of relief across the drawn map. That's about 34 m at the park, about 43 m in the north-west and 23–25 m in the south, with a north–south valley about 160 m west of the park. Inside the park itself, the fall is a few metres. That's enough to notice on foot, but not steep.

**What the game has.** The map is flat at y = 0. One hook already exists: `Terrain.heightAt(x, z)` in `src/world/terrain.js` (today it only does mounds, dips and the pavilion terrace). The player, NPCs, ball, vehicles, crows and most game modes already ask it for the ground height; about 40 files call it. So the moving parts are mostly ready.

**What would have to change.** Everything built once at load assumes y = 0:
- the ground plane and its grass mask;
- the road and pavement meshes, with their kerbs, markings and joints;
- the buildings (each would need a plinth down to its lowest corner, as real ones do on a slope);
- fences, garden walls, hedges and gates (per post or per panel);
- instanced props, trees and grass blades (one y offset per instance);
- shadows and the chunking (bounding boxes grow);
- and collision, plus any code that compares heights to decide "on the ground" or "on a roof".

The online protocol sends positions, so it would carry y too. That should be checked rather than assumed.

**Data cost.** A 2 m grid over the drawn area (about 1.5 × 1.5 km) is about 560k samples. Quantised to 16-bit, that's about 1.1 MB raw, or a few hundred kB as a PNG height map. A 4 m grid is a quarter of that and is still enough for gentle relief.

**Suggested path, in stages, each shippable on its own:**
1. The extractor writes a smoothed height grid. `Terrain.heightAt` adds it, times a `reliefScale` that defaults to 0, so nothing changes yet.
2. Drape the ground and roads at full scale on a test flag, and walk it.
3. Buildings get plinths; props and trees get per-instance offsets.
4. Fences and walls follow the ground.
5. Turn it on, perhaps at reduced scale first (for example 0.5×), to keep the streets readable.

Stages 2–4 touch the files that other threads own (World.js, roads.js, buildings.js, estate.js, props.js, Graphics.js), so this needs a dedicated thread and the head agent's agreement. A rough size: several days of work, plus a full browser regression pass.

## Privacy notes

- No resident names, house numbers or per-address data were recorded in this pass. The EPC and Land Registry data were assessed, not downloaded. The planning records are cited by reference and street, and private applications only by street and type of work.
- **"Bobs House"** is a fictional character's home at a real address. It ships: the occupant has given permission (Paddy, 16 Dec 2026).
- The shot list asks for no people, children or number plates, and for houses only from the pavement.
