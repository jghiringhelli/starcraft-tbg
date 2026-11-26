// Generates src/data/decks/technologyCardData.ts from the VASSAL Technology-card transcriptions
// (docs/transcription/{race}-tech.json = Brood War printings) plus the core printings that Brood War
// replaced (docs/transcription/core-removed-tech.json, base mode only). Rules text is NOT copied:
// each title's printed effect is encoded structurally in SEMANTICS below (paraphrase-only IP rule).
// Usage: node scripts/gen-tech-cards.mjs
import fs from 'node:fs';

const FACTION_KEY = { arcturus: 'mengsk', raynor: 'raynor', tassadar: 'tassadar', aldaris: 'aldaris', overmind: 'overmind', kerrigan: 'kerrigan' };
const ZERG_UNITS = ['zergling', 'hydralisk', 'ultralisk', 'queen', 'defiler', 'scourge', 'mutalisk', 'guardian', 'lurker', 'devourer', 'infested-terran'];
const ZERG_GROUND = ['zergling', 'hydralisk', 'ultralisk', 'defiler', 'lurker', 'infested-terran'];
const LOCKDOWN_CORE = ['vulture', 'goliath', 'siege-tank', 'wraith', 'science-vessel', 'battlecruiser', 'carrier', 'scout', 'reaver', 'dragoon'];

