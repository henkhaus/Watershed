# Simulation spec (as built in prototype v0)

The prototype in `reference/prototype-v0.html` implements all of this in one script. Function names in brackets point to it. Port the behavior faithfully in M0, then improve with intent, and note every intentional change in this file.

## Units and grid

- Grid N = 256 per side. Cell = 200 m. Height unit = 110 m. Sea level = 0. Heights clamp to [-14, 60].
- Arrays per cell: height H, display height HD (H minus river carve), filled height F, flow accumulation ACC, rain RAIN, carried moisture MO, water level WL, river carve CV, receiver REC, kind KIND (0 land, 1 sea, 2 lake, 3 river), plus settlement layers (SUIT, FEAT, DW, ROAD, RAILC, FARM, BUILT).
- 8-neighborhood with diagonal distance 1.414.

## Terrain generation [generate]

- Domain-warped distance from center gives a continent mask; fbm (6 octaves) gives base relief: `e = (fbm - 0.5) * 2.4 + 0.55 - d^2 * 1.1`, `h = e * 14`.
- On land, add mountains where a low-frequency mask is high: `ridged(x*5, z*5, 5 octaves)^1.5 * mask * 64 * smoothstep(0, 0.25, e)`, plus small fbm detail. (Changed on purpose after M5. See "Intentional changes after M5: mountain ranges" at the end.)
- Edges within 14 cells are pushed down toward -8 so the region is an island or coast.
- Then 30,000 erosion droplets.

## Droplet erosion [droplets]

Per droplet: random start, up to 36 steps. Inertia 0.08, capacity factor 5, minimum capacity 0.02, deposit and erode rates 0.3, gravity 4, water evaporates 3% per step. Erosion spreads over a radius-2 brush; deposition is bilinear. A droplet reaching water below -0.3 drops its whole load there with the brush, which builds deltas. The Weather button runs 40,000 more droplets over several frames.

## Sculpt brushes [sculpt]

Falloff `(1 - d^2)^2` within the brush radius (3 to 34 cells), faded near map edges. Strength 1 to 10.
- Mountain: raise by `16 * (0.25 + 1.5 * ridged noise)` per second at full strength.
- Hills: raise by `6 * (0.7 + 0.6 * noise)`.
- Lower: lower by 9.
- Smooth: blend toward the 3 x 3 mean.
- Flatten: blend toward the height under the cursor at stroke start.
Display updates live during a stroke; climate, hydrology, suitability and settlement checks recompute when the stroke ends. Undo keeps the last 25 height snapshots.

## Climate [climate, temp]

- Wind comes from a compass bearing (default West). Cells are processed in wind order; each takes moisture from its upwind neighbor (8-direction offset). Off-map and sea cells carry the Rainfall setting (0.3 to 1.5).
- Over land, moisture lost per cell = `carry * (0.006 + rise * 0.05)`, where rise is the height gain from the upwind cell. Rain = lost / 0.006. Two 3 x 3 blur passes smooth the rain field. This gives wet windward slopes and rain shadows.
- Temperature = `tempSetting + 0.16 * (latitude - 0.5) - max(0, H) * 0.02`. North (negative z) is colder.

## Hydrology [hydro]

- Priority flood from all edge cells with epsilon 1e-4 fills depressions (F). Receiver = steepest descent on F. Accumulation = rain summed downstream in reverse pop order.
- Sea: H < 0 and F < 0. Lake: F - H > 0.25 and F > 0, water level F. River: ACC > 150 (riverThr) on land; carve CV = `min(1.5, 0.3 + 0.2 * ln(ACC / thr))`. Big rivers (ACC > 5 * thr) widen to land neighbors at 0.7 times the carve.

## Biomes [landColor, biomeName]

From temperature t, rain (humidity) and slope: desert under 0.35 humidity, steppe under about 0.55, grassland, then forest above about 0.78 (conifer taiga if t < 0.42). Alpine tundra below t 0.32, rock on slopes above about 1.4, snow below t 0.13, beaches on low flat land under 1.1 height. Trees grow on forest humidity with probability scaling up from 0.55 to 1.0 humidity, conifers when t < 0.45.

