# Goals and progression

The challenge board (**J**, or **★ Challenges** in the bottom-left bar) gives players a reason to come back: daily and weekly challenges built from the records the game already keeps, 24 hidden crows, cosmetics to unlock and wear, and a leaderboard of friends' records.

## What's where

| File | What it does |
|---|---|
| `src/game/challenges.js` | Pure logic (tested in `challenges.test.mjs`): the challenge templates, picking a day's or week's set from a date seed, progress, stars, streaks, and how saved values merge with the server's copy. |
| `src/game/cosmetics.js` | The 10 items, their slots (hat, face, neck) and unlock rules. Unlocks are worked out from progress each time, so nothing extra is saved. |
| `src/characters/wear.js` | Item meshes, and where to put them on each character style: the `head` bone on rigged models, the body group on cartoon and photo-head characters, the top of the card on standees. |
| `src/game/crows.js` | Places the 24 crows from the world (beside footpaths, behind trees, near benches and bins) with a fixed seed and farthest-point spread, so every player has the same crows in the same places. Draws them as one instanced mesh with a glint within 45 m. |
| `src/game/ChallengeBoard.js` | Runtime: takes in events, awards stars, the "Today" tracker under the minimap, the board's four tabs, found crows on the full map, cosmetics on you and on other players, and the friends cache. |
| `shared/records.js` | The records on the leaderboard, shared by the game and the lobby server. |

## Events

The game reports what you do with `board.note(event, value)`:

| Event | Where it comes from |
|---|---|
| `swingJump`, `slideSpeed`, `roundaboutSpins`, `skateAir`, `skateSpin` | `PlayKit.record()` → `play.onRecord`, on every attempt, not only on new records |
| `monkeyBars` | `rides.js`, once per crossing |
| `drift` | `Vehicles.bankDrift()` → `vehicles.onDrift` (also keeps `driftBest` in the profile, so it's on the leaderboard) |
| `onceBounceGame`, `onceBounceWin` | `football.onResult` (chained after the existing handler) |
| `crow` | a crow found |

To add a challenge, add a template to `TEMPLATES` in `challenges.js` with an event the game already reports (or report a new one with `board.note`). Kinds: `best` (reach the target in one go), `count` (do it N times, optionally only attempts of at least `min`), `sum` (add up to the target).

## Rules

- **Daily**: 3 challenges about 3 different things, the same for everyone that day (local date), one easy and one medium plus one of either. 1★ each, and 1★ more for all three. They change at local midnight.
- **Weekly**: 3 harder ones, changing on Monday. 3★ each, and 3★ more for all three.
- **Streak**: days in a row with at least one daily challenge done.
- "Find a crow" challenges stop appearing once you've found all 24.
- **Unlocks**: feather (1 crow), cap (3★), sweatband (5 m swing jump), bobble hat (12★), bucket hat (10 crows), crown (all 24 crows), shades (1,000-point drift), specs (1 s skate air), scarf (25★), medal (3 Once Bounce wins). One item per slot.

## Saving

Everything goes in the existing `Profile` (`explorer.profile` in localStorage, and the lobby server when online):

- `progress.day` / `progress.week`: `'YYYY-MM-DD|v0,v1,v2'`, the date and how far you've got with each challenge
- `progress.streak`: `'YYYY-MM-DD|n'`
- `progress.stars`, `progress.crowBits` (bit i = crow i found), `progress.driftBest`
- `equipped`: the ids being worn

`Profile.merge()` now uses `mergeValue()`: `…Bits` keys are OR'd, so crows found on two devices add together, dated slots keep the later date, and other numbers keep the higher. The server keeps up to 64 progress keys (it was 40).

## Online

- Each player in `welcome`/`join` carries `rec` (their records from `shared/records.js`) and `eq` (what they're wearing).
- When a save changes someone's records or cosmetics, the server sends `rec { id, rec, eq }` to the others.
- Other players' characters wear their cosmetics.
- The **Friends** tab ranks you against everyone you've played with. They're remembered by name in this browser (`explorer.friends`, 30 most recent). Records update live while you're in a lobby together, and "here" marks who's in the lobby now. There are no accounts, so two friends with the same nickname share a row.
