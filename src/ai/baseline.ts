// Baseline agents (spec/ai.md §baseline). `randomAgent` picks a uniformly random legal action
// from its own seedable PRNG (independent of engine rng so agent choices are reproducible and
// do not perturb game randomness). `greedyAgent` is a trivial heuristic used as a stronger
// baseline: prefer build > mobilize > research, breaking ties on the seat's own planets first.
import type { Agent, AgentFactory } from './types';
import type { FactionId } from '../engine/types';
import type { PlanningAction } from '../engine/game';
import { nextRandom } from '../engine/rng';
import { factionHasBase } from '../engine/board';

export const makeRandomAgent = (seedBase: number): AgentFactory => (seat: FactionId): Agent => {
  let state = (seedBase ^ hash(seat)) >>> 0;
  return {
    name: `random:${seat}`,
    planOrder(_view, _seat, all): PlanningAction {
      const legal = placementsOrAll(all);
      const r = nextRandom(state); state = r.state;
      return legal[Math.floor(r.value * legal.length)]!;
    },
  };
};

export const makeGreedyAgent = (): AgentFactory => (seat: FactionId): Agent => ({
  name: `greedy:${seat}`,
  planOrder(view, _seat, legal): PlanningAction {
    const rank: Record<string, number> = { build: 0, mobilize: 1, research: 2, defend: 3 };
    return [...placementsOrAll(legal)].sort((a, b) => {
      const home = Number(factionHasBase(view, seat, b.planet)) - Number(factionHasBase(view, seat, a.planet));
      if (home !== 0) return home;
      return (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9);
    })[0]!;
  },
});

// AI seats always take optional placements (Cerebrate's free order, Will of the Conclave's second
// order); 'skip' is only chosen when nothing else is legal.
export function placementsOrAll(legal: PlanningAction[]): PlanningAction[] {
  const placements = legal.filter((a) => a.type !== 'skip');
  return placements.length > 0 ? placements : legal;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
