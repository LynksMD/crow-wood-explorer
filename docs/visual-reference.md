# Crow Wood Park — visual reference

Evidence collected for matching the game to the real park and the streets around it. This file is text only; the imagery stayed private and is not part of the project.

Positions are game metres: x is east and z is south (−z is north), centred on 53.3776, −2.7150 (`src/core/geo.js`). To convert, lat = 53.3776 − z / 111319.5 and lon = −2.7150 + x / 66406.

**Confidence levels:**
- **High:** clearly visible in recent imagery, or stated by the council or designer.
- **Medium:** visible but small, old, partly hidden, or seen in only one source.
- **Low:** inferred, or the position was estimated from one panorama angle.

## Sources

| Source | What it gave | Date / notes |
|---|---|---|
| Google Street View: 430 panoramas indexed around the park; 36 recent ones downloaded at 1664×832 | Streets, junctions, the shop parade, signs, markings, fences, gates | Metadata says 2025-07 (308), 2024-06 (38), 2022-11 (52), 2015-07 (27) and 2008 (5). The copyright watermarks in the images range from 2012 to 2026, so some "2025" panoramas are older captures. The watermark is the better guide. |
| Street View, park interior | Paths, old pavilion, play area | **July 2015 only.** This is older than the 2019 rebuild, so it is used only for things that haven't changed. |
| Esri World Imagery, zoom 19 (Vantor WV02) | Layout: the new pavilion footprint, apron, hedges, copse, verges | 2025-05-02, 0.5 m/pixel. OSM lines were overlaid on a 20 m grid to read positions. |
| Arcus Consulting project page; Halton BC newsroom; Liverpool Echo | The 2019 pavilion: glazed viewing box, keeper's store, accessible WCs, roller shutters, roof extract fan, "stepped and graded access" | Photos and renders. The £470k scheme demolished the old keeper's hut and changing rooms. |
| Britbrief (08/07/2026); Plota (application 26/00168/HBCFUL, approved 29 Jun 2026) | "The Glass Nook" café in the pavilion unit: indoor and outdoor seating, orange and green chairs (photo) | Opening hours are on a council image; not modelled. |
| OpenStreetMap (bundled `public/data/map.osm.json`) | Roads, buildings, park polygons, bus stops, post box | The park polygon is rough (2009 Potlatch trace). |
| Street View, panorama hWLrsZQm9jtIl-siSYU8TQ at (41.3, −25.4), viewed at zoom 3–5 | Wooden play area, mound, swing, skate ramps, blue-roofed shelter, west boundary fence, Bongs gate pier | July 2015. Used only for things that the 2025 aerial confirms are still there. |
| Esri World Imagery, wider stitch (x −110…190, z −170…100) | Skate pad shape, ramp and shelter positions, swing beam, boundary fence line | Same 2025-05-02 capture as above. |
| HBC newsroom: call for a café operator (2026) | Photos from inside the pavilion: the courts' blue railing and yellow posts, the timber play kit to the west, black mesh enclosure, dark brick | Photos taken about February 2026 (high). |
| HBC newsroom 2018 ("half million pound makeover"); HBC spring 2019 magazine | Scheme scope: "new gates at Barnes Road and Bongs entrances"; play area works | Text and photos. |
| Arcus Consulting (2019) | Dark charcoal brick, grey cladding, thick corner columns, navy "crow wood park" panels by the door, white dot band on the glass, tall bowling-green weldmesh | Photos (medium–high). |
| Flickr (2016, 2017) | Winding garden path with a bench behind the pavilion; a Street Snooker panel by the courts | Old; used as supporting evidence only. |
| trucksandfins skatepark listing | "Widnes skatepark… miniramp" at 53.37807, −2.71560, about (−40, −52) | Matches the aerial. |
| Halton Playing Pitch Strategy (2013, 2021) | One youth 11v11 pitch at Crow Wood | No goal sizes or photos. |
| User (local knowledge) | Bowling green fenced high; courts fenced with something similar to it; no way through behind the pavilion; dip in the grass east of the wooden playground; goals facing the wrong way; hut and skate ramp at the Bongs end | Taken as ground truth for what exists. Positions came from the imagery. |
| User's own photos and a short video (December 2026; not kept in the repo, people in them) | Pavilion from the timber play area (north-west) and from the garden path behind; the cage railing close up; the timber swing both ways | Summer 2026 and winter 2026. The viewpoints were worked out from the layout (the swing at about (3, −58)); used for shapes, materials and colours. |
| User's own photos and video, second batch (December 2026; not kept in the repo) | A dusk view across the big field to the pavilion's north wall and bin enclosure, up on a rise; the junior play area; the cage gate; a 1 s video along the main path by the courts, looking west at the pavilion | December 2026, except the cage gate: a Snapchat memory **more than two years old**, so its railing colours don't override the Dec 2026 navy and galvanised finding. Used for shapes, colours and the lie of the land. |
| Environment Agency LiDAR Composite DTM 2022, 1 m (OGL v3) | The shape of the ground across the whole map (see `lidar.md`) | Survey after the 2019 park works (the new pavilion is in it). High. |
| Halton BC planning register (pa.halton.gov.uk), read 16 Dec 2026 | 26/00168/HBCFUL (café plans, form, site photo); 26/00326/COND (photos dated 20 Aug 2026); 16/00518/HBCFUL (2016 park plan, gates); 22/00403/NMA (pavilion render, 2022); Moorfield 22/00528/DEM, 23/00319/FUL, 23/00459/FUL; 24/00458/FUL (Crow Wood Lane homes) | REFERENCE. Dated documents; see `sources-2026.md` for the full list. |
| OS Open Greenspace 2026-10 | Park extents and 15 access points | OGL (SHIP), used only to confirm positions. |
| Food Standards Agency ratings API | The Glass Nook café rated 4 Aug 2026; a Bancroft Road convenience store rated 2 Nov 2026; no takeaway on Bancroft Road | OGL (SHIP). |
| NaPTAN (DfT), extract 16 Dec 2026 | Bus stops: names, positions, bearings | OGL (SHIP). Its dates are placeholders. |
| Rejected | "Crow Wood Playscape" image search results are **Lyme Park**, not Widnes. The "VICTORIA" red-brick pier on Mapcarta could not be tied to this park. | Not used. |

