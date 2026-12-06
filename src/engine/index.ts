// Public engine surface. Import from here (never reach into individual modules from UI/AI).
export * from './types';
export { newGame } from './setup';
export {
  legalPlanningActions, placeOrder, beginPlaceOrder, nextPlanningSeat, runExecution, runRegroup, beginRegroup,
  checkVictory, normalThreshold,
  planetsOrderable, factionHasPresence, factionHasBase, adjacentPlanets,
  areasOf, controlsArea, isEliminated,
  beginExecution, resumeExecution,
  beginLeadershipSetup, combatCardById, AI_TAKEOVER,
} from './game';
export { DRAW_FROM_DECK, cardFace, cardMatchesUnit, cardIcons } from './cardFace';
export type { SplashHit } from './cardFace';
export type {
  PlanningAction, PendingChoice, ExecutionSession, ExecutionDecisions,
  MobilizeCandidate, UnitBuildCandidate, TechResearchCandidate, CardPlayCandidate, ReinforcementCandidate,
  RetreatContext, RetreatCandidate, SkirmishPairingContext,
  LeadershipDecisions, RegroupDecisions, OptionChoice, HumanSeats, PaymentPlan, PaymentSource,
} from './game';
export { LEADERSHIP_CARDS, LEADERSHIP_CARDS_BY_ID, LEADERSHIP_CARDS_BY_FACTION_STAGE, pickLeadershipCard } from '../data/decks/leadershipCards';
export type { LeadershipCardDef, LeadershipStage } from '../data/decks/leadershipCards';
export { CATALOG, unitsFor } from '../data/catalog';
