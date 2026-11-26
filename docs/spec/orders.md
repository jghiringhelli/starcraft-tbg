# Orders & phases — `spec/orders.md`

> **Schema:** `gs-orders-v1` · **Parent:** [`../../SPEC.md`](../../SPEC.md) · **Status:** draft M0
> Owns Planning, Execution, the order stack, the three orders (+special), Defend (BW), and Regroup.

## 0. Planning phase

- Four cycles; clockwise from the first player; each seat places exactly **4** orders total.
- Legality: a seat may place an order on a planet where it has a base/unit, **or** on a planet
  adjacent to one where it does. Orders are placed **face-down**, forming per-planet **order stacks**
  (last placed = top = executed first). Ownership + stack position are public; identity is hidden.
  The UI enforces it per viewer: other seats' tokens render face down (owner colour/back only, kind
  and gold/Star hidden — the VASSAL module has one back per faction), and the log shows them
  `publicMsg` ("place an order (face down) on X") instead of the kind. The AI already scores only
  the public owner of a stack top (`leader.ts`).
- **Special (gold) orders:** base game — limited to the seat's count of R&D modules. Brood War — any
  number may be placed; execution is gated by the Special Order Pool / strategic areas instead.

## 1. Execution phase

- Clockwise from first player. On its turn a seat reveals the **top** order of one of its stacks and
  either **resolves** it or takes the **Event-card option** (draw one event instead). An **obstructed**
  seat (no visible top order) draws an event. A seat that has executed all 4 is skipped.
- Implementation (`engine/game.ts::runExecutionSteps`): turns start at `firstPlayer` and go round
  `turnOrder`; with several visible orders the seat chooses (`option` context `execute-order`); after
  the reveal it is asked `event-card-option:<kind|star>:<planet>` (execute / draw an Event card); an
  obstructed seat draws an Event card and play passes on. Covered by the "Execution:" unit tests.

## 2. The three orders

**Build** (needs base on planet for units; unit or base for upgrades; unit for a new base), in order:
workers/transports/units (up to unit build limit) → one building and/or one module → one new base.
Unit types gated by owned buildings; area unit limits enforced (attacker may exceed by 2 only when
starting a battle). Special build: +1 build limit and a 1-resource discount on one purchase.

**Mobilize** (move units among the active planet's areas and/or transport in from adjacent planets via
a friendly transport on the route; may enter at most **one** enemy area → starts a battle). All movers
end on the active planet. Special mobilize: draw 2 extra combat cards and +1 attack in each skirmish.
Units may come from any number of areas (active planet + transport-linked planets); the attack cap is
unit limit +2 (+3 with Pneumatized Carapace). Interactive seats pick every move one at a time
(`mobilizeMove` choice: unit/"all from area" → destination, then Done); AI seats use a greedy default.
Hooks: Maelstrom (holder may return it when the order is revealed to bar entry into areas with his
Dark Archons), Recall (after moving, the mover may bring one unit from any planet to an area of the
active planet with his Arbiter; into the battle area it joins the attack), Limited Orbital Defense /
Offensive module (see `spec/factions.md` §3).

**Research** (needs base on planet): draw 1 event (required) → draw 3 combat cards (optional) →
purchase one technology (take all copies, pay once; added to combat deck) → reshuffle combat deck if
purchased. Special research: either draw an extra event, or keep one tech copy in hand.

## 3. Defend order (Brood War)

Circular token resolved **during Planning**, not stacked: place in a friendly area, immediately
move/transport units there as a mobilize, drop a **guard token**, return the order. One per Planning
phase. The guard token may be discarded at battle start for **+2 health** per skirmish (does not stack
with other health bonuses).

## 4. Regrouping phase (10 ordered steps)

1. Destroy enemy bases sharing an area with enemy units; then destroy transports with no adjacent
   friendly base. 2. Lose resource cards (no base on planet, or enemy in the area) — workers on them
   die. 3. Gain resource cards for friendly (and, if sole base on planet, empty) areas. 4. Retrieve
   workers. 5. Gain conquest points for controlled CP areas. 6. Normal-victory check. 7. Special-
   victory check (Stage III gate). 8. Play event cards (one each, clockwise; "The End Draws Near"
   forced). 9. Discard to hand limit. 10. Pass first player.

## 5. Engine contract

`legalPlanningActions`, `placeOrder`, `placeDefend` (BW); `revealTopOrder`, `takeEventInstead`,
`resolveOrder`; `runRegroup`. M0 implements a compressed happy-path (`src/engine/game.ts`); every
divergence from the above is flagged `M1:`/`M2:` at its call site.

## 6. Implementation status (faithful engine)

- Build/Mobilize/Research are fully interactive (`buildUnit`/`buildUpgrade`/`buildBase`, `mobilizeMove`).
- **Voluntary destruction** (p.22: "During the active player's turn, except during a battle, he may
  voluntarily destroy his own units, bases, and transports"): offered as a 'destroy' option inside the
  Build and Mobilize loops ('voluntary-destroy' ask). AI never destroys voluntarily.
- **Defend (BW)**: the player chooses the friendly area for the guard token and may first move units
  into it as if Mobilizing (all moves end in that area, no enemy area entered). Fortified Position
  lets the player choose the area. Subtle Influence counts Defend tokens toward the one-order limit.
- **Strategic areas (BW)**: placing an order on a strategic-area planet asks whether to place it as a
  special order (default yes; declinable).
- **Event cards**: every event in `eventCards.ts` has an implemented effect; "you may" clauses are asks.
