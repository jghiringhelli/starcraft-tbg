# Removed core-game cards (StarCraft TBG, 2007) — transcription status
Strip order: [major atk][minor atk] … [minor hp][major hp]

**Status: COMPLETE for combat cards.** All 13 core (N/18) Combat cards removed by Brood War are
transcribed in `core-removed-combat.json` from BGG file 30104 "Polish Combat Cards for Starcraft"
(Ryszard Chojnowski, 2008; scans of the printed cards, Polish text). Values/icons/numbers are the
printed originals; every core card also present in the VASSAL module matched exactly (validation).
Generated into `src/data/decks/combatCardData.ts` by `scripts/gen-combat-cards.mjs`; used only in
`base` mode (`startingCombatDeck`). Covered by test block 91 in `scripts/run-all-tests.ts`.

| Card | Icons | Major A/H | Minor A/H | Ability |
|---|---|---|---|---|
| Terran 4/18 | Firebat, Marine | 6/6 | 3/4 | Ground Splash (Marine/Zealot/Zergling only) — not Firebat-gated, unlike 4/20 |
| Terran 5/18 | Firebat, Marine | 5/5 | 3/4 | — |
| Terran 15/18 | Vulture, Goliath, Siege Tank | 7/7 | 2/5 | Goliath front line: +1 attack vs flying |
| Terran 17/18, 18/18 | Reinforcement: Battlecruiser, Wraith, Science Vessel, Vulture, Siege Tank, Goliath | — | — | +1 health; if possible move 1 worker Worker Pool → Unavailable |
| Protoss 1/18 | Zealot | 6/7 | 2/5 | — |
| Protoss 2/18 | Zealot | 7/5 | 2/5 | — |
| Protoss 9/18 | Scout | 7/8 | 4/3 | +1 attack vs flying |
| Zerg 6/18 | Hydralisk | 6/6 | 2/5 | +1 attack vs flying |
| Zerg 10/18, 11/18 | Scourge | 0/8 | 5/2 | FAQ v1.1 Scourge text (self-destroy; also destroys flying enemy front line; no splash) |
| Zerg 12/18 | Scourge | 0/9 | 5/2 | same |
| Zerg 14/18 | Mutalisk | 7/8 | 3/4 | Ground Splash (Marine/Zealot/Zergling only) |

Rules notes applied with these cards:
- Base mode: the Scourge has NO Sacrifice keyword (BW Faction Sheet); its self-destruction comes
  from cards 10-12/18 (FAQ v1.1: "only applies if not playing with the Brood War expansion").
- BW FAQ "Sacrifice Ability": ignored if the opposing unit is cloaked and no friendly detector.

## Technology cards (core versions) — COMPLETE
Machine-readable: `core-removed-tech.json`. Sources: imgur album UZb1A (BGG thread 2617277: English core scans + full Russian core set), FFG 2007 previews on BGG (images 259275, 261546, 262406), BGG image 412726. Collateral Damage is a BW keyword: no core card has it.

| Card | Icon | Cost (M/G) | Copies | Stats (major / minor) | Core effect | Difference vs BW |
|---|---|---|---|---|---|---|
| Siege Mode | Siege Tank | 1/1 | 2 | 8/8 and 9/8 / 6/5 | Ground Splash Damage | BW: 9/8, 8/9 + Collateral Damage |
| Lockdown | Ghost (+reinforcement) | 0/1 | 2 | – | Opposing Vulture, Goliath, Siege Tank, Wraith, Science Vessel, Battlecruiser, Carrier, Scout, Reaver, Dragoon lose ground and air attack | BW adds Valkyrie and Corsair |
| Metabolic Boost | Any | 0/2 | 1 | – | Play area; attacker: +2 health when you destroy an enemy unit and the front line is a Zergling | Rewording only |
| Guardian Aspect | Any | 0/1 | 1 | – | Play area; build Guardian by paying 1 gas + destroying a friendly Mutalisk on the active planet | BW adds Devourer, "pay their cost" |
| Improved Flyer Attack | Guardian | 1/1 | 2 | 9/8 and 10/8 / 5/4 | No rules text (stat card) | BW: Guardian/Devourer, 9/8 ×2, Collateral / Flying Splash |
| Dark Swarm | Defiler (+reinforcement) | 0/2 | 2 | – | All units except Firebat, Zergling, Ultralisk, Zealot lose ground attack | BW adds Dark Templar to the exceptions |
| Increased Reaver Capacity | Reaver | 1/0 | 3 | 10/8, 9/8, 9/7 / 6/5 | Ground Splash Damage; return to the Tech deck | BW: 10/9, 9/8, 9/7 + Collateral Damage |
| Summon Archon | Any | 0/1 | 1 | – | Play area; build Archon by paying 1 gas + destroying 2 friendly High Templar on the active planet | BW adds Dark Archon, "pay their cost" |
