// Move-by-move Mobilize planner for AI seats (spec/ai.md §3). Answers the engine's `mobilizeMove`
// choice — the exact option list a human gets — one move per call, then 'done'.
//
// Plan, re-derived from the live board at every step:
//   1. Attack: if one enemy area can be hit with clearly superior numbers/cost (public info only:
//      units on the board, enemy guard token), commit the strongest spare units into it.
//   2. Spread: occupy the most valuable uncontrolled friendly/empty areas with one cheap unit each.
//   3. Keep a unit behind in every controlled non-base area worth holding (leaving it empty gives
//      up its conquest points / resource card at Regrouping).
import type { GameState, FactionId, AreaState } from '../engine/types';
import type { MobilizeMoveOption } from '../engine/game';
import { controlsArea, isTeammate } from '../engine/board';
import { CATALOG } from '../data/catalog';
import { areaWorth, keepBackIn } from './evaluate';

const unitKey = (k: string) => k.replace('*', '');
export function unitStrength(unitType: string): number {
  const u = CATALOG.units[unitKey(unitType)];
  return 1 + (u ? u.cost.minerals + u.cost.gas : 0);
}

function findArea(view: GameState, areaId: string): { area: AreaState; planetId: string } | undefined {
  for (const p of Object.values(view.planets)) {
    const a = p.areas[areaId];
    if (a) return { area: a, planetId: p.id };
  }
  return undefined;
}

export interface MobilizeMemory { staged: Map<string, number>; target?: string }

export function chooseMobilizeMove(
  view: GameState, seat: FactionId, planetId: string,
  ctx: { battleAreaId?: string; movedCount: number; options: MobilizeMoveOption[] },
  aggression: number, mem: MobilizeMemory,
): string {
  if (ctx.movedCount === 0) { mem.staged.clear(); mem.target = undefined; }
  const moves = ctx.options.filter((o) => o.count === 1 && o.id !== 'done' && o.id !== 'destroy');
  if (moves.length === 0) return 'done';

  // Free units per origin area (each kind listed once per origin; `available` = free count).
  const freeByOrigin = new Map<string, Map<string, number>>();
  for (const o of moves) {
    const kinds = freeByOrigin.get(o.fromAreaId) ?? new Map<string, number>();
    kinds.set(o.unitType, o.available ?? 1);
    freeByOrigin.set(o.fromAreaId, kinds);
  }
  const keepBack = (fromAreaId: string): number => {
    const found = findArea(view, fromAreaId);
    return found ? keepBackIn(view, seat, found.area, found.planetId, aggression) : 0; // card storage holds nothing
  };
  const spare = (fromAreaId: string): number => {
    const free = [...(freeByOrigin.get(fromAreaId)?.values() ?? [])].reduce((n, c) => n + c, 0);
    return free - keepBack(fromAreaId);
  };

  // ---- 1. Attack ----
  const battleMoves = moves.filter((o) => o.battle);
  const pickAttacker = (target: string): MobilizeMoveOption | undefined => battleMoves
    .filter((o) => o.toAreaId === target && spare(o.fromAreaId) > 0)
    .sort((a, b) => unitStrength(b.unitType) - unitStrength(a.unitType) || Number(a.transported) - Number(b.transported))[0];
  if (ctx.battleAreaId) {
    const next = pickAttacker(ctx.battleAreaId);
    if (next) return next.id;
  } else if (battleMoves.length > 0) {
    let bestTarget: string | undefined; let bestValue = 0;
    for (const target of new Set(battleMoves.map((o) => o.toAreaId))) {
      const area = view.planets[planetId]?.areas[target];
      if (!area) continue;
      const foes = area.occupants.filter((o) => o.faction !== seat && !isTeammate(view, seat, o.faction));
      const defense = foes.reduce((n, o) => n + unitStrength(o.unitType), 0) + (area.guard && area.guard !== seat ? 3 : 0);
      // Strongest spare units that could join, up to the attack cap (unit limit + 2).
      const pool: number[] = [];
      for (const [from] of freeByOrigin) {
        const canReach = battleMoves.some((o) => o.fromAreaId === from && o.toAreaId === target);
        if (!canReach) continue;
        const kinds = [...(freeByOrigin.get(from) ?? new Map<string, number>())]
          .filter(([k]) => battleMoves.some((o) => o.fromAreaId === from && o.toAreaId === target && o.unitType === k))
          .flatMap(([k, n]) => Array.from({ length: n }, () => unitStrength(k)))
          .sort((a, b) => b - a);
        pool.push(...kinds.slice(0, Math.max(0, spare(from))));
      }
      pool.sort((a, b) => b - a);
      const attackers = pool.slice(0, area.unitLimit + 2);
      const offense = attackers.reduce((n, v) => n + v, 0);
      if (attackers.length === 0) continue;
      const needed = defense * (1.35 - 0.55 * aggression);
      if (offense < needed || attackers.length < Math.max(1, Math.ceil(foes.length * (1 - 0.3 * aggression)))) continue;
      const enemyBase = area.base && area.base !== seat ? 3 : 0;
      const value = areaWorth(view, seat, area, planetId) + enemyBase + (offense - defense) * 0.05 + aggression;
      if (value > bestValue) { bestValue = value; bestTarget = target; }
    }
    if (bestTarget) {
      mem.target = bestTarget;
      const first = pickAttacker(bestTarget);
      if (first) return first.id;
    }
  }

  // ---- 2. Spread into uncontrolled friendly/empty areas ----
  const planet = view.planets[planetId];
  let best: MobilizeMoveOption | undefined; let bestScore = 0.35;
  for (const o of moves) {
    if (o.battle || spare(o.fromAreaId) <= 0) continue;
    const to = planet?.areas[o.toAreaId];
    if (!to || controlsArea(to, seat)) continue; // already held: one unit suffices
    const from = findArea(view, o.fromAreaId);
    let score = areaWorth(view, seat, to, planetId);
    if (to.base && to.base !== seat) score += 3; // an enemy base sharing an area with our units is destroyed at Regrouping
    // Prefer moving cheap units, and units that are not already holding something useful.
    score -= unitStrength(o.unitType) * 0.04;
    if (from && from.planetId === planetId && from.area.yields === 'none' && from.area.base !== seat) score += 0.2;
    if (o.transported) score -= 0.1;
    if (score > bestScore) { bestScore = score; best = o; }
  }
  return best ? best.id : 'done';
}
