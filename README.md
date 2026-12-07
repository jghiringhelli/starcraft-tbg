# StarCraft: The Board Game — Digital Port (unofficial, non-commercial)

Fan-made, in-browser port of **StarCraft: The Board Game** (FFG 2007) + the **Brood War** expansion,
aiming at **100% rules fidelity**. Two strictly separate modes: `base` and `base+bw` (Brood War
changes some core rules; each mode follows its own rulebook). Built **spec-first** with the
Generative Specification discipline — read [`SPEC.md`](SPEC.md); every subsystem is a bounded doc
under [`docs/spec/`](docs/spec/).

> **Status: public beta, spare-time project.** Complete games play end to end (solo, teams, online),
> but rules fidelity is still being refined. If you know the board game, your bug reports are the
> most valuable contribution — please quote the rulebook/FAQ page when something deviates.

**Play:** https://jghiringhelli.github.io/starcraft-tbg/ · **Report a bug:** in-game “🐞 Report a bug”
or [open an issue](https://github.com/jghiringhelli/starcraft-tbg/issues/new) — see
[`CONTRIBUTING.md`](CONTRIBUTING.md).

## What works
- Full rules engine for both modes: galaxy setup, Planning (face-down orders), Execution (order
  stacks, combat, research, build, mobilize, Defend), Regrouping, events, Stages/Leadership, heroes,
  all victory paths, Team Play, BW optional rules, Survival/Scenario modes.
- Solo vs. AI (a leader-specific agent per faction/leader that only ever chooses inside the legal
  options and never sees hidden information).
- Online 2–6 players over WebRTC (PeerJS): lobby seat claims, every human decides from their own
  browser, dropped players are played by the AI until they return, automatic reconnect, and **host
  migration** (a client takes over if the host leaves, even mid-decision).
- Modal decision windows: while a decision is pending, everything else is locked except observing.
- Headless simulations and a large real-browser E2E suite.

## Art: bring your own
No copyrighted images ship with this repo or the site. On the setup screen click **📦 Load VASSAL module (.vmod)…** and pick your own `Starcraft-TBG.vmod`; it is unzipped in your browser, matched to the game
components (362/362) and kept only in your browser's IndexedDB. Without it the game runs with
placeholders.

## Known limitations
- Desktop browsers; small screens are not optimized yet. UI text is English.
- Online games trust the host's browser: a technically savvy player can read hidden information
  (hands, face-down orders) with the browser dev tools. Play with people you trust.
- Host migration: if the old host only lost its network (tab still open) it keeps a stale copy of
  the game until it reloads. After an abrupt host loss the game code may stay reserved up to ~60 s
  before a client can take over (it retries automatically).
- The AI is heuristic (per-leader profiles + a planner); it plays legally but is not expert-level.

### Known rules gaps (help welcome)
- Building costs of the core-only (base game without Brood War) building tokens — Terran Barracks
  II-III and Starport I-III, Protoss Gateway II-III and Robotics Facility I — are placeholders copied
  from the Brood War token of the same building/level: no scan of the core tokens was available. If
  you own the core box, a photo of those token backs fixes it.
- Core-only card art: the module is the Brood War edition. Core cards whose Brood War reprint only
  adds expansion units (Zerg 6 and 14, Protoss 1, 2 and 9; Lockdown, Dark Swarm) reuse the reprint's
  art, while the game still applies the core values. Cards the reprint changed for core units
  (Terran 4, 5, 15, 17, 18; Zerg 10-12; Siege Mode, Metabolic Boost, Improved Flyer Attack,
  Increased Reaver Capacity, Guardian Aspect, Summon Archon) show a text card until scans exist.
- Brood War per-area unit-type icon limits and the assist-module exemption during retreat/overflow
  are not yet verified against the components.

## Develop
This repo expects [`boardgame-kit`](https://github.com/jghiringhelli/boardgame-kit) cloned next to
it (`../boardgame-kit`).
```
npm install
npm run dev               # http://localhost:5173
npm run typecheck
npm test                  # engine/AI/journal unit + rules tests
npm run sim base 50       # headless batch (base | base+bw)
npx tsx sim/arena.ts 100 random base+bw   # AI win rate vs a baseline
# real-browser E2E (dev server on :5175: npx vite --port 5175)
npm run test:usability / test:multiplayer / test:reconnect / test:migration / test:fullgame
```
Deploy: `BASE_PATH=/starcraft-tbg/ npm run build` → publish `dist/` (GitHub Pages `gh-pages` branch).

## Layout
```
src/engine   pure, deterministic rules engine (no I/O, no DOM)
src/data     provenance-tagged catalog + card decks
src/ai       agents playing only the legal-action surface (no hidden info)
src/net      online session journal (host migration)
src/ui       React UI (never decides for a human)
src/assets   BYO-art manifest + matching
sim          headless, seedable game runners
docs/spec    the GS specification cascade
```

## Boundaries
StarCraft © Blizzard Entertainment; StarCraft: The Board Game © Fantasy Flight Games. This is a
non-commercial fan project with no affiliation. The repo contains only original code and game
*mechanics*; rulebooks, `.vmod`/TTS files and any art are gitignored and never committed or hosted.
