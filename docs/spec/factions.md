# Factions — `spec/factions.md`

> **Schema:** `gs-factions-v1` · **Parent:** [`../../SPEC.md`](../../SPEC.md) · **Status:** draft M0
> Owns the six factions, unit rosters, building trees, modules, and special objectives.

## 0. The six factions

| Id | Leader | Race | Color | Hand limit | Start building |
|----|--------|------|-------|-----------|----------------|
| `raynor` | Jim Raynor | Terran | blue | 8 | Barracks I |
| `mengsk` | Arcturus Mengsk | Terran | red | 8 | Barracks I |
| `tassadar` | Tassadar | Protoss | yellow | 6 | Gateway I |
| `aldaris` | Aldaris | Protoss | orange | 6 | Gateway I |
| `kerrigan` | Queen of Blades | Zerg | purple | 6 | Hatchery I |
| `overmind` | The Overmind | Zerg | green | 6 | Spawning Pool I |

Same-race factions are NOT allied. Terran start with unit build limit 2 and draw 8 opening cards;
others draw 6.

## 1. Unit rosters

Canonical roster + structural attributes (movement, targeting, assist, keywords) in `src/data/units.ts`
(tagged `rulebook`). Numeric support/cost are transcribed from the **Brood War Faction Sheet scans**
(VASSAL module; identical for both factions of a race; "assist"/"sacrifice" in the support slot = 0).
No core-game sheet scan exists, so `base` mode reuses those values (flagged in `meta.notes`). Units in
the sheet's "Technology Required Units" box (Guardian, Devourer, Lurker, Infested Terran, Archon,
Dark Archon) are `techRequired`: never unlocked by a building, only built via their Technology card
(or, Infested Terran, at an own Infested Command Center). Rosters cover base + Brood War;
`unitsFor(mode)` filters by expansion.

### Racial abilities (printed on every Faction Sheet; both modes)

- **Terran — Versatility:** hand limit 8. **Liftoff:** when executing a Mobilize order with a base on
  the active planet, you may move it to any friendly area there (no base/installation in it). Offered
  once per Mobilize, before moving units or after movement and battles (`liftoffStep`).
- **Protoss — Shields:** draw 2 additional Combat cards in the Draw Combat Cards step of each battle
  in which you are the defender.
- **Zerg — Creep:** unit build limit = 2 × distinct building types. **Healing:** draw 1 Combat card
  at the end of each battle you participate in.

## 2. Building trees

Explicit token catalog in `src/data/buildings.ts` (token front = unlocked units, back = cost), each
with `editions`. Terran: Barracks I–III / Factory I–III / Starport I–III. Protoss: Gateway I–III /
Robotics I (core) or I–II (BW) / Stargate I–III. Zerg: Spawning Pool I–III / Queen's Nest I–II /
Spire I–II. Level I of Barracks/Gateway/Spawning Pool is pre-printed on the sheet. Brood War replaces
the core Barracks II–III, Starport I–III, Gateway II–III and Robotics I tokens (BW: Medic at Barracks
II, Valkyrie at Starport II, Dark Templar at Gateway III, Corsair at Robotics I, Reaver moves to
Robotics II); `buildingCandidates(f, mode)` only offers the current mode's tokens. Core-only token
costs are not scanned and reuse the BW cost of the same level (`placeholder`). Zerg unit build limit
= 2 × distinct building types (no supply module).

## 3. Modules

Costs are printed on the token backs (owner-verified from the VASSAL module art): Supply 1 mineral,
R&D 2 minerals, Air Support 3 minerals (every race). Token counts limit purchases: Terran/Protoss 3
Supply, 3 R&D, 1 Air Support; Zerg 3 R&D, 1 Air Support (no Supply). Brood War modules (only in
`base+bw`, 1 token each) cost gas — Defensive Z2/T2/P1, Assist Z2/T1/P2, Offensive Z1/T2/P2.

Base: Supply (+1 build limit; not Zerg), R&D (+1 special order), Air Support (detector for your units
in your base areas, +1 attack vs a flying front-line unit in battles at your base area, **Limited
Orbital Defense**: opponents may not *transport* units from another planet directly into an area with
one of your bases — units already on the planet may still move in). Brood War: Defensive (after
match-ups, the defender may switch two non-assist units between skirmishes; a unit may only enter the
front line if the opposing front-line unit can target it — an `askAbility` choice), Assist (one assist
unit in an area — or among the attackers — does not count toward the unit limit; applies to
Mobilize and Build placement), Offensive (transport into an Air-Support-protected base area anyway;
every transport used for it is destroyed). See `src/data/modules.ts` and `src/engine/game.ts`
(`hasModuleKind`, `orbitalDefenseBlocks`, `unitLimitCount`, `resolveMobilize`).

## 4. Special victory objectives

Each faction has one paraphrased objective effect key (`<id>-objective`) resolved in
`src/engine/victory.ts`, gated to Stage III (except Aldaris). **Aldaris** is special: it raises every
rival's normal-victory threshold 15→20 (encoded in `normalThreshold`) and auto-wins the endgame.
Objective *details* (e.g. Overmind = bases on three planets) are encoded in M1 with the Event deck +
Stage tracking. Verbatim objective prose is never stored.
