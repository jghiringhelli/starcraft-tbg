# Combat — `spec/combat.md`

> **Schema:** `gs-combat-v1` · **Parent:** [`../../SPEC.md`](../../SPEC.md) · **Status:** draft M0
> Owns skirmishes, support, combat cards, keywords, ground/flying targeting, splash, retreat.

## 0. Trigger & sides

A mobilize that moves units into an enemy area starts a battle. The mover is **attacker**, the present
faction is **defender**. The attacker may bring up to `unitLimit + 2` units into the contested area.

## 1. Sequence (authoritative)

1. Place the mobilize token in the contested area. 2. Each side may use one "start of battle" ability.
3. Draw combat cards (attacker +3, defender +1; special mobilize +2 more). 4. **Attacker establishes
skirmishes**: pairs one attacker vs one defender front-line unit, making as many pairs as the smaller
force allows (assist units are never front-line). 5. **Assign supporting units** (leftovers) to
skirmishes — owner chooses; attacker first if both have support. 6. **Place combat cards** face-down
to each skirmish: one standard, optionally one reinforcement; attacker first, then defender. 7.
**Resolve skirmishes** one at a time (attacker's choice of order). 8. **Resolve splash damage**
(accumulated). 9. **Resolve retreats**.

## 2. Skirmish resolution

- A card's **major** attack/health applies if the front-line unit matches a unit icon on the card;
  otherwise the **minor** values. Add support values (only from supporting units able to target the
  opposing front-line unit) and card modifiers → **final attack/health**.
- A side has **sufficient strength** if its final attack ≥ opponent's final health. On sufficient
  strength, destroy the opposing front-line unit **if targetable** (ground/flying capability); else a
  targetable supporting unit; else nothing.
- Three outcomes: both destroy, neither, or one. Discard played cards (except triggered splash).

## 3. Ground vs flying (targeting)

Each unit is ground or flying and can target ground, flying, both, or neither. Targeting gates both
front-line destruction and whether a supporting unit contributes its support value.

## 4. Keywords (effect keys)

`cloaking` (destroyed-in-skirmish unit withdraws to a friendly area instead; cancelled by enemy
`detector` in the same skirmish; still triggers splash) · `detector` · `cancel` · `vs.` (conditional
on opposing front-line unit type) · `assist` (never front-line) · `splash` (ground/flying/both;
accumulates, each triggered card forces the opponent to destroy one surviving unit of that type at
battle end; heroes immune) · Brood War: `collateral-damage`, `sacrifice`, `mind-control`, `recharge`,
sheet-level `cloaking`.

## 5. Retreat

Attacker win ⇒ attacker holds area (retreat excess over unit limit). Defender win ⇒ all attackers
retreat to a single friendly/empty area on the active or an adjacent (transport-linked) planet; units
that cannot retreat are destroyed. If only assist units remain for the defender, the attacker wins.

## 6. Data & engine contract

Combat/technology **card decks** (18→20 per faction with BW) are the largest data set and are **not in
the extracted rulebooks** (they come from the card-stat sheets / art source). They are modeled as
`CombatCard { faction, n, unitIcons[], majorAtk, minorAtk, majorHp, minorHp, keywords[], reinforcement }`
with `provenance: 'placeholder'` until the owner supplies values. Engine functions:
`beginBattle, establishSkirmishes, assignSupport, playCombatCards, resolveSkirmish, resolveSplash,
resolveRetreat`, each pausing via `pendingChoice` for the owning seat's decision. M0 uses a summed-
strength placeholder (`resolveSimpleCombat` in `game.ts`). Racial abilities in the battle flow:
Protoss **Shields** (+2 Combat cards in the Draw step when defending) and Zerg **Healing** (1 Combat
card at the end of every battle the Zerg player took part in; `resolveSimpleCombat` wraps
`resolveBattle`). Unit support values come from the Faction Sheet scans (`src/data/units.ts`).

## 7. Implementation status (faithful engine)

- **Start of battle**: each side (defender first) picks ONE start-of-battle ability from a menu
  (`combatAbility` 'start-of-battle': retreat, Zeratul, Leg Enhancements, Charon Boosters, Restoration,
  Consume, Observers, Scanner Sweep, Flawless Attack/Defense Plan, guard token, Advanced
  Reconnaissance, or none). Skirmish pairing/order and support are player choices (`combatPairing`,
  `skirmishOrder`, `combatSupport`). Minor values come from the card scans (`combatCards.ts`).
- **Retreat card**: "Move all of your units from the area into one friendly or empty area on the same
  planet" — destination is a choice ('retreat-destination'); if the defender retreats the attacker's
  units occupy the vacated area; overflow is destroyed (death triggers such as Gantrithor fire).
- **Cloaked units** that survive a lost battle withdraw to a chosen friendly/empty area of the planet
  ('cloak-withdraw'), or are destroyed if none exists.
- **Collateral Damage**: the owner chooses base / installation / all enemy workers on that area's
  resource card ('collateral-damage').
- **Mind Control**: a mind-controlled unit fights with combat cards from its original owner's deck,
  discarded back to that owner. **Parasite** / **Advanced Reconnaissance** cards are revealed faceup.
- All unit destruction runs through `fireDeathTriggers` ("When this hero is destroyed").
