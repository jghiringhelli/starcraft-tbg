// Engine entity + state types for StarCraft: The Board Game (base + Brood War).
// Source of truth: docs/spec/core-model.md. No logic lives in this file.

export type Race = 'terran' | 'protoss' | 'zerg';
export type Expansion = 'base' | 'bw';
export type Mode = 'base' | 'base+bw';

// Optional, off-by-default variants that players may toggle at setup (spec: fidelity is
// preserved because every rule stays exactly as printed unless a house rule is explicitly
// enabled; house rules only ever relax/replace a rule, never fabricate new mechanics). Each id
// documents the exact printed rule it modifies and the well-known community reasoning behind
// the variant, so this list should only grow with similarly well-attested variants.
//
// 'aldaris-balanced': community-documented balance fix for the Aldaris (Protoss) special
// victory objective (StarCraft_rules.pdf.txt p.15-16, "The Aldaris Special Objective";
// BGG threads 614081 "Aldaris - Special Victory", 386923 "Aldaris Reloaded", 1301625
// "Special Victory Conditions: Give conquest points..."). As printed, while Aldaris is in
// play: (a) every other faction's Normal Victory threshold is raised from 15 to 20 conquest
// points (30->40 in Team Play), and (b) only Aldaris can win an End-game Victory ("The End
// Draws Near" x2+) — Aldaris wins outright regardless of anyone else's conquest points. With
// this house rule enabled, both exceptions are removed: all factions use the standard 15/30
// threshold, and End-game Victory is decided by the normal most-conquest-points tiebreak for
// every faction including Aldaris. Off by default (the printed rule is used as-is).
export type HouseRuleId = 'aldaris-balanced';

export type FactionId =
  | 'raynor'   // Terran (blue)
  | 'mengsk'   // Terran (red)
  | 'tassadar' // Protoss (yellow)
  | 'aldaris'  // Protoss (orange)
  | 'kerrigan' // Zerg (purple) — Queen of Blades
  | 'overmind';// Zerg (green)

export type PlanetId = string;
export type AreaId = string;   // `${PlanetId}:${slot}`
export type RouteId = string;
export type UnitType = string;
export type CardId = string;
export type EventCardId = string;
export type BuildingId = string;
export type ModuleId = string;
export type EffectKey = string;

export type OrderKind = 'build' | 'mobilize' | 'research' | 'defend';
export type Phase = 'planning' | 'execution' | 'regrouping';

// Provenance tags let a stateless reader trust (or distrust) each datum, per root §1/§5.
export type Provenance = 'rulebook' | 'owner-verified' | 'placeholder' | 'paraphrase';
export interface Meta { provenance: Provenance; source: string; notes?: string[]; }

// ---- Catalog (immutable data from src/data) ----

export interface UnitDef {
  type: UnitType;
  race: Race;
  expansion: Expansion;
  movement: 'ground' | 'flying';
  canTargetGround: boolean;
  canTargetFlying: boolean;
  support: number;                 // support value added to a friendly front-line unit
  assist: boolean;                 // assist units are never front-line
  cost: { minerals: number; gas: number };
  // Faction Sheet "Technology Required Units": never unlocked by a building; only built via the
  // Technology card that names it (Guardian, Devourer, Lurker, Infested Terran, Archon, Dark Archon).
  techRequired: boolean;
  keywords: EffectKey[];           // e.g. 'cloaking', 'sacrifice', 'collateral-damage'
  // Component Limits (StarCraft_rules.pdf.txt p.21-22, "Component Limits and Voluntarily
  // Destroying Units"): "players are actually limited by the number of components provided...
  // When a unit is destroyed, it is returned to its owner's pile of unused components, wherefrom
  // it may be built again." This is the physical plastic-figure count each faction owns for this
  // unit type (per-faction, not shared across the two factions of a race) — a hard cap on how
  // many may exist simultaneously anywhere on the map, distinct from the per-area `unitLimit`
  // and per-Build-order `unitBuildLimit`. Sourced from the official box component lists (base
  // game retailer listing + sc_bw_rules.pdf.txt p.1-2 component breakdown for Brood War units).
  figureLimit: number;
  meta: Meta;
}

