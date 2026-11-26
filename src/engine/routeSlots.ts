// Navigation-route slot accounting for "Setting Up the Galaxy" (StarCraft_rules.pdf.txt p.8-9).
//
// Physical facts enforced (component-faithful):
//  - Every planet tile has a fixed number of navigation-route slots (die-cut edge notches,
//    `PLANETS[id].routeSlots`, read off the tile art). Each end of a route — normal or z-axis —
//    occupies one slot, so a planet never holds more route ends than it has slots.
//  - The box holds 15 normal navigation routes (StarCraft_rules p.3 component list); Brood War
//    adds 5 more, "mixed into the pool of existing components" (sc_bw_rules components, p.4).
//  - Z-axis step 5: "If there are insufficient available slots for a player to legally place both
//    ends of his navigation route, then neither end is placed, and the player returns the
//    navigation route tokens to the game box without placing them."
//
// Which slots face each other on the table (and so which normal routes are forced) is decided by
// the tiles' geometry — see galaxyGeometry.ts.
import { PLANETS } from '../data/planets';
import type { Mode, PlanetId, RouteState } from './types';

export function normalRouteComponents(mode: Mode): number {
  return mode === 'base+bw' ? 20 : 15;
}

export function usedRouteSlots(planet: PlanetId, routes: readonly RouteState[]): number {
  return routes.reduce((n, r) => n + (r.a === planet ? 1 : 0) + (r.b === planet ? 1 : 0), 0);
}

export function freeRouteSlots(planet: PlanetId, routes: readonly RouteState[]): number {
  return (PLANETS[planet]?.routeSlots ?? 0) - usedRouteSlots(planet, routes);
}

export function normalRoutesLeft(mode: Mode, routes: readonly RouteState[]): number {
  return normalRouteComponents(mode) - routes.filter((r) => r.kind === 'normal').length;
}

/** Placed planets that can still take a route end. */
export function planetsWithFreeSlots(placed: readonly PlanetId[], routes: readonly RouteState[]): PlanetId[] {
  return placed.filter((p) => freeRouteSlots(p, routes) > 0);
}

/** Step 5: a z-axis route can be placed only if two distinct planets each have a free slot. */
export function canPlaceZAxisRoute(placed: readonly PlanetId[], routes: readonly RouteState[]): boolean {
  return planetsWithFreeSlots(placed, routes).length >= 2;
}
