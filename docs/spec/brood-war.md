# Brood War expansion — `spec/brood-war.md`

> **Schema:** `gs-bw-v1` · **Parent:** [`../../SPEC.md`](../../SPEC.md) · **Status:** draft M0
> Owns everything `base+bw` adds or supersedes. Where this conflicts with the core, **BW wins**.

## 0. Mode gate

`mode: 'base+bw'` activates every item below; `mode: 'base'` ignores all of it. Content is tagged
`expansion: 'bw'` in `src/data` and filtered by `unitsFor(mode)` / catalog consumers.

## 1. New units

Terran: Medic (assist), Valkyrie (anti-air flyer). Protoss: Dark Templar (cloaking), Dark Archon
(mind control), Corsair (anti-air flyer). Zerg: Lurker (cloaking, ground), Devourer (anti-air flyer),
Infested Terran (sacrifice + collateral, built from an Infested Command Center). In `src/data/units.ts`.

## 2. New keywords

`collateral-damage` (surviving front-line unit may destroy an enemy base/installation/all workers in
the area), sheet-level `cloaking`, `mind-control` (steal the opposing front-line figure; ≤2 per
Protoss faction; heroes immune; stolen unit uses its original owner's deck), `recharge` (return a
discarded card to hand, usually once per action phase), `sacrifice` (front-line auto-destroyed if able
to attack). Detailed in [`combat.md`](combat.md) §4.

## 3. New board features

Specific unit-limit areas (ground-only / flying-only), **strategic areas** (gold hexagon: all orders
on the planet act as special/free), the **large planet** ("Moria", all areas mutually adjacent).
Modeled by `AreaState.limitType`, `AreaState.strategic`, `PlanetState.large`.

## 4. Orders & modules

**Defend** order (Planning-time, guard token, +2 defensive health) — [`orders.md`](orders.md) §3.
**Special Order Pool**: any number of gold orders may be placed; execution gated by pool size (modules
+ strategic areas). New modules Defensive/Assist/Offensive in `src/data/modules.ts` (rulebook gas
costs).

## 5. Leadership cards

Mode-gated (`base+bw` only). Catalog: `src/data/decks/leadershipCards.ts` — the 42 real cards
(7 per faction: 3 Stage I, 2 Stage II, 2 Stage III), verbatim printed text, provenance
`owner-verified` (VASSAL module card scans). Ids are `leadership-<faction>-<slug>`; `effect` is the
slug. Rules: sc_bw_rules.pdf.txt "Leadership Cards", "Hero Tokens", "Special Victory".

**Selection.** Stage I is chosen at setup (`newGame`/`finalizeGalaxySetup` `leadershipCard` hook;
the card sets starting units, transports and workers — `src/engine/leadershipSetup.ts`). Stage II /
III are chosen in the Regrouping Phase "Choose Leadership cards" step (after Retrieve workers,
before conquest points) as an in-generator `option` choice (`context: 'leadership-card'`), so every
human seat (local or remote) answers it through `ExecutionDecisionPanel`. Holders of the Event
"Subtle Planning" are first asked `subtle-planning` (discard?) and then pick after every other
player's pick is revealed. Chosen cards accumulate in `FactionState.leadership.inPlay`.

**Traits.** *Special Victory* (Stage I) enables that faction's objective, checked during Stage III
Regrouping Phases (`victory.ts`; Predestined additionally gates Aldaris's 20-CP / "The End Draws
Near" rules). *Hero* (Stage II): the hero is a normal figure with `Occupant.isHero`, placed "in any
friendly area" (unit limits / limit types obeyed; a friendly figure of that type may be destroyed if
none is free; no legal area → no hero). Heroes are immune to splash damage, Mind Control and
Technology abilities that destroy units (Nuke, Leg Enhancements, Spawn Broodling, Feedback...).

**Card status** (all 42 implemented with choice points for every "you may"/target):

