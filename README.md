<img src="assets/icon.svg" width="64" height="64" alt="">

# Crow Wood Explorer

A browser game where you walk around a 3D version of **Crow Wood Park, Widnes** and the streets around it: the park, The Bongs woodland, the pitches and playgrounds, and roughly 2,000 houses and other buildings on their real footprints.

Version 2 gives the place a realistic look:

- Textured brick and render houses with windows, doors, porches, chimneys, gutters and tiled or slate roofs.
- Roads with kerbs, pavements, line markings, junction give-way lines, zebra and signal crossings, and street name plates.
- Leafy trees that sway in the wind, hedges, and real grass blades.
- UK street furniture.
- A late-afternoon sky with drifting clouds, height haze that warms toward the sun, soft sun shadows, ambient occlusion and a filmic grade, framed by an over-the-shoulder follow camera.

It opens on a main menu: **Free Roam**, **Story Mode** and **Online**. On the playtest site Story Mode still shows *Coming soon*: it's being built up (its first mission: get Lano's ball back off the pavilion roof without getting caught by the PCSOs; see [Story Mode](#story-mode-and-the-pavilion-roof)). In the football cage you can kick a ball about or play **Once Bounce** against Lano.

You can add people from photos (see [Adding your characters](#adding-your-characters)). **Online** lets up to 4 friends share a private lobby by link (see [Playing online](#playing-online)); what's planned next is in [`docs/roadmap.md`](docs/roadmap.md).

![The park from above: football cage, playgrounds, pavilion and pitches](docs/screenshots/park-overview.jpg)

## Screenshots

| | |
|---|---|
| ![Terraced houses on Bancroft Road](docs/screenshots/street.jpg) | ![The football cage and playground](docs/screenshots/cage-and-playground.jpg) |
| Brick terraces, front gardens and road markings on Bancroft Road | The football cage, kick wall and playground |
| ![A game of Once Bounce against Lano](docs/screenshots/once-bounce.jpg) | ![The skate pad and youth shelter by The Bongs](docs/screenshots/skate-pad.jpg) |
| Once Bounce against Lano in the cage | The skate pad and youth shelter by The Bongs |
| ![Lano by the pavilion playground](docs/screenshots/lano.jpg) | ![The full map; click to travel](docs/screenshots/map.jpg) |
| Lano by the playground | The full map (`M`): click anywhere to travel there |

## Got an idea? Found a bug?

Friends' ideas are what decide what gets built next.

- **Feature ideas:** [open an idea](https://github.com/patrickballard/crow-wood-explorer/issues/new?template=feature_idea.yml) or post in [Discussions → Ideas](https://github.com/patrickballard/crow-wood-explorer/discussions/categories/ideas) if you want to chat it through first.
- **Something broken:** [report a bug](https://github.com/patrickballard/crow-wood-explorer/issues/new?template=bug_report.yml), and say what device and browser you were on.
- **Vote:** add a 👍 to the ideas you want most. The ones with the most votes go to the top of the list.

---

## Quick start

You need **Node.js 20 or newer** ([nodejs.org](https://nodejs.org), or `nvm install 24`).

```bash
npm install      # once
npm run dev      # starts the game and opens it in your browser (http://localhost:5173)
```

The map data is already in the repo (`public/data/map.osm.json`), so the game works without fetching anything first.

To build a static version you can put on any web host (Netlify, GitHub Pages, itch.io, …):

```bash
npm run build    # output goes to dist/
npm run preview  # check the built version locally
```

## Your first five minutes

The first time you play, the game shows you round instead of listing every key at once:

- **Lano's waiting.** You start facing Lano, who's marked on your minimap and has a ▼ over his head. Walk up to him and he comes over and points out the swings, the skate ramp and the cage. `F` moves the chat on.
- **Lano's list** (top-left) has four things to try: go on the swings, skate the mini ramp, play Once Bounce (online: a kickabout in the cage) and ask Lano to come along. Each one ticks off when you do it. The nearest one left is your goal: it shows how far away it is and which way to go. Click an item to head for that one instead.
- **One control at a time** (bottom-left): walking and looking first, `Shift` to sprint on a long walk, `M` for the map once Lano has pinned his places on it, then `H` for the rest. Each hint goes away once you've used it and doesn't come back. Swings, the skateboard, cars and so on already show their own controls when you're next to or on them.
- **Points of interest** are on the minimap and the full map (`M`): the cage, the swings, the skate ramp, the kick wall, the pavilion café and, while you need him, Lano. Places you've been are dimmed. When your goal is off the edge of the minimap, its icon sits on the rim pointing the way.

**Skip** on the list turns all this off. The help screen (`H`) still lists every control, and its **Run the guide again** button starts over. Progress is saved in this browser (localStorage `explorer.onboarding`).

## Controls

| Action | Keyboard / mouse | Phone / tablet |
|---|---|---|
| Walk | `W A S D` or arrow keys | Left thumb (virtual joystick) |
| Sprint (uses stamina; the bar next to your name) | hold `Shift` | Push the joystick all the way |
| Jump | `Space` | **Jump** button |
| Climb over a fence (up to 2 m) | `Space` while walking into it (a prompt shows when it's possible) | **Climb** button (the Jump button changes) |
| Climb the pavilion's drainpipe (round the back, by the gap in the hedge; not on the playtest site yet) | `F` at its foot, then `A` `D` `A` `D`… hand over hand; `S` climbs down | **Climb**, then push the joystick left, right, left… |
| On the pavilion roof: climb down / jump down | `F` at the top of the pipe / `Space` at an edge | **Climb** / **Jump down** button |
| Look around | Drag with the mouse, or `Q` / `E` | Drag with your right thumb |
| Zoom | Mouse wheel | Pinch |
| Kick the ball / open or close a gate / talk to someone nearby | `F` or `Enter` | **Kick** / **Open** / **Close** / **Talk** button |
| Kick / punch, anywhere on foot: the ball, or people (a punch makes them stagger; three in a row or a kick puts them on the floor). Online, a player you hit is knocked back a step | `X` / `V` | **Kick** / **Punch** buttons |
| Grapple: grab someone, keep pressing Y to hold on, then (with the bar green) V takes them down into a pin or X throws them; F lets go. Someone strong can grab you back: mash Y to break free. Not online yet; numbers in `src/game/grapple/settings.js` | `Y` | **Grab**, then **Grip** / **Take down** / **Throw** / **Let go** |
| Start or leave Once Bounce (near the cage) | `B` | **Once Bounce** / **Leave** button |
| Once Bounce: keepy-uppy (and start / serve / rematch) | `F` or `Enter` | **Tap** (**Start** / **Drop** / **Rematch**) button |
| Once Bounce: return the ball to Lano's half | `Space` (hold `A`/`D` to aim left/right, `W`/`S` deep/short) | **Return** button (aim with the joystick) |
| Restart Once Bounce at 0–0, or bring the ball back to the cage | `R` | **Restart** button |
| Use the play equipment (swing, see-saw, roundabout, springer, slide, monkey bars, climbing frames, benches, the skateboard) | `F` next to it (the prompt says what it does); `F` again gets off | **Use** / **Off** button |
| On it: pump the swing, push the roundabout, lean on the board · jump off, push off, ollie | `W` (and `A`/`D`, `S` to slow down) · `Space` | Joystick · **Jump** / **Push** / **Ollie** button |
| Ask Lano to come and play (and to go home again) | `L` near Lano | **Lano** / **Bye Lano** button |
| Hide and seek with Lano (Lano near you, or following you) / stop it | `K` | **Hide & seek** / **Stop hide & seek** button |
| Answer 20p John | `1` / `2` / `3` | Tap an answer |
| Hide in a den, log pile or bushes / come out · seeker: look in a hiding spot | `F` at the spot | **Hide** / **Look** button |
| Go into a shop, the chippy or a pub / see what's on a shelf, in a fridge or at the counter / back out | `F` at the door / facing it, then `1`–`9` to buy / at the door inside | **Door** / **Buy** button |
| Break into a parked car or van (jiggle the door; sometimes the alarm goes off) / get in one you've taken before | `F` next to it | **Car** button |
| Drive: accelerate / brake, then reverse / steer | `W` / `S` / `A` `D` | Joystick |
| Handbrake: at speed, tap it while steering into a corner, then hold `W` to drift (slides score points; mounds in the park give you air) · horn | `Space` · `X` | **Drift** button |
| Put the car back on the nearest road (if you're stuck) | `R` while driving | **Road** button |
| Get out (slow down first; it rolls on without you) | `F` while driving | **Get out** button |
| Get on a bike / get off (slow down first). Push bikes, Sur-Rons and Talarias are left outside the shops, the chippies, the pubs and at the skate pad; a moped or a motorbike you hot-wire first (sometimes the alarm goes off) | `F` next to it / `F` | **Ride** / **Get off** button |
| Ride: go, brake, steer · hop (push bike) or hold for a wheelie (motor bikes: hold `Space` and feather `W`; `S` drops it, too far and you loop it) · bell / horn | `W` / `S` / `A` `D` · `Space` · `X` | Joystick · **Hop** / **Wheelie** button |
| Chat (online) | `T`, type, `Enter` | – |
| Full map, click to travel | `M` or click the minimap | Tap the minimap |
| Change character (opens the character screen) | `C` (not during a match) | **Change** button |
| Copy current lat/lon | `P` or the **Copy** button | **Copy** button |
| Graphics quality (High / Medium / Low) | `G` or the **Graphics** button | **Graphics** button |
| FPS and performance readout | `` ` `` (backquote), or add `?fps` to the address | – |
| Challenge board (challenges, hidden crows, wardrobe, friends' records) | `J` or **★ Challenges** | **★ Challenges** button, or tap the Today list |
| Wait till 8 pm (at night: till 8 am), playing on your own. The park's clock runs all the time, an hour every 10 minutes, and it's the same for everyone (worked out from real time), so night comes for everyone at once (online, anyone in the lobby can skip for everyone, the night to 8 am or the day to just before 8 pm, once every 3 seconds). At 8 pm Yusuf, the park keeper, drives in along the roads in his hi-vis, locks a gate on every way into the park and searches it with a torch until he goes home at 9:15; the gates stay locked till 8 am (Space climbs over one). If you stay in, keep out of his beam: the big bushes along the back-garden fences and the hut by the skate ramp are the places to hide. If he catches you it's a showdown (X kick, V punch; step back from his swings): lose and you come round outside the gates, win and he's out for the night and the park's open for everyone. Owls call, and you can hear his footsteps, keys and what he says. He prays Isha on a mat on the football pitch before he searches. The Bongs' woods stay open. In an online lobby everyone shares the keeper and his lines | `Z` or **☾ Wait till 8 pm** | **☾ Wait till 8 pm** button |
| Help | `H` | `?` button |
| Close the map or help, end a match, or open the main menu | `Esc` or the **Menu** button | **Menu** button |

On a touch screen the action buttons appear bottom right and only when they do something where you are. The keyboard still works alongside them.

The game remembers your character and graphics level between visits, plus your Once Bounce games and wins.

## Football cage and Once Bounce

The fenced tarmac court in the park is a football cage, with a goal at each end.

- **Getting in and out:** each goal is built into the railing with a mesh back, so you can't walk through the goal itself. The way in and out is the opening beside each goal, where an angled railing slopes from the goal's back corner out to the fence (both openings are on the side nearer the main path). You can also climb the railing: walk up to it and press `Space` when *"Space: climb over the fence"* appears. If there's no room to land on the far side you'll see *"No room to land on the other side"* instead.
- **Kick wall:** the open court next to the cage has a teal rebound wall at its far end (nearer the houses), in line with the cage goals.
- **Kicking about:** walk up to the ball and press `F` to kick it the way the camera faces, or `X` to kick it the way you're facing (anywhere, not just in the cage; `V` is a handball). You can also dribble it by walking into it. `R` puts it back in the middle of the cage.
- **Once Bounce v Lano:** stand in or next to the cage and press `B`. A short rules card comes up; press `F` (or **Start**) to play. Each of you has one half of the court: you keep the end you were nearer, Lano takes the other.
  - **The view is locked** for the match: the camera sits behind your end looking down the court at Lano, so both of you, the ball and the whole court stay in shot. `W` moves towards Lano, `A`/`D` sideways. You can't leave your half (or jump/climb), and the ball can't leave the cage.
  - **Serve:** the server drops the ball from their hands (`F`) and keeps it up. Serve alternates every point; you serve first.
  - **Keepy-uppies:** press `F` as the ball drops near you. The ring under the ball shrinks as it falls and turns **green** at the perfect moment (knee height), **yellow** a little early, **orange** late. The ring round your feet turns green when you're close enough. *Perfect* touches pop it straight back to you; early and late ones drift, so you have to step to it. Pressing too early (white ring) or from too far away just doesn't count, with a short pause so you can't mash.
  - **Return:** after at least **2 keepy-uppies** in your turn, `Space` sends the ball into Lano's half. A white ring shows where you're aiming: hold `A`/`D` to aim near the side lines, `W`/`S` for deep/short; centre is safe. Wide and deep balls make Lano run and fumble more, but a late or scuffed kick can go out.
  - **Receiving:** a green ring shows where to stand. Let the ball **bounce once** in your half (touching it before the bounce doesn't count), then catch it with a keepy-uppy before it lands again.
  - **You lose the point if** the ball hits the ground on your turn (after its one bounce, or at any time once you're keeping it up), or your return lands **outside the white lines**, **short** (in your own half) or **hits the fence on the full**.
  - **★ Trick bonus:** 6 keepy-uppies in one turn earns +1 point (once per turn). Lano goes for it sometimes too, especially when behind.
  - **First to 7** wins. The scoreboard shows the score, whose turn it is and that turn's keepy-uppies (the first two pips are the ones you need, the diamond is the bonus); big banners call each serve, point and the result. `R` restarts at 0–0 at any time (or rematches after the final whistle; `F` works too), `B` or `Esc` leaves and Lano goes back to their usual spot.
  - Lano is forgiving early on: returns land near you at first and spread wider as a rally goes on, and each keepy-uppy has a small chance of going wrong (more on long juggles and stretched catches).
  - Online, Once Bounce is player v player (see [Lobby games](#lobby-games)); Lano only plays when you're on your own.

Fences, walls and railings up to 2 m high across the map can be climbed the same way, as long as there's a clear landing. Hedges, taller fences (the 2.4 m bowling-green mesh, the barbed-wire fence round the Moorfield rugby pitch) and buildings can't.

The playground's yellow gate by the main path opens with `F` (*"F open the gate"*) and swings shut by itself after a few seconds with nobody near it.

## Playgrounds and the skate pad

Everything in the playgrounds works. Walk up to a piece of equipment and a prompt says what `F` does there.

- **Swings** (flat seat, baby cradle, the nest swing on the rope frame and the timber swing by The Bongs): hold `W` to pump, `S` to slow down. `Space` lets go: time it on the forward swing to fly off. Your longest **swing jump** is kept.
- **See-saw:** sit on one end and `Space`/`W` pushes off the ground. It needs someone on the other end: another player online, or Lano.
- **Roundabout:** `W` runs alongside and pushes, `S` drags your feet to brake, `F` lets go (at speed you get flung off). Your most **spins** in one go are kept.
- **Springers:** `W`/`S` rock back and forth, `A`/`D` side to side.
- **Slide:** climb the ladder, sit at the top, then whoosh down. Your top **slide speed** is kept (mph).
- **Monkey bars:** hang from either end and go hand over hand with `W` before your grip runs out. Each **crossing** counts. The climbing wall underneath takes you up to sit on top.
- **Porthole panel** (crawl through it), **rope frame** (climb up the side and sit on the top bar), **timber climber** (A-frame and scramble net up to the deck, log down), **benches** and the bench in the youth shelter (sit down).
- **Skateboard** (left at the mini ramps on the skate pad): `W` pushes, `A`/`D` leans to turn, `S` brakes and `Space` ollies. Roll off the top of a ramp for air: your best **air** (height) and **spin** are kept. Land square or you bail. Leave it and it rolls back to the ramps after a while.
- **Lano joins in:** press `L` near Lano and they follow you about. When you get on something they join in: they push you on the swing, run the roundabout round, take the other end of the see-saw, hop on the springer next to yours or sit beside you on a bench, and watch (and cheer) the rest. `L` again sends them home.
- **Records** show as a banner when you beat one. They're kept with your other progress (in the browser and, online, on the server).

Online, everyone sees who's on what, and the see-saw and roundabout are shared: push the roundabout and everyone on it goes round.

## Story Mode and the pavilion roof

> **Not on the playtest site yet.** Story Mode, the pavilion climb and the PCSOs are being built up until it's ready: they're switched on in the dev server (`npm run dev`) and in builds made with `VITE_STORY=1`, and off in a normal build (`src/game/story/enabled.js`), where the menu still says "Coming soon".

**Story Mode** (main menu) runs missions on top of the same park. Its goals show top-left in place of Lano's list, with a ▼ over the next one and a marker on the minimap. Free Roam and Online don't load them.

**Ball on the Roof**, the first mission: someone's booted Lano's ball onto the pavilion roof (the "Crowy building").

1. **Talk to Lano** by the playground (`F`).
2. **Climb the drainpipe** at the back of the pavilion, by the gap in the hedge. `F` at its foot starts the climb, then go hand over hand: `A`, `D`, `A`, `D`… (on a phone, push the joystick left, right, left…). Use the same hand twice or grab too fast and you slip back down. Your grip runs out after about 8 seconds (a bit longer with good hops), and if it does you fall off.
3. **Grab the ball** off the café roof (`F` next to it). That's at the front, where the whole park can see you.
4. **Get down** (`F` at the pipe, or `Space` at any edge to jump) and **take it back to Lano**.

**Don't get seen.** Anyone who catches sight of you up the pipe or on the roof gets suspicious: a `?` over their head, then `!` and a shout (your cue to get out of view). If they keep watching, they ring the **PCSOs**. People notice you faster the closer they are, if you're right in front of them, and if you're moving. **Barry**, the park keeper, walks a beat round the pavilion (front, east side, round the back by the drainpipe) and stops to look about. He's sharper than the people walking through, so time your climb for when he's looking the other way.

**The PCSOs** turn up a few seconds after the call, from somewhere you're not looking, and run to where you were seen. While you're on the roof they wait underneath. On the ground they chase you while they can see you; a sprint beats them while your stamina lasts. They run round fences but can't climb them, so vault one to gain ground. Break their line of sight and they search where they last saw you, then give up. If they catch you, they take your name (you're held for a few seconds) and the ball goes back on the roof for another try. Map travel is off while they're after you.

Finishing the mission shows your time and whether anyone saw you; talk to Lano to go again. Progress is saved in this browser (localStorage `explorer.story`).

In **Free Roam** the drainpipe climbs too, with the same risk: anyone walking past can ring the PCSOs. Online, the climb is off.

## Hide and seek

The Bongs and Crow Wood Park have hiding spots: **The Den** (a big stick den with a log seat and a fire ring, in the middle of the wood) plus smaller stick dens, log piles and thick bushes dotted through the wood and the park. Walk up to one and `F` hides you in it; `F` again comes out.

- **With Lano:** press `K` with Lano nearby (or following you) and pick **Hide**, **Seek** or **Random** (`1`/`2`/`3`).
  - **You hide:** Lano turns round and counts to 30 while you find a spot. Then Lano checks hiding spots one by one, and goes straight for you if they see you in the open (they can't see through walls). Stay hidden for 2½ minutes to win.
  - **You seek:** your screen goes dark while you count to 15 and Lano hides. Hiding spots rustle when you get near the right one, and Lano shouts every 40 seconds (the toast says roughly which way). Walk up to a spot and `F` looks in it. You have 3 minutes.
  - You can't leave The Bongs and the park during the game. `K` or `Esc` stops it.
- **Online:** the lobby host starts it from the lobby box (see [Lobby games](#lobby-games)).

## 20p John

John wanders Crow Wood Park in a mustard bobble hat and a purple trackie, after your change. He starts somewhere different each time you load the game, and he's in every mode (online, everyone has their own).

- When he's on his own he has a rummage behind the bins, benches, trees and bushes, in case anyone's dropped any change.
- Get within about 18 m and he shouts and hurries after you. You can outrun him; he gives up once you're about 35 m away.
- If he reaches you (about 4.5 m) there's a short cutscene. He wants 20p, 50p or £1, and you pick one of three answers with `1`, `2`, `3` or a tap: pay up, make an excuse or be cheeky.
- The meter over his head runs from green to red. Fill it and out comes a rusty knife: he knocks you flying and runs off (there's no health to lose). Pay him, or keep him calm to the end, and he leaves you alone.
- He won't bother you again for 20 seconds, but he remembers: his anger carries over until you close the game.

He leaves you be while you're driving, on the play equipment, in a shop or in the middle of a game, and at night while the park keeper's chasing you or you're hiding in a bush.

## Getting wanted

Cause enough trouble and the PCSOs come for you. It's a first version for testing, so it takes a lot: about five stolen cars, or twenty people run over, without a couple of minutes' good behaviour in between. Then there's a star on the strip at the top and one PCSO on his way; keep going and it's two stars and two of them.

Lose them by getting well away, staying out of sight till they give up, or sitting it out in a shop. They can't stop you driving unless you're nearly at a standstill. If they catch you they take your name and let you go. Either way you start again from nothing.

It's in Free Roam only for now. **Every number is in `src/game/wanted/settings.js`**: the on/off switch, what each crime's worth, how fast it cools off, and a row for each star with how many come, how fast they run and how long they look. A Story Mode mission can use it with `wanted.set(stars)`. Who the officers are and what they wear is in `src/characters/uniforms.js`.

## Money

Everyone starts with **£20**, shown to the left of the minimap. Paying 20p John comes out of it too. The chippy charges what's on its board. If you can't afford something, they tell you how much you're short. Your money is saved with your other progress and is the same whichever character you play as. There's no way to earn more yet.

To change the starting amount, change `START_POUNDS` in `src/game/money.js`; people who've already played get the difference too. To give yourself money while testing, use `game.money.earn(500)` (pence) in the browser console.

## Shopping

Walk up to a shelf, a fridge or the counter, face it and press `F` to see what's there and what it costs. `1`–`9` or a tap buys, `F` or `Esc` puts it away. What you can't afford is greyed out.

- **The corner shops** have shelves of crisps and nuts, sweets and chocolate, biscuits and cakes, bread and sandwiches, and tins; fridges of cold drinks and energy drinks; and an ice-cream freezer. Alcohol, tobacco and vapes are behind the counter: ask Raj. He won't serve Lano, who's in his school uniform.
- **The chippy and the pubs** sell everything from the counter.
- **Drinks give you extra stamina:** blue on your stamina bar, on top of what you've got, and used first when you sprint. Energy drinks give the most, up to a whole extra bar.
- **Food gives you health back:** the bigger the meal, the more (fish and chips is 55 out of 100, a bag of crisps 5). It stops you being peckish too, and a hungry character gets some stamina back with it.
- **Alcohol, tobacco and vapes don't do anything yet.**

Everything on sale, with its price, is in `src/game/interiors/stock.js`.

## Jobs: the paper round

`F` at a corner shop's counter talks to Raj: **Buy something**, or **Got any jobs going?** Pick the paper round and he tells you what it pays and what the catch is before you say yes.

The catch: it's **pedal bikes only**. You can't throw papers on foot, in a car, or on anything with a motor. There's a pedal bike outside the shops that have a round, and the orange light shows you to it. Then it's eight papers for eight houses on the estate: the light moves to the nearest one, they're all on the map, and any order will do. Press `V` (or **Throw**) within about 11 m of the front door as you ride past.

It pays 20p a paper as each one lands, plus 90p if you finish before the bonus clock runs out. The clock starts when you get on the bike, and map travel loses you the bonus. ✕ on the panel (or telling Raj) packs it in, and you keep what you've earned. Online, everyone has their own round.

### Washing cars

Raj has this one as well. Four parked cars near the shop, and the catch is the elbow grease: you're **on foot**, and all four sides want doing, front and back too. Stand by the side with the orange light and press `V` (or **Scrub**); you can't move while you scrub. 60p a car, plus 80p if you finish before the bonus clock runs out: £3.20 at most. Drive one off and there's no pay for it. The numbers are in `src/game/jobs/carWashRules.js`.

### Leaflets for the chippy

Ask Bev at a chippy's counter. It's twelve menus for twelve front doors near by, and the catch is that it's **on foot**: walk right up to the door with the orange light and press `V` (or **Post**). 20p each, plus 60p if you finish before the bonus clock runs out: £3.00 at most. The numbers are in `src/game/jobs/leafletRules.js`.

### Adding more

The paper round's numbers are in `src/game/jobs/paperRules.js`, and `src/game/jobs/Jobs.js` says how to add another job.

## Challenges, hidden crows and things to wear

Press `J` (or **★ Challenges**) for the challenge board. There are three **daily** challenges (new at midnight) and three **weekly** ones (new on Monday), built from the records the game already keeps: swing jumps, slide speed, roundabout spins, monkey bars, skateboard air and spins, drifts, Once Bounce, and the crows. Everyone gets the same challenges on the same day. Today's list sits under the minimap. Challenges earn **stars**, and a daily challenge done keeps your **streak** going.

**24 hidden crows** are tucked beside paths, behind trees and near benches all over the map. Look for a glint. The board's Hidden crows tab gives a hint towards the nearest one you haven't found, and found ones show on the full map (`M`).

Stars, crows and records unlock things to wear in the **Wardrobe** (a cap, bobble hat, bucket hat, crown, shades, a scarf, a Once Bounce medal…). What you wear is saved, works on any character, and other players in your lobby see it. The **Friends** tab ranks your records against everyone you've played with online. How it works: [`docs/challenges.md`](docs/challenges.md).

## Playing online

Menu → **Online**: type a nickname, then **Create lobby**. The game starts and the lobby box shows your code (e.g. `CROW-7KQ2M`) and a **Copy invite link** button. Friends open the link (or type the code and press **Join**). Up to 4 people per lobby; you see each other move, share the cage ball, gate and play equipment, and can chat with `T`. If someone's connection drops they have 30 seconds to come back into the same slot.

### Lobby games

The lobby host (whoever made the lobby) has five buttons in the lobby box. Each one starts a game for everyone in the lobby; the server keeps the score, the turn order and the clock, and checks every tag, checkpoint and goal.

- **Once Bounce**: the usual rules, player v player in the cage. Two play while the others watch and queue. Winner stays on, and the loser goes to the back of the queue.
- **Tag**: everyone is put in The Bongs, and one player is "it". Run into someone to tag them; no tag-backs for 3 seconds. You can't leave the wood or use a car until it's over. After 3 minutes, whoever spent the least time as "it" wins.
- **Car race**: a route between named places on the map (a start, two checkpoints and a finish). Everyone is put in a car on the grid. Go when the lights go green, then drive through the yellow columns in order (the white one is the finish), any way you like. The panel at the top shows the times. One player can race on their own against the clock.
- **Cage 2v2**: football in the cage, Red v Blue (2v2, 2v1 or 1v1), first to 5 goals or the most after 4 minutes. Everyone goes back to their own half for each kick-off.
- **Hide and seek**: everyone meets at The Den and one player, picked at random, seeks. The seeker's screen goes dark for 45 seconds while everyone else hides in The Bongs or the park; the seeker has to stay at The Den. Then the seeker has 4 minutes to find people: `F` looks in a hiding spot, and running into someone in the open finds them too. Anyone found joins the seekers. Every 30 seconds the hiders shout, which gives away roughly where they are. The seekers win if everyone's found; anyone still hidden at the end wins.

`B` sits out the game you're in, and the host can stop it from the lobby box. Map travel is off while you're playing. Anyone who joins during Once Bounce joins the queue, anyone who joins during tag or cage football joins in straight away, and anyone who joins during hide and seek becomes a seeker.

Online needs the small lobby server in `server/`:

```bash
npm run server   # lobby server on :8787 (in a second terminal)
npm run dev      # the game; the dev server forwards /room to the lobby server
```

To put it online for free (Cloudflare Workers + Durable Objects, free plan) and the limits that come with that, see [`docs/online.md`](docs/online.md). Progress (Once Bounce games and wins) and equipped items are kept in your browser and, online, saved on the server against a private token.

## 3D models (Blender)

The park's most recognisable pieces are hand-made models: the youth shelter ("the hut"), the mini ramp's quarter pipes, the cage goals, the brick gate piers, park benches and the playground gate. They're built by a Blender script and exported as GLB:

```bash
npm run models   # needs Blender (macOS path in package.json); writes public/models/*.glb and assets/blender/crow_wood_props.blend
```

See [`docs/models.md`](docs/models.md) for how they're made, sized, collided and loaded, their polygon counts, and how to replace one. If a model file is missing, the game uses its built-in version; add `?nomodels` to the address to compare.

## Graphics quality and performance

There are three quality levels. Switch with `G` or the **Graphics** button; the game remembers your choice.

| Level | What you get | Good for |
|---|---|---|
| **High** | Sharp shadows, ambient occlusion (computed at half resolution and upscaled along edges), SMAA with distance-aware fences and railings, grass blades 34 m around you, detailed trees out to 180 m, small props drawn to full distance | Desktop graphics cards, recent MacBooks |
| **Medium** | Softer shadows, half-resolution lighter ambient occlusion, SMAA, grass to 22 m, small props drawn to 80% of the distance | Most laptops |
| **Low** | No ambient occlusion, bloom or grass blades, smaller shadow map, small props drawn to 60% of the distance | Phones, older machines |

Every level has the same sky, haze, sun, colour grade and camera. The levels only change how much detail is drawn.

Phones start on Low and computers on High. While you play, the game aims for 60 fps by adjusting the render resolution in small steps, whichever level you're on: High can go down to 0.6 of its full resolution (about 1× the screen's CSS size on a Retina laptop), Medium and Low to about three-quarters. It steps down quickly when frames are slow (an average below about 57.5 fps), judging by the average frame time rather than the median, so missed refreshes count. It goes back up only after several smooth seconds. A resolution that was too slow isn't tried again for a while (30 s, then up to 8 minutes), so it doesn't flicker between sizes. Below full resolution a light contrast-adaptive sharpen keeps edges crisp after the browser stretches the picture to the screen. Only if the lowest resolution still runs below about 43 fps does it step the quality level down, once, and it tells you. It never changes a level you chose yourself. Add `?drs=0` to the address to keep the resolution fixed.

Press `` ` `` (or open the game with `?fps` on the end of the address) to show the frame rate, frame time, slowest frame, draw calls, triangles, render size (with the current and full resolution scale) and quality level.

What keeps it fast:

- The merged and instanced scenery (houses, gardens, fences, cars, street furniture) is split into 192 m tiles so the parts behind the camera or out of view aren't drawn. Roads and paths, which are flat and cheap to draw, use 384 m tiles: each tile is a draw call, and on a Mac in Chrome the number of draw calls costs more than the triangles.
- Small props (bins, bollards, garden clutter) stop being drawn beyond a distance based on their size, where they're only a few pixels tall. Fine parts of bigger things (car trim and wheels, fence posts, gutters and fascias) go sooner, at a pixel or two.
- The static world isn't re-positioned every frame.
- Only trees near you cast shadows (shadows only reach about 80 m anyway); mid-distance trees keep full detail without the shadow cost.
- Grass right around you has full blades; further out it uses simpler clumps.
- Bloom is skipped entirely when it's off, instead of being drawn invisibly. Its bright-pass runs at half resolution.
- The sun's shadow box moves only after you've walked about 4 m, so static shadows are re-used while you walk instead of being redrawn every frame. Each frame only the patches that moving characters and objects covered are restored from the saved copy, not the whole shadow map.
- Ambient occlusion doesn't search the scene for transparent objects every frame or render the scene again for them. The bus-shelter glass writes depth instead.
- The ground has its holes under mounds and dips cut into its mesh rather than discarded in its shader, so the GPU can skip ground that's hidden behind grass, hedges and walls.
- Changing the render resolution never resizes the canvas. Resizing it made the browser reallocate its drawing buffer, a 20–90 ms hitch each time. Only the internal render targets change size.
- Static shadows are kept between frames even with animated crowds and crows about, and the shadow map is only redrawn when the sun's shadow box moves.
- Shaders compile in parallel while the loading screen is up, and anything the first frame didn't draw is uploaded in small batches over the next frames, so the first walk around doesn't stutter.
- Without MSAA, fences, goal nets and railings would break into dashes and stripes in the distance. Instead they fade from crisp cut-outs into an even see-through haze, and leaves keep their density far away (`src/core/alphaCoverage.js`).

## How the place was made (and where Google Maps fits in)

- **Geometry comes from OpenStreetMap**, the open map dataset. It holds the same roads, footpaths, building outlines, parks, woods and pitches you see on Google Maps. The `fetch-map` script downloads this data, and the game turns it into 3D in your browser.
- **Google Maps is the visual reference.** Google's terms don't allow copying its map data or imagery into another app, so the game links out to it instead:
  - The **Google Maps** and **Street View** buttons (bottom-right) open the exact spot you're standing on. Street View opens facing the same direction as your character, so you can compare the game with the real place side by side.
  - Anything you can see on Google Maps or Street View that OpenStreetMap doesn't have (a bench, a tree, a sign) can be added by hand. See [Adding things the map is missing](#adding-things-the-map-is-missing).
- **Where the data runs out, the game approximates from the map rather than inventing scenery:**
  - Building height and roof pitch come from the LiDAR survey (storeys from the measured ridge; flat roofs where the roof is level). Window layout and wall material are worked out from each footprint's size, type and position. Small footprints become pitched-roof brick semis and terraces, large ones flat-roofed blocks. Named shops and pubs get a shopfront and fascia sign, and churches a steep roof and notice board.
  - Each house's front door faces its nearest street.
  - OpenStreetMap only has some of the lamp columns, so modern lamp columns are added about every 32 m along residential and main roads, except where a mapped one stands nearby.
  - Tree species follow the setting: sycamore, oak and birch in the woods, mixed trees in the park, smaller trees and shrubs in gardens.
  - Terraces get one front door per home. Every house gets a front garden with a low brick wall, a wall with railings, a hedge or a fence, plus a path, sometimes a block-paved drive with a car, and wheelie bins. Back gardens are fenced: timber lap panels between neighbours, concrete panels where they back onto the park or a footpath. Cars park along the kerbs, and telegraph poles carry drop wires to the houses.
  - The park is fitted out from its OpenStreetMap areas: playground equipment on bark and wet-pour, the bowling green with its fence, ditch and benches, fenced tarmac courts with basketball hoops, goals sized to each grass pitch, black park lamps, and benches and bins along the paths.
- **Street View, a 2025 aerial photo (Esri World Imagery) and the council's and architect's published photos were used only as visual references** for the hand-placed details: the 2019 pavilion and its glass café box, the concrete roads, the grass verges on Bishops Way, the yellow lines, the red junction entry and its 20 mph zone sign, the shop parade fascias, the copse railing, and the gates and fences. No Google, aerial or third-party imagery is included in the game. What was seen where, how sure it is, and what was estimated are recorded in [`docs/visual-reference.md`](docs/visual-reference.md). Hand-placed positions were read from panoramas and the aerial, so they may be a few metres out.
- **Surface textures** (brick, render, roof tiles, slate, asphalt, paving, grass, leaf litter, bark) are CC0 photo-scanned materials from [Poly Haven](https://polyhaven.com). They're already in `public/textures/`. `npm run fetch-textures` downloads them again (`npm run fetch-textures brick` downloads one).
- Map data © OpenStreetMap contributors, under the [ODbL licence](https://www.openstreetmap.org/copyright). The game shows this credit on screen. Keep it if you publish the game.
- **Real heights from LiDAR:** roof heights for every building and the position and height of every tree outside the mapped woods come from the Environment Agency's open 1 m LiDAR (`public/data/lidar.json`, made by `tools/lidar/extract.py`; see [`docs/lidar.md`](docs/lidar.md)). Contains Environment Agency information © Environment Agency and/or database right, under the [Open Government Licence v3](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). The menu shows this credit too.

## Game modes and characters

Opening the game shows the **mode select**: **Free Roam**, **Story Mode** (see [Story Mode](#story-mode-and-the-pavilion-roof)) and **Online**. After picking a mode you **choose a character**: a grid of everyone in `characters.json`, a 3D model you can drag to turn, their bio and their **stats**. `C` (or **Change** in the bottom-left panel) brings the character screen back mid-game.

Each character has seven stats from 0 to 10. 6 is average and plays exactly as the game did before stats; the seven must add up to 42 or less, so a strength costs a weakness somewhere else. The one exception is **Bobby**, a `"legend"`, who is maxed out on purpose.

| Stat | What it changes |
|---|---|
| **Pace** | Walking and sprinting speed (−21% at 0, +14% at 10) |
| **Stamina** | How long you can sprint (4 s at 0, 16 s at 6, 24 s at 10) and how fast you get your breath back |
| **Hops** | Jump height and how quickly you climb over fences |
| **Touch** | Once Bounce: a wider "Perfect" timing window and more accurate returns; kick the ball from a little further away |
| **Strength** | How hard you kick the ball (`power` in `characters.json`); with Brawling, how strong your grip is when grappling |
| **Brawling** | How hard your punches and kicks land on people, and how few punches it takes to floor them; with Strength, your grip when grappling |
| **Hunger** | Above 6 you get peckish after a while (shorter sprints) until you buy something at a counter; food refills more stamina the hungrier you are |

Characters can also have a rigged, animated **3D model made in Blender** (walk, run, jump, climb and kick animations) and a **portrait** for the character screen. The full pipeline, from your photos to a playable character, is in **[docs/characters.md](docs/characters.md)**.

## Adding your characters

All characters live in **`public/characters/`**:

```
public/characters/
├── characters.json     ← the only file you edit
└── photos/             ← put your photos here
```

### 1. Add a photo

Copy the photo into `public/characters/photos/`, for example `public/characters/photos/paddy.png`.

Each character uses one of two styles. Pick the one that suits the photo:

| Style | Best photo | What it looks like |
|---|---|---|
| `"standee"` | Full body, standing, ideally with the **background removed** (transparent PNG) | A cardboard cut-out with a white sticker outline that always turns to face the camera and waddles when walking |
| `"head"` | A head-and-shoulders shot or selfie (any background) | The face cropped into a big round "bobble-head" on a simple 3D body |
| `"cartoon"` | No photo needed; describe the person with `look` | A modelled cartoon person: 3D head with hair, eyes and optional glasses, and an outfit, on the same simple body |

**Removing a background:** on a Mac, right-click the image in Finder and choose *Quick Actions → Remove Background*. On iPhone, long-press the subject in Photos and choose *Copy* or *Share*. Websites such as remove.bg also work. A normal photo still works as a standee; it just shows as a rectangular card.

### 2. Register it in `characters.json`

```json
{
  "player": "paddy",
  "characters": [
    {
      "id": "paddy",
      "name": "Paddy",
      "photo": "photos/paddy.png",
      "style": "standee",
      "height": 1.8
    },
    {
      "id": "sam",
      "name": "Sam",
      "photo": "photos/sam-selfie.jpg",
      "style": "head",
      "height": 1.65,
      "color": "#2a9d8f"
    }
  ],
  "npcs": [
    {
      "character": "sam",
      "lat": 53.37776,
      "lon": -2.71420,
      "heading": 180,
      "wander": 10,
      "lines": ["Alright?", "Fancy a kickabout on the pitch?"]
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `player` | `id` of the character selected the first time someone opens the game |
| `id` | Short unique name, no spaces |
| `name` | Shown in the HUD and on name tags |
| `tagline`, `bio` | *(optional)* A short line and a few sentences for the character screen |
| `stats` | *(optional)* `{ "pace", "stamina", "hops", "touch", "power", "brawl", "hunger" }`, each 0–10, adding up to 42 or less (unless `"legend": true`). Missing stats are 6 (average). See *Game modes and characters* above |
| `portrait` | *(optional)* Picture for the character screen, relative to `public/characters/` (e.g. `"paddy/portrait.png"`). Without one, the game renders the character itself |
| `model` | *(optional)* A rigged GLB made with `npm run characters` (e.g. `"paddy/model.glb"`). `style` is then only used if the model can't load. See [docs/characters.md](docs/characters.md) |
| `photo` | Path relative to `public/characters/`. Use `null` for a placeholder |
| `style` | `"standee"`, `"head"` or `"cartoon"` |
| `height` | Height in metres (1.75 is average) |
| `color` | Shirt colour for `head` style and placeholders |
| `look` | *(cartoon style)* `skin`, `eyes`, `brows` (colours); `hair` `{ "style": "curly" \| "short", "color", "volume" }`; `glasses` `{ "color" }`; `outfit` `{ "top": "blazer" \| "shirt", "jacket", "shirt", "tie", "badge", "trousers", "shoes" }`. See the `friend` character in `characters.json` for a full example |
| `faceCrop` | *(head style, optional)* `{ "x": 0.2, "y": 0.05, "size": 0.6 }`: the square to crop, as fractions of the photo |
| `flipWhenWalkingLeft` | *(standee, optional)* `false` stops the cut-out mirroring when walking left. Use this if the photo has text on it |
| `playable` | *(optional)* `false` keeps a character off the character screen (NPC only) |

**NPCs** are characters placed at a real spot. `wander` is how many metres they stroll around that spot (`0` keeps them still). `lines` are what they say when you press `F` next to them.

To find a spot's coordinates, walk there in the game and press `P`. That copies `"lat": …, "lon": …, "heading": …` ready to paste. You can also right-click a spot in Google Maps; the first menu item is its coordinates.

**Quick preview:** drag any image file onto the game window to see it on your current character straight away. Nothing is saved, so do the two steps above to keep it.

Save `characters.json` and refresh the browser to see your changes. `npm test` checks the file (ids, stats in range and within budget, and that every `photo`, `portrait` and `model` file exists).

## Adding things the map is missing

`location.config.json` has an `extras` list for items you've spotted on Google Maps or Street View:

```json
"extras": [
  { "type": "bench", "lat": 53.37772, "lon": -2.71372, "rotation": 90 },
  { "type": "tree",  "lat": 53.37790, "lon": -2.71400, "scale": 1.3 },
  { "type": "sign",  "lat": 53.37760, "lon": -2.71350, "name": "Park entrance" }
]
```

Types you can use: `tree` (optional `species`: `oak`, `sycamore`, `birch`, `lime`, `poplar`, `young`), `tree_row` (`from` and `to` as `[lat, lon]`, plus `count`, `species` and `scale`), `pavilion` (`length`, `width`, `rotation`; a small steel park building), `bench`, `bin`, `lamp`, `bollard`, `post_box`, `phone_box`, `bus_stop`, `bus_shelter`, `info_board` (its `name` is shown on the board), `beacon` (Belisha beacon), `signal`, `rock`, `sign`, and `poi`: a red map pin with its `name` on the minimap, the full map and as a label above it in the world (optional `color`), e.g. `{ "type": "poi", "name": "Meeting point", "lat": 53.37772, "lon": -2.71372 }`.

Local landmarks (built by `src/world/landmarks.js`; lines and areas use `points`, a list of `[lat, lon]`):

| Type | What it draws | Options |
|---|---|---|
| `glass_pavilion` | The 2019 park pavilion: dark brick block, glass café box under a deep roof, raised paved terrace with steps (you can walk up onto it) | `lat`, `lon` (south-east corner of the brick block), `rotation` |
| `surface` | Tarmac apron or other hard area, no grass through it | `points`, optional `holes`; `color` draws a coloured road surfacing (e.g. a red entry) over the carriageway |
| `fence` | Bar railing, or timber post-and-rail with `"style": "postrail"` | `points`, `height`, `color` |
| `kick_wall` | Teal rebound wall with a goal outline and target circles, between posts | `width`, `height`, `rotation` (the painted face points that way) |
| `swing_gate` | Self-closing gate (F opens it), put into the nearest playground fence | `width` |
| `park_gate` | Brick piers with stone caps, open bar gates and railings | `width` (opening), `wings` `[left, right]`, `rotation` |
| `field_gate` | Timber gate hung open | `width`, `rotation` |
| `sign_board` | Blank board on two posts (for signs too small to read) | `style` (`"notice"`), `width`, `height`, `base`, `rotation` |
| `road_sign` | Sign on a pole with text | `lines` (`"@20"` draws a speed roundel), `width`, `height`, `base`, `rotation` |
| `bollards` | Row of black bollards | `points`, `spacing` |
| `hedge` | Tall clipped hedge | `points`, `height` |
| `timber_swing` | Pale log A-frame swing, one flat seat and one cradle seat | `length`, `height`, `rotation` (the beam runs along it) |
| `timber_climber` | Log climbing trail: posts and rails, plank deck, sloping log, leaning A-frame, rope net | `rotation` |
| `skate_ramp` | Galvanised `"quarter"` pipe with a guard rail, or a `"kicker"`. You can run up it. | `style`, `width`, `length`, `height`, `rotation` (the riding face points that way) |
| `shelter` | Youth shelter with an octagonal roof, open at the front, bench inside | `radius`, `color` (roof), `rotation` |
| `flower_island`, `store` | Oval planted bed; small green steel store | `length`, `width`, `rotation` |

Only draw lettering that's legible in your reference. Leave other signs blank.

Two more types change the ground rather than adding objects:

| Type | What it does | Options |
|---|---|---|
| `footpath` | A tarmac (or `"surface": "gravel"`) path that OpenStreetMap is missing. It gets lamps and benches like the mapped paths. | `points`, `width`, `surface` |
| `ground_shape` | A smooth grassy mound, or a dip if `height` is negative. You, the NPCs and the grass follow it. Up to 8. | `lat`, `lon`, `radius`, `height` |

- `rotation` is in degrees. Leave it out and the item turns to face the nearest road or path.
- `name` adds a floating label.

`location.config.json` also has a `playgrounds` map from an OpenStreetMap area id to a style. `"adventure"` gives a playground generated timber swings and a climbing frame instead of the modern equipment set. `"none"` leaves it empty so you can place the real kit with `timber_swing` / `timber_climber` extras. For a skate pitch, `"none"` drops the generated concrete slab, for when you've drawn the real pad as a `surface`. For a hard court, `"open"` leaves plain tarmac with no fence, lines or hoops:

```json
"playgrounds": { "w1108810458": "none", "w955737015": "none", "w1005829125": "open" }
```

`barriers` corrects mapped fences by OpenStreetMap way: `height` in metres, and `"style": "mesh"` for dark-green weldmesh instead of the default bow-top railing:

```json
"barriers": { "w1092922265": { "height": 1.9, "style": "mesh" } }
```

`buildings` overrides single OpenStreetMap buildings by id: `levels`, `style` (e.g. `"shop"`), `wall` (render colour), `brick`, `hip`, `flats` (one central entrance), and for shop parades `canopy` (colour) and `units`. `units` is a list of `{ from, to, fascia, text, fg, shutter }`, in metres from the left end as you face the building.

`fences` adds fence runs that aren't mapped, e.g. to close gaps between back gardens: a list of `{ "type": "concrete" | "lap" | "railing" | "mesh", "points": [[lat, lon], …], "height" }`.

`areas` corrects mapped areas by OpenStreetMap id: `"kind": "grass"` turns a pitch or green that's gone into plain grass (its map label goes too); `"sport": "rugby"` gives a pitch rugby posts, and `"fence": "security"` a 2.4 m galvanised fence with barbed wire all round it. `buildings` also accepts `"style": "derelict"` (boarded and fire-blackened).

`roads` corrects streets by OpenStreetMap way (`"w123"`) or by name: `surface: "concrete"` (pale jointed concrete bays), `verge` (metres of grass between the kerb and the footway), and `markings` (`["double_yellow"]`, or `double_yellow_left` / `double_yellow_right` relative to the way's drawing direction):

```json
"roads": { "Bishops Way": { "verge": 2.2 }, "Barnes Road": { "surface": "concrete" } }
```

You can also fix the map at its source: anyone can edit OpenStreetMap at [openstreetmap.org](https://www.openstreetmap.org). After editing, run `npm run fetch-map` and the game picks up the change.

## Changing or resizing the location

Everything about the place is in **`location.config.json`**:

| Field | Meaning |
|---|---|
| `name`, `subtitle` | Shown in the HUD |
| `center` | Middle of the playable area (lat/lon) |
| `halfSizeMeters` | Playable area size: `{ "x": 560, "z": 560 }` gives about 1.1 km × 1.1 km |
| `spawn` | Where you start, plus `heading` (0 = north, 90 = east) |
| `decorativeTrees` | `false` turns off the extra trees scattered across parks and gardens (woods are always planted) |
| `extras` | Hand-placed items, see above |
| `playgrounds`, `buildings`, `roads`, `barriers` | Per-feature corrections, see above |

After changing `center` or `halfSizeMeters`, download fresh map data:

```bash
npm run fetch-map   # downloads OpenStreetMap data for the area into public/data/map.osm.json
npm run check-map   # optional: prints what was found (buildings, roads, named places…)
```

Keep the area under about 2 km × 2 km so it loads fast.

## Project layout

```
location.config.json        The place: centre, size, spawn point, hand-placed extras, building and road corrections
docs/visual-reference.md    What the real place looks like, by location, with sources and confidence
public/data/map.osm.json    Downloaded OpenStreetMap data (regenerate with npm run fetch-map)
public/characters/          characters.json + photos  ← add people here
scripts/fetch-map.mjs       Downloads map data for the configured area
scripts/check-map.mjs       Prints a summary of the map data
scripts/fetch-textures.mjs  Downloads the CC0 surface textures into public/textures/
public/textures/            Brick, roof, asphalt, grass… (colour, normal and roughness maps)
src/main.js                 Game setup and main loop
src/core/geo.js             lat/lon ↔ game metres, Google Maps / Street View links
src/core/Input.js           Keyboard, mouse, touch joystick
src/core/Graphics.js        Renderer, post-processing (AO, bloom, tone mapping) and quality levels
src/world/osm.js            Turns OpenStreetMap data into buildings, roads, areas, trees, props
src/world/World.js          Builds the 3D scene from all the parts below
src/world/Atmosphere.js     Sky, clouds, sun, shadows, haze, ambient light
src/world/textures.js       Loads the surface textures
src/world/ground.js         Textured ground (lawn, leaf litter, paving) painted from land use
src/world/roads.js          Carriageways, kerbs, pavements, markings, crossings, name plates
src/world/surfaceMaterial.js  Shared material for flat surfaces (worn edges, gutters, kerbstones)
src/world/buildings.js      Walls, roofs, chimneys, gutters, porches, shop signs
src/world/buildingShader.js Windows, doors, shopfronts and brickwork drawn on the walls
src/world/vegetation.js     Trees (several species, wind, level of detail) and hedges
src/world/grass.js          Grass blades around the player
src/world/props.js          Street furniture, railings and walls
src/world/estate.js         Front and back gardens, fences, drives, parked cars, bins, telegraph poles
src/world/park.js           Playgrounds, bowling green, courts, goals, park lamps and benches
src/world/models.js         Loads the Blender models and bakes them into the prop meshes, with their collision
src/world/gates.js          Working (swinging) gates
src/net/                    Online lobby client (NetClient.js) and in-game online play (Online.js)
shared/protocol.js          Lobby messages and limits, shared by the game and the server
server/                     Lobby server: room logic (room.js), local server (dev.mjs), Cloudflare Worker (worker.js), tests
tools/blender/build_models.py  Builds the park models in Blender
public/models/              The exported models (GLB)
assets/blender/             The same models as a .blend for hand-editing
src/world/landmarks.js      Hand-placed landmarks: pavilion, gates, fences, signs, bollards, coloured surfaces, timber play kit, skate ramps, shelter
src/world/terrain.js        Mounds, dips and raised platforms (heightAt for the player, NPCs and grass)
src/world/textAtlas.js      Street names, shop fascias and notice boards
src/world/palette.js        All the colours, in one place
src/world/collision.js      Walls, fences (with height and whether you can climb them), posts, trees, buildings
src/world/chunking.js       Splits large meshes into tiles and hides small props at a distance
src/player/Player.js        Walking, running, jumping, climbing over low fences
src/player/FollowCamera.js  Smoothed third-person camera; stays out of buildings, trunks and posts
src/characters/             Photo characters (standee / head styles), modelled cartoon characters (cartoon.js), NPCs, characters.json loader
src/game/Ball.js            The football: bounces, walls, posts and nets, dribbling
src/game/Football.js        Kicking, the cage, Once Bounce (camera, court, keepy-uppy timing, rings) and Lano's play
src/game/onceBounceRules.js Once Bounce rules and scoring (no three.js; tested by npm test)
src/game/DayNight.js        Day and night: the clock, sun and light; at dark the park keeper's van, locking the gates, his torch search
src/game/Showdown.js        Caught by the park keeper: a fight with him (health bars; knocked out, or he's gone for the night)
src/game/dayNightRules.js   The week clock, where the sun is, what the keeper's torch sees, suspicion, hiding in bushes, the qibla and prayer timeline, the van's road route (no three.js; tested by npm test)
src/game/keeperVoice.js     The keeper's spoken lines (the browser's own speech voice, quieter the further away he is)
src/world/bushes.js         Bushes round the edge of the park: where they go (never in front of gates or fences), which you can hide in
src/world/lampGlow.js       The pools of light under the street and park lamps at night
src/game/John.js            20p John: wandering, chasing, the cutscene and its camera, the anger meter
src/game/johnRules.js       His ranges, lines and temper (no three.js; tested by npm test)
src/game/money.js           Your money: the starting amount, spending and earning (tested by npm test)
src/game/sfx.js             Little synthesised sound effects (Once Bounce, engine, horn, alarm, crashes)
src/game/vehicleSim.js      Car physics: grip, drift, handbrake, collisions (no three.js; tested by npm test)
src/game/Vehicles.js        Taking and driving the parked cars and vans (shunts, bins, jumps, drift score), and cars online
src/game/bikes/             Bikes (push bikes, Sur-Rons, Talarias, mopeds, motorbikes): where they're left, how they handle, wheelies, the models, and the rider's hands and feet
src/game/carFx.js           Skid marks, tyre smoke, sparks, brake and reversing lights
src/game/story/             Story Mode and the pavilion roof: Story.js (missions, Barry the keeper), Pavilion.js
                            (drainpipe, roof), Pcso.js (witnesses, the PCSOs), climb.js / heat.js / nav.js (rules, tested by npm test)
src/ui/                     Main menu, HUD, minimap, full map, the first-visit guide (Onboarding.js) and the FPS readout (PerfOverlay.js)
docs/roadmap.md             Plan for online play with friends, vehicles, items and Story Mode
docs/online.md              Running and hosting the online lobby (free tier)
docs/models.md              The Blender models: references, sizes, budgets, replacing one
```

For tinkering, the running game is exposed in the browser console as `window.game`. For example, `game.player.teleport(0, 0)` moves you to the centre of the map.

## Troubleshooting

- **"Map data not found"**: run `npm run fetch-map`.
- **`fetch-map` fails**: the public OpenStreetMap servers are sometimes busy. The script tries several mirrors, so wait a minute and run it again.
- **My photo doesn't show**: check the browser console (F12). The game logs a warning with the path it tried. Paths are relative to `public/characters/`, and file names are case-sensitive once the game is published.
- **Slow on an older laptop or phone**: press `` ` `` to see the frame rate, then press `G` to lower the graphics quality. If it's still slow, set `"decorativeTrees": false` in `location.config.json` or reduce `halfSizeMeters`.
- **Plain grey or brown surfaces instead of textures**: the texture files are missing. Run `npm run fetch-textures`.
