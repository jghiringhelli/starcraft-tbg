// Unit catalog for all six factions (base + Brood War).
//
// FIDELITY NOTE (root SPEC §5): structural attributes (movement, targeting, assist/keywords)
// are rulebook-grade. `support` and `cost` are transcribed from the Brood War Faction Sheet
// scans in the VASSAL module (identical for both factions of a race; "assist" / "sacrifice" in
// the support slot = 0). No core-game Faction Sheet scan exists, so base mode uses the same
// values (BW rules: the replacement sheets carry "updated unit statistics ... minor changes").
// Which BUILDING unlocks a unit lives in src/data/buildings.ts (token fronts); units listed under
// the sheet's "Technology Required Units" are `techRequired` and are never building-unlocked.

import type { UnitDef, Race, Expansion, EffectKey, Meta } from '../engine/types';

const SHEET: Meta = {
  provenance: 'owner-verified', source: 'BW Faction Sheet scans (VASSAL module)',
  notes: ['base mode reuses BW sheet support/cost (no core sheet scan)'],
};

interface Row {
  type: string; race: Race; exp: Expansion;
  mv: 'ground' | 'flying'; g: boolean; a: boolean; // targets ground / air
  support: number; assist?: boolean;
  min: number; gas: number; tech?: boolean; kw?: EffectKey[];
  figures: number; // physical plastic-figure count per faction (see UnitDef.figureLimit)
}

