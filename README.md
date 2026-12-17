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

## Commands (after M0)

```
npm install
npm run dev        # local dev server
npm test           # unit + determinism tests (Vitest)
npm run shots      # Playwright screenshots of fixed scenes into ./screens
npm run build      # production build
```