## Observations by location

### Park pavilion and apron (x 33–76, z −52 … −22)

**Confirmed:**
- **Pavilion (2019):**
  - Main block: flat dark roof, footprint about x 44.5–61, z −51…−44 (aerial; high).
  - Glazed square viewing box: x 61–69.5, z −50…−41, under a deep dark flat roof, with a pale rooftop fan housing near the centre (aerial and photos; high).
  - Glazing: full height, in black frames, with a band of perforated roller-shutter housings tucked under the roof edge (Arcus text and photos; high).
  - Main block walls: **dark charcoal brick** with lighter mortar and a dark-grey cladding fascia. An earlier pass had pale brick, which was wrong (Arcus and 2026 photos; high).
  - Glass box: thick dark-grey square corner columns and a white dot manifestation band on the glass (photos; high).
  - Two navy vertical timber panels lettered "crow wood park" in white flank the entrance door (photos; legible; high). There is also a tall dark louvred door (medium).
- **Terrace:** a raised, pale paved plinth across the south front, x 45.5–70, z −44…−36.5. It has two or three broad steps with dark nosings and stainless handrails down to the tarmac (photos; high for the steps, medium for the count).
- **West end (user photos, Dec 2026; high):** a bin/plant enclosure on the aerial footprint. It has a low dark-brick wall (about 1.35 m) with a darker coping, black steel bar panels on top between slim black posts to about 2.6 m, and a tall square brick pier (about 3.1 m) at its south-west corner, just past the building's corner. The low wall carries on south along the ramp. There's a CCTV dome on the fascia at the south-west corner. The south side of the enclosure and its gate aren't visible in any photo.
- **Behind the building:** a winding tarmac garden path with a bench and shrub beds (aerial and Flickr 2016; medium), and a tarmac strip along the poplar row at x ≈ 71 (aerial; medium). Neither is in OSM.
- **Café interior:** light tables, orange and green chairs (2026 photo; medium). The café is the glazed "Park Room" (33.5 m²) at the east end: counter on the north wall, about 5 tables, takeaway, open seasonal daylight hours (planning 26/00168/HBCFUL, approved 29 Jun 2026; high). It was trading by 4 Aug 2026 (FSA rating 5; high).
- **North (rear) wall (user photos and video, Dec 2026; high):** big pale buff-grey blocks with fine joints, over a dark brick plinth, rising to the parapet with no fascia band. No windows, grilles or green wall show. The dark brick turns the north-west corner as a narrow strip. The 2022 planning amendment (22/00403/NMA) had light grey render, two grilled windows and a green wall; the photos show the built wall differs. The east wall is still unseen.
- **Materials** (application form, Apr 2026): "copper glazed facing brick", membrane flat roof, slim dark-grey frames, structural glazing to the park room, smooth concrete paving. CCTV cameras under the canopy (site photo, winter 2025–26). The game keeps the dark charcoal brick from the photos; a glazed brick can read dark.
- **Cycle stands:** three stainless Sheffield stands on the tarmac against the junior play area's north railing, towards its west end, in front of a shrub bed. Uncovered, although the planning condition asked for cover (council photos dated 20 Aug 2026, 26/00326/COND, signed off 6 Oct 2026). High that they exist; position read from two photos (about ±3 m).
- **Tarmac apron:** roughly x 33–76, z −36…−22, joining the service road and park paths (aerial; high).
- **No hedge behind the building:** grass runs up to the north wall (user video, Dec 2026; high). The dark line on the May 2025 aerial about 2 m north of the wall, once drawn as a hedge, is the building's shadow.
- **Removed since 2015:** the green steel keeper's hut, the small green store, and the oval flower island in the apron. All three are in the 2015 panoramas but absent from the 2025 aerial and the council's account of the scheme (high).

