// Game setup: newGame(mode, seats, seed).
//
// M1: faithful galaxy drafting from the real 12 base / 18 base+BW planet tiles
// (src/data/planets.ts), following StarCraft_rules.pdf.txt "Galaxy Setup" (p.8-9) step-by-step:
//   1. Deal 2 planet tokens per seat (in turn order) from the shuffled pool for this mode.
//   2/4. Two placement rounds: round 1 clockwise (turn order), round 2 counter-clockwise
//      (reverse turn order) — each seat places one of its two planets and connects it to the
//      board with normal navigation route(s); a seat may place its base on either of its two
//      planets (never both), and must place it on its second planet if it skipped its first.
//   5. Z-axis routes: one pair per seat, connecting two distinct already-placed planets.
//   6. Resource cards: a seat claims the Resource cards only for the areas of the planet its
//      base sits on (its other drafted planet's cards go to the shared/unclaimed pool).
//   7. Starting forces: units on the base planet (respecting unit limits), one transport on an
//      adjacent route, workers into the worker pool.
//
// Disclosed simplification (see src/data/planets.ts header): the physical tile-notch geometry
// that decides which planet edges can *physically* touch on the table has no digital record
// anywhere (VASSAL encodes routes as loose pieces, not tile-encoded slots), so it cannot be
// reconstructed from any source available to this project. In its place this engine substitutes
// a connected-graph draft that preserves every *rule* of the procedure above (2 planets/seat,
// forced multi-connect once ≥3 planets are on the board, one z-axis pair/seat, base choice,
// resource-card claim, starting-force placement) without the tactile notch constraint itself.
// This is the one mechanic in the whole port that is inherently non-portable to a digital board;
// everything else here is drawn from real components.

import { planetsWithFreeSlots } from './routeSlots';
import { legalPlacements, type GalaxyLayout } from './galaxyGeometry';
import type {
  FactionId, GameState, Mode, PlanetState, FactionState, AreaState,
  ResourceCardState, RouteState, PlanetId, HouseRuleId,
} from './types';
import type { LeadershipDecisions, OptionChoice } from './game';
import { CATALOG } from '../data/catalog';
import { PLANETS, planetIdsFor } from '../data/planets';
import { startingCombatDeck } from '../data/decks/combatCards';
import { technologyDeckFor } from '../data/decks/technologyCards';
import { EVENT_CARDS } from '../data/decks/eventCards';
import { LEADERSHIP_CARDS_BY_FACTION_STAGE, type LeadershipCardDef } from '../data/decks/leadershipCards';
import {
  BASE_STARTING_FORCES, stage1CardFor, startingUnitTypesFor, applyStage1Card, placeStartingUnits, runSetupPlacementSync,
} from './leadershipSetup';
import { shuffle, randInt } from './rng';
import { log } from './state';

export { BASE_STARTING_FORCES };

// Every Faction Sheet prints permanent resources of 4 minerals and 2 gas (sheet scans).
function permanentResources(): [ResourceCardState, ResourceCardState] {
  const mk = (type: 'minerals' | 'gas'): ResourceCardState => ({
    areaId: 'permanent', type, capacity: type === 'minerals' ? 4 : 2, workers: 0, depletion: 'none', permanent: true,
  });
  return [mk('minerals'), mk('gas')];
}

export function instantiatePlanet(planetId: PlanetId): PlanetState {
  const spec = PLANETS[planetId]!;
  const areas: Record<string, AreaState> = {};
  spec.areas.forEach((a, slot) => {
    const id = `${planetId}:${slot}`;
    areas[id] = {
      id, slot, yields: a.yields, amount: a.amount, unitLimit: a.unitLimit,
      limitType: a.limitType, strategic: a.strategic, occupants: [], depletion: 'none',
    };
  });
  return { id: planetId, name: spec.name, areas, orderStack: [], large: spec.large };
}

