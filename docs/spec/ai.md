# AI — `spec/ai.md`

> **Schema:** `gs-ai-v1` · **Parent:** [`../../SPEC.md`](../../SPEC.md) §5 · **Status:** draft M0
> Owns the agent contract, the hidden-information discipline, and per-faction/leader strategy.

## 0. The one addition (Defended)

AI agents are the ONLY intentional addition beyond the printed game (root §5). They must play strictly
through the same legal-action surface a human uses. Non-negotiable invariants:

- An agent receives a **per-seat view** (`viewFor(state, seat)`), never raw `GameState`.
- An agent may only return an action in `legalActions(state, seat)`; the engine rejects anything else.
- An agent sees no hidden information a human seat could not (opponents' hands/decks/face-down orders
  and unrevealed events are counts only). This is the anti-cheat contract from [`core-model.md`](core-model.md) §3.

## 1. Contract (`src/ai/types.ts`)

```ts
interface Agent {
  name: string;
  planOrder(view, seat, legal): PlanningAction;   // M0
  // M1 adds, as the engine emits pendingChoice:
  // decide(view, seat, choice): ChoiceResolution;
}
```

Agents are pure w.r.t. their own seeded PRNG (independent of engine rng) so self-play is reproducible
and agent choices never perturb game randomness.

## 2. Baselines (`src/ai/baseline.ts`)

- `randomAgent` — uniform over legal actions. The floor every stronger agent must beat.
- `greedyAgent` — trivial heuristic (build > mobilize > research, prefer home planets). A sanity
  stepping-stone, not a real strategy.

## 3. Per-faction / per-leader strategy (M3 — IMPLEMENTED, `src/ai/leader.ts`)

Each leader gets a weighted order-kind profile (never illegal-action access, per §0):
- **raynor / mengsk (Terran):** tempo + card advantage (8-card hand); Mengsk pressures CP
  (mobilize-weighted toward uncontrolled conquest areas) and pursues its confirmed special
  victory ("control all areas on two different planets" — consolidation bonus toward planets
  already partly held); Raynor favors economy/tech (build+research) and pursues its confirmed
  special victory ("control six resource areas" — mobilize bonus toward minerals/gas areas).
- **tassadar / aldaris (Protoss):** quality units (research-weighted); Aldaris plays the
  attrition/endgame clock (defend+research-weighted — its objective warps rivals' thresholds and
  lets it win via "The End Draws Near", see `engine/victory.ts::checkEndgameVictory`). Tassadar's
  own special-victory mechanic ("Domination") remains unimplemented (see below).
- **kerrigan / overmind (Zerg):** swarm tempo and building-type expansion (build+mobilize-weighted);
  Overmind's rulebook-confirmed special victory ("bases on three different planets",
  `engine/victory.ts::checkSpecialVictory`) gets an explicit bonus pulling Build orders toward
  planets it has presence on but no base yet; Kerrigan pursues her confirmed special victory
  ("control three conquest-point areas" — mobilize bonus toward CP areas, raised from a
  personality-only weight to match the number now mechanically checked).

