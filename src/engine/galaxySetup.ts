// Interactive "Setting Up the Galaxy" (StarCraft_rules.pdf.txt p.8-9), step by step, exposed as
// a pure state machine so a human seat can make its own drafting/placement/base decisions
// through the UI (setup.ts's `newGame` remains the fully-automatic path used by headless
// self-play/tests and is untouched by this file — this is a separate, additive entry point).
//
// Faithfully mirrors the printed procedure:
//   1. Receive Planets — draw 2 planet tokens per seat (still random/blind here: the manual has
//      players draw tokens from a bag, it is NOT a player decision — only what happens with them
//      afterward is).
//   3. First round of placement (clockwise/turnOrder): each seat places one of its two planets —
//      choosing where it goes and its orientation; the normal routes then follow from the tiles'
//      slots (≥1, every facing pair forced — see galaxyGeometry.ts) — and may place its base there.
//   4. Second round of placement (counter-clockwise/reverse turnOrder): each seat places its
//      remaining planet the same way; if it did not place a base in round 1, it MUST place it
//      here (forced — this engine enforces it automatically, the caller does not need to track
//      it).
//   5. Z-axis routes: one pair per seat (clockwise), connecting two distinct already-placed
//      planets of the caller's choice — each end needs a free navigation-route slot; with no
//      legal pair the route returns to the box (see routeSlots.ts for the slot accounting).
// Then hands off to `finalizeGalaxySetup`, which performs steps 6/7 (resource-card claim,
// Leadership Stage I picks, starting forces, Event deck) — identical logic/helpers to
// `newGame`'s steps 6/7 (see setup.ts), just reading from player-made choices instead of RNG.
import type {
  FactionId, GameState, Mode, PlanetState, RouteState, PlanetId, HouseRuleId,
} from './types';
import type { SetupDecisions } from './setup';
import { planetIdsFor } from '../data/planets';
import { LEADERSHIP_CARDS_BY_FACTION_STAGE, LEADERSHIP_CARDS_BY_ID } from '../data/decks/leadershipCards';
import { CATALOG } from '../data/catalog';
import { shuffle, randInt } from './rng';
import { clone, log } from './state';
import {
  instantiatePlanet, newFaction, buildEventDeck, validateTeams, rotateToFront, chooseBasePlanet,
  arcturusDefaultPlanets, dealPlanets,
} from './setup';
import {
  stage1CardFor, startingUnitTypesFor, applyStage1Card, placeStartingUnits, runSetupPlacementSync,
} from './leadershipSetup';
import { canPlaceZAxisRoute, freeRouteSlots, planetsWithFreeSlots } from './routeSlots';
import { legalPlacements, type GalaxyLayout, type PlacementOption, type TilePlacement } from './galaxyGeometry';

export interface GalaxySetupState {
  mode: Mode;
  turnOrder: FactionId[];
  teamsRaw?: FactionId[][];
  teamMap?: Partial<Record<FactionId, number>>;
  houseRules?: HouseRuleId[];
  rngState: number;
  hands: Record<FactionId, [PlanetId, PlanetId]>;
  planets: Record<PlanetId, PlanetState>;
  routes: RouteState[];
  placedOrder: PlanetId[];
  /** Where each placed tile lies on the table and how it is turned (galaxyGeometry.ts). */
  layout: GalaxyLayout;
  baseChoice: Partial<Record<FactionId, PlanetId>>;
  /** Which specific area of `baseChoice[seat]`'s planet hosts the base — a real player decision
   * per StarCraft_rules.pdf.txt p.8 ("place a friendly base on any area of the planet he just
   * placed"), not just a whole-planet choice. Undefined for AI-auto-resolved seats (and any
   * human path that didn't specify one), in which case `finalizeGalaxySetup` falls back to the
   * same minerals/conquest-preferring heuristic `newGame` always used. */
  baseArea: Partial<Record<FactionId, string>>;
  // 'arcturus': "Emperor Arcturus I" (Leadership, Mengsk Stage I) — before planet tokens are
  // received, Mengsk may select his own tokens and give the first player token to any player.
  phase: 'arcturus' | 'round1' | 'round2' | 'zaxis' | 'done';
  queue: FactionId[];
  /** Stage I Leadership card id per seat (BW setup step 6 happens BEFORE Galaxy Setup). */
  stage1: Partial<Record<FactionId, string>>;
  /** Planet-token pool (kept only while the 'arcturus' phase is pending). */
  pool?: PlanetId[];
  /** "Forward Planning" (Kerrigan Stage I): the second base, placed on the second planet. */
  secondBase: Partial<Record<FactionId, { planet: PlanetId; area?: string }>>;
  zaxisQueue: FactionId[];
  setupLog: string[];
}