export interface BuildingDef {
  id: BuildingId; race: Race; expansion: Expansion;
  buildingType: string;            // slot on the faction sheet (barracks / factory / starport / ...)
  level: 1 | 2 | 3;
  editions: ('base' | 'base+bw')[]; // game modes whose token set contains this building
  unlocks: UnitType[];             // unit types this building level allows
  cost: { minerals: number; gas: number };
  meta: Meta;
}

export interface ModuleDef {
  id: ModuleId; race: Race; expansion: Expansion;
  kind: 'supply' | 'rnd' | 'air-support' | 'defensive' | 'assist' | 'offensive';
  cost: { minerals: number; gas: number };
  effect: EffectKey;
  tokens: number;                  // copies of this module per faction (component limit)
  meta: Meta;
}

export interface FactionDef {
  id: FactionId; race: Race; color: string; leader: string;
  startBuildLimit: number;         // Terran/Protoss = 2; Zerg derived from building types
  handLimit: number;               // Terran = 8 else 6
  startBuilding: BuildingId;       // pre-printed level-1 building
  specialObjective: EffectKey;     // base-game special victory objective (paraphrased)
  meta: Meta;
}

export interface Catalog {
  units: Record<UnitType, UnitDef>;
  buildings: Record<BuildingId, BuildingDef>;
  modules: Record<ModuleId, ModuleDef>;
  factions: Record<FactionId, FactionDef>;
}

// ---- Mutable game state (see core-model.md §1) ----

export interface Occupant {
  faction: FactionId;
  unitType: UnitType;
  isHero?: boolean;
  mindControlledFrom?: FactionId;  // BW: original owner of a Mind-Controlled unit (`faction` = controller)
}

export interface AreaState {
  id: AreaId;
  slot: number;
  yields: 'minerals' | 'gas' | 'conquest' | 'none';
  amount: number;                  // resource capacity or conquest value
  unitLimit: number;
  limitType: 'any' | 'ground' | 'flying';  // BW specific-limit areas
  strategic: boolean;              // BW gold-hexagon area
  occupants: Occupant[];
  base?: FactionId;
  installation?: { faction: FactionId; kind: string };  // BW
  // BW Defend order (sc_bw_rules.pdf.txt "The Defend Order Token" p.4/29): a Guard token placed
  // here when the owner resolves a Defend order. Discardable (once, for the whole battle) by the
  // defending owner for +2 health in every skirmish; also discarded outright if the owner loses
  // control of the area.
  guard?: FactionId;
  depletion: 'none' | 'partial' | 'depleted';
  // "Tactical Mastery" (Leadership, Mengsk Stage II): special conquest point tokens placed here
  // ("considered to provide 1 conquest point in addition to any other resources or benefits";
  // FAQ: treated as printed in the area, never removed or moved).
  specialConquest?: number;
}

export interface PlanetState {
  id: PlanetId;
  name: string;                    // paraphrase/placeholder id, never verbatim art
  areas: Record<AreaId, AreaState>;
  orderStack: PlacedOrder[];       // top of array = top of stack (executed first)
  large: boolean;                  // BW "Moria"
}

export interface RouteState {
  id: RouteId;
  a: PlanetId; b: PlanetId;
  kind: 'normal' | 'zaxis';
  transports: FactionId[];         // ≤1 per faction
}

export interface PlacedOrder {
  faction: FactionId;
  kind: OrderKind;
  special: boolean;                // gold order
  // "The Sons of Korhal" (Leadership, Mengsk Stage I): the Star order token. `kind` is only a
  // placeholder while face down — the owner picks Mobilize/Research/Build (and special or not)
  // when it is executed.
  star?: boolean;
}

export interface ResourceCardState {
  areaId: AreaId | 'permanent';
  type: 'minerals' | 'gas';
  capacity: number;
  workers: number;                 // assigned this round
  // Force Mining (economy.md §1): 'none' -> 'partial' (1st force-mine, +1 resource) ->
  // 'depleted' (2nd force-mine, +1 resource then the card is permanently removed from play —
  // 'permanent' cards can never reach 'partial'/'depleted', they are never force-mineable).
  depletion: 'none' | 'partial' | 'depleted';
  permanent: boolean;
}

