// Module catalog. Base: supply, R&D, air-support. Brood War: defensive, assist, offensive.
// Base-game costs are printed on the token backs (read from the VASSAL module's token-back art:
// Supply 1 mineral, R&D 2 minerals, Air Support 3 minerals, identical for every race). Brood War
// gas costs are stated in sc_bw_rules.pdf "New Modules" (and match the BW token backs).
// `tokens`: copies per faction in the box (VASSAL piece counts: Terran/Protoss 3 Supply, 3 R&D,
// 1 Air Support; Zerg 3 R&D, 1 Air Support; BW adds one of each new module per faction) — "A
// player may only build as many modules as there are module spaces on his Faction Sheet".
import type { ModuleDef, Race } from '../engine/types';

const races: Race[] = ['terran', 'protoss', 'zerg'];

// Brood War per-race gas costs, stated in the expansion rulebook.
const BW_GAS: Record<'defensive' | 'assist' | 'offensive', Record<Race, number>> = {
  defensive: { zerg: 2, terran: 2, protoss: 1 },
  assist:    { zerg: 2, terran: 1, protoss: 2 },
  offensive: { zerg: 1, terran: 2, protoss: 2 },
};

const defs: ModuleDef[] = [];

for (const race of races) {
  // Base modules (Zerg has no supply module — build limit is derived from building types).
  if (race !== 'zerg') {
    defs.push({
      id: `${race}-supply`, race, expansion: 'base', kind: 'supply',
      cost: { minerals: 1, gas: 0 }, effect: 'supply+1', tokens: 3,
      meta: { provenance: 'owner-verified', source: 'module token back (VASSAL module art)' },
    });
  }
  defs.push({
    id: `${race}-rnd`, race, expansion: 'base', kind: 'rnd',
    cost: { minerals: 2, gas: 0 }, effect: 'special-order+1', tokens: 3,
    meta: { provenance: 'owner-verified', source: 'module token back (VASSAL module art)' },
  });
  defs.push({
    id: `${race}-air-support`, race, expansion: 'base', kind: 'air-support',
    cost: { minerals: 3, gas: 0 }, effect: 'air-support', tokens: 1,
    meta: { provenance: 'owner-verified', source: 'module token back (VASSAL module art)' },
  });
  // Brood War modules.
  for (const kind of ['defensive', 'assist', 'offensive'] as const) {
    defs.push({
      id: `${race}-${kind}`, race, expansion: 'bw', kind,
      cost: { minerals: 0, gas: BW_GAS[kind][race] }, effect: `bw-${kind}`, tokens: 1,
      meta: { provenance: 'rulebook', source: 'sc_bw_rules.pdf New Modules' },
    });
  }
}

export const MODULES: Record<string, ModuleDef> = Object.fromEntries(defs.map((m) => [m.id, m]));
