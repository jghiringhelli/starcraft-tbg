// Catalog assembly. Buildings come from the explicit token catalog (src/data/buildings.ts);
// units from the Faction Sheet catalog (src/data/units.ts).
import type { Catalog } from '../engine/types';
import { UNITS } from './units';
import { BUILDINGS } from './buildings';
import { MODULES } from './modules';
import { FACTIONS } from './factions';

export const CATALOG: Catalog = {
  units: UNITS,
  buildings: BUILDINGS,
  modules: MODULES,
  factions: FACTIONS,
};

export function unitsFor(mode: 'base' | 'base+bw') {
  return Object.values(UNITS).filter((u) => mode === 'base+bw' || u.expansion === 'base');
}