export interface FactionSheet {
  buildings: BuildingId[];
  modules: ModuleId[];
  unitBuildLimit: number;
  handLimit: number;
}

export interface FactionState {
  id: FactionId;
  race: Race;
  leader: string;
  combatDeck: CardId[];
  combatDiscard: CardId[];
  hand: CardId[];
  technologyDeck: CardId[];
  workerPool: number;
  unavailableWorkers: number;
  resourceCards: Record<AreaId, ResourceCardState>;
  permanentResources: [ResourceCardState, ResourceCardState];
  sheet: FactionSheet;
  // `defendUsed`: BW Defend order tokens are a separate pool from standard orders ("Each player
  // may only execute one Defend order per planning phase" — sc_bw_rules.pdf.txt p.29); reset to
  // false each round in runRegroup. `defendPlanet`: the planet this Planning Phase's Defend order
  // was placed on (it counts as an order token on that planet for "Subtle Influence").
  orders: { standardAvail: number; specialAvail: number; specialPool: number; defendUsed: boolean; defendPlanet?: string };
  // "Recharge" keyword (sc_bw_rules.pdf.txt p.7): a Reinforcement Technology card that would be
  // discarded may instead be returned to hand, once per action phase, for factions with an
  // active Recharge-granting play-area tech (Khaydarin Core/Improved Reactors/Gamete Meiosis).
  // Tracked as a per-faction depletion flag, reset to false each round in runRegroup (the rule's
  // "end of the action phase" boundary).
  rechargeUsedThisActionPhase: boolean;
  eventCardsHeld: EventCardId[];
  eventCardsInPlay: EventCardId[]; // executed Event cards with placement:'play-area' (p.15, step 8)
  technologyInPlay: CardId[];      // 'place in your play area' technology cards (never drawn)
  resourceTokens: { minerals: number; gas: number }; // BW stockpile tokens
  conquest: number;
  leadership?: LeadershipState; // base+bw
  // Per-Planning-Phase bookkeeping (reset when the phase starts): free orders (Cerebrate
  // Doggath), second orders of a turn (Will of the Conclave), extra orders granted by
  // "Preemptive Action" / "Unexpected Action" (`bonus`), the Star order token (Sons of Korhal),
  // and the pending optional placements.
  planning?: {
    round: number; free: number; extra: number; bonus?: number;
    cerebratePending?: boolean; extraPending?: boolean; starPlaced?: boolean;
    preemptivePending?: boolean; unexpectedPending?: boolean; unexpectedDone?: boolean;
  };
  eliminated: boolean;
}

// Brood War Leadership cards (sc_bw_rules.pdf.txt p.9-10) held by one faction. Everything here is
// plain JSON (GameState must stay serializable).
export interface LeadershipState {
  chosenStage: number;
  // Cards that physically remain in play ("Place in your play area", Special Victory, Hero, and
  // the Stage I cards placed under the Faction Sheet / used at setup). One-time cards are removed
  // from the game once resolved and are only listed in `chosen`.
  inPlay: EffectKey[];
  // Every Leadership card this faction has chosen/executed, in order (Inspiring Leadership:
  // "one of your unused Stage II Leadership cards").
  chosen?: string[];
  // Units stored on a Leadership card ("Conclave Fleet", "Covert Operations"), keyed by card id.
  cardUnits?: Record<string, Occupant[]>;
  // Round number of the Planning/Action Phase a "during the next ..." card applies to.
  willOfConclaveRound?: number;      // The Will of the Conclave (next Planning Phase)
  terranCivilizationRound?: number;  // Terran Civilization (next Action Phase)
  deathblowRound?: number;           // Deathblow (next Action Phase)
  transportImmuneRound?: number;     // Return to Aiur (next round)
}

export type ChoiceKind =
  | 'assign-support' | 'retreat-target' | 'splash-target'
  | 'force-mine' | 'build-selection' | 'skirmish-cards' | 'event-play';

