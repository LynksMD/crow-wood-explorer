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
- **West end:** a tall black steel mesh enclosure, about 2.4 m, beside a low dark-brick wall (2026 photo; medium).
- **Behind the building:** a winding tarmac garden path with a bench and shrub beds (aerial and Flickr 2016; medium), and a tarmac strip along the poplar row at x ≈ 71 (aerial; medium). Neither is in OSM.
- **Café interior:** light tables, orange and green chairs (2026 photo; medium).
- **Tarmac apron:** roughly x 33–76, z −36…−22, joining the service road and park paths (aerial; high).
- **Hedge:** a dark hedge line about 1.5 m tall behind the building at z ≈ −52 (aerial; medium for the height). The garden path passes through a gap in it.
- **Removed since 2015:** the green steel keeper's hut, the small green store, and the oval flower island in the apron. All three are in the 2015 panoramas but absent from the 2025 aerial and the council's account of the scheme (high).

**Estimated:**
- **Building heights:** main block about 3.3 m to the top of the fascia; glass box roof about 3.6 m.
- **South face of the main block:** the order of the shutter door, WC doors and window is from one oblique photo.
- **West end (x 40–45):** a pale shape on the aerial; modelled as the black mesh enclosure plus a ramp.
- **Terrace height:** 0.3 m in two steps.

**Unknown:**
- North and west façades.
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

**Estimated:**
- A large lime west of Bancroft Road by the alley at about (164.5, −25) (low: one panorama, ±5 m).

**Discrepancy:** older panoramas (watermarked 2024, but autumn imagery that looks like 2015) show a red parade fascia scheme and a red "BUS STOP" marking at the north end. The 2026 imagery was preferred.

### Barnes Road and the south access road (z 55 … 250)

**Confirmed:**
- **Concrete carriageway:** pale concrete in jointed bays on Barnes Road and on the access road (OSM way 26525269) behind the south terraces. Seen at (82, 66), (33, 67), (17, 81), (−14, 84), (−37, 86), (−54, 95), (−65, 117) and (−66, 138) (high).
- **South park gate** (30.6, 62.5): red-brick piers with stone caps and dark-green bar gates. The opening is narrower than first modelled, about 2.6 m (medium).
- **Grass islands** with single trees in the south loop at about (40.5, 69.7) and (25.5, 72) (medium).
- **Bus stop** "Barnes Road" (151.6, 63.7) and **post box** WA8 48 (152.9, 70.0) are both in OSM. The bus-stop pole looks green in Street View, while the game's is galvanised (medium; not changed).

**Estimated:**
- Concrete bay length of 4.6 m and the centre joint.

### Park interior (2015 Street View plus the 2025 aerial)

**Confirmed:**
- Tarmac paths with concrete edging (high).
- A Lombardy poplar row along the west side of the bowling green (aerial shadow; high).
- Limes and young trees as already placed (medium).

**Unknown:** the junior play area equipment after 2019. The aerial shows a new playground layout, but individual pieces can't be resolved at 0.5 m, so the existing OSM-driven equipment is kept.

### Courts and bowling green (x 70–120, z −85 … 14)

**Confirmed:**
- **Courts:** only the northern court (OSM 1005829126, the one by the main path) is fenced. It has a low blue vertical-bar fence, about 1.0–1.2 m, between chunky yellow posts that are taller at the corners, plus yellow basketball posts (2026 photo and user; high). The southern court (OSM 1005829125) is plain tarmac with no fence, goals or hoops (user, and the aerial, which shows a fence line round the north court only; high).
- **Bench:** on the far side of the main path from the cage, level with the centre circle and facing the cage (user, December 2026; exact spot estimated): about (85.4, −27.7), facing south.
- **Goals in the cage:** a goal built into the railing at each end (yellow posts, crossbar about 2 m, backboard with a basketball ring above). **You get in and out beside the goal, not through it:** one side of each goal slopes into an exit; there's no entrance in the sides of the cage (user, December 2026; high that it's so). Which side of each goal has the exit isn't known; both are on the side nearer the main path (low).
- **Kick wall ("football pool wall"):** on the open court, at the end nearer the houses, in line with the cage goals (user, December 2026). Drawn like the teal rebound panel in the 2026 photo; its size is estimated.
- **Bowling green** (OSM 907313879): dense dark-green weldmesh about 2–2.4 m tall all round (Arcus 2019 and user; high).

**Seen but not modelled:** a green panel, a "no dogs" sign and a litter bin at the courts (2026). A Street Snooker panel in front of a 3 m weldmesh fence (Flickr 2017; may be gone).

### Big field (OSM pitch 1092922263, x −32…11, z −15…22)

- White goals with nets, on the end lines, the nets behind the line (2015 Street View and user; high). The game had the nets pointing into the pitch and the frames 1 m inside the line; both are fixed.
- **Estimated:** goal size. The pitch polygon is small for the youth 11v11 pitch the council lists, so the game picks 3.66 m junior goals from its area.

### Wooden playground (OSM 1108810458, x −21…15, z −82…−34)

**Confirmed:**
- **Timber A-frame swing:** pale log beam running NE–SW at about (−1, −58). The beam shows on the 2025 aerial; the swing in use is in 2015 Street View (high).
- **Timber climbing frame:** pale log posts with horizontal rails, a long sloping log and a taller leaning A-frame (2015 Street View and 2026 café photo; high that it exists).
- **Grassy mound,** about 1–1.5 m high, between the climbing frame and the swing (2015 Street View; medium that it's still there).
- **Dip** in the grass east of the playground (user; high that it exists).

**Estimated:**
- Climbing frame position (−13, −44) and its layout.
- Mound at (−7, −51), radius 8 m, height 1.2 m.
- Dip at (24, −58), radius 8 m, depth 0.8 m. This is low confidence: the position comes only from "to the right of the wooden playground", read as east when seen from the main path.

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

| Courts: blue bar railing with yellow posts round the northern court only, entered through goal openings at each end (or by climbing the railing); southern court open tarmac | east | `park.js` (`courtPosts`, `cageGoal`); `playgrounds` → `"open"` |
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

- Pavilion north and west façades, the real door layout, and the café signage. The 2026 opening-hours board was only seen as a small thumbnail.
- The new 2019 junior play equipment.
- Court extras: the rebound panel, the Street Snooker panel and signage.
- Whether the play mound is still there (only seen in 2015), and the exact position and depth of the dip.
- Skate pad bins and any graffiti or markings on the ramps.
- "BUS STOP" road boxes on Bancroft Road. They appear in older imagery only, and their positions are uncertain.
- Bus-stop pole colour.
- The block-paved forecourt and railings at flats 1354519471.
- Bungalows with black railings, brown lean-to porches, and screen-block walls in the estate.
- The council planning portal (26/00168/HBCFUL) may hold drawings of the café unit; it wasn't fetched.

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