// Step 1/2 + deal: identical seat-shuffle/team-interleave/planet-pool-shuffle/draft logic to
// `newGame`'s corresponding steps (kept independent on purpose — see file header), then pauses
// before any placement so the caller can drive rounds 1/2/z-axis interactively.
export function beginGalaxySetup(
  mode: Mode, seats: FactionId[], seed: number, teams?: FactionId[][], houseRules?: HouseRuleId[],
  stage1Picks?: Partial<Record<FactionId, string>>,
): GalaxySetupState {
  if (seats.length < 2 || seats.length > 6) throw new Error('SCBG supports 2–6 factions');
  const teamMap = teams ? validateTeams(seats, teams) : undefined;

  const seatShuffle = shuffle(seats, seed >>> 0);
  let turnOrder = seatShuffle.items;
  let rngState = seatShuffle.state;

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

  const poolIds = planetIdsFor(mode === 'base+bw' ? 'base+bw' : 'base');
  const poolShuffle = shuffle(poolIds, rngState);
  const pool = poolShuffle.items;
  rngState = poolShuffle.state;
  if (pool.length < turnOrder.length * 2) {
    throw new Error(`galaxy pool too small: need ${turnOrder.length * 2}, have ${pool.length}`);
  }
  // BW setup step 6: Stage I Leadership cards are chosen before the galaxy is set up.
  const stage1: Partial<Record<FactionId, string>> = {};
  for (const seat of turnOrder) {
    const card = stage1CardFor(mode, seat, stage1Picks?.[seat]);
    if (card) stage1[seat] = card.id;
  }
  const arcturus = turnOrder.find((seat) => LEADERSHIP_CARDS_BY_ID.get(stage1[seat] ?? '')?.effect === 'emperor-arcturus-i');
  if (arcturus) {
    return {
      mode, turnOrder, teamsRaw: teams, teamMap, houseRules, rngState, hands: {} as Record<FactionId, [PlanetId, PlanetId]>,
      planets: {}, routes: [], placedOrder: [], layout: {}, baseChoice: {}, baseArea: {},
      phase: 'arcturus', queue: [arcturus], zaxisQueue: [], stage1, pool, secondBase: {},
      setupLog: [],
    };
  }
  const hands = dealPlanets(turnOrder, pool);

  return {
    mode, turnOrder, teamsRaw: teams, teamMap, houseRules, rngState, hands,
    planets: {}, routes: [], placedOrder: [], layout: {}, baseChoice: {}, baseArea: {},
    phase: 'round1', queue: [...turnOrder], zaxisQueue: [], stage1, secondBase: {},
    setupLog: [`Galaxy draft: ${turnOrder.map((s) => `${s}=[${hands[s]!.join(',')}]`).join(' ')}`],
  };
}

const hasStage1 = (gs: GalaxySetupState, seat: FactionId, effect: string) =>
  LEADERSHIP_CARDS_BY_ID.get(gs.stage1[seat] ?? '')?.effect === effect;

// Emperor Arcturus I: `planets` = the two tokens Mengsk selects from the pool (undefined = draw
// randomly like everybody else); `firstPlayer` = who receives the first player token (turn order
// is rotated so that seat goes first, seating order unchanged).
export function arcturusSelect(
  gs: GalaxySetupState, seat: FactionId, planets: [PlanetId, PlanetId] | undefined, firstPlayer: FactionId,
): GalaxySetupState {
  if (gs.phase !== 'arcturus' || gs.queue[0] !== seat) throw new Error(`it is not ${seat}'s Emperor Arcturus I decision`);
  const pool = gs.pool!;
  if (planets && (planets[0] === planets[1] || !planets.every((p) => pool.includes(p)))) throw new Error('select two distinct planet tokens from the pool');
  if (!gs.turnOrder.includes(firstPlayer)) throw new Error(`unknown seat ${firstPlayer}`);
  const next = clone(gs);
  next.hands = dealPlanets(gs.turnOrder, pool, planets ? { [seat]: planets } : {});
  next.turnOrder = rotateToFront(gs.turnOrder, firstPlayer);
  next.pool = undefined;
  next.phase = 'round1';
  next.queue = [...next.turnOrder];
  if (planets) next.setupLog.push(`Emperor Arcturus I: ${seat} selects planet tokens ${planets.join(', ')}`);
  next.setupLog.push(`Emperor Arcturus I: the first player token goes to ${firstPlayer}`);
  next.setupLog.push(`Galaxy draft: ${next.turnOrder.map((s) => `${s}=[${next.hands[s]!.join(',')}]`).join(' ')}`);
  return next;
}

