// Building catalog, transcribed from the physical building tokens in the VASSAL module
// (vmod_extracted/images: token FRONT = units it unlocks, token BACK = mineral/gas cost) and the
// pre-printed level-1 building on each Faction Sheet.
//
// Edition split (sc_bw_rules.pdf.txt "Component Overview": replacement building tokens): Brood
// War REPLACES the core tokens for Terran Barracks II-III and Starport I-III, and Protoss Gateway
// II-III and Robotics Facility I, and ADDS Protoss Robotics Facility II. Factory, Stargate,
// Gateway I / Barracks I (pre-printed) and every Zerg building are shared by both modes.
//
// Core-only tokens: their unit lists are rulebook-grade (StarCraft_rules.pdf.txt "Faction Sheet"
// / building overview). Their printed costs are not in the rulebook text and no scan exists in
// the module, so they reuse the BW token cost of the same building/level ('placeholder').
// Higher levels list every unit of the lower levels (the token front prints all of them).
import type { BuildingDef, Meta, Race, UnitType } from '../engine/types';

type Ed = BuildingDef['editions'];
const BOTH: Ed = ['base', 'base+bw'];
const CORE: Ed = ['base'];
const BW: Ed = ['base+bw'];

const SCAN: Meta = { provenance: 'owner-verified', source: 'VASSAL building token scans (front/back)' };
const PRINTED: Meta = { provenance: 'owner-verified', source: 'Faction Sheet scan (pre-printed level-1 building)' };
const CORE_COST: Meta = {
  provenance: 'placeholder', source: 'StarCraft_rules.pdf (unlocks); cost reuses BW token of same level',
  notes: ['core-only token cost not scanned'],
} as const;

interface Row { id: string; race: Race; type: string; level: 1 | 2 | 3; ed: Ed; unlocks: UnitType[]; min: number; gas: number; meta: BuildingDef['meta'] }