function cardPoolFor(mode: Mode, race: string, seat: FactionId): { combat: string[]; tech: string[] } {
  const combat = startingCombatDeck(race as never, mode === 'base+bw' ? 'base+bw' : 'base').map((c) => c.id);
  // One entry per physical copy (rules p.24: "the number of dots ... indicates how many copies of
  // that card are found in that deck"), only the printings of this edition, leader-specific cards
  // (Psionic Storm and Cloaking: Kerrigan) only in that leader's deck.
  const tech = technologyDeckFor(race as never, mode === 'base+bw' ? 'base+bw' : 'base', seat);
  return { combat, tech };
}
export function newFaction(seat: FactionId, mode: Mode, rngState: number): { faction: FactionState; rngState: number } {
  const def = CATALOG.factions[seat]!;
  const pool = cardPoolFor(mode, def.race, seat);
  const combatShuffle = shuffle(pool.combat, rngState);
  const techShuffle = shuffle(pool.tech, combatShuffle.state);
  const faction: FactionState = {
    id: seat, race: def.race, leader: def.leader,
    // Setup step 9 (StarCraft_rules.pdf.txt p.7 "Draw Combat Cards"): "each player draws six cards
    // from his Combat deck to form his initial hand ... a player controlling one of the two Terran
    // factions draws eight cards instead of six." Brood War does not change this step.
    combatDeck: combatShuffle.items.slice(def.race === 'terran' ? 8 : 6), combatDiscard: [],
    hand: combatShuffle.items.slice(0, def.race === 'terran' ? 8 : 6), technologyDeck: techShuffle.items,
    workerPool: BASE_STARTING_FORCES[seat]!.workers, unavailableWorkers: 0,
    resourceCards: {}, permanentResources: permanentResources(),
    sheet: {
      buildings: [def.startBuilding], modules: [],
      unitBuildLimit: def.startBuildLimit, handLimit: def.handLimit,
    },
    orders: { standardAvail: 3, specialAvail: 3, specialPool: 0, defendUsed: false },
    rechargeUsedThisActionPhase: false,
    eventCardsHeld: [], eventCardsInPlay: [], technologyInPlay: [], resourceTokens: { minerals: 0, gas: 0 },
    conquest: 0, eliminated: false,
  };
  return { faction, rngState: techShuffle.state };
}

// Lays `incoming` on the table: a seeded pick among its legal positions + orientations
// (galaxyGeometry.ts); the normal routes are exactly the ones that placement forces (p.8).
function placeNewPlanet(
  mode: Mode, routes: RouteState[], layout: GalaxyLayout, incoming: PlanetId, rngState: number,
): number {
  const options = legalPlacements(mode, layout, routes, incoming);
  const pick = randInt(rngState, options.length);
  const at = options[pick.value]!;
  layout[incoming] = { x: at.x, y: at.y, rot: at.rot };
  for (const other of at.connects) routes.push({ id: `r-${incoming}-${other}`, a: incoming, b: other, kind: 'normal', transports: [] });
  return pick.state;
}

export function rotateToFront(order: FactionId[], front: FactionId): FactionId[] {
  const i = order.indexOf(front);
  return i <= 0 ? order.slice() : [...order.slice(i), ...order.slice(0, i)];
}

// "Emperor Arcturus I" (Leadership, Mengsk Stage I): "Before players receive starting planet
// tokens, you may select which starting planet tokens you receive" — AI/headless default: the two
// best tokens by the same base-planet heuristic (minerals + conquest value).
export function arcturusDefaultPlanets(pool: PlanetId[]): [PlanetId, PlanetId] {
  const score = (id: PlanetId) => PLANETS[id]!.areas.reduce(
    (n, ar) => n + (ar.yields === 'minerals' ? ar.amount : 0) + (ar.yields === 'conquest' ? ar.amount : 0), 0,
  );
  const sorted = [...pool].sort((x, y) => score(y) - score(x));
  return [sorted[0]!, sorted[1]!];
}

// Deals 2 planet tokens per seat (turn order) from `pool`; a seat in `preselected` (Emperor
// Arcturus I) receives the tokens it selected instead of drawing.
export function dealPlanets(
  turnOrder: FactionId[], pool: PlanetId[], preselected: Partial<Record<FactionId, [PlanetId, PlanetId]>> = {},
): Record<FactionId, [PlanetId, PlanetId]> {
  const taken = new Set(Object.values(preselected).flat());
  const rest = pool.filter((p) => !taken.has(p));
  const hands = {} as Record<FactionId, [PlanetId, PlanetId]>;
  let i = 0;
  for (const seat of turnOrder) {
    const pre = preselected[seat];
    if (pre) { hands[seat] = pre; continue; }
    hands[seat] = [rest[i * 2]!, rest[i * 2 + 1]!];
    i += 1;
  }
  return hands;
}