## Settlement suitability [computeSuit]

- DW = 4-neighbor distance to any water, up to 8.
- Features (bit flags, marked within a small radius): river mouth (river cell next to sea with ACC > 2 * thr, radius 3), confluence (river cell with 2 or more river donors, radius 2), river (radius 1), lake shore, coast, sheltered bay (coastal land whose radius-5 window is 20 to 50% sea, radius 2).
- Score: `(water * 0.4 + fertility * 0.35 + flatness * 0.25 + bonuses) * flatness * elevationFactor`, where water steps down with distance (1, 0.7, 0.35, 0.08), fertility needs moderate rain and warmth, elevation penalizes above about 1,100 m, and bonuses are mouth +0.35 or bay +0.2, confluence +0.2.
- The hover readout shows this as "settler appeal".

## History [tick]

- Starts at year 800. A tick advances 10 years before 1500, 5 before 1800, 2 before 1950, then 1. At 1x there is 1 tick per second; 4x and 16x scale that. About 5 minutes at 1x to reach the present. Time continues past 2026.
- Era messages: 1760 industry, 1850 prospectors, 1880 railways, 1920 seaside holidays, 1950 ski lifts, 1955 highways, 2026 present day.

### Founding [found]

Each tick, with probability `(0.3 + 0.01 * min(live, 20)) * (1 - 0.85 * smoothstep(1700, 1900, year))`, up to 60 live places: sample 400 random cells, require appeal of at least 0.3 and minimum spacing (12 cells before 1300, then 9), boost cells within 35 cells of existing places by 1.25, add +/- 15% jitter, and found at the best if its score is 0.45 or more. Names combine a prefix list with a suffix chosen by feature (mouth: -mouth, -port, -haven; confluence: -ford, -minster, -bridge; and so on). The feed says why: "founded at a river mouth".

### Growth and consolidation

- Capacity: `120 + 2800 * avgAppeal^2 * (1.6 if mouth or bay) * (1.3 if confluence) * (1 + 0.15 * min(links, 5))`, with avgAppeal over a 9 x 9 window.
- Industrial lift: `1 + 3 * smoothstep(1750, 1980, year) * smoothstep(300, 1500, pop)`. Hamlets after 1850 get 0.7 times capacity.
- Pull: each larger town within 30 cells reduces capacity by `1.3 * (1 - d/30) * min(1, theirPop / (myPop * 4))`, weighted by `smoothstep(1650, 1950, year)`, floor 0.06.
- Growth: logistic, 7% per tick toward effective capacity, decline capped at 8% per tick.
- Tiers: hamlet under 200, village under 1,000, town under 6,000, city above.
- A place empties out below 35 people (60 after 1850) after 1700, with a feed line naming where families went. After 1850 a town within `4 + sqrt(bigPop)/14` cells of a town 4 times its size is absorbed into it.

### Special settlements [special]

- Mines (1850 to 1960, at most 4): ore-bearing slopes from a ridged noise field, heights 6 to 26, slope 0.4 to 1.6. Capacity 400 to 1,500. After 1965 they bust and become labeled ghost towns.
- Beach resorts (from 1920, at most 3): warm (t > 0.56), low flat sandy coast. Pastel buildings.
- Ski resorts (from 1950, at most 3): base below the snow line with a snowy peak within 8 cells and at least 5 units (550 m) of drop; north-facing slopes preferred. Up to 3 lift lines to high snowy points. Timber chalets.
- Pass waystations (before 1950): created at the high point of a new road when it climbs more than 5 units above both ends and tops out above 9.
- Special types skip pull and the emptying rule, and must lie within 45 cells of a village or larger.

### Routes [route, connect]

A* on the grid with cost `diag * (1 + slope * k + max(0, H - 14) * m)`, with k = 5 for roads, 2.5 for highways and 14 for rail. River crossings add 8 (roads), 2 (highways) or 3 (rail). Existing routes of equal or higher class cost 0.3 times. Classes: track (1), road (2), highway (3), rail. New places link to their nearest neighbor; towns link to the nearest town; from 1880 each town gets rail; from 1955 each city gets a highway to its nearest city.

