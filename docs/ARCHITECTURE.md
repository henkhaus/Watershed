# Architecture

## Stack

- TypeScript (strict), Vite, Vitest, Playwright.
- three.js, latest stable release. Prefer `WebGPURenderer` with TSL (three's node-based shading language), which falls back to WebGL2. Verify the current API surface at the start of M1 rather than trusting memory; it moves quickly.
- No game engine, no UI framework required. Plain TypeScript DOM for the panel is fine; add a small reactive helper only if it earns its place.
- The simulation runs in a Web Worker from M2 onward. Typed arrays move between worker and main thread as transferables or through SharedArrayBuffer if cross-origin isolation is configured.

## Module layout

```
src/
  sim/                 pure, deterministic, no DOM, no three.js
    rng.ts             seeded streams (mulberry32 or better), one stream per system
    noise.ts           value noise, fbm, ridged, periodic noise
    grid.ts            the World struct: typed arrays and helpers (index, slope, bilinear)
    terrain.ts         generation, sculpt brushes, droplet erosion
    climate.ts         wind-driven moisture, rain shadow, temperature
    hydrology.ts       priority flood, flow routing, accumulation, rivers, lakes
    suitability.ts     distance to water, features (mouth, confluence, harbor), appeal score
    settlements.ts     founding, growth, tiers, consolidation, special types
    routes.ts          A* for tracks, roads, highways, rail; edge maps
    history.ts         the tick, eras, event log, input log for replay
    index.ts           public API used by the worker
  worker/
    simWorker.ts       owns the World; receives commands, posts snapshots and diffs
  render/
    renderer.ts        renderer setup, quality presets, frame loop
    camera.ts          perspective camera, orbit, pan, zoom-to-cursor, terrain following
    terrain/           display mesh (upsampled heights), materials, splat weights
    water/             sea, lakes, river ribbons, foam
    sky/               sky dome or physical sky, sun, moon, stars, clouds, day cycle
    vegetation/        instanced trees and grass, LOD, wind
    towns/             procedural buildings, lots, landmarks, night lights
    networks/          road, highway, rail, bridge and ski-lift meshes
    post/              tone mapping, AO, bloom, tilt-shift, color grade, retro pixel mode
  ui/
    panel.ts, clock.ts, feed.ts, labels.ts, compass.ts, readout.ts, input.ts
  main.ts
tests/
  sim/*.test.ts        unit and determinism tests
  shots.spec.ts        Playwright scene screenshots
reference/prototype-v0.html
```

## Data flow

1. UI input becomes a command (`sculpt`, `setClimate`, `setSpeed`, `newWorld`, `nudge`, `undo`). Commands are appended to an input log with the sim tick they apply to.
2. The worker applies commands and advances history on its own clock, at the speed set in the UI.
3. After each change, the worker posts a diff: dirty rectangles of height and color-relevant fields, plus settlement, route and event changes.
4. The renderer updates only what changed: terrain patches, water, instances, network meshes, labels.

Sculpting must feel instant. Apply brush strokes locally on the main thread for display and send them to the worker; the authoritative recompute (climate, hydrology, suitability) runs in the worker when the stroke ends.

## Resolution

- Sim grid: 256 x 256 cells, 200 m each.
- Display terrain: 1024 x 1024 (High) or 512 x 512 (Low) vertices, made from the sim heights by bicubic upsampling plus small-scale detail noise. Detail noise must not move rivers or coastlines visibly: mask it near water and keep it below the sim's resolution.
- Use chunked terrain (for example 8 x 8 chunks) so dirty updates touch only the affected chunks, and chunks can drop detail with distance.

## Performance budgets

| Preset | Target | Hardware |
|---|---|---|
| High | 60 fps at 1440p | Apple M-series MacBook |
| Medium | 60 fps at 1080p | recent integrated GPU |
| Low | 30 fps | recent iPhone or iPad |

Frame budget at High: about 8 ms GPU and 4 ms main-thread JS. History ticks and hydrology recomputes never block a frame.

## Quality presets

Each preset sets: display terrain resolution, shadow cascades and map size, AO on or off and its resolution, tree count and LOD distances, grass on or off, cloud quality, reflection mode for water, bloom, tilt-shift, and render scale. The retro pixel mode is its own preset: render scale about one third, nearest upscale, ordered dither, simpler lighting.

## Persistence

Save to IndexedDB: seed, input log, current tick, settings. A world reloads by replaying its log; snapshots every few hundred ticks keep loading fast. This is the groundwork for rewind and branching in M6.