export function chooseBasePlanet(a: PlanetId, b: PlanetId): PlanetId {
  // AI/headless default only: human seats choose their base planet AND area interactively via
  // galaxySetup.ts (`placeGalaxyPlanet(..., placeBaseHere, baseAreaId)`, rendered by the UI's
  // galaxy-setup screen); this heuristic is used by the fully-automatic `newGame` path and
  // `aiPreferredBasePlanet` for AI seats. It prefers the planet with the higher
  // combined mineral amount + conquest value, per the rulebook's own tip (p.9): "place your base
  // on a planet with plenty of minerals... also try to place your base on an area that provides
  // conquest points."
  const score = (id: PlanetId) => PLANETS[id]!.areas.reduce(
    (n, ar) => n + (ar.yields === 'minerals' ? ar.amount : 0) + (ar.yields === 'conquest' ? ar.amount : 0), 0,
  );
  return score(a) >= score(b) ? a : b;
}

// Faithful Event deck construction (StarCraft_rules.pdf.txt p.9 "6. Prepare the Event Deck"):
// separate Stage I/II/III cards, shuffle each stage group independently, then — for games with
// fewer than 6 players — randomly remove cards from the Stage I and Stage II groups per the
// rulebook's exact table, before stacking Stage I on top, Stage II in the middle, Stage III at
// the bottom (drawn front-to-back via Array.shift, so index 0 = top of deck).
const STAGE_REMOVAL_PER_GROUP: Record<number, number> = { 5: 5, 4: 10, 3: 15, 2: 20 };
// Brood War "Building the Event Deck" (sc_bw_rules.pdf.txt:238-253) replaces that table: with the
// 7 added cards, remove 3/7/11/15/19 from both Stages I and II for 6/5/4/3/2 players.
const STAGE_REMOVAL_PER_GROUP_BW: Record<number, number> = { 6: 3, 5: 7, 4: 11, 3: 15, 2: 19 };

export function buildEventDeck(mode: Mode, seatCount: number, rngState: number): { deck: string[]; rngState: number } {
  const inMode = EVENT_CARDS.filter((c) => mode === 'base+bw' || c.expansion === 'base');
  const byStage = (n: 1 | 2 | 3) => inMode.filter((c) => c.stage === n).flatMap((c) => Array(c.copies).fill(c.id));
  let stage1 = byStage(1); let stage2 = byStage(2); let stage3 = byStage(3);
  let sh = shuffle(stage1, rngState); stage1 = sh.items; rngState = sh.state;
  sh = shuffle(stage2, rngState); stage2 = sh.items; rngState = sh.state;
  sh = shuffle(stage3, rngState); stage3 = sh.items; rngState = sh.state;
  const removeN = (mode === 'base+bw' ? STAGE_REMOVAL_PER_GROUP_BW : STAGE_REMOVAL_PER_GROUP)[seatCount] ?? 0;
  stage1 = stage1.slice(removeN);
  stage2 = stage2.slice(removeN);
  return { deck: [...stage1, ...stage2, ...stage3], rngState };
}

// Team Play variant (StarCraft_rules.pdf.txt "Team Play Variant"): "games with either four or
// six players" only, divided into teams of exactly two. `teams` groups seats into teams (each
// inner array is one team of 2); validated to be an exact partition of `seats`.
export function validateTeams(seats: FactionId[], teams: FactionId[][]): Partial<Record<FactionId, number>> {
  if (seats.length !== 4 && seats.length !== 6) {
    throw new Error('Team Play variant requires exactly 4 or 6 players');
  }
  if (teams.some((t) => t.length !== 2)) {
    throw new Error('Team Play variant requires teams of exactly two players each');
  }
  const flat = teams.flat();
  if (flat.length !== seats.length || new Set(flat).size !== seats.length
    || !seats.every((s) => flat.includes(s))) {
    throw new Error('teams must be an exact partition of the seat list');
  }
  const out: Partial<Record<FactionId, number>> = {};
  teams.forEach((team, i) => team.forEach((seat) => { out[seat] = i; }));
  return out;
}