**Estimated:**
- **Building heights:** main block about 3.3 m to the top of the fascia; glass box roof about 3.6 m.
- **South face of the main block:** the order of the shutter door, WC doors and window is from one oblique photo.
- **West end (x 40–45):** a pale shape on the aerial; modelled as the black mesh enclosure plus a ramp.
- **Terrace height:** 0.3 m in two steps.

**Unknown:**
- The enclosure's south side and gate, and the east wall of the brick block.
- Exact door count.
- Where exactly the garden path meets the back of the building.

### Bishops Way (north edge, z ≈ −145 … −120)

**Confirmed:**
- **Verges:** grass verges about 2–2.5 m wide between the kerb and the footway on both sides, with slab paths crossing them to the houses (Street View; high).
- **Surface:** tarmac carriageway (high).
- **Junction with Bancroft Road** (169, −135):
  - A red-surfaced entry treatment across the mouth of Bancroft Road, with a white give-way line (panorama pp5Pmw_9; watermark 2019; high).
  - A sign on the corner of Bancroft Road reading "20 / ZONE / Crow Wood Estate / Please drive carefully", red roundel on white, single grey pole, facing traffic entering the estate (high).
- **North side, x 13–38:** a young copse of birch and ash behind a black bar railing about 1.2 m tall. It replaces the timber post-and-rail fence assumed earlier (Street View and aerial; high for the railing, medium for the species).
- **North-west field entrance:** timber post-and-rail fence and field gates near the turning circle at (5, −129) (Street View; high).

**Estimated:**
- Copse tree positions (11 trees, x 15–37, z −140…−148), from the aerial canopy blobs.

### Bancroft Road and the shop parade (x 165–200, z −140 … 15)

**Confirmed:**
- **Yellow lines:** double yellows along the west kerb, and none along the parade forecourt kerb (2026-watermarked panorama XW4qUL9O; high).
- **Parade** (OSM building 1354519470):
  - Cream three-storey block with a sloping canopy in purple-brown along the ground floor (high).
  - Units from north to south:
    - pale fascias (lettering illegible);
    - a purple roller-shutter unit;
    - a unit with a decorated window;
    - a brown flats door;
    - a white door;
    - **"KHL Domestics"** on a red fascia (legible; high);
    - a purple fascia unit at the south end (illegible).
  - Unit positions along the front were fitted from panorama angles (medium, ±1.5 m).