const ROWS: Row[] = [
  // ---- Terran ----
  { id: 'terran-barracks-1', race: 'terran', type: 'barracks', level: 1, ed: BOTH, unlocks: ['marine'], min: 0, gas: 0, meta: PRINTED },
  { id: 'terran-barracks-2-core', race: 'terran', type: 'barracks', level: 2, ed: CORE, unlocks: ['marine', 'firebat'], min: 1, gas: 1, meta: CORE_COST },
  { id: 'terran-barracks-3-core', race: 'terran', type: 'barracks', level: 3, ed: CORE, unlocks: ['marine', 'firebat', 'ghost'], min: 1, gas: 0, meta: CORE_COST },
  { id: 'terran-barracks-2', race: 'terran', type: 'barracks', level: 2, ed: BW, unlocks: ['marine', 'firebat', 'medic'], min: 1, gas: 1, meta: SCAN },
  { id: 'terran-barracks-3', race: 'terran', type: 'barracks', level: 3, ed: BW, unlocks: ['marine', 'firebat', 'medic', 'ghost'], min: 1, gas: 0, meta: SCAN },
  { id: 'terran-factory-1', race: 'terran', type: 'factory', level: 1, ed: BOTH, unlocks: ['vulture'], min: 2, gas: 0, meta: SCAN },
  { id: 'terran-factory-2', race: 'terran', type: 'factory', level: 2, ed: BOTH, unlocks: ['vulture', 'goliath'], min: 1, gas: 1, meta: SCAN },
  { id: 'terran-factory-3', race: 'terran', type: 'factory', level: 3, ed: BOTH, unlocks: ['vulture', 'goliath', 'siege-tank'], min: 1, gas: 1, meta: SCAN },
  { id: 'terran-starport-1-core', race: 'terran', type: 'starport', level: 1, ed: CORE, unlocks: ['wraith'], min: 1, gas: 1, meta: CORE_COST },
  { id: 'terran-starport-2-core', race: 'terran', type: 'starport', level: 2, ed: CORE, unlocks: ['wraith', 'science-vessel'], min: 1, gas: 1, meta: CORE_COST },
  { id: 'terran-starport-3-core', race: 'terran', type: 'starport', level: 3, ed: CORE, unlocks: ['wraith', 'science-vessel', 'battlecruiser'], min: 1, gas: 1, meta: CORE_COST },
  { id: 'terran-starport-1', race: 'terran', type: 'starport', level: 1, ed: BW, unlocks: ['wraith'], min: 1, gas: 1, meta: SCAN },
  { id: 'terran-starport-2', race: 'terran', type: 'starport', level: 2, ed: BW, unlocks: ['wraith', 'science-vessel', 'valkyrie'], min: 1, gas: 1, meta: SCAN },
  { id: 'terran-starport-3', race: 'terran', type: 'starport', level: 3, ed: BW, unlocks: ['wraith', 'science-vessel', 'valkyrie', 'battlecruiser'], min: 1, gas: 1, meta: SCAN },

  // ---- Zerg (identical tokens in both modes) ----
  { id: 'zerg-spawning-pool-1', race: 'zerg', type: 'spawning-pool', level: 1, ed: BOTH, unlocks: ['zergling'], min: 0, gas: 0, meta: PRINTED },
  { id: 'zerg-spawning-pool-2', race: 'zerg', type: 'spawning-pool', level: 2, ed: BOTH, unlocks: ['zergling', 'hydralisk'], min: 1, gas: 0, meta: SCAN },
  { id: 'zerg-spawning-pool-3', race: 'zerg', type: 'spawning-pool', level: 3, ed: BOTH, unlocks: ['zergling', 'hydralisk', 'ultralisk'], min: 2, gas: 0, meta: SCAN },
  { id: 'zerg-queens-nest-1', race: 'zerg', type: 'queens-nest', level: 1, ed: BOTH, unlocks: ['queen'], min: 0, gas: 1, meta: SCAN },
  { id: 'zerg-queens-nest-2', race: 'zerg', type: 'queens-nest', level: 2, ed: BOTH, unlocks: ['queen', 'defiler'], min: 1, gas: 1, meta: SCAN },
  { id: 'zerg-spire-1', race: 'zerg', type: 'spire', level: 1, ed: BOTH, unlocks: ['scourge'], min: 2, gas: 0, meta: SCAN },
  { id: 'zerg-spire-2', race: 'zerg', type: 'spire', level: 2, ed: BOTH, unlocks: ['scourge', 'mutalisk'], min: 1, gas: 1, meta: SCAN },

  // ---- Protoss ----
  { id: 'protoss-gateway-1', race: 'protoss', type: 'gateway', level: 1, ed: BOTH, unlocks: ['zealot'], min: 0, gas: 0, meta: PRINTED },
  { id: 'protoss-gateway-2-core', race: 'protoss', type: 'gateway', level: 2, ed: CORE, unlocks: ['zealot', 'dragoon'], min: 1, gas: 0, meta: CORE_COST },
  { id: 'protoss-gateway-3-core', race: 'protoss', type: 'gateway', level: 3, ed: CORE, unlocks: ['zealot', 'dragoon', 'high-templar'], min: 2, gas: 0, meta: CORE_COST },
  { id: 'protoss-gateway-2', race: 'protoss', type: 'gateway', level: 2, ed: BW, unlocks: ['zealot', 'dragoon'], min: 1, gas: 0, meta: SCAN },
  { id: 'protoss-gateway-3', race: 'protoss', type: 'gateway', level: 3, ed: BW, unlocks: ['zealot', 'dragoon', 'dark-templar', 'high-templar'], min: 2, gas: 0, meta: SCAN },
  { id: 'protoss-robotics-1-core', race: 'protoss', type: 'robotics', level: 1, ed: CORE, unlocks: ['reaver'], min: 0, gas: 1, meta: CORE_COST },
  { id: 'protoss-robotics-1', race: 'protoss', type: 'robotics', level: 1, ed: BW, unlocks: ['corsair'], min: 0, gas: 1, meta: SCAN },
  { id: 'protoss-robotics-2', race: 'protoss', type: 'robotics', level: 2, ed: BW, unlocks: ['corsair', 'reaver'], min: 1, gas: 1, meta: SCAN },
  { id: 'protoss-stargate-1', race: 'protoss', type: 'stargate', level: 1, ed: BOTH, unlocks: ['scout'], min: 1, gas: 1, meta: SCAN },
  { id: 'protoss-stargate-2', race: 'protoss', type: 'stargate', level: 2, ed: BOTH, unlocks: ['scout', 'arbiter'], min: 1, gas: 1, meta: SCAN },
  { id: 'protoss-stargate-3', race: 'protoss', type: 'stargate', level: 3, ed: BOTH, unlocks: ['scout', 'arbiter', 'carrier'], min: 1, gas: 1, meta: SCAN },
];

export const BUILDINGS: Record<string, BuildingDef> = Object.fromEntries(ROWS.map((r) => [r.id, {
  id: r.id, race: r.race,
  expansion: r.ed.length === 1 && r.ed[0] === 'base+bw' ? 'bw' : 'base',
  editions: r.ed, buildingType: r.type, level: r.level, unlocks: r.unlocks,
  cost: { minerals: r.min, gas: r.gas }, meta: r.meta,
} satisfies BuildingDef]));