/** One seat's galaxy-setup decision, as sent over the network (the host applies it). */
export type GalaxyAction =
  | { t: 'arcturus'; planets?: [PlanetId, PlanetId]; first: FactionId }
  | { t: 'place'; planet: PlanetId; at: TilePlacement; base: boolean; baseArea?: string }
  | { t: 'zaxis'; a: PlanetId; b: PlanetId };

/** Apply `seat`'s decision (throws, like the functions it calls, if it isn't legal right now). */
export function applyGalaxyAction(gs: GalaxySetupState, seat: FactionId, a: GalaxyAction): GalaxySetupState {
  switch (a.t) {
    case 'arcturus': return arcturusSelect(gs, seat, a.planets, a.first);
    case 'place': return placeGalaxyPlanet(gs, seat, a.planet, a.at, a.base, a.base ? a.baseArea : undefined);
    case 'zaxis': return placeZAxisRoute(gs, seat, a.a, a.b);
  }
}

/** Whose z-axis routes are being placed right now (`currentGalaxyActor` may differ: Glimpse the Future). */
export function zaxisRouteOwner(gs: GalaxySetupState): FactionId | undefined {
  return gs.phase === 'zaxis' ? gs.zaxisQueue[0] : undefined;
}

export function currentGalaxyActor(gs: GalaxySetupState): FactionId | undefined {
  if (gs.phase === 'arcturus' || gs.phase === 'round1' || gs.phase === 'round2') return gs.queue[0];
  if (gs.phase === 'zaxis') {
    // "Glimpse the Future" (Kerrigan Stage I): "During setup, you choose where each player must
    // place his z-axis navigation routes (obeying the normal rules of placement)."
    const glimpse = gs.turnOrder.find((seat) => hasStage1(gs, seat, 'glimpse-the-future'));
    return glimpse ?? gs.zaxisQueue[0];
  }
  return undefined;
}

// The planet(s) the current actor may place this turn. Round 1 is a real choice between BOTH
// drafted planets (StarCraft_rules.pdf.txt p.8, "The first player selects one of his two
// planets..."); round 2 has no choice — only the one planet not placed in round 1 remains.
export function planetsToPlaceFor(gs: GalaxySetupState, seat: FactionId): PlanetId[] {
  if (gs.phase !== 'round1' && gs.phase !== 'round2') return [];
  return gs.hands[seat]!.filter((p) => !gs.placedOrder.includes(p));
}

// Whether `seat` is still allowed to (or, in round 2, forced to) decide a base placement this
// turn — i.e. it hasn't already placed one.
export function mustPlaceBaseThisTurn(gs: GalaxySetupState, seat: FactionId): boolean {
  // Forward Planning: "place 1 of them on each planet that you place".
  if (hasStage1(gs, seat, 'forward-planning')) return gs.phase === 'round1' || gs.phase === 'round2';
  return gs.phase === 'round2' && gs.baseChoice[seat] === undefined;
}

function advanceQueue(gs: GalaxySetupState): void {
  gs.queue.shift();
  if (gs.phase === 'round1' && gs.queue.length === 0) {
    gs.phase = 'round2';
    gs.queue = [...gs.turnOrder].reverse();
  } else if (gs.phase === 'round2' && gs.queue.length === 0) {
    gs.phase = 'zaxis';
    gs.zaxisQueue = [...gs.turnOrder];
    returnUnplaceableZAxisRoutes(gs);
  }
}

// StarCraft_rules.pdf.txt p.9 step 5: "If there are insufficient available slots for a player to
// legally place both ends of his navigation route, then neither end is placed, and the player
// returns the navigation route tokens to the game box without placing them." Not a decision —
// applied automatically to every seat whose turn it is while no legal pair of slots exists.
function returnUnplaceableZAxisRoutes(gs: GalaxySetupState): void {
  while (gs.phase === 'zaxis' && gs.zaxisQueue.length > 0 && !canPlaceZAxisRoute(gs.placedOrder, gs.routes)) {
    gs.setupLog.push(`${gs.zaxisQueue[0]}'s z-axis route returns to the box (no two planets with a free navigation route slot)`);
    gs.zaxisQueue.shift();
  }
  if (gs.phase === 'zaxis' && gs.zaxisQueue.length === 0) gs.phase = 'done';
}