// Structured semantics per `${race}|${title}` (BW/shared printing) or `${race}|${title}|core`.
// `card`: fields copied onto every physical copy's Combat card. `perCopy`: extra fields per copy.
// `face`: per-copy `abilities` for stat cards (active only with a matching icon, p.28).
const SEMANTICS = {
  // ---- Terran ----
  'terran|Bunker': { card: { healthBonus: 3, requiresOwnBase: true } },
  'terran|Cloaking Field': { card: { grantCloaking: ['wraith', 'ghost'] } },
  'terran|EMP Shockwave': { card: { nullifyOpponentReinforcement: true, conditionalAttackBonus: [{ unitType: 'archon', bonus: 3 }, { race: 'protoss', bonus: 1 }] } },
  'terran|Heal': { card: { healthBonus: 2, requiresFrontLine: ['marine', 'firebat', 'ghost'] } },
  'terran|Irradiate': { card: { attackBonus: 1, splash: 'ground/flying', splashTargets: ['marine', 'firebat', 'ghost', 'zealot', 'high-templar', ...ZERG_UNITS] } },
  'terran|Lockdown': { card: { loseAttack: { who: 'opponent', units: [...LOCKDOWN_CORE, 'valkyrie', 'corsair'], capability: 'both' } } },
  'terran|Lockdown|core': { card: { loseAttack: { who: 'opponent', units: LOCKDOWN_CORE, capability: 'both' } } },
  'terran|Nuke': { face: [[{ nuke: 2 }]] },
  'terran|Optic Flare': { card: { nullifyAttack: 'opponent', requiresOpponentNoSupport: true } },
  'terran|Siege Mode': { face: [[{ splash: 'ground', collateralDamage: true }], [{ splash: 'ground', collateralDamage: true }]] },
  'terran|Siege Mode|core': { face: [[{ splash: 'ground' }], [{ splash: 'ground' }]] },
  'terran|Spider Mines': { face: [[{ splash: 'ground', splashUnlessOpponentDetector: true }], [{ splash: 'ground', splashUnlessOpponentDetector: true }]] },
  // ---- Zerg ----
  'zerg|Burrow': { face: [[{ grantCloaking: ['zergling', 'hydralisk', 'defiler'] }], [{ grantCloaking: ['zergling', 'hydralisk', 'defiler'] }]] },
  'zerg|Dark Swarm': { card: { loseAttack: { who: 'both', except: ['firebat', 'zergling', 'ultralisk', 'zealot', 'dark-templar'], capability: 'ground' } } },
  'zerg|Dark Swarm|core': { card: { loseAttack: { who: 'both', except: ['firebat', 'zergling', 'ultralisk', 'zealot'], capability: 'ground' } } },
  // Metabolic Boost has no Combat-card face (play area); core vs BW differ only in wording.
  'zerg|Metabolic Boost|core': {},
  // Core Improved Flyer Attack: pure Guardian stat card, no rules text.
  'zerg|Improved Flyer Attack|core': {},
  'zerg|Ensnare': { card: { healthBonus: 1, keywords: ['detector'], nullifyOpponentSupport: true } },
  'zerg|Improved Carapace': { card: { healthBonus: 1 } },
  'zerg|Improved Flyer Attack': { face: [
    [{ gate: ['guardian'], collateralDamage: true }, { gate: ['devourer'], splash: 'flying' }],
    [{ gate: ['guardian'], attack: 1, collateralDamage: true }, { gate: ['devourer'], health: 1, splash: 'flying' }],
  ] },
  'zerg|Plague': { card: { keywords: ['detector'], splash: 'ground/flying', splashAlwaysTriggers: true } },
  'zerg|Spawn Brooding': { card: { forceDestroy: 'ground', forceDestroyTargets: ['marine', 'firebat', 'ghost', 'vulture', 'goliath', 'siege-tank', 'zealot', 'dragoon', 'high-templar', ...ZERG_GROUND] } },
  'zerg|Sunken Colony': { card: { attackBonus: 2, requiresOwnBase: true, requiresVsGround: true } },
  'zerg|Psionic Storm and Cloaking': { leader: 'kerrigan', card: { attackBonus: 2, keywords: ['detector'], splash: 'ground/flying', grantCloaking: ['sarah-kerrigan'] } },
  'zerg|Guardian and Devourer Aspect': { unlocks: [
    { unitType: 'guardian', cost: 'unit', destroys: { unitType: 'mutalisk', count: 1 } },
    { unitType: 'devourer', cost: 'unit', destroys: { unitType: 'mutalisk', count: 1 } },
  ] },
  'zerg|Guardian Aspect|core': { unlocks: [{ unitType: 'guardian', cost: { minerals: 0, gas: 1 }, destroys: { unitType: 'mutalisk', count: 1 } }] },
  'zerg|Lurker Aspect': { unlocks: [{ unitType: 'lurker', cost: { minerals: 1, gas: 1 }, destroys: { unitType: 'hydralisk', count: 1 } }] },
  // ---- Protoss ----
  'protoss|Disruptive Web': { card: { loseAttack: { who: 'opponent', movement: 'ground', capability: 'flying', airSupport: true } } },
  'protoss|Feedback': { card: { forceDestroy: 'assist', feedback: true } },
  'protoss|Hallucination': { card: { cancelOpponentMajorCard: true } },
  'protoss|Increased Reaver Capacity': { face: [0, 1, 2].map(() => [{ splash: 'ground', collateralDamage: true }]) },
  'protoss|Increased Reaver Capacity|core': { face: [0, 1, 2].map(() => [{ splash: 'ground' }]) },
  'protoss|Mind Control': { card: { mindControl: true } },
  'protoss|Psionic Storm': { card: { attackBonus: 2, keywords: ['detector'], splash: 'ground/flying' } },
  'protoss|Shield Battery': { card: { healthBonus: 2, requiresOwnBase: true } },
  'protoss|Singularity Charge': { card: { attackBonus: 1 } },
  'protoss|Stasis Field': { card: { nullifyAttack: 'both' } },
  'protoss|Summon Archon and Dark Archon': { unlocks: [
    { unitType: 'archon', cost: 'unit', destroys: { unitType: 'high-templar', count: 2 } },
    { unitType: 'dark-archon', cost: 'unit', destroys: { unitType: 'dark-templar', count: 1 } },
  ] },
  'protoss|Summon Archon|core': { unlocks: [{ unitType: 'archon', cost: { minerals: 0, gas: 1 }, destroys: { unitType: 'high-templar', count: 2 } }] },
};

