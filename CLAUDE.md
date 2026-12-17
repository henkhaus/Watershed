# Working agreements

Read `docs/VISION.md`, `docs/ART_DIRECTION.md`, `docs/ARCHITECTURE.md`, `docs/SIM_SPEC.md` and `docs/ROADMAP.md` before changing anything substantial. `reference/prototype-v0.html` is the behavioral ground truth for the simulation: when the spec and the prototype disagree, the prototype wins unless the spec marks the change as intentional.

## The owner

Robert is the product owner and the only player for now. This is a creative outlet, not a commercial product. He works from a MacBook with a trackpad and no mouse, so every control must be comfortable on a trackpad first.

Tone for anything user-facing (UI copy, event feed, docs): calm, plain, warm. No em dashes. No hype words.

## How to work

- Work milestone by milestone from `docs/ROADMAP.md`. At the start of a milestone, write a short plan in `docs/plans/Mx.md` (goals, approach, risks, what you will show at the end), then execute it.
- Keep commits small and named for what changed. One milestone per branch, merged when its acceptance criteria pass.
- At the end of each milestone, run `npm run shots` and summarize what changed, what you were unsure about, and what you would do next. Put the summary at the bottom of the milestone plan file.
- Ask Robert before making a call that changes the art direction, the core loop, or the controls. Everything else, decide and note the decision in the plan file.

## Non-negotiables

1. **The simulation is pure and deterministic.** No `Math.random`, no `Date.now`, no DOM, no three.js inside `src/sim`. All randomness comes from seeded RNG streams. Same seed plus same input log must give the same world, byte for byte. This is what makes rewind and branching history possible later.
2. **Sim and render are separate.** The renderer reads sim state; it never writes it. The sim never imports from `src/render` or `src/ui`.
3. **Sim resolution and render resolution are decoupled.** The sim grid stays at 256 x 256 unless a milestone says otherwise. The renderer upsamples for display.
4. **Performance budgets are requirements** (see `docs/ARCHITECTURE.md`). Every visual feature ships with a quality setting that can turn it down or off.
5. **Trackpad parity.** Two-finger pan, pinch zoom, Option plus two-finger swipe to orbit and tilt, compass drag to orbit. Mouse and touch also work.
6. **Keep the retro look as a render mode.** The prototype's pixel look (low internal resolution, nearest upscale, ordered dither) stays available as a toggle.

## Testing

- `src/sim` has Vitest unit tests, plus a determinism test: generate seed 20261204, run history to year 2026 with a fixed input log, hash the heightmap, settlement list and road graph, and compare against a stored snapshot.
- Visual checks use Playwright with a stepped clock: stop the draw loop, set the sim to a fixed state, render exactly the frames you need, save PNGs to `./screens`. Fixed scenes: overview at noon, low tilt over the largest city at golden hour, the same at night, a close-up of a river mouth, a snowy range with a ski resort.
- Headless browsers do not reflect real GPU performance. Treat Robert's machine as the source of truth for frame rate, and add an on-screen frame-time readout (toggle with the backtick key) so he can report numbers.