### Farms and buildings [farms, buildings]

- Farm radius `min(14, 1.5 + sqrt(pop) / 7)` on flat, warm, watered land, in 2 x 2 patchwork plots.
- Building count `min(260, 2 + pop^0.55 * 0.32)`, placed on a spiral outward from the center, skipping water, roads and steep cells, with gaps. Cities above 3,000 stack up to 3 buildings per cell in the core and get taller blocks with flat roofs.

### Land changes

After any terrain or climate change, a place whose center is flooded, under the sea or too steep is abandoned and leaves ruins. Flooded roads and rails are removed. Capacities are recomputed, so drying or wetting land shifts growth.

## Sky and day cycle [computeSky]

Day length about 6 real minutes, freezable, with a time-of-day slider. Sun rises in the east (+x), arcs through the south (+z) and sets in the west, day from about 5:30 to 19:30. Moonlight at night. Sky colors, fog, ambient and sun colors interpolate between night, day and golden-hour keyframes. Town window lights fade in at dusk.

## Controls

Trackpad: two-finger swipe pans, pinch zooms to the cursor, Option plus two-finger swipe orbits (sideways) and tilts (up and down), Safari twist rotates. Compass: drag to orbit and tilt, click to reset north. Mouse: left-drag sculpts, right or Ctrl-drag orbits, middle or Space-drag pans, wheel zooms. Keyboard: 1 to 6 tools, [ and ] brush size, Q and E rotate 90 degrees, Shift plus arrows orbit, arrows or WASD pan, P pause, Cmd or Ctrl Z undo. Tilt ranges from nearly flat (horizon views) to straight down; the camera never sinks into terrain.

## Notes from the M0 port

The port in `src/sim` matches the prototype exactly (see `tests/sim/parity.test.ts`). Where the text above and the prototype differ, the port follows the prototype:

- **Routes.** An existing road of a lower class costs 0.5 times; equal or higher costs 0.3 times. The high-ground factor m is 0.3 for roads and highways and 0.6 for rail. A new ordinary place links to the nearest place within 46 cells, a special one within 60, with a class 2 road after 1900. One town per tick gets rail, to the nearest town that already has it, within 90 cells.
- **Pull.** Only towns with at least 1.5 times the population pull on a place.
- **Absorption.** The larger town gains 60% of the absorbed town's people.
- **Mines.** Capacity falls to a tenth from 1960. A mine becomes a ghost town once it is below 80 people from 1965. Ghost towns count toward the limit of 4.
- **Ski resorts.** The base needs temperature 0.12 to 0.34, height at least 6, slope at most 1.1. North-facing means the land rises toward the south (+z).
- **Biomes.** Readout names use their own thresholds: Snowfield below t 0.09, Crags above slope 1.4, Alpine tundra below t 0.27, Desert below humidity 0.3, Steppe below 0.55, Grassland below 0.78. Ground colors blend with the thresholds listed above.
- **Water.** A river cell also needs H of at least -0.2. A lake cell counts as water only where H is below the water level.
- **Heights.** Generation clamps at -12. Sculpting clamps to [-14, 60].
- **Heap.** Priorities for the flood and for A* are stored as 32-bit floats. This decides ties, so it is part of the behavior.

### Intentional changes in M0

- **Building lots** are laid out at the end of the tick that changed them, not on the next animation frame. The size of a ruin no longer depends on frame timing.
- **Weather** draws from a seeded stream (`seed * 13 + 11 + pass * 7919`) instead of the wall clock, and runs as one step.
- **Input log.** Every edit is a command stamped with the tick count: `beginStroke`, `sculpt` (tool, position, radius, strength, frame delta), `endStroke`, `undo`, `weather`, `setClimate`, `restartHistory`. A seed plus a log rebuilds the world.

### Intentional changes after M5: mountain ranges

