// Wires agents into the engine's ExecutionDecisions hooks (spec/ai.md). Shared by the headless
// sims and the UI, so an AI seat on screen decides exactly like it does in the simulations.
//
// `isAi(seat)` is consulted at every decision: a hook only exists for a seat while the AI plays it
// (online, a human seat whose player dropped out), so a human seat is never decided for. Hooks
// read the live working state of the phase (`bindState`), not the state before it began.
import type { FactionId, GameState } from '../engine/types';
import type { ExecutionDecisions } from '../engine/game';
import type { Agent } from './types';

type HookKey = 'mobilize' | 'mobilizeMove' | 'combat' | 'combatPairing' | 'combatSupport' | 'buildUnit' | 'retreatTarget' | 'option';

export function agentDecisions(
  agentFor: (seat: FactionId) => Agent, seats: readonly FactionId[], initial: GameState,
  isAi: (seat: FactionId) => boolean = () => true,
): ExecutionDecisions {
  let view = initial;
  const hooks = <K extends HookKey>(make: (a: Agent) => NonNullable<ExecutionDecisions[K]>[FactionId] | undefined) => {
    const rec: Partial<Record<FactionId, unknown>> = {};
    for (const seat of seats) {
      Object.defineProperty(rec, seat, { enumerable: true, get: () => (isAi(seat) ? make(agentFor(seat)) : undefined) });
    }
    return rec as NonNullable<ExecutionDecisions[K]>;
  };
  return {
    // Execution binds its live working state; Planning/Regrouping callers keep `view` current via
    // `bindState` before each call (headless) — the hooks never read a stale board.
    bindState: (w) => { view = w; },
    mobilize: hooks<'mobilize'>((a) => a.chooseMobilizeTarget && ((seat, planetId, c) => a.chooseMobilizeTarget!(view, seat, planetId, c))),
    mobilizeMove: hooks<'mobilizeMove'>((a) => a.chooseMobilizeMove && ((seat, planetId, ctx) => a.chooseMobilizeMove!(view, seat, planetId, ctx))),
    combat: hooks<'combat'>((a) => a.chooseCombatCard && ((seat, unitType, c) => a.chooseCombatCard!(view, seat, unitType, c))),
    combatPairing: hooks<'combatPairing'>((a) => a.chooseSkirmishPairing && ((seat, ctx) => a.chooseSkirmishPairing!(view, seat, ctx))),
    combatSupport: hooks<'combatSupport'>((a) => a.chooseSupportAssignment && ((seat, t, e, tg) => a.chooseSupportAssignment!(view, seat, t, e, tg))),
    buildUnit: hooks<'buildUnit'>((a) => a.chooseBuildUnit && ((seat, planetId, c) => a.chooseBuildUnit!(view, seat, planetId, c))),
    retreatTarget: hooks<'retreatTarget'>((a) => a.chooseRetreatTarget && ((seat, ctx, c) => a.chooseRetreatTarget!(view, seat, ctx, c))),
    option: hooks<'option'>((a) => a.chooseOption && ((seat, context, options) => a.chooseOption!(view, seat, context, options))),
  };
}
