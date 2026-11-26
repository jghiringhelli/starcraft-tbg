# Core model — `spec/core-model.md`

> **Schema:** `gs-core-v1` · **Parent:** [`../../SPEC.md`](../../SPEC.md) §2–4 · **Status:** draft M0
> Owns entities, state shape, ids, per-seat visibility, and the engine's public surface.

## 0. Vocabulary (Self-describing)

- **Faction / seat:** a player side. `FactionId` ∈ `raynor | mengsk | tassadar | aldaris | kerrigan | overmind`.
  `race(faction)` ∈ `terran | protoss | zerg`. Same-race factions are **not** allied.
- **Planet:** a board tile with **areas**. **Area:** yields minerals, gas, or conquest points, and has
  a **unit limit** (Brood War adds ground-only / flying-only area limits and strategic/large planets).
- **Navigation route:** an edge between two planets (normal or z-axis). Two planets are **adjacent**
  iff a route connects them. A **transport** sits on a route and bridges movement across it.
  Each planet tile has a fixed number of **navigation-route slots** (2–4, `PlanetSpec.routeSlots`,
  transcribed from the tiles); a planet can never hold more route ends than slots. Normal routes
  are a finite pool (15 base, 20 with Brood War). A z-axis route needs a free slot on two distinct
  planets, otherwise it returns to the box (rulebook p.9 step 5). See `engine/routeSlots.ts`.
- **Galaxy geometry (rulebook p.8):** slots sit at the tiles' cardinal points (`PlanetSpec.slotSides`,
  transcribed from the tile art with the name banner at the bottom = orientation 0) and normal routes
  have a fixed length, so placed tiles form a square grid (`GameState.galaxyLayout`: cell + rotation
  per planet, `engine/galaxyGeometry.ts`). A player's placement decision is exactly **which planet,
  which empty cell next to the galaxy, which orientation**; it is legal iff at least one of its slots
  faces a placed tile's slot. Every facing slot pair then **must** get a normal route (Forced
  Navigation Route Placement) — routes are never chosen. The network action is
  `{t:'place', planet, at:{x,y,rot}, base, baseArea?}`; the AI picks among the same legal
  placements. No guard is needed: 20,000 simulated galaxies (2–6 players, both modes) never reached
  a placement with no legal spot and used at most 14 normal routes; the invariant check asserts the
  normal routes equal the forced set of the layout.
- **Unit:** a plastic figure of a faction, `ground` or `flying`, with `support` value and targeting
  capability (`canTargetGround`, `canTargetFlying`).
- **Base:** an industrial token in an area; ≤1 per planet per faction. **Building/Module:** upgrades on
  the faction sheet applying to all that faction's bases.
- **Worker:** placed on a **resource card** to harvest one mineral/gas. **Resource card:** one per
  resource area; has a capacity (max workers) and depletion state.
- **Order:** `build | mobilize | research` (each standard/silver or special/gold); BW adds `defend`.
- **Conquest point (CP):** victory currency. **Event deck:** the game clock (Stage I/II/III).

## 1. State shape (single source of truth)

The engine state is one plain, JSON-serializable object; the catalog (immutable data) is separate.

```
GameState
  mode: 'base' | 'base+bw'
  seed / rngState                    // see §4 of root: all randomness via rng.ts
  round: number
  phase: 'planning' | 'execution' | 'regrouping'
  firstPlayer: FactionId
  turnOrder: FactionId[]             // clockwise seating
  activeSeat: FactionId              // whose decision the engine currently awaits
  factions: Record<FactionId, FactionState>
  board:
    planets: Record<PlanetId, PlanetState>       // areas, unit limits, CP, depletion
    routes:  RouteState[]                          // endpoints, kind, transports[]
  decks:
    event: { drawPile: EventCardId[]; stageMarkers }   // ordered I→II→III, never reshuffled
  pendingChoice?: Choice              // when a rule needs a seat decision mid-resolution
  log: LogEntry[]                     // append-only, Auditable
  winner?: FactionId | FactionId[]

FactionState
  race; leader
  combatDeck / combatDiscard / hand           // per-seat hidden
  technologyDeck                               // purchasable pool
  workerPool / unavailableWorkers
  resourceCards: Record<AreaId, ResourceCardState>   // owned + worker assignments
  permanentResources: [ResourceCardState, ResourceCardState]
  factionSheet: { buildings; modules; unitBuildLimit; handLimit }
  orderTokens: { standardAvail; specialAvail; specialPool }
  eventCardsHeld: EventCardId[]        // drawn face-down this round, read in regroup
  conquest: number
  leadership?: { chosen; inPlay }      // base+bw only
  eliminated: boolean
```

