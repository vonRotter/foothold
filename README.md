# Foothold

Four colonists. Three places to land. Six missions against a world that wants you gone, and a ship that will come if you last.

A turn-based squad tactics game in the browser, built with TypeScript, Vite, and three.js. The design is in [`docs/foothold-project.md`](docs/foothold-project.md). This repository holds a playable part of it: three landing sites, four colonists, six missions with different goals, five species and the Walking Hill, and a world that adapts to how you fight. Every rule as built is in [`docs/prototype-spec.md`](docs/prototype-spec.md). Credits are in [`CREDITS.md`](CREDITS.md).

## How a campaign runs

1. **Land.** The first time in the valley, or in another place if you choose: a river island with four fords, or a thicket where thorn hides what is coming. After that the game asks where each time, and whether the world should remember (harder: two of its answers are there from the start), and then who lands: four of eight, each with something only they can do. You start in a build phase with a habitat module, a few walls, and some cargo, in the middle of the map. On landing everyone builds: the hint line above the tool bar walks you through placing a first wall and then pressing Next mission.
2. **Build.** Give each colonist a job for the phase (the jobs list appears once there is a real choice: after the first mission, or as soon as a lab or workshop is dropped). Builders supply build points, each their own. Spend them on walls, clearing thorn, and repairs, and spend stores on dropping buildings from orbit. Anything placed this phase can be undone; drops cannot. Taking a builder off Build takes back what their points paid for. The stores on landing buy one building and a couple of walls, not everything: the rest comes from kills and cargo pods.
3. **Next mission.** A briefing gives the order, the creature you have not met yet and what works against it, and the fixed wave schedule. From mission 2 on it also offers two **dares**, something harder to do on the way: take one, or neither. A dare that is kept pays stores or one more thing to learn; one that is not costs nothing.
4. **Deploy.** Place everyone inside the colony.
5. **Fight.** Waves arrive on their scheduled turns. Each mission has its own goal: defend a building, hold until sunrise, do not be carried off, go out and burn a nest (or turn back in time), and in the end keep a beacon out of a Walking Hill's reach until the ship lands, and get everyone on board. After a lost mission the game says what decided it, and one thing to try. Out beyond the walls lie four cargo pods from the landing, one along each approach: a colonist who walks over one brings in its stores.
6. **Learn.** After each mission survived, one colonist learns one of two things.
7. Back to step 2 with whatever is left. After six missions, or when no one is left, the ending.

## Play it

### On GitHub Pages

The workflow in `.github/workflows/pages.yml` tests, builds, and publishes the game on every push to `main` or `claude/great-bardeen-pcyk5b`, and can also be run by hand from the Actions tab.

One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions.** The game is then at `https://<owner>.github.io/foothold/`.

### Locally

Requires Node 20.19+ or 22.12+.

```sh
npm install
npm run dev        # http://localhost:5173
```

The game **saves itself** in your browser at every settled point (each build change, deployment, and the start of each of your turns). The title screen offers **Continue** after a reload. The **settings** menu (the sliders button, top right) sets animation speed, graphics quality, whether to use the Kenney models, the sound volume, and **help** (off unless you turn it on: better aim, and more time to save someone who is down; the creatures stay the same); graphics and models apply after a reload, which is safe because the campaign is saved first.

URL options (they override the settings menu):

| Option | Effect |
|---|---|
| `?seed=42` | Fixed campaign seed. The same seed and the same choices replay exactly. |
| `?quality=low` | No shadows or antialiasing, for slow GPUs. |
| `?instant=1` | Skip all animation. |
| `?models=0` | Draw everything from primitives, without the Kenney models. |
| `?sound=0` | No sound, music, or weather. |

Other commands:

```sh
npm test           # unit tests for the rules
npm run typecheck
npm run build      # static build in dist/, runs from any folder
npm run probe      # balance probe: 50 seeded campaigns with three scripted bots, and what each habit costs
                   # (SEEDS=10 for a quicker look; SITE=island or thicket; -- -t habits, or dares, for one part)
npm run ui         # browser test of the interface (headless Chromium; CHROME=path if needed)
npm run score      # listens to the music and the weather, mood by mood (headless Chromium)
```

## Controls

| Input | Action |
|---|---|
| Left click | Select, move, target, place. Drag to paint walls or clear thorn. Clicking open ground always moves the selected colonist, even while a weapon is chosen. |
| Right click | Move there (and stop aiming) |
| Right or middle drag · WASD · arrows | Pan |
| Q / E · wheel | Rotate the camera 90° · zoom |
| 1–9 | Abilities in battle, tools in the build phase, body parts when aiming |
| Tab | Next colonist with actions left |
| Space | End turn (if someone can still act, the first press says who; press again to end it) |
| Z | Undo the last placement (build phase) |
| L | Open or close the log |
| H or ? | How to play (the full rules on one card; the game itself teaches them one step at a time in the hint line) |
| F | Enemy turn speed |
| Esc | Cancel |

