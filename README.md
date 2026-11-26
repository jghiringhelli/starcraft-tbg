# StarCraft: The Board Game — Digital Port (unofficial, non-commercial)

Fan-made, in-browser port of **StarCraft: The Board Game** (FFG 2007) + the **Brood War** expansion.
Two play modes: `base` and `base+bw`. Built **spec-first** with the Generative Specification
discipline — read [`SPEC.md`](SPEC.md) first; every subsystem is a bounded doc under
[`docs/spec/`](docs/spec/).

## Status: M0 (foundation) ✅
Pure TypeScript engine + headless simulations. No UI/art yet (that is M4). See
[`docs/spec/milestones.md`](docs/spec/milestones.md).

## Layout
```
src/engine   pure, deterministic rules engine (no I/O, no DOM)
src/data     provenance-tagged catalog (units, factions, buildings, modules)
src/ai       agents playing only the legal-action surface (no hidden info)
src/assets   asset manifest — stable slots for VASSAL/TTS art, filled locally
sim          headless, seedable game runners
docs/spec    the GS specification cascade
```

## Commands
```
npm install
npm run typecheck
npm test            # M0 acceptance smoke
npm run sim base 50 # batch telemetry (base | base+bw)
```

## Boundaries (see SPEC.md §1)
StarCraft © Blizzard/FFG. This repo commits **only** original code + game *mechanics*. Rulebook PDFs,
`.vmod`/TTS files, and any derived art are **gitignored** and never committed. The engine and (future)
UI run fully in placeholder mode with zero art.