- **Forecourt:** tarmac, with black bollards along its edge with the footway from about z −28 to −5 (high for the bollards, medium for the extent).
- **Three-storey flats** at 1354519469, 1354519471 and 1354519467: red-brick blocks with hipped roofs. 1354519471 has a block-paved parking forecourt on its west side and black railings (high).
- **Alley:** tall hedges and green railings each side of the footpath between Bancroft Road and the bowling green (high).
- **Park gate at the end of the alley** (166, −35): an OS Open Greenspace access point (2026-10) sits within 2 m of it (high for the position; its look is still estimated). Halton reinstated overnight locking of the gates at Crow Wood Park in Sept 2026 (HBC newsroom, 18 Sep 2026).
- **What the parade sells:** the FSA lists a convenience store on Bancroft Road, inspected 2 Nov 2026, and a childcare business (Nov 2024). There's no takeaway, café or pub on Bancroft Road. So the config's "takeaway" unit is a guess the open data doesn't support (medium; flagged to Paddy, not changed).

**Estimated:**
- A large lime west of Bancroft Road by the alley at about (164.5, −25) (low: one panorama, ±5 m).

**Discrepancy:** older panoramas (watermarked 2024, but autumn imagery that looks like 2015) show a red parade fascia scheme and a red "BUS STOP" marking at the north end. The 2026 imagery was preferred.

### Barnes Road and the south access road (z 55 … 250)

**Confirmed:**
- **Concrete carriageway:** pale concrete in jointed bays on Barnes Road and on the access road (OSM way 26525269) behind the south terraces. Seen at (82, 66), (33, 67), (17, 81), (−14, 84), (−37, 86), (−54, 95), (−65, 117) and (−66, 138) (high).
- **South park gate** (30.6, 62.5): red-brick piers with stone caps and dark-green bar gates. The opening is narrower than first modelled, about 2.6 m (medium). The position matches an OS Open Greenspace access point within 1 m (high). **Discrepancy:** the 2016 drawings (16/00518/HBCFUL) specify mild-steel double gates about 3.2 m wide between brick piers with sandstone-effect caps. Street View (2025) is newer, so 2.6 m stays until it's taped.
- **Grass islands** with single trees in the south loop at about (40.5, 69.7) and (25.5, 72) (medium).
- **Bus stop** "Barnes Road" (151.6, 63.7) and **post box** WA8 48 (152.9, 70.0) are both in OSM. The bus-stop pole looks green in Street View, while the game's is galvanised (medium; not changed).

**Estimated:**
- Concrete bay length of 4.6 m and the centre joint.

### Park interior (2015 Street View plus the 2025 aerial)

**Confirmed:**
- Tarmac paths with concrete edging (high).
- A Lombardy poplar row along the west side of the bowling green (aerial shadow; high).
- Limes and young trees as already placed (medium).

**Junior play area (OSM 1005829124), council photos dated 20 Aug 2026 (medium–high):** a light-blue bar railing with a yellow self-closing gate in the north side; a planted bed with a cordyline and shrubs inside the north railing; a galvanised arch frame with nets and swings; a curved grey panel; a red play panel with round holes at the north-west corner; a blue seat or see-saw. The generated kit already matches the railing, gate, bed and frame. The other pieces and their layout are still not known.

The same photos show white goals at both ends of the big field, lamp columns along the main path west of the play area, and dark-green weldmesh along the far west boundary. That's the first post-2015 evidence for the west fence (medium; too far away to measure its height).

**Unknown:** the rest of the junior play area equipment after 2019. The aerial shows a new playground layout, but individual pieces can't be resolved at 0.5 m, so the existing OSM-driven equipment is kept.

### Courts and bowling green (x 70–120, z −85 … 14)

