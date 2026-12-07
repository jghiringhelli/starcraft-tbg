// Round-loop orchestrator (public engine surface).
//
// Planning, Execution (Build / Mobilize / Research / BW Defend, combat) and Regrouping follow the
// printed rules (StarCraft_rules.pdf.txt + sc_bw_rules.pdf.txt; see spec/orders.md,
// spec/combat.md). Every player decision is a PendingChoice yielded from the step generators for
// interactive seats (`beginExecution` / `beginRegroup` / `beginPlaceOrder` /
// `beginLeadershipSetup` sessions); AI / headless seats answer through the optional decision hooks
// or the documented deterministic default of each choice point.

import type { GameState, FactionId, OrderKind, PlacedOrder, FactionState, AreaState, BattleView } from './types';
import { CATALOG } from '../data/catalog';
import {
  TECHNOLOGY_CARDS, TECHNOLOGY_CARDS_BY_ID, TECH_COMBAT_CARDS, techIdOfCopy, techOfCopy, techCopyId, techInPlayNamed, techEffect,
} from '../data/decks/technologyCards';
import { COMBAT_CARDS, COMBAT_CARDS_BY_ID } from '../data/decks/combatCards';
import type { CombatCardDef, LoseAttack } from '../data/decks/combatCards';
import type { UnitType } from './types';
import { DRAW_FROM_DECK, cardFace, cardMatchesOccupant, splashOf, activeVsFlyingBonus, type SplashHit } from './cardFace';
export { DRAW_FROM_DECK, cardFace, cardMatchesUnit, cardMatchesOccupant, splashOf } from './cardFace';
export type { SplashHit } from './cardFace';
import { WORKER_COST, TRANSPORT_COST, NEW_BASE_COST } from '../data/economyCosts';
import { EVENT_CARDS, RETREAT_EVENT_IDS } from '../data/decks/eventCards';
import {
  LEADERSHIP_CARDS_BY_ID, LEADERSHIP_CARDS_BY_FACTION_STAGE, pickLeadershipCard,
  type LeadershipCardDef, type LeadershipStage,
} from '../data/decks/leadershipCards';
import { setupPlacementSteps, placeInstallationToken, COVERT_OPERATIONS_ID, CONCLAVE_FLEET_ID } from './leadershipSetup';
import { clone, log } from './state';
import { shuffle } from './rng';
import {
  planetsOrderable, factionHasBase, factionHasPresence, areasOf, adjacentPlanets, isEliminated,
  teammateControlsArea, isTeammate, unitsInPlay, controlsArea,
} from './board';
import { checkVictory, checkEndgameVictory, checkSpecialVictory, SPECIAL_VICTORY_TEXT } from './victory';

const TECH_BY_ID = TECHNOLOGY_CARDS_BY_ID;
const EVENT_BY_ID = new Map(EVENT_CARDS.map((c) => [c.id, c]));
const EVENT_STAGE_BY_ID = new Map(EVENT_CARDS.map((c) => [c.id, c.stage]));
// "Discard ..." on a play-area Event card discards that one card (a player may hold two copies).
function discardOneFromPlay(f: FactionState, id: string): void {
  const i = f.eventCardsInPlay.indexOf(id);
  if (i >= 0) f.eventCardsInPlay.splice(i, 1);
}

// Component limits (StarCraft_rules.pdf.txt "Components" p.2: 6 base tokens, 15 worker tokens and
// 7 transport tokens per faction; "Component Limits": "Each player is limited by the number of
// cardboard tokens and plastic figures provided in the game").
const BASE_TOKENS_PER_FACTION = 6;
const WORKER_TOKENS_PER_FACTION = 15;
const TRANSPORT_TOKENS_PER_FACTION = 7;
// Every worker the faction owns: Worker Pool plus unavailable ones (which include the workers
// placed on Resource cards — `pay` moves them from the pool to `unavailableWorkers`).
export function workersOwned(f: FactionState): number { return f.workerPool + f.unavailableWorkers; }
export function transportsOwned(s: GameState, seat: FactionId): number {
  return s.routes.reduce((n, r) => n + r.transports.filter((t) => t === seat).length, 0);
}
export function basesOwned(s: GameState, seat: FactionId): number {
  let n = 0;
  for (const p of Object.values(s.planets)) for (const a of Object.values(p.areas)) if (a.base === seat) n++;
  return n;
}
const canGainWorker = (f: FactionState) => workersOwned(f) < WORKER_TOKENS_PER_FACTION;
const canGainTransport = (s: GameState, seat: FactionId) => transportsOwned(s, seat) < TRANSPORT_TOKENS_PER_FACTION;

// Ongoing Leadership effect lookup (base+bw; `LEADERSHIP_CARDS`'s `effect` key = slug of the
// card name): true if `seat` has an in-play Leadership card whose `effect` is one of `keys`.
function hasLeadershipEffect(s: GameState, seat: FactionId, ...keys: string[]): boolean {
  const inPlay = s.factions[seat]?.leadership?.inPlay ?? [];
  return inPlay.some((id) => keys.includes(LEADERSHIP_CARDS_BY_ID.get(id)?.effect ?? ''));
}
const factionHasLeadership = (f: FactionState, effect: string) =>
  (f.leadership?.inPlay ?? []).some((id) => LEADERSHIP_CARDS_BY_ID.get(id)?.effect === effect);

// The Hero Leadership card a hero unit belongs to ("Hero" trait, sc_bw_rules.pdf.txt p.10: a
// unit with a hero token underneath it). Each faction has at most one hero per unit type.
function heroCardOf(s: GameState, o: { faction: FactionId; unitType: string; isHero?: boolean }): LeadershipCardDef | undefined {
  if (!o.isHero) return undefined;
  return (s.factions[o.faction]?.leadership?.inPlay ?? []).map((id) => LEADERSHIP_CARDS_BY_ID.get(id))
    .find((c) => c?.trait === 'hero' && c.heroUnitType === o.unitType);
}
// Printed front-line bonuses of the hero cards ("When this hero is a front-line unit, gain ...").
const HERO_FRONT_LINE: Record<string, { attack: number; health: number }> = {
  fenix: { attack: 0, health: 2 }, gantrithor: { attack: 0, health: 1 }, zeratul: { attack: 1, health: 1 },
  'the-norad-ii': { attack: 0, health: 1 }, 'jim-raynor': { attack: 0, health: 2 },
};

// Play-area ("Place in your play area") technologies are looked up by NAME: core and Brood War
// printings of a title share the name but not the id (technologyCards.ts). `technologyInPlay`
// holds technology ids (one per purchased title).
const hasTech = (f: FactionState, name: string) => !!techInPlayNamed(f.technologyInPlay, name);

// "Hand limit +1" + Recharge (Khaydarin Core / Improved Reactors / Gamete Meiosis, one per race;
// sc_bw_rules.pdf.txt p.7 "Recharge": once per Action Phase, return a played Reinforcement
// Technology card to hand instead of discarding it — see `discardPlayedCard`).
const HAND_LIMIT_TECH_NAMES = ['Khaydarin Core', 'Improved Reactors', 'Gamete Meiosis'];
const hasRechargeTech = (f: FactionState) => HAND_LIMIT_TECH_NAMES.some((n) => hasTech(f, n));

function handLimitOf(f: FactionState): number {
  const bonus = HAND_LIMIT_TECH_NAMES.filter((n) => hasTech(f, n)).length;
  // Aggressive Strategy Event card ("Your Combat card hand limit is increased by 1").
  const eventBonus = f.eventCardsInPlay.includes('event-aggressive-strategy') ? 1 : 0;
  return f.sheet.handLimit + bonus + eventBonus;
}

// Every combat-deck / return-to-tech-deck Technology copy is a real Combat card whose id is the
// copy id (technologyCards.ts `TECH_COMBAT_CARDS`).
const TECH_COMBAT_CARDS_BY_ID = new Map(TECH_COMBAT_CARDS.map((c) => [c.id, c]));
export { newGame } from './setup';
export { checkVictory, checkEndgameVictory, checkSpecialVictory, normalThreshold } from './victory';
export * from './board';

// `skip`: decline an optional placement (Cerebrate Doggath's free order, the second order of a
// turn under The Will of the Conclave) — only legal while such a placement is pending.
// `star`: "The Sons of Korhal" Star order token (its kind is chosen when executed; `kind` is a
// placeholder).
export interface PlanningAction { type: 'placeOrder' | 'skip'; planet: string; kind: OrderKind; special: boolean; star?: boolean; }

// ---- Execution-phase decisions (external, engine-neutral hook) ----
//
// Some Execution steps require a strategic choice the rulebook leaves to the player (e.g.
// "which area does this Mobilize order move into?"). Interactive seats answer through a
// PendingChoice; for every other seat the engine exposes a pluggable decision hook per order
// kind: if none is supplied (or it returns an invalid candidate) the engine falls back to a
// documented deterministic default so headless/self-play remains reproducible. This mirrors games/meq's
// split between neutral engine actions and an external "brain" (heroAI.ts) — the engine never
// imports src/ai/*, keeping engine/UI/AI cleanly separated (root §controls).
export interface MobilizeCandidate {
  areaId: string; planetId: string; enemyContact: boolean; hasOwnBase: boolean; conquestYield: boolean;
  resourceYield: boolean; enemyUnitCount: number;
}
export interface CardPlayCandidate { cardId: string; matchesUnit: boolean; attack: number; defense: number; }
// `eligible`: whether the card would take effect if revealed now (icon / specialty-support match
// etc.). Ineligible cards may still be played (they are discarded without effect on reveal).
export interface ReinforcementCandidate { cardId: string; attackBonus: number; healthBonus: number; eligible: boolean; }
// Rulebook (StarCraft_rules.pdf.txt, "Attacker Establishes Skirmishes"): "it is the attacker who
// chooses which units (both attacking and defending) will be paired against each other as
// front-line units in each of the battle's skirmishes." `attFrontTypes`/`defFrontTypes` are
// public information (units on the board are always visible, unlike hand/deck contents).
export interface SkirmishPairingContext {
  attFrontTypes: string[]; defFrontTypes: string[];
  // Who/where, so the pairing window can show the battle before any skirmish exists.
  attacker?: FactionId; defender?: FactionId; planetId?: string; areaId?: string;
  attSupportTypes?: string[]; defSupportTypes?: string[];
}
export interface ExecutionDecisions {
  // Called once with the live state the Execution phase mutates, so decision hooks (AI agents)
  // read the board as it is at each decision rather than as it was before the phase began.
  bindState?: (working: GameState) => void;
  mobilize?: Partial<Record<FactionId, (seat: FactionId, planetId: string, candidates: MobilizeCandidate[]) => string>>;
  // The full move-by-move Mobilize (the same `mobilizeMove` options an interactive seat gets):
  // return one option id per call ('done' ends the movement). Takes precedence over `mobilize`.
  mobilizeMove?: Partial<Record<FactionId, (seat: FactionId, planetId: string, ctx: { battleAreaId?: string; movedCount: number; options: MobilizeMoveOption[] }) => string>>;
  // Which combat card to play from hand for a given front-line unit in a skirmish (spec/combat.md
  // §3, "Playing Combat Cards"). `unitType` is the front-line unit this card will be played for;
  // `candidates` is every card currently in the seat's hand (own hand only — never the opponent's,
  // preserving the hidden-information contract, root §controls).
  combat?: Partial<Record<FactionId, (seat: FactionId, unitType: string, candidates: CardPlayCandidate[]) => string>>;
  // Optional second card played alongside the standard Combat card in a skirmish (StarCraft_
  // rules.pdf.txt "Reinforcement Combat cards" p.26-29): adds a flat attack/health bonus. Only
  // structurally-eligible cards already in hand (unit-type/support match, `requiresSupport`
  // satisfied) are offered as candidates. Returning a candidate's `cardId` plays it; returning
  // `undefined` (or omitting the hook) skips a reinforcement card this skirmish — engine default
  // is to always play the first eligible one if present (greedy, deterministic).
  combatReinforcement?: Partial<Record<FactionId, (seat: FactionId, unitType: string, candidates: ReinforcementCandidate[]) => string | undefined>>;
  // Attacker-only: choose the full front-line pairing. Return a permutation of
  // `[0, defFrontTypes.length)` (as many entries as `Math.min(attFrontTypes.length,
  // defFrontTypes.length)`) where entry `i` is the index into `defFrontTypes` that
  // `attFrontTypes[i]` will be paired against. Falls back to identity pairing (original array
  // order) if absent or invalid.
  combatPairing?: Partial<Record<FactionId, (seat: FactionId, ctx: SkirmishPairingContext) => number[]>>;
  // Owner-chooses (attacker assigns first, then defender): which skirmish a leftover supporting
  // unit joins, among the skirmishes it's able to target (ground/flying gate). Return one of
  // `eligibleSkirmishIndices`; falls back to the first eligible index if absent or invalid.
  combatSupport?: Partial<Record<FactionId, (seat: FactionId, unitType: string, eligibleSkirmishIndices: number[], targetableSkirmishIndices?: number[]) => number>>;
  // Attacker-only (p.29): which of the remaining skirmishes (indices) resolves next.
  skirmishOrder?: Partial<Record<FactionId, (seat: FactionId, remaining: number[]) => number>>;
  // Victim's owner (p.39): which of his own surviving units a triggered splash card destroys.
  // `unitTypes` are the legal options (a trailing "*" marks a hero unit).
  splashVictim?: Partial<Record<FactionId, (seat: FactionId, hit: SplashHit, unitTypes: string[]) => string>>;
  // Victim's owner: which of his own units is destroyed by a non-splash effect (front-line unit
  // unable to target -> supporting unit, Feedback, Spawn Brooding, Leg Enhancements, Charon
  // Boosters, Nuke...). `reason` names the effect; `unitTypes` as in splashVictim.
  combatLoss?: Partial<Record<FactionId, (seat: FactionId, reason: string, unitTypes: string[]) => string>>;
  // Optional ("you may") battle abilities: return one option id ('skip' = don't use it).
  combatAbility?: Partial<Record<FactionId, (seat: FactionId, ability: string, options: AbilityOption[]) => string>>;
  // Which unit type to build in a Build order's step-1 unit slot (spec/orders.md §1, "Build any
  // number of units up to the unit build limit"). The rulebook leaves the specific mix up to the
  // player; `candidates` lists every affordable unlocked unit type still buildable at the chosen
  // area this iteration. Falls back to the cheapest affordable candidate if absent or invalid.
  // Each pick of step 1 is one candidate `id` (or its unitType, for back-compat); 'done' ends
  // step 1. Append '+d' to apply a special Build order's one-resource discount to that purchase.
  buildUnit?: Partial<Record<FactionId, (seat: FactionId, planetId: string, candidates: UnitBuildCandidate[]) => string>>;
  // Build order step 2 (p.22 "Upgrading Bases"): which building / module to purchase (undefined = none).
  buildUpgrade?: Partial<Record<FactionId, (seat: FactionId, category: 'building' | 'module', candidates: UpgradeCandidate[], planetId: string) => string | undefined>>;
  // Build order step 3 (p.22 "Building Bases"): the area for the new base (undefined = none).
  buildBase?: Partial<Record<FactionId, (seat: FactionId, planetId: string, candidates: BaseCandidate[]) => string | undefined>>;
  // Which Technology to purchase for a Research order (StarCraft_rules.pdf.txt p.24): the
  // rulebook leaves the choice of which affordable Technology to research entirely up to the
  // player. `candidates` lists every Technology still in this seat's technologyDeck that is
  // currently affordable. Falls back to the cheapest affordable candidate if absent or invalid,
  // or to no purchase at all if nothing is affordable.
  research?: Partial<Record<FactionId, (seat: FactionId, planetId: string, candidates: TechResearchCandidate[]) => string | undefined>>;
  // Rulebook (StarCraft_rules.pdf.txt, "Resolve Retreats"): a player forced to retreat "must move
  // all of his units that survived the battle to a single friendly or empty area on the active
  // planet, or to a single friendly or empty area on an adjacent planet (if he has a transport in
  // the connecting navigation route)." `candidates` lists every legal destination (never empty —
  // the mobilizing area itself is always included when still legal). Falls back to the mobilizing
  // area if absent/invalid, or else the first candidate.
  retreatTarget?: Partial<Record<FactionId, (seat: FactionId, ctx: RetreatContext, candidates: RetreatCandidate[]) => string>>;
  // Generic `option` picks during the Action Phase (Leadership: Star order, Terran Civilization,
  // Deathblow, Khala Devotee, Conclave Fleet / Covert Operations ...), keyed by `context`.
  option?: Partial<Record<FactionId, (seat: FactionId, context: string, options: OptionChoice[]) => string | undefined>>;
}
export interface UnitBuildCandidate {
  // 'unit:<type>@<area>' | 'worker' | 'transport:<routeIndex>' | 'infested:<area>' | 'morph:<type>@<area>' | 'done'
  id: string;
  kind: 'unit' | 'worker' | 'transport' | 'infested' | 'morph' | 'destroy' | 'done';
  label: string;
  unitType: string; minerals: number; gas: number; areaId: string;
  discountable?: boolean;
}
export interface UpgradeCandidate { id: string; label: string; minerals: number; gas: number }
export interface BaseCandidate { areaId: string; yields: string; amount: number }
export interface TechResearchCandidate {
  id: string; name: string; minerals: number; gas: number; effect: string;
}
export interface AbilityOption { id: string; label: string }
export interface RetreatContext { fromAreaId: string; activePlanetId: string; survivorCount: number; }
export interface RetreatCandidate { areaId: string; planetId: string; room: number; isMobilizingArea: boolean; }

// ---- Interactive Execution decisions (pause/resume) ----
//
// Every ExecutionDecisions hook above is *optional*: when a seat has no hook configured for a
// given decision kind, the engine has always fallen back to a documented deterministic default
// (used by headless self-play, tests, and any AI-controlled seat). This is exactly right for
// non-interactive seats, but it is NOT an acceptable answer for a genuine human player — "every
// action a human can choose must be choosable" (no shortcut to an AI default). To let a human
// seat actually pause mid-resolution and answer through the UI without turning `GameState` into
// something non-serializable (still required for `saveGame`/`net.broadcastState`), the engine's
// resolution functions below (`resolveOrder`, `resolveBuild`, `resolveMobilize`,
// `resolveSimpleCombat`, `performRetreat`, and their inner helpers) are written as generator
// functions that `yield` a `PendingChoice` at each such decision point instead of calling a hook
// directly. `runExecution` (the existing synchronous API, used by every test/headless/AI caller)
// drives that generator to completion in one pass with `interactive` off, so nothing yields and
// behavior is bit-for-bit identical to before. `beginExecution`/`resumeExecution` (used by the
// UI) drive the very same generator but mark specific seats `interactive`, so a decision with no
// hook for one of THOSE seats suspends instead of falling back — the UI answers it and resumes.
export type PendingChoice =
  | { kind: 'mobilize'; seat: FactionId; planetId: string; candidates: MobilizeCandidate[] }
  | { kind: 'mobilizeMove'; seat: FactionId; planetId: string; battleAreaId?: string; movedCount: number; options: MobilizeMoveOption[] }
  | { kind: 'buildUnit'; seat: FactionId; planetId: string; candidates: UnitBuildCandidate[]; unitsBuilt: number; unitLimit: number; discountAvailable: boolean }
  | { kind: 'buildUpgrade'; seat: FactionId; planetId: string; category: 'building' | 'module'; candidates: UpgradeCandidate[]; discountAvailable: boolean }
  | { kind: 'buildBase'; seat: FactionId; planetId: string; candidates: BaseCandidate[]; discountAvailable: boolean }
  // Generic single pick (Regrouping Phase: Event cards, Strategy cards, hand-limit discard).
  | { kind: 'option'; seat: FactionId; context: string; prompt: string; options: OptionChoice[] }
  | { kind: 'research'; seat: FactionId; planetId: string; candidates: TechResearchCandidate[] }
  | { kind: 'combatPairing'; seat: FactionId; ctx: SkirmishPairingContext }
  | { kind: 'combatSupport'; seat: FactionId; unitType: string; eligibleSkirmishIndices: number[]; ctx?: SkirmishPairingContext }
  | { kind: 'combat'; seat: FactionId; unitType: string; candidates: CardPlayCandidate[]; skirmishIndex?: number; canDrawFromDeck?: boolean; battle?: BattleView }
  | { kind: 'combatReinforcement'; seat: FactionId; unitType: string; candidates: ReinforcementCandidate[]; skirmishIndex?: number; battle?: BattleView }
  | { kind: 'skirmishOrder'; seat: FactionId; remaining: number[]; battle?: BattleView }
  | { kind: 'splashVictim'; seat: FactionId; hit: SplashHit; unitTypes: string[]; battle?: BattleView }
  | { kind: 'combatLoss'; seat: FactionId; reason: string; unitTypes: string[]; battle?: BattleView }
  | { kind: 'combatAbility'; seat: FactionId; ability: string; prompt: string; options: AbilityOption[]; battle?: BattleView }
  | { kind: 'retreatTarget'; seat: FactionId; ctx: RetreatContext; candidates: RetreatCandidate[] }
  // Which Resource cards pay a cost and whether to force mine (p.18-19). Answer: a PaymentPlan.
  | { kind: 'payment'; seat: FactionId; what: string; cost: { minerals: number; gas: number }; sources: PaymentSource[]; defaultPlan: PaymentPlan; scope?: string };

// Resolves one decision point: a synchronous hook (if supplied for this seat) always wins, exactly
// as before. Otherwise, for a seat NOT flagged `interactive` this returns `fallback()` immediately
// (the pre-existing default-heuristic behavior — no pause, no UI involvement). Only for an
// `interactive` seat with no hook does this actually suspend the generator, yielding `choice` and
// resuming with whatever the caller passes to `.next(answer)`.
// Answer that hands an already-pending decision to the AI: its seat's human dropped out of an
// online game, so the seat takes the decision exactly as an AI seat would (its default).
export const AI_TAKEOVER = '__ai_takeover__';
/** Which seats decide interactively: a fixed list, or a live predicate consulted at every
 *  decision (online play: a seat whose player disconnects is played by the AI meanwhile, and
 *  becomes interactive again when the player is back). */
export type HumanSeats = readonly FactionId[] | ((seat: FactionId) => boolean);
function humanPredicate(h: HumanSeats): (seat: FactionId) => boolean {
  if (typeof h === 'function') return h;
  const set = new Set(h);
  return (seat) => set.has(seat);
}
function* choose<R>(
  interactive: boolean, hook: (() => R) | undefined, choice: PendingChoice, fallback: () => R,
): Generator<PendingChoice, R, unknown> {
  if (hook) return hook();
  if (!interactive) return fallback();
  const answer = yield choice;
  if (answer === AI_TAKEOVER) return fallback();
  return answer as R;
}

// ---- Planning phase ----

// Per-Planning-Phase bookkeeping (see FactionState.planning), lazily reset when a new Planning
// Phase (round) starts.
interface PlanningBook {
  round: number; free: number; extra: number; bonus: number;
  cerebratePending: boolean; extraPending: boolean; starPlaced: boolean;
  preemptivePending: boolean; unexpectedPending: boolean; unexpectedDone: boolean;
}
function cerebrateTokenInPlay(s: GameState, seat: FactionId): boolean {
  return Object.values(s.planets).some((p) => areasOf(p).some((a) => a.installation?.faction === seat && a.installation.kind === 'cerebrate'));
}
function planningBook(s: GameState, seat: FactionId): PlanningBook {
  const f = s.factions[seat]!;
  const p = f.planning;
  if (p && p.round === s.round) {
    return {
      round: p.round, free: p.free, extra: p.extra, bonus: p.bonus ?? 0, cerebratePending: !!p.cerebratePending, extraPending: !!p.extraPending,
      starPlaced: !!p.starPlaced, preemptivePending: !!p.preemptivePending, unexpectedPending: false, unexpectedDone: !!p.unexpectedDone,
    };
  }
  // "Cerebrate Doggath": "While the token is in play, you may place 1 free order at the start of
  // each Planning Phase. This order does not count towards your limit of 4 orders".
  const cerebrate = s.mode === 'base+bw' && hasLeadershipEffect(s, seat, 'cerebrate-doggath') && cerebrateTokenInPlay(s, seat);
  // "Preemptive Action": "Discard at the start of the Planning Phase: Place one of your orders".
  const preemptive = f.eventCardsInPlay.includes('event-preemptive-action');
  return {
    round: s.round, free: 0, extra: 0, bonus: 0, cerebratePending: cerebrate, extraPending: false, starPlaced: false,
    preemptivePending: preemptive, unexpectedPending: false, unexpectedDone: false,
  };
}
// Orders on the stacks that count towards the per-phase limit (Cerebrate's free order and the
// Preemptive / Unexpected Action extra orders excluded).
// A Defend order counts towards the limit of four orders (scbw_faq.pdf.txt: "Does executing a
// Defend order count towards a player's four orders? Yes").
function regularPlacedOrders(s: GameState, seat: FactionId): number {
  const book = planningBook(s, seat);
  return countPlacedOrders(s, seat) + (s.factions[seat]!.orders.defendUsed ? 1 : 0) - book.free - book.bonus;
}
// Component limit (StarCraft_rules.pdf.txt "Components": 6 standard order tokens and 3 special
// order tokens per faction — two and one of each kind; "Each player is limited by the number of
// cardboard tokens ... provided"): a token on an order stack is not available until it resolves.
export function orderTokensLeft(s: GameState, seat: FactionId, kind: OrderKind, special: boolean): number {
  let placed = 0;
  for (const p of Object.values(s.planets)) {
    placed += p.orderStack.filter((o) => o.faction === seat && !o.star && o.kind === kind && o.special === special).length;
  }
  return (special ? 1 : 2) - placed;
}
// "The Will of the Conclave": "During the next Planning Phase, you may place 2 orders each time
// you would normally place 1 order (for a maximum of 8 total orders)."
const willOfConclaveActive = (s: GameState, seat: FactionId) => s.factions[seat]!.leadership?.willOfConclaveRound === s.round;
// "Subtle Influence": "each opponent may not place more than 1 order token on this planet". A
// Defend order token is placed on the planet too (sc_bw_rules.pdf.txt p.29: "places the order in
// one friendly area on any planet"), so it counts as that opponent's one order there.
function subtleInfluenceBlocks(s: GameState, seat: FactionId, planetId: string): boolean {
  const si = s.subtleInfluence;
  if (!si || si.round !== s.round || si.planetId !== planetId || si.seat === seat || isTeammate(s, seat, si.seat)) return false;
  const f = s.factions[seat]!;
  const defendHere = f.orders.defendUsed && f.orders.defendPlanet === planetId ? 1 : 0;
  return s.planets[planetId]!.orderStack.filter((o) => o.faction === seat).length + defendHere >= 1;
}

// "Unexpected Action": "Discard at the end of the Planning Phase: Place one of your orders on any
// planet (according to normal placement rules). This will be the fifth order you place this
// phase." — offered to each holder (turn order) once every normal placement is over.
function unexpectedActionTurn(s: GameState, seat: FactionId): boolean {
  const f = s.factions[seat]!;
  if (f.eliminated || !f.eventCardsInPlay.includes('event-unexpected-action') || planningBook(s, seat).unexpectedDone) return false;
  return nextNormalPlanningSeat(s) === undefined;
}

function normalPlanningActions(s: GameState, seat: FactionId, endOfPhase = false): PlanningAction[] {
  const f = s.factions[seat]!;
  if (f.eliminated) return [];
  const book = planningBook(s, seat);
  const out: PlanningAction[] = [];
  const orderable = planetsOrderable(s, seat).filter((planet) => !subtleInfluenceBlocks(s, seat, planet));
  const optional = book.cerebratePending || book.extraPending || book.preemptivePending || endOfPhase;
  if (!book.cerebratePending && !book.preemptivePending && !endOfPhase && regularPlacedOrders(s, seat) >= orderCapFor(s, seat)) return out;
  // Defend order (BW, sc_bw_rules.pdf.txt p.29): resolved immediately, not queued on the order
  // stack, but it is one of the player's four orders (FAQ, see `regularPlacedOrders`); one Defend
  // token per faction. Requires a "friendly area" — one where the seat already holds a base or
  // has units present.
  if (s.mode === 'base+bw' && !f.orders.defendUsed && !endOfPhase) {
    for (const planet of orderable) {
      const hasFriendlyArea = areasOf(s.planets[planet]!).some((a) => isFriendly(a, seat));
      if (hasFriendlyArea) out.push({ type: 'placeOrder', planet, kind: 'defend', special: false });
    }
  }
  const canPlaceSpecial = specialOrdersPlaceable(s, seat);
  // "The Sons of Korhal": "You may use the Star order token" (one token: once per Planning Phase).
  const star = s.mode === 'base+bw' && hasLeadershipEffect(s, seat, 'the-sons-of-korhal') && !book.starPlaced;
  for (const planet of orderable) {
    for (const kind of ['build', 'mobilize', 'research'] as OrderKind[]) {
      if (orderTokensLeft(s, seat, kind, false) > 0) out.push({ type: 'placeOrder', planet, kind, special: false });
      if (canPlaceSpecial && orderTokensLeft(s, seat, kind, true) > 0) out.push({ type: 'placeOrder', planet, kind, special: true });
    }
    if (star) out.push({ type: 'placeOrder', planet, kind: 'build', special: false, star: true });
  }
  if (optional) out.push({ type: 'skip', planet: '', kind: 'build', special: false });
  return out;
}

export function legalPlanningActions(s: GameState, seat: FactionId): PlanningAction[] {
  if (unexpectedActionTurn(s, seat)) return normalPlanningActions(s, seat, true);
  return normalPlanningActions(s, seat);
}

// Normal cap: 4 orders per Planning Phase. "The Will of the Conclave" (Leadership, Aldaris Stage
// III) raises the maximum to 8 total orders during the Planning Phase it applies to. Orders that
// do not count towards the limit (Cerebrate Doggath's free order; the extra order of "Preemptive
// Action" — "You will still place 4 more orders" — and of "Unexpected Action" — "This will be the
// fifth order") are excluded by `regularPlacedOrders`. Both Event cards are timed: Preemptive
// Action before the normal placements (with Cerebrate Doggath's free order), Unexpected Action
// after every normal placement (`unexpectedActionTurn`); the holder may decline ('skip') and keep
// the card.
function orderCapFor(s: GameState, seat: FactionId): number {
  return willOfConclaveActive(s, seat) ? 8 : 4;
}

// "Make Do with Little" (Leadership, Raynor Stage II): "Each of your 'Research and Development'
// and 'Supply' modules are treated as 2 modules of the same type."
function moduleMultiplier(f: FactionState): number {
  return factionHasLeadership(f, 'make-do-with-little') ? 2 : 1;
}
function rndModuleCount(f: FactionState): number {
  return f.sheet.modules.filter((id) => CATALOG.modules[id]?.kind === 'rnd').length * moduleMultiplier(f);
}

// Special ("gold") orders (StarCraft_rules.pdf.txt p.35 "Special Orders"; sc_bw_rules.pdf.txt
// p.4 "Special Order Pool"): base game caps PLACEMENT at the seat's number of built R&D
// modules (still within the overall order cap above); Brood War removes that placement cap
// entirely ("any number of special order tokens may be placed, regardless of modules") and
// instead gates EXECUTION via the pool (see `specialCapacityFor`/`resolveOrder`). "Unconventional
// Strategy" (Event card, Stage III) also removes the base-game placement cap outright.
function specialOrdersPlaceable(s: GameState, seat: FactionId): boolean {
  const f = s.factions[seat]!;
  if (s.mode === 'base+bw') return true;
  if (f.eventCardsInPlay.includes('event-unconventional-strategy')) return true;
  const rndModules = rndModuleCount(f);
  const placedSpecial = countPlacedOrders(s, seat, true);
  return placedSpecial < rndModules;
}

// Special Order Pool capacity (sc_bw_rules.pdf.txt p.4): R&D modules built. The FAQ errata
// (scbw_faq.pdf.txt "Special Order Pool") says "The reference to strategic areas under 'Execute
// Special Order' on page 5 should be ignored" — strategic areas instead bypass the pool entirely.
export function specialCapacityFor(s: GameState, seat: FactionId): number {
  return rndModuleCount(s.factions[seat]!);
}

export function countPlacedOrders(s: GameState, seat: FactionId, specialOnly = false): number {
  let n = 0;
  for (const p of Object.values(s.planets)) {
    n += p.orderStack.filter((o) => o.faction === seat && (!specialOnly || o.special)).length;
  }
  return n;
}

function rotateSeats(order: readonly FactionId[], start: FactionId): FactionId[] {
  const i = order.indexOf(start);
  return i <= 0 ? order.slice() : [...order.slice(i), ...order.slice(0, i)];
}

/**
 * Which seat is next to place a planning order, in strict turn-order round-robin (players place
 * orders one at a time in turn order, 4 orders each — spec/orders.md "Planning Phase"). Purely
 * derived from `s` (no separate turn pointer needed, which matters for multiplayer: host and
 * every client compute the identical answer from the same broadcast GameState without any extra
 * synced cursor). For round `r` in 1..4 (or 1..5 for a seat holding Preemptive/Unexpected
 * Action — see `orderCapFor`), the first seat (in turn order, rotated to start at the current
 * first player — same rotation `runRegroup` advances each round) that hasn't yet placed its
 * `r`-th order is next; a seat with no legal action this round (eliminated, or out of standard
 * orders) is skipped for that round, exactly like the equivalent flat 4-cycle queue this
 * replaces. Returns undefined once the planning phase is fully resolved, or if `s.phase` isn't
 * `'planning'`.
 */
export function nextPlanningSeat(s: GameState): FactionId | undefined {
  const normal = nextNormalPlanningSeat(s);
  if (normal || s.phase !== 'planning') return normal;
  // "Unexpected Action": at the end of the Planning Phase, in turn order.
  return rotateSeats(s.turnOrder, s.firstPlayer).find((seat) => unexpectedActionTurn(s, seat) && legalPlanningActions(s, seat).length > 0);
}

function nextNormalPlanningSeat(s: GameState): FactionId | undefined {
  if (s.phase !== 'planning') return undefined;
  const order = rotateSeats(s.turnOrder, s.firstPlayer);
  const live = order.filter((seat) => !s.factions[seat]!.eliminated);
  // Cerebrate Doggath / Preemptive Action: placed "at the start of each Planning Phase" — before
  // the normal round-robin, in turn order.
  for (const seat of live) {
    if (planningBook(s, seat).cerebratePending && normalPlanningActions(s, seat).length > 0) return seat;
  }
  for (const seat of live) {
    if (planningBook(s, seat).preemptivePending && normalPlanningActions(s, seat).length > 0) return seat;
  }
  // The Will of the Conclave: the second order of the same turn.
  for (const seat of live) {
    if (planningBook(s, seat).extraPending && normalPlanningActions(s, seat).length > 0) return seat;
  }
  const maxRounds = Math.max(4, ...order.map((seat) => orderCapFor(s, seat)));
  for (let round = 1; round <= maxRounds; round++) {
    for (const seat of live) {
      const turnsTaken = regularPlacedOrders(s, seat) - planningBook(s, seat).extra;
      if (turnsTaken >= round) continue;
      if (normalPlanningActions(s, seat).length === 0) continue;
      return seat;
    }
  }
  return undefined;
}

// Places one planning order (synchronous: every choice inside a Defend order takes its default —
// AI / headless / tests). Interactive seats use `beginPlaceOrder`.
export function placeOrder(s: GameState, seat: FactionId, a: PlanningAction, decisions?: Pick<RegroupDecisions, 'option'>): GameState {
  const next = clone(s);
  const r = placeOrderSteps(next, seat, a, makeAsk(decisions, () => false)).next();
  if (!r.done) throw new Error('placeOrder: unexpected pause with no interactive seats — this is an engine bug');
  return r.value;
}

// Interactive placement: a Defend order (BW) is resolved during the Planning Phase and asks for its
// area, the optional pre-moves and nothing else; same session/resume protocol as beginExecution.
export function beginPlaceOrder(
  s: GameState, seat: FactionId, a: PlanningAction, decisions: Pick<RegroupDecisions, 'option'> | undefined, humanSeats: HumanSeats,
): ExecutionSession {
  const human = humanPredicate(humanSeats);
  const working = clone(s);
  return driveSession(placeOrderSteps(working, seat, a, makeAsk(decisions, human)), working);
}

function* placeOrderSteps(next: GameState, seat: FactionId, a: PlanningAction, ask: Ask): Generator<PendingChoice, GameState, unknown> {
  const f = next.factions[seat]!;
  const book = planningBook(next, seat);
  const saveBook = () => { f.planning = { ...book }; };
  if (a.type === 'skip') {
    if (book.cerebratePending) { book.cerebratePending = false; log(next, { seat, msg: 'Cerebrate Doggath: no free order placed' }); }
    else if (book.extraPending) { book.extraPending = false; log(next, { seat, msg: 'The Will of the Conclave: no second order this turn' }); }
    else if (book.preemptivePending) { book.preemptivePending = false; log(next, { seat, msg: 'Preemptive Action: kept (no order placed)' }); }
    else if (unexpectedActionTurn(next, seat)) { book.unexpectedDone = true; log(next, { seat, msg: 'Unexpected Action: kept (no order placed)' }); }
    else throw new Error('nothing to skip');
    saveBook();
    return next;
  }
  const planet = next.planets[a.planet];
  if (!planet) throw new Error(`unknown planet ${a.planet}`);
  const wasFree = book.cerebratePending;
  const wasExtra = !wasFree && book.extraPending;
  // Preemptive Action / Unexpected Action: the extra placement is made by discarding the card.
  const wasPreemptive = !wasFree && !wasExtra && book.preemptivePending && a.kind !== 'defend';
  const wasUnexpected = !wasFree && !wasExtra && !wasPreemptive && a.kind !== 'defend' && unexpectedActionTurn(next, seat);
  // Defend order (BW): "never placed in an order stack" — resolved immediately here instead of
  // being queued for the execution phase (sc_bw_rules.pdf.txt p.29).
  if (a.kind === 'defend') {
    f.orders.defendUsed = true;
    f.orders.defendPlanet = a.planet;
    yield* defendSteps(next, seat, a.planet, ask);
  } else {
    const order: PlacedOrder = { faction: seat, kind: a.kind, special: a.special };
    if (a.star) { order.star = true; book.starPlaced = true; }
    planet.orderStack.unshift(order); // top of stack = executed first
    log(next, { seat, msg: a.star ? `place the Star order on ${a.planet}` : `place ${a.special ? 'special ' : ''}${a.kind} on ${a.planet}${wasFree ? ' (Cerebrate Doggath: free order)' : ''}`, publicMsg: `place an order (face down) on ${a.planet}${wasFree ? ' (Cerebrate Doggath: free order)' : ''}` });
  }
  const stacked = 1;
  if (wasFree) {
    book.cerebratePending = false;
    book.free += stacked;
  } else if (wasExtra) {
    book.extraPending = false;
    book.extra += stacked;
  } else if (wasPreemptive || wasUnexpected) {
    // "Preemptive Action": "You will still place 4 more orders during this planning phase" /
    // "Unexpected Action": "This will be the fifth order you place this phase" — either way the
    // card grants one placement on top of the normal 4.
    const id = wasPreemptive ? 'event-preemptive-action' : 'event-unexpected-action';
    discardOneFromPlay(f, id);
    if (wasPreemptive) book.preemptivePending = false; else book.unexpectedDone = true;
    book.bonus += 1;
    log(next, { seat, msg: `${EVENT_BY_ID.get(id)?.name} discarded: extra order placed` });
  } else if (willOfConclaveActive(next, seat)) {
    book.extraPending = regularPlacedOrders(next, seat) < orderCapFor(next, seat);
  }
  saveBook();
  return next;
}

// Defend order (BW, sc_bw_rules.pdf.txt "Resolving a Defend Order" p.29): "During the planning
// phase, the player places the order in one friendly area on any planet. He may then immediately
// move and/or transport units to the chosen area, as if he were executing a Mobilize order on the
// planet. Finally, he places a guard token in the area". `planetId` is the planet the order was
// placed on; omitted for "Fortified Position" ("Immediately execute a Defend order"), where the
// area may be on any planet. Choices: the area ('defend-area'), then any number of single moves
// ('defend-move': a unit — or every unit of one area — from another area of that planet, or
// transported from an adjacent planet across a route holding one of his transports, into the
// chosen area within its unit limit; each unit moves once). Defaults (AI / headless): own base
// area, else the area with most own units; no moves.
function* defendSteps(s: GameState, seat: FactionId, planetId: string | undefined, ask: Ask): Generator<PendingChoice, void, unknown> {
  type Occ = import('./types').Occupant;
  const f = s.factions[seat]!;
  const planets = planetId ? [s.planets[planetId]!] : Object.values(s.planets);
  const candidates = planets.flatMap((planet) => areasOf(planet).filter((a) => isFriendly(a, seat)));
  if (candidates.length === 0) return;
  const own = (a: AreaState) => a.occupants.filter((o) => o.faction === seat).length;
  const fb = [...candidates].sort((x, y) => Number(y.base === seat) - Number(x.base === seat) || own(y) - own(x))[0]!;
  const pick = yield* ask(seat, 'defend-area', 'Defend order: place it (and the guard token) in which friendly area?',
    candidates.map((a) => ({ id: a.id, label: `${planetOfArea(s, a.id)?.name ?? ''} ${areaLabel(a)}${a.guard ? ' — already guarded' : ''}` })), fb.id);
  const target = candidates.find((a) => a.id === pick) ?? fb;
  const pid = planetOfArea(s, target.id)!.id;
  log(s, { seat, msg: `Defend order placed in ${target.id}` });
  // "as if he were executing a Mobilize order on the planet": units of the planet move, units on
  // adjacent planets linked by one of his transports may be transported; all end in the chosen
  // (friendly) area, so no enemy area is ever entered and the unit limit always applies.
  const linked = [...new Set(s.routes.filter((r) => (r.a === pid || r.b === pid) && r.transports.includes(seat)).map((r) => (r.a === pid ? r.b : r.a)))];
  const origins = [pid, ...linked].flatMap((x) => areasOf(s.planets[x]!).map((a) => ({ a, transported: x !== pid })));
  const moved = new Set<Occ>();
  const blockedByOrbital = (transported: boolean) => transported && orbitalDefenseBlocks(s, seat, target);
  for (let step = 0; step < 200; step++) {
    const options: OptionChoice[] = [];
    for (const { a: from, transported } of origins) {
      if (from === target || blockedByOrbital(transported)) continue;
      const avail = from.occupants.filter((o) => o.faction === seat && !moved.has(o));
      if (avail.length === 0) continue;
      const kinds = [...new Set(avail.map((o) => (o.isHero ? `${o.unitType}*` : o.unitType)))];
      for (const k of kinds) {
        const u = avail.find((o) => (o.isHero ? `${o.unitType}*` : o.unitType) === k)!;
        if (unitLimitCount(f, [...target.occupants.filter((o) => o.faction === seat), u]) > target.unitLimit) continue;
        options.push({ id: `${from.id}|${k}`, label: `${k.replace('*', ' (hero)')} [${avail.filter((o) => o.unitType === u.unitType && !!o.isHero === !!u.isHero).length} in ${from.id}] → ${target.id}${transported ? ' (transported)' : ''}` });
      }
      if (avail.length > 1 && unitLimitCount(f, [...target.occupants.filter((o) => o.faction === seat), ...avail]) <= target.unitLimit) {
        options.push({ id: `all|${from.id}`, label: `All ${avail.length} units in ${from.id} → ${target.id}${transported ? ' (transported)' : ''}` });
      }
    }
    if (options.length === 0) break;
    const ans = yield* ask(seat, 'defend-move', `Defend order: move/transport units into ${target.id} (as if executing a Mobilize order)?`,
      [...options, { id: 'done', label: 'Done moving — place the guard token' }], 'done');
    if (!ans || ans === 'done') break;
    const [head, rest] = [ans.slice(0, ans.indexOf('|')), ans.slice(ans.indexOf('|') + 1)];
    const fromId = head === 'all' ? rest : head;
    const from = origins.find((o) => o.a.id === fromId)?.a;
    if (!from) break;
    const avail = from.occupants.filter((o) => o.faction === seat && !moved.has(o));
    const units = head === 'all' ? avail : [avail.find((o) => (o.isHero ? `${o.unitType}*` : o.unitType) === rest)!].filter(Boolean);
    for (const u of units) moved.add(u);
    from.occupants = from.occupants.filter((o) => !units.includes(o));
    target.occupants.push(...units);
    log(s, { seat, msg: `Defend order: moves ${units.length === 1 ? units[0]!.unitType : `${units.length} units`} from ${from.id} to ${target.id}` });
  }
  target.guard = seat;
  log(s, { seat, msg: `Defend order: guard token placed in ${target.id}` });
}

// ---- Execution phase (M1: obstruction, event-card option, per-decision choices) ----

// State checks that apply "at any point" of the game, run after every resolved order and in the
// Regrouping Phase:
//  - "If at any point a player has no bases or units on the board, he is immediately eliminated"
//    (StarCraft_rules.pdf.txt "Player Elimination").
//  - Guard token: "The token is discarded if the player no longer controls the area"
//    (sc_bw_rules.pdf.txt "Resolving a Defend Order").
export function applyContinuousChecks(s: GameState): void {
  for (const seat of s.turnOrder) {
    const f = s.factions[seat]!;
    if (!f.eliminated && isEliminated(s, seat)) {
      f.eliminated = true;
      log(s, { seat, msg: `eliminated (no bases or units left on the board)` });
    }
  }
  for (const p of Object.values(s.planets)) {
    for (const a of areasOf(p)) {
      if (a.guard && !isFriendly(a, a.guard)) {
        log(s, { seat: a.guard, msg: `guard token in ${a.id} discarded (area no longer controlled)` });
        a.guard = undefined;
      }
    }
  }
}
// "If an eliminated player has any orders in order stacks, they are discarded without effect once
// they reach the top of the stack."
function discardEliminatedTopOrders(s: GameState): void {
  for (const p of Object.values(s.planets)) {
    while (p.orderStack.length > 0 && s.factions[p.orderStack[0]!.faction]!.eliminated) {
      const o = p.orderStack.shift()!;
      log(s, { seat: o.faction, msg: `order on ${p.name} discarded without effect (player eliminated)` });
    }
  }
}

// Generator core of the Execution phase: identical order-resolution loop to the pre-generator
// implementation, just able to `yield` a `PendingChoice` at any decision point belonging to an
// `interactive` seat (see `choose` above). `isInteractive` defaults to "nobody" so the plain
// `runExecution` facade below never actually suspends.
function* runExecutionSteps(
  s: GameState, decisions: ExecutionDecisions | undefined, isInteractive: (seat: FactionId) => boolean,
  alreadyCloned = false,
): Generator<PendingChoice, GameState, unknown> {
  const next = alreadyCloned ? s : clone(s);
  next.phase = 'execution';
  decisions?.bindState?.(next);
  const ask = makeAsk(decisions, isInteractive);
  if (next.mode === 'base+bw') yield* khalaDevoteeStep(next, ask);
  // StarCraft_rules.pdf.txt p.13-14 "The Execution Phase": players take turns "beginning with the
  // first player and moving clockwise"; "the first player must choose one of his orders found at
  // the top of an order stack (i.e., a visible order), reveal it, execute it"; "A player must
  // execute an order on his turn, if possible". "Obstructed Orders": a player whose remaining
  // orders are all covered "draws one Event card ... and play continues with the player on his
  // left"; once all his orders are executed "his turn is simply skipped".
  const seatsInOrder = rotateSeats(next.turnOrder, next.firstPlayer);
  let remaining = true;
  while (remaining) {
    remaining = false;
    let executed = false;
    for (const seat of seatsInOrder) {
      discardEliminatedTopOrders(next);
      if (next.factions[seat]!.eliminated) continue;
      const stacks = Object.values(next.planets).filter((p) => p.orderStack.some((o) => o.faction === seat));
      if (stacks.length === 0) continue;
      remaining = true;
      const visible = stacks.filter((p) => p.orderStack[0]!.faction === seat);
      if (visible.length === 0) {
        const drawn = next.eventDraw.shift();
        if (drawn) next.factions[seat]!.eventCardsHeld.push(drawn);
        log(next, { seat, msg: `obstructed — all remaining orders are covered; ${drawn ? 'draws an Event card' : 'the Event deck is empty'}` });
        continue;
      }
      const pickId = visible.length === 1 ? visible[0]!.id : yield* ask(seat, 'execute-order', 'Choose which of your visible orders to reveal and execute',
        visible.map((p) => ({ id: p.id, label: `${p.name}: your ${p.orderStack[0]!.star ? 'Star' : p.orderStack[0]!.special ? 'special ' + p.orderStack[0]!.kind : p.orderStack[0]!.kind} order` })),
        visible[0]!.id);
      const planet = visible.find((p) => p.id === pickId) ?? visible[0]!;
      const order = planet.orderStack.shift()!;
      executed = true;
      // "The Event Card Option": after revealing the chosen order, "he may choose to draw an Event
      // card instead of executing the specific ability of that order".
      const label = order.star ? 'Star' : `${order.special ? 'special ' : ''}${order.kind}`;
      const eventOption = yield* ask(seat, `event-card-option:${order.star ? 'star' : order.kind}:${planet.id}`, `Your ${label} order on ${planet.name} is revealed: execute it, or draw an Event card instead?`,
        [{ id: 'execute', label: `Execute the ${label} order` }, { id: 'event', label: 'Draw an Event card instead (Event Card Option)' }], 'execute');
      if (eventOption === 'event') {
        const drawn = next.eventDraw.shift();
        if (drawn) next.factions[seat]!.eventCardsHeld.push(drawn);
        log(next, { seat, msg: `revealed a ${label} order on ${planet.name} and took the Event Card Option${drawn ? '' : ' (the Event deck is empty)'}` });
        continue;
      }
      let kind = order.kind; let special = order.special;
      // "The Sons of Korhal": "When executing it, you may choose to use it as a Mobilize, Research,
      // or Build order. You may choose to treat it as a special order (following all special
      // order rules and restrictions)."
      if (order.star) {
        kind = ((yield* ask(seat, 'star-order-kind', `The Sons of Korhal: execute the Star order on ${planet.id} as which order?`,
          [{ id: 'build', label: 'Build' }, { id: 'mobilize', label: 'Mobilize' }, { id: 'research', label: 'Research' }],
          factionHasBase(next, seat, planet.id) ? 'build' : 'mobilize')) ?? 'build') as OrderKind;
        special = (yield* ask(seat, 'star-order-special', 'The Sons of Korhal: treat the Star order as a special (gold) order?',
          [{ id: 'yes', label: 'Yes — special order' }, { id: 'no', label: 'No — standard order' }], 'yes')) === 'yes';
        log(next, { seat, msg: `The Sons of Korhal: Star order executed as a ${special ? 'special ' : ''}${kind} order` });
      }
      // "Terran Civilization" / "Deathblow": "Each time you reveal an order during the next Action
      // Phase, you may execute it as if it were a special (gold) Build [Mobilize] order. Then place
      // it back in your pile of unused order tokens."
      const lead = next.factions[seat]!.leadership;
      let asSpecial = false;
      for (const [round, as, card] of [[lead?.terranCivilizationRound, 'build', 'Terran Civilization'], [lead?.deathblowRound, 'mobilize', 'Deathblow']] as const) {
        if (asSpecial || round !== next.round) continue;
        const pick = yield* ask(seat, as === 'build' ? 'terran-civilization' : 'deathblow',
          `${card}: execute this ${kind} order on ${planet.id} as a special (gold) ${as === 'build' ? 'Build' : 'Mobilize'} order?`,
          [{ id: 'yes', label: `Yes — special ${as === 'build' ? 'Build' : 'Mobilize'}` }, { id: 'no', label: `No — execute it as ${special ? 'a special ' : 'a '}${kind} order` }],
          kind === as ? 'yes' : 'no');
        if (pick === 'yes') { asSpecial = true; kind = as; log(next, { seat, msg: `${card}: order executed as a special ${as} order (token returned unused)` }); }
      }
      yield* resolveOrder(next, seat, kind, planet.id, decisions, special, isInteractive, asSpecial);
      applyContinuousChecks(next);
    }
    // Every non-empty stack has a visible top order whose owner can execute it, so a full pass
    // with no execution only happens if those owners were eliminated mid-phase.
    if (!executed) { discardEliminatedTopOrders(next); if (!Object.values(next.planets).some((p) => p.orderStack.length > 0)) break; if (!seatsInOrder.some((x) => !next.factions[x]!.eliminated && Object.values(next.planets).some((p) => p.orderStack[0]?.faction === x))) break; }
  }
  return next;
}

// "Khala Devotee" (Leadership, Aldaris Stage II): "At the end of each Planning Phase, you may
// choose an order stack. Take the bottom order token from that stack and place it on the top."
// Resolved as the first step of the Action Phase (immediately after the last order is placed).
function* khalaDevoteeStep(s: GameState, ask: Ask): Generator<PendingChoice, void, unknown> {
  for (const seat of rotateSeats(s.turnOrder, s.firstPlayer)) {
    const f = s.factions[seat]!;
    if (f.eliminated || !factionHasLeadership(f, 'khala-devotee')) continue;
    const stacks = Object.values(s.planets).filter((p) => p.orderStack.length >= 2);
    const fb = stacks.find((p) => p.orderStack[p.orderStack.length - 1]!.faction === seat && p.orderStack[0]!.faction !== seat);
    const pick = yield* ask(seat, 'khala-devotee', 'Khala Devotee: choose an order stack to move its bottom order token to the top',
      [...stacks.map((p) => ({ id: p.id, label: `${p.id} (${p.orderStack.length} orders; bottom: ${p.orderStack[p.orderStack.length - 1]!.faction})` })), SKIP],
      fb?.id ?? SKIP.id);
    const planet = pick && pick !== SKIP.id ? s.planets[pick] : undefined;
    if (!planet || planet.orderStack.length < 2) continue;
    planet.orderStack.unshift(planet.orderStack.pop()!);
    log(s, { seat, msg: `Khala Devotee: bottom order of ${planet.id} moved to the top` });
  }
}

// The original, fully-synchronous API: used by every headless/test/AI-vs-AI caller. Drives the
// generator to completion in one pass with no seat marked interactive, so `choose()` always
// takes the hook-or-fallback branch and NEVER actually yields — behavior is bit-for-bit
// identical to the pre-generator implementation.
export function runExecution(s: GameState, decisions?: ExecutionDecisions): GameState {
  const gen = runExecutionSteps(s, decisions, () => false);
  const r = gen.next();
  if (!r.done) throw new Error('runExecution: unexpected pause with no interactive seats — this is an engine bug');
  return r.value;
}

// ---- Interactive Execution (UI-driven pause/resume) ----
//
// `beginExecution`/`resumeExecution` drive the exact same `runExecutionSteps` generator, but with
// `humanSeats` marked interactive: a decision with no synchronous hook for one of those seats
// suspends instead of using the default heuristic, exposing a `PendingChoice` for the UI to
// answer. Every OTHER seat (AI-controlled, or simply not in `humanSeats`) behaves exactly as
// `runExecution` always has — hook-or-fallback, no pause. The live generator itself is kept only
// in the returned `ExecutionSession` object (never inside `GameState`), so `GameState` stays
// fully JSON-serializable at all times; a session is a client-side-only cursor, not part of the
// saved/broadcast game state (see App.tsx: an in-progress Execution session is not autosaved —
// reloading mid-decision restarts that Execution phase from its pre-Execution GameState).
export interface ExecutionSession {
  done: boolean;
  state?: GameState; // set once done === true
  pendingChoice?: PendingChoice; // set once done === false
  gen: Generator<PendingChoice, GameState, unknown>;
  /** The live working state mid-session (READ-ONLY for UI, e.g. to review the battle that just ended). */
  working: GameState;
}
function driveSession(gen: Generator<PendingChoice, GameState, unknown>, working: GameState, answer?: unknown): ExecutionSession {
  const r = answer === undefined ? gen.next() : gen.next(answer);
  return r.done ? { done: true, state: r.value, gen, working } : { done: false, pendingChoice: r.value, gen, working };
}
export function beginExecution(s: GameState, decisions: ExecutionDecisions | undefined, humanSeats: HumanSeats): ExecutionSession {
  const human = humanPredicate(humanSeats);
  const working = clone(s);
  const gen = runExecutionSteps(working, decisions, human, true);
  return driveSession(gen, working);
}
export function resumeExecution(session: ExecutionSession, answer: unknown): ExecutionSession {
  if (session.done) throw new Error('resumeExecution: session is already done');
  return driveSession(session.gen, session.working, answer);
}

// Double Time (Stage III Event card, play-area): "Immediately before executing one of your
// orders: You may discard this card to remove all of your workers from your Resource cards and
// place them in your Worker Pool area." In this engine a worker placed on a Resource card has been
// moved out of the Worker Pool (`pay`: workerPool -> unavailableWorkers, `ResourceCardState.
// workers` += 1), so the printed effect clears every non-permanent Resource card's workers and
// moves them back into the Worker Pool, where they can be spent again this round. Offered to the
// owner before each of his orders ('double-time'); default: use it as soon as at least one worker
// sits on a Resource card.
function* doubleTimeStep(s: GameState, seat: FactionId, ask: Ask): Generator<PendingChoice, void, unknown> {
  const f = s.factions[seat]!;
  if (!f.eventCardsInPlay.includes('event-double-time')) return;
  const onCards = Object.values(f.resourceCards).reduce((n, c) => n + c.workers, 0);
  const pick = yield* ask(seat, 'double-time', `Double Time: discard it to return all ${onCards} worker(s) on your Resource cards to your Worker Pool before executing this order?`,
    [{ id: 'use', label: 'Discard Double Time' }, { id: 'keep', label: 'Keep it' }], onCards > 0 ? 'use' : 'keep');
  if (pick !== 'use') return;
  discardOneFromPlay(f, 'event-double-time');
  for (const c of Object.values(f.resourceCards)) c.workers = 0;
  const back = Math.min(onCards, f.unavailableWorkers);
  f.workerPool += back;
  f.unavailableWorkers -= back;
  log(s, { seat, msg: `Double Time discarded: ${back} worker(s) returned from Resource cards to the Worker Pool` });
}

// Special ("gold") order execution gate — see `specialOrdersPlaceable`/`specialCapacityFor`.
// Base game: no pool exists; placement is already capped by R&D modules (see
// `specialOrdersPlaceable`), so an executed special order always applies its bonus. Brood War:
// Strategic Areas (sc_bw_rules.pdf.txt "Strategic Areas") — "all special orders he executes on
// the planet are not placed in his special order pool, and are instead returned to his pile of
// unused order tokens" (standard orders there may be treated as special — see `resolveOrder`).
// Otherwise: "Execute Special Order" (apply bonus, add to pool) is available only while
// `specialPool < specialCapacityFor`; once full, the order becomes the "Event Card Option"
// (draw 1 Event card, no bonus, token returned unspent). "Desperate Measures" ("After revealing a
// special order during the Action Phase, you may discard this card to execute it and place it
// back in your pile of unused order tokens (instead of in your special order pool)") is offered
// as a choice ('desperate-measures'; default: only when the pool is full) and "Unconventional
// Strategy" bypasses the pool-full block.
function* resolveSpecialOrderGate(s: GameState, seat: FactionId, planetId: string, ask: Ask): Generator<PendingChoice, 'execute' | 'event-card-option', unknown> {
  const f = s.factions[seat]!;
  if (s.mode !== 'base+bw') return 'execute';
  const planet = s.planets[planetId]!;
  if (areasOf(planet).some((a) => a.strategic && controlsArea(a, seat))) return 'execute';
  const bypassCap = f.eventCardsInPlay.includes('event-unconventional-strategy');
  const poolFull = !bypassCap && f.orders.specialPool >= specialCapacityFor(s, seat);
  if (f.eventCardsInPlay.includes('event-desperate-measures')) {
    const pick = yield* ask(seat, 'desperate-measures',
      `Desperate Measures: discard it to execute this special order and return it to your unused orders (instead of your special order pool${poolFull ? ' — the pool is full' : ''})?`,
      [{ id: 'use', label: 'Discard Desperate Measures' }, { id: 'keep', label: 'Keep it' }], poolFull ? 'use' : 'keep');
    if (pick === 'use') {
      discardOneFromPlay(f, 'event-desperate-measures');
      log(s, { seat, msg: `Desperate Measures discarded: special order executed without entering the pool` });
      return 'execute';
    }
  }
  if (!poolFull) {
    if (!bypassCap) f.orders.specialPool += 1;
    return 'execute';
  }
  return 'event-card-option';
}

function* resolveOrder(
  s: GameState, seat: FactionId, kind: OrderKind, planetId: string,
  decisions: ExecutionDecisions | undefined, special: boolean, isInteractive: (seat: FactionId) => boolean,
  leadershipSpecial = false,
): Generator<PendingChoice, void, unknown> {
  const ask = makeAsk(decisions, isInteractive);
  yield* doubleTimeStep(s, seat, ask);
  let bonus = leadershipSpecial;
  // Strategic Areas (BW gold hexagon, sc_bw_rules.pdf.txt "Strategic Areas"): "When a player
  // controls one of these areas, he may treat all order tokens that he executes on the same planet
  // as if they were special order tokens" — a standard order there is upgraded at its owner's
  // choice ('strategic-area', default yes); either way it never enters the special order pool.
  const planet = s.planets[planetId]!;
  const strategic = s.mode === 'base+bw' && kind !== 'defend'
    && areasOf(planet).some((a) => a.strategic && controlsArea(a, seat));
  let strategicFree = strategic && special;
  if (strategic && !special && !leadershipSpecial) {
    const pick = yield* ask(seat, 'strategic-area', `You control a strategic area on ${planet.name}: treat this ${kind} order as a special order?`,
      [{ id: 'special', label: 'Treat it as a special order' }, { id: 'standard', label: 'Execute it as a standard order' }], 'special');
    strategicFree = pick !== 'standard';
    if (strategicFree) log(s, { seat, msg: `strategic area on ${planet.name}: ${kind} order treated as a special order` });
  }
  if (strategicFree || leadershipSpecial) {
    bonus = true;
  } else if (special && kind !== 'defend') {
    if ((yield* resolveSpecialOrderGate(s, seat, planetId, ask)) === 'event-card-option') {
      const f = s.factions[seat]!;
      const drawn = s.eventDraw.shift();
      if (drawn) f.eventCardsHeld.push(drawn);
      log(s, { seat, msg: `special ${kind} order: pool full, drew an Event card instead of executing` });
      return;
    }
    bonus = true;
  }
  switch (kind) {
    case 'build': return yield* resolveBuild(s, seat, planetId, decisions, bonus, isInteractive(seat));
    case 'mobilize': return yield* resolveMobilize(s, seat, planetId, decisions?.mobilize?.[seat], decisions, bonus, isInteractive);
    case 'research': return yield* resolveResearch(s, seat, planetId, decisions?.research?.[seat], bonus, isInteractive(seat), ask);
    case 'defend': return; // unreachable: Defend orders resolve immediately in placeOrder, never queued
  }
}

// Faithful Build order sequence (StarCraft_rules.pdf.txt p.20 "Build Order Sequence"), done
// strictly in the rulebook's mandated order:
//   1. If a base is present: build any number of workers/transports, and units up to the
//      unit build limit.
//   2. If a base OR a friendly unit is present: purchase one building and/or one module.
//   3. If a friendly unit is present but no base: build a new base.
// Which specific workers/units/building/module to buy is not a rule — it is a strategic
// decision the physical game leaves to the player: interactive seats pick every purchase
// through the 'buildUnit' / 'buildUpgrade' / 'buildBase' PendingChoices; AI / headless seats use
// the hooks or the documented greedy default: units first (combat readiness), then one transport
// toward an unlinked adjacent planet, then workers with any resource capacity left over.
// Tech-required Units (StarCraft_rules.pdf.txt p.36-37; `unlocks` in technologyCards.ts):
// technologies whose owner may build a listed unit by destroying prerequisite units. Core
// printings state a fixed cost; Brood War printings say "paying their cost" (`'unit'`), i.e. the
// unit's Faction Sheet cost.
const TECH_REQUIRED_UNITS = TECHNOLOGY_CARDS.flatMap(
  (tech) => (tech.unlocks ?? []).map((u) => ({
    tech,
    req: { ...u, cost: u.cost === 'unit' ? (CATALOG.units[u.unitType]?.cost ?? { minerals: 0, gas: 0 }) : u.cost },
  })),
);

function* resolveBuild(
  s: GameState, seat: FactionId, planetId: string,
  decisions: ExecutionDecisions | undefined,
  special: boolean, interactive: boolean,
): Generator<PendingChoice, void, unknown> {
  const f = s.factions[seat]!;
  const planet = s.planets[planetId]!;
  // Identifies this Build order's purchases so the UI can offer "standard payment for the rest of this Build".
  const payScope = `build:${s.round}:${seat}:${planetId}:${s.log.length}`;
  const hasBase = factionHasBase(s, seat, planetId);
  const hasPresence = hasBase || factionHasPresence(s, seat, planetId);
  if (!hasPresence) { // "the Build order has no effect" (p.20)
    log(s, { seat, msg: `build on ${planetId} has no effect (no base or units on the planet)` });
    return;
  }

  const built: string[] = [];
  let unitsBuilt = 0;
  // Tech-required units (p.35): "a player can only destroy a unit that existed on the active
  // planet before the Build order was executed" — per area and type, how many such units remain.
  const preexisting = new Map<string, number>();
  for (const a of areasOf(planet)) for (const o of a.occupants) {
    if (o.faction === seat && !o.isHero) preexisting.set(`${a.id}|${o.unitType}`, (preexisting.get(`${a.id}|${o.unitType}`) ?? 0) + 1);
  }
  // Special Build order (StarCraft_rules.pdf.txt p.35): "+1 unit build limit" and "a one-
  // resource discount ... off the regular cost of a single unit, base, transport, building, or
  // module" — the player picks which purchase gets it ('+d' answer suffix).
  const effectiveLimit = f.sheet.unitBuildLimit + (special ? 1 : 0);
  // Leadership (base+bw): "Conclave Fleet" — "Whenever you build a unit, you may place it on this
  // card rather than on a planet"; "Covert Operations" — "When you build a Ghost, you may place it
  // on this card (instead of on the active planet)"; "Make Do with Little" — "Each time you
  // execute a Build order, you may build 1 free worker or transport".
  // Both cards trigger on BUILDING only, so the card placement is offered for units bought with a
  // Build order (incl. Teeming Spawn's Build order); units GAINED from Event / Leadership effects
  // (Scouting Party, Reinforcements, Scorched Earth Policy, ...) are placed in areas as their own
  // text says — except Fenix, whose text explicitly allows "or on your 'Conclave Fleet'
  // Leadership card" (see `gainHero`).
  const conclave = s.mode === 'base+bw' && (f.leadership?.inPlay ?? []).includes(CONCLAVE_FLEET_ID);
  const covert = s.mode === 'base+bw' && (f.leadership?.inPlay ?? []).includes(COVERT_OPERATIONS_ID);
  let makeDoFree = s.mode === 'base+bw' && hasBase && factionHasLeadership(f, 'make-do-with-little');
  let discountAvailable = special;
  const costWith = (cost: { minerals: number; gas: number }, useDiscount: boolean) => useDiscount ? applyDiscount(cost, 1) : cost;
  const affordableMaybeDiscounted = (cost: { minerals: number; gas: number }) => canAfford(f, cost) || (discountAvailable && canAfford(f, applyDiscount(cost, 1)));
  // Splits an answer into its option id and the "apply the discount" flag.
  const parse = (answer: unknown) => {
    const str = typeof answer === 'string' ? answer : '';
    return str.endsWith('+d') ? { id: str.slice(0, -2), discount: true } : { id: str, discount: false };
  };

  // Step 1 (p.20): "If the active player has an existing base on the active planet, he may build
  // any number of workers and transports, and build a number of units equal to his unit build
  // limit" — in any mix and order, until he stops. Infested Terran (at an own Infested Command
  // Center, no base needed, sc_bw_rules p.36) and tech-required units (destroying prerequisite
  // units on the planet, "Tech-required Units" p.36-37) share the unit build limit.
  const unlocked = new Set(hasBase
    ? f.sheet.buildings.flatMap((b) => CATALOG.buildings[b]?.unlocks ?? [])
      .filter((t) => s.mode === 'base+bw' || CATALOG.units[t]?.expansion === 'base')
    : []);
  let transportsBuilt = 0;
  for (;;) {
    const opts: UnitBuildCandidate[] = [];
    // Unit limit, with the BW Assist module letting one assist unit per area not count.
    const fitsIn = (a: AreaState, t: string) => unitLimitCount(f, [...a.occupants, { faction: seat, unitType: t }]) <= a.unitLimit;
    const roomIn = (a: AreaState) => a.occupants.length < a.unitLimit;
    // "places the unit on any friendly or empty area on the active planet" (p.21).
    const placeable = areasOf(planet).filter((a) => !a.occupants.some((o) => o.faction !== seat) && (!a.base || a.base === seat));
    const friendlyFirst = [...placeable].sort((x, y) =>
      Number(y.base === seat || y.occupants.some((o) => o.faction === seat)) - Number(x.base === seat || x.occupants.some((o) => o.faction === seat)));
    if (hasBase && unitsBuilt < effectiveLimit) {
      for (const t of unlocked) {
        const u = CATALOG.units[t];
        if (!u || !affordableMaybeDiscounted(u.cost) || unitsInPlay(s, seat, u.type) >= u.figureLimit) continue;
        for (const a of friendlyFirst.filter((x) => fitsIn(x, u.type))) {
          opts.push({ id: `unit:${u.type}@${a.id}`, kind: 'unit', label: `${u.type} → ${a.id}`, unitType: u.type, minerals: u.cost.minerals, gas: u.cost.gas, areaId: a.id, discountable: true });
        }
        const cardId = conclave ? CONCLAVE_FLEET_ID : covert && u.type === 'ghost' ? COVERT_OPERATIONS_ID : undefined;
        if (cardId) {
          const cardName = LEADERSHIP_CARDS_BY_ID.get(cardId)?.name ?? cardId;
          opts.push({ id: `unit:${u.type}@card:${cardId}`, kind: 'unit', label: `${u.type} → "${cardName}" card`, unitType: u.type, minerals: u.cost.minerals, gas: u.cost.gas, areaId: `card:${cardId}`, discountable: true });
        }
      }
    }
    if (makeDoFree) {
      if (canGainWorker(f)) opts.push({ id: 'free-worker', kind: 'worker', label: 'Worker (free — Make Do with Little)', unitType: 'worker', minerals: 0, gas: 0, areaId: '' });
      s.routes.forEach((r, i) => {
        if ((r.a === planetId || r.b === planetId) && !r.transports.includes(seat) && canGainTransport(s, seat)) {
          const other = r.a === planetId ? r.b : r.a;
          opts.push({ id: `free-transport:${i}`, kind: 'transport', label: `Transport ${planetId} ↔ ${other} (free — Make Do with Little)`, unitType: 'transport', minerals: 0, gas: 0, areaId: other });
        }
      });
    }
    if (hasBase && canAfford(f, WORKER_COST) && canGainWorker(f)) {
      opts.push({ id: 'worker', kind: 'worker', label: 'Worker', unitType: 'worker', minerals: WORKER_COST.minerals, gas: WORKER_COST.gas, areaId: '' });
    }
    if (hasBase && affordableMaybeDiscounted(TRANSPORT_COST) && canGainTransport(s, seat)) {
      s.routes.forEach((r, i) => {
        if ((r.a === planetId || r.b === planetId) && !r.transports.includes(seat)) {
          const other = r.a === planetId ? r.b : r.a;
          opts.push({ id: `transport:${i}`, kind: 'transport', label: `Transport ${planetId} ↔ ${other}${r.kind === 'zaxis' ? ' (z-axis)' : ''}`, unitType: 'transport', minerals: TRANSPORT_COST.minerals, gas: TRANSPORT_COST.gas, areaId: other, discountable: true });
        }
      });
    }
    const infestedTerran = CATALOG.units['infested-terran'];
    if (f.race === 'zerg' && infestedTerran && unitsBuilt < effectiveLimit && affordableMaybeDiscounted(infestedTerran.cost)
      && unitsInPlay(s, seat, 'infested-terran') < infestedTerran.figureLimit) {
      for (const a of areasOf(planet)) {
        if (a.installation?.kind === 'infested-command-center' && a.installation.faction === seat && roomIn(a)) {
          opts.push({ id: `infested:${a.id}`, kind: 'infested', label: `Infested Terran → ${a.id}`, unitType: 'infested-terran', minerals: infestedTerran.cost.minerals, gas: infestedTerran.cost.gas, areaId: a.id, discountable: true });
        }
      }
    }
    if (unitsBuilt < effectiveLimit) {
      for (const { tech, req } of TECH_REQUIRED_UNITS) {
        if (!f.technologyInPlay.includes(tech.id) || !affordableMaybeDiscounted(req.cost)) continue; // exact printing (mode-specific)
        if (unitsInPlay(s, seat, req.unitType) >= (CATALOG.units[req.unitType]?.figureLimit ?? Infinity)) continue;
        const prereqIn = (a: AreaState) => Math.min(preexisting.get(`${a.id}|${req.destroys.unitType}`) ?? 0,
          a.occupants.filter((o) => o.faction === seat && !o.isHero && o.unitType === req.destroys.unitType).length);
        const total = areasOf(planet).reduce((n, a) => n + prereqIn(a), 0);
        if (total < req.destroys.count) continue;
        for (const a of areasOf(planet).filter((x) => prereqIn(x) > 0).sort((x, y) => prereqIn(y) - prereqIn(x))) {
          opts.push({ id: `morph:${req.unitType}@${a.id}`, kind: 'morph', label: `${req.unitType} (destroy ${req.destroys.count} ${req.destroys.unitType}) → ${a.id}`, unitType: req.unitType, minerals: req.cost.minerals, gas: req.cost.gas, areaId: a.id, discountable: true });
        }
      }
    }
    if (opts.length === 0 && !interactive) break;
    if (interactive && voluntaryDestroyOptions(s, seat).length > 0) {
      opts.push({ id: 'destroy', kind: 'destroy', label: 'Voluntarily destroy one of your units, bases or transports (e.g. to make room)…', unitType: '', minerals: 0, gas: 0, areaId: '' });
    }
    if (opts.length === 0) break;
    opts.push({ id: 'done', kind: 'done', label: 'Done building units/workers/transports', unitType: '', minerals: 0, gas: 0, areaId: '' });

    // Default (AI / headless): cheapest unit, then one transport, then workers, then Infested
    // Terran, then tech-required units round-robin; the discount goes to the first purchase.
    const greedy = (): string => {
      const cheap = (k: UnitBuildCandidate['kind']) => opts.filter((o) => o.kind === k && canAfford(f, costWith(o, discountAvailable && !!o.discountable)))
        .sort((x, y) => x.minerals + x.gas - (y.minerals + y.gas))[0];
      const morphs = opts.filter((o) => o.kind === 'morph' && canAfford(f, costWith(o, discountAvailable)));
      const morphPick = morphs.sort((x, y) => built.filter((b) => b === x.unitType).length - built.filter((b) => b === y.unitType).length)[0];
      const free = opts.find((o) => o.id === 'free-worker');
      const units = opts.filter((o) => o.kind === 'unit' && !o.areaId.startsWith('card:'));
      const unitPick = units.filter((o) => canAfford(f, costWith(o, discountAvailable && !!o.discountable)))
        .sort((x, y) => x.minerals + x.gas - (y.minerals + y.gas))[0];
      const pick = free ?? unitPick ?? (transportsBuilt === 0 ? cheap('transport') : undefined) ?? cheap('worker') ?? cheap('infested') ?? morphPick;
      return pick ? `${pick.id}${discountAvailable && pick.discountable ? '+d' : ''}` : 'done';
    };
    const hook = decisions?.buildUnit?.[seat];
    const answer = yield* choose<string>(
      interactive, hook && (() => hook(seat, planetId, opts)),
      { kind: 'buildUnit', seat, planetId, candidates: opts, unitsBuilt, unitLimit: effectiveLimit, discountAvailable },
      greedy,
    );
    let { id, discount } = parse(answer);
    let opt = opts.find((o) => o.id === id)
      ?? opts.find((o) => (o.kind === 'unit' || o.kind === 'morph' || o.kind === 'infested') && o.unitType === id);
    if (!opt) { ({ id, discount } = parse(greedy())); opt = opts.find((o) => o.id === id); }
    if (!opt || opt.kind === 'done') break;
    if (opt.kind === 'destroy') { yield* voluntaryDestroyStep(s, seat, makeAsk(decisions, () => interactive)); continue; }
    const useDiscount = discount && discountAvailable && !!opt.discountable;
    const cost = costWith(opt, useDiscount);
    if (!canAfford(f, cost)) break;
    const unitPlan = yield* choosePayment(s, f, cost, interactive, opt.label, payScope);
    pay(s, f, cost, unitPlan);
    if (useDiscount) discountAvailable = false;
    if (opt.id === 'free-worker' || opt.id.startsWith('free-transport:')) makeDoFree = false;
    if (opt.kind === 'worker') {
      f.unavailableWorkers += 1; // the newly built worker itself (population growth)
      built.push('worker');
    } else if (opt.kind === 'transport') {
      s.routes[Number(opt.id.split(':')[1])]!.transports.push(seat);
      transportsBuilt += 1;
      built.push('transport');
    } else if (opt.kind === 'morph') {
      const req = TECH_REQUIRED_UNITS.find((x) => x.req.unitType === opt!.unitType && f.technologyInPlay.includes(x.tech.id))!.req;
      const chosen = planet.areas[opt.areaId]!;
      const dType = req.destroys.unitType;
      const left = (a: AreaState) => Math.min(preexisting.get(`${a.id}|${dType}`) ?? 0,
        a.occupants.filter((o) => o.faction === seat && !o.isHero && o.unitType === dType).length);
      const destroyOne = (a: AreaState) => {
        const i = a.occupants.findIndex((o) => o.faction === seat && !o.isHero && o.unitType === dType);
        if (i >= 0) a.occupants.splice(i, 1);
        preexisting.set(`${a.id}|${dType}`, (preexisting.get(`${a.id}|${dType}`) ?? 1) - 1);
      };
      // The new unit goes where one of the destroyed units was: one from the chosen area, the
      // rest from any area(s) of the active planet the player picks.
      destroyOne(chosen);
      for (let k = 1; k < req.destroys.count; k++) {
        const from = areasOf(planet).filter((a) => left(a) > 0);
        if (from.length === 0) break;
        const pickId = from.length === 1 ? from[0]!.id : yield* makeAsk(decisions, () => interactive)(seat, 'morph-destroy',
          `${opt.unitType}: destroy another ${dType} from which area?`,
          from.map((a) => ({ id: a.id, label: `${a.id} (${left(a)} ${dType})` })), left(chosen) > 0 ? chosen.id : from[0]!.id);
        destroyOne(from.find((a) => a.id === pickId) ?? from[0]!);
      }
      chosen.occupants.push({ faction: seat, unitType: opt.unitType as UnitType });
      unitsBuilt += 1;
      built.push(opt.unitType);
    } else if (opt.areaId.startsWith('card:')) {
      const cardId = opt.areaId.slice(5);
      const lead = f.leadership!;
      lead.cardUnits = lead.cardUnits ?? {};
      (lead.cardUnits[cardId] = lead.cardUnits[cardId] ?? []).push({ faction: seat, unitType: opt.unitType as UnitType });
      unitsBuilt += 1;
      built.push(`${opt.unitType} (on ${LEADERSHIP_CARDS_BY_ID.get(cardId)?.name ?? cardId})`);
    } else {
      planet.areas[opt.areaId]!.occupants.push({ faction: seat, unitType: opt.unitType as UnitType });
      unitsBuilt += 1;
      built.push(opt.unitType);
    }
  }

  // Step 2 — one building and/or one module (base OR friendly unit required, p.22).
  for (const category of ['building', 'module'] as const) {
    const all = category === 'building' ? buildingCandidates(f, s.mode) : moduleCandidates(f, s.mode);
    const cands: UpgradeCandidate[] = all.filter((c) => affordableMaybeDiscounted(c.cost))
      .map((c) => ({ id: c.id, label: c.label, minerals: c.cost.minerals, gas: c.cost.gas }));
    if (cands.length === 0) continue;
    const greedy = (): string | undefined => {
      const pick = all.find((c) => canAfford(f, costWith(c.cost, discountAvailable)));
      return pick ? `${pick.id}${discountAvailable ? '+d' : ''}` : undefined;
    };
    const hook = decisions?.buildUpgrade?.[seat];
    const answer = yield* choose<string | undefined>(
      interactive, hook && (() => hook(seat, category, cands, planetId)),
      { kind: 'buildUpgrade', seat, planetId, category, candidates: cands, discountAvailable },
      greedy,
    );
    const { id, discount } = parse(answer);
    const c = all.find((x) => x.id === id);
    if (!c) continue;
    const useDiscount = discount && discountAvailable;
    if (!canAfford(f, costWith(c.cost, useDiscount))) continue;
    const upPlan = yield* choosePayment(s, f, costWith(c.cost, useDiscount), interactive, `${category}: ${c.label}`, payScope);
    pay(s, f, costWith(c.cost, useDiscount), upPlan);
    if (useDiscount) discountAvailable = false;
    if (category === 'building') applyBuilding(f, c.id); else applyModule(f, c.id);
    built.push(`${category}:${c.id}`);
  }

  // Step 3 — new base (friendly unit present, no existing base; never in an area holding an
  // enemy base, p.22).
  if (!hasBase && affordableMaybeDiscounted(NEW_BASE_COST) && basesOwned(s, seat) < BASE_TOKENS_PER_FACTION) {
    const cands: BaseCandidate[] = areasOf(planet)
      .filter((a) => a.occupants.some((o) => o.faction === seat) && !a.base && !a.installation)
      .filter((a) => !teamWouldFillPlanet(s, seat, planet, a))
      .sort((a, b) => b.amount - a.amount)
      .map((a) => ({ areaId: a.id, yields: a.yields, amount: a.amount }));
    if (cands.length) {
      const hook = decisions?.buildBase?.[seat];
      const answer = yield* choose<string | undefined>(
        interactive, hook && (() => hook(seat, planetId, cands)),
        { kind: 'buildBase', seat, planetId, candidates: cands, discountAvailable },
        () => canAfford(f, costWith(NEW_BASE_COST, discountAvailable)) ? `${cands[0]!.areaId}${discountAvailable ? '+d' : ''}` : undefined,
      );
      const { id, discount } = parse(answer);
      const spot = cands.some((c) => c.areaId === id) ? planet.areas[id] : undefined;
      const useDiscount = discount && discountAvailable;
      if (spot && canAfford(f, costWith(NEW_BASE_COST, useDiscount))) {
        const basePlan = yield* choosePayment(s, f, costWith(NEW_BASE_COST, useDiscount), interactive, `New base in ${spot.id}`, payScope);
        pay(s, f, costWith(NEW_BASE_COST, useDiscount), basePlan);
        if (useDiscount) discountAvailable = false;
        spot.base = seat;
        // Resource cards are gained in step 3 of the Regrouping Phase, not when the base is built.
        built.push(`base@${spot.id}`);
      }
    }
  }

  if (built.length) log(s, { seat, msg: `build on ${planetId}: ${built.join(', ')}` });
}
// Team Game Restriction (scbw_faq.pdf.txt, core game only): "a player cannot build a base on a
// planet if it will cause his team to have a base on every area of the planet."
function teamWouldFillPlanet(s: GameState, seat: FactionId, planet: GameState['planets'][string], spot: AreaState): boolean {
  const team = s.teams?.[seat];
  if (s.mode !== 'base' || team === undefined) return false;
  return areasOf(planet).every((a) => a.id === spot.id || (a.base !== undefined && s.teams?.[a.base] === team));
}
function applyDiscount(cost: { minerals: number; gas: number }, discount: number): { minerals: number; gas: number } {
  let d = discount;
  let minerals = cost.minerals; let gas = cost.gas;
  const fromMinerals = Math.min(minerals, d); minerals -= fromMinerals; d -= fromMinerals;
  const fromGas = Math.min(gas, d); gas -= fromGas; d -= fromGas;
  return { minerals, gas };
}

// Buildings a faction may purchase next: the next level of an owned building type, or level 1
// of an unowned type (p.20-21 upgrades), lowest level first.
// Only the token set of the current mode is offered (Brood War replaces several core tokens).
export function buildingCandidates(f: FactionState, mode: GameState['mode']): { id: string; label: string; cost: { minerals: number; gas: number } }[] {
  const ownedLevelByType = new Map<string, number>();
  for (const id of f.sheet.buildings) {
    const b = CATALOG.buildings[id];
    if (b) ownedLevelByType.set(b.buildingType, Math.max(ownedLevelByType.get(b.buildingType) ?? 0, b.level));
  }
  return Object.values(CATALOG.buildings).filter((b) => {
    if (b.race !== f.race || !b.editions.includes(mode)) return false;
    return b.level === (ownedLevelByType.get(b.buildingType) ?? 0) + 1;
  }).sort((a, b) => a.level - b.level)
    .map((b) => ({ id: b.id, label: `${b.buildingType} ${b.level}`, cost: b.cost }));
}

// Modules still available to build (p.40-41), cheapest first: the faction's race, Brood War
// modules only when playing with the expansion, and at most as many copies of each as the
// faction has tokens/module spaces for (several Supply modules may be built — p.40 example).
export function moduleCandidates(f: FactionState, mode: GameState['mode']): { id: string; label: string; cost: { minerals: number; gas: number } }[] {
  return Object.values(CATALOG.modules)
    .filter((m) => m.race === f.race && (mode === 'base+bw' || m.expansion === 'base')
      && f.sheet.modules.filter((id) => id === m.id).length < m.tokens)
    .sort((a, b) => a.cost.minerals + a.cost.gas - (b.cost.minerals + b.cost.gas))
    .map((m) => ({ id: m.id, label: m.kind ?? m.id, cost: m.cost }));
}

function applyBuilding(f: FactionState, id: string): void {
  f.sheet.buildings.push(id);
  if (f.race === 'zerg') {
    // "The Zerg Unit Build Limit" (p.40): 2x the number of distinct building TYPES owned.
    const types = new Set(f.sheet.buildings.map((b) => CATALOG.buildings[b]?.buildingType));
    f.sheet.unitBuildLimit = types.size * 2;
  }
}

function applyModule(f: FactionState, id: string): void {
  f.sheet.modules.push(id);
  if (CATALOG.modules[id]?.effect === 'supply+1') f.sheet.unitBuildLimit += moduleMultiplier(f);
}

// Event-card purchases ("Base Construction", "Brilliant Engineering"): a building at a discount
// or for free. `pickId` is the player's choice; absent, the first affordable candidate.
function purchaseBuilding(s: GameState, f: FactionState, opts?: { discount?: number; free?: boolean }, pickId?: string, plan?: PaymentPlan): string | undefined {
  const costOf = (c: { minerals: number; gas: number }) => opts?.free ? { minerals: 0, gas: 0 } : opts?.discount ? applyDiscount(c, opts.discount) : c;
  const cands = buildingCandidates(f, s.mode).filter((b) => canAfford(f, costOf(b.cost)));
  const choice = cands.find((b) => b.id === pickId) ?? cands[0];
  if (!choice) return undefined;
  pay(s, f, costOf(choice.cost), plan);
  applyBuilding(f, choice.id);
  return choice.id;
}

function purchaseModule(s: GameState, f: FactionState, opts?: { discount?: number; free?: boolean }, pickId?: string, plan?: PaymentPlan): string | undefined {
  const costOf = (c: { minerals: number; gas: number }) => opts?.free ? { minerals: 0, gas: 0 } : opts?.discount ? applyDiscount(c, opts.discount) : c;
  const cands = moduleCandidates(f, s.mode).filter((m) => canAfford(f, costOf(m.cost)));
  const choice = cands.find((m) => m.id === pickId) ?? cands[0];
  if (!choice) return undefined;
  pay(s, f, costOf(choice.cost), plan);
  applyModule(f, choice.id);
  return choice.id;
}
// ---- Modules (StarCraft_rules.pdf.txt p.39-40 "Module Effects"; sc_bw_rules.pdf.txt p.7-8) ----
export function hasModuleKind(f: FactionState | undefined, kind: import('./types').ModuleDef['kind']): boolean {
  return !!f && f.sheet.modules.some((id) => CATALOG.modules[id]?.kind === kind);
}
// Air Support, "Limited Orbital Defense": "Opponents may not transport units across navigation
// routes (from another planet) directly into an area containing one of the player's bases."
function orbitalDefenseBlocks(s: GameState, seat: FactionId, a: import('./types').AreaState): boolean {
  return !!a.base && a.base !== seat && hasModuleKind(s.factions[a.base], 'air-support');
}
// Assist module (BW): "allows one of the player's assist units in an area to not count towards the
// unit limit ... also allows a single assist unit to not count towards unit limits when attacking."
export function unitLimitCount(f: FactionState | undefined, units: import('./types').Occupant[]): number {
  const assistExempt = hasModuleKind(f, 'assist') && units.some((o) => CATALOG.units[o.unitType]?.assist);
  return units.length - (assistExempt ? 1 : 0);
}

export interface MobilizeMoveOption {
  // '<fromArea>|<unitKey>|<toArea>' (one unit) | 'all|<fromArea>|<toArea>' (every unmoved unit there)
  // | 'destroy' (voluntary destruction, see `voluntaryDestroyStep`) | 'done'
  id: string; label: string;
  fromAreaId: string; fromPlanetId: string; toAreaId: string; unitType: string; count: number;
  battle: boolean; transported: boolean; evadesOrbitalDefense: boolean;
  // Units of this kind (or, for 'all|', in total) still free to move from the origin area.
  available?: number;
}

// Faithful Mobilize order (spec/orders.md §2 "Mobilize"; StarCraft_rules.pdf.txt p.23 "The
// Mobilize Order"): "Move friendly units from one or more areas of the active planet to one or
// more areas on the active planet" and/or "Transport friendly units from one or more areas on
// adjacent planets to one or more areas on the active planet" — "all of the units that a player
// moves during a Mobilize order must end their movement on areas of the active planet", "into any
// number of empty or friendly areas ... but only into one enemy area". Interactive seats pick every
// single move (unit, origin, destination) until Done; AI/headless seats use the documented greedy
// default (one origin area, one destination chosen by the `decide` hook).
function* resolveMobilize(
  s: GameState, seat: FactionId, planetId: string,
  decide: ((seat: FactionId, planetId: string, candidates: MobilizeCandidate[]) => string) | undefined,
  decisions: ExecutionDecisions | undefined,
  special: boolean, isInteractive: (seat: FactionId) => boolean,
): Generator<PendingChoice, void, unknown> {
  if (s.mode === 'base+bw') yield* conclaveFleetOnMobilizeReveal(s, seat, planetId, makeAsk(decisions, isInteractive));
  // "Covert Operations" (Leadership, Raynor Stage I): "When you resolve a Mobilize order, you may
  // move any Ghost(s) from this card to the active planet (as if they were on the planet)." The
  // card's Ghosts are offered as an extra (non-transported) origin on the active planet; whatever
  // is not moved off it stays on the card.
  const lead = s.factions[seat]!.leadership;
  const ghosts = s.mode === 'base+bw' && lead?.inPlay.includes(COVERT_OPERATIONS_ID) ? lead.cardUnits?.[COVERT_OPERATIONS_ID] ?? [] : [];
  const ask = makeAsk(decisions, isInteractive);
  const logBefore = s.log.length;
  const lifted = yield* liftoffStep(s, seat, planetId, ask, 'before');
  if (ghosts.length === 0) {
    yield* resolveMobilizeInner(s, seat, planetId, decide, decisions, special, isInteractive, undefined);
  } else {
    const card = { id: `card:${COVERT_OPERATIONS_ID}`, yields: 'none', amount: 0, unitLimit: 99, occupants: [...ghosts] } as unknown as AreaState;
    try {
      yield* resolveMobilizeInner(s, seat, planetId, decide, decisions, special, isInteractive, card);
    } finally {
      lead!.cardUnits![COVERT_OPERATIONS_ID] = card.occupants.filter((o) => o.faction === seat && o.unitType === 'ghost');
    }
  }
  if (!lifted) yield* liftoffStep(s, seat, planetId, ask, 'after');
  if (!s.log.slice(logBefore).some((e) => e.seat === seat)) log(s, { seat, msg: `mobilize on ${planetId}: no units moved (no effect)` });
}

// Terran racial ability "Liftoff" (Faction Sheet): "When executing a Mobilize order, if you have
// a base on the active planet, you may move it to any friendly area on the planet." Once per
// Mobilize order; the player picks the moment — before moving units or after all movement and
// battles (so newly won areas qualify). Target: a friendly area (own units, no enemy units or
// bases) without a base or installation ("no more than one base or one installation in each
// area", sc_bw_rules p.8). Default (AI/headless): stay.
function* liftoffStep(s: GameState, seat: FactionId, planetId: string, ask: Ask, when: 'before' | 'after'): Generator<PendingChoice, boolean, unknown> {
  const f = s.factions[seat]!;
  const planet = s.planets[planetId];
  if (f.race !== 'terran' || f.eliminated || !planet) return false;
  const from = areasOf(planet).find((a) => a.base === seat);
  if (!from) return false;
  const targets = areasOf(planet).filter((a) => a !== from && !a.base && !a.installation && isFriendly(a, seat));
  if (targets.length === 0) return false;
  const pick = yield* ask(seat, 'liftoff', `Liftoff (Terran racial ability): move your base in ${from.id} to another friendly area on ${planetId}${when === 'before' ? ' now, before moving units (or keep the option for after movement)' : ''}?`,
    [...targets.map((a) => ({ id: a.id, label: `Lift off to ${areaLabel(a)}` })), { id: 'skip', label: when === 'before' ? 'Not now' : 'Keep the base where it is' }], 'skip');
  const to = targets.find((a) => a.id === pick);
  if (!to) return false;
  from.base = undefined;
  to.base = seat;
  log(s, { seat, msg: `Liftoff: base moves from ${from.id} to ${to.id}` });
  return true;
}

// "Conclave Fleet" (Leadership, Aldaris Stage I): "When any player's Mobilize order is revealed,
// you may move any units from this card to a friendly area containing one of your bases (obeying
// unit limits)." Default (AI): only on its own Mobilize, into its base area on the active planet.
function* conclaveFleetOnMobilizeReveal(s: GameState, mobilizer: FactionId, planetId: string, ask: Ask): Generator<PendingChoice, void, unknown> {
  for (const holder of rotateSeats(s.turnOrder, mobilizer)) {
    const hf = s.factions[holder]!;
    if (hf.eliminated || !hf.leadership?.inPlay.includes(CONCLAVE_FLEET_ID)) continue;
    for (let step = 0; step < 50; step++) {
      const units = hf.leadership.cardUnits?.[CONCLAVE_FLEET_ID] ?? [];
      if (units.length === 0) break;
      const targets = allAreas(s).filter((a) => a.base === holder && isFriendly(a, holder));
      const options: OptionChoice[] = [];
      const kinds = [...new Set(units.map((o) => (o.isHero ? `${o.unitType}*` : o.unitType)))];
      for (const to of targets) {
        for (const k of kinds) {
          const unit = units.find((o) => (o.isHero ? `${o.unitType}*` : o.unitType) === k)!;
          if (unitLimitCount(hf, [...to.occupants, unit]) > to.unitLimit) continue;
          options.push({ id: `${k}|${to.id}`, label: `${k.replace('*', ' (hero)')} → ${areaLabel(to)}` });
        }
      }
      if (options.length === 0) break;
      const activeBase = areasOf(s.planets[planetId]!).find((a) => a.base === holder && isFriendly(a, holder));
      const fb = holder === mobilizer && activeBase ? options.find((o) => o.id.endsWith(`|${activeBase.id}`))?.id : undefined;
      const pick = yield* ask(holder, 'conclave-fleet', `${mobilizer} reveals a Mobilize order on ${planetId}. Conclave Fleet: move a unit from the card to a friendly area with your base?`,
        [...options, { id: 'skip', label: 'Done (keep the rest on the card)' }], fb ?? 'skip');
      if (!pick || pick === 'skip') break;
      const [k, areaId] = pick.split('|');
      const to = areaByIdIn(s, areaId!);
      const i = units.findIndex((o) => (o.isHero ? `${o.unitType}*` : o.unitType) === k);
      if (!to || i < 0) break;
      const [unit] = units.splice(i, 1);
      to.occupants.push(unit!);
      log(s, { seat: holder, msg: `Conclave Fleet: ${unit!.unitType} moved from the card to ${to.id}` });
    }
  }
}

function* resolveMobilizeInner(
  s: GameState, seat: FactionId, planetId: string,
  decide: ((seat: FactionId, planetId: string, candidates: MobilizeCandidate[]) => string) | undefined,
  decisions: ExecutionDecisions | undefined,
  special: boolean, isInteractive: (seat: FactionId) => boolean,
  covertCard: AreaState | undefined,
): Generator<PendingChoice, void, unknown> {
  type Occ = import('./types').Occupant;
  type Area = import('./types').AreaState;
  const planet = s.planets[planetId]!;
  const f = s.factions[seat]!;
  // Transports act as bridges: a friendly transport on a route touching the active planet lets
  // units on the other end be transported in (p.23, "Transporting Units").
  const linkRoutes = s.routes.filter((r) => (r.a === planetId || r.b === planetId) && r.transports.includes(seat));
  const linkedPlanets = [...new Set(linkRoutes.map((r) => (r.a === planetId ? r.b : r.a)))];
  const origins: { a: Area; pid: string }[] = [planetId, ...linkedPlanets]
    .flatMap((pid) => areasOf(s.planets[pid]!).map((a) => ({ a, pid })));
  if (covertCard) origins.push({ a: covertCard, pid: planetId });
  // Maelstrom (Protoss BW tech, play area): "You may return this card to your Technology deck when
  // an opponent reveals a Mobilize order to prevent him from moving units into area(s) containing
  // your Dark Archon unit(s)." Each holder decides as the order is revealed.
  const maelstromBlocked = new Set<Area>();
  const canMoveAny = origins.some(({ a }) => a.occupants.some((o) => o.faction === seat));
  for (const other of s.turnOrder) {
    const of = s.factions[other];
    if (other === seat || !of || of.eliminated) continue;
    const mael = techInPlayNamed(of.technologyInPlay, 'Maelstrom');
    if (!mael) continue;
    const daAreas = areasOf(planet).filter((a) => a.occupants.some((o) => o.faction === other && o.unitType === 'dark-archon'));
    if (daAreas.length === 0) continue;
    const options: OptionChoice[] = [
      { id: 'use', label: `Return Maelstrom: ${seat} may not move units into ${daAreas.map((a) => a.id).join(', ')}` },
      { id: 'skip', label: 'Keep Maelstrom' },
    ];
    const answer = yield* choose<string>(isInteractive(other), undefined,
      { kind: 'option', seat: other, context: 'maelstrom', prompt: `${seat} reveals a Mobilize order on ${planetId}. Use Maelstrom?`, options },
      () => (canMoveAny ? 'use' : 'skip'));
    if (answer !== 'use') continue;
    of.technologyInPlay = of.technologyInPlay.filter((id) => id !== mael.id);
    of.technologyDeck.push(...Array.from({ length: mael.copies }, (_, i) => techCopyId(mael.id, i)));
    for (const a of daAreas) maelstromBlocked.add(a);
    log(s, { seat: other, msg: `Maelstrom returns to the Technology deck: ${seat} may not move units into ${daAreas.map((a) => a.id).join(', ')} this Mobilize` });
  }
  // Team Play: "Players may not attack their teammates, nor move into areas controlled by their
  // teammates" — such areas are excluded entirely.
  const destinations = areasOf(planet).filter((a) => !teammateControlsArea(s, a, seat) && !maelstromBlocked.has(a));
  const isEnemyArea = (a: Area) => a.occupants.some((o) => o.faction !== seat);
  // "A player may exceed an area's unit limit when starting a battle... move a number of units
  // into that area equal to the unit limit plus two" (p.21); Pneumatized Carapace: plus three.
  const attackCap = (a: Area) => a.unitLimit + (f.race === 'zerg' && hasTech(f, 'Pneumatized Carapace') ? 3 : 2);
  const hasOffensive = hasModuleKind(f, 'offensive');
  const routeFor = (pid: string) => linkRoutes.find((r) => (r.a === pid && r.b === planetId) || (r.b === pid && r.a === planetId));
  const unitCost = (o: Occ) => { const u = CATALOG.units[o.unitType]; return (u?.cost.minerals ?? 0) + (u?.cost.gas ?? 0); };
  const destroyEvadeTransports = (routes: Set<import('./types').RouteState>) => {
    // Offensive module: "The player must then destroy each transport used to move units into the
    // area containing the enemy base."
    for (const r of routes) {
      const i = r.transports.indexOf(seat);
      if (i >= 0) { r.transports.splice(i, 1); log(s, { seat, msg: `Offensive module: transport on route ${r.id} destroyed to evade Limited Orbital Defense` }); }
    }
  };

  // Recall (Protoss tech, play area): "After moving units during a Mobilize order: You may move
  // one of your units from any planet to any area on the active planet that contains one of your
  // Arbiters." FAQ: a single unit, however many Arbiters. Not a transport (no Orbital Defense);
  // the unit limit (or the attack cap, for the battle area) still applies. A unit recalled into
  // the battle area joins the attackers (`staged`, it leaves its area when the battle starts).
  function* recall(battleArea: Area | undefined, staged: Map<Occ, Area>, interactive: boolean): Generator<PendingChoice, void, unknown> {
    if (f.race !== 'protoss' || !hasTech(f, 'Recall')) return;
    const own = (a: Area) => a.occupants.filter((o) => o.faction === seat);
    const targets = areasOf(planet).filter((a) => !maelstromBlocked.has(a) && (a === battleArea
      ? [...staged.keys()].some((o) => o.unitType === 'arbiter')
      : !isEnemyArea(a) && own(a).some((o) => o.unitType === 'arbiter')));
    if (targets.length === 0) return;
    const options: (OptionChoice & { from: Area; unit: Occ; to: Area; score: number })[] = [];
    for (const p of Object.values(s.planets)) {
      for (const from of areasOf(p)) {
        const seen = new Set<string>();
        for (const o of own(from)) {
          const k = o.isHero ? `${o.unitType}*` : o.unitType;
          if (staged.has(o) || seen.has(k)) continue;
          seen.add(k);
          for (const to of targets) {
            if (to === from) continue;
            const ok = to === battleArea
              ? unitLimitCount(f, [...staged.keys(), o]) <= attackCap(to)
              : unitLimitCount(f, [...own(to), o]) <= to.unitLimit;
            if (!ok) continue;
            options.push({ id: `${p.id}/${from.id}|${k}|${to.id}`, label: `Recall ${k.replace('*', ' (hero)')} from ${p.id}/${from.id} → ${to.id}${to === battleArea ? ' ⚔ joins the attack' : ''}`,
              from, unit: o, to, score: (to === battleArea ? 100 : 0) + (p.id !== planetId ? unitCost(o) : -1) });
          }
        }
      }
    }
    if (options.length === 0) return;
    const best = [...options].sort((a, b) => b.score - a.score)[0]!;
    const answer = yield* choose<string>(interactive, undefined,
      { kind: 'option', seat, context: 'recall', prompt: 'Recall: move one of your units from any planet to an area with your Arbiter?', options: [...options.map(({ id, label }) => ({ id, label })), { id: 'skip', label: 'Do not Recall' }] },
      () => (best.to === battleArea && best.score > 100 ? best.id : 'skip'));
    const pick = options.find((o) => o.id === answer);
    if (!pick) return;
    if (pick.to === battleArea) staged.set(pick.unit, pick.from);
    else { pick.from.occupants = pick.from.occupants.filter((o) => o !== pick.unit); pick.to.occupants.push(pick.unit); }
    log(s, { seat, msg: `Recall: ${pick.unit.unitType} from ${pick.from.id} to ${pick.to.id}` });
  }

  const moveHook = decisions?.mobilizeMove?.[seat];
  if (!moveHook && (!isInteractive(seat) || decide)) {
    yield* greedyMobilize();
    return;
  }

  // ---- Interactive: one move at a time until Done. ----
  const moved = new Set<Occ>();                 // each unit moves at most once per order
  const staged = new Map<Occ, Area>();          // battle movers -> their origin (they stay put until the battle)
  let battleArea: Area | undefined;
  const evadeRoutes = new Set<import('./types').RouteState>();
  for (let step = 0; step < 500; step++) {
    const options: MobilizeMoveOption[] = [];
    const stagedUnits = [...staged.keys()];
    const fits = (to: Area, extra: Occ[]) => isEnemyArea(to)
      ? unitLimitCount(f, [...stagedUnits, ...extra]) <= attackCap(to)
      : unitLimitCount(f, [...to.occupants.filter((o) => o.faction === seat && !staged.has(o)), ...extra]) <= to.unitLimit;
    const originList = origins;
    for (const { a: from, pid } of originList) {
      const transported = pid !== planetId;
      const avail = from.occupants.filter((o) => o.faction === seat && !moved.has(o) && !staged.has(o));
      if (avail.length === 0) continue;
      const groups = new Map<string, Occ[]>();
      for (const o of avail) { const k = o.isHero ? `${o.unitType}*` : o.unitType; groups.set(k, [...(groups.get(k) ?? []), o]); }
      for (const to of destinations) {
        if (to === from) continue;
        const enemy = isEnemyArea(to);
        if (enemy && battleArea && battleArea !== to) continue; // only one enemy area per Mobilize
        let evade = false;
        if (transported && orbitalDefenseBlocks(s, seat, to)) { if (!hasOffensive) continue; evade = true; }
        const suffix = `${transported ? ' (transported)' : ''}${from === covertCard ? ' (from Covert Operations)' : ''}${enemy ? ' ⚔ battle' : ''}${evade ? ' — Offensive module: transport destroyed' : ''}`;
        for (const [k, units] of groups) {
          if (!fits(to, [units[0]!])) continue;
          options.push({
            id: `${from.id}|${k}|${to.id}`, label: `${k.replace('*', ' (hero)')} [${units.length} in ${from.id}] → ${to.id}${suffix}`,
            fromAreaId: from.id, fromPlanetId: pid, toAreaId: to.id, unitType: k, count: 1,
            battle: enemy, transported, evadesOrbitalDefense: evade, available: units.length,
          });
        }
        if (avail.length > 1 && groups.size > 1 && fits(to, avail)) {
          options.push({
            id: `all|${from.id}|${to.id}`, label: `All ${avail.length} units in ${from.id} → ${to.id}${suffix}`,
            fromAreaId: from.id, fromPlanetId: pid, toAreaId: to.id, unitType: '', count: avail.length,
            battle: enemy, transported, evadesOrbitalDefense: evade, available: avail.length,
          });
        }
      }
    }
    if (options.length === 0 && moved.size === 0 && staged.size === 0 && voluntaryDestroyOptions(s, seat).length === 0) return;
    if (voluntaryDestroyOptions(s, seat, (o) => staged.has(o)).length > 0) {
      options.push({ id: 'destroy', label: 'Voluntarily destroy one of your units, bases or transports (e.g. to make room)…',
        fromAreaId: '', fromPlanetId: '', toAreaId: '', unitType: '', count: 0, battle: false, transported: false, evadesOrbitalDefense: false });
    }
    options.push({ id: 'done', label: moved.size + staged.size === 0 ? 'Move nothing' : (battleArea ? `Done — start the battle in ${battleArea.id}` : 'Done moving'),
      fromAreaId: '', fromPlanetId: '', toAreaId: '', unitType: '', count: 0, battle: false, transported: false, evadesOrbitalDefense: false });
    const answer = moveHook
      ? moveHook(seat, planetId, { battleAreaId: battleArea?.id, movedCount: moved.size + staged.size, options })
      : yield {
        kind: 'mobilizeMove', seat, planetId, battleAreaId: battleArea?.id, movedCount: moved.size + staged.size, options,
      } as PendingChoice;
    const opt = options.find((o) => o.id === answer);
    if (!opt) {
      // No/invalid answer before any move: documented greedy default (as for AI seats).
      if (moved.size + staged.size === 0) { yield* greedyMobilize(); return; }
      break;
    }
    if (opt.id === 'done') break;
    if (opt.id === 'destroy') { yield* voluntaryDestroyStep(s, seat, makeAsk(decisions, isInteractive), (o) => staged.has(o)); continue; }
    const from = originList.find((o) => o.a.id === opt.fromAreaId)!.a;
    const to = planet.areas[opt.toAreaId]!;
    const avail = from.occupants.filter((o) => o.faction === seat && !moved.has(o) && !staged.has(o));
    const units = opt.id.startsWith('all|') ? avail : [avail.find((o) => (o.isHero ? `${o.unitType}*` : o.unitType) === opt.unitType)!];
    if (opt.evadesOrbitalDefense) { const r = routeFor(opt.fromPlanetId); if (r) evadeRoutes.add(r); }
    if (opt.battle) {
      battleArea = to;
      for (const u of units) staged.set(u, from);
    } else {
      for (const u of units) moved.add(u);
      from.occupants = from.occupants.filter((o) => !units.includes(o));
      to.occupants.push(...units);
    }
    log(s, { seat, msg: `${opt.battle ? 'commit' : 'move'} ${units.length === 1 ? units[0]!.unitType : `${units.length} units`} from ${from.id} to ${to.id}` });
  }
  destroyEvadeTransports(evadeRoutes);
  if (moved.size + staged.size > 0) yield* recall(battleArea, staged, !moveHook);
  if (battleArea && staged.size > 0) {
    const movers = [...staged.keys()];
    const originAreas = [...new Set(staged.values())];
    const primary = originAreas.find((a) => a.id in planet.areas) ?? originAreas[0]!;
    const primaryPid = origins.find((o) => o.a === primary)?.pid ?? planetId;
    yield* resolveSimpleCombat(s, seat, primary, battleArea, movers, decisions, primaryPid, planetId, special, isInteractive,
      originAreas.filter((a) => a !== primary));
  }

  // ---- Greedy default (AI/headless; also an interactive seat that answers nothing): moves every
  // unit from a single origin (first own area on the active planet, else on a linked planet) into
  // one destination picked by the `decide` hook (fallback: first enemy area, else first area with
  // room). Over-cap attackers keep the highest-cost units (combat-value proxy).
  function* greedyMobilize(): Generator<PendingChoice, void, unknown> {
    const own = origins.filter(({ a }) => a.occupants.some((o) => o.faction === seat));
    const src = own.find((o) => o.pid === planetId) ?? own[0];
    if (!src) return;
    const source = src.a;
    const transported = src.pid !== planetId;
    const candidates: MobilizeCandidate[] = [];
    for (const a of destinations) {
      if (a.id === source.id) continue;
      if (transported && orbitalDefenseBlocks(s, seat, a) && !hasOffensive) continue;
      const enemyContact = isEnemyArea(a);
      const hasRoom = a.occupants.length < a.unitLimit;
      if (!enemyContact && !hasRoom) continue;
      candidates.push({
        areaId: a.id, planetId, enemyContact, hasOwnBase: a.base === seat, conquestYield: a.yields === 'conquest',
        resourceYield: a.yields === 'minerals' || a.yields === 'gas',
        enemyUnitCount: a.occupants.filter((o) => o.faction !== seat).length,
      });
    }
    if (candidates.length === 0) return;
    const defaultChosen = candidates.find((c) => c.enemyContact) ?? candidates[0]!;
    const chosenId = decide ? decide(seat, planetId, candidates) : defaultChosen.areaId;
    const chosen = candidates.find((c) => c.areaId === chosenId) ?? defaultChosen;
    const target = planet.areas[chosen.areaId]!;
    if (transported && orbitalDefenseBlocks(s, seat, target)) { const r = routeFor(src.pid); if (r) destroyEvadeTransports(new Set([r])); }
    const movers = source.occupants.filter((o) => o.faction === seat);
    if (chosen.enemyContact) {
      const extra: Area[] = [];
      const cap = attackCap(target) + (unitLimitCount(f, movers) < movers.length ? 1 : 0);
      const attackers = movers.length > cap ? [...movers].sort((a, b) => unitCost(b) - unitCost(a)).slice(0, cap) : movers;
      const stagedG = new Map<Occ, Area>(attackers.map((o) => [o, source]));
      yield* recall(target, stagedG, isInteractive(seat) && !decide);
      for (const a of stagedG.values()) if (a !== source && !extra.includes(a)) extra.push(a);
      yield* resolveSimpleCombat(s, seat, source, target, [...stagedG.keys()], decisions, src.pid, planetId, special, isInteractive, extra);
    } else {
      const room = target.unitLimit - target.occupants.length + (hasModuleKind(f, 'assist') && movers.some((o) => CATALOG.units[o.unitType]?.assist) ? 1 : 0);
      const moved = movers.slice(0, Math.max(0, room));
      source.occupants = source.occupants.filter((o) => !moved.includes(o));
      target.occupants.push(...moved);
      if (moved.length) log(s, { seat, msg: `move ${moved.length} to ${target.id}` });
      if (moved.length) yield* recall(undefined, new Map(), isInteractive(seat) && !decide);
    }
  }
}

// Immutable copy of the live battle view for a PendingChoice (the UI must not see later mutations).
function battleSnapshot(s: GameState): BattleView | undefined { return s.battle ? structuredClone(s.battle) : undefined; }
export function combatCardById(id: string) { return COMBAT_CARDS_BY_ID.get(id) ?? TECH_COMBAT_CARDS_BY_ID.get(id); }

// Faithful skirmish combat solver (spec/combat.md §1-5). Covers: card draw (attacker +3,
// defender +1), front-line pairing, leftover-unit support assignment (ground/flying targeting
// gate, detectors assignable without targeting ability), per-skirmish card play and resolution
// (including an optional Reinforcement card, played only alongside an already-played standard
// card, applying its attack/health bonus once eligibility is confirmed — see pickReinforcement),
// per-skirmish destruction, cloaking (destroyed unit survives unless an enemy detector shares
// its skirmish), splash/collateral-damage (resolved once per battle against surviving units),
// sacrifice (BW: front-line unit auto-destroyed regardless of stats unless unable to target its
// opponent), and the area-level retreat rule. Every player decision is a choice point: the ONE
// "start of battle" ability per side (attacker first), front-line pairing (`combatPairing`),
// support assignment, card play per skirmish, skirmish resolution order (`skirmishOrder`),
// losses, cloaked-unit withdrawal destination, and the retreat destination (`retreatTarget`:
// any friendly/empty area on the active planet or on a planet linked by the player's transport).
// Minor values are the real printed ones (combatCards.ts / cardFace).
// Legal retreat destinations (StarCraft_rules.pdf.txt "Resolve Retreats"): "a single friendly or
// empty area on the active planet, or a single friendly or empty area on an adjacent planet (if
// he has a transport in the connecting navigation route)." "Friendly or empty" = no enemy
// presence (occupants or base) for `seat`. `excludeAreaId` omits the battle area itself (whose
// occupancy is still mid-resolution when this is called).
export function legalRetreatDestinations(
  s: GameState, seat: FactionId, activePlanetId: string, excludeAreaId: string,
): RetreatCandidate[] {
  const out: RetreatCandidate[] = [];
  const linkedPlanets = s.routes
    .filter((r) => (r.a === activePlanetId || r.b === activePlanetId) && r.transports.includes(seat))
    .map((r) => (r.a === activePlanetId ? r.b : r.a));
  for (const pid of new Set([activePlanetId, ...linkedPlanets])) {
    const p = s.planets[pid];
    if (!p) continue;
    for (const a of areasOf(p)) {
      if (a.id === excludeAreaId) continue;
      const enemyPresent = a.occupants.some((o) => o.faction !== seat) || (a.base !== undefined && a.base !== seat);
      if (enemyPresent) continue;
      const room = Math.max(0, a.unitLimit - a.occupants.length);
      out.push({ areaId: a.id, planetId: pid, room, isMobilizingArea: a.id === excludeAreaId });
    }
  }
  return out;
}

// Resolve a forced retreat of `survivors` (already removed from the battle area) to a single
// legal destination area (rulebook default: the mobilizing area, `fallbackAreaId`, since that is
// always a legal retreat area the unit started from). Any survivors exceeding the chosen area's
// unit limit are destroyed ("Any unit that cannot retreat is destroyed" — same source).
function* performRetreat(
  s: GameState, seat: FactionId, activePlanetId: string, battleAreaId: string,
  fallbackAreaId: string, survivors: import('./types').Occupant[],
  decide: ((seat: FactionId, ctx: RetreatContext, candidates: RetreatCandidate[]) => string) | undefined,
  isInteractive: (seat: FactionId) => boolean,
  ask: Ask,
): Generator<PendingChoice, void, unknown> {
  if (survivors.length === 0) return;
  const candidates = legalRetreatDestinations(s, seat, activePlanetId, battleAreaId);
  const fallback = candidates.find((c) => c.areaId === fallbackAreaId) ?? candidates[0];
  let chosen = fallback;
  if (candidates.length > 0) {
    const ctx: RetreatContext = { fromAreaId: battleAreaId, activePlanetId, survivorCount: survivors.length };
    const pickedId = yield* choose(
      isInteractive(seat), decide && (() => decide(seat, ctx, candidates)),
      { kind: 'retreatTarget', seat, ctx, candidates },
      () => fallback?.areaId ?? '',
    );
    const match = candidates.find((c) => c.areaId === pickedId);
    if (match) chosen = match;
  }
  if (!chosen) {
    log(s, { seat, msg: `${survivors.length} unit(s) had no legal retreat area and were destroyed` });
    yield* fireDeathTriggers(s, survivors.map((o) => ({ o, planetId: activePlanetId })), ask);
    return;
  }
  const dest = s.planets[chosen.planetId]!.areas[chosen.areaId]!;
  const fit = Math.max(0, dest.unitLimit - dest.occupants.length);
  dest.occupants.push(...survivors.slice(0, fit));
  if (survivors.length > fit) {
    log(s, { seat, msg: `${survivors.length - fit} retreating unit(s) exceeded ${chosen.areaId}'s unit limit and were destroyed` });
    yield* fireDeathTriggers(s, survivors.slice(fit).map((o) => ({ o, planetId: chosen!.planetId })), ask);
  }
}

// Central "a unit was destroyed" hook for units ALREADY removed from the board (every destruction
// source funnels here or through `destroyUnitsByEffect`, which removes then calls it; in-battle
// losses are collected per battle and fire at the end of the battle). Currently the only printed
// death trigger is "Gantrithor" (Leadership hero): "When this hero is destroyed, you may destroy
// 1 enemy unit, base, or installation on the same planet." `planetId` = where it was destroyed.
function* fireDeathTriggers(s: GameState, victims: { o: import('./types').Occupant; planetId: string }[], ask: Ask): Generator<PendingChoice, void, unknown> {
  for (const { o, planetId } of victims) {
    if (heroCardOf(s, o)?.effect === 'gantrithor') yield* gantrithorStrike(s, o.faction, planetId, ask);
  }
}

// Default (non-interactive) splash victim: the cheapest unit type (heroes last).
function cheapestUnitType(options: string[]): string {
  const cost = (o: string) => {
    if (o.endsWith('*')) return Number.MAX_SAFE_INTEGER;
    const u = CATALOG.units[o] as { cost?: { minerals?: number; gas?: number } } | undefined;
    return (u?.cost?.minerals ?? 0) + (u?.cost?.gas ?? 0);
  };
  return [...options].sort((a, b) => cost(a) - cost(b))[0]!;
}

// "Gantrithor" death trigger (see resolveSimpleCombat / Ultimate Sacrifice / Psi-Disruptor):
// its owner may destroy 1 enemy unit, base, or installation on the planet where it died.
// Fired for every destruction source: battle losses (end of battle, incl. cloaked units unable to
// withdraw), retreat/limit overflow, Event and Leadership effects and voluntary destruction — via
// `fireDeathTriggers` / `destroyUnitsByEffect`.
function* gantrithorStrike(
  s: GameState, owner: FactionId, planetId: string, ask: Ask,
  battle?: { dying: (o: import('./types').Occupant) => boolean; attackers: import('./types').Occupant[]; kill: (o: import('./types').Occupant) => void },
): Generator<PendingChoice, void, unknown> {
  const enemy = (f: FactionId | undefined) => !!f && f !== owner && !isTeammate(s, owner, f);
  const opts: (OptionChoice & { score: number })[] = [];
  const cost = (o: import('./types').Occupant) => (CATALOG.units[o.unitType]?.cost.minerals ?? 0) + (CATALOG.units[o.unitType]?.cost.gas ?? 0);
  // Attacking units of the current battle (still physically in their origin areas) are on this planet.
  (battle?.attackers ?? []).forEach((o, i) => {
    if (enemy(o.faction) && !battle!.dying(o)) opts.push({ id: `att:-:${i}`, label: `${o.faction} ${o.unitType}${o.isHero ? ' (hero)' : ''} (attacking)`, score: cost(o) });
  });
  for (const a of areasOf(s.planets[planetId]!)) {
    a.occupants.forEach((o, i) => {
      if (!enemy(o.faction) || battle?.dying(o) || battle?.attackers.includes(o)) return;
      opts.push({ id: `unit:${a.id}:${i}`, label: `${o.faction} ${o.unitType}${o.isHero ? ' (hero)' : ''} in ${a.id}`, score: cost(o) });
    });
    if (enemy(a.base)) opts.push({ id: `base:${a.id}`, label: `${a.base} base in ${a.id}`, score: 100 });
    if (enemy(a.installation?.faction)) opts.push({ id: `inst:${a.id}`, label: `${a.installation!.faction} ${a.installation!.kind} token in ${a.id}`, score: 50 });
  }
  if (opts.length === 0) return;
  const best = [...opts].sort((x, y) => y.score - x.score)[0]!;
  const pick = yield* ask(owner, 'gantrithor', `Gantrithor was destroyed: destroy 1 enemy unit, base, or installation on ${planetId}?`,
    [...opts.map(({ id, label }) => ({ id, label })), SKIP], best.id);
  if (!pick || pick === SKIP.id) return;
  // Area ids contain ':' themselves ('<planet>:<slot>'): `<kind>:<areaId>[:<index>]`.
  const [kind, areaId, idx] = splitOptionId(pick);
  if (kind === 'att') {
    const victim = battle?.attackers[Number(idx)];
    if (victim) { battle!.kill(victim); log(s, { seat: owner, msg: `Gantrithor: destroys ${victim.faction}'s attacking ${victim.unitType}` }); }
    return;
  }
  const a = s.planets[planetId]!.areas[areaId!];
  if (!a) return;
  if (kind === 'unit') {
    const victim = a.occupants[Number(idx)];
    if (victim) {
      if (battle && a.occupants.includes(victim)) battle.kill(victim);
      a.occupants = a.occupants.filter((o) => o !== victim);
      log(s, { seat: owner, msg: `Gantrithor: destroys ${victim.faction}'s ${victim.unitType} in ${a.id}` });
    }
  } else if (kind === 'base') {
    log(s, { seat: owner, msg: `Gantrithor: destroys ${a.base}'s base in ${a.id}` }); a.base = undefined;
  } else if (kind === 'inst') {
    log(s, { seat: owner, msg: `Gantrithor: destroys ${a.installation?.faction}'s installation in ${a.id}` }); a.installation = undefined;
  }
}

// Splits `<kind>:<areaId or cardId>[:<index>]` option ids (area ids themselves contain ':').
function splitOptionId(id: string): [string, string, string | undefined] {
  const kind = id.slice(0, id.indexOf(':'));
  const rest = id.slice(kind.length + 1);
  if (kind === 'base' || kind === 'inst') return [kind, rest, undefined];
  const cut = rest.lastIndexOf(':');
  return [kind, rest.slice(0, cut), rest.slice(cut + 1)];
}

// Zerg racial ability "Healing" (Faction Sheet): "Draw 1 Combat card at the end of each battle
// that you participate in" — attacker or defender, whatever the outcome.
function* resolveSimpleCombat(
  s: GameState, seat: FactionId,
  source: import('./types').AreaState, target: import('./types').AreaState,
  movers: import('./types').Occupant[],
  decisions: ExecutionDecisions | undefined,
  sourcePlanetId: string, activePlanetId: string,
  specialMobilize: boolean, isInteractive: (seat: FactionId) => boolean,
  extraSources: import('./types').AreaState[] = [],
): Generator<PendingChoice, void, unknown> {
  const defenderId = target.occupants.find((o) => o.faction !== seat)?.faction;
  yield* resolveBattle(s, seat, source, target, movers, decisions, sourcePlanetId, activePlanetId, specialMobilize, isInteractive, extraSources);
  if (!defenderId) return;
  for (const who of [seat, defenderId]) {
    const f = s.factions[who];
    if (f && !f.eliminated && f.race === 'zerg') {
      drawCombatCards(s, who, 1);
      log(s, { seat: who, msg: 'Healing (Zerg racial ability): draws 1 Combat card at the end of the battle' });
    }
  }
}

function* resolveBattle(
  s: GameState, seat: FactionId,
  source: import('./types').AreaState, target: import('./types').AreaState,
  movers: import('./types').Occupant[],
  decisions: ExecutionDecisions | undefined,
  sourcePlanetId: string, activePlanetId: string,
  specialMobilize: boolean, isInteractive: (seat: FactionId) => boolean,
  extraSources: import('./types').AreaState[] = [],
): Generator<PendingChoice, void, unknown> {
  type Occ = import('./types').Occupant;
  // Movers stay in their origin areas (`source` plus any `extraSources`: other areas of the
  // active planet, transported-from areas, Conclave Fleet's home base) until they leave for good.
  const leaveSources = (gone: (o: Occ) => boolean) => {
    for (const a of [source, ...extraSources]) a.occupants = a.occupants.filter((o) => !gone(o));
  };
  let defenders = target.occupants.filter((o) => o.faction !== seat);
  const defenderId = defenders[0]?.faction;
  if (!defenderId) return; // no actual enemy contact
  const af = s.factions[seat]!;
  const df = s.factions[defenderId]!;
  // "Jim Raynor" (Leadership hero): "When it is present at the start of a battle, receive +1
  // attack in each skirmish."
  const jimPresent = (units: Occ[]) => units.some((o) => heroCardOf(s, o)?.effect === 'jim-raynor');
  const attJimRaynorPresent = jimPresent(movers);
  const defJimRaynorPresent = jimPresent(defenders);
  // Hero front-line bonuses ("When this hero is a front-line unit, gain ... in the skirmish").
  const heroFront = (o: Occ) => HERO_FRONT_LINE[heroCardOf(s, o)?.effect ?? ''] ?? { attack: 0, health: 0 };

  const occOption = (o: Occ) => o.isHero ? `${o.unitType}*` : o.unitType;
  // A side's own loss: the losing side's owner chooses which of his eligible units is destroyed.
  function* chooseLoss(victimSeat: FactionId, reason: string, pool: Occ[]): Generator<PendingChoice, Occ | undefined, unknown> {
    if (pool.length === 0) return undefined;
    const types = [...new Set(pool.map(occOption))];
    const decide = decisions?.combatLoss?.[victimSeat];
    const picked = types.length === 1 ? types[0]! : yield* choose<string>(
      isInteractive(victimSeat), decide && (() => decide(victimSeat, reason, types)),
      { kind: 'combatLoss', seat: victimSeat, reason, unitTypes: types, battle: viewNow() },
      () => cheapestUnitType(types),
    );
    return pool.find((o) => occOption(o) === picked) ?? pool[0]!;
  }
  // Decisions asked before the skirmishes exist (start-of-battle abilities, pre-battle losses)
  // still show who fights whom, where, and with which units.
  const viewNow = (): BattleView => battleSnapshot(s) ?? {
    id: (s.lastBattle?.id ?? 0) + 1, attacker: seat, defender: defenderId, planetId: activePlanetId, areaId: target.id,
    stage: 'start', attackers: movers.map((o) => o.unitType), defenders: defenders.map((o) => o.unitType),
    skirmishes: [], resolutionOrder: [],
  };
  function* askAbility(who: FactionId, ability: string, prompt: string, options: AbilityOption[], fallback: () => string): Generator<PendingChoice, string, unknown> {
    const decide = decisions?.combatAbility?.[who];
    const answer = yield* choose<string>(
      isInteractive(who), decide && (() => decide(who, ability, options)),
      { kind: 'combatAbility', seat: who, ability, prompt, options, battle: viewNow() },
      fallback,
    );
    return options.some((o) => o.id === answer) ? answer : fallback();
  }
  // Removes a participating unit before skirmishes are set (the attacker's movers have not left
  // `source` yet in this data model).
  const removeParticipant = (o: Occ) => {
    if (movers.includes(o)) { movers.splice(movers.indexOf(o), 1); leaveSources((x) => x === o); }
    else { target.occupants = target.occupants.filter((x) => x !== o); defenders = defenders.filter((x) => x !== o); }
  };
  const unitCost = (o: Occ) => (CATALOG.units[o.unitType]?.cost.minerals ?? 0) + (CATALOG.units[o.unitType]?.cost.gas ?? 0);
  const hasCloakers = (units: Occ[]) => units.some((o) => CATALOG.units[o.unitType]?.keywords?.includes('cloaking'));
  // Researched Technology is public: could the opponent grant Cloaking this battle?
  const canGainCloaking = (opp: FactionState) => [...opp.hand, ...opp.combatDeck, ...opp.combatDiscard].some((id) => {
    const c = combatCardById(id); return !!c && (!!c.grantCloaking?.length || !!c.keywords?.includes('cloaking'));
  }) || (opp.race === 'protoss' && hasTech(opp, 'Cloaking Field'));
  const battleDetector = new Set<FactionId>();
  let attFlawlessAtk = 0; let defFlawlessAtk = 0; let attFlawlessHp = 0; let defFlawlessHp = 0;
  let guardBonus = 0;
  // Advanced Reconnaissance targets: these seats play their Combat cards first, all faceup.
  const reconned = new Set<FactionId>();
  let battleCanceled = false;
  const sobAsk = makeAsk(decisions, isInteractive);
  const isGround = (o: Occ) => CATALOG.units[o.unitType]?.movement === 'ground';
  const isFlying = (o: Occ) => CATALOG.units[o.unitType]?.movement === 'flying';

  // "Retreat" (play-area Event card): "Discard at the start of a battle: The battle is canceled
  // and no cards are drawn. Move all of your units from the area into one friendly or empty area
  // on the same planet. Units in excess of the unit limit are destroyed." Either side may hold it.
  // If the defender retreats, the attacker's units (already moved in by the Mobilize order) stay
  // in the now-uncontested area.
  function* useRetreatCard(f: FactionState, isAtt: boolean): Generator<PendingChoice, void, unknown> {
    discardOneFromPlay(f, f.eventCardsInPlay.find((id) => RETREAT_EVENT_IDS.includes(id))!);
    log(s, { seat: f.id, msg: `Retreat discarded: battle in ${target.id} canceled, no cards drawn` });
    const fleeing = isAtt ? [...movers] : target.occupants.filter((o) => o.faction === f.id);
    if (isAtt) { leaveSources((o) => fleeing.includes(o)); movers.length = 0; }
    else { target.occupants = target.occupants.filter((o) => o.faction !== f.id); defenders = []; }
    const dests = legalRetreatDestinations(s, f.id, activePlanetId, target.id).filter((c) => c.planetId === activePlanetId);
    const fb = (isAtt ? dests.find((c) => c.areaId === source.id) : undefined) ?? [...dests].sort((x, y) => y.room - x.room)[0];
    const pick = fb ? yield* askAbility(f.id, 'retreat-destination', `Retreat: move your ${fleeing.length} unit(s) into which friendly or empty area of ${activePlanetId}? (units over the unit limit are destroyed)`,
      dests.map((c) => ({ id: c.areaId, label: `${c.areaId} (room for ${c.room})` })), () => fb.areaId) : undefined;
    const dest = dests.find((c) => c.areaId === pick);
    let lost = fleeing;
    if (dest) {
      const area = s.planets[dest.planetId]!.areas[dest.areaId]!;
      const fit = Math.max(0, area.unitLimit - area.occupants.length);
      area.occupants.push(...fleeing.slice(0, fit));
      lost = fleeing.slice(fit);
      log(s, { seat: f.id, msg: `Retreat: ${fleeing.length - lost.length} unit(s) move to ${dest.areaId}` });
    }
    if (lost.length) {
      log(s, { seat: f.id, msg: `${lost.length} retreating unit(s) exceeded the unit limit (or had no legal area) and were destroyed` });
      yield* fireDeathTriggers(s, lost.map((o) => ({ o, planetId: activePlanetId })), sobAsk);
    }
    if (!isAtt) {
      leaveSources((o) => movers.includes(o));
      const room = Math.max(0, target.unitLimit - target.occupants.length);
      target.occupants.push(...movers.slice(0, room));
      yield* performRetreat(s, seat, activePlanetId, target.id, source.id, movers.slice(room), decisions?.retreatTarget?.[seat], isInteractive, sobAsk);
    }
    battleCanceled = true;
  }

  // ---- Step 2, "Use 'start of battle' abilities" (StarCraft_rules.pdf.txt p.27): "During this
  // step, first the attacker, then the defender, may each use one such ability. Even if a player
  // has multiple 'at the start of the battle' abilities, he may only use one of them for each
  // battle." Every printed "at the start of a battle" ability a side holds is one option of a
  // single menu (combatAbility 'start-of-battle'). AI/headless default: the applicable option with
  // the highest documented `score` (0 = not worth using). Jim Raynor's "When it is present at the
  // start of a battle, receive +1 attack" is a passive condition (nothing is "used"), so it is
  // not limited. The BW guard token ("At the start of a battle in the area, the defender may
  // discard the guard token ... +2 health") is one of these abilities.
  type SobOption = AbilityOption & { score: number; run: () => Generator<PendingChoice, void, unknown> };
  for (const [f, isAtt] of [[af, true], [df, false]] as const) {
    const oppSeat = isAtt ? defenderId : seat;
    const ownUnits = () => isAtt ? movers : defenders;
    const oppUnits = () => isAtt ? defenders : movers;
    const opts: SobOption[] = [];
    const forcedLoss = (reason: string, pool: () => Occ[]) => function* (): Generator<PendingChoice, void, unknown> {
      const v = yield* chooseLoss(oppSeat, reason, pool());
      if (v) { removeParticipant(v); log(s, { seat: oppSeat, msg: `${reason}: ${oppSeat} destroys his ${v.unitType}` }); }
    };
    if (f.eventCardsInPlay.some((id) => RETREAT_EVENT_IDS.includes(id))) {
      opts.push({ id: 'retreat', label: 'Retreat (Event card): cancel the battle and move your units out of the area', score: isAtt ? 0 : 95, run: () => useRetreatCard(f, isAtt) });
    }
    // "Zeratul" (Leadership hero, Tassadar Stage II): "At the start of a battle: If Zeratul is
    // present, your opponent must destroy one of his ground units." (Heroes are not immune.)
    if (ownUnits().some((o) => heroCardOf(s, o)?.effect === 'zeratul')) {
      const pool = () => oppUnits().filter(isGround);
      opts.push({ id: 'zeratul', label: 'Zeratul: your opponent must destroy one of his ground units', score: pool().length ? 100 : 0, run: forcedLoss('Zeratul', pool) });
    }
    // Leg Enhancements (Protoss, BW): "if you are the attacker, your opponent must destroy 1 of
    // his participating ground units whose cost (gas + minerals) is less than the number of your
    // Zealots in the battle." Heroes are immune (sc_bw_rules "Heroes").
    if (isAtt && hasTech(f, 'Leg Enhancements')) {
      const pool = () => { const z = ownUnits().filter((o) => o.unitType === 'zealot').length; return oppUnits().filter((o) => !o.isHero && isGround(o) && unitCost(o) < z); };
      opts.push({ id: 'leg-enhancements', label: 'Leg Enhancements: your opponent destroys 1 cheap ground unit', score: pool().length ? 90 : 0, run: forcedLoss('Leg Enhancements', pool) });
    }
    // Charon Boosters (Terran, BW): "if you are the defender and have a Goliath in the battle,
    // opponent must destroy 1 of his participating flying units."
    if (!isAtt && hasTech(f, 'Charon Boosters') && ownUnits().some((o) => o.unitType === 'goliath')) {
      const pool = () => oppUnits().filter((o) => !o.isHero && isFlying(o));
      opts.push({ id: 'charon-boosters', label: 'Charon Boosters: your opponent destroys 1 flying unit', score: pool().length ? 90 : 0, run: forcedLoss('Charon Boosters', pool) });
    }
    // Restoration (Terran, BW): "if you have a Medic in the battle, you may draw 1 additional
    // Combat card."
    if (hasTech(f, 'Restoration') && ownUnits().some((o) => o.unitType === 'medic')) {
      opts.push({ id: 'restoration', label: 'Restoration: draw 1 additional Combat card', score: 30, run: function* () {
        drawCombatCards(s, f.id, 1); log(s, { seat: f.id, msg: 'Restoration: draws 1 additional Combat card' });
      } });
    }
    // Consume (Zerg): "if you have a Defiler in that battle, you may destroy one of your units in
    // the battle or a worker from your Worker Pool to draw 3 Combat cards."
    if (hasTech(f, 'Consume') && ownUnits().some((o) => o.unitType === 'defiler')) {
      opts.push({ id: 'consume', label: 'Consume: destroy one of your units or a pool worker to draw 3 Combat cards', score: f.workerPool > 1 ? 40 : 0, run: function* () {
        const options: AbilityOption[] = [];
        if (f.workerPool > 0) options.push({ id: 'worker', label: 'Destroy a worker from your Worker Pool' });
        for (const t of [...new Set(ownUnits().filter((o) => !o.isHero).map((o) => o.unitType))]) options.push({ id: `unit:${t}`, label: `Destroy your ${t}` });
        if (options.length === 0) return;
        const a = yield* askAbility(f.id, 'consume', 'Consume: destroy what?', options, () => options[0]!.id);
        if (a === 'worker') { f.workerPool -= 1; log(s, { seat: f.id, msg: 'Consume: destroys a worker from the Worker Pool' }); }
        else { const v = ownUnits().find((o) => !o.isHero && `unit:${o.unitType}` === a); if (!v) return; removeParticipant(v); log(s, { seat: f.id, msg: `Consume: destroys his own ${v.unitType}` }); }
        drawCombatCards(s, f.id, 3);
      } });
    }
    // Observers (Protoss): "you may pay 1 gas to have all your units in the battle gain Detector."
    if (hasTech(f, 'Observers') && canAfford(f, { minerals: 0, gas: 1 })) {
      opts.push({ id: 'observers', label: 'Observers: pay 1 gas, all your units in this battle gain Detector', score: hasCloakers(oppUnits()) || canGainCloaking(isAtt ? df : af) ? 70 : 0, run: function* () {
        const obsPlan = yield* choosePayment(s, f, { minerals: 0, gas: 1 }, isInteractive(f.id), 'Observers (1 gas)');
        pay(s, f, { minerals: 0, gas: 1 }, obsPlan); battleDetector.add(f.id); log(s, { seat: f.id, msg: 'Observers: pays 1 gas, all units gain Detector this battle' });
      } });
    }
    // Scanner Sweep (Terran): "you may return this card to your Technology deck to give all your
    // units in the battle Detector."
    const sweep = techInPlayNamed(f.technologyInPlay, 'Scanner Sweep');
    if (sweep) {
      opts.push({ id: 'scanner-sweep', label: 'Scanner Sweep: return it to your Technology deck, all your units in this battle gain Detector', score: hasCloakers(oppUnits()) ? 70 : 0, run: function* () {
        f.technologyInPlay = f.technologyInPlay.filter((id) => id !== sweep.id);
        f.technologyDeck.push(...Array.from({ length: sweep.copies }, (_, i) => techCopyId(sweep.id, i)));
        battleDetector.add(f.id);
        log(s, { seat: f.id, msg: 'Scanner Sweep returns to the Technology deck: all units gain Detector this battle' });
      } });
    }
    // Flawless Attack/Defense Plan (play-area Event cards): "Discard at the start of a battle: In
    // this battle, you gain +2 attack/+2 health in each skirmish." Either side may hold either.
    for (const [card, label, kind, score] of [['event-flawless-attack-plan', 'Flawless Attack Plan', 'atk', 60], ['event-flawless-defense-plan', 'Flawless Defense Plan', 'hp', 55]] as const) {
      if (!f.eventCardsInPlay.includes(card)) continue;
      opts.push({ id: card, label: `${label} (Event card): discard it for +2 ${kind === 'atk' ? 'attack' : 'health'} in every skirmish`, score, run: function* () {
        discardOneFromPlay(f, card);
        if (kind === 'atk') { if (isAtt) attFlawlessAtk = 2; else defFlawlessAtk = 2; } else if (isAtt) attFlawlessHp = 2; else defFlawlessHp = 2;
        log(s, { seat: f.id, msg: `${label} discarded for +2 ${kind === 'atk' ? 'attack' : 'health'} in every skirmish` });
      } });
    }
    // Guard token (BW Defend order, sc_bw_rules.pdf.txt p.29): "At the start of a battle in the
    // area, the defender may discard the guard token from the area to gain +2 health in each
    // skirmish" (not combinable with a Bunker card — see defGuard below; with one start-of-battle
    // ability per side it can never be combined with Flawless Defense Plan).
    if (!isAtt && target.guard === defenderId) {
      opts.push({ id: 'guard-token', label: 'Guard token: discard it for +2 health in each skirmish', score: 50, run: function* () {
        guardBonus = 2; target.guard = undefined;
        log(s, { seat: defenderId, msg: `Guard token discarded in ${target.id} for +2 health` });
      } });
    }
    // Advanced Reconnaissance (play-area Event card): "Discard at the start of a battle: Your
    // opponent must play his Combat cards first in the battle, and he must place them all
    // faceup." (FAQ: if both players use it, the attacker plays first and both play faceup.)
    if (f.eventCardsInPlay.includes('event-advanced-reconnaissance')) {
      opts.push({ id: 'advanced-reconnaissance', label: 'Advanced Reconnaissance (Event card): your opponent plays his Combat cards first, all faceup', score: 20, run: function* () {
        discardOneFromPlay(f, 'event-advanced-reconnaissance');
        reconned.add(oppSeat);
        log(s, { seat: f.id, msg: `Advanced Reconnaissance discarded: ${oppSeat} must play Combat cards first, faceup, this battle` });
      } });
    }
    if (opts.length === 0) continue;
    const best = [...opts].sort((x, y) => y.score - x.score)[0]!;
    const pick = yield* askAbility(f.id, 'start-of-battle', 'Start of battle: use ONE of your "at the start of a battle" abilities?',
      [...opts.map(({ id, label }) => ({ id, label })), { id: 'none', label: 'Use none' }], () => best.score > 0 ? best.id : 'none');
    const used = opts.find((o) => o.id === pick);
    if (used) yield* used.run();
    if (battleCanceled) return;
  }

  // ---- Step 3, Draw Combat cards (p.27): "The attacker draws three Combat cards ... The
  // defender then draws one". Aggressive Strategy: "you MAY draw 1 additional Combat card each
  // time you start a battle"; Defensive Strategy: "Whenever an opponent starts a battle against
  // you, you MAY draw 2 additional Combat cards" (both asked; the hand-limit clause of Aggressive
  // Strategy is in `handLimitOf`). Special Mobilize order (p.35): "draw two additional Combat
  // cards... (for a total of five)" and "+1 to final attack value in each skirmish" (the latter
  // applied at the attAtk assembly point below, gated by `specialMobilize`).
  let attExtra = 0; let defExtra = 0;
  if (af.eventCardsInPlay.includes('event-aggressive-strategy')
    && (yield* askAbility(seat, 'aggressive-strategy', 'Aggressive Strategy: draw 1 additional Combat card?', [{ id: 'use', label: 'Draw 1' }, { id: 'skip', label: 'Do not draw' }], () => 'use')) === 'use') attExtra = 1;
  drawCombatCards(s, seat, 3 + attExtra + (specialMobilize ? 2 : 0));
  if (df.eventCardsInPlay.includes('event-defensive-strategy')
    && (yield* askAbility(defenderId, 'defensive-strategy', 'Defensive Strategy: draw 2 additional Combat cards?', [{ id: 'use', label: 'Draw 2' }, { id: 'skip', label: 'Do not draw' }], () => 'use')) === 'use') defExtra = 2;
  // Protoss racial ability "Shields" (Faction Sheet): "Draw 2 additional Combat cards during the
  // Draw Combat Cards step of each battle in which you are the defender."
  const shields = df.race === 'protoss' ? 2 : 0;
  drawCombatCards(s, defenderId, 1 + defExtra + shields);
  if (shields) log(s, { seat: defenderId, msg: 'Shields (Protoss racial ability): draws 2 additional Combat cards as defender' });
  const isAssist = (o: Occ) => CATALOG.units[o.unitType]?.assist ?? false;
  const canTarget = (u: Occ, opp: Occ) => {
    const ud = CATALOG.units[u.unitType]; const od = CATALOG.units[opp.unitType];
    if (!ud || !od) return false;
    return od.movement === 'ground' ? ud.canTargetGround : ud.canTargetFlying;
  };

  const attFront = movers.filter((o) => !isAssist(o));
  const defFront = defenders.filter((o) => !isAssist(o));
  // Assist exception (StarCraft_rules.pdf.txt "Assist" p.38): "If all of a player's units in a
  // given battle have the assist keyword, that player chooses one of those units to be his
  // front-line unit. Such a battle will therefore have only one skirmish."
  for (const [side, units, front] of [[seat, movers, attFront], [defenderId, defenders, defFront]] as const) {
    if (front.length > 0 || units.length === 0) continue;
    const opts = units.map((o, i) => ({ id: String(i), label: `${o.unitType}${o.isHero ? ' (hero)' : ''}` }));
    const best = units.reduce((bi, o, i) => ((CATALOG.units[o.unitType]?.support ?? 0) < (CATALOG.units[units[bi]!.unitType]?.support ?? 0) ? i : bi), 0);
    const pick = yield* askAbility(side, 'assist-front-line', 'All your units are assist units: choose one to be your front-line unit (single skirmish)', opts, () => String(best));
    front.push(units[Number(pick)]!);
    log(s, { seat: side, msg: `all units are assist units: ${units[Number(pick)]!.unitType} fights as front-line unit` });
  }

  const pairs = Math.min(attFront.length, defFront.length);
  // Attacker chooses the front-line pairing (rulebook, see ExecutionDecisions::combatPairing).
  const pairDecide = decisions?.combatPairing?.[seat];
  const identityOrder = defFront.map((_, i) => i);
  const pairCtx: SkirmishPairingContext = {
    attFrontTypes: attFront.map((o) => o.unitType), defFrontTypes: defFront.map((o) => o.unitType),
    attacker: seat, defender: defenderId, planetId: activePlanetId, areaId: target.id,
    attSupportTypes: movers.filter(isAssist).map((o) => o.unitType), defSupportTypes: defenders.filter(isAssist).map((o) => o.unitType),
  };
  const perm = yield* choose<number[]>(
    isInteractive(seat), pairDecide && (() => pairDecide(seat, pairCtx)),
    { kind: 'combatPairing', seat, ctx: pairCtx },
    () => identityOrder,
  );
  const valid = Array.isArray(perm) && perm.length === pairs && new Set(perm).size === pairs
    && perm.every((i) => Number.isInteger(i) && i >= 0 && i < defFront.length);
  const defOrder = valid ? perm : identityOrder;
  const skirmishes = Array.from({ length: pairs }, (_, i) => ({
    att: attFront[i]!, def: defFront[defOrder[i]!]!, attSupport: [] as Occ[], defSupport: [] as Occ[],
  }));
  const attLeftover = [...attFront.slice(pairs), ...movers.filter((o) => isAssist(o) && !attFront.includes(o))];
  const defLeftover = [...defFront.slice(pairs), ...defenders.filter((o) => isAssist(o) && !defFront.includes(o))];
  function* assignSupport(u: Occ, ownerSeat: FactionId, isAttackerSide: boolean, list: { attSupport: Occ[]; defSupport: Occ[] }[]): Generator<PendingChoice, void, unknown> {
    // "the supporting units are always assigned to skirmishes by the player who controls them"
    // (StarCraft_rules.pdf.txt p.30) — to ANY skirmish; a supporting unit that cannot target the
    // opposing front-line unit simply adds no support value there (p.37, see `supportSum`).
    const eligible = skirmishes.map((_, i) => i);
    if (eligible.length === 0) return;
    const targetable = eligible.filter((i) => canTarget(u, isAttackerSide ? skirmishes[i]!.def : skirmishes[i]!.att));
    const useful = targetable[0] ?? 0;
    const decide = decisions?.combatSupport?.[ownerSeat];
    const chosen = yield* choose<number>(
      isInteractive(ownerSeat), decide && (() => decide(ownerSeat, u.unitType, eligible, targetable)),
      { kind: 'combatSupport', seat: ownerSeat, unitType: u.unitType, eligibleSkirmishIndices: eligible, ctx: pairCtx },
      () => useful,
    );
    const idx = eligible.includes(chosen) ? chosen : eligible[0]!;
    (isAttackerSide ? list[idx]!.attSupport : list[idx]!.defSupport).push(u);
  }
  for (const u of attLeftover) yield* assignSupport(u, seat, true, skirmishes);
  for (const u of defLeftover) yield* assignSupport(u, defenderId, false, skirmishes);
  s.battle = {
    id: (s.lastBattle?.id ?? 0) + 1, attacker: seat, defender: defenderId, planetId: activePlanetId, areaId: target.id,
    stage: 'attackerCards', attackers: movers.map((o) => o.unitType), defenders: defenders.map((o) => o.unitType),
    skirmishes: skirmishes.map((sk) => ({
      att: { unitType: sk.att.unitType, isHero: sk.att.isHero }, def: { unitType: sk.def.unitType, isHero: sk.def.isHero },
      attSupport: sk.attSupport.map((o) => o.unitType), defSupport: sk.defSupport.map((o) => o.unitType),
    })),
    resolutionOrder: [],
  };
  // Defensive module (BW, sc_bw_rules.pdf.txt p.7): "When defending, after match-ups have been
  // made for a skirmish, the player may switch any two of his units between skirmishes (they may
  // be front-line or support units, but not assist units). A player may only switch a unit into
  // the front-line of a skirmish if the opponent's front-line unit has the ability to attack it."
  if (s.mode === 'base+bw' && hasModuleKind(df, 'defensive') && skirmishes.length >= 2) {
    type Slot = { sk: number; front: boolean; u: Occ };
    const slots: Slot[] = skirmishes.flatMap((sk, i) => [
      { sk: i, front: true, u: sk.def },
      ...sk.defSupport.filter((o) => !isAssist(o)).map((u) => ({ sk: i, front: false, u })),
    ]);
    const swaps: { id: string; label: string; a: Slot; b: Slot }[] = [];
    slots.forEach((a, ai) => slots.forEach((b, bi) => {
      if (bi <= ai || a.sk === b.sk) return;
      if (a.front && !canTarget(skirmishes[a.sk]!.att, b.u)) return;
      if (b.front && !canTarget(skirmishes[b.sk]!.att, a.u)) return;
      const d = (x: Slot) => `${x.u.unitType}${x.u.isHero ? ' (hero)' : ''} (${x.front ? 'front' : 'support'} #${x.sk + 1})`;
      swaps.push({ id: `${ai}-${bi}`, label: `Switch ${d(a)} ↔ ${d(b)}`, a, b });
    }));
    if (swaps.length) {
      const pick = yield* askAbility(defenderId, 'defensive-module', 'Defensive module: switch two of your units between skirmishes?',
        [...swaps.map((x) => ({ id: x.id, label: x.label })), { id: 'skip', label: 'Keep the match-ups' }], () => 'skip');
      const sw = swaps.find((x) => x.id === pick);
      if (sw) {
        const put = (slot: Slot, u: Occ) => {
          const sk = skirmishes[slot.sk]!;
          if (slot.front) sk.def = u; else sk.defSupport[sk.defSupport.indexOf(slot.u)] = u;
        };
        put(sw.a, sw.b.u); put(sw.b, sw.a.u);
        s.battle!.skirmishes = skirmishes.map((sk) => ({
          att: { unitType: sk.att.unitType, isHero: sk.att.isHero }, def: { unitType: sk.def.unitType, isHero: sk.def.isHero },
          attSupport: sk.attSupport.map((o) => o.unitType), defSupport: sk.defSupport.map((o) => o.unitType),
        }));
        log(s, { seat: defenderId, msg: `Defensive module: ${sw.label}` });
      }
    }
  }

  // "Each player must play a single standard Combat card facedown to each of the battle's
  // skirmishes ... If he does not like the choices in his hand, or if he has no cards left in his
  // hand, he may instead draw the top card of his Combat deck ... it is simply drawn and placed
  // facedown" (StarCraft_rules.pdf.txt "Drawing Combat Cards in Battle" p.29). Answering
  // DRAW_FROM_DECK takes that blind top card (which may turn out to be a reinforcement card —
  // handled at reveal, "Singleton Reinforcement Cards").
  function takeTopOfDeck(f: FactionState): string | undefined {
    return drawTopCombatCard(s, f);
  }
  // `deckOwner`: the card came from ANOTHER faction's deck (a mind controlled front-line unit) and
  // returns to that faction's discard pile.
  type Play = { card: CombatCardDef; id: string; fromDeck: boolean; deckOwner?: FactionState };
  function* pickCard(f: FactionState, skirmishIndex: number, front: Occ): Generator<PendingChoice, Play | undefined, unknown> {
    const unitType = front.unitType;
    // Mind Control (sc_bw_rules.pdf.txt p.6): "During battle, a mind controlled unit uses the top
    // card from its original owner's combat card deck." FAQ: "You must still draw from the top of
    // the owner's deck for the standard Combat card. You may, however, play reinforcement cards
    // from your hand that match the mind controlled unit." — no choice for the standard card.
    if (front.mindControlledFrom && front.mindControlledFrom !== f.id && s.factions[front.mindControlledFrom]) {
      const owner = s.factions[front.mindControlledFrom]!;
      const top = takeTopOfDeck(owner);
      if (!top) return undefined;
      log(s, { seat: f.id, msg: `Mind Control: the controlled ${unitType} plays the top card of ${owner.id}'s Combat deck` });
      return { card: combatCardById(top)!, id: top, fromDeck: true, deckOwner: owner };
    }
    const decide = decisions?.combat?.[f.id];
    const candidates: CardPlayCandidate[] = f.hand
      .map((id) => combatCardById(id))
      .filter((c): c is NonNullable<typeof c> => !!c && !c.reinforcement)
      .map((c) => { const face = cardFace(c, front); return { cardId: c.id, matchesUnit: face.major, attack: face.attack, defense: face.health }; });
    const defaultId = () => {
      const majors = candidates.filter((c) => c.matchesUnit);
      return (majors[0] ?? candidates[0])?.cardId ?? DRAW_FROM_DECK;
    };
    const canDraw = f.combatDeck.length + f.combatDiscard.length > 0;
    if (candidates.length === 0 && !canDraw) return undefined;
    const chosenId = candidates.length === 0 && !isInteractive(f.id)
      ? DRAW_FROM_DECK
      : yield* choose<string | undefined>(
        isInteractive(f.id), decide && (() => decide(f.id, unitType, candidates)),
        { kind: 'combat', seat: f.id, unitType, candidates, skirmishIndex, canDrawFromDeck: canDraw, battle: battleSnapshot(s) },
        () => defaultId(),
      );
    if (chosenId === DRAW_FROM_DECK || chosenId === undefined || !f.hand.includes(chosenId)) {
      if (chosenId !== DRAW_FROM_DECK && candidates.length > 0) {
        // Invalid/absent answer from a hook: fall back to the default hand card.
        const fallback = defaultId();
        if (fallback !== DRAW_FROM_DECK) {
          f.hand.splice(f.hand.indexOf(fallback), 1);
          return { card: combatCardById(fallback)!, id: fallback, fromDeck: false };
        }
      }
      // Adaptive Strategy (play-area Strategy Event card): "When playing a Combat card directly
      // from your deck, you may draw 2, look at them, and choose 1 to play and 1 to discard."
      if (f.eventCardsInPlay.includes('event-adaptive-strategy') && f.combatDeck.length + f.combatDiscard.length >= 2) {
        const use = yield* askAbility(f.id, 'adaptive-strategy', 'Adaptive Strategy: draw 2 from your deck, play 1 and discard the other?',
          [{ id: 'use', label: 'Draw 2, choose 1' }, { id: 'skip', label: 'Play the top card blind' }], () => 'use');
        if (use === 'use') {
          const drawn = [takeTopOfDeck(f), takeTopOfDeck(f)].filter((x): x is string => !!x);
          if (drawn.length === 2) {
            const score = (id: string) => { const c = combatCardById(id)!; if (c.reinforcement) return -100; const face = cardFace(c, front); return (face.major ? 10 : 0) + face.attack + face.health; };
            const best = score(drawn[1]!) > score(drawn[0]!) ? drawn[1]! : drawn[0]!;
            const keep = yield* askAbility(f.id, 'adaptive-strategy-pick', 'Adaptive Strategy: which card do you play? (the other is discarded)',
              drawn.map((id, k) => ({ id: `${k}`, label: cardLabel(id) })), () => `${drawn.indexOf(best)}`);
            const k = keep === '1' ? 1 : 0;
            f.combatDiscard.push(drawn[1 - k]!);
            log(s, { seat: f.id, msg: 'Adaptive Strategy: draws 2 Combat cards, plays 1 and discards 1' });
            return { card: combatCardById(drawn[k]!)!, id: drawn[k]!, fromDeck: true };
          }
          f.combatDeck.unshift(...drawn);
        }
      }
      const top = takeTopOfDeck(f);
      if (!top) return undefined;
      return { card: combatCardById(top)!, id: top, fromDeck: true };
    }
    f.hand.splice(f.hand.indexOf(chosenId), 1);
    return { card: combatCardById(chosenId)!, id: chosenId, fromDeck: false };
  }
  // Reinforcement eligibility is checked when the cards are REVEALED ("check whether one of the
  // reinforcement card's unit icons matches the front-line unit ... If it does not, discard the
  // reinforcement card without further effect" — p.29 sidebar), so any reinforcement card in hand
  // may be played (e.g. as a bluff — the opponent sees that two cards were played). Candidates
  // carry `eligible` so the UI/AI can tell which ones would actually take effect.
  const reinforcementEligible = (c: CombatCardDef, front: Occ, support: Occ[], opponentFront: Occ, opponentSupport: Occ[], ownerSeat: FactionId) => {
    const unitType = front.unitType; const opponentUnitType = opponentFront.unitType;
    const frontMatch = cardMatchesOccupant(c, front);
    const supportMatch = (c.specialtySupport ?? false) && support.some((o) => cardMatchesOccupant(c, o));
    if (!frontMatch && !supportMatch) return false;
    if (c.requiresSupport && support.length === 0) return false;
    // Bunker/Shield Battery-style techs ("+X Health at base"): only while defending the owner's
    // own base in the battle area.
    if (c.requiresOwnBase && target.base !== ownerSeat) return false;
    // Sunken Colony-style techs ("+2 Att on base vs ground"): only against a GROUND front-liner.
    if (c.requiresVsGround && CATALOG.units[opponentUnitType]?.movement !== 'ground') return false;
    // Heal: "If your Medic supports a front-line Marine, Firebat or Ghost".
    if (c.requiresFrontLine && !c.requiresFrontLine.includes(unitType as never)) return false;
    // Optic Flare: "If your opponent has no supporting unit in this skirmish".
    if (c.requiresOpponentNoSupport && opponentSupport.length > 0) return false;
    return true;
  };
  function* pickReinforcement(f: FactionState, skirmishIndex: number, front: Occ, support: Occ[], opponentFront: Occ, opponentSupport: Occ[]): Generator<PendingChoice, string | undefined, unknown> {
    const unitType = front.unitType;
    const all = f.hand
      .map((id) => combatCardById(id))
      .filter((c): c is NonNullable<typeof c> => !!c && !!c.reinforcement);
    if (all.length === 0) return undefined;
    const eligible = all.filter((c) => reinforcementEligible(c, front, support, opponentFront, opponentSupport, f.id));
    const decide = decisions?.combatReinforcement?.[f.id];
    const candidates: ReinforcementCandidate[] = all.map((c) => ({
      cardId: c.id, attackBonus: c.attackBonus ?? 0, healthBonus: c.healthBonus ?? 0, eligible: eligible.includes(c),
    }));
    const chosenId = yield* choose<string | undefined>(
      isInteractive(f.id), decide && (() => decide(f.id, unitType, candidates.filter((c) => c.eligible))),
      { kind: 'combatReinforcement', seat: f.id, unitType, candidates, skirmishIndex, battle: battleSnapshot(s) },
      () => eligible[0]?.id,
    );
    if (chosenId === undefined || !f.hand.includes(chosenId) || !combatCardById(chosenId)?.reinforcement) return undefined;
    f.hand.splice(f.hand.indexOf(chosenId), 1);
    return chosenId;
  }

  // Played cards normally go to the owner's Combat discard pile (reshuffled back on empty deck,
  // "Running Out of Combat Cards" p.24). A copy of a "Return to your Technology deck after use"
  // technology (Nuke, Increased Carrier/Reaver Capacity) instead goes back to the Technology deck
  // and must be re-purchased by a later Research order (StarCraft_rules.pdf.txt p.37 sidebar).
  function* discardPlayedCard(f: FactionState, id: string): Generator<PendingChoice, void, unknown> {
    if (techOfCopy(id)?.placement === 'return-to-tech-deck') {
      f.technologyDeck.push(id);
      log(s, { seat: f.id, msg: `${techOfCopy(id)!.name} returns to the Technology deck` });
      return;
    }
    // "Recharge" (Khaydarin Core / Improved Reactors / Gamete Meiosis, sc_bw_rules.pdf.txt p.7):
    // "Once per Action Phase you MAY Recharge a Reinforcement Technology card" — return it to hand
    // instead of discarding it. The owner decides.
    if (techOfCopy(id) && combatCardById(id)?.reinforcement && !f.rechargeUsedThisActionPhase && hasRechargeTech(f)) {
      const name = techOfCopy(id)!.name;
      const decide = decisions?.combatAbility?.[f.id];
      const options: AbilityOption[] = [{ id: 'use', label: `Recharge ${name} (return it to your hand)` }, { id: 'skip', label: 'Discard it' }];
      const answer = yield* choose<string>(
        isInteractive(f.id), decide && (() => decide(f.id, 'recharge', options)),
        { kind: 'combatAbility', seat: f.id, ability: 'recharge', prompt: `Recharge ${name}? (once per Action Phase)`, options, battle: battleSnapshot(s) },
        () => 'use',
      );
      if (answer === 'use') {
        f.hand.push(id);
        f.rechargeUsedThisActionPhase = true;
        log(s, { seat: f.id, msg: `Recharge: ${name} returns to hand` });
        return;
      }
    }
    f.combatDiscard.push(id);
  }
  // Keyword resolution. `cloaking`/`detector` are intrinsic unit keywords (Lurker/
  // Dark Templar cloak; Science Vessel/Arbiter detect — rulebook p.38-39). `splash` is a
  // Combat-card keyword: it accumulates across the battle but only triggers on a card whose side
  // destroys an opposing unit in ITS OWN skirmish (StarCraft_rules.pdf.txt "Triggering Splash
  // Damage" p.38) — destroying a cloaked unit (which then withdraws) still counts as a trigger.
  // `collateral-damage` (BW, sc_bw_rules.pdf.txt "New Keywords" p.6) is unrelated to splash: if a
  // front-line unit with this ability is NOT destroyed in its skirmish, its owner may
  // immediately destroy one enemy base, installation, or all enemy workers in the battle area
  // (`destroyEnemyStructure` below).
  const isCloaked = (
    u: Occ, front: Occ,
    playedCard?: { keywords?: import('./types').EffectKey[] },
    reinforceCard?: { keywords?: import('./types').EffectKey[] },
    grant?: (u: Occ) => boolean,
  ) =>
    (CATALOG.units[u.unitType]?.keywords?.includes('cloaking') ?? false)
    || (u === front && (playedCard?.keywords?.includes('cloaking') ?? false))
    || (u === front && (reinforceCard?.keywords?.includes('cloaking') ?? false))
    || !!grant?.(u);
  // Cloaking granted to a side's units in one skirmish:
  //  - Protoss "Cloaking Field" (play area): "When you have an Arbiter supporting in a battle, all
  //    your non-Arbiter units in that same skirmish gain Cloaking."
  //  - Reinforcement `grantCloaking` (Terran Cloaking Field: Wraiths/Ghosts; Psionic Storm and
  //    Cloaking: Sarah Kerrigan) and Burrow's card ability (Zerglings/Hydralisks/Defilers).
  const listGrants = (list: string[] | undefined, u: Occ) => !!list && (list.includes(u.unitType)
    || (list.includes('sarah-kerrigan') && heroCardOf(s, u)?.effect === 'sarah-kerrigan'));
  const cloakGrant = (f: FactionState, support: Occ[], face?: { grantCloaking?: string[] }, reinforce?: CombatCardDef) => (u: Occ) =>
    (f.race === 'protoss' && hasTech(f, 'Cloaking Field') && u.unitType !== 'arbiter' && support.some((o) => o.unitType === 'arbiter'))
    || listGrants(face?.grantCloaking, u) || listGrants(reinforce?.grantCloaking, u);
  // Air Support module, "Cloaking Detector" (StarCraft_rules.pdf.txt p.40): "All of that player's
  // units in the same area as one of his bases gain the detector ability."
  const hasAirSupport = (f: FactionState) => f.sheet.modules.some((id) => CATALOG.modules[id]?.kind === 'air-support');
  // Detector sources of a side in one skirmish beyond unit/card keywords: Parasite ("Your Queens
  // gain Detector"), Observers/Scanner Sweep, Air Support.
  const extraDetector = (f: FactionState, front: Occ, support: Occ[]) =>
    (hasTech(f, 'Parasite') && [front, ...support].some((o) => o.unitType === 'queen'))
    || battleDetector.has(f.id)
    || (target.base === f.id && hasAirSupport(f));
  const skirmishHasDetector = (front: Occ, support: Occ[], playedCard?: { keywords?: import('./types').EffectKey[] }, reinforceCard?: { keywords?: import('./types').EffectKey[] }, passiveDetector?: boolean) =>
    (CATALOG.units[front.unitType]?.keywords?.includes('detector') ?? false)
    || support.some((o) => CATALOG.units[o.unitType]?.keywords?.includes('detector'))
    || (playedCard?.keywords?.includes('detector') ?? false)
    || (reinforceCard?.keywords?.includes('detector') ?? false)
    || !!passiveDetector;
  // Collateral Damage (sc_bw_rules.pdf.txt p.5): "If a front-line unit with this ability is not
  // destroyed during the Resolve Skirmishes step, the player may immediately choose to do one of
  // the following: Destroy one enemy base in the area / Destroy one enemy installation in the
  // area / Destroy all enemy workers in the area (on the corresponding resource card)." The owner
  // chooses (or declines); AI default: base, else installation, else workers. Destroyed workers
  // leave play (removed from the card and from the faction's spent/unavailable workers).
  function* destroyEnemyStructure(ownerSeat: FactionId, enemySeat: FactionId): Generator<PendingChoice, void, unknown> {
    const ef = s.factions[enemySeat]!;
    const card = ef.resourceCards[target.id];
    const options: AbilityOption[] = [];
    if (target.base === enemySeat) options.push({ id: 'base', label: `Destroy ${enemySeat}'s base in ${target.id}` });
    if (target.installation?.faction === enemySeat) options.push({ id: 'installation', label: `Destroy ${enemySeat}'s ${target.installation.kind} installation in ${target.id}` });
    if (card && card.workers > 0) options.push({ id: 'workers', label: `Destroy ${enemySeat}'s ${card.workers} worker(s) on ${target.id}'s Resource card` });
    if (options.length === 0) return;
    const pick = yield* askAbility(ownerSeat, 'collateral-damage', 'Collateral Damage: destroy one of the following?', [...options, { id: 'skip', label: 'Do not' }], () => options[0]!.id);
    if (pick === 'base' && target.base === enemySeat) { target.base = undefined; log(s, { seat: ownerSeat, msg: `Collateral Damage destroys ${enemySeat}'s base in ${target.id}` }); }
    else if (pick === 'installation' && target.installation?.faction === enemySeat) { target.installation = undefined; log(s, { seat: ownerSeat, msg: `Collateral Damage destroys ${enemySeat}'s installation in ${target.id}` }); }
    else if (pick === 'workers' && card && card.workers > 0) {
      const n = card.workers;
      card.workers = 0;
      ef.unavailableWorkers = Math.max(0, ef.unavailableWorkers - n);
      log(s, { seat: ownerSeat, msg: `Collateral Damage destroys ${enemySeat}'s ${n} worker(s) on ${target.id}'s Resource card` });
    }
  }
  const attDestroyed = new Set<Occ>();
  const defDestroyed = new Set<Occ>();
  const attSplashHits: SplashHit[] = []; // attacker's triggered splash cards -> hit defender's survivors
  const defSplashHits: SplashHit[] = []; // defender's triggered splash cards -> hit attacker's survivors
  const attNukes: number[] = [];
  const defNukes: number[] = [];
  // ---- Play Combat cards (StarCraft_rules.pdf.txt p.28-29): the attacker places ALL of his
  // cards (one standard card per skirmish, optionally plus one reinforcement card) facedown
  // first; only then does the defender place his — "Because the attacker must place his cards
  // first, the defender will know whether the attacker is using a reinforcement card in any
  // given skirmish". A card drawn blind from the deck may not be accompanied by a reinforcement.
  const view = s.battle!;
  const attPlays: (Play | undefined)[] = [];
  const defPlays: (Play | undefined)[] = [];
  const attReinfIds: (string | undefined)[] = [];
  const defReinfIds: (string | undefined)[] = [];
  // Faceup placement: Advanced Reconnaissance ("he must place them all faceup") and Parasite
  // ("when you are the defender, your opponent must play his Combat cards faceup in skirmishes
  // containing your Queen unit(s)"). Faceup cards are public as soon as they are placed
  // (`revealed`), so the other player sees them before placing his own.
  const parasiteFaceup = (i: number) => hasTech(df, 'Parasite')
    && [skirmishes[i]!.def, ...skirmishes[i]!.defSupport].some((o) => o.unitType === 'queen');
  function* placeAttackerCards(): Generator<PendingChoice, void, unknown> {
    view.stage = 'attackerCards';
    for (let i = 0; i < skirmishes.length; i++) {
      const sk = skirmishes[i]!;
      const play = yield* pickCard(af, i, sk.att);
      attPlays[i] = play;
      attReinfIds[i] = play && (!play.fromDeck || play.deckOwner) ? yield* pickReinforcement(af, i, sk.att, sk.attSupport, sk.def, sk.defSupport) : undefined;
      view.skirmishes[i]!.attCards = { cardId: play?.id, fromDeck: !!play?.fromDeck, reinforcementId: attReinfIds[i], revealed: reconned.has(seat) || parasiteFaceup(i) };
    }
  }
  function* placeDefenderCards(): Generator<PendingChoice, void, unknown> {
    view.stage = 'defenderCards';
    for (let i = 0; i < skirmishes.length; i++) {
      const sk = skirmishes[i]!;
      const play = yield* pickCard(df, i, sk.def);
      defPlays[i] = play;
      defReinfIds[i] = play && (!play.fromDeck || play.deckOwner) ? yield* pickReinforcement(df, i, sk.def, sk.defSupport, sk.att, sk.attSupport) : undefined;
      view.skirmishes[i]!.defCards = { cardId: play?.id, fromDeck: !!play?.fromDeck, reinforcementId: defReinfIds[i], revealed: reconned.has(df.id) };
    }
  }
  // Advanced Reconnaissance used by the attacker against the defender (and not vice versa):
  // the defender places first. If both used it, the attacker still plays first (FAQ).
  if (reconned.has(defenderId) && !reconned.has(seat)) { yield* placeDefenderCards(); yield* placeAttackerCards(); }
  else { yield* placeAttackerCards(); yield* placeDefenderCards(); }

  // "Singleton Reinforcement Cards" (p.29 sidebar): a lone reinforcement card (e.g. drawn blind
  // from the deck) is discarded when revealed and replaced by the top card of the deck, repeating
  // until a standard Combat card is drawn.
  // (A mind controlled unit's replacement comes from the same deck as its card — the original owner's.)
  const replaceSingleton = (f: FactionState, play: Play | undefined, discards: string[], owners: FactionState[]): Play | undefined => {
    let cur = play;
    while (cur && cur.card.reinforcement) {
      discards.push(cur.id); owners.push(cur.deckOwner ?? f);
      const deck = cur.deckOwner ?? f;
      const top = takeTopOfDeck(deck);
      cur = top ? { card: combatCardById(top)!, id: top, fromDeck: true, deckOwner: cur.deckOwner } : undefined;
    }
    return cur;
  };

  // ---- Resolve skirmishes one at a time; "The attacker chooses which skirmish to resolve first.
  // Once that skirmish is resolved, he chooses which skirmish to resolve next" (p.29).
  view.stage = 'resolving';
  const remainingSkirmishes = skirmishes.map((_, i) => i);
  while (remainingSkirmishes.length > 0) {
    let next = remainingSkirmishes[0]!;
    if (remainingSkirmishes.length > 1) {
      const orderDecide = decisions?.skirmishOrder?.[seat];
      const picked = yield* choose<number>(
        isInteractive(seat), orderDecide && (() => orderDecide(seat, [...remainingSkirmishes])),
        { kind: 'skirmishOrder', seat, remaining: [...remainingSkirmishes], battle: battleSnapshot(s) },
        () => remainingSkirmishes[0]!,
      );
      if (remainingSkirmishes.includes(picked)) next = picked;
    }
    remainingSkirmishes.splice(remainingSkirmishes.indexOf(next), 1);
    view.resolutionOrder.push(next);
    const sk = skirmishes[next]!;
    const skView = view.skirmishes[next]!;
    const attDiscards: string[] = [];
    const defDiscards: string[] = [];
    const attDiscardOwners: FactionState[] = [];
    const defDiscardOwners: FactionState[] = [];
    // A) Reveal cards.
    let attPlay = replaceSingleton(af, attPlays[next], attDiscards, attDiscardOwners);
    let defPlay = replaceSingleton(df, defPlays[next], defDiscards, defDiscardOwners);
    const attReinfId = attReinfIds[next];
    const defReinfId = defReinfIds[next];
    const attReinfCard = attReinfId ? combatCardById(attReinfId) : undefined;
    const defReinfCard = defReinfId ? combatCardById(defReinfId) : undefined;
    // Check eligibility (p.29 sidebar): an ineligible reinforcement card is discarded without effect.
    const attReinforce0 = attReinfCard && reinforcementEligible(attReinfCard, sk.att, sk.attSupport.filter((o) => !attDestroyed.has(o)), sk.def, sk.defSupport.filter((o) => !defDestroyed.has(o)), seat) ? attReinfCard : undefined;
    const defReinforce0 = defReinfCard && reinforcementEligible(defReinfCard, sk.def, sk.defSupport.filter((o) => !defDestroyed.has(o)), sk.att, sk.attSupport.filter((o) => !attDestroyed.has(o)), defenderId) ? defReinfCard : undefined;
    if (attReinfCard && !attReinforce0) log(s, { seat, msg: `reinforcement card not eligible in skirmish #${next + 1} — discarded without effect` });
    if (defReinfCard && !defReinforce0) log(s, { seat: defenderId, msg: `reinforcement card not eligible in skirmish #${next + 1} — discarded without effect` });
    // EMP Shockwave (Science Vessel, Reinforcement): "Cancel reinforcement" — the opposing
    // Reinforcement card is still played/discarded (consumed), but its effect is voided entirely.
    let attReinforce = defReinforce0?.nullifyOpponentReinforcement ? undefined : attReinforce0;
    let defReinforce = attReinforce0?.nullifyOpponentReinforcement ? undefined : defReinforce0;
    // Hallucination (High Templar, Reinforcement): "Cancel opponent's standard Combat card; he
    // must play a new one (from his choice of his hand or directly from his deck)"
    // (StarCraft_rules.pdf.txt "Cancel" keyword example, p.38). The attacker's Cancel ability
    // always resolves before the defender's.
    if (attReinforce?.cancelOpponentMajorCard && defPlay) {
      log(s, { seat, msg: `Hallucination cancels ${defenderId}'s standard Combat card in this skirmish` });
      defDiscards.push(defPlay.id); defDiscardOwners.push(defPlay.deckOwner ?? df);
      defPlay = replaceSingleton(df, yield* pickCard(df, next, sk.def), defDiscards, defDiscardOwners);
    }
    if (defReinforce?.cancelOpponentMajorCard && attPlay) {
      log(s, { seat: defenderId, msg: `Hallucination cancels ${seat}'s standard Combat card in this skirmish` });
      attDiscards.push(attPlay.id); attDiscardOwners.push(attPlay.deckOwner ?? af);
      attPlay = replaceSingleton(af, yield* pickCard(af, next, sk.att), attDiscards, attDiscardOwners);
    }
    // Feedback (Dark Archon, BW): "your opponent must destroy 1 of his own assist (support) units
    // in the skirmish (opponent chooses). His Reinforcement card is then canceled if he no longer
    // has any matching units." Heroes are immune (sc_bw_rules.pdf.txt "Heroes").
    const stillMatches = (c: CombatCardDef, front: Occ, support: Occ[], destroyedSet: Set<Occ>) =>
      cardMatchesOccupant(c, front) || (!!c.specialtySupport && support.some((o) => !destroyedSet.has(o) && cardMatchesOccupant(c, o)));
    if (attReinforce?.feedback) {
      const v = yield* chooseLoss(defenderId, 'Feedback', sk.defSupport.filter((o) => isAssist(o) && !o.isHero && !defDestroyed.has(o)));
      if (v) { defDestroyed.add(v); log(s, { seat: defenderId, msg: `Feedback: ${defenderId} destroys his ${v.unitType}` }); }
      if (defReinforce && !stillMatches(defReinforce, sk.def, sk.defSupport, defDestroyed)) { defReinforce = undefined; log(s, { seat: defenderId, msg: 'Feedback cancels his Reinforcement card' }); }
    }
    if (defReinforce?.feedback) {
      const v = yield* chooseLoss(seat, 'Feedback', sk.attSupport.filter((o) => isAssist(o) && !o.isHero && !attDestroyed.has(o)));
      if (v) { attDestroyed.add(v); log(s, { seat, msg: `Feedback: ${seat} destroys his ${v.unitType}` }); }
      if (attReinforce && !stillMatches(attReinforce, sk.att, sk.attSupport, attDestroyed)) { attReinforce = undefined; log(s, { seat, msg: 'Feedback cancels his Reinforcement card' }); }
    }
    skView.attCards = { cardId: attPlay?.id, fromDeck: !!attPlay?.fromDeck, reinforcementId: attReinfId, revealed: true, discarded: attDiscards.length ? [...attDiscards] : undefined };
    skView.defCards = { cardId: defPlay?.id, fromDeck: !!defPlay?.fromDeck, reinforcementId: defReinfId, revealed: true, discarded: defDiscards.length ? [...defDiscards] : undefined };
    // B) Major or minor values: "If one of the unit icons on the Combat card matches his
    // front-line unit, the player uses the card's major attack and health values ... If no icons
    // on the card match ... he uses the card's minor attack and health values" (p.30), and the
    // card's special ability is only usable when an icon matches (p.28, "Special Ability").
    const attFace = attPlay ? cardFace(attPlay.card, sk.att, sk.def.unitType) : undefined;
    const defFace = defPlay ? cardFace(defPlay.card, sk.def, sk.att.unitType) : undefined;
    const attCard = attPlay && attFace?.abilityActive ? attPlay.card : undefined;
    const defCard = defPlay && defFace?.abilityActive ? defPlay.card : undefined;
    const attGrant = cloakGrant(af, sk.attSupport, attFace, attReinforce);
    const defGrant = cloakGrant(df, sk.defSupport, defFace, defReinforce);
    const attExtraDet = extraDetector(af, sk.att, sk.attSupport);
    const defExtraDet = extraDetector(df, sk.def, sk.defSupport);
    // Attack capabilities (StarCraft_rules.pdf.txt p.33): a unit can target ground and/or flying
    // units per its Faction Sheet; "lose attack capability" Reinforcements (Lockdown, Dark Swarm,
    // Disruptive Web) remove capabilities for this skirmish.
    const lossesOn = (mine: CombatCardDef | undefined, theirs: CombatCardDef | undefined): LoseAttack[] =>
      [theirs?.loseAttack, mine?.loseAttack?.who === 'both' ? mine.loseAttack : undefined].filter((x): x is LoseAttack => !!x);
    const attLosses = lossesOn(attReinforce, defReinforce);
    const defLosses = lossesOn(defReinforce, attReinforce);
    const affectedBy = (la: LoseAttack, u: Occ) => (!la.units || la.units.includes(u.unitType as UnitType))
      && (!la.except || !la.except.includes(u.unitType as UnitType))
      && (!la.movement || CATALOG.units[u.unitType]?.movement === la.movement);
    const canTargetSk = (u: Occ, opp: Occ, losses: LoseAttack[]) => canTarget(u, opp)
      && !losses.some((la) => affectedBy(la, u) && (la.capability === 'both' || la.capability === CATALOG.units[opp.unitType]?.movement));
    // EMP Shockwave: "+3 vs Archon or +1 vs Protoss" — first-matching-entry-wins conditional
    // attack bonus keyed to the OPPOSING front-line unit.
    const conditionalBonus = (bonuses: { unitType?: import('./types').UnitType; race?: import('./types').Race; bonus: number }[] | undefined, opponentUnitType: string) => {
      const opp = CATALOG.units[opponentUnitType];
      for (const b of bonuses ?? []) {
        if (b.unitType && b.unitType === opponentUnitType) return b.bonus;
        if (b.race && opp?.race === b.race) return b.bonus;
      }
      return 0;
    };
    // "a supporting unit adds its support value ... only if [it] is capable of targeting the
    // opposing player's front-line unit" (p.33). Ensnare zeroes the opposing support values.
    const supportSum = (support: Occ[], destroyedSet: Set<Occ>, oppFront: Occ, losses: LoseAttack[], nullified?: boolean) => nullified ? 0
      : support.filter((o) => !destroyedSet.has(o) && canTargetSk(o, oppFront, losses)).reduce((n, o) => n + (CATALOG.units[o.unitType]?.support ?? 0), 0);
    // Air Support module, "Anti-aircraft Defenses" (p.40): +1 attack in each skirmish of a battle
    // in an area containing one of the player's bases where the opposing front-line unit is
    // flying. Negated this skirmish by the opponent's Disruptive Web.
    const antiAir = (f: FactionState, oppFront: Occ, oppReinforce?: CombatCardDef) =>
      target.base === f.id && hasAirSupport(f) && CATALOG.units[oppFront.unitType]?.movement === 'flying' && !oppReinforce?.loseAttack?.airSupport ? 1 : 0;
    // Defense Matrix (Terran, play area): "+1 health in each skirmish where you have a Science
    // Vessel supporting."
    const defenseMatrix = (f: FactionState, support: Occ[], destroyedSet: Set<Occ>) =>
      hasTech(f, 'Defense Matrix') && support.some((o) => o.unitType === 'science-vessel' && !destroyedSet.has(o)) ? 1 : 0;
    let attAtk = (attFace?.attack ?? 1) + supportSum(sk.attSupport, attDestroyed, sk.def, attLosses, defReinforce?.nullifyOpponentSupport) + (attReinforce?.attackBonus ?? 0) + conditionalBonus(attReinforce?.conditionalAttackBonus, sk.def.unitType) + attFlawlessAtk + (specialMobilize ? 1 : 0) + (attJimRaynorPresent ? 1 : 0) + heroFront(sk.att).attack + antiAir(af, sk.def, defReinforce);
    const attHpBase = (attFace?.health ?? 1) + heroFront(sk.att).health + (attReinforce?.healthBonus ?? 0) + attFlawlessHp + defenseMatrix(af, sk.attSupport, attDestroyed);
    let defAtk = (defFace?.attack ?? 1) + supportSum(sk.defSupport, defDestroyed, sk.att, defLosses, attReinforce?.nullifyOpponentSupport) + (defReinforce?.attackBonus ?? 0) + conditionalBonus(defReinforce?.conditionalAttackBonus, sk.att.unitType) + defFlawlessAtk + (defJimRaynorPresent ? 1 : 0) + heroFront(sk.def).attack + antiAir(df, sk.att, attReinforce);
    // The guard token gives no bonus in a skirmish where a Bunker card provides health (p.29).
    const defGuard = defReinforce && techOfCopy(defReinforce.id)?.name === 'Bunker' ? 0 : guardBonus;
    const defHpBase = (defFace?.health ?? 1) + heroFront(sk.def).health + (defReinforce?.healthBonus ?? 0) + defGuard + defFlawlessHp + defenseMatrix(df, sk.defSupport, defDestroyed);
    // Optic Flare ("reduce his final attack value to 0") / Stasis Field ("both players have a
    // final attack of 0").
    if (attReinforce?.nullifyAttack === 'both') attAtk = 0;
    if (defReinforce?.nullifyAttack === 'both') defAtk = 0;
    if (attReinforce?.nullifyAttack === 'opponent' || attReinforce?.nullifyAttack === 'both') defAtk = 0;
    if (defReinforce?.nullifyAttack === 'opponent' || defReinforce?.nullifyAttack === 'both') attAtk = 0;
    // Which opposing units a side's front-line unit may destroy (p.33): the opposing front-line
    // unit if targetable, otherwise a targetable supporting unit (its controller chooses).
    const targetablePool = (front: Occ, losses: LoseAttack[], oppFront: Occ, oppSupport: Occ[], oppDestroyed: Set<Occ>) =>
      canTargetSk(front, oppFront, losses) ? [oppFront] : oppSupport.filter((o) => !oppDestroyed.has(o) && canTargetSk(front, o, losses));
    // Metabolic Boost (Zerg, play area), attacker only. BW: "gain +2 health if your front-line
    // Zergling has sufficient strength to destroy an opposing ground unit"; core: "... when you
    // destroy an enemy unit in this skirmish and your front-line unit is a Zergling".
    const metabolic = techInPlayNamed(af.technologyInPlay, 'Metabolic Boost');
    const attPool0 = targetablePool(sk.att, attLosses, sk.def, sk.defSupport, defDestroyed);
    const metabolicOk = !!metabolic && sk.att.unitType === 'zergling' && attAtk >= defHpBase && attPool0.length > 0
      && (metabolic.id.endsWith('-core') || attPool0.some((o) => CATALOG.units[o.unitType]?.movement === 'ground'));
    const attHp = attHpBase + (metabolicOk ? 2 : 0);
    const defHp = defHpBase;
    const defDestroyedBefore = defDestroyed.size;
    const attDestroyedBefore = attDestroyed.size;
    let defCloakWithdrew = false;
    let attCloakWithdrew = false;
    const withdrawing: { u: Occ; isAtt: boolean }[] = [];
    let attSacrificed = 0;
    let defSacrificed = 0;
    let attFrontDestroyed = false;
    let defFrontDestroyed = false;
    // Destroy units (p.30/33): a front-line unit with sufficient strength destroys the opposing
    // front-line unit if it can target it; otherwise a supporting unit it can target, chosen by
    // that unit's owner. If it can target no unit, no unit is destroyed.
    const defPool = targetablePool(sk.att, attLosses, sk.def, sk.defSupport, defDestroyed);
    if (attAtk >= defHp && defPool.length > 0) {
      const victim = defPool.length === 1 ? defPool[0]! : yield* chooseLoss(defenderId, 'Destroyed in skirmish (supporting unit)', defPool);
      if (victim) {
        if (victim === sk.def) defFrontDestroyed = true;
        // A cloaked unit withdraws instead of being destroyed unless the opponent has a detector
        // in the skirmish; splash still triggers (p.38).
        if (!(isCloaked(victim, sk.def, defCard, defReinforce, defGrant) && !skirmishHasDetector(sk.att, sk.attSupport, attCard, attReinforce, attExtraDet))) defDestroyed.add(victim); else { defCloakWithdrew = true; withdrawing.push({ u: victim, isAtt: false }); }
      }
    }
    const attTargets = targetablePool(sk.def, defLosses, sk.att, sk.attSupport, attDestroyed);
    if (defAtk >= attHp && attTargets.length > 0) {
      const victim = attTargets.length === 1 ? attTargets[0]! : yield* chooseLoss(seat, 'Destroyed in skirmish (supporting unit)', attTargets);
      if (victim) {
        if (victim === sk.att) attFrontDestroyed = true;
        if (!(isCloaked(victim, sk.att, attCard, attReinforce, attGrant) && !skirmishHasDetector(sk.def, sk.defSupport, defCard, defReinforce, defExtraDet))) attDestroyed.add(victim); else { attCloakWithdrew = true; withdrawing.push({ u: victim, isAtt: true }); }
      }
    }    // Sacrifice (BW, sc_bw_rules.pdf.txt "New Keywords" p.6): a front-line unit with this
    // (intrinsic, Faction Sheet) ability is automatically destroyed regardless of comparative
    // strength — unless it's unable to attack the opposing front-line unit at all.
    // Sacrifice is a Brood War Faction Sheet keyword; in the core game the Scourge's self-destruction
    // comes from its Combat cards instead (scourgeStrike below, FAQ v1.1 "only if not playing BW").
    // "Sarah Kerrigan" (Leadership hero): "does not have the Sacrifice ability".
    const sacrificeKw = (u: Occ) => s.mode === 'base+bw' && (CATALOG.units[u.unitType]?.keywords?.includes('sacrifice') ?? false)
      && heroCardOf(s, u)?.effect !== 'sarah-kerrigan';
    // BW FAQ "Sacrifice Ability": also ignored if the opposing unit has cloaking and no friendly detector is present.
    const defSacBlockedByCloak = isCloaked(sk.att, sk.att, attCard, attReinforce, attGrant)
      && !skirmishHasDetector(sk.def, sk.defSupport, defCard, defReinforce, defExtraDet);
    const attSacBlockedByCloak = isCloaked(sk.def, sk.def, defCard, defReinforce, defGrant)
      && !skirmishHasDetector(sk.att, sk.attSupport, attCard, attReinforce, attExtraDet);
    if (!defFrontDestroyed && sacrificeKw(sk.def) && canTargetSk(sk.def, sk.att, defLosses) && !defSacBlockedByCloak) {
      defDestroyed.add(sk.def); defFrontDestroyed = true; defSacrificed += 1;
    }
    if (!attFrontDestroyed && sacrificeKw(sk.att) && canTargetSk(sk.att, sk.def, attLosses) && !attSacBlockedByCloak) {
      attDestroyed.add(sk.att); attFrontDestroyed = true; attSacrificed += 1;
    }
    // Core Scourge Combat cards (Zerg 10-12/18, FAQ v1.1 errata): at the end of the Destroy Units
    // step a surviving front-line Scourge destroys itself and, if the opposing front-line unit is
    // flying, that unit too (a cloaked one withdraws per FAQ unless a detector is present). Neither
    // destruction triggers Splash Damage, so both count as "sacrificed" for the splash trigger.
    const scourgeStrike = (
      mine: Occ, theirs: Occ, myDestroyed: Set<Occ>, theirDestroyed: Set<Occ>,
      mineFrontDead: boolean, theirFrontDead: boolean, theirCloaked: boolean, myDetector: boolean,
    ): { mine: boolean; theirs: boolean; withdraw?: boolean } => {
      if (mineFrontDead) return { mine: false, theirs: false };
      myDestroyed.add(mine);
      if (theirFrontDead || CATALOG.units[theirs.unitType]?.movement !== 'flying') return { mine: true, theirs: false };
      if (theirCloaked && !myDetector) return { mine: true, theirs: false, withdraw: true };
      theirDestroyed.add(theirs);
      return { mine: true, theirs: true };
    };
    if (attFace?.scourgeStrike) {
      const r = scourgeStrike(sk.att, sk.def, attDestroyed, defDestroyed, attFrontDestroyed, defFrontDestroyed,
        isCloaked(sk.def, sk.def, defCard, defReinforce, defGrant),
        skirmishHasDetector(sk.att, sk.attSupport, attCard, attReinforce, attExtraDet));
      if (r.mine) { attFrontDestroyed = true; attSacrificed += 1; }
      if (r.theirs) { defFrontDestroyed = true; defSacrificed += 1; }
      if (r.withdraw) { defCloakWithdrew = true; withdrawing.push({ u: sk.def, isAtt: false }); }
      if (r.mine) log(s, { seat, msg: `Scourge card: the front-line Scourge destroys itself${r.theirs ? ' and the flying enemy front-line unit' : ''}` });
    }
    if (defFace?.scourgeStrike) {
      const r = scourgeStrike(sk.def, sk.att, defDestroyed, attDestroyed, defFrontDestroyed, attFrontDestroyed,
        isCloaked(sk.att, sk.att, attCard, attReinforce, attGrant),
        skirmishHasDetector(sk.def, sk.defSupport, defCard, defReinforce, defExtraDet));
      if (r.mine) { defFrontDestroyed = true; defSacrificed += 1; }
      if (r.theirs) { attFrontDestroyed = true; attSacrificed += 1; }
      if (r.withdraw) { attCloakWithdrew = true; withdrawing.push({ u: sk.att, isAtt: true }); }
      if (r.mine) log(s, { seat: defenderId, msg: `Scourge card: the front-line Scourge destroys itself${r.theirs ? ' and the flying enemy front-line unit' : ''}` });
    }
    // Spawn Brooding (Queen): "At the end of the Destroy Units step, your opponent must choose and
    // destroy one of his Marine, Firebat, Ghost, Vulture, Goliath, Siege Tank, Zealot, Dragoon,
    // High Templar or Zerg ground units in this skirmish." Heroes are immune.
    const broodPool = (card: CombatCardDef | undefined, front: Occ, support: Occ[], destroyedSet: Set<Occ>) => {
      const ok = card?.forceDestroyTargets;
      return ok ? [front, ...support].filter((o) => !o.isHero && !destroyedSet.has(o) && ok.includes(o.unitType as UnitType)) : [];
    };
    if (attReinforce?.forceDestroyTargets) {
      const v = yield* chooseLoss(defenderId, 'Spawn Brooding', broodPool(attReinforce, sk.def, sk.defSupport, defDestroyed));
      if (v) { defDestroyed.add(v); if (v === sk.def) defFrontDestroyed = true; log(s, { seat: defenderId, msg: `Spawn Brooding: ${defenderId} destroys his ${v.unitType}` }); }
    }
    if (defReinforce?.forceDestroyTargets) {
      const v = yield* chooseLoss(seat, 'Spawn Brooding', broodPool(defReinforce, sk.att, sk.attSupport, attDestroyed));
      if (v) { attDestroyed.add(v); if (v === sk.att) attFrontDestroyed = true; log(s, { seat, msg: `Spawn Brooding: ${seat} destroys his ${v.unitType}` }); }
    }    // Collateral Damage: only the front-line unit that actually bears the ability (i.e. whose
    // played card matched it, granting the major stat line) and survived its own skirmish may
    // trigger it — an opponent-facing (`vs.`) minor-value card never carries the printed ability.
    // "Scorched Earth Policy" (Leadership, Mengsk Stage III): "When you have a front-line
    // Battlecruiser in a skirmish, gain Collateral Damage."
    const scorched = (u: Occ, owner: FactionId) => u.unitType === 'battlecruiser' && hasLeadershipEffect(s, owner, 'scorched-earth-policy');
    if ((attFace?.collateralDamage || attReinforce?.keywords?.includes('collateral-damage') || CATALOG.units[sk.att.unitType]?.keywords?.includes('collateral-damage') || scorched(sk.att, seat)) && !attFrontDestroyed) yield* destroyEnemyStructure(seat, defenderId);
    if ((defFace?.collateralDamage || defReinforce?.keywords?.includes('collateral-damage') || CATALOG.units[sk.def.unitType]?.keywords?.includes('collateral-damage') || scorched(sk.def, defenderId)) && !defFrontDestroyed) yield* destroyEnemyStructure(defenderId, seat);
    // Heroic Strategy (play-area Strategy Event card): "Gain Collateral Damage in skirmishes
    // where you exceed your opponent's health by 3 or more, or you have a front-line hero unit."
    // Granted per-skirmish regardless of which card was played (unlike the printed keyword,
    // which requires the specific played card to carry it); still gated on the front-line unit
    // having survived its own skirmish, matching the printed keyword's own precedent above.
    if (af.eventCardsInPlay.includes('event-heroic-strategy') && !attFrontDestroyed
      && (attAtk - defHp >= 3 || sk.att.isHero)) yield* destroyEnemyStructure(seat, defenderId);
    if (df.eventCardsInPlay.includes('event-heroic-strategy') && !defFrontDestroyed
      && (defAtk - attHp >= 3 || sk.def.isHero)) yield* destroyEnemyStructure(defenderId, seat);
    // Triggering splash damage (p.38): "if an opposing unit is destroyed during a skirmish's
    // resolution, each friendly card with the splash damage keyword is triggered" — including a
    // cloaked unit that withdraws. A Sacrifice self-destruction is not destroyed BY the opponent.
    const attKilled = defDestroyed.size - defDestroyedBefore - defSacrificed > 0 || defCloakWithdrew;
    const defKilled = attDestroyed.size - attDestroyedBefore - attSacrificed > 0 || attCloakWithdrew;
    // Spider Mines: "if your opponent has no Detector in this skirmish". Plague: "This card's
    // splash damage triggers whether or not you destroy a unit in this skirmish."
    const attOppDetects = skirmishHasDetector(sk.def, sk.defSupport, defCard, defReinforce, defExtraDet);
    const defOppDetects = skirmishHasDetector(sk.att, sk.attSupport, attCard, attReinforce, attExtraDet);
    const faceSplash = (face: typeof attFace, oppDetects: boolean) => face?.splash && !(face.splashUnlessOpponentDetector && oppDetects) ? [face.splash] : [];
    const reinfSplash = (c: CombatCardDef | undefined, killed: boolean) => { const h = c && splashOf(c); return h && (killed || c.splashAlwaysTriggers) ? [h] : []; };
    if (attKilled) attSplashHits.push(...faceSplash(attFace, attOppDetects));
    if (defKilled) defSplashHits.push(...faceSplash(defFace, defOppDetects));
    attSplashHits.push(...reinfSplash(attReinforce, attKilled));
    defSplashHits.push(...reinfSplash(defReinforce, defKilled));
    // Nuke (Ghost): "if your front-line unit survives, your opponent destroys 2 additional units
    // at the end of the Splash Damage step."
    if (attFace?.nuke && !attFrontDestroyed) attNukes.push(attFace.nuke);
    if (defFace?.nuke && !defFrontDestroyed) defNukes.push(defFace.nuke);
    // Mind Control (Dark Archon, BW): "Mind Control your opponent's front-line unit." Resolved at
    // the end of the Destroy Units step (sc_bw_rules example); heroes are immune; a Protoss
    // faction may control at most 2 units (sc_bw_rules "Mind Control").
    const controlledBy = (who: FactionId) => Object.values(s.planets).flatMap((pl) => areasOf(pl)).flatMap((a) => a.occupants)
      .concat(movers).filter((o) => o.faction === who && o.mindControlledFrom).length;
    if (attReinforce?.mindControl && !defFrontDestroyed && !sk.def.isHero && controlledBy(seat) < 2) {
      const u = sk.def;
      target.occupants = target.occupants.filter((o) => o !== u); defenders = defenders.filter((o) => o !== u);
      u.mindControlledFrom = defenderId; u.faction = seat; movers.push(u); source.occupants.push(u);
      log(s, { seat, msg: `Mind Control: ${seat} takes control of ${defenderId}'s ${u.unitType}` });
    } else if (defReinforce?.mindControl && !attFrontDestroyed && !sk.att.isHero && controlledBy(defenderId) < 2) {
      const u = sk.att;
      movers.splice(movers.indexOf(u), 1); leaveSources((o) => o === u);
      u.mindControlledFrom = seat; u.faction = defenderId; defenders.push(u); target.occupants.push(u);
      log(s, { seat: defenderId, msg: `Mind Control: ${defenderId} takes control of ${seat}'s ${u.unitType}` });
    }
    skView.result = {
      attAttack: attAtk, attHealth: attHp, defAttack: defAtk, defHealth: defHp,
      attMajor: !!attFace?.major, defMajor: !!defFace?.major,
      attFrontDestroyed, defFrontDestroyed,
    };
    // Destroy units and discard cards (p.30): every revealed card goes to its owner's discard pile
    // (triggered splash cards are set aside until "Resolve Splash Damage" — same final pile).
    for (let k = 0; k < attDiscards.length; k++) yield* discardPlayedCard(attDiscardOwners[k]!, attDiscards[k]!);
    for (let k = 0; k < defDiscards.length; k++) yield* discardPlayedCard(defDiscardOwners[k]!, defDiscards[k]!);
    if (attPlay) yield* discardPlayedCard(attPlay.deckOwner ?? af, attPlay.id);
    if (defPlay) yield* discardPlayedCard(defPlay.deckOwner ?? df, defPlay.id);
    if (attReinfId) yield* discardPlayedCard(af, attReinfId);
    if (defReinfId) yield* discardPlayedCard(df, defReinfId);
    // Cloaking (p.38): "at the end of the 'Destroy Units and Discard Cards' step of skirmish
    // resolution, the unit withdraws. This means that the controlling player may immediately
    // remove the unit from the battle and move it to a friendly or empty area on the active
    // planet. If no such area exists, or if he places the unit in an area such that it exceeds the
    // area's unit limits, it is destroyed." A withdrawn unit is out of the battle (no splash).
    for (const w of withdrawing) {
      const owner = w.u.faction;
      // The attacker's movers are in the contested area (they only stay physically in their source
      // areas in this data model), so they are hidden while friendly/empty areas are computed.
      const hidden = new Map<AreaState, Occ[]>();
      for (const a of Object.values(s.planets[activePlanetId]!.areas)) if (a !== target && a.occupants.some((o) => movers.includes(o))) { hidden.set(a, a.occupants); a.occupants = a.occupants.filter((o) => !movers.includes(o)); }
      const dests = legalRetreatDestinations(s, owner, activePlanetId, target.id).filter((c) => c.planetId === activePlanetId);
      for (const [a, occ] of hidden) a.occupants = occ;
      const used = (a: AreaState) => a.occupants.filter((o) => !movers.includes(o)).length;
      const areaOf = (c: RetreatCandidate) => s.planets[c.planetId]!.areas[c.areaId]!;
      const fb = dests.find((c) => used(areaOf(c)) < areaOf(c).unitLimit)?.areaId ?? 'destroy';
      const pick = yield* askAbility(owner, 'cloak-withdraw', `Cloaking: withdraw your ${w.u.unitType} to which friendly or empty area of ${activePlanetId}?`,
        [...dests.map((c) => ({ id: c.areaId, label: `${c.areaId} (${used(areaOf(c))}/${areaOf(c).unitLimit} units)` })), { id: 'destroy', label: 'Do not withdraw (the unit is destroyed)' }], () => fb);
      const dest = dests.find((c) => c.areaId === pick);
      const area = dest && areaOf(dest);
      if (area && used(area) < area.unitLimit) {
        if (w.isAtt) { movers.splice(movers.indexOf(w.u), 1); leaveSources((o) => o === w.u); }
        else { defenders = defenders.filter((o) => o !== w.u); target.occupants = target.occupants.filter((o) => o !== w.u); }
        area.occupants.push(w.u);
        log(s, { seat: owner, msg: `Cloaking: ${owner}'s ${w.u.unitType} withdraws to ${area.id}` });
      } else {
        (w.isAtt ? attDestroyed : defDestroyed).add(w.u);
        log(s, { seat: owner, msg: `Cloaking: ${owner}'s ${w.u.unitType} could not withdraw and is destroyed` });
      }
    }
  }

  // "Resolve Splash Damage" (p.39): for each triggered splash card, the OPPONENT chooses and
  // destroys one of his own surviving units of the affected type; the attacker's units are
  // chosen/destroyed first, then the defender's. "Players must always destroy as many units as
  // possible": ground-only and flying-only cards are applied before ground/flying cards.
  function* resolveSplash(hits: SplashHit[], victimPool: Occ[], destroyedSet: Set<Occ>, victimSeat: FactionId): Generator<PendingChoice, void, unknown> {
    const eligible = (o: Occ, hit: SplashHit) => {
      // sc_bw_rules "Splash Damage Immunity": heroes are never destroyed by splash damage; with no
      // other eligible unit the splash damage is ignored.
      if (destroyedSet.has(o) || o.isHero) return false;
      if (hit.targets && hit.targets.length > 0 && !hit.targets.includes(o.unitType)) return false;
      const mv = CATALOG.units[o.unitType]?.movement;
      if (hit.kind === 'ground') return mv === 'ground';
      if (hit.kind === 'flying') return mv === 'flying';
      return mv === 'ground' || mv === 'flying';
    };
    const ordered = [...hits].sort((x, y) => Number(y.kind !== 'ground/flying') - Number(x.kind !== 'ground/flying'));
    for (let h = 0; h < ordered.length; h++) {
      const hit = ordered[h]!;
      const pool = victimPool.filter((o) => eligible(o, hit));
      if (pool.length === 0) continue;
      // Specific (ground-only/flying-only) cards were sorted first, so a ground/flying card can
      // never take a unit a still-pending specific card needs. Options: unit type, hero marked "*".
      const optionOf = (o: Occ) => o.isHero ? `${o.unitType}*` : o.unitType;
      const types = [...new Set(pool.map(optionOf))];
      const decide = decisions?.splashVictim?.[victimSeat];
      const pickedType = types.length === 1 ? types[0]! : yield* choose<string>(
        isInteractive(victimSeat), decide && (() => decide(victimSeat, hit, types)),
        { kind: 'splashVictim', seat: victimSeat, hit, unitTypes: types, battle: battleSnapshot(s) },
        () => cheapestUnitType(types),
      );
      const victim = pool.find((o) => optionOf(o) === pickedType) ?? pool[0]!;
      destroyedSet.add(victim);
      log(s, { seat: victimSeat, msg: `splash damage destroys ${victimSeat}'s ${victim.unitType}` });
    }
  }
  yield* resolveSplash(defSplashHits, movers, attDestroyed, seat);
  yield* resolveSplash(attSplashHits, defenders, defDestroyed, defenderId);
  // Nuke: after splash damage the opponent chooses and destroys his additional units.
  for (const [n, victimSeat, pool, destroyedSet] of [
    [attNukes.reduce((x, y) => x + y, 0), defenderId, defenders, defDestroyed],
    [defNukes.reduce((x, y) => x + y, 0), seat, movers, attDestroyed],
  ] as const) {
    for (let k = 0; k < n; k++) {
      // Heroes are immune to Technology card abilities that destroy units (sc_bw_rules "Hero Tokens").
      const v = yield* chooseLoss(victimSeat, 'Nuke', pool.filter((o) => !o.isHero && !destroyedSet.has(o)));
      if (!v) break;
      destroyedSet.add(v);
      log(s, { seat: victimSeat, msg: `Nuke destroys ${victimSeat}'s ${v.unitType}` });
    }
  }
  // "Gantrithor" (Leadership hero): "When this hero is destroyed, you may destroy 1 enemy unit,
  // base, or installation on the same planet."
  for (const [units, destroyedSet, owner] of [[movers, attDestroyed, seat], [defenders, defDestroyed, defenderId]] as const) {
    if (!units.some((o) => destroyedSet.has(o) && heroCardOf(s, o)?.effect === 'gantrithor')) continue;
    yield* gantrithorStrike(s, owner, activePlanetId, makeAsk(decisions, isInteractive), {
      dying: (o) => attDestroyed.has(o) || defDestroyed.has(o), attackers: movers,
      kill: (o) => { if (movers.includes(o)) attDestroyed.add(o); else if (defenders.includes(o)) defDestroyed.add(o); },
    });
  }

  const attSurvivors = movers.filter((o) => !attDestroyed.has(o));
  const defRemaining = defenders.filter((o) => !defDestroyed.has(o));
  // End of battle (StarCraft_rules.pdf.txt p.31-32): the attacker wins only with surviving units
  // and either no defending units left or "all the remaining defending units are 'Assist'
  // units"; if every unit on both sides died, "the defender successfully ... defended".
  const attackerWins = attSurvivors.length > 0 && defRemaining.every(isAssist);
  if (s.battle) {
    s.battle.stage = 'done';
    s.battle.outcome = attackerWins ? 'attacker-wins' : 'defender-holds';
    s.lastBattle = s.battle;
    s.battle = undefined;
  }
  leaveSources((o) => movers.includes(o));
  target.occupants = target.occupants.filter((o) => o.faction === seat || (o.faction === defenderId && !defDestroyed.has(o)));

  // Infest Command Center (Zerg, BW, play area): "At the end of a battle, if you have a Queen
  // present, you may destroy 1 Terran base in the area and replace it with one of your Infested
  // Command Centers."
  if (hasTech(af, 'Infest Command Center') && df.race === 'terran' && target.base === defenderId && attSurvivors.some((o) => o.unitType === 'queen')) {
    const a = yield* askAbility(seat, 'infest-command-center', `Infest Command Center: replace ${defenderId}'s base in ${target.id} with an Infested Command Center?`,
      [{ id: 'use', label: 'Infest the Command Center' }, { id: 'skip', label: 'Do not' }], () => 'use');
    if (a === 'use') {
      target.base = undefined;
      target.installation = { faction: seat, kind: 'infested-command-center' };
      log(s, { seat, msg: `Infest Command Center: ${defenderId}'s base in ${target.id} becomes an Infested Command Center` });
    }
  }

  if (attackerWins) {
    // Remaining defending Assist units retreat first; the attacker's units over the unit limit
    // retreat after them (scbw_faq.pdf.txt "Retreating").
    if (defRemaining.length > 0) {
      target.occupants = target.occupants.filter((o) => !defRemaining.includes(o));
      yield* performRetreat(s, defenderId, activePlanetId, target.id, '', defRemaining, decisions?.retreatTarget?.[defenderId], isInteractive, makeAsk(decisions, isInteractive));
      log(s, { seat: defenderId, msg: `only assist units remain: they retreat from ${target.id}` });
    }
    const room = Math.max(0, target.unitLimit - target.occupants.length);
    target.occupants.push(...attSurvivors.slice(0, room));
    yield* performRetreat(s, seat, activePlanetId, target.id, source.id, attSurvivors.slice(room), decisions?.retreatTarget?.[seat], isInteractive, makeAsk(decisions, isInteractive));
    // An enemy base or installation in the area is NOT removed here: it is destroyed in step 1
    // of the Regrouping Phase only if enemy units are still in its area then
    // (StarCraft_rules.pdf.txt p.14; sc_bw_rules.pdf.txt "Installations are destroyed in the
    // same manner as bases").
    if (target.guard && target.guard !== seat) target.guard = undefined; // former owner lost control
    log(s, { seat, msg: `attack wins in ${target.id} (${attDestroyed.size} attacker, ${defDestroyed.size} defender losses)` });
  } else if (attSurvivors.length === 0) {
    log(s, { seat, msg: `attack fails in ${target.id}: no attacking unit survived (${attDestroyed.size} attacker, ${defDestroyed.size} defender losses)` });
  } else {
    // Defender still holds the area; surviving attackers retreat (rulebook default: to the
    // mobilizing area) via ExecutionDecisions::retreatTarget.
    yield* performRetreat(s, seat, activePlanetId, target.id, source.id, attSurvivors, decisions?.retreatTarget?.[seat], isInteractive, makeAsk(decisions, isInteractive));
    log(s, { seat, msg: `attack repelled in ${target.id} (${attDestroyed.size} attacker, ${defDestroyed.size} defender losses)` });
  }
}

// Faithful Research order sequence (StarCraft_rules.pdf.txt p.23-24): draw an Event card
// (required, unread until Regrouping Phase step 8), draw three Combat cards (optional — the
// player's 'research-combat-draw' choice, default yes), purchase one technology (optional), then
// shuffle the Combat deck — but only if the purchased technology was added to it.
// Special Research order (StarCraft_rules.pdf.txt p.36): after the standard capabilities the
// player chooses ('special-research') 1 additional Event card OR, if a new Combat-deck technology
// was purchased, one of its cards to hand instead of shuffling it into the Combat deck.
function* resolveResearch(
  s: GameState, seat: FactionId, planetId: string,
  chooseResearch: ((seat: FactionId, planetId: string, candidates: TechResearchCandidate[]) => string | undefined) | undefined,
  special: boolean, interactive: boolean, ask: Ask,
): Generator<PendingChoice, void, unknown> {
  if (!factionHasBase(s, seat, planetId)) {
    log(s, { seat, msg: `research on ${planetId} has no effect (no base on the planet)` });
    return;
  }
  const f = s.factions[seat]!;
  const drawnEvent = s.eventDraw.shift();
  if (drawnEvent) f.eventCardsHeld.push(drawnEvent);
  const drawCombat = yield* ask(seat, 'research-combat-draw', 'Research: draw three Combat cards?',
    [{ id: 'draw', label: 'Draw 3 Combat cards' }, { id: 'skip', label: 'Do not draw' }], 'draw');
  if (drawCombat !== 'skip') drawCombatCards(s, seat, 3);

  // Which Technology to buy is a real player decision (p.24) — not a rule. `candidates` lists
  // every affordable option; absent a human answer (AI/headless/no-hook seats) the engine falls
  // back to the documented greedy-cheapest default, preserving prior behavior bit-for-bit.
  const candidates = affordableTechnologyCandidates(s, seat);
  let boughtId: string | undefined;
  if (candidates.length > 0) {
    const cheapestDefault = candidates[0]!.id; // sorted cheapest-first
    const picked = yield* choose(
      interactive, chooseResearch && (() => chooseResearch(seat, planetId, candidates)),
      { kind: 'research', seat, planetId, candidates },
      () => cheapestDefault,
    );
    const techId = picked ?? cheapestDefault;
    const tech = TECH_BY_ID.get(techId);
    const techPlan = tech && canAfford(f, tech.cost) ? yield* choosePayment(s, f, tech.cost, interactive, `Technology: ${tech.name}`) : undefined;
    boughtId = purchaseTechnology(s, seat, { forcedId: techId }, techPlan);
  }
  let msg = `research on ${planetId}${drawCombat === 'skip' ? ' (no Combat cards drawn)' : ''}`;
  if (special) {
    const copy = boughtId && TECH_BY_ID.get(boughtId)?.placement !== 'play-area'
      ? f.combatDeck.find((id) => techIdOfCopy(id) === boughtId) : undefined;
    const opts: OptionChoice[] = [{ id: 'event', label: 'Draw an additional Event card' }];
    if (copy) opts.push({ id: 'tech-hand', label: `Put a "${TECH_BY_ID.get(boughtId!)!.name}" card in your hand` });
    const pick = yield* ask(seat, 'special-research', 'Special Research: choose one additional capability', opts, 'event');
    if (pick === 'tech-hand' && copy) {
      f.combatDeck.splice(f.combatDeck.indexOf(copy), 1);
      f.hand.push(copy);
      msg += ' — special: a new Technology card to hand';
    } else {
      const bonusEvent = s.eventDraw.shift();
      if (bonusEvent) f.eventCardsHeld.push(bonusEvent);
      msg += ' — special: an additional Event card';
    }
  }
  if (boughtId) {
    const card = TECH_BY_ID.get(boughtId)!;
    msg += ` — purchased ${card.name}`;
    if (card.placement !== 'play-area') {
      f.combatDeck = shuffleReturn(s, [...f.combatDeck, ...f.combatDiscard]);
      f.combatDiscard = [];
    }
  }
  log(s, { seat, msg });
}

// "Running Out of Combat Cards" (p.24): "If a player ever draws the last card in his Combat deck's
// draw pile, he must immediately shuffle all of his discarded Combat cards to form a new Combat
// deck" — so cards discarded after that draw stay in the discard pile.
function drawTopCombatCard(s: GameState, f: FactionState): string | undefined {
  if (f.combatDeck.length === 0 && f.combatDiscard.length > 0) {
    f.combatDeck = shuffleReturn(s, f.combatDiscard);
    f.combatDiscard = [];
  }
  const card = f.combatDeck.shift();
  if (card !== undefined && f.combatDeck.length === 0 && f.combatDiscard.length > 0) {
    f.combatDeck = shuffleReturn(s, f.combatDiscard);
    f.combatDiscard = [];
  }
  return card;
}

function drawCombatCards(s: GameState, seat: FactionId, n: number): void {
  const f = s.factions[seat]!;
  for (let i = 0; i < n; i++) {
    const card = drawTopCombatCard(s, f);
    if (card === undefined) return;
    f.hand.push(card);
  }
}

function shuffleReturn(s: GameState, items: string[]): string[] {
  const r = shuffle(items, s.rngState);
  s.rngState = r.state;
  return r.items;
}

// Every Technology still in `f.technologyDeck` (distinct ids) that is currently affordable,
// cheapest-first — shared by the Research-order decision point and purchaseTechnology's
// greedy-default fallback, so both always agree on what "affordable" means.
function affordableTechnologyCandidates(s: GameState, seat: FactionId): TechResearchCandidate[] {
  const f = s.factions[seat]!;
  const distinctIds = [...new Set(f.technologyDeck.map((id) => techIdOfCopy(id) ?? id))];
  return distinctIds
    .map((id) => TECH_BY_ID.get(id))
    .filter((c): c is NonNullable<typeof c> => !!c && canAfford(f, c.cost))
    .sort((a, b) => (a.cost.minerals + a.cost.gas) - (b.cost.minerals + b.cost.gas))
    .map((c) => ({ id: c.id, name: c.name, minerals: c.cost.minerals, gas: c.cost.gas, effect: techEffect(c) }));
}

// Buy a specific Technology (forcedId) or, absent one, the cheapest affordable not-yet-purchased
// option. Taking a technology grants ALL copies of that name from the deck for a single resource
// cost (p.24 worked example). `discount`/`free` support Event cards ("Technological Advance",
// "Technological Breakthrough") that grant a Research-style purchase outside the normal Research
// order, at a resource discount or for free respectively — those callers never pass `forcedId`,
// so they keep the original greedy-default behavior unchanged.
function purchaseTechnology(s: GameState, seat: FactionId, opts?: { discount?: number; free?: boolean; forcedId?: string }, plan?: PaymentPlan): string | undefined {
  const f = s.factions[seat]!;
  const distinctIds = [...new Set(f.technologyDeck.map((id) => techIdOfCopy(id) ?? id))];
  const costOf = (c: { cost: { minerals: number; gas: number } }) =>
    opts?.free ? { minerals: 0, gas: 0 } : opts?.discount ? applyDiscount(c.cost, opts.discount) : c.cost;
  let choice: ReturnType<typeof TECH_BY_ID.get>;
  if (opts?.forcedId) {
    const forced = TECH_BY_ID.get(opts.forcedId);
    if (forced && distinctIds.includes(opts.forcedId) && canAfford(f, costOf(forced))) choice = forced;
  } else {
    const affordable = distinctIds
      .map((id) => TECH_BY_ID.get(id))
      .filter((c): c is NonNullable<typeof c> => !!c && canAfford(f, costOf(c)))
      .sort((a, b) => (a.cost.minerals + a.cost.gas) - (b.cost.minerals + b.cost.gas));
    choice = affordable[0];
  }
  if (!choice) return undefined;
  pay(s, f, costOf(choice), plan);
  // "Take ALL copies of that Technology card" still in the Technology deck (p.24 example); a
  // play-area card is placed once, every other copy becomes a Combat card (each copy id is the
  // id of its own printing's Combat card).
  const copies = f.technologyDeck.filter((id) => techIdOfCopy(id) === choice!.id);
  f.technologyDeck = f.technologyDeck.filter((id) => techIdOfCopy(id) !== choice!.id);
  if (choice.placement === 'play-area') { if (!f.technologyInPlay.includes(choice.id)) f.technologyInPlay.push(choice.id); }
  else f.combatDeck.push(...copies);
  return choice.id;
}

// ---- Economy (faithful worker-on-resource-card model incl. force mining) ----

function typeCapacityRemaining(f: FactionState, type: 'minerals' | 'gas'): number {
  let total = 0;
  for (const c of Object.values(f.resourceCards)) {
    if (c.type === type && c.depletion !== 'depleted') total += c.capacity - c.workers;
  }
  for (const c of f.permanentResources) if (c.type === type) total += c.capacity - c.workers;
  return total;
}

// Force Mining (economy.md §1): each of the seat's non-permanent resource cards not yet fully
// 'depleted' can absorb exactly 1 additional worker beyond its printed capacity right now (a
// 'none' card flips to 'partial'; a 'partial' card flips to 'depleted' and is permanently
// removed from play — "Permanent resources cannot be force-mined" so `f.permanentResources` is
// never counted here). This is the number of extra resource units of `type` obtainable this way
// at this instant, on top of `typeCapacityRemaining`.
// p.19: a card may be force mined twice in the same action ("he may force mine the card twice
// during the same action"), so an undepleted card offers 2 extra resources, a partial one 1.
function typeForceMineCapacity(f: FactionState, type: 'minerals' | 'gas'): number {
  let n = 0;
  for (const c of Object.values(f.resourceCards)) {
    if (c.type === type && c.depletion !== 'depleted') n += c.depletion === 'partial' ? 1 : 2;
  }
  return n;
}

/** What a faction can still spend this round (p.18-19): free workers, free card capacity per type
 *  and the extra obtainable by force mining. The total is capped by the free workers. */
export function spendableResources(f: FactionState): {
  workers: number; minerals: number; gas: number; forceMinerals: number; forceGas: number; total: number;
} {
  const minerals = typeCapacityRemaining(f, 'minerals');
  const gas = typeCapacityRemaining(f, 'gas');
  const forceMinerals = typeForceMineCapacity(f, 'minerals');
  const forceGas = typeForceMineCapacity(f, 'gas');
  return { workers: f.workerPool, minerals, gas, forceMinerals, forceGas, total: Math.min(f.workerPool, minerals + gas + forceMinerals + forceGas) };
}

function canAfford(f: FactionState, cost: { minerals: number; gas: number }): boolean {
  const need = cost.minerals + cost.gas;
  return f.workerPool >= need &&
    typeCapacityRemaining(f, 'minerals') + typeForceMineCapacity(f, 'minerals') >= cost.minerals &&
    typeCapacityRemaining(f, 'gas') + typeForceMineCapacity(f, 'gas') >= cost.gas;
}

// ---- Paying a cost (StarCraft_rules.pdf.txt p.18-19) ----
// Paying assigns available workers to Resource cards of the matching type, one worker per
// resource. WHICH cards receive them is the player's choice, as is Force Mining ("a player may
// choose to force mine"): one extra worker beyond a card's capacity, at most twice per card over
// the game (and both may happen in the same action), never on the permanent resources.
// A `PaymentPlan` maps each source id to the resources taken from it; anything beyond the
// source's free capacity is force mined.
export interface PaymentSource {
  id: string;                       // resource card area id, or 'perm:<index>' for a permanent resource
  type: 'minerals' | 'gas';
  label: string;
  free: number;                     // printed capacity minus workers already on it
  forceable: number;                // extra resources obtainable by force mining (0-2)
  permanent: boolean;
  depletion: 'none' | 'partial';
}
export type PaymentPlan = Record<string, number>;

export function paymentSources(f: FactionState): PaymentSource[] {
  const out: PaymentSource[] = [];
  f.permanentResources.forEach((c, i) => out.push({
    id: `perm:${i}`, type: c.type, label: `Permanent ${c.type} (Faction Sheet)`,
    free: Math.max(0, c.capacity - c.workers), forceable: 0, permanent: true, depletion: 'none',
  }));
  for (const [key, c] of Object.entries(f.resourceCards)) {
    if (c.depletion === 'depleted') continue;
    out.push({
      id: key, type: c.type, label: c.areaId,
      free: Math.max(0, c.capacity - c.workers), forceable: c.depletion === 'partial' ? 1 : 2,
      permanent: false, depletion: c.depletion === 'partial' ? 'partial' : 'none',
    });
  }
  return out;
}

// Default plan (AI seats and the pre-filled human dialog): the rulebook tip (p.19) — permanent
// resources first, they can never be lost — then the other cards, and force mining only when the
// cost cannot be met otherwise (fresh cards before partially depleted ones, so an area is fully
// depleted only if needed).
export function defaultPaymentPlan(f: FactionState, cost: { minerals: number; gas: number }): PaymentPlan | undefined {
  const plan: PaymentPlan = {};
  const sources = paymentSources(f);
  for (const type of ['minerals', 'gas'] as const) {
    let remaining = cost[type];
    const mine = sources.filter((x) => x.type === type);
    for (const x of mine) {
      const take = Math.min(x.free, remaining);
      if (take > 0) { plan[x.id] = (plan[x.id] ?? 0) + take; remaining -= take; }
    }
    const forceOrder = mine.filter((x) => x.forceable > 0).sort((a, b) => (a.depletion === 'partial' ? 1 : 0) - (b.depletion === 'partial' ? 1 : 0));
    for (let pass = 0; pass < 2 && remaining > 0; pass++) {
      for (const x of forceOrder) {
        if (remaining <= 0) break;
        if (x.forceable <= pass) continue;
        plan[x.id] = (plan[x.id] ?? 0) + 1; remaining -= 1;
      }
    }
    if (remaining > 0) return undefined;
  }
  return plan;
}

export function isValidPaymentPlan(f: FactionState, cost: { minerals: number; gas: number }, plan: unknown): plan is PaymentPlan {
  if (!plan || typeof plan !== 'object') return false;
  const byId = new Map(paymentSources(f).map((x) => [x.id, x]));
  const paid = { minerals: 0, gas: 0 };
  for (const [id, n] of Object.entries(plan as Record<string, unknown>)) {
    const x = byId.get(id);
    if (!x || typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > x.free + x.forceable) return false;
    paid[x.type] += n;
  }
  return paid.minerals === cost.minerals && paid.gas === cost.gas && f.workerPool >= cost.minerals + cost.gas;
}

// True when more than one legal plan exists (otherwise there is nothing to decide).
export function paymentHasChoice(f: FactionState, cost: { minerals: number; gas: number }): boolean {
  const sources = paymentSources(f);
  return (['minerals', 'gas'] as const).some((type) => {
    const caps = sources.filter((x) => x.type === type).map((x) => x.free + x.forceable).filter((c) => c > 0);
    const total = caps.reduce((a, b) => a + b, 0);
    return cost[type] > 0 && cost[type] < total && caps.length > 1;
  });
}

function applyPaymentPlan(s: GameState, f: FactionState, plan: PaymentPlan): void {
  const areaById = new Map<string, AreaState>();
  for (const p of Object.values(s.planets)) for (const a of areasOf(p)) areaById.set(a.id, a);
  for (const [id, n] of Object.entries(plan)) {
    if (n <= 0) continue;
    if (id.startsWith('perm:')) { f.permanentResources[Number(id.slice(5))]!.workers += n; continue; }
    const c = f.resourceCards[id];
    if (!c) continue;
    const take = Math.min(Math.max(0, c.capacity - c.workers), n);
    c.workers += take;
    for (let k = take; k < n; k++) {
      c.workers += 1;
      c.depletion = c.depletion === 'partial' ? 'depleted' : 'partial';
      const area = areaById.get(c.areaId);
      if (area) area.depletion = c.depletion;
      log(s, { seat: f.id, msg: `force-mines ${c.areaId} for 1 extra ${c.type} (now ${c.depletion})` });
    }
  }
}

function pay(s: GameState, f: FactionState, cost: { minerals: number; gas: number }, plan?: PaymentPlan): void {
  const chosen = plan && isValidPaymentPlan(f, cost, plan) ? plan : defaultPaymentPlan(f, cost);
  if (chosen) applyPaymentPlan(s, f, chosen);
  const total = cost.minerals + cost.gas;
  f.workerPool -= total;
  f.unavailableWorkers += total;
}

// The payment decision for one purchase: asked only of an interactive seat when more than one
// legal plan exists; otherwise (AI, headless, no real choice) the default plan is used.
function* choosePayment(
  s: GameState, f: FactionState, cost: { minerals: number; gas: number }, interactive: boolean, what: string, scope?: string,
): Generator<PendingChoice, PaymentPlan | undefined, unknown> {
  if (!interactive || cost.minerals + cost.gas === 0 || !canAfford(f, cost) || !paymentHasChoice(f, cost)) return undefined;
  const defaultPlan = defaultPaymentPlan(f, cost);
  const answer = yield* choose<unknown>(true, undefined,
    { kind: 'payment', seat: f.id, what, cost: { ...cost }, sources: paymentSources(f), defaultPlan: defaultPlan ?? {}, ...(scope ? { scope } : {}) },
    () => defaultPlan);
  let plan: unknown = answer;
  if (typeof answer === 'string') { try { plan = JSON.parse(answer); } catch { plan = undefined; } }
  return isValidPaymentPlan(f, cost, plan) ? plan : defaultPlan;
}

// ---- Event-card choices ----
//
// Every "choose"/"may" on an Event card is a player decision: `ask` pauses for an interactive
// seat (PendingChoice kind 'option'), consults the `option` hook, or uses `fallback` (the
// deterministic default the engine always used for AI/headless seats).
export interface OptionChoice { id: string; label: string }
type Ask = ((
  seat: FactionId, context: string, prompt: string, options: OptionChoice[], fallback: string | undefined,
) => Generator<PendingChoice, string | undefined, unknown>) & { interactive?: (seat: FactionId) => boolean };

function makeAsk(decisions: Pick<RegroupDecisions, 'option'> | undefined, isInteractive: (seat: FactionId) => boolean): Ask {
  return Object.assign(function* ask(seat: FactionId, context: string, prompt: string, options: OptionChoice[], fallback: string | undefined) {
    if (options.length === 0) return undefined;
    const hook = decisions?.option?.[seat];
    const answer = yield* choose<string | undefined>(
      isInteractive(seat), hook && (() => hook(seat, context, options)),
      { kind: 'option', seat, context, prompt, options }, () => fallback,
    );
    if (options.some((o) => o.id === answer)) return answer;
    return options.some((o) => o.id === fallback) ? fallback : undefined;
  }, { interactive: isInteractive });
}

const SKIP: OptionChoice = { id: 'skip', label: 'Skip' };
// Human-readable Combat card label (name + printed attack/defense).
function cardLabel(id: string): string {
  const c = combatCardById(id);
  if (!c) return TECH_BY_ID.get(techIdOfCopy(id) ?? id)?.name ?? id;
  const icons = (c.icons ?? [c.unitType]).join("/");
  return c.reinforcement ? `Reinforcement (${icons})` : `${icons} card — ${c.attack}/${c.defense}`;
}
const allAreas = (s: GameState) => Object.values(s.planets).flatMap((p) => areasOf(p));
const areaByIdIn = (s: GameState, id: string) => allAreas(s).find((a) => a.id === id);
// "Friendly or empty" area (p.21): no other faction's units, base or installation.
const friendlyOrEmpty = (a: import('./types').AreaState, seat: FactionId) =>
  a.occupants.every((o) => o.faction === seat) && (!a.base || a.base === seat)
  && (!a.installation || a.installation.faction === seat);
const isFriendly = (a: import('./types').AreaState, seat: FactionId) =>
  friendlyOrEmpty(a, seat) && (a.base === seat || a.occupants.some((o) => o.faction === seat));
const areaLabel = (a: import('./types').AreaState) => `${a.id} (${a.occupants.length}/${a.unitLimit} units${a.base ? `, ${a.base} base` : ''})`;

const RACE_UNIT_CHOICE: Record<string, Partial<Record<string, string[][]>>> = {
  'event-scouting-party': { terran: [['marine', 'marine']], zerg: [['zergling', 'zergling']], protoss: [['zealot']] },
  'event-air-support': { terran: [['wraith']], zerg: [['mutalisk']], protoss: [['scout']] },
  'event-reinforcements': { terran: [['marine', 'siege-tank']], zerg: [['hydralisk', 'ultralisk']], protoss: [['zealot', 'reaver']] },
  'event-flagship': { terran: [['battlecruiser']], zerg: [['guardian', 'scourge']], protoss: [['carrier']] },
};

// "Immediately gain the following units in one friendly or empty area" (a player only owns his
// own faction's figures, so the race-matching option is the only one he can take). Units in
// excess of the area's unit limit cannot be placed.
function* grantFreeUnits(
  s: GameState, seat: FactionId, unitTypes: string[], ask: Ask, friendlyOnly = false,
): Generator<PendingChoice, void, unknown> {
  const n = unitTypes.length;
  const cands = allAreas(s).filter((a) => (friendlyOnly ? isFriendly(a, seat) : friendlyOrEmpty(a, seat)));
  const room = (a: import('./types').AreaState) => a.unitLimit - a.occupants.length;
  const fb = cands.find((a) => isFriendly(a, seat) && room(a) >= n)
    ?? cands.find((a) => room(a) >= n) ?? cands.find((a) => isFriendly(a, seat) && room(a) > 0);
  const id = yield* ask(seat, 'event-unit-area', `Place ${unitTypes.join(' + ')} in which ${friendlyOnly ? 'friendly' : 'friendly or empty'} area?`,
    cands.map((a) => ({ id: a.id, label: areaLabel(a) })), fb?.id);
  const target = id ? areaByIdIn(s, id) : undefined;
  if (!target) return;
  const placed = unitTypes.slice(0, Math.max(0, room(target)));
  for (const unitType of placed) target.occupants.push({ faction: seat, unitType });
  log(s, { seat, msg: `Event card granted free units in ${target.id}: ${placed.join(', ') || 'none (area full)'}` });
}

// "Return to Aiur" (Leadership, Tassadar Stage III): transports immune to non-voluntary destruction.
function transportsImmune(s: GameState, seat: FactionId): boolean {
  return s.factions[seat]?.leadership?.transportImmuneRound === s.round;
}

// Deterministic default target for Event cards that "choose" an opponent: the first non-
// eliminated, non-teammate faction in turn order (used as the AI/headless fallback).
function firstOpponent(s: GameState, seat: FactionId): FactionId | undefined {
  return s.turnOrder.find((o) => o !== seat && !s.factions[o]!.eliminated && !isTeammate(s, seat, o));
}

// "Choose [up to N] resource-providing area(s). If the resource is partially depleted, deplete
// it. If the resource is undepleted, partially deplete it." (Refinery Bombardment / Refinery
// Sabotage / Materials Shortage). Any resource-providing area may be chosen; Riches of Aiur
// (Aldaris, Leadership Stage I) makes its holder's Resource cards immune. Default: the first
// opponent's undepleted areas first.
function* sabotageResourceAreas(s: GameState, seat: FactionId, count: number, ask: Ask): Generator<PendingChoice, void, unknown> {
  const ownerOf = (areaId: string) => s.turnOrder.find((fid) => s.factions[fid]!.resourceCards[areaId]);
  const immune = (areaId: string) => { const o = ownerOf(areaId); return !!o && o !== seat && hasLeadershipEffect(s, o, 'riches-of-aiur'); };
  const opp = firstOpponent(s, seat);
  const chosen = new Set<string>();
  for (let i = 0; i < count; i++) {
    const cands = allAreas(s).filter((a) => (a.yields === 'minerals' || a.yields === 'gas')
      && a.depletion !== 'depleted' && !chosen.has(a.id) && !immune(a.id));
    const fbArea = opp ? cands.filter((a) => s.factions[opp]!.resourceCards[a.id])
      .sort((a, b) => (a.depletion === b.depletion ? 0 : a.depletion === 'none' ? -1 : 1))[0] : undefined;
    const options = cands.map((a) => ({ id: a.id, label: `${a.id} — ${a.yields} ${a.amount} (${a.depletion}${ownerOf(a.id) ? `, ${ownerOf(a.id)}` : ''})` }));
    if (count > 1) options.push({ id: 'skip', label: 'Stop choosing' });
    const id = yield* ask(seat, 'event-sabotage', `Choose a resource-providing area to deplete (${i + 1}/${count})`, options, fbArea?.id ?? (count > 1 ? 'skip' : undefined));
    const a = id && id !== 'skip' ? areaByIdIn(s, id) : undefined;
    if (!a) break;
    chosen.add(a.id);
    a.depletion = a.depletion === 'partial' ? 'depleted' : 'partial';
    const owner = ownerOf(a.id);
    const card = owner ? s.factions[owner]!.resourceCards[a.id] : undefined;
    if (card) card.depletion = a.depletion;
    log(s, { seat, msg: `Event card depletes ${owner ? `${owner}'s ` : ''}${a.id} resource area (now ${a.depletion})` });
  }
}

// Navigation Error: "Choose either end of any z-axis navigation route. Switch its location with
// either end of any other z-axis navigation route. Transports on these routes move as well.
// Both ends of a z-axis navigation route may never connect to the same planet."
function* swapZAxisRouteEndpoints(s: GameState, seat: FactionId, ask: Ask): Generator<PendingChoice, void, unknown> {
  const z = s.routes.map((r, i) => ({ r, i })).filter((x) => x.r.kind === 'zaxis');
  if (z.length < 2) return;
  const ends = z.flatMap(({ r, i }) => (['a', 'b'] as const).map((e) => ({ id: `${i}:${e}`, label: `${r.id}: ${r[e]} end`, i, e })));
  const first = yield* ask(seat, 'event-navigation-error', 'Choose a z-axis route end to move', ends, `${z[0]!.i}:a`);
  const e1 = ends.find((x) => x.id === first);
  if (!e1) return;
  const r1 = s.routes[e1.i]!;
  const valid = ends.filter((x) => x.i !== e1.i).filter((x) => {
    const r2 = s.routes[x.i]!;
    const n1 = { a: r1.a, b: r1.b }; const n2 = { a: r2.a, b: r2.b };
    n1[e1.e] = r2[x.e]; n2[x.e] = r1[e1.e];
    return n1.a !== n1.b && n2.a !== n2.b;
  });
  const fb = valid.find((x) => x.i === z[1]!.i && x.e === 'a')?.id;
  const second = yield* ask(seat, 'event-navigation-error', `Swap ${r1.id}'s ${r1[e1.e]} end with which other z-axis route end?`, valid, fb);
  const e2 = valid.find((x) => x.id === second);
  if (!e2) return;
  const r2 = s.routes[e2.i]!;
  const tmp = r1[e1.e];
  r1[e1.e] = r2[e2.e];
  r2[e2.e] = tmp;
  log(s, { seat, msg: `Navigation Error swaps z-axis routes ${r1.id} and ${r2.id}` });
}

// "Purchase the technology of your choice" (Technological Advance / Breakthrough) and the named
// free technologies of Encrypted Data Chip / Xel'Naga Artifact.
function techOptionsFor(f: FactionState, opts: { discount?: number; free?: boolean }, names?: string[]): OptionChoice[] {
  const ids = [...new Set(f.technologyDeck.map((id) => techIdOfCopy(id) ?? id))];
  return ids.map((id) => TECH_BY_ID.get(id)).filter((c): c is NonNullable<typeof c> => !!c)
    .filter((c) => !names || names.includes(c.name))
    .filter((c) => canAfford(f, opts.free ? { minerals: 0, gas: 0 } : opts.discount ? applyDiscount(c.cost, opts.discount) : c.cost))
    .sort((a, b) => (a.cost.minerals + a.cost.gas) - (b.cost.minerals + b.cost.gas))
    .map((c) => ({ id: c.id, label: `${c.name} (${c.cost.minerals}m/${c.cost.gas}g)` }));
}

// After a Technological Advance/Breakthrough: "You may choose to add one (Advance) / any
// (Breakthrough) of the purchased/newly gained cards directly to your hand."
function* offerPurchasedTechToHand(s: GameState, seat: FactionId, boughtId: string, max: number, ask: Ask): Generator<PendingChoice, void, unknown> {
  const f = s.factions[seat]!;
  for (let k = 0; k < max; k++) {
    const copy = f.combatDeck.find((id) => techIdOfCopy(id) === boughtId);
    if (!copy) return;
    const ans = yield* ask(seat, 'event-tech-to-hand', `Add a "${TECH_BY_ID.get(boughtId)?.name}" card directly to your hand?`,
      [{ id: 'yes', label: 'Add to hand' }, { id: 'no', label: 'Leave in Combat deck' }], 'no');
    if (ans !== 'yes') return;
    f.combatDeck.splice(f.combatDeck.indexOf(copy), 1);
    f.hand.push(copy);
  }
}

function* freeNamedTech(s: GameState, seat: FactionId, names: string[], ask: Ask): Generator<PendingChoice, void, unknown> {
  const f = s.factions[seat]!;
  const options = techOptionsFor(f, { free: true }, names);
  if (options.length === 0) return;
  const id = yield* ask(seat, 'event-free-tech', `You may purchase one of ${names.map((n) => `"${n}"`).join(', ')} for free`, [...options, SKIP], options[0]!.id);
  if (id && id !== 'skip') {
    const bought = purchaseTechnology(s, seat, { free: true, forcedId: id });
    if (bought) log(s, { seat, msg: `Event card grants "${TECH_BY_ID.get(bought)?.name}" for free` });
  }
}

function* applyImmediateEventEffect(s: GameState, seat: FactionId, cardId: string, ask: Ask): Generator<PendingChoice, boolean, unknown> {
  const f = s.factions[seat]!;
  switch (cardId) {
    case 'event-rich-vein': {
      // "Immediately gain 2 free workers ... You may then remove a partially depleted token from
      // one resource of your choice (also flip the corresponding Resource card faceup)."
      const gained = Math.min(2, WORKER_TOKENS_PER_FACTION - workersOwned(f));
      f.workerPool += gained;
      const partial = allAreas(s).filter((a) => a.depletion === 'partial' && f.resourceCards[a.id]);
      const id = yield* ask(seat, 'event-rich-vein', 'Remove a partially depleted token from one of your resources?',
        [...partial.map((a) => ({ id: a.id, label: `${a.id} (${a.yields} ${a.amount})` })), SKIP], partial[0]?.id ?? 'skip');
      const a = id && id !== 'skip' ? areaByIdIn(s, id) : undefined;
      if (a) { a.depletion = 'none'; const c = f.resourceCards[a.id]; if (c) c.depletion = 'none'; log(s, { seat, msg: `Rich Vein restores ${a.id}` }); }
      return true;
    }
    case 'event-encrypted-data-chip': {
      // "Receive 1 mineral or 1 gas resource token. You may then immediately purchase one of the
      // following technologies for free: Parasite, Cloaking Field, or Restoration."
      const t = yield* ask(seat, 'event-token', 'Receive which resource token?',
        [{ id: 'minerals', label: '1 mineral token' }, { id: 'gas', label: '1 gas token' }], 'minerals');
      if (t === 'gas') f.resourceTokens.gas += 1; else f.resourceTokens.minerals += 1;
      yield* freeNamedTech(s, seat, ['Parasite', 'Cloaking Field', 'Restoration'], ask);
      return true;
    }
    case 'event-xel-naga-artifact':
      f.resourceTokens.minerals += 2; f.resourceTokens.gas += 1;
      yield* freeNamedTech(s, seat, ['Consume', 'Defensive Matrix', 'Maelstrom'], ask);
      return true;
    case 'event-stalling-tactic': {
      f.conquest += 1;
      const sh = shuffle([...s.eventDraw, cardId], s.rngState);
      s.eventDraw = sh.items; s.rngState = sh.state;
      return true;
    }
    case 'event-scouting-party': case 'event-air-support': case 'event-reinforcements': case 'event-flagship': {
      const choices = RACE_UNIT_CHOICE[cardId]?.[f.race];
      if (choices?.[0]) yield* grantFreeUnits(s, seat, choices[0], ask);
      return true;
    }
    case 'event-refinery-bombardment': yield* sabotageResourceAreas(s, seat, 1, ask); return true;
    case 'event-refinery-sabotage': yield* sabotageResourceAreas(s, seat, 2, ask); return true;
    case 'event-materials-shortage': yield* sabotageResourceAreas(s, seat, 3, ask); return true;
    case 'event-stellar-maelstrom': {
      // "Immediately choose one navigation route. Any transports in the navigation route are
      // destroyed." Default: the route carrying the most transports.
      const fb = [...s.routes].filter((r) => r.transports.length > 0).sort((a, b) => b.transports.length - a.transports.length)[0];
      const id = yield* ask(seat, 'event-route', 'Choose a navigation route: its transports are destroyed',
        s.routes.map((r) => ({ id: r.id, label: `${r.id}${r.kind === 'zaxis' ? ' (z-axis)' : ''} — transports: ${r.transports.join(', ') || 'none'}` })), fb?.id);
      const route = s.routes.find((r) => r.id === id);
      if (route && route.transports.length) {
        // "Return to Aiur": "Your transports cannot be destroyed (except voluntarily) during the next round."
        const destroyed = route.transports.filter((t) => !transportsImmune(s, t));
        route.transports = route.transports.filter((t) => transportsImmune(s, t));
        if (destroyed.length) log(s, { seat, msg: `Event card destroys ${destroyed.length} transport(s) on route ${route.id}` });
      }
      return true;
    }
    case 'event-saboteur': case 'event-informant': {
      // Saboteur: "Choose one Event card in an opponent's play area and discard it from play."
      // Informant: "Immediately take one Event card that is in an opponent's play area and
      // execute it (place it in your play area instead)."
      const opts = s.turnOrder.filter((o) => o !== seat && !isTeammate(s, seat, o))
        .flatMap((o) => s.factions[o]!.eventCardsInPlay.map((cid) => ({ id: `${o}|${cid}`, label: `${o}: ${EVENT_BY_ID.get(cid)?.name ?? cid}` })));
      const opp = firstOpponent(s, seat);
      const fb = opts.find((x) => x.id.startsWith(`${opp}|`)) ?? opts[0];
      const id = yield* ask(seat, 'event-target-card', cardId === 'event-saboteur' ? 'Discard which Event card from an opponent\'s play area?' : 'Take and execute which Event card from an opponent\'s play area?', opts, fb?.id);
      if (!id) return true;
      const [owner, cid] = id.split('|') as [FactionId, string];
      const of_ = s.factions[owner]!;
      of_.eventCardsInPlay.splice(of_.eventCardsInPlay.indexOf(cid), 1);
      if (cardId === 'event-saboteur') {
        log(s, { seat, msg: `Saboteur discards ${owner}'s "${EVENT_BY_ID.get(cid)?.name}" from play` });
      } else {
        log(s, { seat, msg: `Informant steals ${owner}'s "${EVENT_BY_ID.get(cid)?.name}" and executes it` });
        yield* executeOneEventCard(s, seat, cid, ask);
      }
      return true;
    }
    case 'event-surprise-assault': {
      // "Immediately choose one area. You may move up to two of your units from the chosen area
      // to one empty or friendly area on any planet. Units in excess of the unit limit are
      // destroyed."
      const sources = allAreas(s).filter((a) => a.occupants.some((o) => o.faction === seat));
      const srcId = yield* ask(seat, 'event-surprise-source', 'Choose the area to move units from',
        sources.map((a) => ({ id: a.id, label: areaLabel(a) })), sources[0]?.id);
      const source = srcId ? areaByIdIn(s, srcId) : undefined;
      if (!source) return true;
      const movers: typeof source.occupants = [];
      for (let k = 0; k < 2; k++) {
        const own = source.occupants.filter((o) => o.faction === seat && !movers.includes(o));
        const opts = own.map((o, i) => ({ id: String(i), label: `${o.unitType}${o.isHero ? ' (hero)' : ''}` }));
        const pick = yield* ask(seat, 'event-surprise-unit', `Move which unit (${k + 1}/2)?`, [...opts, { id: 'skip', label: 'Stop' }], opts[0] ? '0' : 'skip');
        if (!pick || pick === 'skip') break;
        movers.push(own[Number(pick)]!);
      }
      if (movers.length === 0) return true;
      const dests = allAreas(s).filter((a) => a !== source && friendlyOrEmpty(a, seat) && !teammateControlsArea(s, a, seat));
      const destId = yield* ask(seat, 'event-surprise-dest', `Move ${movers.map((m) => m.unitType).join(' + ')} to which empty or friendly area?`,
        dests.map((a) => ({ id: a.id, label: areaLabel(a) })), dests[0]?.id);
      const dest = destId ? areaByIdIn(s, destId) : undefined;
      if (!dest) return true;
      source.occupants = source.occupants.filter((o) => !movers.includes(o));
      const room = Math.max(0, dest.unitLimit - dest.occupants.length);
      dest.occupants.push(...movers.slice(0, room));
      if (movers.length > room) {
        log(s, { seat, msg: `${movers.length - room} unit(s) exceeded ${dest.id}'s unit limit and were destroyed` });
        yield* fireDeathTriggers(s, movers.slice(room).map((o) => ({ o, planetId: planetOfArea(s, dest.id)!.id })), ask);
      }
      log(s, { seat, msg: `Event card moves ${Math.min(movers.length, room)} unit(s) from ${source.id} to ${dest.id}` });
      return true;
    }
    case 'event-invasion-preparation': {
      // "Immediately gain 1 free transport in each of two different navigation routes OR gain 1
      // free Wraith, Scout, or Mutalisk in one friendly area."
      const branch = yield* ask(seat, 'event-branch', 'Invasion Preparation: choose one',
        [{ id: 'transports', label: '1 free transport on each of two different routes' }, { id: 'unit', label: 'Gain 1 free flying unit in a friendly area' }], 'unit');
      if (branch === 'transports') {
        for (let k = 0; k < 2; k++) {
          const routes = canGainTransport(s, seat) ? s.routes.filter((r) => !r.transports.includes(seat)) : [];
          const id = yield* ask(seat, 'event-route', `Place a free transport (${k + 1}/2) on which route?`,
            routes.map((r) => ({ id: r.id, label: `${r.id}${r.kind === 'zaxis' ? ' (z-axis)' : ''}` })), routes[0]?.id);
          const r = s.routes.find((x) => x.id === id);
          if (!r) break;
          r.transports.push(seat);
          log(s, { seat, msg: `Event card grants a free transport on route ${r.id}` });
        }
      } else {
        const unit = { terran: 'wraith', zerg: 'mutalisk', protoss: 'scout' }[f.race];
        if (unit) yield* grantFreeUnits(s, seat, [unit], ask, true);
      }
      return true;
    }
    case 'event-emergency-rerouting': {
      // "Move up to 2 of your transports to any other navigation routes OR gain 1 free transport
      // on any navigation route."
      const branch = yield* ask(seat, 'event-branch', 'Emergency Rerouting: choose one',
        [{ id: 'move', label: 'Move up to 2 of your transports' }, { id: 'gain', label: 'Gain 1 free transport' }], 'gain');
      const free = () => s.routes.filter((r) => !r.transports.includes(seat));
      const gainFree = () => (canGainTransport(s, seat) ? free() : []);
      const routeOpt = (r: import('./types').RouteState) => ({ id: r.id, label: `${r.id}${r.kind === 'zaxis' ? ' (z-axis)' : ''}` });
      if (branch === 'move') {
        const moved = new Set<string>();
        for (let k = 0; k < 2; k++) {
          const mine = s.routes.filter((r) => r.transports.includes(seat) && !moved.has(r.id));
          const from = yield* ask(seat, 'event-route', `Move which transport (${k + 1}/2)?`, [...mine.map(routeOpt), { id: 'skip', label: 'Stop' }], 'skip');
          const src = s.routes.find((r) => r.id === from);
          if (!src) break;
          const to = yield* ask(seat, 'event-route', `Move the transport from ${src.id} to which route?`, free().map(routeOpt), free()[0]?.id);
          const dst = s.routes.find((r) => r.id === to);
          if (!dst) break;
          src.transports.splice(src.transports.indexOf(seat), 1);
          dst.transports.push(seat);
          moved.add(dst.id);
          log(s, { seat, msg: `Event card moves a transport from ${src.id} to ${dst.id}` });
        }
      } else {
        const fb = gainFree().find((r) => factionHasPresence(s, seat, r.a) || factionHasPresence(s, seat, r.b));
        const id = yield* ask(seat, 'event-route', 'Gain a free transport on which route?', gainFree().map(routeOpt), fb?.id);
        const route = s.routes.find((r) => r.id === id);
        if (route) { route.transports.push(seat); log(s, { seat, msg: `Event card grants a free transport on route ${route.id}` }); }
      }
      return true;
    }
    case 'event-navigation-error':
      yield* swapZAxisRouteEndpoints(s, seat, ask);
      return true;
    case 'event-fortified-position':
      // "Immediately execute a Defend order, then place it back in your pile of unused order
      // tokens." Same `defendSteps` as the BW Defend order token (area on any planet, optional
      // pre-moves, guard token); does not consume the once-per-planning-phase Defend allotment.
      yield* defendSteps(s, seat, undefined, ask);
      return true;
    case 'event-base-construction': case 'event-brilliant-engineering': {
      // Base Construction: "Immediately purchase one building or module at a discount of 1
      // resource." Brilliant Engineering: "Immediately receive one free building or module."
      const opt = cardId === 'event-base-construction' ? { discount: 1 } : { free: true };
      const costOf = (c: { minerals: number; gas: number }) => opt.free ? { minerals: 0, gas: 0 } : applyDiscount(c, 1);
      const options = [
        ...buildingCandidates(f, s.mode).filter((b) => canAfford(f, costOf(b.cost))).map((b) => ({ id: `building:${b.id}`, label: `Building: ${b.label} (${b.cost.minerals}m/${b.cost.gas}g)` })),
        ...moduleCandidates(f, s.mode).filter((m) => canAfford(f, costOf(m.cost))).map((m) => ({ id: `module:${m.id}`, label: `Module: ${m.label} (${m.cost.minerals}m/${m.cost.gas}g)` })),
      ];
      const id = yield* ask(seat, 'event-upgrade', cardId === 'event-base-construction' ? 'Purchase which building or module (1-resource discount)?' : 'Receive which free building or module?', options, options[0]?.id);
      if (!id) return true;
      const [cat, pick] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
      const evCand = (cat === 'building' ? buildingCandidates(f, s.mode) : moduleCandidates(f, s.mode)).find((c) => c.id === pick);
      const evPlan = evCand ? yield* choosePayment(s, f, costOf(evCand.cost), ask.interactive?.(seat) ?? false, `${cat}: ${evCand.label}`) : undefined;
      const got = cat === 'building' ? purchaseBuilding(s, f, opt, pick, evPlan) : purchaseModule(s, f, opt, pick, evPlan);
      if (got) log(s, { seat, msg: `Event card: gained ${cat} ${got}` });
      return true;
    }
    case 'event-technological-advance': case 'event-technological-breakthrough': {
      // Advance: "purchase the technology of your choice at a discount of 1 resource. You may
      // choose to add one of the purchased cards directly to your hand." Breakthrough: "receive
      // the technology of your choice for free. You may choose to add any of the newly gained
      // Technology cards directly into your hand." Both: "Then shuffle your discard pile into
      // your Combat deck."
      const advance = cardId === 'event-technological-advance';
      const opt = advance ? { discount: 1 } : { free: true };
      const options = techOptionsFor(f, opt);
      const id = yield* ask(seat, 'event-tech', advance ? 'Purchase which technology (1-resource discount)?' : 'Receive which technology for free?', options, options[0]?.id);
      const evTech = id ? TECH_BY_ID.get(id) : undefined;
      const evTechCost = evTech ? (opt.free ? { minerals: 0, gas: 0 } : applyDiscount(evTech.cost, 1)) : undefined;
      const evTechPlan = evTech && evTechCost && canAfford(f, evTechCost) ? yield* choosePayment(s, f, evTechCost, ask.interactive?.(seat) ?? false, `Technology: ${evTech.name}`) : undefined;
      const boughtId = id ? purchaseTechnology(s, seat, { ...opt, forcedId: id }, evTechPlan) : undefined;
      log(s, { seat, msg: boughtId ? `${advance ? 'Technological Advance' : 'Technological Breakthrough'}: gained ${TECH_BY_ID.get(boughtId)?.name}` : `${advance ? 'Technological Advance' : 'Technological Breakthrough'}: no technology gained` });
      if (boughtId && TECH_BY_ID.get(boughtId)?.placement !== 'play-area') {
        yield* offerPurchasedTechToHand(s, seat, boughtId, advance ? 1 : Infinity, ask);
        f.combatDeck = shuffleReturn(s, [...f.combatDeck, ...f.combatDiscard]);
        f.combatDiscard = [];
      }
      return !!boughtId;
    }
    case 'event-accelerated-progress': {
      // "Draw the top card of the Event deck and immediately execute it."
      const drawn = s.eventDraw.shift();
      if (!drawn) return true;
      yield* executeOneEventCard(s, seat, drawn, ask);
      return true;
    }
    case 'event-inspiring-leadership': {
      // "Immediately select, and execute, one of your unused Stage II Leadership cards."
      if (s.mode !== 'base+bw' || !f.leadership) return true;
      const used = f.leadership.chosen ?? f.leadership.inPlay;
      const cands = (LEADERSHIP_CARDS_BY_FACTION_STAGE.get(`${seat}:2`) ?? []).filter((c) => !used.includes(c.id));
      if (cands.length === 0) { log(s, { seat, msg: `Inspiring Leadership: no unused Stage II Leadership card` }); return true; }
      const fb = pickLeadershipCard(seat, 2, used)?.id ?? cands[0]!.id;
      const id = yield* ask(seat, 'inspiring-leadership', 'Inspiring Leadership: select and execute one of your unused Stage II Leadership cards',
        cands.map((c) => ({ id: c.id, label: leadershipLabel(c) })), fb);
      const card = cands.find((c) => c.id === id) ?? cands.find((c) => c.id === fb)!;
      yield* executeLeadershipCard(s, seat, card, ask);
      return true;
    }
    default:
      return false;
  }
}

// "The End Draws Near": "You may then either gain 1 conquest point OR execute another Event card."
// With several in hand, all are played but this benefit is gained once (scbw_faq.pdf.txt).
function* endDrawsNearBenefit(s: GameState, seat: FactionId, ask: Ask): Generator<PendingChoice, void, unknown> {
  const f = s.factions[seat]!;
  const others = f.eventCardsHeld.filter((id) => EVENT_BY_ID.get(id)?.placement !== 'common-play-area');
  const pick = yield* ask(seat, 'event-end-draws-near', 'The End Draws Near: gain 1 conquest point OR execute another Event card',
    [{ id: 'cp', label: 'Gain 1 conquest point' }, ...others.map((id, i) => ({ id: `exec:${i}`, label: `Execute "${EVENT_BY_ID.get(id)?.name ?? id}"` }))], 'cp');
  if (pick?.startsWith('exec:')) {
    const other = others[Number(pick.slice(5))]!;
    f.eventCardsHeld.splice(f.eventCardsHeld.indexOf(other), 1);
    yield* executeOneEventCard(s, seat, other, ask);
  } else {
    f.conquest += 1;
    log(s, { seat, msg: `The End Draws Near: +1 conquest point` });
  }
}

// Resolves one Event card exactly as the "Play Event Cards" step does for a player's chosen
// card: applies its immediate effect (if modeled), then either places it in the owner's play
// area (discarding any other "Strategy" card the owner already has in play — every Strategy
// card's own text: "you must discard this card if you execute another Strategy Event card") or
// logs it as executed. Shared by the main per-round loop, "Informant" and "Accelerated
// Progress" (which recursively execute a card outside the normal turn sequence).
function* executeOneEventCard(s: GameState, seat: FactionId, cardId: string, ask: Ask): Generator<PendingChoice, void, unknown> {
  const f = s.factions[seat]!;
  const card = EVENT_BY_ID.get(cardId);
  if (!card) return;
  if (card.placement === 'common-play-area') {
    s.endDrawsNear += 1;
    log(s, { seat, msg: `executed "The End Draws Near" — placed in common play area (${s.endDrawsNear} total)` });
    yield* endDrawsNearBenefit(s, seat, ask);
    return;
  }
  const applied = yield* applyImmediateEventEffect(s, seat, cardId, ask);
  if (card.placement === 'play-area') {
    if (card.category === 'strategy') {
      const superseded = f.eventCardsInPlay.filter((id) => EVENT_BY_ID.get(id)?.category === 'strategy');
      f.eventCardsInPlay = f.eventCardsInPlay.filter((id) => !superseded.includes(id));
      for (const id of superseded) {
        log(s, { seat, msg: `discarded Strategy Event card "${EVENT_BY_ID.get(id)?.name}" (superseded by "${card.name}")` });
      }
    }
    f.eventCardsInPlay.push(cardId);
    log(s, { seat, msg: `executed Event card "${card.name}" — placed in play area` });
  } else {
    // Every immediate Event card of both modes has an effect in `applyImmediateEventEffect`;
    // `applied === false` can only mean an unknown card id.
    log(s, { seat, msg: `executed Event card "${card.name}"${applied ? '' : ' (unknown card: no effect)'}` });
  }
}

// Regrouping step 8 (p.14): "in clockwise order starting with the first player, each player may
// – if he wishes – choose and execute one of his Event cards ... his remaining Event cards are
// revealed and discarded without effect." Players holding "The End Draws Near" must resolve all
// of them, discarding any other Event cards drawn (except one executed through its own text).
function* playEventCards(s: GameState, ask: Ask): Generator<PendingChoice, void, unknown> {
  const order = [...s.turnOrder.slice(s.turnOrder.indexOf(s.firstPlayer)), ...s.turnOrder.slice(0, s.turnOrder.indexOf(s.firstPlayer))];
  for (const seat of order.length ? order : s.turnOrder) {
    const f = s.factions[seat]!;
    // "If a player is eliminated, all of his Event cards are removed from the game without effect"
    if (f.eliminated) { f.eventCardsHeld = []; continue; }
    if (f.eventCardsHeld.length === 0) continue;
    const endIsNear = f.eventCardsHeld.filter((id) => EVENT_BY_ID.get(id)?.placement === 'common-play-area');
    if (endIsNear.length > 0) {
      // scbw_faq.pdf.txt: "The player would be forced to play all of them. He would then gain the
      // added benefits of one of the cards ... After this, any Event cards left in his hand are
      // discarded."
      f.eventCardsHeld = f.eventCardsHeld.filter((id) => EVENT_BY_ID.get(id)?.placement !== 'common-play-area');
      for (const _ of endIsNear) {
        s.endDrawsNear += 1;
        log(s, { seat, msg: `executed "The End Draws Near" — placed in common play area (${s.endDrawsNear} total)` });
      }
      yield* endDrawsNearBenefit(s, seat, ask);
    } else {
      // Versatile Strategy ("you may execute 2 Event cards during each future Regrouping Phase
      // instead of 1"): decided from the play area's state before any card executes this step.
      const allowance = f.eventCardsInPlay.includes('event-versatile-strategy') ? 2 : 1;
      for (let k = 0; k < allowance && f.eventCardsHeld.length > 0; k++) {
        const opts = f.eventCardsHeld.map((id, i) => ({ id: String(i), label: `${EVENT_BY_ID.get(id)?.name ?? id} — ${EVENT_BY_ID.get(id)?.text ?? ''}` }));
        const pick = yield* ask(seat, 'event-play', `Execute an Event card${allowance > 1 ? ` (${k + 1}/${allowance})` : ''}?`,
          [...opts, { id: 'skip', label: 'Execute none' }], '0');
        if (!pick || pick === 'skip') break;
        const [id] = f.eventCardsHeld.splice(Number(pick), 1);
        yield* executeOneEventCard(s, seat, id!, ask);
      }
    }
    for (const id of f.eventCardsHeld) {
      log(s, { seat, msg: `revealed and discarded Event card "${EVENT_BY_ID.get(id)?.name ?? id}" without effect` });
    }
    f.eventCardsHeld = [];
  }
}

// ---- Leadership cards (base+bw only; sc_bw_rules.pdf.txt p.9-10 + Regrouping step 5) ----

// Current stage derived from the top card of the Event deck (same convention as
// victory.ts `isStageIII`: an exhausted deck is treated as Stage III, the furthest stage).
function currentEventStage(s: GameState): 1 | 2 | 3 {
  const topId = s.eventDraw[0];
  if (topId === undefined) return 3;
  return (EVENT_STAGE_BY_ID.get(topId) ?? 1) as 1 | 2 | 3;
}

// Optional per-seat hook answering a "Choose Leadership cards" pick (headless callers/tests):
// returns the id of the card to pick among `candidates`. Absent (or invalid), the pick is the
// generic 'leadership-card' option choice (interactive seats) or `pickLeadershipCard`'s default.
export interface LeadershipDecisions {
  leadershipCard?: Partial<Record<FactionId, (stage: LeadershipStage, candidates: LeadershipCardDef[]) => string>>;
}
// Regrouping Phase decisions: Leadership picks plus every generic `option` pick (Event cards,
// Strategy cards, Leadership effects, hand-limit discard), keyed by the choice's `context`.
export interface RegroupDecisions extends LeadershipDecisions {
  option?: Partial<Record<FactionId, (seat: FactionId, context: string, options: OptionChoice[]) => string | undefined>>;
}

// "Some Leadership cards have the text 'Place in your play area,' and stay in play for the
// remainder of the game. Leadership cards with the 'Special Victory' or 'Hero' trait also stay in
// play" (p.10); Endless Hunger / Orbital Platform go underneath the Faction Sheet.
const isPersistentLeadership = (c: LeadershipCardDef) =>
  !!c.trait || /Place in your play area|Place this card underneath/.test(c.text);
// StarCraft_rules.pdf.txt Components: "42 transport tokens (7 per faction)".
const leadershipLabel = (c: LeadershipCardDef) => `${c.name}${c.trait ? ` [${c.trait === 'hero' ? 'Hero' : 'Special Victory'}]` : ''} — ${c.text}`;
// BW specific unit-limit areas: a ground-limit area only holds ground units, a flying-limit area
// only flying units (sc_bw_rules.pdf.txt "Hero Tokens": "if the hero is a ground unit and the
// player controls only flying unit limit areas, then he cannot gain the hero").
const limitAllows = (a: AreaState, unitType: string) =>
  a.limitType === 'any' || a.limitType === CATALOG.units[unitType]?.movement;
const hasRoomFor = (a: AreaState, unitType: string) => a.occupants.length < a.unitLimit && limitAllows(a, unitType);
const planetOfArea = (s: GameState, areaId: string) => Object.values(s.planets).find((p) => !!p.areas[areaId]);
const installationInPlay = (s: GameState, seat: FactionId, kind: string) =>
  allAreas(s).some((a) => a.installation?.faction === seat && a.installation.kind === kind);
const unitCost = (t: string) => (CATALOG.units[t]?.cost.minerals ?? 0) + (CATALOG.units[t]?.cost.gas ?? 0);

interface LeadershipCtx { decisions?: RegroupDecisions; isInteractive?: (seat: FactionId) => boolean }

// "Choose Leadership Cards" (Regrouping step 5; p.10): every player still missing a card for the
// current stage chooses one facedown, then all are revealed simultaneously and resolved starting
// with the first player, clockwise. "Subtle Planning" (Event, Stage I): "you may discard this
// card to choose your Leadership card after all other players have revealed theirs" — such
// players choose (in first-player order) only after the reveal. Picks are made one seat at a
// time by the engine but nothing is logged/revealed until every non-Subtle-Planning pick is in.
function* chooseLeadershipStep(s: GameState, ask: Ask, ctx: LeadershipCtx): Generator<PendingChoice, void, unknown> {
  if (s.mode !== 'base+bw') return;
  const stage = currentEventStage(s);
  const needs = new Map<FactionId, LeadershipStage[]>();
  for (const seat of s.turnOrder) {
    const f = s.factions[seat]!;
    if (f.eliminated || !f.leadership) continue;
    const st: LeadershipStage[] = [];
    for (let k = f.leadership.chosenStage + 1; k <= stage; k++) st.push(k as LeadershipStage);
    if (st.length > 0) needs.set(seat, st);
  }
  if (needs.size === 0) return; // "this step of the Regrouping Phase is skipped"
  const order = rotateSeats(s.turnOrder, s.firstPlayer).filter((x) => needs.has(x));
  const late = new Set<FactionId>();
  for (const seat of order) {
    const f = s.factions[seat]!;
    if (!f.eventCardsInPlay.includes('event-subtle-planning')) continue;
    const d = yield* ask(seat, 'subtle-planning',
      'Subtle Planning: discard it to choose your Leadership card after all other players have revealed theirs?',
      [{ id: 'discard', label: 'Discard Subtle Planning (choose after the reveal)' }, { id: 'keep', label: 'Keep it' }], 'keep');
    if (d === 'discard') {
      f.eventCardsInPlay.splice(f.eventCardsInPlay.indexOf('event-subtle-planning'), 1);
      late.add(seat);
      log(s, { seat, msg: `discarded Subtle Planning — will choose a Leadership card after the others are revealed` });
    }
  }
  const picks = new Map<FactionId, LeadershipCardDef[]>();
  const pickFor = function* (seat: FactionId): Generator<PendingChoice, void, unknown> {
    const f = s.factions[seat]!;
    const out: LeadershipCardDef[] = [];
    for (const st of needs.get(seat)!) {
      const used = [...(f.leadership?.chosen ?? []), ...out.map((c) => c.id)];
      const candidates = (LEADERSHIP_CARDS_BY_FACTION_STAGE.get(`${seat}:${st}`) ?? []).filter((c) => !used.includes(c.id));
      if (candidates.length === 0) continue;
      const hookPick = ctx.decisions?.leadershipCard?.[seat]?.(st, candidates);
      let id: string | undefined = candidates.some((c) => c.id === hookPick) ? hookPick : undefined;
      if (!id) {
        id = yield* ask(seat, 'leadership-card', `Choose your Stage ${st === 2 ? 'II' : st === 3 ? 'III' : 'I'} Leadership card`,
          candidates.map((c) => ({ id: c.id, label: leadershipLabel(c) })), pickLeadershipCard(seat, st, used)?.id);
      }
      const card = candidates.find((c) => c.id === id) ?? pickLeadershipCard(seat, st, used);
      if (card) out.push(card);
    }
    picks.set(seat, out);
  };
  for (const seat of order) if (!late.has(seat)) yield* pickFor(seat);
  for (const seat of order) {
    if (late.has(seat)) continue;
    for (const c of picks.get(seat) ?? []) log(s, { seat, msg: `reveals Leadership card "${c.name}" (Stage ${c.stage})` });
  }
  for (const seat of order) {
    if (!late.has(seat)) continue;
    yield* pickFor(seat);
    for (const c of picks.get(seat) ?? []) log(s, { seat, msg: `(Subtle Planning) reveals Leadership card "${c.name}" (Stage ${c.stage})` });
  }
  for (const seat of order) {
    for (const card of picks.get(seat) ?? []) {
      const L = s.factions[seat]!.leadership!;
      L.chosenStage = Math.max(L.chosenStage, card.stage);
      yield* executeLeadershipCard(s, seat, card, ask, ctx);
    }
  }
}

// Gaining a hero (p.10 "Hero Tokens"): take a figure of the hero's type from the unbuilt figures
// (or, if none is left, the player may destroy a friendly unit of that type), place it in any
// friendly area (that can legally hold it) and put a hero token under it. Fenix may instead go
// onto the "Conclave Fleet" card. `areaFilter` narrows the legal areas (Torrasque's return);
// `optional` adds a decline option (Torrasque's "you may").
function* gainHero(
  s: GameState, seat: FactionId, card: LeadershipCardDef, ask: Ask,
  areaFilter?: (a: AreaState) => boolean, optional = false,
): Generator<PendingChoice, boolean, unknown> {
  const type = card.heroUnitType!;
  const f = s.factions[seat]!;
  const legal = (a: AreaState) => (areaFilter ? areaFilter(a) : isFriendly(a, seat));
  const onCard = card.effect === 'fenix' && !!f.leadership?.inPlay.includes(CONCLAVE_FLEET_ID);
  const areas = () => allAreas(s).filter((a) => legal(a) && hasRoomFor(a, type));
  if (unitsInPlay(s, seat, type) >= (CATALOG.units[type]?.figureLimit ?? 0)) {
    // No unbuilt figure: "he is allowed to destroy a friendly unit of the appropriate type".
    const opts: (OptionChoice & { ok: boolean })[] = [];
    for (const a of allAreas(s)) {
      a.occupants.forEach((o, i) => {
        if (o.faction !== seat || o.unitType !== type || o.isHero) return;
        const ok = areas().length > 0 || onCard || (legal(a) && limitAllows(a, type));
        opts.push({ id: `area:${a.id}:${i}`, label: `Destroy the ${type} in ${a.id}`, ok });
      });
    }
    for (const [cardId, units] of Object.entries(f.leadership?.cardUnits ?? {})) {
      units.forEach((o, i) => {
        if (o.unitType === type && !o.isHero) opts.push({ id: `card:${cardId}:${i}`, label: `Destroy the ${type} on ${LEADERSHIP_CARDS_BY_ID.get(cardId)?.name ?? cardId}`, ok: true });
      });
    }
    const valid = opts.filter((o) => o.ok);
    if (valid.length === 0) { log(s, { seat, msg: `${card.name}: no ${type} figure available — the hero is not gained` }); return false; }
    const pick = yield* ask(seat, 'leadership-hero-figure', `${card.name}: all your ${type} figures are built. Destroy one to gain the hero?`,
      [...valid.map(({ id, label }) => ({ id, label })), { id: 'skip', label: 'Do not gain the hero' }], valid[0]!.id);
    if (!pick || pick === 'skip') return false;
    const [kind, where, idx] = splitOptionId(pick);
    if (kind === 'card') f.leadership!.cardUnits![where!]!.splice(Number(idx), 1);
    else { const a = areaByIdIn(s, where!)!; a.occupants.splice(Number(idx), 1); }
    log(s, { seat, msg: `${card.name}: destroys a ${type} to free its figure for the hero` });
  }
  const cands = areas();
  if (cands.length === 0 && !onCard) { log(s, { seat, msg: `${card.name}: no friendly area can hold the hero — it is not gained` }); return false; }
  const own = (a: AreaState) => a.occupants.filter((o) => o.faction === seat).length;
  const fb = [...cands].sort((x, y) => Number(y.base === seat) - Number(x.base === seat) || own(y) - own(x))[0];
  const options: OptionChoice[] = cands.map((a) => ({ id: a.id, label: areaLabel(a) }));
  if (onCard) options.push({ id: `card:${CONCLAVE_FLEET_ID}`, label: 'On your "Conclave Fleet" card' });
  if (optional) options.push({ id: 'skip', label: 'Do not place him' });
  const pick = yield* ask(seat, 'leadership-hero-area', `${card.name}: place the hero (${type}) in which friendly area?`,
    options, fb?.id ?? `card:${CONCLAVE_FLEET_ID}`);
  if (!pick || pick === 'skip') return false;
  const hero = { faction: seat, unitType: type, isHero: true };
  if (pick === `card:${CONCLAVE_FLEET_ID}`) {
    const L = f.leadership!;
    L.cardUnits = L.cardUnits ?? {};
    (L.cardUnits[CONCLAVE_FLEET_ID] = L.cardUnits[CONCLAVE_FLEET_ID] ?? []).push(hero);
    log(s, { seat, msg: `${card.name}: hero ${type} placed on the Conclave Fleet card` });
    return true;
  }
  const target = cands.find((a) => a.id === pick) ?? fb!;
  target.occupants.push(hero);
  log(s, { seat, msg: `${card.name}: hero ${type} placed in ${target.id}` });
  return true;
}

// "Component Limits and Voluntarily Destroying Units" (StarCraft_rules.pdf.txt p.22 sidebar):
// "During the active player's turn, except during a battle, he may voluntarily destroy his own
// units, bases, and transports" (examples: make room under an area's unit limit for a Mobilize
// move; free a plastic figure so it can be rebuilt by a Build order). BW (sc_bw_rules "Mind
// Control"): a Protoss player "may voluntarily destroy units under their control". Exposed as a
// 'destroy' option inside the interactive Build and Mobilize loops (the active player's own
// order, never inside a battle); AI/headless seats never destroy voluntarily. `exclude` keeps
// units already committed to the pending battle out of the list.
function voluntaryDestroyOptions(s: GameState, seat: FactionId, exclude: (o: import('./types').Occupant) => boolean = () => false): OptionChoice[] {
  const opts: OptionChoice[] = [];
  for (const a of allAreas(s)) {
    a.occupants.forEach((o, i) => {
      if (o.faction === seat && !exclude(o)) opts.push({ id: `unit:${a.id}:${i}`, label: `Unit: ${o.unitType}${o.isHero ? ' (hero)' : ''}${o.mindControlledFrom ? ' (mind controlled)' : ''} in ${a.id}` });
    });
    if (a.base === seat) opts.push({ id: `base:${a.id}`, label: `Base in ${a.id}` });
  }
  s.routes.forEach((r, i) => { if (r.transports.includes(seat)) opts.push({ id: `transport:${i}`, label: `Transport on ${r.a} ↔ ${r.b}` }); });
  return opts;
}
function* voluntaryDestroyStep(s: GameState, seat: FactionId, ask: Ask, exclude?: (o: import('./types').Occupant) => boolean): Generator<PendingChoice, void, unknown> {
  const opts = voluntaryDestroyOptions(s, seat, exclude);
  if (opts.length === 0) return;
  const pick = yield* ask(seat, 'voluntary-destroy', 'Voluntarily destroy which of your units, bases or transports?', [...opts, { id: 'skip', label: 'Cancel' }], 'skip');
  if (!pick || pick === 'skip') return;
  if (pick.startsWith('transport:')) {
    const r = s.routes[Number(pick.slice('transport:'.length))];
    if (r && r.transports.includes(seat)) {
      r.transports.splice(r.transports.indexOf(seat), 1);
      log(s, { seat, msg: `voluntarily destroys his transport on ${r.a} ↔ ${r.b}` });
    }
    return;
  }
  const [kind, areaId, idx] = splitOptionId(pick);
  const area = areaByIdIn(s, areaId);
  if (!area) return;
  if (kind === 'base' && area.base === seat) {
    area.base = undefined;
    log(s, { seat, msg: `voluntarily destroys his base in ${area.id}` });
  } else if (kind === 'unit') {
    const o = area.occupants[Number(idx)];
    if (!o || o.faction !== seat) return;
    log(s, { seat, msg: `voluntarily destroys his ${o.unitType} in ${area.id}` });
    yield* destroyUnitsByEffect(s, [{ area, o }], ask);
  }
}

// Destroys every listed (area, occupant) pair, then resolves any "Gantrithor" death trigger
// ("When this hero is destroyed, you may destroy 1 enemy unit, base, or installation on the same
// planet") — Leadership effects are not among the hero immunities (p.10).
function* destroyUnitsByEffect(s: GameState, victims: { area: AreaState; o: import('./types').Occupant }[], ask: Ask): Generator<PendingChoice, void, unknown> {
  const dead: { o: import('./types').Occupant; planetId: string }[] = [];
  for (const { area, o } of victims) {
    dead.push({ o, planetId: planetOfArea(s, area.id)!.id });
    area.occupants = area.occupants.filter((x) => x !== o);
  }
  yield* fireDeathTriggers(s, dead, ask);
}

// Resolves one Leadership card the moment it is revealed (or executed via "Inspiring
// Leadership"): records it, keeps it in play if it says so, and applies its printed effect with
// every "may"/choice exposed as an 'option' choice for the card's owner.
function* executeLeadershipCard(s: GameState, seat: FactionId, card: LeadershipCardDef, ask: Ask, ctx: LeadershipCtx = {}): Generator<PendingChoice, void, unknown> {
  const f = s.factions[seat]!;
  if (!f.leadership) f.leadership = { chosenStage: 0, inPlay: [] };
  const L = f.leadership;
  L.chosen = [...(L.chosen ?? []), card.id];
  const enteringPlay = isPersistentLeadership(card) && !L.inPlay.includes(card.id);
  if (enteringPlay) L.inPlay.push(card.id);
  log(s, { seat, msg: `Leadership (Stage ${card.stage}): ${card.name}` });
  const opponents = () => s.turnOrder.filter((o) => o !== seat && !s.factions[o]!.eliminated && !isTeammate(s, seat, o));

  switch (card.effect) {
    case 'fenix': case 'gantrithor': case 'zeratul': case 'torrasque': case 'the-norad-ii': case 'jim-raynor': case 'sarah-kerrigan': {
      yield* gainHero(s, seat, card, ask);
      if (card.effect === 'the-norad-ii' && f.combatDeck.length > 0) {
        // "Then search your deck for any one Combat card and place it in your hand. Then reshuffle your deck."
        const distinct = [...new Set(f.combatDeck)];
        const value = (id: string) => { const c = combatCardById(id); return c ? (c.reinforcement ? -1 : c.attack + c.defense) : 0; };
        const fb = [...distinct].sort((a, b) => value(b) - value(a))[0]!;
        const pick = yield* ask(seat, 'norad-search', 'The Norad II: take which Combat card from your deck?',
          distinct.map((id) => ({ id, label: cardLabel(id) })), fb);
        const id = pick && f.combatDeck.includes(pick) ? pick : fb;
        f.combatDeck.splice(f.combatDeck.indexOf(id), 1);
        f.hand.push(id);
        f.combatDeck = shuffleReturn(s, f.combatDeck);
        log(s, { seat, msg: `The Norad II: searched the Combat deck for a card, then reshuffled it` });
      }
      if (card.effect === 'sarah-kerrigan') {
        // FAQ: "The Queen of Blades player may immediately take the 'Psionic Storm and Cloaking'
        // cards from her Technology deck and shuffle them into her Combat deck."
        const techId = [...new Set(f.technologyDeck.map((id) => techIdOfCopy(id) ?? id))]
          .find((id) => TECH_BY_ID.get(id)?.name === 'Psionic Storm and Cloaking');
        if (techId) {
          const yes = yield* ask(seat, 'kerrigan-psionic-storm', 'Sarah Kerrigan: research "Psionic Storm and Cloaking" for free?',
            [{ id: 'yes', label: 'Research for free' }, { id: 'no', label: 'Decline' }], 'yes');
          if (yes === 'yes' && purchaseTechnology(s, seat, { free: true, forcedId: techId })) {
            f.combatDeck = shuffleReturn(s, f.combatDeck);
            log(s, { seat, msg: `Sarah Kerrigan: "Psionic Storm and Cloaking" shuffled into the Combat deck for free` });
          }
        }
      }
      break;
    }
    case 'destiny':
      s.skipVictoryChecksRound = s.round;
      break;
    case 'the-will-of-the-conclave':
      L.willOfConclaveRound = s.round + 1;
      break;
    case 'terran-civilization': {
      // "Build a free level 3 Barracks, Factory and Starport" (every level up to 3 the faction
      // does not own yet).
      for (const type of ['barracks', 'factory', 'starport']) {
        for (let lvl = 1; lvl <= 3; lvl++) {
          const id = `terran-${type}-${lvl}`;
          if (CATALOG.buildings[id] && !f.sheet.buildings.includes(id)) applyBuilding(f, id);
        }
      }
      L.terranCivilizationRound = s.round + 1;
      log(s, { seat, msg: `Terran Civilization: free level 3 Barracks, Factory and Starport` });
      break;
    }
    case 'deathblow':
      L.deathblowRound = s.round + 1;
      break;
    case 'make-do-with-little':
      // "Each of your 'Supply' modules are treated as 2 modules": the ones already owned now
      // count double (later ones via applyModule/moduleMultiplier).
      if (enteringPlay) f.sheet.unitBuildLimit += f.sheet.modules.filter((id) => CATALOG.modules[id]?.effect === 'supply+1').length;
      break;
    case 'cerebrate-doggath':
      yield* placeInstallationToken(s, seat, 'cerebrate', ask, card.name);
      break;
    case 'tactical-mastery': {
      // "place them in any 2 areas not already containing conquest points".
      for (let k = 0; k < 2; k++) {
        const cands = allAreas(s).filter((a) => a.yields !== 'conquest' && !a.specialConquest);
        if (cands.length === 0) break;
        const fb = cands.find((a) => isFriendly(a, seat) && a.base === seat) ?? cands.find((a) => isFriendly(a, seat)) ?? cands[0]!;
        const id = yield* ask(seat, 'tactical-mastery-area', `Tactical Mastery: place a special conquest point token (${k + 1}/2) in which area?`,
          cands.map((a) => ({ id: a.id, label: `${planetOfArea(s, a.id)?.name ?? ''} ${areaLabel(a)}` })), fb.id);
        const a = cands.find((x) => x.id === id) ?? fb;
        a.specialConquest = (a.specialConquest ?? 0) + 1;
        log(s, { seat, msg: `Tactical Mastery: special conquest point token placed in ${a.id}` });
      }
      break;
    }
    case 'scorched-earth-policy': {
      for (let k = 0; k < 2; k++) {
        const types = ['battlecruiser', 'siege-tank'].filter((t) => unitsInPlay(s, seat, t) < (CATALOG.units[t]?.figureLimit ?? 0)
          && allAreas(s).some((a) => isFriendly(a, seat) && hasRoomFor(a, t)));
        if (types.length === 0) { log(s, { seat, msg: `Scorched Earth Policy: no Battlecruiser/Siege Tank can be placed` }); break; }
        const t = (yield* ask(seat, 'scorched-earth-unit', `Scorched Earth Policy: place a free Battlecruiser or Siege Tank (${k + 1}/2)`,
          types.map((x) => ({ id: x, label: x === 'battlecruiser' ? 'Battlecruiser' : 'Siege Tank' })), types[0])) ?? types[0]!;
        const cands = allAreas(s).filter((a) => isFriendly(a, seat) && hasRoomFor(a, t));
        const fb = cands.find((a) => a.base === seat) ?? cands[0]!;
        const id = yield* ask(seat, 'scorched-earth-area', `Scorched Earth Policy: place the free ${t} in which friendly area?`,
          cands.map((a) => ({ id: a.id, label: areaLabel(a) })), fb.id);
        const a = cands.find((x) => x.id === id) ?? fb;
        a.occupants.push({ faction: seat, unitType: t as UnitType });
        log(s, { seat, msg: `Scorched Earth Policy: free ${t} placed in ${a.id}` });
      }
      break;
    }
    case 'teeming-spawn': {
      // "Immediately execute a Build order on any planet. Then, take all of your workers from
      // resource cards and permanent resources and place them into your Worker Pool."
      const planets = Object.values(s.planets).filter((p) => factionHasBase(s, seat, p.id) || factionHasPresence(s, seat, p.id));
      if (planets.length > 0) {
        const fb = planets.find((p) => factionHasBase(s, seat, p.id)) ?? planets[0]!;
        const pid = (yield* ask(seat, 'teeming-spawn-planet', 'Teeming Spawn: execute a Build order on which planet?',
          planets.map((p) => ({ id: p.id, label: p.name })), fb.id)) ?? fb.id;
        log(s, { seat, msg: `Teeming Spawn: executes a Build order on ${pid}` });
        yield* resolveBuild(s, seat, pid, { option: ctx.decisions?.option } as ExecutionDecisions, false, ctx.isInteractive?.(seat) ?? false);
      }
      let returned = 0;
      for (const c of [...Object.values(f.resourceCards), ...f.permanentResources]) { returned += c.workers; c.workers = 0; }
      f.workerPool += returned;
      f.unavailableWorkers = Math.max(0, f.unavailableWorkers - returned);
      log(s, { seat, msg: `Teeming Spawn: ${returned} worker(s) returned to the Worker Pool` });
      break;
    }
    case 'the-swarm-flies': {
      // "Destroy up to 1 enemy transport on each navigation route."
      for (const r of s.routes) {
        const enemies = r.transports.filter((t) => t !== seat && !isTeammate(s, seat, t) && !transportsImmune(s, t));
        if (enemies.length === 0) continue;
        const pick = yield* ask(seat, 'swarm-flies', `The Swarm Flies: destroy an enemy transport on ${r.a} ↔ ${r.b}?`,
          [...enemies.map((t) => ({ id: t, label: `${t}'s transport` })), SKIP], enemies[0]);
        if (!pick || pick === SKIP.id || !enemies.includes(pick as FactionId)) continue;
        r.transports.splice(r.transports.indexOf(pick as FactionId), 1);
        log(s, { seat, msg: `The Swarm Flies: destroys ${pick}'s transport on ${r.a} ↔ ${r.b}` });
      }
      break;
    }
    case 'return-to-aiur': {
      const mine = () => s.routes.map((r, i) => ({ r, i })).filter(({ r }) => r.transports.includes(seat));
      const open = () => s.routes.map((r, i) => ({ r, i })).filter(({ r }) => !r.transports.includes(seat));
      const capacity = () => Math.min(open().length, TRANSPORT_TOKENS_PER_FACTION - mine().length);
      // "If you cannot place all 8 you may first voluntarily destroy any number of your transports."
      while (capacity() < 8 && mine().length > 0) {
        const pick = yield* ask(seat, 'return-to-aiur-destroy', 'Return to Aiur: you cannot place all 8 transports — first destroy one of your transports?',
          [...mine().map(({ r, i }) => ({ id: String(i), label: `Destroy your transport on ${r.a} ↔ ${r.b}` })), { id: 'done', label: 'Done destroying' }], 'done');
        const hit = mine().find(({ i }) => String(i) === pick);
        if (!hit) break;
        hit.r.transports.splice(hit.r.transports.indexOf(seat), 1);
        log(s, { seat, msg: `Return to Aiur: voluntarily destroys its transport on ${hit.r.a} ↔ ${hit.r.b}` });
      }
      const present = new Set(Object.values(s.planets).filter((p) => factionHasBase(s, seat, p.id) || factionHasPresence(s, seat, p.id)).map((p) => p.id));
      let placed = 0;
      while (placed < 8 && capacity() > 0) {
        const cands = open();
        const fb = cands.find(({ r }) => present.has(r.a) || present.has(r.b)) ?? cands[0]!;
        const pick = yield* ask(seat, 'return-to-aiur-route', `Return to Aiur: place a transport (${placed + 1}/8) on which navigation route?`,
          [...cands.map(({ r, i }) => ({ id: String(i), label: `${r.a} ↔ ${r.b}${r.kind === 'zaxis' ? ' (z-axis)' : ''}` })), { id: 'done', label: 'Stop placing' }], String(fb.i));
        const hit = cands.find(({ i }) => String(i) === pick);
        if (!hit) break;
        hit.r.transports.push(seat);
        placed++;
      }
      L.transportImmuneRound = s.round + 1;
      log(s, { seat, msg: `Return to Aiur: placed ${placed} transport(s); they cannot be destroyed (except voluntarily) next round` });
      break;
    }
    case 'ultimate-sacrifice': {
      // "Destroy one friendly unit to choose any area on the same planet. Destroy all units in the chosen area."
      const own: { area: AreaState; idx: number; pid: string }[] = [];
      for (const p of Object.values(s.planets)) for (const a of areasOf(p)) a.occupants.forEach((o, idx) => { if (o.faction === seat) own.push({ area: a, idx, pid: p.id }); });
      if (own.length === 0) { log(s, { seat, msg: `Ultimate Sacrifice: no friendly unit to destroy` }); break; }
      const enemyCount = (a: AreaState) => a.occupants.filter((o) => o.faction !== seat && !isTeammate(s, seat, o.faction)).length;
      const ownCount = (a: AreaState) => a.occupants.filter((o) => o.faction === seat).length;
      const bestArea = (pid: string) => [...areasOf(s.planets[pid]!)].sort((x, y) => (enemyCount(y) - ownCount(y)) - (enemyCount(x) - ownCount(x)))[0]!;
      const fbUnit = [...own].sort((x, y) => {
        const gx = enemyCount(bestArea(x.pid)) - ownCount(bestArea(x.pid)); const gy = enemyCount(bestArea(y.pid)) - ownCount(bestArea(y.pid));
        return gy - gx || unitCost(x.area.occupants[x.idx]!.unitType) - unitCost(y.area.occupants[y.idx]!.unitType);
      })[0]!;
      const uid = yield* ask(seat, 'ultimate-sacrifice-unit', 'Ultimate Sacrifice: destroy which friendly unit?',
        own.map(({ area, idx }) => { const o = area.occupants[idx]!; return { id: `${area.id}:${idx}`, label: `${o.unitType}${o.isHero ? ' (hero)' : ''} in ${area.id}` }; }),
        `${fbUnit.area.id}:${fbUnit.idx}`);
      const sac = own.find(({ area, idx }) => `${area.id}:${idx}` === uid) ?? fbUnit;
      const sacrificed = sac.area.occupants[sac.idx]!;
      log(s, { seat, msg: `Ultimate Sacrifice: destroys its ${sacrificed.unitType} in ${sac.area.id}` });
      yield* destroyUnitsByEffect(s, [{ area: sac.area, o: sacrificed }], ask);
      const areas = areasOf(s.planets[sac.pid]!);
      const fbArea = bestArea(sac.pid);
      const aid = yield* ask(seat, 'ultimate-sacrifice-area', `Ultimate Sacrifice: destroy all units in which area of ${sac.pid}?`,
        areas.map((a) => ({ id: a.id, label: `${areaLabel(a)}: ${a.occupants.map((o) => `${o.faction} ${o.unitType}`).join(', ') || 'no units'}` })), fbArea.id);
      const target = areas.find((a) => a.id === aid) ?? fbArea;
      log(s, { seat, msg: `Ultimate Sacrifice: destroys all ${target.occupants.length} unit(s) in ${target.id}` });
      yield* destroyUnitsByEffect(s, target.occupants.map((o) => ({ area: target, o })), ask);
      break;
    }
    case 'psi-disruptor': {
      // "Choose a planet with at least 1 friendly unit on it. All opposing units on the planet
      // must immediately retreat (starting with the first player) to adjacent planet(s). Any
      // units that are unable to retreat are destroyed." Retreat follows the normal retreat rules
      // (p.30): a friendly or empty area of a planet linked by a route carrying one of the
      // retreating player's transports, obeying unit limits.
      const planets = Object.values(s.planets).filter((p) => areasOf(p).some((a) => a.occupants.some((o) => o.faction === seat)));
      if (planets.length === 0) break;
      const opposing = (p: import('./types').PlanetState) => areasOf(p).reduce((n, a) => n + a.occupants.filter((o) => o.faction !== seat && !isTeammate(s, seat, o.faction)).length, 0);
      const fb = [...planets].sort((x, y) => opposing(y) - opposing(x))[0]!;
      const pid = (yield* ask(seat, 'psi-disruptor-planet', 'Psi-Disruptor: choose a planet with at least 1 friendly unit',
        planets.map((p) => ({ id: p.id, label: `${p.name} (${opposing(p)} opposing unit(s))` })), fb.id)) ?? fb.id;
      const planet = s.planets[pid]!;
      log(s, { seat, msg: `Psi-Disruptor: all opposing units on ${planet.name} must retreat` });
      for (const opp of rotateSeats(s.turnOrder, s.firstPlayer)) {
        if (opp === seat || isTeammate(s, seat, opp)) continue;
        const leaving: { area: AreaState; o: import('./types').Occupant }[] = [];
        for (const a of areasOf(planet)) for (const o of a.occupants) if (o.faction === opp) leaving.push({ area: a, o });
        if (leaving.length === 0) continue;
        for (const { area, o } of leaving) area.occupants = area.occupants.filter((x) => x !== o);
        const linked = s.routes.filter((r) => (r.a === pid || r.b === pid) && r.transports.includes(opp)).map((r) => (r.a === pid ? r.b : r.a));
        const destroyed: { area: AreaState; o: import('./types').Occupant }[] = [];
        for (const { area, o } of leaving) {
          const dests = [...new Set(linked)].filter((x) => x !== pid).flatMap((x) => areasOf(s.planets[x]!))
            .filter((a) => friendlyOrEmpty(a, opp) && hasRoomFor(a, o.unitType));
          if (dests.length === 0) { area.occupants.push(o); destroyed.push({ area, o }); continue; }
          const dfb = [...dests].sort((x, y) => Number(y.base === opp) - Number(x.base === opp) || (y.unitLimit - y.occupants.length) - (x.unitLimit - x.occupants.length))[0]!;
          const did = yield* ask(opp, 'psi-disruptor-retreat', `Psi-Disruptor: retreat your ${o.unitType}${o.isHero ? ' (hero)' : ''} from ${area.id} to which area?`,
            dests.map((a) => ({ id: a.id, label: `${planetOfArea(s, a.id)?.name ?? ''} ${areaLabel(a)}` })), dfb.id);
          (dests.find((a) => a.id === did) ?? dfb).occupants.push(o);
        }
        if (destroyed.length > 0) log(s, { seat: opp, msg: `Psi-Disruptor: ${destroyed.length} unit(s) unable to retreat are destroyed` });
        yield* destroyUnitsByEffect(s, destroyed, ask);
      }
      break;
    }
    case 'to-the-bitter-end':
      for (const o of opponents()) {
        const of_ = s.factions[o]!;
        const lost = Math.min(2, of_.conquest);
        of_.conquest -= lost;
        log(s, { seat, msg: `To the Bitter End: ${o} loses ${lost} conquest point(s)` });
      }
      break;
    case 'hasten-the-end': {
      let drawn = 0;
      for (let k = 0; k < 4 && s.eventDraw.length > 0; k++) { f.eventCardsHeld.push(s.eventDraw.shift()!); drawn++; }
      log(s, { seat, msg: `Hasten the End: draws ${drawn} Event card(s)` });
      break;
    }
    case 'subtle-influence': {
      // "Choose a planet on which you have more units than each individual player."
      const count = (p: import('./types').PlanetState, fid: FactionId) => areasOf(p).reduce((n, a) => n + a.occupants.filter((o) => o.faction === fid).length, 0);
      const planets = Object.values(s.planets).filter((p) => count(p, seat) > 0
        && s.turnOrder.every((o) => o === seat || count(p, o) < count(p, seat)));
      if (planets.length === 0) { log(s, { seat, msg: `Subtle Influence: no planet where you have more units than each other player` }); break; }
      const fb = [...planets].sort((x, y) => opponents().reduce((n, o) => n + count(y, o), 0) - opponents().reduce((n, o) => n + count(x, o), 0))[0]!;
      const pid = (yield* ask(seat, 'subtle-influence-planet', 'Subtle Influence: choose a planet (opponents may place at most 1 order there next Planning Phase)',
        planets.map((p) => ({ id: p.id, label: p.name })), fb.id)) ?? fb.id;
      s.subtleInfluence = { seat, planetId: pid, round: s.round + 1 };
      log(s, { seat, msg: `Subtle Influence: opponents may place at most 1 order on ${pid} next Planning Phase` });
      break;
    }
    default:
      // Persistent / passive cards (Khala Devotee, Riches of Aiur, Sons of Korhal, Warp Gate,
      // Overmind, Storage Facilities, Conclave Fleet, Covert Operations, Special Victory cards,
      // Endless Hunger, Orbital Platform, Emperor Arcturus I, Forward Planning, Glimpse the
      // Future) act at their own trigger points elsewhere in the engine.
      break;
  }
}

// "At the start of each Regrouping Phase": The Overmind (+1 CP while its token is in play) and
// Storage Facilities (1 resource token of your choice per Worker Pool worker, max 3).
function* leadershipRegroupStart(s: GameState, ask: Ask): Generator<PendingChoice, void, unknown> {
  if (s.mode !== 'base+bw') return;
  for (const seat of rotateSeats(s.turnOrder, s.firstPlayer)) {
    const f = s.factions[seat]!;
    if (f.eliminated) continue;
    if (factionHasLeadership(f, 'the-overmind') && installationInPlay(s, seat, 'overmind')) {
      f.conquest += 1;
      log(s, { seat, msg: `The Overmind: +1 conquest point (Overmind token in play)` });
    }
    if (factionHasLeadership(f, 'storage-facilities')) {
      const n = Math.min(3, f.workerPool);
      for (let k = 0; k < n; k++) {
        const t = yield* ask(seat, 'storage-facilities-token', `Storage Facilities: take a resource token (${k + 1}/${n})`,
          [{ id: 'minerals', label: 'Mineral token' }, { id: 'gas', label: 'Gas token' }], k % 2 === 0 ? 'minerals' : 'gas');
        f.resourceTokens[t === 'gas' ? 'gas' : 'minerals'] += 1;
      }
      if (n > 0) log(s, { seat, msg: `Storage Facilities: gains ${n} resource token(s)` });
    }
  }
}

// "At the end of each Regrouping Phase": Riches of Aiur (undeplete up to 2 partially depleted
// Resource cards), Warp Gate (move any units from its area to one friendly or empty area on any
// planet), Torrasque (if not in play, may return to an area with a base / Overmind token).
function* leadershipRegroupEnd(s: GameState, ask: Ask): Generator<PendingChoice, void, unknown> {
  if (s.mode !== 'base+bw') return;
  for (const seat of rotateSeats(s.turnOrder, s.firstPlayer)) {
    const f = s.factions[seat]!;
    if (f.eliminated) continue;
    if (factionHasLeadership(f, 'riches-of-aiur')) {
      for (let k = 0; k < 2; k++) {
        const partial = Object.values(f.resourceCards).filter((c) => c.depletion === 'partial');
        if (partial.length === 0) break;
        const pick = yield* ask(seat, 'riches-of-aiur', `Riches of Aiur: undeplete a partially depleted Resource card (${k + 1}/2)?`,
          [...partial.map((c) => ({ id: c.areaId, label: `${c.areaId} (${c.type} ${c.capacity})` })), { id: 'skip', label: 'Stop' }], partial[0]!.areaId);
        const c = partial.find((x) => x.areaId === pick);
        if (!c) break;
        c.depletion = 'none';
        const a = areaByIdIn(s, c.areaId);
        if (a) a.depletion = 'none';
        log(s, { seat, msg: `Riches of Aiur: undepletes ${c.areaId}` });
      }
    }
    if (factionHasLeadership(f, 'warp-gate')) {
      const gate = allAreas(s).find((a) => a.installation?.faction === seat && a.installation.kind === 'warp-gate');
      const units = gate ? gate.occupants.filter((o) => o.faction === seat) : [];
      if (gate && units.length > 0) {
        const dests = allAreas(s).filter((a) => a !== gate && friendlyOrEmpty(a, seat) && units.some((o) => hasRoomFor(a, o.unitType)));
        const did = yield* ask(seat, 'warp-gate-move', `Warp Gate: move units from ${gate.id} to one friendly or empty area?`,
          [...dests.map((a) => ({ id: a.id, label: `${planetOfArea(s, a.id)?.name ?? ''} ${areaLabel(a)}` })), SKIP], SKIP.id);
        const dest = dests.find((a) => a.id === did);
        if (dest) {
          let moved = 0;
          for (;;) {
            const movable = gate.occupants.filter((o) => o.faction === seat && hasRoomFor(dest, o.unitType));
            if (movable.length === 0) break;
            const pick = yield* ask(seat, 'warp-gate-unit', `Warp Gate: move which unit to ${dest.id}?`,
              [...movable.map((o, i) => ({ id: String(i), label: `${o.unitType}${o.isHero ? ' (hero)' : ''}` })), { id: 'done', label: 'Done' }], '0');
            const o = movable[Number(pick)];
            if (pick === 'done' || !o) break;
            gate.occupants = gate.occupants.filter((x) => x !== o);
            dest.occupants.push(o);
            moved++;
          }
          log(s, { seat, msg: `Warp Gate: moved ${moved} unit(s) from ${gate.id} to ${dest.id}` });
        }
      }
    }
    if (factionHasLeadership(f, 'torrasque')) {
      const card = LEADERSHIP_CARDS_BY_ID.get('leadership-overmind-torrasque')!;
      const inPlay = allAreas(s).some((a) => a.occupants.some((o) => o.isHero && o.unitType === card.heroUnitType && (o.mindControlledFrom ?? o.faction) === seat));
      if (!inPlay) {
        yield* gainHero(s, seat, card, ask,
          (a) => friendlyOrEmpty(a, seat) && (a.base === seat || (a.installation?.faction === seat && a.installation.kind === 'overmind')), true);
      }
    }
  }
}

// Interactive post-galaxy-setup placements (starting transports, Overmind / Warp Gate tokens,
// Storage Facilities tokens): the same session protocol as beginRegroup, run on a game created
// by `finalizeGalaxySetup(..., { deferSetupPlacement: true })`.
export function beginLeadershipSetup(s: GameState, decisions: Pick<RegroupDecisions, 'option'> | undefined, humanSeats: HumanSeats): ExecutionSession {
  const human = humanPredicate(humanSeats);
  const working = clone(s);
  return driveSession(setupPlacementSteps(working, makeAsk(decisions, human)), working);
}

// ---- Regrouping phase ----

// Synchronous Regrouping (headless/AI/tests): every choice uses its hook or default.
export function runRegroup(s: GameState, decisions?: RegroupDecisions): GameState {
  const next = clone(s);
  const r = regroupSteps(next, decisions, () => false).next();
  if (!r.done) throw new Error('runRegroup: unexpected pause with no interactive seats — this is an engine bug');
  return r.value;
}

// Interactive Regrouping: same session/resume protocol as beginExecution/resumeExecution.
export function beginRegroup(s: GameState, decisions: RegroupDecisions | undefined, humanSeats: HumanSeats): ExecutionSession {
  const human = humanPredicate(humanSeats);
  const working = clone(s);
  return driveSession(regroupSteps(working, decisions, human), working);
}

// Regrouping Phase steps 1-3 (StarCraft_rules.pdf.txt p.14; same steps in sc_bw_rules.pdf.txt
// p.20). A teammate is an enemy "for all game purposes" (Team Play variant), so every check below
// compares factions only.
export function regroupBasesTransportsAndResources(next: GameState): void {
  // 1. Destroy Bases and Transports. "First, if any player has units present in an area
  // containing an opponent's base, that base is destroyed" (installations: "destroyed in the same
  // manner as bases", sc_bw_rules.pdf.txt p.9). "Then, if any transport on the board does not have
  // at least one friendly base on either of the two planets connected to the navigation route it
  // occupies ... it is destroyed."
  for (const p of Object.values(next.planets)) {
    for (const a of areasOf(p)) {
      if (a.base && a.occupants.some((o) => o.faction !== a.base)) {
        log(next, { msg: `base of ${a.base} destroyed in ${a.id}` });
        a.base = undefined;
      }
      if (a.installation && a.occupants.some((o) => o.faction !== a.installation!.faction)) {
        log(next, { msg: `${a.installation.faction}'s installation destroyed in ${a.id}` });
        a.installation = undefined;
      }
    }
  }
  const baseOn = (seat: FactionId, planetId: string) => {
    const p = next.planets[planetId];
    return !!p && areasOf(p).some((a) => a.base === seat);
  };
  for (const r of next.routes) {
    const kept = r.transports.filter((t) => transportsImmune(next, t) || baseOn(t, r.a) || baseOn(t, r.b));
    for (const t of r.transports.filter((x) => !kept.includes(x))) log(next, { seat: t, msg: `transport on ${r.a} ↔ ${r.b} destroyed (no friendly base on either planet)` });
    if (kept.length !== r.transports.length) r.transports = r.transports.filter((t) => kept.includes(t));
  }
  const planetOf = new Map<string, string>();
  for (const p of Object.values(next.planets)) for (const a of areasOf(p)) planetOf.set(a.id, p.id);
  // 2. Lose Resource Cards: no base on the card's planet, or an enemy unit or base in its area.
  // "If there are any workers present on a Resource card when it is lost, those workers are
  // immediately destroyed." Depleted cards are already out of the game.
  for (const seat of next.turnOrder) {
    const f = next.factions[seat]!;
    for (const [areaId, c] of Object.entries(f.resourceCards)) {
      if (c.depletion === 'depleted') continue;
      const pid = planetOf.get(areaId);
      const area = pid ? next.planets[pid]!.areas[areaId] : undefined;
      const enemyThere = !!area && (area.occupants.some((o) => o.faction !== seat) || (area.base !== undefined && area.base !== seat));
      if (pid && baseOn(seat, pid) && !enemyThere) continue;
      delete f.resourceCards[areaId];
      if (c.workers > 0) {
        f.unavailableWorkers = Math.max(0, f.unavailableWorkers - c.workers);
        log(next, { seat, msg: `${c.workers} worker(s) on the lost Resource card ${areaId} are destroyed` });
      }
      log(next, { seat, msg: `loses the Resource card for ${areaId}` });
    }
  }
  // 3. Gain Resource Cards: "For each planet on which a player has a base, he gains the Resource
  // card for every friendly area on that planet ... If a player is the only player on the planet
  // with a base, he also takes the Resource card for each empty area on the planet." A card for a
  // partially depleted area is gained with that side faceup; a depleted area has no card left.
  const held = (areaId: string) => next.turnOrder.some((x) => { const c = next.factions[x]!.resourceCards[areaId]; return !!c && c.depletion !== 'depleted'; });
  for (const seat of next.turnOrder) {
    const f = next.factions[seat]!;
    if (f.eliminated) continue;
    for (const p of Object.values(next.planets)) {
      if (!baseOn(seat, p.id)) continue;
      const soleBase = areasOf(p).every((a) => !a.base || a.base === seat);
      for (const a of areasOf(p)) {
        if ((a.yields !== 'minerals' && a.yields !== 'gas') || a.depletion === 'depleted' || held(a.id)) continue;
        const friendly = isFriendly(a, seat);
        const empty = a.occupants.length === 0 && !a.base;
        if (!friendly && !(empty && soleBase)) continue;
        f.resourceCards[a.id] = { areaId: a.id, type: a.yields, capacity: a.amount, workers: 0, depletion: a.depletion ?? 'none', permanent: false };
        log(next, { seat, msg: `gains the Resource card for ${a.id}` });
      }
    }
  }
}

function* regroupSteps(next: GameState, decisions: RegroupDecisions | undefined, isInteractive: (seat: FactionId) => boolean): Generator<PendingChoice, GameState, unknown> {
  const ask = makeAsk(decisions, isInteractive);
  next.phase = 'regrouping';
  // Leadership "At the start of each Regrouping Phase" effects (The Overmind, Storage Facilities).
  yield* leadershipRegroupStart(next, ask);

  // Progressive Strategy / Industrial Strategy / Specialized Strategy (Strategy Event cards,
  // "At the start of each Regrouping Phase"): resolved here, before the rest of the phase's own
  // steps, matching their printed trigger timing. Each "may"/"choose" is the player's decision.
  // Simultaneous triggers resolve "in clockwise order from the first player" (p.31).
  for (const seat of rotateSeats(next.turnOrder, next.firstPlayer)) {
    const f = next.factions[seat]!;
    if (f.eliminated) continue;
    if (f.eventCardsInPlay.includes('event-progressive-strategy') && next.eventDraw.length > 0) {
      const yes = yield* ask(seat, 'strategy-progressive', 'Progressive Strategy: draw the top card of the Event deck?',
        [{ id: 'yes', label: 'Draw' }, { id: 'no', label: 'Don\'t draw' }], 'yes');
      if (yes === 'yes') {
        const drawn = next.eventDraw.shift()!;
        f.eventCardsHeld.push(drawn);
        log(next, { seat, msg: `Progressive Strategy draws "${EVENT_BY_ID.get(drawn)?.name}" from the Event deck` });
      }
    }
    if (f.eventCardsInPlay.includes('event-industrial-strategy') && f.resourceTokens.minerals >= 1 && f.resourceTokens.gas >= 1) {
      const yes = yield* ask(seat, 'strategy-industrial', 'Industrial Strategy: spend 1 mineral + 1 gas for 1 conquest point?',
        [{ id: 'yes', label: 'Spend' }, { id: 'no', label: 'Don\'t spend' }], 'yes');
      if (yes === 'yes') {
        f.resourceTokens.minerals -= 1; f.resourceTokens.gas -= 1;
        f.conquest += 1;
        log(next, { seat, msg: `Industrial Strategy spends 1 mineral + 1 gas for 1 conquest point` });
      }
    }
    if (f.eventCardsInPlay.includes('event-specialized-strategy')) {
      // "Choose up to 2 Combat cards from your discard pile or deck and add them to your hand."
      // Default: the highest-value (attack+defense) cards, discard pile first on ties.
      let added = 0;
      for (let k = 0; k < 2; k++) {
        const pool = [
          ...f.combatDiscard.map((id, i) => ({ id, key: `discard:${i}` })),
          ...f.combatDeck.map((id, i) => ({ id, key: `deck:${i}` })),
        ];
        const value = (id: string) => { const c = combatCardById(id); return c ? (c.reinforcement ? -1 : c.attack + c.defense) : 0; };
        const best = [...pool].sort((a, b) => value(b.id) - value(a.id))[0];
        const pick = yield* ask(seat, 'strategy-specialized', `Specialized Strategy: add a Combat card to your hand (${k + 1}/2)`,
          [...pool.map((x) => ({ id: x.key, label: `${x.key.startsWith('discard') ? 'Discard' : 'Deck'}: ${cardLabel(x.id)}` })), { id: 'skip', label: 'Stop' }],
          best?.key ?? 'skip');
        const sel = pool.find((x) => x.key === pick);
        if (!sel) break;
        if (sel.key.startsWith('discard')) f.combatDiscard.splice(Number(sel.key.split(':')[1]), 1);
        else f.combatDeck.splice(Number(sel.key.split(':')[1]), 1);
        f.hand.push(sel.id);
        added++;
      }
      if (added > 0) log(next, { seat, msg: `Specialized Strategy adds ${added} Combat card(s) to hand` });
    }
  }
  regroupBasesTransportsAndResources(next);
  applyContinuousChecks(next);

  // 4. Retrieve workers.
  for (const f of Object.values(next.factions)) {
    f.workerPool += f.unavailableWorkers;
    f.unavailableWorkers = 0;
    for (const c of Object.values(f.resourceCards)) c.workers = 0;
    for (const c of f.permanentResources) c.workers = 0;
    f.orders.defendUsed = false; // BW: one Defend order per planning phase, refreshed each round
    f.orders.defendPlanet = undefined;
    f.rechargeUsedThisActionPhase = false; // "Recharge" depletion token clears at end of action phase
    f.orders.specialPool = 0; // BW: special order tokens "returned to unused pile" at this step
  }

  // 5. Choose Leadership cards (base+bw; sc_bw_rules.pdf.txt p.10/p.20).
  yield* chooseLeadershipStep(next, ask, { decisions, isInteractive });

  // 6. Gain conquest points for controlled conquest areas (incl. Tactical Mastery's special
  // conquest point tokens: "considered to provide 1 conquest point", FAQ: as if printed).
  for (const p of Object.values(next.planets)) {
    for (const a of areasOf(p)) {
      const cp = (a.yields === 'conquest' ? a.amount : 0) + (a.specialConquest ?? 0);
      if (cp === 0) continue;
      // Controlled = friendly and free of enemies; an installation alone grants control (BW p.9).
      const owner = next.turnOrder.find((seat) => !next.factions[seat]!.eliminated && controlsArea(a, seat));
      if (owner) next.factions[owner]!.conquest += cp;
    }
  }

  applyContinuousChecks(next);

  // "Destiny" (Leadership, Aldaris Stage III): "The 'Check for Special Victory' and 'Check for
  // Normal Victory' steps of this Regrouping Phase are skipped."
  const skipChecks = next.skipVictoryChecksRound === next.round;
  if (skipChecks) log(next, { msg: `Destiny: the victory checks of this Regrouping Phase are skipped` });

  // 7. Check for Normal Victory.
  const outcome = skipChecks ? { over: false as const } : checkVictory(next);
  if (outcome.over) {
    next.winner = outcome.winner;
    log(next, { msg: `game over (${outcome.kind}) — winner ${JSON.stringify(outcome.winner)}` });
    return next;
  }

  // 8. Check for Special Victory.
  const special = skipChecks ? { over: false as const } : checkSpecialVictory(next);
  if (special.over) {
    next.winner = special.winner;
    if (typeof special.winner === 'string') {
      log(next, { seat: special.winner, msg: `Special victory objective met in Stage III: ${SPECIAL_VICTORY_TEXT[special.winner] ?? 'see the faction\'s objective'}` });
    } else {
      log(next, { msg: 'Team special victory: a team member met its Special Victory objective in Stage III' });
    }
    log(next, { msg: `game over (${special.kind}) — winner ${JSON.stringify(special.winner)}` });
    return next;
  }

  // 8. Play Event Cards.
  yield* playEventCards(next, ask);
  const endgame = checkEndgameVictory(next);
  if (endgame.over) {
    next.winner = endgame.winner;
    log(next, { msg: `game over (${endgame.kind}) — winner ${JSON.stringify(endgame.winner)}` });
    return next;
  }

  // 9. Discard Combat Cards down to hand limit (StarCraft_rules.pdf.txt p.14 step 9: 6 normally,
  // 8 for Terran, +1 per active "Hand limit +1" play-area technology). No decision hook exists
  // for this (same convention as the Strategy Event cards above) — greedy default discards the
  // player's least valuable cards first (lowest printed attack+defense, Reinforcement cards
  // first since they're worthless standalone).
  for (const seat of next.turnOrder) {
    const f = next.factions[seat]!;
    if (f.eliminated) continue;
    const limit = handLimitOf(f);
    if (f.hand.length <= limit) continue;
    while (f.hand.length > limit) {
      let worstIdx = 0; let worstScore = Infinity;
      for (let i = 0; i < f.hand.length; i++) {
        const c = combatCardById(f.hand[i]!);
        const score = c ? (c.reinforcement ? -1 : c.attack + c.defense) : 0;
        if (score < worstScore) { worstScore = score; worstIdx = i; }
      }
      const pick = yield* ask(seat, 'hand-discard', `Discard down to your hand limit (${f.hand.length}/${limit}): choose a card to discard`,
        f.hand.map((id, i) => ({ id: String(i), label: cardLabel(id) })), String(worstIdx));
      const [discarded] = f.hand.splice(Number(pick ?? worstIdx), 1);
      if (discarded) f.combatDiscard.push(discarded);
    }
    log(next, { seat, msg: `discards down to hand limit (${limit})` });
  }

  // Leadership "At the end of each Regrouping Phase" effects (Riches of Aiur, Warp Gate, Torrasque).
  yield* leadershipRegroupEnd(next, ask);

  // 10. Pass first player, advance round, back to planning.
  // "passes it to the player on his left" — eliminated players no longer take part.
  const i = next.turnOrder.indexOf(next.firstPlayer);
  for (let k = 1; k <= next.turnOrder.length; k++) {
    const cand = next.turnOrder[(i + k) % next.turnOrder.length]!;
    if (!next.factions[cand]!.eliminated) { next.firstPlayer = cand; break; }
  }
  next.round += 1;
  next.phase = 'planning';
  return next;
}

// Silence "unused" for helpers kept for symmetry / M1 use.
void adjacentPlanets; // kept for M1 mobilize (transport-linked movement between planets)
