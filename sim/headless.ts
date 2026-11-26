// Headless game runner (spec/milestones §M0). Deterministic: given (mode, seats, seed, agents)
// the full game is bit-reproducible. Drives Planning → Execution → Regrouping until a winner or
// a round cap. Produces a compact summary for balance telemetry.
import type { GameState, FactionId, Mode, HouseRuleId } from '../src/engine/types';
import { newGame } from '../src/engine/setup';
import { legalPlanningActions, placeOrder, runExecution, runRegroup } from '../src/engine/game';
import type { ExecutionDecisions, MobilizeCandidate, CardPlayCandidate, SkirmishPairingContext, UnitBuildCandidate, RetreatContext, RetreatCandidate } from '../src/engine/game';
import type { AgentFactory } from '../src/ai/types';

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
  const decisions: ExecutionDecisions = {
    mobilize: Object.fromEntries(
      seats
        .filter((seat) => agents[seat]!.chooseMobilizeTarget)
        .map((seat) => [
          seat,
          (sameSeat: FactionId, planetId: string, candidates: MobilizeCandidate[]) =>
            agents[seat]!.chooseMobilizeTarget!(s, sameSeat, planetId, candidates),
        ]),
    ),
    combat: Object.fromEntries(
      seats
        .filter((seat) => agents[seat]!.chooseCombatCard)
        .map((seat) => [
          seat,
          (sameSeat: FactionId, unitType: string, candidates: CardPlayCandidate[]) =>
            agents[seat]!.chooseCombatCard!(s, sameSeat, unitType, candidates),
        ]),
    ),
    combatPairing: Object.fromEntries(
      seats
        .filter((seat) => agents[seat]!.chooseSkirmishPairing)
        .map((seat) => [
          seat,
          (sameSeat: FactionId, ctx: SkirmishPairingContext) =>
            agents[seat]!.chooseSkirmishPairing!(s, sameSeat, ctx),
        ]),
    ),
    combatSupport: Object.fromEntries(
      seats
        .filter((seat) => agents[seat]!.chooseSupportAssignment)
        .map((seat) => [
          seat,
          (sameSeat: FactionId, unitType: string, eligible: number[]) =>
            agents[seat]!.chooseSupportAssignment!(s, sameSeat, unitType, eligible),
        ]),
    ),
    buildUnit: Object.fromEntries(
      seats
        .filter((seat) => agents[seat]!.chooseBuildUnit)
        .map((seat) => [
          seat,
          (sameSeat: FactionId, planetId: string, candidates: UnitBuildCandidate[]) =>
            agents[seat]!.chooseBuildUnit!(s, sameSeat, planetId, candidates),
        ]),
    ),
    retreatTarget: Object.fromEntries(
      seats
        .filter((seat) => agents[seat]!.chooseRetreatTarget)
        .map((seat) => [
          seat,
          (sameSeat: FactionId, ctx: RetreatContext, candidates: RetreatCandidate[]) =>
            agents[seat]!.chooseRetreatTarget!(s, sameSeat, ctx, candidates),
        ]),
    ),
  };

  while (!s.winner && s.round <= roundCap) {
    // Planning: 4 cycles, clockwise from first player.
    const order = rotate(s.turnOrder, s.firstPlayer);
    for (let cycle = 0; cycle < 4; cycle++) {
      for (const seat of order) {
        if (s.factions[seat]!.eliminated) continue;
        const legal = legalPlanningActions(s, seat);
        if (legal.length === 0) continue;
        const action = agents[seat]!.planOrder(s, seat, legal);
        s = placeOrder(s, seat, action);
      }
    }
    s = runExecution(s, decisions);
    s = runRegroup(s);
  }

  return {
    winner: (s.winner ?? 'none') as SimResult['winner'],
    rounds: s.round,
    conquest: Object.fromEntries(Object.values(s.factions).map((f) => [f.id, f.conquest])),
    logTail: s.log.slice(-8).map((e) => `r${e.round}/${e.phase}${e.seat ? ` ${e.seat}` : ''}: ${e.msg}`),
  };
}

function rotate<T>(arr: readonly T[], start: T): T[] {
  const i = arr.indexOf(start);
  return i <= 0 ? arr.slice() : [...arr.slice(i), ...arr.slice(0, i)];
}