Asked for by Robert after play-testing: new worlds usually came with ranges of needle-like spikes. The prototype's mountain term put a lot of height into very fine ridged noise, which at this fidelity reads as spikes. On a spread of seeds, one land cell in six was steeper than 2.5 vertical units per cell.

- **Shape** (`ranges` in `src/sim/terrain.ts`). The mountain term is now `ranges(x, z) * mask * 44 * smoothstep(0, 0.25, e)`. `ranges` is ridged noise at a lower frequency (2.7 across the map, 4 layers, each 0.45 the size of the last), bent by a slow warp so crests curve. Each finer layer only shows where the coarser one is high, so crests have detail and valleys stay smooth. The result is raised to the power 1.3.
- **Height.** The tallest ranges reach about 44 units above their base, close to 5,000 m, inside the 3,000 to 6,000 m the vision asks for. The prototype reached 65.
- **Settling** (`settle`). Before the rain, slopes steeper than 1.9 units per cell (about 46 degrees) slump toward their lowest neighbor, 48 rounds. After the rain, a lighter pass (2.4 units per cell, 12 rounds) lets the walls of fresh gullies slump too.
- The island mask, base relief, mountain mask, edge sinking and the 30,000 droplets are unchanged.
- **Every seed gives a different world than before**, including 20261204. The determinism snapshot was updated.
- **Parity tests.** The prototype can no longer be compared on generation. The tests hand the port's generated heights to the prototype and compare everything after that exactly, as before.
- The mountain brush is unchanged.

## Intentional changes after M5: favoring a town

Not in the prototype. The player can favor one town at a time (command `favor` with the
settlement id, or 0 for none). It is a logged command like any other, so replays stay exact.
While no town is favored, history runs exactly as before; the determinism snapshot did not change.

A favored town, while it stands:

- has 9 times the room to grow, and never less than room for 50,000 once industry is in full
  swing (a tenth of that before 1750), and grows at 0.11 a tick where others grow at 0.07. In
  practice it reaches about 50,000 to 60,000 people, five times the largest unfavored city.
  (First shipped at 1.8 times; Robert asked for five times more.)
- is not held back as a hamlet after 1850, is not drawn down by bigger neighbors, and is never
  absorbed or emptied out;
- draws on smaller neighbors as soon as it is larger than they are (others must be 1.5 times larger);
- is given a road to each of its three nearest neighbors within 70 cells, one every six ticks;
- is first in line for the railway once it is a village, and for a highway once it is a town.

Only living ordinary towns can be favored. Favoring another town moves the favor. The favor ends
if the town is ruined or history restarts. Feed lines: "The region begins to look to X" and
"X goes back to its own pace".

In the app: click a settlement's name to open a small card, then "Favor this town". The favored
town's name shows a gold star and is always on screen when in view. This adds a click on names
and changes no existing control; scrolling over a name still pans and zooms.

## Intentional changes after M5: holding back and removing places

Not in the prototype. Two more logged commands, used from the same name card:

- `hold` (id, on): a held place has a quarter of its usual room, so it shrinks and stays small.
  It does not empty out on its own while held. Any number of places can be held. Holding the
  favored town ends its favor, and favoring a held town releases it.
- `abandon` (id): the place is removed at once, like a town that has faded away. Its roads and
  fields stay. On a ruin it clears the ruins.

Feed lines: "X settles for a quieter life", "X is free to grow again", "X is left to the fields",
"The ruins of X are cleared away". History with no such command is unchanged.

## Intentional changes after M5: where buildings stand

The prototype laid building lots in a plain spiral around a settlement's center. Lots now go to
the best nearby cells by a score: distance from the center, plus five times the slope, plus the
height above the center (times 2.2) or below it (times 1.2). On flat land this is nearly the
spiral. On a mountainside the place gathers on its bench or hollow and stays off ridge crests.
Lots are not part of the determinism hash, and settlement and route history are unchanged.
`new Sim(seed, { classic: true })` keeps the prototype's spiral; the parity tests use it.