/** Every legal position + orientation for `planetId` right now, with the routes each one forces. */
export function galaxyPlacementOptions(gs: GalaxySetupState, planetId: PlanetId): PlacementOption[] {
  return legalPlacements(gs.mode, gs.layout, gs.routes, planetId);
}

// Places one of the current actor's two drafted planets (`planetId`, freely chosen in round 1;
// forced to whichever one remains in round 2 — see `planetsToPlaceFor`) on the board, connecting
// it at `at` (cell + orientation, one of `galaxyPlacementOptions`; StarCraft_rules.pdf.txt p.8,
// "must place this planet adjacent to the planet already on the table, in whatever orientation
// he chooses, as long as the new planet can connect" — the normal routes it forces are placed
// with it), optionally placing that seat's base there — and,
// if so, on `baseAreaId` specifically (p.8, "place a friendly base on any area of the planet he
// just placed" — a real per-area choice, not just per-planet; omit to fall back to the
// minerals/conquest-preferring heuristic at finalize time, e.g. for AI seats). Forces the base
// placement in round 2 if the seat skipped it in round 1 (p.9, "If a player did not place his
// base on his first planet, he must place the base on his second planet").
export function placeGalaxyPlanet(
  gs: GalaxySetupState, seat: FactionId, planetId: PlanetId, at: TilePlacement, placeBaseHere: boolean,
  baseAreaId?: string,
): GalaxySetupState {
  if (currentGalaxyActor(gs) !== seat) throw new Error(`it is not ${seat}'s turn to place a planet`);
  if (!planetsToPlaceFor(gs, seat).includes(planetId)) throw new Error(`${planetId} is not an available planet for ${seat} to place this turn`);
  const option = galaxyPlacementOptions(gs, planetId).find((o) => o.x === at.x && o.y === at.y && o.rot === at.rot);
  if (!option) throw new Error(`${planetId} cannot be placed there: it must connect to the galaxy through facing navigation route slots`);
  const connectTo = option.connects;
  const forwardPlanning = hasStage1(gs, seat, 'forward-planning');
  const forced = mustPlaceBaseThisTurn(gs, seat) && (gs.phase === 'round2' || forwardPlanning);
  const willPlaceBase = placeBaseHere || forced;
  const isSecondBase = forwardPlanning && gs.baseChoice[seat] !== undefined;

  const next = clone(gs);
  next.planets[planetId] = instantiatePlanet(planetId);
  if (willPlaceBase && baseAreaId !== undefined && !Object.prototype.hasOwnProperty.call(next.planets[planetId]!.areas, baseAreaId)) {
    throw new Error(`${baseAreaId} is not an area of ${planetId}`);
  }
  for (const id of connectTo) {
    next.routes.push({ id: `r-${planetId}-${id}`, a: planetId, b: id, kind: 'normal', transports: [] });
  }
  next.placedOrder.push(planetId);
  next.layout[planetId] = { x: at.x, y: at.y, rot: at.rot };
  if (willPlaceBase && isSecondBase) {
    next.secondBase[seat] = { planet: planetId, area: baseAreaId };
  } else if (willPlaceBase) {
    next.baseChoice[seat] = planetId;
    if (baseAreaId !== undefined) next.baseArea[seat] = baseAreaId;
  }
  if (willPlaceBase) {
    // Mark the area's `.base` field right away (not just recorded in baseChoice/baseArea for
    // `finalizeGalaxySetup` to apply later) so the base token is visible on the map during
    // setup itself, not only once the game actually starts — same heuristic finalize falls
    // back to (prefer a conquest-yielding area, else the highest-value one) when the player
    // didn't pick a specific area.
    const areas = Object.values(next.planets[planetId]!.areas).sort((x, y) => x.slot - y.slot);
    const chosen = (baseAreaId !== undefined ? areas.find((a) => a.id === baseAreaId) : undefined)
      ?? areas.find((a) => a.yields === 'conquest') ?? areas.slice().sort((x, y) => y.amount - x.amount)[0];
    if (chosen) chosen.base = seat;
  }
  next.setupLog.push(`${seat} places ${planetId}${connectTo.length ? ` (connects to ${connectTo.join(', ')})` : ''}${willPlaceBase ? ` — base here${baseAreaId ? ` (${baseAreaId})` : ''}` : ''}`);
  advanceQueue(next);
  return next;
}

