// Faction catalog: six factions (two per race). Special victory objectives are
// paraphrased effect keys (never verbatim card/sheet prose) resolved in src/engine/victory.
import type { FactionDef } from '../engine/types';

const RB = { provenance: 'rulebook', source: 'StarCraft_rules.pdf' } as const;

export const FACTIONS: Record<string, FactionDef> = {
  raynor: {
    id: 'raynor', race: 'terran', color: 'blue', leader: 'Jim Raynor',
    startBuildLimit: 2, handLimit: 8, startBuilding: 'terran-barracks-1',
    specialObjective: 'raynor-objective', meta: RB,
  },
  mengsk: {
    id: 'mengsk', race: 'terran', color: 'red', leader: 'Arcturus Mengsk',
    startBuildLimit: 2, handLimit: 8, startBuilding: 'terran-barracks-1',
    specialObjective: 'mengsk-objective', meta: RB,
  },
  tassadar: {
    id: 'tassadar', race: 'protoss', color: 'yellow', leader: 'Tassadar',
    startBuildLimit: 2, handLimit: 6, startBuilding: 'protoss-gateway-1',
    specialObjective: 'tassadar-objective', meta: RB,
  },
  aldaris: {
    id: 'aldaris', race: 'protoss', color: 'orange', leader: 'Aldaris',
    startBuildLimit: 2, handLimit: 6, startBuilding: 'protoss-gateway-1',
    // Aldaris raises rivals' normal-victory threshold to 20 and wins the endgame — see victory.ts.
    specialObjective: 'aldaris-objective', meta: RB,
  },
  kerrigan: {
    id: 'kerrigan', race: 'zerg', color: 'purple', leader: 'The Queen of Blades',
    startBuildLimit: 2, handLimit: 6, startBuilding: 'zerg-spawning-pool-1',
    specialObjective: 'kerrigan-objective', meta: RB,
  },
  overmind: {
    id: 'overmind', race: 'zerg', color: 'green', leader: 'The Overmind',
    startBuildLimit: 2, handLimit: 6, startBuilding: 'zerg-spawning-pool-1',
    specialObjective: 'overmind-objective', meta: RB,
  },
};
