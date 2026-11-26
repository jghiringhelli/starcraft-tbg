// Real planet-tile catalog: the 12 base-game tiles + 6 Brood War tiles, hand-transcribed from
// the full-resolution tile art in vmod_extracted/images/*.png (referenced by name in
// buildFile.xml). Each area's yield type, resource amount / conquest value, and unit limit are
// read directly off the tile art; provenance is 'owner-verified' (visual transcription from the
// physical component's own artwork, not paraphrased rules text).
//
// Known limitations (disclosed per root §1 auditability, not silently assumed):
//  - A few unit-limit counts (Moria's five areas in particular, and the exact area assigned as
//    Avernus Station's flying-unit-limit area) were read from a small VASSAL PNG and could not be
//    zoomed to full certainty. These are flagged `notes` on the affected planet. Recommend a spot
//    check against the physical tiles before treating them as final for competitive balance.
//  - `limitType` ('ground' | 'flying') areas are called out by name in sc_bw_rules.pdf.txt
//    (Avernus Station, "Unit Limit Areas") but the exact glyph distinguishing a ground-only vs.
//    flying-only icon from a plain unit-limit icon could not be resolved at the source image's
//    resolution. Until verified, all areas default to `limitType: 'any'`; Avernus Station's gas
//    area is tentatively marked `flying` per the rulebook's own worked example (best-effort, not
//    a rules invention — see notes).
//  - Physical galaxy assembly: each tile's navigation-route slot COUNT (`routeSlots`) is read off
//    the die-cut edge notches in the tile art (e.g. Abaddon 2, Antiga Prime 3, Helios 4) and
//    enforced — every route end (normal or z-axis) occupies one slot (StarCraft_rules.pdf.txt
//    p.9 step 5: "fits into any available navigation route slot"). The notches' compass
//    POSITIONS (`slotSides`) are read off the same art; they decide which tiles can face each
//    other on the table and therefore the forced routes (src/engine/galaxyGeometry.ts).

import type { AreaId, Expansion, PlanetId } from '../engine/types';

const TILE = { provenance: 'owner-verified', source: 'vmod_extracted/images/*.png (tile art)' } as const;

export interface AreaSpec {
  yields: 'minerals' | 'gas' | 'conquest' | 'none';
  amount: number;                          // resource capacity, or conquest point value; 0 for strategic-only
  unitLimit: number;
  limitType: 'any' | 'ground' | 'flying';
  strategic: boolean;                      // BW gold-hexagon area
}

export interface PlanetSpec {
  id: PlanetId;
  name: string;
  expansion: Expansion;
  large: boolean;                          // Moria: 5 areas, no adjacency restriction among them
  /** Navigation-route slots (edge notches) die-cut into the tile; each route end occupies one. */
  routeSlots: number;
  /** Where those notches sit on the tile, with its name banner at the bottom (N = top). The notches
   * are at the four compass points, so tiles joined by a (fixed-length) normal route lie on a grid. */
  slotSides: ('N' | 'E' | 'S' | 'W')[];
  areas: AreaSpec[];
  meta: typeof TILE;
  notes?: string[];
}

function area(
  yields: AreaSpec['yields'], amount: number, unitLimit: number,
  extra?: Partial<Pick<AreaSpec, 'limitType' | 'strategic'>>,
): AreaSpec {
  return { yields, amount, unitLimit, limitType: 'any', strategic: false, ...extra };
}