// Places one seat's single z-axis navigation-route pair between two distinct already-placed
// planets (StarCraft_rules.pdf.txt p.9 step 5).
export function placeZAxisRoute(gs: GalaxySetupState, seat: FactionId, a: PlanetId, b: PlanetId): GalaxySetupState {
  if (currentGalaxyActor(gs) !== seat) throw new Error(`it is not ${seat}'s turn to place a z-axis route`);
  if (a === b) throw new Error('a z-axis route needs two distinct planets');
  if (!gs.placedOrder.includes(a) || !gs.placedOrder.includes(b)) throw new Error('both ends must already be on the board');
  for (const p of [a, b]) {
    if (freeRouteSlots(p, gs.routes) <= 0) throw new Error(`${p} has no free navigation route slot`);
  }
  const owner = zaxisRouteOwner(gs) ?? seat;
  const next = clone(gs);
  next.routes.push({ id: `z-${owner}-${a}-${b}`, a, b, kind: 'zaxis', transports: [] });
  next.setupLog.push(`${owner === seat ? seat : `${seat} (Glimpse the Future) for ${owner}`} places a z-axis route: ${a} <-> ${b}`);
  next.zaxisQueue.shift();
  if (next.zaxisQueue.length === 0) next.phase = 'done';
  returnUnplaceableZAxisRoutes(next);
  return next;
}

// A seat with no meaningful choice left (nothing to skip mechanically, but lets a UI offer a
// "skip z-axis" convenience — not in the rulebook as optional, included only so an AI/human that
// truly can't decide doesn't get stuck; every galaxy has ≥2 planets so this only ever no-ops in
// degenerate test setups).
export function canPlaceZAxis(gs: GalaxySetupState): boolean {
  return canPlaceZAxisRoute(gs.placedOrder, gs.routes);
}

// ---- AI auto-resolution (mirrors setup.ts's fully-automatic heuristics) ----

// Deterministic per-seat pre-decision of which of its two drafted planets will host its base —
// reuses the exact heuristic `newGame` uses (StarCraft_rules.pdf.txt p.9 tip: prefer minerals +
// conquest value) so AI seats behave identically whether playing the automatic or interactive
// galaxy path.
export function aiPreferredBasePlanet(gs: GalaxySetupState, seat: FactionId): PlanetId {
  const [a, b] = gs.hands[seat]!;
  return chooseBasePlanet(a, b);
}

// Auto-resolves the current actor's turn (placement or z-axis) using simple, deterministic
// heuristics equivalent in spirit to setup.ts's random connector — intended for AI-controlled
// seats only; a human seat should always drive via `placeGalaxyPlanet`/`placeZAxisRoute`.
export function autoResolveGalaxyStep(gs: GalaxySetupState): GalaxySetupState {
  const seat = currentGalaxyActor(gs);
  if (!seat) return gs;
  if (gs.phase === 'arcturus') {
    // Default: select the two best tokens and keep the first player token.
    return arcturusSelect(gs, seat, arcturusDefaultPlanets(gs.pool!), seat);
  }
  if (gs.phase === 'zaxis') {
    const open = planetsWithFreeSlots(gs.placedOrder, gs.routes);
    let s = gs.rngState;
    const r1 = randInt(s, open.length); s = r1.state;
    const rest = open.filter((_, i) => i !== r1.value);
    const r2 = randInt(s, rest.length); s = r2.state;
    const withRng = clone(gs); withRng.rngState = s;
    return placeZAxisRoute(withRng, seat, open[r1.value]!, rest[r2.value]!);
  }
  const options = planetsToPlaceFor(gs, seat);
  // In round 1 (a real choice between both hand planets), prefer whichever planet the seat
  // would rather base on — same heuristic used to decide `wantsBaseHere` below — so the AI's
  // choice of WHICH planet to place first is consistent with its base preference.
  const preferred = aiPreferredBasePlanet(gs, seat);
  const planetId = options.includes(preferred) ? preferred : options[0]!;
  // Where/how to lay the tile: one of the legal positions + orientations (seeded pick); the
  // routes are whatever that placement forces.
  const spots = galaxyPlacementOptions(gs, planetId);
  const pick = randInt(gs.rngState, spots.length);
  const wantsBaseHere = preferred === planetId || hasStage1(gs, seat, 'forward-planning');
  const withRng = clone(gs); withRng.rngState = pick.state;
  return placeGalaxyPlanet(withRng, seat, planetId, spots[pick.value]!, wantsBaseHere);
}

