// Generates src/data/decks/combatCardData.ts from the VASSAL card transcriptions in
// docs/transcription/{race}-combat.json. Ability text is NOT copied: each card's printed special
// ability is encoded structurally in ABILITIES below (paraphrase-only IP rule, root SPEC).
// Usage: node scripts/gen-combat-cards.mjs
import fs from 'node:fs';

const FACTION_KEY = { arcturus: 'mengsk', raynor: 'raynor', tassadar: 'tassadar', aldaris: 'aldaris', overmind: 'overmind', kerrigan: 'kerrigan' };
const MZZ = ['marine', 'zealot', 'zergling'];

// Structured abilities per `${race}-${number}-${deckSize}` (see each JSON `ability` paraphrase).
const ABILITIES = {
  'terran-2-18': [{ vsFlyingAttack: 1 }],
  'terran-3-18': [{ vsFlyingAttack: 1 }],
  'terran-4-20': [{ gate: ['firebat'], splash: 'ground', splashTargets: MZZ }],
  'terran-5-20': [{ gate: ['firebat'], attack: 1, splash: 'ground', splashTargets: MZZ }],
  'terran-6-18': [{ splash: 'ground', splashTargets: MZZ }],
  'terran-9-18': [{ gate: ['goliath'], vsFlyingAttack: 2 }],
  'terran-10-18': [{ vsFlyingAttack: 1 }],
  'terran-11-18': [{ gate: ['battlecruiser'], health: 1 }],
  'terran-12-18': [{ gate: ['battlecruiser'], health: 1, attack: 1 }],
  'terran-13-18': [{ gate: ['battlecruiser'], attack: 1 }],
  'terran-14-18': [{ gate: ['battlecruiser'], attack: 1 }],
  'terran-15-20': [{ gate: ['siege-tank'], health: 1 }],
  'terran-16-18': [{ gate: ['siege-tank'], attack: 1 }],
  'terran-19-20': [{ vsFlyingAttack: 2 }, { gate: ['valkyrie'], splash: 'flying' }],
  'terran-20-20': [{ splash: 'flying' }],
  'protoss-1-20': [{ gate: ['dark-templar'], attack: 1 }],
  'protoss-2-20': [{ gate: ['corsair'], health: 2 }, { gate: ['dark-templar'], attack: 1, health: 2 }],
  'protoss-5-18': [{ gate: ['dragoon'], vsFlyingAttack: 1 }],
  'protoss-7-18': [{ vsFlyingAttack: 1 }],
  'protoss-9-20': [{ vsFlyingAttack: 1 }],
  'protoss-12-18': [{ splash: 'ground' }],
  'protoss-13-18': [{ splash: 'ground/flying' }],
  'protoss-14-18': [{ gate: ['archon'], splash: 'ground/flying' }],
  'protoss-15-18': [{ gate: ['archon'], splash: 'ground/flying' }],
  'protoss-16-18': [{ splash: 'ground' }],
  'protoss-20-20': [{ gate: ['corsair'], vsFlyingAttack: 1 }],
  'zerg-5-18': [{ gate: ['hydralisk'], vsFlyingAttack: 1 }],
  'zerg-6-20': [{ vsFlyingAttack: 1 }, { gate: ['lurker'], splash: 'ground' }],
  'zerg-7-18': [{ gate: ['ultralisk'], health: 1 }],
  'zerg-9-18': [{ gate: ['ultralisk'], health: 1 }],
  'zerg-14-20': [{ gate: ['mutalisk'], splash: 'ground', splashTargets: MZZ }, { gate: ['devourer'], attack: 1 }],
  'zerg-15-18': [{ splash: 'ground', splashTargets: MZZ }],
  'zerg-16-18': [{ splash: 'ground', splashTargets: MZZ }],
  'zerg-19-20': [{ gate: ['lurker'], splash: 'ground' }, { gate: ['devourer'], health: 1 }],
  'zerg-20-20': [{ gate: ['lurker'], splash: 'ground' }, { gate: ['devourer'], health: 2 }],
  // Core cards removed by Brood War (docs/transcription/core-removed-combat.json, base mode only).
  'terran-4-18': [{ splash: 'ground', splashTargets: MZZ }],
  'terran-15-18': [{ gate: ['goliath'], vsFlyingAttack: 1 }],
  'protoss-9-18': [{ vsFlyingAttack: 1 }],
  'zerg-6-18': [{ vsFlyingAttack: 1 }],
  'zerg-10-18': [{ scourgeStrike: true }],
  'zerg-11-18': [{ scourgeStrike: true }],
  'zerg-12-18': [{ scourgeStrike: true }],
  'zerg-14-18': [{ splash: 'ground', splashTargets: MZZ }],
};

// Reinforcement cards in the race decks (no stat boxes; yellow "+" badge).
const REINFORCEMENT = {
  terran: { icons: null, healthBonus: 1, workerToUnavailable: true },  // icons as printed
  protoss: { icons: ['any'], healthBonus: 1 },
  zerg: { icons: ['any'], attackBonus: 1, requiresSupport: true },
};

const out = [];
const removed = JSON.parse(fs.readFileSync('docs/transcription/core-removed-combat.json', 'utf8')).cards
  .map((c) => ({ ...c, deckSize: 18, files: {} }));
for (const race of ['terran', 'protoss', 'zerg']) {
  const j = JSON.parse(fs.readFileSync(`docs/transcription/${race}-combat.json`, 'utf8'));
  for (const c of [...j.cards, ...removed.filter((r) => r.race === race)]) {
    const key = `${race}-${c.number}-${c.deckSize}`;
    const art = {};
    for (const [k, v] of Object.entries(c.files ?? {})) if (v) art[FACTION_KEY[k] ?? k] = Array.isArray(v) ? v[0] : v;
    const base = { id: `${race}-combat-${c.number}-${c.deckSize}`, race, number: c.number, deckSize: c.deckSize, expansion: c.deckSize === 20 ? 'bw' : 'base', art };
    if (c.reinforcement) {
      const r = REINFORCEMENT[race];
      const icons = r.icons ?? c.icons;
      out.push({ ...base, unitType: icons[0], icons, attack: 0, defense: 0, reinforcement: true,
        attackBonus: r.attackBonus, healthBonus: r.healthBonus, requiresSupport: r.requiresSupport, workerToUnavailable: r.workerToUnavailable });
    } else {
      if (!c.major || !c.minor) throw new Error(`missing stats ${key}`);
      const abilities = ABILITIES[key];
      if (c.ability && !abilities) throw new Error(`ability not encoded: ${key}: ${c.ability}`);
      if (!c.ability && abilities) throw new Error(`unexpected ability for ${key}`);
      out.push({ ...base, unitType: c.icons[0], icons: c.icons, attack: c.major.attack, defense: c.major.health,
        minorAttack: c.minor.attack, minorDefense: c.minor.health, abilities });
    }
  }
}
const clean = (o) => JSON.parse(JSON.stringify(o));
const body = out.map((c) => '  ' + JSON.stringify(clean(c))).join(',\n');
fs.writeFileSync('src/data/decks/combatCardData.ts', `// GENERATED by scripts/gen-combat-cards.mjs from docs/transcription/*-combat.json — do not edit.
// Real printed Combat cards (VASSAL module scans): icons, major/minor values, deck number, and
// structured (paraphrased) abilities. deckSize 18 = core deck card, 20 = Brood War deck card.
import type { CombatCardDef } from './combatCards';

type RawCard = Omit<CombatCardDef, 'meta'>;
export const REAL_COMBAT_CARDS: RawCard[] = [
${body},
];
`);
console.log(`wrote ${out.length} cards`);