// Hooks for the automatic setup: Stage I Leadership picks plus the generic `option` picks of
// the post-galaxy placement steps (leadershipSetup.ts `setupPlacementSteps`).
export interface SetupDecisions extends LeadershipDecisions {
  option?: Partial<Record<FactionId, (seat: FactionId, context: string, options: OptionChoice[]) => string | undefined>>;
}

export function newGame(
  mode: Mode, seats: FactionId[], seed: number, teams?: FactionId[][], houseRules?: HouseRuleId[],
  leadershipDecisions?: SetupDecisions,
): GameState {
  if (seats.length < 2 || seats.length > 6) throw new Error('SCBG supports 2–6 factions');
  const teamMap = teams ? validateTeams(seats, teams) : undefined;

  const seatShuffle = shuffle(seats, seed >>> 0);
  let turnOrder = seatShuffle.items;
  let rngState = seatShuffle.state;

  // Team Play seating (StarCraft_rules.pdf.txt): "Players should seat themselves around the
  // table so that teammates sit as far as possible from each other" — interleave teams in turn
  // order (4p: T1,T2,T1,T2; 6p: T1,T2,T3,T1,T2,T3), preserving the shuffle's randomization of
  // both team order and each team's internal member order.
  if (teams) {
    const teamOrder = shuffle(teams, rngState);
    rngState = teamOrder.state;
    const shuffledTeams = teamOrder.items.map((team) => {
      const r = shuffle(team, rngState);
      rngState = r.state;
      return r.items;
    });
    const interleaved: FactionId[] = [];
    for (let i = 0; i < 2; i++) for (const team of shuffledTeams) interleaved.push(team[i]!);
    turnOrder = interleaved;
  }

  // BW setup step 6 "Choose Stage I Leadership cards" (before Galaxy Setup, step 7). A
  // `leadershipDecisions.leadershipCard[seat]` hook may answer; otherwise `pickLeadershipCard`.
  const stage1: Partial<Record<FactionId, LeadershipCardDef>> = {};
  for (const seat of turnOrder) {
    const candidates = LEADERSHIP_CARDS_BY_FACTION_STAGE.get(`${seat}:1`) ?? [];
    const card = stage1CardFor(mode, seat, mode === 'base+bw' ? leadershipDecisions?.leadershipCard?.[seat]?.(1, candidates) : undefined);
    if (card) stage1[seat] = card;
  }

  // 1. Deal 2 planets per seat from the shuffled pool for this mode.
  const poolIds = planetIdsFor(mode === 'base+bw' ? 'base+bw' : 'base');
  const poolShuffle = shuffle(poolIds, rngState);
  const pool = poolShuffle.items;
  rngState = poolShuffle.state;
  if (pool.length < turnOrder.length * 2) {
    throw new Error(`galaxy pool too small: need ${turnOrder.length * 2}, have ${pool.length}`);
  }
  // Emperor Arcturus I: select the starting planet tokens, then (optionally) give the first
  // player token to any player — default: keep it for himself.
  const arcturus = turnOrder.find((seat) => stage1[seat]?.effect === 'emperor-arcturus-i');
  const drafted = dealPlanets(turnOrder, pool, arcturus ? { [arcturus]: arcturusDefaultPlanets(pool) } : {});
  if (arcturus) turnOrder = rotateToFront(turnOrder, arcturus);
  // Forward Planning (Kerrigan Stage I): "you receive 2 bases ... place 1 of them on each planet
  // that you place".
  const forwardPlanning = (seat: FactionId) => stage1[seat]?.effect === 'forward-planning';

  const planets: Record<string, PlanetState> = {};
  const routes: RouteState[] = [];
  const placedOrder: PlanetId[] = [];
  const layout: GalaxyLayout = {};
  const baseChoice: Record<FactionId, PlanetId> = {} as Record<FactionId, PlanetId>;
  const secondOf: Record<FactionId, PlanetId> = {} as Record<FactionId, PlanetId>;

  // 3. First round of placement: clockwise (turn order).
  turnOrder.forEach((seat) => {
    const [first] = drafted[seat]!;
    planets[first] = instantiatePlanet(first);
    rngState = placeNewPlanet(mode, routes, layout, first, rngState);
    placedOrder.push(first);
  });
  // 4. Second round of placement: counter-clockwise, remaining planet per seat.
  [...turnOrder].reverse().forEach((seat) => {
    const [, second] = drafted[seat]!;
    planets[second] = instantiatePlanet(second);
    rngState = placeNewPlanet(mode, routes, layout, second, rngState);
    placedOrder.push(second);
    baseChoice[seat] = chooseBasePlanet(drafted[seat]![0], second);
    secondOf[seat] = second;
  });
  void secondOf;

  // 5. Z-axis navigation routes: one pair per seat, between two distinct placed planets with a
  // free slot each; with no such pair the route returns to the box (p.9).
  turnOrder.forEach((seat) => {
    const open = planetsWithFreeSlots(placedOrder, routes);
    if (open.length < 2) return;
    const r1 = randInt(rngState, open.length); rngState = r1.state;
    const rest = open.filter((_, i) => i !== r1.value);
    const r2 = randInt(rngState, rest.length); rngState = r2.state;
    const a = open[r1.value]!; const b = rest[r2.value]!;
    routes.push({ id: `z-${seat}-${a}-${b}`, a, b, kind: 'zaxis', transports: [] });
  });

  // 6/7. Base, starting forces, resource cards, worker pool.
  const factions: Record<string, FactionState> = {};
  const leadershipStage1Log: { seat: FactionId; name: string }[] = [];
  turnOrder.forEach((seat) => {
    const built = newFaction(seat, mode, rngState);
    const f = built.faction;
    rngState = built.rngState;
    const basePlanetIds = forwardPlanning(seat)
      ? [baseChoice[seat]!, ...drafted[seat]!.filter((pid) => pid !== baseChoice[seat])]
      : [baseChoice[seat]!];
    for (const pid of basePlanetIds) {
      const areas = Object.values(planets[pid]!.areas).sort((x, y) => x.slot - y.slot);
      // Claim resource cards for every resource area of the base planet.
      for (const a of areas) {
        if (a.yields === 'minerals' || a.yields === 'gas') {
          f.resourceCards[a.id] = { areaId: a.id, type: a.yields, capacity: a.amount, workers: 0, depletion: 'none', permanent: false };
        }
      }
      // Place base on the highest-value area (conquest if present, else largest resource amount).
      const anchor = areas.find((a) => a.yields === 'conquest') ?? areas.slice().sort((x, y) => y.amount - x.amount)[0]!;
      anchor.base = seat;
    }
    // Stage I Leadership card: replaces the race-generic starting units/workers (sc_bw_rules
    // p.9) and applies its sheet-level setup effects (leadershipSetup.ts).
    const race = CATALOG.factions[seat]!.race;
    const card = stage1[seat];
    if (card) {
      applyStage1Card(f, card);
      leadershipStage1Log.push({ seat, name: card.name });
    }
    // Starting units, respecting unit limits (spill into other areas of the base planet(s)).
    placeStartingUnits(basePlanetIds.map((pid) => planets[pid]!), seat, startingUnitTypesFor(card, seat));
    factions[seat] = f;
  });

  const eventDeck = buildEventDeck(mode, turnOrder.length, rngState);
  rngState = eventDeck.rngState;

  const s: GameState = {
    mode, rngState, round: 1, phase: 'planning',
    firstPlayer: turnOrder[0]!, turnOrder, activeSeat: turnOrder[0]!,
    factions, planets, routes, galaxyLayout: layout,
    eventDraw: eventDeck.deck, endDrawsNear: 0,
    log: [], winner: undefined,
    teams: teamMap,
    houseRules: houseRules && houseRules.length > 0 ? houseRules : undefined,
  };
  log(s, { msg: `New ${mode} game — seats ${turnOrder.join(', ')} — galaxy: ${placedOrder.join(', ')}` });
  if (teams) log(s, { msg: `Team Play: ${teams.map((t) => t.join('+')).join(' vs ')}` });
  if (s.houseRules) log(s, { msg: `House rules enabled: ${s.houseRules.join(', ')}` });
  for (const entry of leadershipStage1Log) log(s, { seat: entry.seat, msg: `Leadership (Stage I): ${entry.name}` });
  if (arcturus) log(s, { seat: arcturus, msg: `Emperor Arcturus I: selected planet tokens ${drafted[arcturus]!.join(', ')} and keeps the first player token` });
  // Starting transports + Leadership setup placements (default answers).
  return runSetupPlacementSync(s, leadershipDecisions?.option);
}
