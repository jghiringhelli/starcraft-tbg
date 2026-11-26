// TEST-ONLY fixture: synthetic Combat cards (the former fan reference-sheet rows) used by the
// engine-mechanics tests in run-all-tests.ts. They are NOT part of any real deck; the engine
// only knows them after `registerCombatCards(LEGACY_TEST_CARDS)`. Each card has a single icon
// (its unitType) and minor values of max(1, n-1) so the mechanics tests keep stable numbers.
import type { CombatCardDef } from '../../src/data/decks/combatCards';
import type { Race, UnitType, EffectKey } from '../../src/engine/types';

type Row = [UnitType, number, number, string?, EffectKey[]?];
const VS_FLY_BONUS_RE = /\+(\d+)\s*Att\s*vs\s*fly/i;

function rows(race: Race, unitRows: Row[]): CombatCardDef[] {
  return unitRows.map(([unitType, attack, defense, condition, keywords], i) => ({
    id: `test-${race}-${unitType}-${i}`, unitType, icons: [unitType], race, expansion: 'base',
    attack, defense, minorAttack: Math.max(1, attack - 1), minorDefense: Math.max(1, defense - 1),
    condition, keywords,
    vsFlyAttackBonus: condition ? Number(condition.match(VS_FLY_BONUS_RE)?.[1] ?? 0) || undefined : undefined,
    meta: { provenance: 'placeholder', source: 'test fixture' },
  }));
}

const PROTOSS: Row[] = [
  ['zealot', 5, 6], ['zealot', 6, 7, 'w/ Dark Templar'], ['zealot', 7, 5, 'w/ Dark Templar, Corsair'],
  ['zealot', 6, 6, 'w/ Dragoon'], ['zealot', 5, 7, 'w/ Dragoon'],
  ['dragoon', 6, 6, '+1 Att vs fly w/ Zealot'], ['dragoon', 5, 7, 'w/ Zealot'],
  ['dragoon', 7, 7, '+1 Att vs fly w/ Scout'], ['dragoon', 8, 7, 'w/ Scout'],
  ['dark-templar', 6, 6, 'w/ Zealot, +1 Att'], ['dark-templar', 7, 5, 'w/ Zealot, Corsair, +1 Att & +2 Health'],
  ['dark-templar', 7, 6, 'w/ Corsair'],
  ['corsair', 7, 5, 'w/ Dark Templar, Zealot, +2 Health'], ['corsair', 7, 8, 'w/ Scout, +1 Att vs Fly'],
  ['corsair', 7, 6, 'w/ Dark Templar, +1 Att vs Fly'],
  ['reaver', 7, 7, 'Ground Splash', ['splash']], ['reaver', 7, 8, 'w/ Carrier'],
  ['reaver', 8, 8, 'w/ Carrier'], ['reaver', 8, 8, 'w/ Archon, Ground Splash', ['splash']],
  ['scout', 7, 8], ['scout', 8, 7, 'w/ Dragoon'], ['scout', 7, 7, 'w/ Dragoon, +1 Att vs Fly'],
  ['carrier', 7, 8, 'w/ Reaver'], ['carrier', 8, 8, 'w/ Reaver'],
  ['carrier', 8, 9, 'w/ Archon'], ['carrier', 9, 8, 'w/ Archon'],
  ['archon', 8, 8, 'w/ Reaver, Ground Splash', ['splash']], ['archon', 8, 9, 'w/ Carrier, Ground/Fly Splash', ['splash']],
  ['archon', 9, 8, 'Ground/Fly Splash', ['splash']], ['archon', 9, 8, 'w/ Carrier, Ground/Fly Splash', ['splash']],
];