Board figures (units/bases) live under areas: `PlanetState.areas[AreaId].occupants: { faction, unitType, isHero?, mindControlledBy? }[]` and `.base?: FactionId`, `.installation?` (BW).

## 2. Ids (stable, derived)

`FactionId`, `PlanetId`, `AreaId = "${PlanetId}:${slot}"`, `RouteId`, `UnitType` (e.g. `marine`,
`zergling`, `zealot`, `lurker`), `CardId = "${faction}.combat.${n}"` / `.tech.`, `EventCardId`,
`BuildingId`, `ModuleId`, `OrderId`. Asset ids (`spec/assets.md`) are derived 1:1 from these.

## 3. Visibility model (Verifiable — hidden info is explicit)

Each seat gets a **view** computed by `viewFor(state, seat)`:
- Own hand, own face-down orders' identity, own drawn event cards: **visible to owner only**.
- Others' order **stacks**: only ownership + stacking order is public (identity hidden until executed).
- Others' hands / decks / drawn event cards: **counts only**.
- Board figures, bases, CP totals, resource-card ownership, depletion: **public**.

AI and UI consume **views**, never raw `GameState`. This is the anti-cheat contract for §AI.

## 4. Engine surface (Composable, pure)

All exported functions are pure `(...) => GameState` (or a view) — no mutation, no I/O, structural
clone in, clone out. Grouped by module (mirrors `docs/spec/*`):

```
setup:      newGame(mode, seats, seed) -> GameState
planning:   placeOrder(s, seat, order, target) ; placeDefend(s, seat, area, moves) [bw]
execution:  revealTopOrder(s, seat) ; takeEventInstead(s, seat) ; resolveOrder(s, choice)
orders:     build*/mobilize*/research* sub-resolvers (invoked via resolveOrder)
combat:     beginBattle, establishSkirmishes, assignSupport, playCombatCards, resolveSkirmish, resolveSplash, resolveRetreat
regroup:    runRegroup(s)  // the 10 ordered steps
victory:    checkVictory(s) -> Outcome
choices:    resolvePendingChoice(s, choice)   // generic branch resolver
views:      viewFor(s, seat) ; legalActions(s, seat) -> Action[]
```

`legalActions` is the **only** move source for AI/UI; the engine rejects anything not in that set.

## 5. Round loop (authoritative sequence)

1. **Planning** — seats place 4 orders each (clockwise, 4 cycles), face-down onto planet order
   stacks; legality per [`orders.md`](orders.md). BW `defend` resolves immediately when placed.
2. **Execution** — clockwise; each seat reveals the top of one of its stacks and either resolves it
   or takes an event card; obstructed seats draw an event; finished seats are skipped.
3. **Regrouping** — the 10 ordered steps (destroy bases/transports, lose/gain resource cards,
   retrieve workers, gain CP, normal-victory check, special-victory check, play event cards,
   discard to hand limit, pass first player). Detail in [`orders.md`](orders.md) §Regroup.

## 6. Rationale notes (Auditable)

- **Why one serializable state + external catalog:** enables bit-reproducible sims, trivial cloning,
  and per-seat views without deep-copying immutable rule data.
- **Why `pendingChoice`:** several rules interrupt resolution for a seat decision (supporting-unit
  assignment, retreat target, splash target, force-mine choice). Modeling them as explicit engine
  states keeps every function pure and every decision an auditable `Action`.
- **Why views over raw state for AI:** guarantees the fidelity promise in root §5 — agents cannot see
  what a human could not.

## Setup & victory status

- Starting units: each unit's area on the base planet is a player choice ('setup-unit-area',
  `beginLeadershipSetup`), obeying unit limits; AI keeps the automatic placement.
- Base-planet choice is part of interactive galaxy setup (`galaxySetup.ts`).
- Victory ties (rules p.17) are broken by `breakTies` in `victory.ts`: resources, then controlled
  areas, then bases, then worker pool (team sums in team play), for normal and end-game victory.