const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
const artOf = (files, copyIdx) => {
  const out = {};
  for (const [k, v] of Object.entries(files ?? {})) {
    const f = Array.isArray(v) ? (v[copyIdx] ?? v[0]) : v;
    if (f) out[FACTION_KEY[k] ?? k] = f;
  }
  return Object.keys(out).length ? out : undefined;
};

function build(race, title, entries, edition) {
  // entries: [{ copies, major, minor, files, ... }] for one title (one entry per printing or one per title).
  const head = entries[0];
  const key = `${race}|${title}${edition === 'core' ? '|core' : ''}`;
  const sem = SEMANTICS[key] ?? {};
  if (edition === 'core' && !SEMANTICS[key]) throw new Error(`missing core semantics for ${key}`);
  const printings = [];
  for (const e of entries) {
    const n = e.printings ? e.printings.length : e.copies;
    for (let i = 0; i < n; i++) {
      const p = e.printings ? e.printings[i] : e;
      printings.push({ major: p.major ?? null, minor: p.minor ?? null, art: e.files ? artOf(e.files, entries.length > 1 ? 0 : i) : undefined });
    }
  }
  const copies = printings.length;
  const id = `${race}-tech-${slug(title)}${edition === 'core' ? '-core' : ''}`;
  const def = {
    id, name: title, race,
    expansion: edition === 'core' ? 'base' : head.expansion,
    editions: edition === 'core' ? ['base'] : head.expansion === 'bw' ? ['base+bw'] : ['base', 'base+bw'],
    icons: head.icons, cost: head.cost, copies, placement: head.placement,
  };
  if (sem.leader) def.leader = sem.leader;
  if (sem.unlocks) def.unlocks = sem.unlocks;
  if (printings[0]?.art) def.art = printings[0].art;
  if (head.placement !== 'play-area') {
    def.cards = printings.map((p, i) => {
      const c = { art: p.art };
      if (p.major) { c.attack = p.major.attack; c.defense = p.major.health; }
      else { c.attack = 0; c.defense = 0; }
      if (p.minor) { c.minorAttack = p.minor.attack; c.minorDefense = p.minor.health; }
      const isReinf = head.reinforcement ?? (!p.major && head.placement === 'combat-deck');
      if (isReinf) {
        c.reinforcement = true;
        if ((head.specialtySupportIcons ?? []).length) c.specialtySupport = true;
      }
      Object.assign(c, sem.card ?? {});
      if (sem.face?.[i]) c.abilities = sem.face[i];
      if (!c.art) delete c.art;
      return c;
    });
  }
  return def;
}

const out = [];
for (const race of ['terran', 'zerg', 'protoss']) {
  const j = JSON.parse(fs.readFileSync(`docs/transcription/${race}-tech.json`, 'utf8'));
  const groups = new Map();
  for (const c of j.cards) { if (!groups.has(c.title)) groups.set(c.title, []); groups.get(c.title).push(c); }
  for (const [title, entries] of groups) out.push(build(race, title, entries, 'bw'));
}
const core = JSON.parse(fs.readFileSync('docs/transcription/core-removed-tech.json', 'utf8'));
for (const c of core.cards) out.push(build(c.race, c.title, [{ ...c, expansion: 'base', reinforcement: c.reinforcement ?? false }], 'core'));

for (const k of Object.keys(SEMANTICS)) {
  const [race, title, ed] = k.split('|');
  if (!out.some((d) => d.race === race && d.name === title && (ed === 'core') === d.id.endsWith('-core'))) throw new Error(`unused semantics ${k}`);
}

const body = out.map((d) => `  ${JSON.stringify(d)},`).join('\n');
fs.writeFileSync('src/data/decks/technologyCardData.ts',
`// GENERATED by scripts/gen-tech-cards.mjs from docs/transcription/{race}-tech.json and
// core-removed-tech.json — do not edit. One entry per Technology title per printing edition;
// \`cards\` = one Combat card per physical copy (absent for "place in your play area" titles).
import type { RawTechnologyCard } from './technologyCards';

export const REAL_TECHNOLOGY_CARDS: RawTechnologyCard[] = [
${body}
];
`);
console.log(`wrote ${out.length} technology titles`);