const TERRAN: Row[] = [
  ['marine', 5, 4, 'w/ Ghost, +1 Att vs fly'], ['marine', 5, 5, 'w/ Firebat'],
  ['marine', 6, 4, 'w/ Ghost, Firebat'], ['marine', 6, 6, 'w/ Firebat'],
  ['firebat', 5, 5, 'Ground Splash vs Marine/Zealot/Zerg (see card)', ['splash']],
  ['firebat', 6, 4, 'w/ Marine, Ghost'], ['firebat', 6, 6, 'w/ Vulture'],
  ['firebat', 6, 5, 'w/ Vulture, Ground Splash', ['splash']],
  ['firebat', 6, 6, 'w/ Marine, Ground Splash vs Marine, Zealot, or Zerg', ['splash']],
  ['ghost', 5, 4, 'w/ Marine, +1 Att vs fly'], ['ghost', 5, 5, 'w/ Marine, +1 Att vs fly'],
  ['ghost', 6, 4, 'w/ Marine, Firebat'], ['ghost', 5, 6, 'w/ Vulture'],
  ['vulture', 6, 5, 'w/ Firebat, Ground Splash vs Marine, Zealot, or Zergling', ['splash']],
  ['vulture', 6, 6, 'w/ Firebat'], ['vulture', 5, 6, 'w/ Ghost'], ['vulture', 7, 7, 'w/ Valkyrie, Siege Tank'],
  ['goliath', 6, 7, 'w/ Valkyrie, +2 Att vs fly'], ['goliath', 6, 7, 'w/ Wraith, +1 Att vs fly'],
  ['goliath', 6, 7, 'w/ Wraith, +2 Att vs fly'], ['goliath', 7, 8, 'w/ Siege Tank'],
  ['siege-tank', 7, 7, 'w/ Valkyrie, Vulture, +1 Health'], ['siege-tank', 7, 8, 'w/ Goliath, +1 Att'],
  ['siege-tank', 7, 8, 'w/ Battlecruiser'], ['siege-tank', 8, 8, 'w/ Battlecruiser'],
  ['wraith', 6, 7, 'w/ Goliath, +1 Att vs fly'], ['wraith', 6, 7, 'w/ Goliath'],
  ['wraith', 7, 8, 'w/ Battlecruiser'], ['wraith', 7, 7, 'w/ Battlecruiser'],
  ['valkyrie', 6, 7, 'w/ Goliath, +2 Att vs fly, Flying Splash', ['splash']],
  ['valkyrie', 7, 6, 'w/ Vulture, Siege Tank'], ['valkyrie', 9, 6, 'Flying Splash Damage', ['splash']],
  ['battlecruiser', 7, 8, 'w/ Siege Tank, +1 Att'], ['battlecruiser', 8, 8, 'w/ Siege Tank, +1 Att'],
  ['battlecruiser', 7, 7, 'w/ Wraith, +1 Att +1 Health'], ['battlecruiser', 7, 7, 'w/ Wraith, +1 Health'],
];

const ZERG: Row[] = [
  ['zergling', 4, 5], ['zergling', 5, 4], ['zergling', 5, 5, 'w/ Hydralisk'],
  ['zergling', 5, 6, 'w/ Hydralisk'], ['zergling', 6, 3],
  ['hydralisk', 5, 5, 'w/ Zergling'], ['hydralisk', 5, 6, 'w/ Zergling'],
  ['hydralisk', 6, 6, 'w/ Lurker, +1 Att vs fly'], ['hydralisk', 7, 6, 'w/ Mutalisk'],
  ['ultralisk', 7, 8, 'w/ Guardian'], ['ultralisk', 8, 7, 'w/ Guardian, +1 Health'], ['ultralisk', 8, 8, 'w/ Guardian, +1 Health'],
  ['scourge', 7, 5, 'w/ Infested Terran; kamikaze vs fly if not destroyed first', ['sacrifice']],
  ['scourge', 8, 6, 'w/ Infested Terran; kamikaze vs fly if not destroyed first', ['sacrifice']],
  ['scourge', 9, 6, 'w/ Infested Terran; kamikaze vs fly if not destroyed first', ['sacrifice']],
  ['mutalisk', 7, 6, 'w/ Hydralisk'],
  ['mutalisk', 7, 7, 'Ground Splash vs Marine, Zealot, Zergling', ['splash']],
  ['mutalisk', 7, 8, 'w/ Devourer, Ground Splash vs Marine, Zealot, Zergling', ['splash']],
  ['mutalisk', 8, 7, 'Ground Splash vs Marine, Zealot, Zergling', ['splash']],
  ['guardian', 7, 8, 'w/ Ultralisk'], ['guardian', 8, 7, 'w/ Ultralisk, +1 Health'], ['guardian', 8, 8, 'w/ Ultralisk, +1 Health'],
  ['devourer', 7, 8, 'w/ Mutalisk, +1 Att'], ['devourer', 8, 7, 'w/ Lurker, +1 Health'], ['devourer', 7, 7, 'w/ Lurker, +2 Health'],
  ['lurker', 6, 6, 'w/ Hydralisk, Ground Splash', ['splash']], ['lurker', 8, 7, 'w/ Lurker, Ground Splash', ['splash']],
  ['lurker', 7, 7, 'w/ Lurker, Ground Splash', ['splash']],
  ['infested-terran', 7, 5, 'w/ Scourge; kamikaze vs ground if not destroyed first', ['sacrifice', 'collateral-damage']],
  ['infested-terran', 8, 6, 'w/ Scourge; kamikaze vs ground if not destroyed first', ['sacrifice', 'collateral-damage']],
  ['infested-terran', 9, 6, 'w/ Scourge; kamikaze vs ground if not destroyed first', ['sacrifice', 'collateral-damage']],
];

export const LEGACY_TEST_CARDS: CombatCardDef[] = [
  ...rows('protoss', PROTOSS),
  ...rows('terran', TERRAN),
  ...rows('zerg', ZERG),
];
