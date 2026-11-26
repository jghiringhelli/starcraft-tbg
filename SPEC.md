# StarCraft: The Board Game — Digital Port · Generative Specification (root)

> **Schema:** `gs-root-v1` · **Supersedes:** none · **Status:** draft M0
> **Methodology:** Generative Specification — the seven properties (self-describing, bounded,
> composable, verifiable, auditable, defended, executable). A *stateless reader* (human or agent)
> must be able to derive correct output from this file plus the cascade it links (§9). Nothing
> architectural is left implicit.

---

## 0. What this is (Self-describing)

A non-commercial, fan-made, in-browser digital port of **StarCraft: The Board Game** (Fantasy Flight
Games, 2007) together with its **Brood War** expansion. Two to six factions wage war across a galaxy
of planets for conquest points, special objectives, or elimination.

Two play modes, chosen at game creation:

- **`base`** — the core box only (6 factions, core units/cards/orders).
- **`base+bw`** — core box plus the Brood War expansion (new units, Leadership cards, Defend orders,
  modules, installations, strategic/large planets, optional rules, game modes, scenarios).

The port is a **pure-function TypeScript engine** (`src/engine`) plus a **React + Vite UI**
(`src/ui`). The engine is headless-first: every rule is exercised by deterministic simulations
(`sim/`) before any pixel is drawn. Inspiration and architectural precedent: the local `meq` port and
the public `star-wars-rebellion` project (asymmetric board-game engine + thin UI).

This document is the **root**. It fixes purpose, scope, the domain model at a glance, the seven GS
property commitments, and the milestone contract. Every deeper decision is delegated to a cascade
document (§9). If a deeper document contradicts this one, **this one wins** until it is amended.

### Non-goals (Bounded — see also §8)
- No online multiplayer in M0–M3 (hot-seat / AI only; networking deferred).
- No reproduction of FFG-copyrighted prose or art in this repository (§1).
- No handcrafted "campaign" beyond the expansion's own scenario mode.

---

## 1. Intellectual-property boundary (Defended)

StarCraft, its board game, and their text/art are © Blizzard Entertainment and Fantasy Flight Games.
FFG has an informal policy tolerating **non-commercial** fan tools; the reference projects and their
VASSAL modules operate under it. This project follows the identical model:

| Class of content | Where it lives | Committed to git? |
|---|---|---|
| **Engine code, UI code, schemas** (original work) | `src/`, `docs/`, `sim/` | ✅ yes |
| **Game *mechanics*** (rules as behavior — not copyrightable) | encoded in engine + `src/data` | ✅ yes |
| **Numeric stat data** (unit values, costs, deck compositions) | `src/data`, tagged with `provenance` | ✅ structure; values user-verified |
| **Verbatim card / rulebook prose, flavor text** | never stored as prose | ⚠️ paraphrase only |
| **VASSAL-derived art** (board, cards, tokens, figures) | `vmod_extracted/`, `public/dev-assets/` | ❌ never — gitignored |
| **Rulebook PDFs** | `docs/manuals/` | ❌ never — gitignored |

**Hard rules for any contributor or agent:**
1. Never commit files under `vmod_extracted/`, `public/dev-assets/`, `*.vmod`, `*.pdf`.
2. The engine and UI must run **without any FFG asset present** (text-mode / placeholder shapes). Art
   is a local enhancement loaded through the asset manifest (§7), never a hard dependency.
3. Data files ship **structure, ids, numeric values, and effect keys** (mechanics). Human-readable
   `name`/`text` fields are paraphrase or blank; verbatim strings are never committed.

---

## 2. Domain model at a glance (Self-describing)

Full model in [`docs/spec/core-model.md`](spec/core-model.md); this is the orientation sketch.

- **Factions:** up to six, each keyed to a leader and race. Races: `terran`, `protoss`, `zerg`; two
  factions per race. Factions are **not** allied by race.
- **Board (galaxy):** a graph of **planets**; each planet has **areas** (mineral / gas / conquest).
  Planets are connected by **navigation routes** (normal or z-axis). Adjacency = shared route.
- **Round = three phases:** **Planning** (players stack face-down orders) → **Execution** (orders
  revealed top-down and resolved) → **Regrouping** (destruction checks, resource/worker/conquest
  bookkeeping, victory checks, event cards, pass first player).
- **Orders:** `build`, `mobilize`, `research` (each with a special/gold variant); Brood War adds the
  `defend` order resolved during Planning.
- **Economy:** areas yield **minerals/gas** via **workers** placed on **resource cards** (capacity-
  limited, force-mineable to depletion). Resources buy units, transports, workers, bases, buildings,
  modules, technologies.
- **Combat:** triggered by a mobilize into an enemy area. Attacker pairs units into **skirmishes**;
  leftover units **support**; each side plays face-down **combat cards** (attack/health, keywords);
  ground/flying targeting, splash damage, retreats.
- **Victory:** first to 15 conquest points (normal), a fulfilled special objective, elimination, or
  the "end draws near" event clock. Team and Galactic-Conquest variants alter thresholds.

---

## 3. Architecture & boundaries (Composable)

```
src/
  engine/     pure, deterministic, no I/O, no DOM, no randomness except via injected RNG
  data/       immutable catalog: units, factions, buildings, modules, decks (with provenance)
  ai/         decision agents implementing a single AgentApi contract against engine views
  assets/     asset manifest: maps every visual resource to an id + expected slot/size
  ui/         React + Vite; imports engine + ai; never imported BY the engine
sim/          headless game runners, seedable, deterministic
docs/spec/    the GS cascade
```

**Interface contracts (Auditable — every boundary is written, not assumed):**
- The engine exposes pure functions `State → Action → State` plus read-only **views**. It never
  mutates input; it returns new state (structural clone). See [`spec/core-model.md`](spec/core-model.md).