export const PLANETS: Record<PlanetId, PlanetSpec> = {
  // ---- Base game (12) ----
  tarsonis: {
    id: 'tarsonis', name: 'Tarsonis', expansion: 'base', large: false, routeSlots: 3, slotSides: ['N', 'S', 'W'], meta: TILE,
    areas: [area('conquest', 1, 3), area('minerals', 2, 3), area('gas', 2, 3)],
  },
  'antiga-prime': {
    id: 'antiga-prime', name: 'Antiga Prime', expansion: 'base', large: false, routeSlots: 3, slotSides: ['N', 'S', 'W'], meta: TILE,
    areas: [area('gas', 2, 3), area('minerals', 2, 3), area('conquest', 1, 3)],
  },
  abaddon: {
    id: 'abaddon', name: 'Abaddon', expansion: 'base', large: false, routeSlots: 2, slotSides: ['E', 'W'], meta: TILE,
    areas: [area('minerals', 3, 4), area('conquest', 1, 6)],
  },
  'bhekar-ro': {
    id: 'bhekar-ro', name: 'Bhekar Ro', expansion: 'base', large: false, routeSlots: 2, slotSides: ['N', 'S'], meta: TILE,
    areas: [area('minerals', 2, 2), area('minerals', 1, 3), area('gas', 3, 4)],
  },
  braken: {
    id: 'braken', name: 'Braken', expansion: 'base', large: false, routeSlots: 2, slotSides: ['N', 'E'], meta: TILE,
    areas: [area('conquest', 1, 4), area('minerals', 1, 2), area('gas', 2, 3)],
  },
  'chau-sara': {
    id: 'chau-sara', name: 'Chau Sara', expansion: 'base', large: false, routeSlots: 2, slotSides: ['N', 'W'], meta: TILE,
    areas: [area('conquest', 1, 2), area('minerals', 2, 3), area('gas', 1, 4)],
  },
  'dylar-iv': {
    id: 'dylar-iv', name: 'Dylar IV', expansion: 'base', large: false, routeSlots: 4, slotSides: ['N', 'E', 'S', 'W'], meta: TILE,
    areas: [area('conquest', 1, 2), area('minerals', 2, 2), area('minerals', 2, 2), area('gas', 2, 2)],
    notes: ['All four unit-limit icon clusters read as 2 at source resolution; low confidence these are not 2/3 split.'],
  },
  halcyon: {
    id: 'halcyon', name: 'Halcyon', expansion: 'base', large: false, routeSlots: 2, slotSides: ['N', 'S'], meta: TILE,
    areas: [area('conquest', 1, 3), area('minerals', 2, 3), area('gas', 1, 4)],
  },
  helios: {
    id: 'helios', name: 'Helios', expansion: 'base', large: false, routeSlots: 4, slotSides: ['N', 'E', 'S', 'W'], meta: TILE,
    areas: [area('minerals', 2, 4), area('conquest', 1, 2), area('conquest', 1, 2), area('gas', 1, 3)],
  },
  'paladino-belt': {
    id: 'paladino-belt', name: 'Paladino Belt', expansion: 'base', large: false, routeSlots: 4, slotSides: ['N', 'E', 'S', 'W'], meta: TILE,
    areas: [area('minerals', 1, 3), area('conquest', 1, 2), area('conquest', 1, 3), area('minerals', 2, 3)],
  },
  pridewater: {
    id: 'pridewater', name: 'Pridewater', expansion: 'base', large: false, routeSlots: 3, slotSides: ['N', 'S', 'W'], meta: TILE,
    areas: [area('minerals', 3, 4), area('minerals', 1, 3), area('gas', 2, 4)],
  },
  torus: {
    id: 'torus', name: 'Torus', expansion: 'base', large: false, routeSlots: 4, slotSides: ['N', 'E', 'S', 'W'], meta: TILE,
    areas: [area('minerals', 1, 2), area('gas', 2, 3), area('conquest', 2, 2), area('minerals', 1, 2)],
  },

  // ---- Brood War (6) ----
  'avernus-station': {
    id: 'avernus-station', name: 'Avernus Station', expansion: 'bw', large: false, routeSlots: 3, slotSides: ['N', 'E', 'W'], meta: TILE,
    areas: [
      area('gas', 3, 4, { limitType: 'flying' }),
      area('minerals', 1, 4),
      area('conquest', 1, 2),
    ],
    notes: [
      'sc_bw_rules.pdf.txt names Avernus Station as the worked example for flying unit-limit ' +
      'areas ("...except for those with flying unit limit icons"); which of its 3 areas carries ' +
      'the flying icon could not be confirmed pixel-for-pixel, so the gas area is a best-effort ' +
      'placement pending verification against the physical tile.',
    ],
  },
  'erebus-station': {
    id: 'erebus-station', name: 'Erebus Station', expansion: 'bw', large: false, routeSlots: 2, slotSides: ['E', 'W'], meta: TILE,
    areas: [area('conquest', 2, 3), area('none', 0, 4, { strategic: true })],
  },
  'gehenna-station': {
    id: 'gehenna-station', name: 'Gehenna Station', expansion: 'bw', large: false, routeSlots: 2, slotSides: ['N', 'S'], meta: TILE,
    areas: [area('none', 0, 2, { strategic: true }), area('minerals', 2, 3), area('gas', 2, 3)],
  },
  hydrax: {
    id: 'hydrax', name: 'Hydrax', expansion: 'bw', large: false, routeSlots: 4, slotSides: ['N', 'E', 'S', 'W'], meta: TILE,
    areas: [
      area('minerals', 2, 3), area('conquest', 1, 2),
      area('none', 0, 3, { strategic: true }), area('gas', 3, 2),
    ],
  },
  moria: {
    id: 'moria', name: 'Moria', expansion: 'bw', large: true, routeSlots: 4, slotSides: ['N', 'E', 'S', 'W'], meta: TILE,
    areas: [
      area('minerals', 1, 3), area('gas', 2, 2), area('gas', 1, 2),
      area('minerals', 2, 1), area('conquest', 1, 2),
    ],
    notes: [
      'The five unit-limit counts (esp. the satellite conquest area and the amount-2 minerals ' +
      'area at limit 1) are lower-confidence reads of a small source image; spot-check against ' +
      'the physical "Moria" tile before relying on them for balance.',
    ],
  },
  'vyctor-v': {
    id: 'vyctor-v', name: 'Vyctor V', expansion: 'bw', large: false, routeSlots: 3, slotSides: ['E', 'S', 'W'], meta: TILE,
    areas: [area('conquest', 2, 3), area('gas', 1, 4)],
  },
};

export function planetIdsFor(mode: 'base' | 'base+bw'): PlanetId[] {
  const all = Object.values(PLANETS);
  return all.filter((p) => p.expansion === 'base' || mode === 'base+bw').map((p) => p.id);
}

export function areaIdsFor(planetId: PlanetId): AreaId[] {
  const spec = PLANETS[planetId]!;
  return spec.areas.map((_, slot) => `${planetId}:${slot}`);
}
