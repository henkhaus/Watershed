# Roadmap

Each milestone ends with screenshots of the fixed scenes, a short summary in `docs/plans/Mx.md`, and Robert playing it on his own machine. Do not start the next milestone until the current one's acceptance criteria pass.

## M0: Foundation and faithful port

Goal: the prototype's simulation, running as clean TypeScript modules, verified.

- Scaffold Vite + TypeScript strict + Vitest + Playwright + ESLint + Prettier.
- Port every system in `docs/SIM_SPEC.md` into `src/sim` as pure functions over typed arrays, with seeded RNG streams.
- A minimal debug renderer (flat-shaded terrain, colored by biome, roads and rivers as lines) so the port can be compared side by side with the prototype.
- Determinism test and snapshot (see `CLAUDE.md`).

Acceptance: same seed produces visibly the same island, rivers, biomes and history pattern as the prototype; determinism test passes; `npm test` and `npm run shots` work.

## M1: Renderer foundation and terrain

Goal: the new look's base layer, with camera and controls at parity.

- Renderer setup with quality presets, filmic tone mapping, frame-time readout.
- Camera and controls at full parity with the prototype (trackpad first).
- Chunked display terrain upsampled from the sim, with slope and height blended materials, subtle procedural detail, and smooth biome transitions.
- Sun, sky, day cycle at parity; cascaded soft shadows; ambient occlusion.

Acceptance: the noon overview and golden-hour low-tilt scenes already look clearly better than the prototype; sculpting feels instant; High preset holds 60 fps on Robert's MacBook with an empty world.

## M2: Water, atmosphere, worker

Goal: the world feels alive.

- Move the sim into a Web Worker with diff-based updates.
- Sea and lakes: depth color, fresnel, soft reflections, animated normals, foam at shores.
- Rivers as ribbon meshes along the flow graph, width from accumulation, joining lakes and sea cleanly.
- Aerial perspective, clouds with ground shadows, night sky with moon and stars.

Acceptance: river mouth close-up reads as a real estuary; night scene is lovely; no frame hitches during history at 16x.

## M3: Vegetation

- Instanced trees: at least 3 species (broadleaf, conifer, dry-land shrub), soft rounded crowns, color variation, gentle wind sway, LOD and impostors far away.
- Grass and ground clutter near the camera.
- Seasons (optional toggle): autumn color, snow line moving down in winter.

Acceptance: forests look lush up close and read as clean masses from above; tree count scales by preset within budget.

## M4: Towns and networks

- Procedural buildings: gabled and hipped roofs, chimneys, varied footprints, windows that light at night. Palettes by settlement type (town, beach, ski, mine, pass).
- Lots that follow roads; a center (church or market square); harbors with docks at ports; city cores with taller blocks.
- Road, highway and rail meshes with proper width, banks and bridges; rail with sleepers; ski lifts with towers and cables.
- Map labels restyled; event feed restyled.

Acceptance: tilted low over a city at golden hour, it looks like a miniature you want to keep looking at; you can tell a village, a town, a port, a ski resort and a mining town apart at a glance.

## M5: Post and polish

- Tilt-shift depth of field tied to camera height and tilt.
- Bloom on lights and glints only, color grade per time-of-day keyframe.
- Retro pixel mode preset (the prototype's look) as a toggle.
- Performance pass against every preset; mobile check.

Acceptance: all budgets met; Robert picks a favorite scene and it is screenshot-worthy.

## M6: Nudges and time

- Persistence via IndexedDB with input log and snapshots.
- Nudges: drop a monastery, a mine, a harbor works, a rail line, a bridge; history bends around them with clear feed reasons.
- Rewind and branch: scrub back on a timeline, change something, and replay forward on a new branch.

Acceptance: Robert can rewind to 1400, open a pass through the mountains, and watch a different region grow.