- **AI** consumes only engine views + `legalActions(state, seat)` and returns one legal action. It has
  no privileged access to hidden information beyond what the seat may legally see (§AI hidden info).
- **UI** renders state + dispatches actions; all rules live in the engine. Removing the UI must not
  change any game outcome — proven by `sim/`.
- **Assets** are addressed by stable ids from `src/assets/manifest.ts`. Missing art ⇒ placeholder.

---

## 4. Determinism & RNG (Verifiable)

All randomness flows through a single seedable PRNG (`src/engine/rng.ts`). Given the same seed, seat
agents, and mode, a full simulation is **bit-reproducible**. Hidden information (face-down orders,
opponents' hands, unrevealed event cards) is modeled explicitly as per-seat visibility, never by
"the UI just doesn't draw it."

---

## 5. Fidelity commitment (Defended)

Fidelity to the printed rules is **paramount**; balance is not a goal. Where the rulebooks and the
expansion conflict, **Brood War supersedes the core** (per the expansion's own "Rules Changes").
Every rule is encoded with a citation back to the relevant cascade section, which in turn cites the
manual by topic (not verbatim). The **only** intentional additions beyond the printed game are the
per-faction / per-leader **AI agents**; they play strictly by the same legal-action surface a human
would use — they receive no hidden information and no illegal moves.

---

## 6. The seven properties, concretely (Executable)

| Property | How this repo satisfies it |
|---|---|
| Self-describing | This root + `docs/spec/*` derive the whole system with no tribal knowledge. |
| Bounded | Cascade is split by subsystem; each doc is read in isolation for its task. |
| Composable | Engine subsystems (setup, planning, execution, orders, combat, regroup) are independent modules with written contracts. |
| Verifiable | `sim/` + invariant checks (`src/engine/invariants.ts`) test behavior, not compilation. |
| Auditable | Every non-obvious decision carries a rationale in its cascade doc; provenance tags on all data. |
| Defended | IP boundary (§1) and irreversible-op gates live in the spec, not inferred at runtime. |
| Executable | The spec drives code + data + AI; the same model is the standard for the sim harness. |

---

## 7. Assets pipeline — source-agnostic (Bounded — full detail in [`spec/assets.md`](spec/assets.md))

The game is fully playable in **placeholder mode** (labelled shapes) with zero art. Art may come from
**either** a VASSAL module **or** a Tabletop Simulator mod — the owner chooses whichever is easiest to
obtain. The manifest addresses resources by stable ids, so the source never touches engine or rules:

- **VASSAL (`.vmod`)**: a zip of **individual** images. Extract into gitignored `vmod_extracted/`,
  inventory the images + native pixel sizes, map to manifest ids.
- **Tabletop Simulator**: a `.json` save/Workshop mod referencing **atlas spritesheets** via **URLs**
  (Steam Cloud/imgur), plus loose token/model images. Pipeline: parse the JSON, download referenced
  images into gitignored `tts_extracted/`, **slice** each card/deck sheet by its declared grid
  (rows×cols from the JSON) into per-card images, then map to manifest ids.

Common tail for both sources:
1. Land raw art in a gitignored staging dir (`vmod_extracted/` or `tts_extracted/`).
2. Run the (to-be-added) inventory/slice script to produce per-resource images + sizes.
3. Map each image to a manifest id (`src/assets/manifest.ts`) with its target render slot/size.
4. Drop mapped files into gitignored `public/dev-assets/`; the UI resolves ids → files at runtime.

UI-image mounting is explicitly the **last** milestone and may be iterated repeatedly; the manifest
exists now so the slots are known and stable ahead of time, independent of art source.

---

## 8. Milestone contract (Verifiable)

| ID | Goal | Done when |
|----|------|-----------|
| **M0** | Foundation | Spec cascade written; scaffold compiles; catalog data + asset manifest present; a headless "smoke" game runs a full round with random agents in `base` mode. |
| **M1** | Full base loop | Setup, all three phases, all three orders, full combat, regroup, all victory paths faithful for `base`; invariants pass; multi-game sim stable. |
| **M2** | Brood War | `base+bw` mode: new units/decks/buildings/modules, Leadership cards, Defend order, installations, strategic/large planets, optional rules, game modes, scenarios. |
| **M3** | AI depth | Per-faction/leader heuristic agents beat the random baseline; scenario AI; balance telemetry from sims. |
| **M4** | UI | React UI over the engine; then VASSAL art mounted via the manifest (§7). |

---

## 9. Cascade (Composable index)

| Doc | Owns |
|-----|------|
| [`spec/core-model.md`](spec/core-model.md) | Entities, state shape, ids, visibility, engine surface. |
| [`spec/economy.md`](spec/economy.md) | Resources, workers, force mining, costs, resource cards. |
| [`spec/orders.md`](spec/orders.md) | Planning/Execution, order stack, build/mobilize/research (+special), defend. |
| [`spec/combat.md`](spec/combat.md) | Skirmishes, support, combat cards, keywords, ground/flying, splash, retreat. |
| [`spec/factions.md`](spec/factions.md) | Six factions, unit rosters, buildings, modules, special objectives. |
| [`spec/brood-war.md`](spec/brood-war.md) | Everything the expansion adds or supersedes. |
| [`spec/ai.md`](spec/ai.md) | AgentApi contract, hidden-info discipline, per-faction/leader strategy. |
| [`spec/assets.md`](spec/assets.md) | Asset manifest schema and the VASSAL mounting pipeline. |
| [`spec/milestones.md`](spec/milestones.md) | Detailed acceptance criteria and current status per milestone. |