Five of six factions' special-victory wording is now mechanically confirmed and checked in
`engine/victory.ts::checkSpecialVictory` (with the rulebook's Stage-III gate — special victories
only matter if the top Event-deck card is Stage III), each cross-confirmed by 2+ independent
sources beyond this project's own rulebook extract: Overmind (rulebook itself), Raynor and
Kerrigan (official FFG FAQ/Errata, `docs/manuals/scbw_faq.pdf.txt` — downloaded per this
session's strategy-guide research pass), and Mengsk (strategy guide + independent BGG
community reference). Tassadar's ("Domination") is the sole holdout: available sources
(strategy guide, BGG threads) disagree on its exact mechanic (fixed area count vs. "more areas
than any other player"), so per the no-invention rule it stays unimplemented — M2/M4 TODO if a
verified scan turns up.

Telemetry note: in 60-game leader-vs-leader self-play (`sim/leader-winrates.ts`), 0 games ended
via special victory — all ended via normal (CP) victory. This matches
`docs/manuals/strategy_guide.pdf.txt`'s own observation that most experienced play favors the CP
path over the special-victory path (e.g. its Aldaris/Tassadar chapters: "the likely variant... is
the CP victory"), since factions pursuing CP-adjacent special conditions (conquest-point or
resource areas) accrue conquest points from those same areas along the way. The special-victory
logic itself is verified directly (see `checkSpecialVictory` inline unit checks run this session:
synthetic states confirm Mengsk/Kerrigan/Raynor trigger correctly when their condition is met, and
correctly do NOT trigger when the top Event card isn't Stage III).

Telemetry: `sim/leader-winrates.ts` compares `makeLeaderAgent` vs `makeRandomAgent` win-share
across all 6 factions (a 60-game seeded batch). Aldaris structurally wins more than a uniform
share even under random agents (its threshold-raising + endgame-win rule is a real, faithful
rulebook asymmetry) — per the project's fidelity-over-balance policy this is accepted, not
patched away. Wiring `chooseMobilizeTarget` (below) measurably narrowed that gap (Aldaris
22/60 → 15/60) by letting the other five leaders contest combat/expansion more competently,
without touching Aldaris's own rules-derived advantage.

## 3b. First execution-phase decision: `chooseMobilizeTarget` (`engine/game.ts::ExecutionDecisions`)

Mirrors games/meq's split between neutral engine actions (`heroMove`, `heroEngage`, ...) and an
external "brain" (`heroAI.ts`) deciding their targets: `resolveMobilize` now enumerates every
legal destination area (enemy-contact or empty, across the active planet + transport-linked
adjacent planets) and asks an optional `Agent.chooseMobilizeTarget` which one to move into,
falling back to the old deterministic default (first enemy-contact area, else first empty) when
no agent is wired in. `makeLeaderAgent` scores candidates by aggression (attack-worthiness,
weighted by own-vs-defender headcount), conquest-point desire, and new-base pursuit — the same
profile fields driving planning-phase order selection. The engine itself stays neutral (no
import of `src/ai/*`), preserving the engine/UI/AI separation.

## 3c. Second execution-phase decision: `chooseCombatCard` (`engine/game.ts::resolveSimpleCombat::pickCard`)

Which combat card to play for a front-line unit in a skirmish (spec/combat.md §3) was previously
a single hardcoded default (first hand card matching the unit type, else the first card at all)
for every player. `pickCard` now exposes every card in the seat's own hand (never the opponent's
— hidden-information discipline preserved) as `CardPlayCandidate[]` to an optional
`Agent.chooseCombatCard`, falling back to the old default when absent or given an invalid pick.
`makeLeaderAgent`'s heuristic follows the strategy guide's own economizing advice ("know when you
can use minor values... especially when you know the high cards are already used" —
docs/manuals/strategy_guide.pdf.txt): a matching ("major") card is always preferred over an
off-type one; among majors, an aggressive leader (aggression ≥ 0.6) spends its strongest card to
secure the kill now, a cautious leader conserves by playing its weakest adequate matching card.
Verified with an A/B harness (same seeds, with/without the hook): the hook measurably changes
play (2/60 seeded games diverged in round count, e.g. seed 5042: 10→8 rounds) without ever
producing an illegal card choice — it mainly shifts attrition pace rather than flipping which
faction ultimately wins, which is expected since combat card choice is a fine-grained tactical
lever, not a strategic one.

## 3d. Third/fourth execution-phase decisions: `chooseSkirmishPairing` and `chooseSupportAssignment`

Rulebook (StarCraft_rules.pdf.txt, "Attacker Establishes Skirmishes"): "it is the attacker who
chooses which units (both attacking and defending) will be paired against each other as
front-line units in each of the battle's skirmishes." This was previously a hardcoded identity
pairing (original array order); `resolveSimpleCombat` now exposes `SkirmishPairingContext`
(public info — unit types on the board are always visible, unlike hand/deck contents) to an
optional `Agent.chooseSkirmishPairing`, falling back to identity pairing if absent or the
returned permutation is invalid. `makeLeaderAgent` strength-matches by resource cost (a
public-info proxy for a unit's power): the costliest attacker front-line unit faces the
costliest defender, and so on down the rank — per the strategy guide's advice to "know how you
can defeat enemy units and know the values" rather than pairing arbitrarily.

Similarly, leftover (supporting) unit assignment to a skirmish (attacker assigns first, then
defender) was a hardcoded "first skirmish it's able to target"; `resolveSimpleCombat` now offers
each eligible skirmish index to an optional `Agent.chooseSupportAssignment`. Since the hook
doesn't expose per-skirmish composition (only indices), `makeLeaderAgent` spreads support across
eligible skirmishes via its own seeded jitter rather than always stacking on the first — a
bounded, honest improvement given the information available, not a full solve.

Verified: typecheck clean, 10/10 tests, 120/120 stress-sim; `sim/leader-winrates.ts` shows a
further measurable shift (Raynor 11.7→9.7, Aldaris 16→18/60) confirming the strength-matched
pairing changes real game outcomes, not just cosmetic tie-breaking.

## 3e. Fifth execution-phase decision: `chooseBuildUnit` (`engine/game.ts::resolveBuild`)

Which unit type to build in a Build order's step-1 unit slot (spec/orders.md §1) was previously
a hardcoded "cheapest affordable unlocked type"; `resolveBuild` now offers every affordable
unlocked unit type at the chosen area as `UnitBuildCandidate[]` to an optional
`Agent.chooseBuildUnit`, falling back to the cheapest-affordable default if absent or invalid.
`makeLeaderAgent`'s heuristic follows the strategy guide's quality-vs-quantity framing (Protoss
"fewer of them on the board... every advantage from your higher stats" vs. cheap-unit numbers —
docs/manuals/strategy_guide.pdf.txt): an aggressive leader (aggression ≥ 0.6) buys the strongest
affordable candidate, a cautious leader buys the cheapest (maximizing headcount).

**Honest verification note**: an A/B harness (same seeds, with/without the hook, 100 seeded
games) showed **0/100 divergence** in round count or winner. Root cause, confirmed by
instrumentation: (a) 4/6 leader profiles have `aggression < 0.6` and so already pick the
cheapest candidate — identical to the old default; (b) the two aggression ≥ 0.6 profiles
(mengsk, kerrigan) never encountered a multi-candidate build situation in the sampled seeds.
The hook is correctly wired, engine-neutral, and fully backward-compatible (verified before AI
wiring, per this session's established pattern), but currently has negligible aggregate effect
given the existing profile tuning — recorded here rather than overstated, consistent with this
project's fidelity/verification discipline. It becomes meaningful once profile aggression
values are tuned further apart or unit-mix candidates diversify (e.g. more unlocked buildings).

## 3f. Sixth execution-phase decision: `chooseRetreatTarget` (`engine/game.ts::performRetreat`)

Rulebook (StarCraft_rules.pdf.txt, "Resolve Retreats"): a player forced to retreat "must move
all of his units that survived the battle to a single friendly or empty area on the active
planet, or to a single friendly or empty area on an adjacent planet (if he has a transport in
the connecting navigation route)... Any unit that cannot retreat is destroyed" (e.g. no eligible
area, or the destination's unit limit is exceeded). This was previously hardcoded to always
retreat to the mobilizing area with no capacity check at all (a genuine fidelity gap, not just a
missing AI hook — units could silently pile up past an area's unit limit). `legalRetreatDestinations`
now enumerates every friendly-or-empty area on the active planet plus any transport-linked
adjacent planet, and `performRetreat` offers this list to an optional `Agent.chooseRetreatTarget`,
falling back to the mobilizing area (if still legal) or else the first legal candidate — and now
correctly destroys any survivors past the chosen area's remaining capacity.

`makeLeaderAgent`'s heuristic maximizes survivability: prefer the candidate with the most room
(fewest units lost to overcrowding), tie-broken toward staying on the active planet (retreating
to a transport-linked adjacent planet is harder to reinforce/defend next round) and toward the
mobilizing area when still tied — a deliberately naive but honest choice, since the engine's own
API doesn't expose enough tactical context (e.g. threat level of nearby areas) for anything more
sophisticated without further API expansion.

Verified: typecheck clean, 10/10 tests, 120/120 stress-sim, engine-only refactor confirmed
backward-compatible before AI wiring (established pattern). An A/B harness (same seeds,
with/without the hook, 150 seeded games) found **2/150 seeds where the winner itself changed**
(seed 16: mengsk→aldaris; seed 109: aldaris→raynor) — a materially larger, verified effect than
`chooseBuildUnit`'s, since retreat-destination choice can directly determine whether a
weakened stack survives to fight (or defend) another round.

## 3g. Combat lookahead — evaluated, not implemented (decision recorded)

`ai-combat-lookahead` asked whether a shallow lookahead/minimax (as games/meq uses full ISMCTS
for its Sauron side) is worth adding to combat decisions here. Decision: **not implemented**, for
a principled reason rather than a scope shortcut — a true minimax/lookahead over a skirmish's
outcome requires simulating the *opponent's* card choice, but which combat card an opponent will
play is drawn from their hand, which is hidden information (root §controls, the same discipline
`docs/spec/ai.md` has enforced throughout this whole arc: `Agent.chooseCombatCard` only ever
receives the seat's own hand). Any lookahead here would have to either (a) assume a fixed/average
opponent response — which is exactly what `chooseCombatCard`'s "matching-major, aggression-tiered"
heuristic already approximates without pretending to search a tree — or (b) peek at the opponent's
actual hand, which would violate the fidelity/hidden-information contract outright. Given the
existing 6 execution-phase hooks (mobilize target, combat card, skirmish pairing, support
assignment, build unit-mix, retreat target) already cover every player-facing combat decision
point the rulebook grants, and each has been independently, honestly verified (A/B harnesses
above), a deeper search adds complexity without a legitimate way to model what it would be
searching over. Revisit only if a future need justifies estimating an opponent's hand
distribution from public information (discard piles, hand size) — not attempted here to avoid
inventing an information model the physical game doesn't support.

## 4. Verification

M3 acceptance: each faction agent wins significantly more than `randomAgent` over a seeded batch from
`sim/`, and never emits an illegal action (asserted by the engine). Telemetry (win rates, game length,
CP curves) is produced by the headless harness, not the UI.

## 5. Planner and measured results (`src/ai/evaluate.ts`, `src/ai/mobilize.ts`, `sim/arena.ts`)

- `evaluate.ts` scores areas/planets from public state only: resource value (0.15 without an own
  base nearby), peaceful conquest value (+3 for enemy-base-only areas), `keepBackIn` (defenders an
  area needs vs. adjacent threats) and `spareMovers` (units free to leave). `mobilize.ts` picks the
  mobilize target/movers from these; `leader.ts` places orders with a multiplicative repeat penalty.
- The AI only ever returns an element of the option set the engine offers (decision hooks); the
  engine re-validates every answer.
- `npx tsx sim/arena.ts N random|greedy|leader base|base+bw [players]` — leader AI win rates (seeded):

| Matchup | Win rate |
|---|---|
| vs random, base 2p | 91% |
| vs random, BW 2p | 96% |
| vs greedy, base 2p | 97% |
| vs greedy, BW 2p | 96% |
| vs random, BW 4p (parity 25%) | 70% |