export interface Choice {
  kind: ChoiceKind;
  seat: FactionId;
  context: Record<string, unknown>;
}

// `publicMsg`: what every other player sees when `msg` names something secret to `seat` (a
// face-down order token, StarCraft_rules.pdf.txt p.11 "placing it facedown").
export interface LogEntry { round: number; phase: Phase; seat?: FactionId; msg: string; publicMsg?: string; }

export interface GameState {
  mode: Mode;
  rngState: number;
  round: number;
  phase: Phase;
  firstPlayer: FactionId;
  turnOrder: FactionId[];
  activeSeat: FactionId;
  factions: Record<FactionId, FactionState>;
  planets: Record<PlanetId, PlanetState>;
  routes: RouteState[];
  /** Where each planet tile lies on the table and its orientation (galaxyGeometry.ts); absent in
   * hand-built test states. */
  galaxyLayout?: import('./galaxyGeometry').GalaxyLayout;
  eventDraw: EventCardId[];
  endDrawsNear: number;            // count of "The End Draws Near" in common play area
  pendingChoice?: Choice;
  log: LogEntry[];
  winner?: FactionId | FactionId[];
  // Team Play variant (StarCraft_rules.pdf.txt "Team Play Variant", 4- or 6-player games only):
  // maps each seat to its team number. Absent entirely in standard (non-team) games. Teams are
  // always size 2 per the rulebook ("divides the players into teams of two players each").
  teams?: Partial<Record<FactionId, number>>;
  // Optional variant toggles chosen at setup (see `HouseRuleId`); absent/empty means fully
  // faithful, no-house-rules play (the default).
  houseRules?: HouseRuleId[];
  // Live view of the battle currently being resolved (present only mid-battle) and a copy of the
  // most recently finished one, so the UI can render the combat window (skirmish columns, played
  // cards face-down/face-up, final values). Pure data — the engine never reads it back.
  battle?: BattleView;
  lastBattle?: BattleView;
  // "Destiny" (Leadership, Aldaris Stage III): the Regrouping Phase round whose normal/special
  // victory checks are skipped.
  skipVictoryChecksRound?: number;
  // "Subtle Influence" (Leadership, Kerrigan Stage III): during Planning Phase `round`, each
  // opponent of `seat` may place at most 1 order token on `planetId`.
  subtleInfluence?: { seat: FactionId; planetId: PlanetId; round: number };
}

// Cards one side committed to one skirmish. `cardId` is known to the engine from the moment it
// is played, but the UI must only show it once `revealed` (the opponent sees only `count`).
export interface SkirmishSideCards {
  cardId?: string;
  fromDeck: boolean;
  reinforcementId?: string;
  revealed: boolean;
  // Reinforcement cards discarded at reveal (singleton/ineligible) — public once revealed.
  discarded?: string[];
}
export interface SkirmishResultView {
  attAttack: number; attHealth: number; defAttack: number; defHealth: number;
  attMajor: boolean; defMajor: boolean;
  attFrontDestroyed: boolean; defFrontDestroyed: boolean;
}
export interface SkirmishView {
  att: { unitType: UnitType; isHero?: boolean };
  def: { unitType: UnitType; isHero?: boolean };
  attSupport: UnitType[];
  defSupport: UnitType[];
  attCards?: SkirmishSideCards;
  defCards?: SkirmishSideCards;
  result?: SkirmishResultView;
}
export type BattleStage = 'start' | 'pairing' | 'support' | 'attackerCards' | 'defenderCards' | 'resolving' | 'done';
export interface BattleView {
  id: number;
  attacker: FactionId;
  defender: FactionId;
  planetId: PlanetId;
  areaId: string;
  stage: BattleStage;
  attackers: UnitType[];
  defenders: UnitType[];
  skirmishes: SkirmishView[];
  resolutionOrder: number[];
  outcome?: string;
}

export type Outcome =
  | { over: false }
  | { over: true; kind: 'normal' | 'special' | 'endgame' | 'elimination'; winner: FactionId | FactionId[] };