| Faction | Stage I | Stage II | Stage III |
|---|---|---|---|
| Aldaris | Predestined (SV), Conclave Fleet (units stored on the card), Riches of Aiur | Fenix (hero Dragoon, HT cards, +2 health), Khala Devotee (end-of-planning stack swap) | Destiny (skip victory checks), The Will of the Conclave (2 orders per turn, max 8) |
| Tassadar | Domination (SV), Orbital Platform (+2 permanent minerals), Warp Gate (token + regroup move) | Gantrithor (hero Carrier, death strike), Zeratul (hero Dark Templar) | Return to Aiur (8 transports, immune next round), Ultimate Sacrifice |
| Overmind | The Swarm (SV), Endless Hunger (+1/+1 permanent), The Overmind (token, +1 CP/round) | Torrasque (hero Ultralisk, regroup return), Cerebrate Doggath (token, free first order) | Teeming Spawn, The Swarm Flies (destroy transports) |
| Mengsk | Terran Dominion (SV), Emperor Arcturus I (planet tokens + first player), The Sons of Korhal (star order) | The Norad II (hero Battlecruiser + tech search), Tactical Mastery (2 special conquest tokens) | Scorched Earth Policy, Terran Civilization (special Build next round) |
| Raynor | Raynor's Raiders (SV), Covert Operations (Ghosts on the card), Storage Facilities (resource tokens) | Jim Raynor (hero Vulture), Make Do with Little (R&D doubles, free worker/transport) | Psi-Disruptor (forced retreat), To the Bitter End (−2 CP per opponent) |
| Kerrigan | A New Power Rising (SV), Forward Planning (2 bases), Glimpse the Future (z-axis + transports) | Sarah Kerrigan (hero Infested Terran, major values, Psionic Storm/Cloaking), Hasten the End | Deathblow (special Mobilize next round), Subtle Influence (1-order limit on a planet) |

**State.** `FactionState.leadership` { chosenStage, inPlay, chosen, cardUnits (units on Conclave
Fleet / Covert Operations), willOfConclaveRound, terranCivilizationRound, deathblowRound,
transportImmuneRound, planning (Cerebrate free order / Will extra placement bookkeeping) };
`AreaState.specialConquest` (Tactical Mastery tokens); `PlacedOrder.star` (Sons of Korhal);
`GameState.skipVictoryChecksRound` (Destiny), `GameState.subtleInfluence`. Installation tokens
(Overmind / Cerebrate / Warp Gate) use `AreaState.installation`. Planning-phase effects are legal
`PlanningAction`s (`star: true` placements, `{type:'skip'}` for optional extra orders).

**Disclosed gaps.** (1) Starting units are auto-placed in the base planet's areas (pre-existing,
not Leadership-specific). (2) Conclave Fleet /
Covert Operations storage is offered for Build-order units only. (3) Gantrithor's death strike fires
for combat, Ultimate Sacrifice and Psi-Disruptor destruction only. (4) A Defend order is not counted
as an order token for Subtle Influence. (5) Psi-Disruptor retreats use routes carrying the
retreating player's transport (normal retreat rules).

## 6. Installations

`Infested Command Center` (enables Infested Terran builds without a base), `Warp Gate`, `Overmind`,
`Cerebrate`. Placed in areas like bases (≤1 base/installation per area), destroyed like bases, provide
no resources; area with only an installation is controlled by its owner. `AreaState.installation`.

## 7. Optional rules & game modes

Optional: Randomized Factions, Disposable Special Orders, More Starting Planet Tokens, Larger Galaxy,
No Leadership Cards. Game modes (mutually exclusive, not combinable with optionals): Survival (CP → a
resource token; base loss = removal + elimination) and **Scenario** (story setups with bespoke
victory/rules/items — `scenario item tokens`). These are M2 flags on `newGame`; encoded as a `Ruleset`
options object so each toggle is auditable, not implicit.

## 8. Deck revisions

BW swaps specific core combat/technology cards out and in (net 18→20 combat cards per faction). The
swap list is data in `src/data/decks` (M1/M2), tagged with provenance; the engine applies it only in
`base+bw`.
