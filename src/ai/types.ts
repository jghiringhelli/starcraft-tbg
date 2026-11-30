// AI contract (spec/ai.md). An Agent maps a per-seat VIEW + legal actions to one legal action.
// Agents NEVER receive raw GameState or hidden information — the fidelity guarantee (root §5).
//
// M0 defines the planning-phase decision surface only. `chooseMobilizeTarget`, `chooseCombatCard`,
// `chooseSkirmishPairing`, `chooseSupportAssignment`, `chooseBuildUnit`, and `chooseRetreatTarget`
// are execution-phase decision points wired through the engine's `ExecutionDecisions` hook (see
// engine/game.ts) — slices toward games/meq's architecture, where an external "brain" resolves
// each strategic decision instead of one hardcoded engine default for every player.
import type { GameState, FactionId } from '../engine/types';
import type { PlanningAction, MobilizeCandidate, CardPlayCandidate, SkirmishPairingContext, UnitBuildCandidate, RetreatContext, RetreatCandidate, OptionChoice, MobilizeMoveOption } from '../engine/game';

// A redacted, per-seat projection of the state. M0 passes the raw state through for headless
// self-play; M1 replaces this with viewFor(state, seat) enforcing §visibility from core-model.
export type SeatView = GameState;

export interface Agent {
  readonly name: string;
  // Choose one planning action from the legal set (which is never empty when called).
  planOrder(view: SeatView, seat: FactionId, legal: PlanningAction[]): PlanningAction;
  // Choose which area a Mobilize order moves into. Optional: if absent, the engine falls back
  // to its documented deterministic default (see engine/game.ts::resolveMobilize).
  chooseMobilizeTarget?(view: SeatView, seat: FactionId, planetId: string, candidates: MobilizeCandidate[]): string;
  // Choose which combat card from hand to play for a front-line unit in a skirmish. Optional:
  // if absent (or it returns a card not in hand), the engine falls back to its documented
  // deterministic default (see engine/game.ts::resolveSimpleCombat::pickCard). Only ever sees
  // the seat's own hand (candidates) — never the opponent's, preserving hidden-information
  // discipline (root §controls).
  chooseCombatCard?(view: SeatView, seat: FactionId, unitType: string, candidates: CardPlayCandidate[]): string;
  // Attacker-only: choose the full front-line skirmish pairing (rulebook grants this choice to
  // the attacker). Returns a permutation of defender-front indices; falls back to identity
  // pairing if absent or invalid (see engine/game.ts::resolveSimpleCombat).
  chooseSkirmishPairing?(view: SeatView, seat: FactionId, ctx: SkirmishPairingContext): number[];
  // Owner-chooses which skirmish a leftover supporting unit joins (attacker assigns first, then
  // defender). Returns one of `eligibleSkirmishIndices`; falls back to the first eligible index
  // if absent or invalid.
  chooseSupportAssignment?(view: SeatView, seat: FactionId, unitType: string, eligibleSkirmishIndices: number[], targetableSkirmishIndices?: number[]): number;
  // Choose which unit type to build in a Build order's step-1 unit slot. Optional: if absent
  // (or it returns a type not in candidates), the engine falls back to the cheapest affordable
  // candidate (see engine/game.ts::resolveBuild).
  chooseBuildUnit?(view: SeatView, seat: FactionId, planetId: string, candidates: UnitBuildCandidate[]): string;
  // Choose which legal area a forced retreat moves survivors into. Optional: if absent (or it
  // returns an area not in candidates), the engine falls back to the mobilizing area if still
  // legal, else the first legal candidate (see engine/game.ts::performRetreat).
  chooseRetreatTarget?(view: SeatView, seat: FactionId, ctx: RetreatContext, candidates: RetreatCandidate[]): string;
  // Any generic engine `option` choice (which visible order to execute, the Event Card Option,
  // Event/Leadership "you may" picks...), identified by its `context`. Returning undefined (or an
  // id not in `options`) keeps the engine's documented default for that choice.
  chooseOption?(view: SeatView, seat: FactionId, context: string, options: OptionChoice[]): string | undefined;
  // Move-by-move Mobilize (the same options a human gets, one move per call; 'done' to finish).
  chooseMobilizeMove?(view: SeatView, seat: FactionId, planetId: string, ctx: { battleAreaId?: string; movedCount: number; options: MobilizeMoveOption[] }): string;
}

export interface AgentFactory {
  (seat: FactionId): Agent;
}

