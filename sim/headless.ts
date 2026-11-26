// Headless game runner (spec/milestones §M0). Deterministic: given (mode, seats, seed, agents)
// the full game is bit-reproducible. Drives Planning → Execution → Regrouping until a winner or
// a round cap. Produces a compact summary for balance telemetry.
import type { GameState, FactionId, Mode, HouseRuleId } from '../src/engine/types';
import { newGame } from '../src/engine/setup';
import { legalPlanningActions, placeOrder, runExecution, runRegroup, nextPlanningSeat } from '../src/engine/game';
import type { AgentFactory } from '../src/ai/types';
import { agentDecisions } from '../src/ai/decisions';

export interface SimResult {
  winner: FactionId | FactionId[] | 'none';
  rounds: number;
  conquest: Record<string, number>;
  logTail: string[];
}

export function playGame(
  mode: Mode, seats: FactionId[], seed: number, agentFactory: AgentFactory, roundCap = 60,
  teams?: FactionId[][], houseRules?: HouseRuleId[],
): SimResult {
  let s: GameState = newGame(mode, seats, seed, teams, houseRules);
  const agents = Object.fromEntries(seats.map((seat) => [seat, agentFactory(seat)]));
  const decisions = agentDecisions((seat) => agents[seat]!, seats, s);

  while (!s.winner && s.round <= roundCap) {
    // Planning: the engine's own turn sequence (one order per turn, clockwise from the first
    // player; free Cerebrate/Preemptive/Unexpected placements; a BW Defend order is not a turn).
    for (let guard = 0; guard < 200; guard++) {
      const seat = nextPlanningSeat(s);
      if (!seat) break;
      const legal = legalPlanningActions(s, seat);
      if (legal.length === 0) break;
      decisions.bindState!(s);
      s = placeOrder(s, seat, agents[seat]!.planOrder(s, seat, legal), decisions);
    }
    s = runExecution(s, decisions);
    decisions.bindState!(s);
    s = runRegroup(s, decisions);
  }

  return {
    winner: (s.winner ?? 'none') as SimResult['winner'],
    rounds: s.round,
    conquest: Object.fromEntries(Object.values(s.factions).map((f) => [f.id, f.conquest])),
    logTail: s.log.slice(-8).map((e) => `r${e.round}/${e.phase}${e.seat ? ` ${e.seat}` : ''}: ${e.msg}`),
  };
}
