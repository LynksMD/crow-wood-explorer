# Thread coordination ledger

The head agent thread ("Crow Wood Thread Coordination") owns `main` and is the only thread that commits, merges or pushes. Feature threads work in their own worktree and branch and leave their work uncommitted. The head agent reviews it, re-runs the tests, commits it and merges it. Paddy approves anything visible outside this machine, such as a push to GitHub or a deploy.

## How it's enforced

| Layer | What it stops | Where |
|---|---|---|
| Claude Code hook | `git commit`, `push`, `merge`, `rebase`, `pull`, `cherry-pick`, `revert`, `am`, `reset --hard`, and `checkout`/`switch main`. It blocks them from any session started in a linked worktree, whatever directory the command targets, and in any linked worktree unless the session is registered as the head agent. | `.claude/settings.json` and `.claude/hooks/guard_git.py`. Head sessions are listed in `.claude/head-sessions.local`, which is gitignored. |
| GitHub Actions | Unit tests, a build and a headless 2-browser online smoke test on every push and PR. | `.github/workflows/ci.yml` |
| Branch protection | Direct pushes to `main`. It requires a PR with green CI. | GitHub settings (Paddy turns this on) |

The hook is a guard rail, not a security boundary: a session with full shell access could edit it. Branch protection is the hard stop. Sessions started in the main checkout itself aren't blocked from committing there, so every feature thread must run in a worktree.

## Rules for feature threads

- Work only in your own worktree and branch. Never run `git commit`, `push`, `merge` or `rebase`; leave your work uncommitted for the head agent to commit.
- Don't edit a file another thread owns (see the table below) without asking the head agent first.
- Before you say you're done, meet the Definition of Done in the head agent's brief. Then finish with a HANDOFF REPORT: what changed and why; files touched; every test command you ran, with its actual output summarised; perf before and after; screenshot paths; known gaps and risks. Never say something passed if you didn't run it.

## Shared files: one owner at a time

| File | Current owner | Notes |
|---|---|---|
| `src/main.js` | (none, frozen until baseline) | |
| `src/ui/Hud.js` | (none, frozen until baseline) | |
| `src/game/sfx.js` | (none, frozen until baseline) | |
| `src/core/Graphics.js` | Performance and Visuals (`perf/high-60fps`) | |
| `shared/protocol.js` | (none, frozen until baseline) | |

## Threads

Status as of 2026-12-14 18:40. Load average was about 500, so no perf numbers are trustworthy until it drops.

| Thread | Branch / worktree | Owns | Status | Blocked on |
|---|---|---|---|---|
| Crow Wood Performance and Visuals | `perf/high-60fps`, `../browser-crowy-perf` (worktree from the 18:05 snapshot) | Graphics.js, ShadowCache.js, Atmosphere.js, chunking.js, tools/perf/* | Running | A quiet 15-minute benchmark window |
| Find Game Agent Skills, with subagents for football feel/weather and botanical trees | main checkout | feel.js, weather.js, wetSurface.js, heightFog.js, aoIndirect.js, trees/, shots.mjs; its hunks in Ball.js, Football.js, sfx.js, surfaceMaterial.js, vegetation.js and grass.js | Running (both subagents restarted twice) | Handoff report. Licences checked (MIT and Apache-2.0, recorded in .claude/skills/VENDORED.md and _licenses/); Paddy decides whether the 32 MB of skills is committed |
| Implement Car Theft and Driving | main checkout | vehicleSim.js, Vehicles.js, carFx.js, cartest.mjs, carfxtest.mjs | Handed off, awaiting review | Rerunning carfxtest.mjs (not yet run) and the online check on a quiet machine. The online rerun must also cover remoteDrive() `state.sliding` (3 untested lines, read by the audio Soundscape); README rows for cartest and carfxtest go in the tools/perf README after Performance hands off |
| Browser Game Modes and Character Selection | main checkout | Menu.js, CharacterPreview.js, stats.js, model.js, characters/* | Handed off, awaiting review | Rechecking the 390×844 HUD after the benchmark window |
| Deploy Online Play for Friends | main checkout | .github/workflows/ci.yml, tools/perf/online.mjs, whatsNew.js; hunks in Menu.js, index.html, style.css, docs/online.md, tools/perf/README.md | Paused. One `wrangler deploy` was killed mid-run, and `wrangler deployments list` shows nothing was published | Any deploy needs Paddy's OK |
| Speed Up World Generation | `feat/load-time`, `~/.t3/worktrees/browser-crowy-loadtime` | World generation | Running | n/a |
| Add Life to the Estate | main checkout | src/game/life/, crows.js | Running (started before the worktree rule). New files in src/game/life/ plus one line in ShadowCache.js (`userData.shadowDynamic`, agreed with Performance); a main.js hook is next | Baseline |
| Add Multiplayer Lobby Games | main checkout | server/games.js | Running (started before the worktree rule) | Baseline |
| Daily Challenges and Collectible Rewards | main checkout | challenges.js, ChallengeBoard.js, cosmetics.js, shared/records.js | Running (started before the worktree rule) | Baseline |
| Enterable Shops and Pubs | main checkout | src/game/interiors/, shopfronts.js, shoptest.mjs | Code complete; handoff report to come. Reports npm test 82/82 and shoptest 28/28 | Head-agent review |
| Add Environmental Game Audio | main checkout | Audio | Running (started before the worktree rule) | Baseline |
| Guide Players Through Their First Five Minutes | main checkout | Onboarding.js | Idle | Baseline |
| Improve Third Person Character Animation | main checkout | model.js (Rig), rig.test.mjs; one-line hunks in Character.js and Player.js | Handed off: rig.test 7/7, never seen in a browser (screenshots timed out under load) | Head-agent visual check with its animshots.mjs |

## Benchmark windows

- 2026-12-14 from about 19:40: Performance's quiet window. All 11 other threads paused, and three orphaned puppeteer Chrome trees were killed.

## Merge log

| When | What | Evidence |
|---|---|---|