Switchbacks and tunnels are drawn by the renderer from the same sim routes (see
`src/render/networks/graph.ts`): road stretches steeper than 0.55 a cell are laid out as hairpins,
and a route that climbs at least 1.1 over a hump within 8 cells, to come back to much the same
level, is drawn as a tunnel with a portal at each end.

## Intentional changes after M5: railway grades and smoother flanks

- Railways have a grade limit. A rail step steeper than 0.6 in height per cell is closed, and
  grade adds `40 * grade^2` per cell to a rail step's cost, so lines keep to valleys and coasts.
  A town that can only be reached up a mountainside gets no railway. Roads are unchanged. Off
  under `classic`.
- Generated ranges use three ridge layers (gain 0.4) where they used four (gain 0.45), the fine
  detail term is two octaves at 1.3 where it was three at 2, and a last pass blends hill cells
  35 percent toward their 3 x 3 mean, twice, fading out below a height of 5 and off below 1.5.
  The count of small knobs on land fell by about a third to a half across five seeds; peaks and
  coastlines are as before.

The determinism snapshot was updated for both.

## Intentional changes in M6: city growth

- Lot count: `2 + p^0.55 * 0.32 + max(0, p - 5000)^0.72 * 0.22`, capped at 1,600 (the prototype
  stopped at 260 and had no second term). Lots may lie up to 28 cells from the center (18 before).
- The favored town's room is multiplied by `1 + max(0, year - 1980) / 70`, so it keeps growing.
  It reaches about 100,000 by 2026 and about 175,000 by 2100 on the default seed, and absorbs
  small towns inside its reach by the existing rule.
- Both are off under `classic`. Lots are not hashed; the determinism snapshot is unchanged.

How a city looks (old town kept at the heart, blocks and towers around it from 1900 on) is the
renderer's reading of the same lots: see `src/render/towns/layout.ts`.

## Intentional changes in M6: nudges

The prototype has no nudges. A nudge is the logged command `nudge {kind, x, z}`: the player
places one thing at a cell and history bends around it. Each one writes a feed line that says
what happened, or why nothing could be done there. The rules are in `src/sim/nudges.ts`.

- **Town.** A new town on firm land at least 4 cells from any other place, with a road to the
  nearest place. It is `planted`: its room is never below 600 people, bigger neighbors can draw
  away at most half of that room, and it is neither absorbed nor faded out. Otherwise it grows
  by the usual rules, so a planted town on good ground becomes as large as any other.
- **Abbey.** A new place of type `abbey` (room for 350 people) on firm land at least 5 cells
  from any other place. Towns within 14 cells of an abbey have a quarter more room.
- **Mine.** A mining camp (room for 900) on the same kind of ground, in any age. It winds down
  after 1960 like every other mine.
- **Harbor works.** The nearest town on the water within 8 cells gets `harbor`, which multiplies
  its room by 1.5. Once per town.
- **Rail line.** A railway from the nearest place within 10 cells to the nearest town (or to the
  nearest town already on the railway, once there is one), whatever the year. The grade limit
  still holds, and the feed says so when no line can be laid.
- **Bridge.** The shortest straight crossing, of at most about 9 cells, through the clicked water
  cell along one of four axes. Its cells are marked in `W.BRIDGE`, where routes may cross open
  water and survive a recompute of the land. A road is laid from bank to bank and on to the
  nearest place on each side. A restart of history clears all bridges.

A history without nudges is unchanged: the determinism snapshot is the same.

## Rewind, restore and saves (M6)

A world is its seed and its input log, so these are replays, not new rules.

- `Sim.restore(seed, log, tick)` replays the whole log and stops at the tick a save was made.
- `Sim.rewind(seed, log, year)` replays to a year of the latest history (the one after the last
  `restartHistory`) and leaves out every command logged after that moment. The sim it returns
  carries the shortened log, so whatever happens next is a new history.
- The page stores `{seed, log, tick}` for each history in IndexedDB. No snapshots of world state
  are stored: see the decision in `docs/plans/M6.md`.
