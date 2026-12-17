# Kickoff prompt

Paste this into the first session in the new repo, after committing the kit.

---

You are starting the high-fidelity rebuild of Watershed, a cozy world builder where I shape terrain and climate and a region's history emerges on top of it.

Before doing anything, read in this order: `CLAUDE.md`, `docs/VISION.md`, `docs/ART_DIRECTION.md`, `docs/ARCHITECTURE.md`, `docs/SIM_SPEC.md`, `docs/ROADMAP.md`. Then open `reference/prototype-v0.html` and read its script end to end. It is the working prototype and the ground truth for how the simulation behaves.

Your job now is M0, then M1, from the roadmap.

1. Write `docs/plans/M0.md`: your plan, the module boundaries you will use, how you will verify the port matches the prototype, and the risks you see. Keep it to one page.
2. Execute M0. Commit in small steps. When the acceptance criteria pass, add a summary at the bottom of the plan with screenshots from `npm run shots`, what you were unsure about, and anything in the spec you think should change.
3. Stop and show me before starting M1, so I can play the port on my machine.

Ground rules: the sim stays pure and deterministic, trackpad controls are first-class, and you ask me before changing the art direction, the core loop or the controls. Everything else is your call; write down the decision.
