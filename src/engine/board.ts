// Board query helpers (pure reads). Used by orders, combat, ai, victory.
import type { GameState, FactionId, PlanetId, PlanetState, AreaState } from './types';

export function areasOf(p: PlanetState): AreaState[] {
  return Object.values(p.areas);
}

export function factionHasPresence(s: GameState, seat: FactionId, planet: PlanetId): boolean {
  const p = s.planets[planet];
  if (!p) return false;
  // "An area only containing an installation is considered to be controlled by the player who
  // owns the installation" (sc_bw_rules.pdf.txt "Installations" p.9) — an owned installation
  // alone (no base, no occupants there) still counts as presence on the planet, e.g. so a Zerg
  // player can place a Build order on a planet where their only foothold is an Infested Command
  // Center.
  return areasOf(p).some((a) => a.base === seat || a.installation?.faction === seat || a.occupants.some((o) => o.faction === seat));
}

export function adjacentPlanets(s: GameState, planet: PlanetId): PlanetId[] {
  const out: PlanetId[] = [];
  for (const r of s.routes) {
    if (r.a === planet) out.push(r.b);
    else if (r.b === planet) out.push(r.a);
  }
  return out;
}

// A seat may place an order on a planet where it has presence, or adjacent to one it does.
export function planetsOrderable(s: GameState, seat: FactionId): PlanetId[] {
  const ids = Object.keys(s.planets);
  const withPresence = new Set(ids.filter((p) => factionHasPresence(s, seat, p)));
  const orderable = new Set<PlanetId>(withPresence);
  for (const p of withPresence) for (const adj of adjacentPlanets(s, p)) orderable.add(adj);
  return [...orderable];
}

export function factionHasBase(s: GameState, seat: FactionId, planet: PlanetId): boolean {
  const p = s.planets[planet];
  return !!p && areasOf(p).some((a) => a.base === seat);
}

export function controlsArea(a: AreaState, seat: FactionId): boolean {
  // Same "installation-only control" rule as factionHasPresence — an owned installation (base
  // or enemy's) counts toward control/enemy-presence just like a base does.
  const enemy = a.occupants.some((o) => o.faction !== seat) || (a.base !== undefined && a.base !== seat)
    || (a.installation !== undefined && a.installation.faction !== seat);
  const friendly = a.base === seat || a.installation?.faction === seat || a.occupants.some((o) => o.faction === seat);
  return friendly && !enemy;
}

export function isEliminated(s: GameState, seat: FactionId): boolean {
  for (const p of Object.values(s.planets)) {
    for (const a of areasOf(p)) {
      if (a.base === seat) return false;
      if (a.occupants.some((o) => o.faction === seat)) return false;
    }
  }
  return true;
}

// Component Limits (StarCraft_rules.pdf.txt p.21-22): total count of `unitType` belonging to
// `seat` currently anywhere on the map (every planet/area), used to enforce each unit type's
// physical-figure cap (`UnitDef.figureLimit`) — a whole-map cap, distinct from the per-area
// `unitLimit` and per-Build-order `unitBuildLimit`. Mind-controlled units (BW) still belong to
// their original owner's figure pool (`mindControlledFrom`), not the controller's.
export function unitsInPlay(s: GameState, seat: FactionId, unitType: string): number {
  let n = 0;
  for (const p of Object.values(s.planets)) {
    for (const a of areasOf(p)) {
      for (const o of a.occupants) if ((o.mindControlledFrom ?? o.faction) === seat && o.unitType === unitType) n += 1;
    }
  }
  // Units stored on a Leadership card (Conclave Fleet / Covert Operations) are built figures too.
  for (const units of Object.values(s.factions[seat]?.leadership?.cardUnits ?? {})) {
    for (const o of units) if (o.unitType === unitType) n += 1;
  }
  return n;
}

// Team Play variant (StarCraft_rules.pdf.txt "Team Play Variant"): teammates other than `seat`
// on the same team, or an empty array in standard (non-team) games or if `seat` has no team.
export function teammatesOf(s: GameState, seat: FactionId): FactionId[] {
  const team = s.teams?.[seat];
  if (team === undefined) return [];
  return Object.keys(s.factions).filter(
    (id) => id !== seat && s.teams?.[id as FactionId] === team,
  ) as FactionId[];
}

export function isTeammate(s: GameState, a: FactionId, b: FactionId): boolean {
  if (a === b) return false;
  const team = s.teams?.[a];
  return team !== undefined && team === s.teams?.[b];
}

// "A player's teammate's areas are considered enemy areas for all game purposes" but "Players
// may not attack their teammates, nor move into areas controlled by their teammates" — so a
// teammate-controlled area (base or any occupant belonging to a teammate) must be excluded
// entirely from legal move/attack targets, not merely treated as a non-hostile destination.
export function teammateControlsArea(s: GameState, a: AreaState, seat: FactionId): boolean {
  const mates = teammatesOf(s, seat);
  if (mates.length === 0) return false;
  return mates.includes(a.base as FactionId) || mates.includes(a.installation?.faction as FactionId) || a.occupants.some((o) => mates.includes(o.faction));
}
