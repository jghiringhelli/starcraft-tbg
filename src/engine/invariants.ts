// Engine invariants (root §6 Verifiable). Cheap structural checks the sim asserts every round.
import type { GameState } from './types';
import { areasOf } from './board';
import { freeRouteSlots, normalRoutesLeft } from './routeSlots';
import { forcedRouteKeys } from './galaxyGeometry';

export function checkInvariants(s: GameState): void {
  for (const p of Object.values(s.planets)) {
    for (const a of areasOf(p)) {
      // p.25 "Unit Limits During Movement": an attacker may bring the unit limit plus two, and the
      // defending units do not count toward it — so the cap holds per faction, not per area.
      const perFaction = new Map<string, number>();
      for (const o of a.occupants) perFaction.set(o.faction, (perFaction.get(o.faction) ?? 0) + 1);
      for (const [fid, n] of perFaction) {
        if (n > a.unitLimit + 2) throw new Error(`area ${a.id}: ${fid} exceeds unit limit + 2 (${n}/${a.unitLimit})`);
      }
      // Only one faction may own the base in an area.
      const bases = new Set(a.occupants.filter((o) => o.faction === a.base).map((o) => o.faction));
      if (a.base && bases.size > 1) throw new Error(`area ${a.id} has conflicting base ownership`);
      // Team Play: "Players may not attack their teammates, nor move into areas controlled by
      // their teammates" — no area should ever hold both a base/occupants of two different
      // members of the same team simultaneously (see engine/game.ts::teammateControlsArea).
      if (s.teams) {
        const teamsPresent = new Set(
          [...(a.base ? [a.base] : []), ...a.occupants.map((o) => o.faction)]
            .map((id) => s.teams![id])
            .filter((t): t is number => t !== undefined),
        );
        const factionsPresent = new Set([...(a.base ? [a.base] : []), ...a.occupants.map((o) => o.faction)]);
        if (teamsPresent.size < factionsPresent.size) {
          throw new Error(`area ${a.id} has two different factions from the same team co-occupying`);
        }
      }
    }
  }
  for (const f of Object.values(s.factions)) {
    if (f.workerPool < 0 || f.unavailableWorkers < 0) {
      throw new Error(`faction ${f.id} has negative workers`);
    }
    if (f.conquest < 0) throw new Error(`faction ${f.id} has negative conquest`);
  }
  // Each route end occupies one of the planet tile's die-cut navigation-route slots.
  for (const id of Object.keys(s.planets)) {
    if (freeRouteSlots(id, s.routes) < 0) throw new Error(`planet ${id} holds more route ends than its navigation route slots`);
  }
  if (normalRoutesLeft(s.mode, s.routes) < 0) throw new Error('more normal navigation routes than the box holds');
  // The normal routes are exactly the ones the tiles' facing slots force (galaxyGeometry.ts).
  if (s.galaxyLayout) {
    const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
    const actual = new Set(s.routes.filter((r) => r.kind === 'normal').map((r) => key(r.a, r.b)));
    const forced = forcedRouteKeys(s.galaxyLayout);
    if (actual.size !== forced.size || [...forced].some((k) => !actual.has(k))) {
      throw new Error('normal navigation routes do not match the facing slots of the placed planet tiles');
    }
  }
}