// support/min/gas: BW Faction Sheet scans (see fidelity note above). `figures` is
// rulebook-grade (base game: retailer/official box-contents listing; BW: sc_bw_rules.pdf.txt
// p.1-2 component breakdown, cross-checked against the base list's per-faction pattern).
const ROWS: Row[] = [
  // ---- Terran (raynor/mengsk) — base ----
  { type: 'marine',         race: 'terran', exp: 'base', mv: 'ground', g: true,  a: true,  support: 1, min: 1, gas: 0, figures: 6 },
  { type: 'firebat',        race: 'terran', exp: 'base', mv: 'ground', g: true,  a: false, support: 1, min: 1, gas: 1, figures: 3 },
  { type: 'ghost',          race: 'terran', exp: 'base', mv: 'ground', g: true,  a: true,  support: 1, min: 0, gas: 2, figures: 3 },
  { type: 'vulture',        race: 'terran', exp: 'base', mv: 'ground', g: true,  a: false, support: 1, min: 2, gas: 0, figures: 3 },
  { type: 'goliath',        race: 'terran', exp: 'base', mv: 'ground', g: true,  a: true,  support: 1, min: 2, gas: 1, figures: 3 },
  { type: 'siege-tank',     race: 'terran', exp: 'base', mv: 'ground', g: true,  a: false, support: 2, min: 2, gas: 2, figures: 3 },
  { type: 'wraith',         race: 'terran', exp: 'base', mv: 'flying', g: true,  a: true,  support: 1, min: 2, gas: 1, figures: 3 },
  { type: 'science-vessel', race: 'terran', exp: 'base', mv: 'flying', g: false, a: false, support: 0, assist: true, min: 0, gas: 2, kw: ['detector'], figures: 3 },
  { type: 'battlecruiser',  race: 'terran', exp: 'base', mv: 'flying', g: true,  a: true,  support: 2, min: 3, gas: 2, figures: 3 },
  // ---- Terran — Brood War ----
  { type: 'medic',          race: 'terran', exp: 'bw',   mv: 'ground', g: false, a: false, support: 0, assist: true, min: 0, gas: 1, figures: 3 },
  { type: 'valkyrie',       race: 'terran', exp: 'bw',   mv: 'flying', g: false, a: true,  support: 2, min: 1, gas: 2, figures: 3 },

  // ---- Zerg (kerrigan/overmind) — base ----
  { type: 'zergling',       race: 'zerg',   exp: 'base', mv: 'ground', g: true,  a: false, support: 1, min: 1, gas: 0, figures: 9 },
  { type: 'hydralisk',      race: 'zerg',   exp: 'base', mv: 'ground', g: true,  a: true,  support: 1, min: 1, gas: 1, figures: 6 },
  { type: 'ultralisk',      race: 'zerg',   exp: 'base', mv: 'ground', g: true,  a: false, support: 2, min: 2, gas: 2, figures: 3 },
  { type: 'queen',          race: 'zerg',   exp: 'base', mv: 'flying', g: false, a: false, support: 0, assist: true, min: 0, gas: 1, figures: 3 },
  { type: 'defiler',        race: 'zerg',   exp: 'base', mv: 'ground', g: false, a: false, support: 0, assist: true, min: 0, gas: 2, figures: 3 },
  { type: 'scourge',        race: 'zerg',   exp: 'base', mv: 'flying', g: false, a: true,  support: 0, min: 0, gas: 2, kw: ['sacrifice'], figures: 3 },
  { type: 'mutalisk',       race: 'zerg',   exp: 'base', mv: 'flying', g: true,  a: true,  support: 1, min: 2, gas: 1, figures: 3 },
  { type: 'guardian',       race: 'zerg',   exp: 'base', mv: 'flying', g: true,  a: false, support: 2, min: 0, gas: 1, tech: true, figures: 3 },
  // ---- Zerg — Brood War ----
  { type: 'lurker',         race: 'zerg',   exp: 'bw',   mv: 'ground', g: true,  a: false, support: 1, min: 1, gas: 1, tech: true, kw: ['cloaking'], figures: 3 },
  { type: 'devourer',       race: 'zerg',   exp: 'bw',   mv: 'flying', g: false, a: true,  support: 2, min: 1, gas: 0, tech: true, figures: 3 },
  { type: 'infested-terran',race: 'zerg',   exp: 'bw',   mv: 'ground', g: true,  a: false, support: 0, min: 1, gas: 0, tech: true, kw: ['sacrifice', 'collateral-damage'], figures: 3 },

  // ---- Protoss (tassadar/aldaris) — base ----
  { type: 'zealot',         race: 'protoss', exp: 'base', mv: 'ground', g: true,  a: false, support: 1, min: 2, gas: 0, figures: 6 },
  { type: 'dragoon',        race: 'protoss', exp: 'base', mv: 'ground', g: true,  a: true,  support: 1, min: 2, gas: 1, figures: 3 },
  { type: 'high-templar',   race: 'protoss', exp: 'base', mv: 'ground', g: false, a: false, support: 0, assist: true, min: 0, gas: 1, figures: 3 },
  { type: 'archon',         race: 'protoss', exp: 'base', mv: 'ground', g: true,  a: true,  support: 1, min: 0, gas: 2, tech: true, figures: 3 },
  { type: 'reaver',         race: 'protoss', exp: 'base', mv: 'ground', g: true,  a: false, support: 2, min: 2, gas: 2, kw: ['splash'], figures: 3 },
  { type: 'scout',          race: 'protoss', exp: 'base', mv: 'flying', g: true,  a: true,  support: 1, min: 2, gas: 2, figures: 3 },
  { type: 'arbiter',        race: 'protoss', exp: 'base', mv: 'flying', g: false, a: false, support: 0, assist: true, min: 0, gas: 2, kw: ['detector'], figures: 3 },
  { type: 'carrier',        race: 'protoss', exp: 'base', mv: 'flying', g: true,  a: true,  support: 2, min: 3, gas: 2, figures: 3 },
  // ---- Protoss — Brood War ----
  { type: 'dark-templar',   race: 'protoss', exp: 'bw',   mv: 'ground', g: true,  a: false, support: 1, min: 1, gas: 2, kw: ['cloaking'], figures: 3 },
  { type: 'dark-archon',    race: 'protoss', exp: 'bw',   mv: 'ground', g: false, a: false, support: 0, assist: true, min: 0, gas: 0, tech: true, kw: ['mind-control'], figures: 3 },
  { type: 'corsair',        race: 'protoss', exp: 'bw',   mv: 'flying', g: false, a: true,  support: 1, min: 2, gas: 1, figures: 3 },
];

function toDef(r: Row): UnitDef {
  return {
    type: r.type, race: r.race, expansion: r.exp,
    movement: r.mv, canTargetGround: r.g, canTargetFlying: r.a,
    support: r.support, assist: !!r.assist,
    cost: { minerals: r.min, gas: r.gas },
    techRequired: !!r.tech,
    keywords: r.kw ?? [],
    figureLimit: r.figures,
    meta: SHEET,
  };
}

export const UNITS: Record<string, UnitDef> = Object.fromEntries(
  ROWS.map((r) => [r.type, toDef(r)]),
);