**Confirmed:**
- **Courts:** only the northern court (OSM 1005829126, the one by the main path) is fenced. It has a low blue vertical-bar fence, about 1.0–1.2 m, between chunky yellow posts that are taller at the corners, plus yellow basketball posts (2026 photo and user; high). The southern court (OSM 1005829125) is plain tarmac with no fence, goals or hoops (user, and the aerial, which shows a fence line round the north court only; high).
- **Bench:** on the far side of the main path from the cage, level with the centre circle and facing the cage (user, December 2026; exact spot estimated): about (85.4, −27.7), facing south.
- **Goals in the cage:** a goal built into the railing at each end (yellow posts, crossbar about 2 m, backboard with a basketball ring above). **You get in and out beside the goal, not through it:** one side of each goal slopes into an exit; there's no entrance in the sides of the cage (user, December 2026; high that it's so). Which side of each goal has the exit isn't known; both are on the side nearer the main path (low).
- **Kick wall ("football pool wall"):** on the open court, at the end nearer the houses, in line with the cage goals (user, December 2026). Drawn like the teal rebound panel in the 2026 photo; its size is estimated.
- **Bowling green** (OSM 907313879): dense dark-green weldmesh about 2–2.4 m tall all round (Arcus 2019 and user; high).

**Seen but not modelled:** a green panel, a "no dogs" sign and a litter bin at the courts (2026). A Street Snooker panel in front of a 3 m weldmesh fence (Flickr 2017; may be gone).

