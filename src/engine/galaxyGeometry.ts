// Physical galaxy geometry for "Setting Up the Galaxy" (StarCraft_rules.pdf.txt p.8-9).
//
// Every planet tile has its navigation-route slots (die-cut notches) at fixed compass points
// (`PLANETS[id].slotSides`, read off the tile art) and every normal navigation route is the same
// fixed-length piece, so two tiles joined by a normal route always sit one grid step apart: the
// galaxy is a square grid of tiles. A placement is therefore exactly what the rulebook lets the
// player decide — WHERE the tile goes (a cell next to the galaxy) and its ORIENTATION (a quarter
// turn) — and the routes follow from it:
//   "must place this planet adjacent to the planet already on the table, in whatever orientation
//    he chooses, as long as the new planet can connect to the planet already on the table"
//   "If two planets are placed on the table such that a normal navigation route could connect
//    them, such a navigation route must be placed" (Forced Navigation Route Placement)
// A normal route can connect two tiles exactly when they are orthogonal neighbours with a slot
// facing each other; every such pair is connected (forced), and at least one must exist. The box
// holds 15 normal routes (20 with Brood War), so a placement needing more than remain is not
// physically possible.
import { PLANETS } from '../data/planets';
import type { Mode, PlanetId, RouteState } from './types';
import { normalRoutesLeft } from './routeSlots';

export type Side = 'N' | 'E' | 'S' | 'W';
export const SIDES: readonly Side[] = ['N', 'E', 'S', 'W'];
const DELTA: Record<Side, [number, number]> = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };
const OPPOSITE: Record<Side, Side> = { N: 'S', E: 'W', S: 'N', W: 'E' };

/** A tile on the table: grid cell (y grows southwards) and quarter turns clockwise (0-3). */
export interface TilePlacement { x: number; y: number; rot: number }
export type GalaxyLayout = Record<PlanetId, TilePlacement>;
export interface PlacementOption extends TilePlacement {
  /** Already-placed planets the forced normal routes connect it to. */
  connects: PlanetId[];
}

/** The compass sides holding `planet`'s slots once turned `rot` quarter turns clockwise. */
export function slotSidesAt(planet: PlanetId, rot: number): Side[] {
  return (PLANETS[planet]?.slotSides ?? []).map((s) => SIDES[(SIDES.indexOf(s) + rot) % 4]!);
}

function occupantAt(layout: GalaxyLayout, x: number, y: number): PlanetId | undefined {
  for (const [id, t] of Object.entries(layout)) if (t.x === x && t.y === y) return id;
  return undefined;
}

/** The planets a tile at (x, y) turned `rot` would be forced to connect to. */
export function forcedConnections(layout: GalaxyLayout, planet: PlanetId, x: number, y: number, rot: number): PlanetId[] {
  const out: PlanetId[] = [];
  for (const side of slotSidesAt(planet, rot)) {
    const [dx, dy] = DELTA[side];
    const other = occupantAt(layout, x + dx, y + dy);
    if (other && slotSidesAt(other, layout[other]!.rot).includes(OPPOSITE[side])) out.push(other);
  }
  return out;
}

/** Every legal (cell, orientation) for `planet`; the galaxy's first tile goes to (0, 0). */
export function legalPlacements(mode: Mode, layout: GalaxyLayout, routes: readonly RouteState[], planet: PlanetId): PlacementOption[] {
  const placed = Object.values(layout);
  if (placed.length === 0) return [0, 1, 2, 3].map((rot) => ({ x: 0, y: 0, rot, connects: [] }));
  const routesLeft = normalRoutesLeft(mode, routes);
  const cells = new Map<string, [number, number]>();
  for (const t of placed) {
    for (const s of SIDES) {
      const [dx, dy] = DELTA[s];
      const [x, y] = [t.x + dx, t.y + dy];
      if (!occupantAt(layout, x, y)) cells.set(`${x},${y}`, [x, y]);
    }
  }
  const out: PlacementOption[] = [];
  for (const [x, y] of cells.values()) {
    for (let rot = 0; rot < 4; rot++) {
      const connects = forcedConnections(layout, planet, x, y, rot);
      if (connects.length >= 1 && connects.length <= routesLeft) out.push({ x, y, rot, connects });
    }
  }
  return out;
}

/** The side of `from` facing its orthogonal neighbour `to` (undefined if not neighbours). */
export function sideFacing(from: TilePlacement, to: TilePlacement): Side | undefined {
  return SIDES.find((s) => from.x + DELTA[s][0] === to.x && from.y + DELTA[s][1] === to.y);
}

/** Normal routes that the geometry forces between placed tiles, as unordered `a|b` keys. */
export function forcedRouteKeys(layout: GalaxyLayout): Set<string> {
  const keys = new Set<string>();
  const ids = Object.keys(layout);
  for (const a of ids) {
    for (const b of ids) {
      if (a >= b) continue;
      const side = sideFacing(layout[a]!, layout[b]!);
      if (side && slotSidesAt(a, layout[a]!.rot).includes(side) && slotSidesAt(b, layout[b]!.rot).includes(OPPOSITE[side])) {
        keys.add(`${a}|${b}`);
      }
    }
  }
  return keys;
}