// ---- Finalize: steps 6/7 (base/starting forces/resource cards, Event deck) + GameState
// assembly — identical logic to `newGame`'s corresponding block (see setup.ts), just reading
// from `gs.baseChoice`/`gs.planets`/`gs.routes` (player- or AI-decided) instead of the
// fully-automatic draft.
export function finalizeGalaxySetup(
  gs: GalaxySetupState, leadershipDecisions?: SetupDecisions, opts?: { deferSetupPlacement?: boolean },
): GameState {
  if (gs.phase !== 'done') throw new Error('galaxy setup is not finished yet');
  const turnOrder = gs.turnOrder;
  let rngState = gs.rngState;
  const { mode, planets, routes, baseChoice, teamMap, houseRules } = gs;

  const factions: Record<string, ReturnType<typeof newFaction>['faction']> = {};
  const leadershipStage1Log: { seat: FactionId; name: string }[] = [];
  turnOrder.forEach((seat) => {
    const built = newFaction(seat, mode, rngState);
    const f = built.faction;
    rngState = built.rngState;
    const bases: { planet: PlanetId; area?: string }[] = [{ planet: baseChoice[seat]!, area: gs.baseArea[seat] }];
    const second = gs.secondBase[seat];
    if (second) bases.push(second);
    for (const b of bases) {
      const areas = Object.values(planets[b.planet]!.areas).sort((x, y) => x.slot - y.slot);
      for (const a of areas) {
        if (a.yields === 'minerals' || a.yields === 'gas') {
          f.resourceCards[a.id] = { areaId: a.id, type: a.yields, capacity: a.amount, workers: 0, depletion: 'none', permanent: false };
        }
      }
      for (const a of areas) if (a.base === seat && a.id !== b.area && b.area !== undefined) a.base = undefined;
      const anchor = (b.area !== undefined ? areas.find((a) => a.id === b.area) : undefined)
        ?? areas.find((a) => a.base === seat)
        ?? areas.find((a) => a.yields === 'conquest') ?? areas.slice().sort((x, y) => y.amount - x.amount)[0]!;
      anchor.base = seat;
    }

    const race = CATALOG.factions[seat]!.race;
    // Stage I card: chosen at `beginGalaxySetup` (BW setup step 6); a `leadershipCard` hook
    // given here still overrides it (back-compat).
    const candidates = mode === 'base+bw' ? (LEADERSHIP_CARDS_BY_FACTION_STAGE.get(`${seat}:1`) ?? []) : [];
    const hookPick = mode === 'base+bw' ? leadershipDecisions?.leadershipCard?.[seat]?.(1, candidates) : undefined;
    const card = stage1CardFor(mode, seat, candidates.some((c) => c.id === hookPick) ? hookPick : gs.stage1?.[seat]);
    if (card) {
      applyStage1Card(f, card);
      leadershipStage1Log.push({ seat, name: card.name });
    }
    placeStartingUnits(bases.map((b) => planets[b.planet]!), seat, startingUnitTypesFor(card, seat));
    factions[seat] = f;
  });

  const eventDeck = buildEventDeck(mode, turnOrder.length, rngState);
  rngState = eventDeck.rngState;

  const s: GameState = {
    mode, rngState, round: 1, phase: 'planning',
    firstPlayer: turnOrder[0]!, turnOrder, activeSeat: turnOrder[0]!,
    factions, planets, routes, galaxyLayout: clone(gs.layout),
    eventDraw: eventDeck.deck, endDrawsNear: 0,
    log: [], winner: undefined,
    teams: teamMap,
    houseRules: houseRules && houseRules.length > 0 ? houseRules : undefined,
  };
  for (const line of gs.setupLog) log(s, { msg: line });
  log(s, { msg: `New ${mode} game — seats ${turnOrder.join(', ')} — galaxy: ${gs.placedOrder.join(', ')}` });
  if (gs.teamsRaw) log(s, { msg: `Team Play: ${gs.teamsRaw.map((t) => t.join('+')).join(' vs ')}` });
  if (s.houseRules) log(s, { msg: `House rules enabled: ${s.houseRules.join(', ')}` });
  for (const entry of leadershipStage1Log) log(s, { seat: entry.seat, msg: `Leadership (Stage I): ${entry.name}` });
  // Starting transports + Leadership setup placements: answered by default here, or left to the
  // caller (`deferSetupPlacement`) to run interactively via game.ts `beginLeadershipSetup`.
  if (opts?.deferSetupPlacement) return s;
  return runSetupPlacementSync(s, leadershipDecisions?.option);
}