**The lie of the land (user's photo and the DTM, Dec 2026; high):** the pavilion, courts and bowling green stand on a plateau about 2 m above the big field. From the field the pavilion's north wall and bin enclosure are seen up on the rise, with the bank in front. The DTM puts the bank along x ≈ 20–40 (36.5–38 m on top, 34–35 m below). The game was flat here; it now follows the DTM.

**Seen in the user's December 2026 photos and video, not modelled yet:**
- **Junior play area:** blue wetpour; a teal log rocker on grey posts; a red swing frame with a blue top bar and cradle seats; a springer; a roundabout. A light-blue railing, a hedge, and red-brick houses behind.
- **Cage:** faded blue paint on the tarmac inside, and a yellow arched basketball frame over the gate (from the old photo; the frame is probably still there, the colours may not be).
- **Main path by the courts:** patched tarmac (darker rectangles), a gully grate at the edge, and a second path running parallel beyond a grass verge. Lamp columns, the cage railing, the bowling green's dark weldmesh fence and a tall poplar beyond.
- **Pavilion, from the east along the path:** the dark glass box under its deep roof, with the pale rooftop fan unit showing above the roofline.

### Big field (OSM pitch 1092922263, x −32…11, z −15…22)

- White goals with nets, on the end lines, the nets behind the line (2015 Street View and user; high). The game had the nets pointing into the pitch and the frames 1 m inside the line; both are fixed.
- **Estimated:** goal size. The pitch polygon is small for the youth 11v11 pitch the council lists, so the game picks 3.66 m junior goals from its area.

### Wooden playground (OSM 1108810458, x −21…15, z −82…−34)

**Confirmed:**
- **Timber A-frame swing:** beam running NE–SW at about (−1, −58) (2025 aerial). User photos (Dec 2026; high): weathered grey log legs splayed across the beam, no cross braces, a galvanised steel tube beam, and one black rope nest seat on chains, with rubber grass mats worn through underneath. The flat and cradle seats in 2015 Street View are gone.
- **Timber climbing frame:** pale log posts with horizontal rails, a long sloping log and a taller leaning A-frame (2015 Street View and 2026 café photo; high that it exists).
- **Grassy mound** by the swing, about 2.5 m high at about (2, −57) (DTM 2022; high). The 2015 Street View showed it; the hand-made one was 1.2 m at (−7, −51), which was too low and in the wrong place.
- **Dip** in the grass east of the playground (user; high that it exists). The DTM shows it as the low ground between the mound and the bank up to the pavilion, rather than a hollow of its own.

**Estimated:**
- Climbing frame position (−13, −44) and its layout.
- Nothing about the ground any more: the mound and the dip now come from the DTM. The hand-made `ground_shape` mound and dip are used only if the DTM fails to load.

### Bongs end: skate pad, shelter and gate (x −56…−30, z −67…−26)

**Confirmed:**
- **West boundary fence** (OSM 1092922264/5): tall dark-green weldmesh, about 1.8–2 m (2015 Street View; high). The game drew it as a 1.25 m bow-top railing.
- **Bongs entrance gate** at about (−44.5, −28.8), where the path crosses a gap in the boundary fence: a red-brick pier with a stone cap (2015 Street View; high). The 2018 scheme lists "new gates at Barnes Road and Bongs entrances".
- **Skate pad:** a D-shaped tarmac pad on the Bongs side of the fence, x −53…−36, z −65…−30, joining the path by the gate (aerial; high).
- **Mini ramp / quarter pipe:** galvanised, with a mesh guard rail, at about (−40.3, −54.2), about 4.5 m × 2.2 m. Its pale sunlit face points south (aerial, 2015 Street View and trucksandfins; high).
- **Second side of the mini ramp:** the same quarter pipe as the first, facing it (user, local knowledge: "both sides of the skate ramp are the same as the bigger one"; the 2015 crop shows two units with mesh guard rails). The aerial shows a smaller pale unit at about (−41.5, −46.8), probably because its face is in shadow. An earlier pass modelled it as a small kicker there, which was wrong. It is now on the first one's axis, 6 m centre to centre, at (−41.65, −48.36), to clear the hut.
- **Youth shelter ("the hut"):** an octagon about 4.6 m across with a blue roof, at about (−42.7, −43.8) (aerial and 2015 Street View; high). A zoom-5 crop of panorama hWLrsZQm9jtIl-siSYU8TQ (July 2015) shows a shallow blue roof with wide eaves on **dark-blue** posts with barred panels; an earlier pass had dark-green posts, which was wrong (medium–high).
- **Ramps in the same crop:** two galvanised units with tall mesh guard rails on their decks (medium); the left one has graffiti on its face, which isn't modelled.

**Estimated:**
- Ramp height (1.2 m), and the 3.8 m of flat between the two sides.
- The shelter's panels, open front and bench.
- Two bins on the pad (not modelled).

## What changed in the game

| Change | Where | Config / code |
|---|---|---|
| New pavilion: brick block, glass café box, terrace, hedge | park centre | `glass_pavilion`, `hedge` extras; `landmarks.js` |
| Old green hut, store and flower island removed | park centre | `pavilion`, `store`, `flower_island` entries dropped from the config (the types are still supported) |
| Apron resized to the aerial | park centre | `surface` extra |
| Concrete Barnes Road and access road | south | `roads` → `surface: concrete` (`roads.js` joint shader) |
| Grass verges on Bishops Way | north | `roads` → `verge: 2.2` (roads, ground grass mask, garden depth, poles) |
| Double yellows, west kerb of Bancroft Road | east | `roads` → `markings: ["double_yellow_right"]` |
| Red entry treatment at Bancroft Road / Bishops Way | north-east | `surface` extra with `color` |
| "20 ZONE Crow Wood Estate" sign | north-east | `road_sign` extra (text drawn into the sign atlas) |
| Copse with black railing instead of post-and-rail | north | `fence` (railing, black) and `tree` extras |
| Parade units, "KHL Domestics" fascia, purple shutter, bollards | east | `buildings.w1354519470.units`; `bollards` extra |
| South gate narrowed to 2.6 m; island trees; lime by the alley | south / east | config extras |
| Sign atlas fix: street plates are drawn smaller, only for streets in the play area, and the atlas is 2048×4096 | — | `textAtlas.js`, `roads.js`, `World.js`. Before this, the plates filled the atlas and every shop fascia and notice board was silently dropped. |

| Courts: navy-framed railing with galvanised bars and rounded yellow posts (user photo, Dec 2026) round the northern court only, entered through goal openings at each end (or by climbing the railing); southern court open tarmac | east | `park.js` (`courtPosts`, `cageGoal`); `playgrounds` → `"open"` |
| Rear gardens that back onto the park run to the real park edge, so their fences line the park boundary | north | `estate.js` |
| Every enclosure has a way in: the play area gate is no longer assigned to a short corner edge (which drew no gap), court gates never land on a shared edge, and bowling-green benches keep clear of its gate | park | `park.js` |
| Bench moved off the court onto the grass beside it | east | first `extras` entry |
| Bowling green fence 2.4 m weldmesh with a narrow gate | east | `park.js` |
| Goals turned so the nets are behind the line, frames on the painted goal line | big field | `park.js` |
| Pavilion: dark brick, corner columns, dot band, "crow wood park" panels, raised terrace with steps (walkable), black mesh enclosure | park centre | `landmarks.js`, `terrain.js` (platforms) |
| Garden path and poplar-row path behind the pavilion, gap in the back hedge | park centre | `footpath` extras; hedge split in two |
| Wooden playground: generated kit replaced by the real timber swing and climbing frame; mound; dip | west | `playgrounds` → `"none"`, `timber_swing` / `timber_climber` / `ground_shape` extras; `terrain.js`, `ground.js` (the ground is cut and patched under shapes) |
| Skate pad, mini ramp (two quarter pipes) and blue-roofed youth shelter | Bongs end | `surface`, `skate_ramp` and `shelter` extras; OSM skate slab dropped with `"none"` |
| Bongs entrance gate | Bongs end | `park_gate` extra |
| West boundary fences 1.9 m weldmesh | west | `barriers` overrides; OSM barrier ids and heights in `osm.js`; weldmesh in `props.js` |

## Still open (not done, or not verifiable)

Refreshed 16 Dec 2026. The freshness audit and Paddy's shot list in [`sources-2026.md`](sources-2026.md) say which photo or measurement closes each one.

- Pavilion: the enclosure's south side and gate, the east wall of the brick block, and the café sign and opening-hours board.
- The junior play area's layout beyond what the Aug 2026 photos show; the exact position of the cycle stands.
- Court extras: the Street Snooker panel (in the 2016 plan; last photographed in 2017), signs and a bin.
- The hut's colours and panels (2015), the ramp sizes, the skate pad's bins, and any graffiti.
- The Bongs gate (2015 pier only; the 2016 permission replaced it), the Bancroft Road gate's look, and the second self-closing playground gate.
- The south gate's width: 2.6 m from Street View against 3.2 m in the 2016 drawings.
- What each parade unit sells (only KHL Domestics is legible; FSA says no takeaway).
- "BUS STOP" road boxes on Bancroft Road; the bus-stop pole colour; whether NaPTAN stop 068000000347 (westbound on Bishops Way) has a pole.
- The block-paved forecourt and railings at flats 1354519471.
- Bungalows with black railings, brown lean-to porches, and screen-block walls in the estate. Roof shapes, hip or gable, are still random; see the LiDAR prototype in `sources-2026.md`.
- Moorfield: which pitch is the rugby pitch, and which buildings are the clubhouse.
- New since the 2025 aerial and not in OSM: "Crow Wood Gardens" (13 homes, east side of Crow Wood Lane, residents from Dec 2026).
- The park outline in OSM (2008, eastern half only): proposed edit in `sources-2026.md`.

## December 2026 changes (local knowledge and models)

| Change | Where | Config / code |
|---|---|---|
| Cage goals closed; exits beside the goals with an angled railing; mesh back behind each goal | courts | `park.js` |
| Bench by the main path facing the cage | courts | first `extras` entry |
| Kick wall on the open court, house end | courts | `kick_wall` extra |
| Self-closing yellow gate (F) into the playground by the main path, near Lano's spot. A second one is somewhere on the other side of the park; its position isn't known yet | playground | `swing_gate` extra, `gates.js` |
| Gaps between the back gardens on the south side closed; the only way out that side is the south-west path | south | top-level `fences` |
| Moorfield: now one big stretch of grass; the football pitches and the bowling green are gone; one rugby pitch behind a high galvanised barbed-wire fence; the clubhouse is abandoned and burnt out. **Which mapped pitch is the rugby pitch, and which buildings are the clubhouse, are guesses** (the pitch next to the club buildings, OSM w423100253; buildings w101608690/1) | north | `areas`, `buildings` (`"style": "derelict"`) |
| Hut, ramps, cage goals, gate piers, benches and the playground gate are Blender models | park | `docs/models.md` |

**Moorfield clubhouse evidence (Dec 2026):**
- A planning photo dated 7 Oct 2022 (22/00528/DEM) shows a red-brick clubhouse with a pitched roof, a "The Moorfield" sign and green steel railings.
- Demolition was refused in Nov 2022, and again in June 2025 (23/00319/FUL), along with the Bellway housing scheme (23/00459/FUL). No appeal is listed.
- So it's still standing.
- The 2021 LiDAR still shows pitched roofs on w101608690/1 (ridges 6.3 m and 5.4 m), so a fire, if it took the roof, came after Feb 2021.

## December 2026 changes (real ground)

| Change | Where | Evidence | Config / code |
|---|---|---|---|
| The whole map follows the real ground: the park's plateau and bank, the mound by the swing, the valley and road cutting to the west, the rise to the north-west. Roads, paths, fences and walls drape over it; houses, the pavilion and the play kit sit level on it; bridges span the cutting | whole map | EA LiDAR DTM 2022 (OGL); user's photo of the field and the pavilion on its rise (Dec 2026) | `tools/lidar/terrain.py` → `public/data/terrain.bin`; `terrain.js`, `drape.js`, `ground.js`, `World.js`, `roads.js` (bridges), `buildings.js` / `park.js` / `landmarks.js` (rigid pieces); see `lidar.md` |

## December 2026 changes (map accuracy pass)

| Change | Where | Evidence | Config / code |
|---|---|---|---|
| Three stainless Sheffield cycle stands against the junior play area's north railing | park centre, about (44–46, −21.5) | Council photos 20 Aug 2026 (26/00326/COND); high that they exist, low for the exact spot | `cycle_stand` extras; new `cycle_stand` prop in `props.js` |
| Pavilion north wall rendered light grey, with dark-grey grilles on two of its high windows | park centre | Planning 22/00403/NMA (approved 1 Sep 2022); medium | `landmarks.js` (`glassPavilion`) |
| Moorfield clubhouse drawn in smoke-darkened red brick instead of grey render (still derelict) | Moorfield | Planning photo 7 Oct 2022; demolition refused 2022 and 2025; medium (which buildings are the clubhouse is still a guess) | `buildings.w101608690/1.brick` |
| Solar panels on about 4% of pitched house roofs, on the slope facing most nearly south (own random seed, so other houses don't change). `"solar": true` / `"noSolar": true` in a `buildings` override forces it either way | estate | EPC register, Dec 2026: 3% of 651 homes have solar panels; only the whole-estate figure is used | `buildings.js` (`addPitchedRoof`) |
| Speed humps and raised tables from OSM: Belmont Road's 3 humps and 2 tables (mapped Sept 2026 from street-level imagery), and 16 more across the drawn map. 75 mm high, kerb to kerb, a round-top hump 3.7 m long or a flat-top table with 1 m ramps, a white triangle per lane on each approach ramp. The ground follows them, so cars bump over them and people step onto them. The sizes are standard UK values, not measured | estate roads | OSM `traffic_calming` nodes | `osm.js` (`calming`), `roads.js` (`addCalming`), `terrain.js` (`addBump`: not a platform, so cars aren't stopped), `World.js` (passes `terrain`), `scripts/fetch-map.mjs` (keeps the tags); bundled map re-fetched |
| Gate notes updated: OS Open Greenspace access points confirm the Bancroft Road and south gates; the 2016 drawings give 3.2 m for the south gate | park edges | OS Open Greenspace 2026-10 (OGL); 16/00518/HBCFUL | `park_gate` notes only (nothing moved) |