**Gamepad** (standard layout): left stick moves a tile cursor, **A** clicks there (move, select, place), **B** cancels, **X** aims at the next enemy you can shoot, **◀ ▶** pick an ability or body part and **▲** uses it, **LB/RB** switch colonist (or build tool), **LT/RT** rotate and the right stick pans the camera, **Y** ends the turn (or starts the next mission), **Back** opens the log and **Start** the help. **▼** steps from the map into the jobs and the buttons round it: **▲ ▼** go from one to the next, **◀ ▶** look at another job, **A** takes it, and **B** goes back to the map. A legend above the corner button appears once a pad is used.

**Sound:** short synthesized effects for shots, hits, misses, deaths, arriving waves, turns and building, set in the settings menu.

Each colonist has two actions per turn. Blue tiles cost one action and yellow tiles cost two. Shooting, throwing, overwatch, and putting up a low wall end that colonist's turn, so move first, then shoot (a marksman can learn to do both). A **low wall** costs 1 store and goes on a tile next to the colonist, in any mission. A **shout** costs 1 action: what digs follows it, and a Thornback about to run, within 8 tiles, runs at whoever shouted instead of at the building. Press Shout once to see where it would run (point at a blue tile to see it from there), and again to do it. Hovering a destination shows its cover: blue plates are full cover and yellow plates are half. Hovering an enemy (on the map or its icon at the top right) shows the selected colonist's chance to hit it, or why they can't. When a creature stands just behind a colonist, clicking it picks the figure whose body is nearest the pointer. Hovering a tile you could move to shows, above each enemy you could then shoot, your body-shot chance from there; a yellow number means that enemy would be flanked (no cover against you). While something is digging, a dashed line runs from it to what it is heading for, its label says whom it hears, and each colonist's label says how loud they have been this turn; hovering a move says whether it would follow. A line above the ability bar always says what the selected colonist can do now, and any refused action says why.

**Red and orange lanes.** Red is what happens when you end this turn, orange the turn after. A sign over the building says what a run will take off it, its bar shows it before it happens, and the line above the ability bar lists what the selected colonist can do about it. The build phase says which building they come for, and shows where the first wave's Thornbacks will run, so that a wall can be waiting.

**Signs over heads, and the race.** A red sign over a colonist says how many will bite them when you end the turn, and how much it can cost. In the last mission a row of turns in the objective box shows when the beacon falls and when the ship lands; pointing at a new place for the beacon shows what carrying it there would win.

Red columns mark where waves will come in, with an arrow at the screen edge when the entry is out of view. The first wave is shown from the build phase on (it follows what you build: a new building or a wall across their shortest way can change it); each later wave one turn before it arrives.

## Code layout

```
src/sim/        The rules. No rendering code; deterministic from a seed.
  data.ts         All numbers: roles, weapons, species, scars, buildings, costs, wave schedules
  map.ts          The valley (two ASCII layers: height and features), cover, line of sight
  sites.ts        The three landing sites: ground, ways in, nests, cargo pods, starting walls
  dares.ts        The dares: what each asks for, how it stands, and what it pays
  path.ts         Movement costs and Dijkstra reach
  combat.ts       Player actions, waves, the enemy phase, overwatch; returns events
  mind.ts         The adaptation rule, intent and approach selection, dissection reports
  lesson.ts       After a loss: what decided it, and one thing to try, from what happened
  campaign.ts     Build phase, jobs, placement and undo, aftermath, scars, world growth
  save.ts         Save files: a JSON snapshot of the campaign, versioned
src/render/     three.js: terrain, water, units, overlays, picking, camera, event playback
  sky.ts          Each mission's light, fog, and weather
  beyond.ts       The land past the edge of the map, and the growth along the border
  fx.ts           Muzzle flashes, tracers, debris, and stains
  assets.ts       Loads the Kenney models, merges them for instancing, and applies the alien treatment
src/couch.ts    The Couch Party Island link: saves per profile, the button back
src/island.ts   Tells the island what you have done, once each (p.<id>.island.from.foothold: held1 to held6,
                campaign), so it can show it. Only with a Couch profile; a saved campaign fills it in
src/ui/         HUD, icons, portraits, and the game-flow controller
public/assets/  The Kenney models the game uses, each pack with its own License.txt
tests/          Unit tests for the rules
probe/          Balance probe (npm run probe)
```
