# Economy — `spec/economy.md`

> **Schema:** `gs-economy-v1` · **Parentः** [`../../SPEC.md`](../../SPEC.md) · **Status:** draft M0
> Owns resources, workers, resource cards, force mining, and cost payment.

## 0. Model (Self-describing)

- Each mineral/gas **area** a faction controls grants a **resource card** with a printed **capacity**
  (max workers assignable). Two **permanent resources** are printed on each faction sheet: never lost,
  never force-mineable.
- To pay a cost, a faction moves **workers** from its pool onto resource cards; each worker on a card
  yields one resource of that card's type. Workers stay until the Regrouping "retrieve workers" step.
- A faction is limited by BOTH total resource capacity AND worker count.

## 1. Force mining & depletion

- Assigning one worker **beyond** a card's capacity yields one extra resource but flips the card to
  **partially depleted** (place a depletion token on the area).
- A second force-mine removes the card from play (area **depleted**, barren for the rest of the game);
  its workers move to the unavailable-workers area.
- Up to two extra resources total per card over the game. Permanent resources cannot be force-mined.

## 2. Costs (Auditable data)

Unit/worker/transport costs = faction sheet; base/building/module costs = token backs; technology
costs = card. All live in `src/data` with `provenance`: unit costs from the BW Faction Sheet scans,
building costs from the building token backs (`src/data/buildings.ts`). Remaining `placeholder`:
core-only building token costs (no scan; reuse the BW cost of the same level).

- Worker, transport: 1 mineral (sheet banner).
- Base: 2 minerals (token back).
- Building: per token back (e.g. Factory I 2m, Spire I 2m, Queen's Nest I 1g, most upgrades 1m+1g); module: per-kind (BW gas costs are rulebook-stated in
  `src/data/modules.ts`).

## 3. Brood War additions

- **Resource tokens** (mineral/gas stockpile): gained from Event/Leadership cards; each discarded to
  reduce one paid cost by one of its type.
- **Strategic areas** make every order on that planet count as a special (gold) order for free.

## 4. Engine contract

`availableResources(state, seat)`, `pay(state, seat, {minerals, gas}, assignments)` — the latter takes
explicit worker→card assignments so force-mine decisions are auditable `Action`s, never inferred.
(M0 uses a simplified aggregate pool — see `src/engine/game.ts` `availableResources/spend`, flagged
`M1:`.)
