# Watershed

A cozy, no-end-game world builder. You shape the land (mountains, coastlines, rain, wind) and a region's history unfolds on top of it: villages find river mouths and fords, roads follow valleys, towns consolidate into cities, and the modern era brings railways, highways, beach resorts, mines and ski towns. You nudge; you never manage.

This repo is the high-fidelity rebuild of a working single-file prototype. The prototype lives in `reference/prototype-v0.html` and is the behavioral ground truth for the simulation.

## Start here

| File | What it holds |
|---|---|
| `CLAUDE.md` | Working agreements for agents and humans in this repo |
| `docs/VISION.md` | What the game is, its pillars, and what it deliberately is not |
| `docs/ART_DIRECTION.md` | The stylized high-fidelity look: palette, light, shape language, references |
| `docs/ARCHITECTURE.md` | Target stack, module layout, data flow, performance budgets |
| `docs/SIM_SPEC.md` | Every system the prototype simulates, with its rules and constants |
| `docs/ROADMAP.md` | Milestones M0 to M6 with acceptance criteria |
| `docs/KICKOFF_PROMPT.md` | The prompt to start the first build session |
| `reference/prototype-v0.html` | The v0 prototype (three.js r128, one file). Open it in a browser to play |

## Commands

```
npm install
npm run dev        # local dev server, then open the address it prints
npm test           # unit, determinism and prototype parity tests (Vitest)
npm run shots      # Playwright screenshots of fixed scenes into ./screens
npm run build      # type check and production build
npm run lint       # ESLint, including the purity rules for src/sim
npm run format     # Prettier
```

`npm run shots` needs a Chromium for Playwright. Run `npx playwright install chromium` once, or set
`PW_CHROMIUM_PATH` to one you already have.

Add `?seed=1234` to the address to open a particular world. A first visit opens on seed 467923. Press the backtick key for the frame-time readout, which also shows draw calls and triangles. The quality menu has High, Medium, Low and Retro, the prototype's pixel look. Press M for map mode (north up, straight down, the whole land; M again goes back) and F for cinematic mode (full screen with the controls put away; F or Esc comes back). Click a place name for its card (view, favor, hold back, remove). Double-click a name to glide to a view of it. The world is saved in the browser as you go and comes back on the next visit (an address with `?seed=` starts fresh instead). Drag the slider under the year back to return to an earlier time; the history you leave stays in the list beside it. The Nudge history buttons place a town, an abbey, a mine, harbor works, a rail line or a bridge with one click on the land.

Other address options: `?quality=high|medium|low|retro`, `?webgpu=1` to use the WebGPU backend, `?post=0` to draw without the lens, bloom and grade, `?view=debug` for the M0 debug view.

History runs in a Web Worker (`src/worker`). The page keeps a mirror of the world and receives diffs. `SHOTS_ONLY=river-mouth npm run shots` renders one scene, `SHOTS_EXTRA=1` adds sky, coast and night views, `SHOTS_VEG=1` adds close views of each kind of growth and the seasons, and `SHOTS_TOWN=1` adds close views of each kind of settlement, `SHOTS_POST=1` adds one low view with the lens on and off, through the day, and in Retro, `SHOTS_FAVOR=1` favors a town through its name card and shows it in the present day, `SHOTS_UI=1` shows the panel on a short screen, map mode and cinematic mode, and `SHOTS_TIME=1` shows an abbey and a bridge placed by nudges, then winds history back to 1400, cuts a pass and runs to the present again.
