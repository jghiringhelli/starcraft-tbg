// M0 acceptance smoke tests (spec/milestones §M0). Run with `npm test`.
// Asserts: catalog integrity, deterministic reproducibility, a full game terminates,
// and invariants hold across a batch.
import { CATALOG, unitsFor } from '../src/data/catalog';
import { newGame } from '../src/engine/setup';
import { TECHNOLOGY_CARDS, TECHNOLOGY_CARDS_BY_ID, TECH_COMBAT_CARDS, technologyDeckFor, techIdOfCopy, techOfCopy } from '../src/data/decks/technologyCards';
import { COMBAT_CARDS as REAL_COMBAT_CARDS, registerCombatCards } from '../src/data/decks/combatCards';
import { LEGACY_TEST_CARDS } from './fixtures/legacyCards';
// Engine-mechanics tests use synthetic fixture cards with stable numbers; real-card fidelity
// tests use REAL_COMBAT_CARDS.
registerCombatCards(LEGACY_TEST_CARDS);
const COMBAT_CARDS = LEGACY_TEST_CARDS;
import { EVENT_CARDS } from '../src/data/decks/eventCards';
import {
  legalPlanningActions, placeOrder, runExecution, runRegroup, beginExecution, resumeExecution, beginRegroup, moduleCandidates, buildingCandidates,
  nextPlanningSeat, specialCapacityFor, countPlacedOrders, beginPlaceOrder, beginLeadershipSetup, AI_TAKEOVER,
  orderTokensLeft, regroupBasesTransportsAndResources, legalRetreatDestinations, spendableResources, workersOwned, transportsOwned,
  defaultPaymentPlan, isValidPaymentPlan, paymentHasChoice,
} from '../src/engine/game';
import { clone } from '../src/engine/state';
import { DRAW_FROM_DECK, cardFace, cardIcons, cardMatchesUnit, cardMatchesOccupant } from '../src/engine/cardFace';
import { startingCombatDeck } from '../src/data/decks/combatCards';
import { checkInvariants } from '../src/engine/invariants';
import { playGame } from '../sim/headless';
import { makeRandomAgent, makeGreedyAgent } from '../src/ai/baseline';
import { makeLeaderAgent } from '../src/ai/leader';
import type { FactionId, AreaState, GameState, Occupant } from '../src/engine/types';
import { emptyRoster, seatsOf, mayDispatch, markDisconnected } from '../src/net/roles';
import { claimSeat, applyRemoteAction, dropPlayer } from '../src/net/host';
import { saveGame, loadSavedGame, clearSavedGame } from '../src/ui/persistence';
import { factionHasPresence } from '../src/engine/board';
import { checkSpecialVictory, checkEndgameVictory, normalThreshold, breakTies } from '../src/engine/victory';
import { LEADERSHIP_CARDS, LEADERSHIP_CARDS_BY_ID, LEADERSHIP_CARDS_BY_FACTION_STAGE } from '../src/data/decks/leadershipCards';
import {
  beginGalaxySetup, currentGalaxyActor, planetsToPlaceFor, mustPlaceBaseThisTurn,
  placeGalaxyPlanet, placeZAxisRoute, finalizeGalaxySetup, autoResolveGalaxyStep, arcturusSelect,
  galaxyPlacementOptions, canPlaceZAxis,
} from '../src/engine/galaxySetup';
import { freeRouteSlots, planetsWithFreeSlots } from '../src/engine/routeSlots';
import { legalPlacements } from '../src/engine/galaxyGeometry';
import { PLANETS } from '../src/data/planets';

let failures = 0;
function check(name: string, cond: boolean): void {
  if (cond) { console.log(`  ok  ${name}`); }
  else { console.error(`FAIL  ${name}`); failures++; }
}

// 1. Catalog integrity (Faction Sheet + building token scans).
for (const mode of ['base', 'base+bw'] as const) {
  const blds = Object.values(CATALOG.buildings).filter((b) => b.editions.includes(mode));
  const unlockedIn = new Set(blds.flatMap((b) => b.unlocks));
  check(`${mode}: every non-tech unit is unlocked by a building of that mode`,
    unitsFor(mode).filter((u) => !u.techRequired).every((u) => unlockedIn.has(u.type)));
  check(`${mode}: buildings unlock only units of that mode`,
    [...unlockedIn].every((t) => unitsFor(mode).some((u) => u.type === t)));
  const levels = new Map<string, number[]>();
  for (const b of blds) levels.set(`${b.race}/${b.buildingType}`, [...(levels.get(`${b.race}/${b.buildingType}`) ?? []), b.level]);
  check(`${mode}: each building type has exactly one token per level 1..n`,
    [...levels.values()].every((ls) => ls.sort().every((l, i) => l === i + 1)));
}
// Setup step 9: initial hand of 6 Combat cards (8 for the two Terran factions), both modes.
for (const mode of ['base', 'base+bw'] as const) {
  const seats = Object.keys(CATALOG.factions) as FactionId[];
  let gs = beginGalaxySetup(mode, seats, 7);
  for (let i = 0; i < 500 && gs.phase !== 'done'; i++) gs = autoResolveGalaxyStep(gs);
  const st = finalizeGalaxySetup(gs);
  check(`${mode}: every faction starts with 6 Combat cards (Terran 8), drawn from its deck`,
    Object.values(st.factions).every((f) => f.hand.length === (f.race === 'terran' ? 8 : 6)
      && !f.hand.some((c) => f.combatDeck.includes(c))));
}
// Setup step 6 / BW "Building the Event Deck": 25/25/20 base cards (+3/+3/+1 Brood War), Stage I
// and II trimmed per player count with each mode's own table; base never holds a Brood War card.
{
  const { buildEventDeck } = await import('../src/engine/setup');
  const { EVENT_CARDS: EV } = await import('../src/data/decks/eventCards');
  const stageOf = new Map(EV.map((c) => [c.id, c.stage]));
  const counts = (d: string[]) => [1, 2, 3].map((n) => d.filter((id) => stageOf.get(id) === n).length).join('/');
  const expect: [ 'base' | 'base+bw', number, string][] = [
    ['base', 6, '25/25/20'], ['base', 5, '20/20/20'], ['base', 2, '5/5/20'],
    ['base+bw', 6, '25/25/21'], ['base+bw', 5, '21/21/21'], ['base+bw', 4, '17/17/21'], ['base+bw', 2, '9/9/21'],
  ];
  for (const [mode, n, want] of expect) check(`${mode} ${n}p: Event deck Stage I/II/III = ${want}`, counts(buildEventDeck(mode, n, 11).deck) === want);
  const bwIds = new Set(EV.filter((c) => c.expansion === 'bw').map((c) => c.id));
  check('Event deck: exactly 7 Brood War cards, never in a base game', EV.filter((c) => c.expansion === 'bw').reduce((a, c) => a + c.copies, 0) === 7
    && !buildEventDeck('base', 6, 3).deck.some((id) => bwIds.has(id)));
  check('Event deck: "Retreat" is in Stage I (x2) and Stage II (x2)', EV.filter((c) => c.name === 'Retreat').map((c) => `${c.stage}x${c.copies}`).join() === '1x2,2x2');
}
check('Technology Required Units are never unlocked by a building',
  Object.values(CATALOG.units).filter((u) => u.techRequired).every((u) => Object.values(CATALOG.buildings).every((b) => !b.unlocks.includes(u.type)))
  && ['guardian', 'devourer', 'lurker', 'infested-terran', 'archon', 'dark-archon'].every((t) => CATALOG.units[t]!.techRequired));
check('base mode: BW-only tokens absent (Medic/Valkyrie/Corsair/Dark Templar not buildable; Robotics 1 = Reaver)',
  !CATALOG.buildings['terran-barracks-2']!.editions.includes('base') && CATALOG.buildings['protoss-robotics-1-core']!.unlocks.join() === 'reaver'
  && CATALOG.buildings['protoss-robotics-1']!.unlocks.join() === 'corsair');
check('sheet values: Siege Tank 2/2 support 2, Archon 0/2 support 1, Scourge 0/2 support 0',
  CATALOG.units['siege-tank']!.support === 2 && CATALOG.units['siege-tank']!.cost.gas === 2
  && CATALOG.units['archon']!.cost.gas === 2 && CATALOG.units['archon']!.support === 1
  && CATALOG.units['scourge']!.support === 0 && CATALOG.units['scourge']!.cost.gas === 2);
check('Zerg start with the pre-printed Spawning Pool 1', CATALOG.factions['overmind']!.startBuilding === 'zerg-spawning-pool-1');
for (const mode of ['base', 'base+bw'] as const) {
  const gm = newGame(mode, ['raynor', 'tassadar', 'overmind'], 77);
  const ids = (['raynor', 'tassadar', 'overmind'] as const).flatMap((fid) => buildingCandidates(gm.factions[fid]!, mode).map((b) => b.id));
  check(`${mode}: building purchases offer only that mode's tokens (${ids.join(', ')})`,
    ids.every((id) => CATALOG.buildings[id]!.editions.includes(mode))
    && ids.includes(mode === 'base' ? 'protoss-robotics-1-core' : 'protoss-robotics-1')
    && ids.includes(mode === 'base' ? 'terran-barracks-2-core' : 'terran-barracks-2') && ids.includes('zerg-queens-nest-1'));
}
check('base mode excludes BW units', unitsFor('base').every((u) => u.expansion === 'base'));
check('base+bw mode includes BW units', unitsFor('base+bw').some((u) => u.expansion === 'bw'));

// 2. Setup produces a legal starting position.
const seats: FactionId[] = ['raynor', 'tassadar', 'overmind'];
const g0 = newGame('base', seats, 42);
check('setup seats all present', seats.every((s) => !!g0.factions[s]));
check('setup gives each seat a base', seats.every((s) =>
  Object.values(g0.planets).some((p) => Object.values(p.areas).some((a) => a.base === s))));
check('setup phase is planning', g0.phase === 'planning');

// 3. Determinism: same seed + agents ⇒ identical result.
const a = playGame('base', seats, 7, makeRandomAgent(3));
const b = playGame('base', seats, 7, makeRandomAgent(3));
check('same seed reproduces winner', JSON.stringify(a.winner) === JSON.stringify(b.winner));
check('same seed reproduces round count', a.rounds === b.rounds);

// 4. A single hand-driven round advances state and holds invariants.
let s = g0;
const order = s.turnOrder;
for (let cycle = 0; cycle < 4; cycle++) {
  for (const seat of order) {
    const legal = legalPlanningActions(s, seat);
    if (legal.length) s = placeOrder(s, seat, legal[0]!);
  }
}
s = runExecution(s);
checkInvariants(s);
s = runRegroup(s);
checkInvariants(s);
check('one full round advances the round counter or ends the game', s.round === 2 || !!s.winner);

// 5. Batch of games all terminate within the round cap and hold invariants.
let allTerminate = true;
for (let i = 0; i < 25; i++) {
  const res = playGame('base+bw', seats, 500 + i, makeGreedyAgent());
  if (res.rounds > 60) allTerminate = false;
}
check('25 base+bw games terminate within round cap', allTerminate);

// 6. Team Play variant: 4p and 6p games terminate cleanly, produce a 2-member team winner
// array, and never let a team's members co-occupy/attack each other's areas (invariant-checked
// every round via checkInvariants — see engine/invariants.ts's team-aware check).
const teamSeats4: FactionId[] = ['raynor', 'mengsk', 'tassadar', 'aldaris'];
const teams4: FactionId[][] = [['raynor', 'tassadar'], ['mengsk', 'aldaris']];
let teamOk4 = true; let team4WinnersValid = true;
for (let i = 0; i < 15; i++) {
  let g = newGame('base+bw', teamSeats4, 900 + i, teams4);
  let rounds = 0;
  while (!g.winner && rounds < 60) {
    const ord = g.turnOrder;
    for (let cycle = 0; cycle < 4; cycle++) {
      for (const seat of ord) {
        if (g.factions[seat]!.eliminated) continue;
        const legal = legalPlanningActions(g, seat);
        if (legal.length) g = placeOrder(g, seat, legal[0]!);
      }
    }
    g = runExecution(g);
    checkInvariants(g);
    g = runRegroup(g);
    checkInvariants(g);
    rounds++;
  }
  if (rounds >= 60 && !g.winner) teamOk4 = false;
  if (g.winner && Array.isArray(g.winner) && g.winner.length !== 2) team4WinnersValid = false;
}
check('4-player Team Play games terminate with invariants held', teamOk4);
check('4-player Team Play winners are 2-member teams (or a solo elimination survivor)', team4WinnersValid);

const teamSeats6: FactionId[] = ['raynor', 'mengsk', 'tassadar', 'aldaris', 'kerrigan', 'overmind'];
const teams6: FactionId[][] = [['raynor', 'aldaris'], ['mengsk', 'kerrigan'], ['tassadar', 'overmind']];
let teamOk6 = true;
for (let seed = 1; seed <= 10; seed++) {
  const res = playGame('base+bw', teamSeats6, seed, makeLeaderAgent(seed), 60, teams6);
  if (res.rounds > 60) teamOk6 = false;
}
check('6-player Team Play games terminate within round cap', teamOk6);

// Team seating: teammates must sit as far apart as possible (interleaved turn order).
const seatCheck = newGame('base+bw', teamSeats4, 42, teams4);
const teamSeq = seatCheck.turnOrder.map((id) => seatCheck.teams![id]);
check('4-player Team Play seating interleaves teams (T,T\',T,T\')', JSON.stringify(teamSeq) === JSON.stringify([teamSeq[0], teamSeq[1], teamSeq[0], teamSeq[1]]));

// 7. Multiplayer net layer (host-authoritative reducer) + local save/load, both transport-free
// pure-function layers (src/net/*, src/ui/persistence.ts) so they're testable without a live
// PeerJS/browser session — see docs/spec/multiplayer.md.
{
  const netSeats: FactionId[] = ['raynor', 'mengsk', 'tassadar', 'overmind'];
  const ns = newGame('base+bw', netSeats, 42);
  let roster = emptyRoster(ns);
  roster = claimSeat(roster, ns, 'alice', 'Alice', 'raynor', false);
  check('claimed seat is owned by that player', seatsOf(roster, 'alice').join(',') === 'raynor');
  check('non-owner may not act for a claimed seat', !mayDispatch(roster, 'bob', false, {
    t: 'placeOrder', seat: 'raynor', action: { type: 'placeOrder', planet: 'x', kind: 'build', special: false },
  }));
  check('host may always act', mayDispatch(roster, 'anyone', true, { t: 'runExecution' }));
  check('non-host may not drive shared flow actions', !mayDispatch(roster, 'alice', false, { t: 'runExecution' }));
  const legalNet = legalPlanningActions(ns, 'raynor')[0]!;
  const nsAfterLegal = applyRemoteAction(ns, roster, 'alice', false, { t: 'placeOrder', seat: 'raynor', action: legalNet });
  check('legal remote action changes state', nsAfterLegal !== ns);
  const nsAfterIllegal = applyRemoteAction(ns, roster, 'bob', false, { t: 'placeOrder', seat: 'raynor', action: legalNet });
  check('illegal remote action is a no-op', nsAfterIllegal === ns);
  let r2 = markDisconnected(roster, 'alice');
  check('disconnect flags the seat offline without releasing it', (r2['raynor'] as { connected?: boolean }).connected === false && seatsOf(r2, 'alice').includes('raynor'));
  r2 = dropPlayer(r2, 'alice')!;
  check('dropPlayer fully releases a departed player\'s seats', seatsOf(r2, 'alice').length === 0);

  const store: Record<string, string> = {};
  (globalThis as { localStorage?: Storage }).localStorage = {
    getItem: (k: string) => (k in store ? store[k]! : null),
    setItem: (k: string, v: string) => { store[k] = v; },
    removeItem: (k: string) => { delete store[k]; },
    clear: () => { for (const k of Object.keys(store)) delete store[k]; },
    key: () => null,
    length: 0,
  } as Storage;
  check('nothing saved before saveGame is called', loadSavedGame() === null);
  saveGame(ns, 'raynor');
  const loaded = loadSavedGame();
  check('loadSavedGame round-trips seat + round', !!loaded && loaded.humanSeat === 'raynor' && loaded.state.round === ns.round);
  clearSavedGame();
  check('clearSavedGame removes the save', loadSavedGame() === null);
}

// 22. Technology decks per edition (VASSAL transcriptions, docs/transcription/*-tech.json):
// each physical copy is its own Combat card; base mode uses the core printings only; BW mode the
// BW printings; leader-specific cards only in that leader's deck.
{
  const techCombatIds = new Set(TECH_COMBAT_CARDS.map((c) => c.id));
  let copiesOk = true;
  for (const seat of ['raynor', 'mengsk', 'tassadar', 'aldaris', 'overmind', 'kerrigan'] as FactionId[]) {
    const race = CATALOG.factions[seat]!.race;
    for (const mode of ['base', 'base+bw'] as const) {
      for (const id of technologyDeckFor(race, mode, seat)) {
        const t = techOfCopy(id);
        if (!t || !t.editions.includes(mode)) copiesOk = false;
        if (t && t.placement !== 'play-area' && !techCombatIds.has(id)) copiesOk = false;
      }
    }
  }
  check('every Technology-deck copy resolves to its title (and Combat card if not play-area) in its edition', copiesOk);
  const baseTerran = technologyDeckFor('terran', 'base', 'raynor').map((id) => techIdOfCopy(id)!);
  const bwTerran = technologyDeckFor('terran', 'base+bw', 'raynor').map((id) => techIdOfCopy(id)!);
  check('base mode uses the core Siege Mode/Lockdown printings', baseTerran.includes('terran-tech-siege-mode-core') && baseTerran.includes('terran-tech-lockdown-core') && !baseTerran.includes('terran-tech-siege-mode'));
  check('base+bw mode uses the BW Siege Mode printing', bwTerran.includes('terran-tech-siege-mode') && !bwTerran.includes('terran-tech-siege-mode-core'));
  check('base mode has no BW-only technology', baseTerran.every((id) => TECHNOLOGY_CARDS_BY_ID.get(id)!.expansion !== 'bw' || id.endsWith('-core')) && !baseTerran.some((id) => id.includes('optic-flare')));
  const ker = technologyDeckFor('zerg', 'base+bw', 'kerrigan').map((id) => TECHNOLOGY_CARDS_BY_ID.get(techIdOfCopy(id)!)!.name);
  const ovr = technologyDeckFor('zerg', 'base+bw', 'overmind').map((id) => TECHNOLOGY_CARDS_BY_ID.get(techIdOfCopy(id)!)!.name);
  check('Psionic Storm and Cloaking only in the Kerrigan deck', ker.includes('Psionic Storm and Cloaking') && !ovr.includes('Psionic Storm and Cloaking'));
  check('Kerrigan/Overmind BW deck sizes 28/26 (VASSAL count)', ker.length === 28 && ovr.length === 26);

  // Integration: researching moves real copy ids into combat zones / play area.
  const techSeats: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  let g = newGame('base+bw', techSeats, 4242);
  const researcher: FactionId = 'raynor';
  let bought = false;
  for (let round = 0; round < 20 && !bought; round++) {
    const ord = g.turnOrder;
    for (let cycle = 0; cycle < 4; cycle++) {
      for (const seat of ord) {
        const legal = legalPlanningActions(g, seat);
        if (!legal.length) continue;
        const pick = seat === researcher ? (legal.find((a) => a.kind === 'research') ?? legal[0]!) : legal[0]!;
        g = placeOrder(g, seat, pick);
      }
    }
    g = runExecution(g);
    checkInvariants(g);
    g = runRegroup(g);
    checkInvariants(g);
    const rf = g.factions[researcher]!;
    const zones = [...rf.hand, ...rf.combatDeck, ...rf.combatDiscard];
    if (zones.some((id) => techCombatIds.has(id)) || rf.technologyInPlay.length > 0) bought = true;
  }
  check('a researched technology yields real copy cards in the owner\'s combat zones or play area', bought);
}
// 23. Event card effects (card-effects engine, spec/data fidelity): a bounded set of "immediate"
// and "play-area" Event cards must actually apply their printed text via the Play Event Cards
// step (`playEventCards`/`executeOneEventCard` in src/engine/game.ts), not just log a no-op.
{
  const seatsE: FactionId[] = ['raynor', 'tassadar', 'overmind'];

  // 23a. Strategy mutual exclusion: executing a new Strategy Event card discards any other
  // Strategy card the player already has in play (every Strategy card's own printed text).
  {
    let g = newGame('base+bw', seatsE, 11);
    const f = g.factions.raynor!;
    f.eventCardsInPlay = ['event-aggressive-strategy'];
    f.eventCardsHeld = ['event-defensive-strategy'];
    g = runRegroup(g);
    const inPlay = g.factions.raynor!.eventCardsInPlay;
    check('a new Strategy Event card supersedes (discards) the previous one',
      !inPlay.includes('event-aggressive-strategy') && inPlay.includes('event-defensive-strategy'));
  }

  // 23b. Brilliant Engineering: grants one free building or module with no resource cost.
  {
    let g = newGame('base+bw', seatsE, 12);
    const f = g.factions.raynor!;
    const before = { b: f.sheet.buildings.length, m: f.sheet.modules.length, workers: f.workerPool };
    f.eventCardsHeld = ['event-brilliant-engineering'];
    g = runRegroup(g);
    const af = g.factions.raynor!;
    const gained = af.sheet.buildings.length > before.b || af.sheet.modules.length > before.m;
    check('Brilliant Engineering grants a free building/module without spending workers',
      gained && af.workerPool === before.workers);
  }

  // 23c. Technological Breakthrough: free technology purchase, still shuffles discard into deck.
  {
    let g = newGame('base+bw', seatsE, 13);
    const f = g.factions.raynor!;
    const before = { deck: f.technologyDeck.length, workers: f.workerPool };
    f.eventCardsHeld = ['event-technological-breakthrough'];
    g = runRegroup(g);
    const af = g.factions.raynor!;
    check('Technological Breakthrough purchases a technology for free (no worker spend)',
      af.technologyDeck.length < before.deck && af.workerPool === before.workers);
  }

  // 23d. Accelerated Progress: draws and immediately executes the top Event card.
  {
    let g = newGame('base+bw', seatsE, 14);
    const f = g.factions.raynor!;
    const before = f.workerPool;
    f.eventCardsHeld = ['event-accelerated-progress'];
    g.eventDraw = ['event-rich-vein', ...g.eventDraw];
    g = runRegroup(g);
    const af = g.factions.raynor!;
    check('Accelerated Progress draws and executes the next Event card (Rich Vein: +2 workers)',
      af.workerPool === before + 2);
  }
}

// 24. Combat keyword resolution (spec/combat.md §4): cloaking/detector and splash/collateral
// damage must mechanically affect who survives a battle, not just sit unused as data.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  const strongZealot = [...COMBAT_CARDS].filter((c) => c.unitType === 'zealot').sort((a, b) => b.attack - a.attack)[0]!;

  function freshBattle(seed: number) {
    const g = newGame('base+bw', seatsF, seed);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!;
    const target = areaList[1]!;
    source.occupants = [];
    target.occupants = [];
    // Combat draws 3 cards for the attacker and 1 for the defender from `combatDeck` at battle
    // start (spec/combat.md §1) — control that deck directly so the drawn stats are
    // deterministic instead of depending on hand contents set before the battle.
    g.factions.raynor!.hand = [];
    g.factions.raynor!.combatDeck = [strongZealot.id, strongZealot.id, strongZealot.id];
    g.factions.raynor!.combatDiscard = [];
    g.factions.tassadar!.hand = [];
    g.factions.tassadar!.combatDeck = [];
    g.factions.tassadar!.combatDiscard = [];
    return { g, planet, source, target };
  }

  // 24a. A cloaked front-line unit that would be destroyed instead survives when the attacker
  // has no detector present in that skirmish.
  {
    const { g, planet, source, target } = freshBattle(101);
    source.occupants.push({ faction: 'raynor', unitType: 'zealot' });
    target.occupants.push({ faction: 'tassadar', unitType: 'dark-templar' }); // cloaking (bw)
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
    // Cloaking (p.38): it withdraws to a friendly or empty area of the active planet instead.
    const survived = Object.values(g2.planets[planet.id]!.areas).some((a) => a.occupants.some((o) => o.unitType === 'dark-templar'));
    check('a cloaked unit survives destruction when no enemy detector is present', survived);
  }

  // 24b. The same cloaked unit IS destroyed when the attacker brings a detector unit into the
  // same skirmish (a detector may be assigned as support despite having no attack targeting).
  {
    const { g, planet, source, target } = freshBattle(102);
    source.occupants.push({ faction: 'raynor', unitType: 'zealot' }, { faction: 'raynor', unitType: 'arbiter' }); // detector
    target.occupants.push({ faction: 'tassadar', unitType: 'dark-templar' });
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
    const survived = g2.planets[planet.id]!.areas[target.id]!.occupants.some((o) => o.unitType === 'dark-templar');
    check('a detector in the same skirmish cancels the enemy\'s cloaking', !survived);
  }

  // 24c. Splash damage: a played Reaver "Ground Splash" combat card destroys one extra surviving
  // ground unit on the defending side beyond the one resolved in its own skirmish.
  {
    const splashCard = COMBAT_CARDS.find((c) => c.unitType === 'reaver' && c.keywords?.includes('splash') && c.condition === 'Ground Splash');
    if (!splashCard) { check('found a Reaver Ground Splash combat card to test with', false); }
    else {
      const { g, planet, source, target } = freshBattle(103);
      g.factions.raynor!.combatDeck = [splashCard.id, splashCard.id, splashCard.id];
      source.occupants.push({ faction: 'raynor', unitType: 'reaver' });
      target.occupants.push(
        { faction: 'tassadar', unitType: 'zealot' },      // paired front-line unit (dies normally)
        { faction: 'tassadar', unitType: 'zergling' },    // unpaired extra ground unit (splash victim)
      );
      g.factions.raynor!.hand = [splashCard.id];
      g.factions.tassadar!.hand = [];
      g.factions.raynor!.orders.standardAvail = 4;
      let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
      g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
      const remaining = g2.planets[planet.id]!.areas[target.id]!.occupants.filter((o) => o.faction === 'tassadar');
      check('Ground Splash destroys an extra surviving ground unit at battle end', remaining.length === 0);
    }
  }

  // 24d. A cloaked-in-skirmish combat card (not just an intrinsic unit keyword) also protects
  // its front-line unit — e.g. a Zerg "Burrow" granted card gives a Zergling cloaking for that
  // skirmish even though Zergling has no intrinsic cloaking keyword.
  {
    const { g, planet, source, target } = freshBattle(104);
    g.factions.tassadar!.combatDeck = ['zerg-tech-burrow-c1'];
    source.occupants.push({ faction: 'raynor', unitType: 'zealot' });
    target.occupants.push({ faction: 'tassadar', unitType: 'zergling' });
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
    const survived = Object.values(g2.planets[planet.id]!.areas).some((a) => a.occupants.some((o) => o.unitType === 'zergling'));
    check('a card-granted cloaking ability (Burrow) protects its front-line unit', survived);
  }

  // 24e. Collateral Damage: a front-line unit bearing the ability that survives its own skirmish
  // destroys the enemy's base in the battle area (not an extra unit kill).
  {
    const collCard = COMBAT_CARDS.find((c) => c.unitType === 'infested-terran' && c.keywords?.includes('collateral-damage'));
    if (!collCard) { check('found an Infested Terran Collateral Damage combat card to test with', false); }
    else {
      const { g, planet, source, target } = freshBattle(105);
      g.factions.raynor!.combatDeck = [collCard.id, collCard.id, collCard.id];
      // Sacrifice destroys a front-line Infested Terran that can attack its opponent, so the
      // ability is exercised against an air unit (Sacrifice ignored; Infested Terran survives).
      source.occupants.push({ faction: 'raynor', unitType: 'infested-terran' });
      target.occupants.push({ faction: 'tassadar', unitType: 'scout' });
      target.base = 'tassadar';
      g.factions.tassadar!.hand = []; g.factions.tassadar!.combatDeck = [];
      let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
      g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
      const baseGone = g2.planets[planet.id]!.areas[target.id]!.base !== 'tassadar';
      check('Collateral Damage destroys the enemy base in the battle area', baseGone);
    }
  }

  // 24f/24g. Sacrifice (BW): a Scourge always self-destructs against a target it CAN attack
  // (flying), even if it would otherwise survive on stats, but is spared against a target it
  // cannot attack at all (ground).
  {
    const scourgeCard = COMBAT_CARDS.find((c) => c.unitType === 'scourge' && c.keywords?.includes('sacrifice'))!;
    {
      const { g, planet, source, target } = freshBattle(106);
      g.factions.raynor!.combatDeck = [scourgeCard.id, scourgeCard.id, scourgeCard.id];
      source.occupants.push({ faction: 'raynor', unitType: 'scourge' });
      target.occupants.push({ faction: 'tassadar', unitType: 'scout' }); // flying — scourge can attack it
      let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
      g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
      const scourgeGone = !g2.planets[planet.id]!.areas[source.id]!.occupants.some((o) => o.unitType === 'scourge')
        && !g2.planets[planet.id]!.areas[target.id]!.occupants.some((o) => o.unitType === 'scourge');
      check('Sacrifice destroys the Scourge even though its stats would otherwise survive', scourgeGone);
    }
    {
      const { g, planet, source, target } = freshBattle(107);
      g.factions.raynor!.combatDeck = [scourgeCard.id, scourgeCard.id, scourgeCard.id];
      source.occupants.push({ faction: 'raynor', unitType: 'scourge' });
      target.occupants.push({ faction: 'tassadar', unitType: 'zealot' }); // ground — scourge can't attack it
      let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
      g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
      const scourgeGone = !g2.planets[planet.id]!.areas[source.id]!.occupants.some((o) => o.unitType === 'scourge')
        && !g2.planets[planet.id]!.areas[target.id]!.occupants.some((o) => o.unitType === 'scourge');
      check('Sacrifice is ignored when the Scourge is unable to attack the front-line unit', !scourgeGone);
    }
  }

  // 24h. Reinforcement Combat card (Singularity Charge, protoss-tech-1): a Dragoon's +1 Att
  // reinforcement card turns an otherwise-nonlethal attack into a lethal one.
  {
    const dragoonCard = COMBAT_CARDS.find((c) => c.unitType === 'dragoon' && c.attack === 5 && c.defense === 7)!;
    const zerglingDefCard = COMBAT_CARDS.find((c) => c.unitType === 'zergling' && c.attack === 5 && c.defense === 6)!;
    const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 108);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!;
    const target = areaList[1]!;
    source.occupants = []; target.occupants = [];
    g.factions.tassadar!.hand = [];
    g.factions.tassadar!.combatDeck = ['protoss-tech-singularity-charge-c1', dragoonCard.id, dragoonCard.id];
    g.factions.tassadar!.combatDiscard = [];
    g.factions.overmind!.hand = [];
    g.factions.overmind!.combatDeck = [zerglingDefCard.id];
    g.factions.overmind!.combatDiscard = [];
    source.occupants.push({ faction: 'tassadar', unitType: 'dragoon' });
    target.occupants.push({ faction: 'overmind', unitType: 'zergling' });
    let g2 = placeOrder(g, 'tassadar', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { tassadar: () => target.id } });
    const defenderDead = !g2.planets[planet.id]!.areas[target.id]!.occupants.some((o) => o.unitType === 'zergling');
    check('Singularity Charge (+1 Att reinforcement) turns a non-lethal attack lethal', defenderDead);
  }


  // 25. Defend order / Guard token (BW, sc_bw_rules.pdf.txt p.29): resolved immediately in the
  // planning phase (never queued), places a Guard token on a friendly area, and grants +2 health
  // in every skirmish of the next battle there (consumed once used).
  {
    const g0 = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 111);
    const homePlanet = Object.values(g0.planets).find((p) => Object.values(p.areas).some((a) => a.base === 'raynor'))!;
    const legal0 = legalPlanningActions(g0, 'raynor');
    check('legalPlanningActions offers a Defend order in base+bw mode when a friendly area exists',
      legal0.some((a) => a.kind === 'defend' && a.planet === homePlanet.id));

    const gBaseOnly = newGame('base', ['raynor', 'tassadar', 'overmind'], 111);
    const legalBaseOnly = legalPlanningActions(gBaseOnly, 'raynor');
    check('Defend order is never offered in base-only mode', !legalBaseOnly.some((a) => a.kind === 'defend'));

    const homeArea = Object.values(homePlanet.areas).find((a) => a.base === 'raynor')!;
    const stacksBefore = Object.values(g0.planets).reduce((n, p) => n + p.orderStack.length, 0);
    const g1 = placeOrder(g0, 'raynor', { type: 'placeOrder', planet: homePlanet.id, kind: 'defend', special: false });
    const stacksAfter = Object.values(g1.planets).reduce((n, p) => n + p.orderStack.length, 0);
    check('placeOrder(defend) places a guard token and never queues an order on the stack',
      g1.planets[homePlanet.id]!.areas[homeArea.id]!.guard === 'raynor' && stacksAfter === stacksBefore);
    check('placeOrder(defend) marks the Defend order used for the planning phase', g1.factions.raynor!.orders.defendUsed);
    const legal1 = legalPlanningActions(g1, 'raynor');
    check('a used Defend order is no longer offered again this planning phase', !legal1.some((a) => a.kind === 'defend'));

    const zerglingAtk = COMBAT_CARDS.find((c) => c.unitType === 'zergling' && c.attack === 6 && c.defense === 3)!;
    const zerglingDef = COMBAT_CARDS.find((c) => c.unitType === 'zergling' && c.attack === 4 && c.defense === 5)!;
    function guardBattle(seed: number, withGuard: boolean) {
      const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], seed);
      const planet = Object.values(g.planets)[0]!;
      const areaList = Object.values(planet.areas);
      const source = areaList[0]!;
      const target = areaList[1]!;
      source.occupants = []; target.occupants = [];
      g.factions.raynor!.hand = [];
      g.factions.raynor!.combatDeck = [zerglingAtk.id, zerglingAtk.id, zerglingAtk.id];
      g.factions.raynor!.combatDiscard = [];
      g.factions.tassadar!.hand = [];
      g.factions.tassadar!.combatDeck = [zerglingDef.id];
      g.factions.tassadar!.combatDiscard = [];
      source.occupants.push({ faction: 'raynor', unitType: 'zergling' });
      target.occupants.push({ faction: 'tassadar', unitType: 'zergling' });
      if (withGuard) target.guard = 'tassadar';
      let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
      g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
      const defenderAlive = g2.planets[planet.id]!.areas[target.id]!.occupants.some((o) => o.faction === 'tassadar' && o.unitType === 'zergling');
      const guardConsumed = g2.planets[planet.id]!.areas[target.id]!.guard === undefined;
      return { defenderAlive, guardConsumed };
    }
    check('without a Guard token, the attack is lethal', !guardBattle(112, false).defenderAlive);
    const withGuard = guardBattle(113, true);
    check('a Guard token grants +2 health, turning the same attack non-lethal', withGuard.defenderAlive);
    check('the Guard token is consumed (discarded) after being used', withGuard.guardConsumed);
  }
}

// 26. Additional immediate-effect Event cards (opponent-targeting / route / resource-area
// effects), resolved via runRegroup's "Play Event Cards" step exactly like section 23.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];

  // 26a. Refinery Bombardment: partially depletes 1 of the (deterministic) opponent's resource
  // areas; Materials Shortage does the same for up to 3.
  {
    let g = newGame('base+bw', seatsF, 21);
    const opp = g.turnOrder.find((o) => o !== 'raynor')!;
    const oppAreaId = Object.keys(g.factions[opp]!.resourceCards)[0]!;
    g.factions.raynor!.eventCardsHeld = ['event-refinery-bombardment'];
    g = runRegroup(g);
    const planet = Object.values(g.planets).find((p) => oppAreaId in p.areas)!;
    check('Refinery Bombardment partially depletes an opponent\'s resource area',
      planet.areas[oppAreaId]!.depletion === 'partial' && g.factions[opp]!.resourceCards[oppAreaId]!.depletion === 'partial');
  }

  // 26b. Materials Shortage: up to 3 areas depleted one step each.
  {
    let g = newGame('base+bw', seatsF, 22);
    const opp = g.turnOrder.find((o) => o !== 'raynor')!;
    g.factions.raynor!.eventCardsHeld = ['event-materials-shortage'];
    g = runRegroup(g);
    const oppAreaIds = Object.keys(g.factions[opp]!.resourceCards);
    const depletedCount = oppAreaIds.filter((id) => g.factions[opp]!.resourceCards[id]!.depletion === 'partial').length;
    check('Materials Shortage partially depletes up to 3 of an opponent\'s resource areas',
      depletedCount === Math.min(3, oppAreaIds.length) && depletedCount > 0);
  }

  // 26c. Stellar Maelstrom: destroys every transport on the busiest navigation route.
  {
    let g = newGame('base+bw', seatsF, 23);
    const route = g.routes[0]!;
    route.transports = ['raynor', 'tassadar'];
    g.factions.raynor!.eventCardsHeld = ['event-stellar-maelstrom'];
    g = runRegroup(g);
    check('Stellar Maelstrom destroys all transports on the targeted route', g.routes.find((r) => r.id === route.id)!.transports.length === 0);
  }

  // 26d. Saboteur: discards one Event card from an opponent's play area.
  {
    let g = newGame('base+bw', seatsF, 24);
    const opp = g.turnOrder.find((o) => o !== 'raynor')!;
    g.factions[opp]!.eventCardsInPlay = ['event-aggressive-strategy'];
    g.factions.raynor!.eventCardsHeld = ['event-saboteur'];
    g = runRegroup(g);
    check('Saboteur discards an Event card from an opponent\'s play area', !g.factions[opp]!.eventCardsInPlay.includes('event-aggressive-strategy'));
  }

  // 26e. Informant: steals and executes an opponent's play-area Event card for oneself.
  {
    let g = newGame('base+bw', seatsF, 25);
    const opp = g.turnOrder.find((o) => o !== 'raynor')!;
    g.factions[opp]!.eventCardsInPlay = ['event-aggressive-strategy'];
    g.factions.raynor!.eventCardsHeld = ['event-informant'];
    g = runRegroup(g);
    check('Informant removes the stolen card from the opponent\'s play area',
      !g.factions[opp]!.eventCardsInPlay.includes('event-aggressive-strategy'));
    check('Informant places the stolen card in the thief\'s own play area, executed',
      g.factions.raynor!.eventCardsInPlay.includes('event-aggressive-strategy'));
  }

  // 26f. Surprise Assault: moves up to 2 units from one area to a friendly/empty area without combat.
  {
    let g = newGame('base+bw', seatsF, 26);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const dest = areaList[1]!;
    source.occupants = [{ faction: 'raynor', unitType: 'marine' }, { faction: 'raynor', unitType: 'marine' }];
    dest.occupants = [];
    g.factions.raynor!.eventCardsHeld = ['event-surprise-assault'];
    g = runRegroup(g);
    const src2 = g.planets[planet.id]!.areas[source.id]!;
    const dst2 = g.planets[planet.id]!.areas[dest.id]!;
    check('Surprise Assault relocates units to a friendly/empty area with no combat',
      src2.occupants.length === 0 && dst2.occupants.filter((o) => o.faction === 'raynor').length === 2);
  }

  // 26g. Invasion Preparation: grants a free racial flying unit (default branch) with no cost.
  {
    let g = newGame('base+bw', seatsF, 27);
    const before = g.factions.raynor!.workerPool;
    g.factions.raynor!.eventCardsHeld = ['event-invasion-preparation'];
    g = runRegroup(g);
    const allUnits = Object.values(g.planets).flatMap((p) => Object.values(p.areas)).flatMap((a) => a.occupants);
    check('Invasion Preparation grants a free flying unit at no resource cost',
      allUnits.some((o) => o.faction === 'raynor' && o.unitType === 'wraith') && g.factions.raynor!.workerPool === before);
  }

  // 26h. Emergency Rerouting: grants a free transport on an eligible route.
  {
    let g = newGame('base+bw', seatsF, 28);
    for (const r of g.routes) r.transports = r.transports.filter((t) => t !== 'raynor');
    g.factions.raynor!.eventCardsHeld = ['event-emergency-rerouting'];
    g = runRegroup(g);
    check('Emergency Rerouting grants a free transport on a route', g.routes.some((r) => r.transports.includes('raynor')));
  }

  // 26i. Fortified Position: immediately places a Guard token via the same Defend-order
  // mechanic, without consuming the once-per-planning-phase Defend allotment.
  {
    let g = newGame('base+bw', seatsF, 29);
    g.factions.raynor!.eventCardsHeld = ['event-fortified-position'];
    g = runRegroup(g);
    const guarded = Object.values(g.planets).flatMap((p) => Object.values(p.areas)).some((a) => a.guard === 'raynor');
    check('Fortified Position places a Guard token in a friendly area', guarded);
    check('Fortified Position does not consume the Defend order allotment', !g.factions.raynor!.orders.defendUsed);
  }
}

// 27. Battle-start play-area Event cards (Retreat/Flawless Attack Plan/Flawless Defense Plan)
// and combat-card-draw Strategy cards (Aggressive/Defensive Strategy), checked at the top of
// resolveSimpleCombat.
{
  const zerglingAtkCard2 = COMBAT_CARDS.find((c) => c.unitType === 'zergling' && c.attack === 6 && c.defense === 3)!;
  const zerglingDefCard2 = COMBAT_CARDS.find((c) => c.unitType === 'zergling' && c.attack === 4 && c.defense === 5)!;

  // 27a. Retreat: cancels the battle and moves the defender's units out, with no cards drawn.
  {
    const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 201);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = [];
    source.occupants.push({ faction: 'raynor', unitType: 'zergling' });
    target.occupants.push({ faction: 'tassadar', unitType: 'zergling' });
    g.factions.tassadar!.eventCardsInPlay = ['event-retreat'];
    const before = { attHand: g.factions.raynor!.hand.length, defHand: g.factions.tassadar!.hand.length };
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
    const targetAfter = g2.planets[planet.id]!.areas[target.id]!;
    check('Retreat cancels the battle: no Combat cards are drawn',
      g2.factions.raynor!.hand.length === before.attHand && g2.factions.tassadar!.hand.length === before.defHand);
    check('Retreat discards itself from the defender\'s play area', !g2.factions.tassadar!.eventCardsInPlay.includes('event-retreat'));
    check('Retreat moves the defender\'s units out of the battle area', !targetAfter.occupants.some((o) => o.faction === 'tassadar'));
    // "Move all of your units from the area" — the attacker's movers complete their move into the
    // vacated area (the battle is canceled, not the Mobilize).
    check('Retreat: the attacker\'s moving units occupy the vacated area',
      targetAfter.occupants.some((o) => o.faction === 'raynor'));
  }

  // 27b/27c. Flawless Attack Plan (+2 attack) / Flawless Defense Plan (+2 health), each side's
  // whole battle, discarded at battle start.
  function flawlessBattle(seed: number, attackerCard?: string, defenderCard?: string) {
    const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], seed);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = [];
    g.factions.raynor!.hand = [];
    g.factions.raynor!.combatDeck = [zerglingAtkCard2.id, zerglingAtkCard2.id, zerglingAtkCard2.id];
    g.factions.raynor!.combatDiscard = [];
    g.factions.tassadar!.hand = [];
    g.factions.tassadar!.combatDeck = [zerglingDefCard2.id];
    g.factions.tassadar!.combatDiscard = [];
    source.occupants.push({ faction: 'raynor', unitType: 'zergling' });
    target.occupants.push({ faction: 'tassadar', unitType: 'zergling' });
    if (attackerCard) g.factions.raynor!.eventCardsInPlay = [attackerCard];
    if (defenderCard) g.factions.tassadar!.eventCardsInPlay = [defenderCard];
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
    const defenderAlive = g2.planets[planet.id]!.areas[target.id]!.occupants.some((o) => o.faction === 'tassadar' && o.unitType === 'zergling');
    return { defenderAlive, cardDiscarded: !g2.factions.tassadar!.eventCardsInPlay.includes(defenderCard ?? '') };
  }
  check('without Flawless Defense Plan, the attack is lethal (baseline)', !flawlessBattle(202).defenderAlive);
  const withDefensePlan = flawlessBattle(203, undefined, 'event-flawless-defense-plan');
  check('Flawless Defense Plan grants +2 health, turning the same attack non-lethal', withDefensePlan.defenderAlive);
  check('Flawless Defense Plan is discarded after being used', withDefensePlan.cardDiscarded);

  // Flawless Attack Plan: +2 attack should turn a marginal (non-lethal) attack lethal.
  const zerglingWeakAtk = COMBAT_CARDS.find((c) => c.unitType === 'zergling' && c.attack === 4 && c.defense === 5)!;
  function flawlessAttackBattle(seed: number, withCard: boolean) {
    const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], seed);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = [];
    g.factions.raynor!.hand = [];
    g.factions.raynor!.combatDeck = [zerglingWeakAtk.id, zerglingWeakAtk.id, zerglingWeakAtk.id];
    g.factions.raynor!.combatDiscard = [];
    g.factions.tassadar!.hand = [];
    g.factions.tassadar!.combatDeck = [zerglingDefCard2.id];
    g.factions.tassadar!.combatDiscard = [];
    source.occupants.push({ faction: 'raynor', unitType: 'zergling' });
    target.occupants.push({ faction: 'tassadar', unitType: 'zergling' });
    if (withCard) g.factions.raynor!.eventCardsInPlay = ['event-flawless-attack-plan'];
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
    return g2.planets[planet.id]!.areas[target.id]!.occupants.some((o) => o.faction === 'tassadar' && o.unitType === 'zergling');
  }
  check('without Flawless Attack Plan, a 4-attack vs 5-health skirmish is non-lethal (baseline)', flawlessAttackBattle(204, false));
  check('Flawless Attack Plan grants +2 attack, turning the same attack lethal', !flawlessAttackBattle(205, true));

  // 27d/27e. Aggressive Strategy (attacker draws 4 instead of 3) / Defensive Strategy (defender
  // draws 3 instead of 1).
  {
    const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 206);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = [];
    g.factions.raynor!.hand = []; g.factions.raynor!.combatDiscard = [];
    g.factions.tassadar!.hand = []; g.factions.tassadar!.combatDiscard = [];
    source.occupants.push({ faction: 'raynor', unitType: 'zergling' });
    target.occupants.push({ faction: 'tassadar', unitType: 'zergling' });
    g.factions.raynor!.eventCardsInPlay = ['event-aggressive-strategy'];
    g.factions.tassadar!.eventCardsInPlay = ['event-defensive-strategy'];
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
    const attDrawn = g2.factions.raynor!.hand.length + g2.factions.raynor!.combatDiscard.length;
    const defDrawn = g2.factions.tassadar!.hand.length + g2.factions.tassadar!.combatDiscard.length;
    check('Aggressive Strategy draws 1 additional Combat card at battle start (4 total)', attDrawn === 4);
    check('Defensive Strategy draws 2 additional Combat cards at battle start (1 + 2, + 2 Protoss Shields = 5 total)', defDrawn === 5);
  }

  // 27f/27g. Progressive Strategy (regrouping-phase-start: draw 1 Event card into hand) /
  // Industrial Strategy (regrouping-phase-start: spend 1 mineral + 1 gas for 1 conquest point).
  {
    let g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 207);
    g.factions.raynor!.eventCardsInPlay = ['event-progressive-strategy'];
    g.eventDraw = ['event-rich-vein', ...g.eventDraw];
    const before = g.factions.raynor!.workerPool;
    g = runRegroup(g);
    // The drawn card (Rich Vein) is held then executed later this same Regrouping Phase (step 8,
    // "Play Event Cards"), so the observable effect is Rich Vein's own +2 workers.
    check('Progressive Strategy draws a card from the Event deck and it is executed this phase (Rich Vein: +2 workers)',
      g.factions.raynor!.workerPool === before + 2);
  }
  {
    function industrialConquest(withCard: boolean) {
      let g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 208);
      if (withCard) g.factions.raynor!.eventCardsInPlay = ['event-industrial-strategy'];
      g.factions.raynor!.resourceTokens = { minerals: 3, gas: 3 };
      g = runRegroup(g);
      return { conquest: g.factions.raynor!.conquest, minerals: g.factions.raynor!.resourceTokens.minerals, gas: g.factions.raynor!.resourceTokens.gas };
    }
    const without = industrialConquest(false);
    const withCard = industrialConquest(true);
    check('Industrial Strategy spends 1 mineral + 1 gas for 1 conquest point at Regrouping Phase start',
      withCard.conquest === without.conquest + 1 && withCard.minerals === without.minerals - 1 && withCard.gas === without.gas - 1);
  }

  // 27h/27i. Heroic Strategy: grants Collateral Damage (destroy enemy base) in any skirmish
  // where the owner exceeds the opponent's health by 3+, or has a front-line hero unit — even
  // though the played card carries no printed collateral-damage keyword.
  {
    const strongZealot2 = [...COMBAT_CARDS].filter((c) => c.unitType === 'zealot').sort((a, b) => b.attack - a.attack)[0]!;
    const weakZealot = [...COMBAT_CARDS].filter((c) => c.unitType === 'zealot').sort((a, b) => a.attack - b.attack)[0]!;

    // Health-margin trigger: a plain (non-collateral) strong card beats the defender by 3+.
    {
      const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 209);
      const planet = Object.values(g.planets)[0]!;
      const areaList = Object.values(planet.areas);
      const source = areaList[0]!; const target = areaList[1]!;
      source.occupants = []; target.occupants = [];
      g.factions.raynor!.hand = [];
      g.factions.raynor!.combatDeck = [strongZealot2.id, strongZealot2.id, strongZealot2.id];
      g.factions.raynor!.combatDiscard = [];
      g.factions.tassadar!.hand = []; g.factions.tassadar!.combatDeck = []; g.factions.tassadar!.combatDiscard = [];
      g.factions.raynor!.eventCardsInPlay = ['event-heroic-strategy'];
      source.occupants.push({ faction: 'raynor', unitType: 'zealot' });
      target.occupants.push({ faction: 'tassadar', unitType: 'zergling' });
      target.base = 'tassadar';
      let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
      g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
      check('Heroic Strategy grants Collateral Damage when the health margin is 3+',
        g2.planets[planet.id]!.areas[target.id]!.base !== 'tassadar');
    }

    // Hero-unit trigger: a weak card (margin < 3) still triggers it via a front-line hero.
    {
      const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 210);
      const planet = Object.values(g.planets)[0]!;
      const areaList = Object.values(planet.areas);
      const source = areaList[0]!; const target = areaList[1]!;
      source.occupants = []; target.occupants = [];
      g.factions.raynor!.hand = [];
      g.factions.raynor!.combatDeck = [weakZealot.id, weakZealot.id, weakZealot.id];
      g.factions.raynor!.combatDiscard = [];
      g.factions.tassadar!.hand = [];
      g.factions.tassadar!.combatDeck = [zerglingDefCard2.id];
      g.factions.tassadar!.combatDiscard = [];
      g.factions.raynor!.eventCardsInPlay = ['event-heroic-strategy'];
      source.occupants.push({ faction: 'raynor', unitType: 'zealot', isHero: true });
      target.occupants.push({ faction: 'tassadar', unitType: 'zergling' });
      target.base = 'tassadar';
      let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
      g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
      check('Heroic Strategy grants Collateral Damage via a front-line hero unit regardless of health margin',
        g2.planets[planet.id]!.areas[target.id]!.base !== 'tassadar');
    }
  }
}

// 28. "At base" Reinforcement technologies (Bunker, Shield Battery) and specialty-support
// Reinforcement (Defense Matrix): gated on `requiresOwnBase`/`specialtySupport` rather than the
// normal unit-type match, reusing the existing Reinforcement-card mechanism (see the
// technologyCards.ts header comment on why these have no printed absolute stat line).
{
  const marineAtkCard = COMBAT_CARDS.find((c) => c.unitType === 'marine' && c.attack === 6 && c.defense === 4)!;
  const marineDefCard = COMBAT_CARDS.find((c) => c.unitType === 'marine' && c.attack === 5 && c.defense === 4)!;

  // 28a. Bunker (terran-tech-0, "+3 Health at base"): a lethal attack on the defender's own base
  // becomes non-lethal once the Bunker reinforcement card is drawn/played there; the same attack
  // stays lethal when the defended area is NOT the defender's base.
  function bunkerSetup(seed: number, isOwnBase: boolean) {
    const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], seed);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = [];
    g.factions.raynor!.hand = [];
    g.factions.raynor!.combatDeck = [marineAtkCard.id, marineAtkCard.id];
    g.factions.raynor!.combatDiscard = [];
    g.factions.tassadar!.hand = ['terran-tech-bunker-c1', marineDefCard.id];
    g.factions.tassadar!.combatDeck = [];
    g.factions.tassadar!.combatDiscard = [];
    source.occupants.push({ faction: 'raynor', unitType: 'marine' });
    target.occupants.push({ faction: 'tassadar', unitType: 'marine' });
    target.base = isOwnBase ? 'tassadar' : undefined;
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
    return !g2.planets[planet.id]!.areas[target.id]!.occupants.some((o) => o.faction === 'tassadar' && o.unitType === 'marine');
  }
  check('Bunker (+3 Health) saves the defender when the battle is on their own base', !bunkerSetup(211, true));
  check('Bunker is withheld (defender dies) when the area is not the defender\'s own base', bunkerSetup(212, false));

  // 28b. Shield Battery (protoss-tech-17, unitType any, "+2 Health on base"): same own-base gate,
  // but eligible with ANY front-line unit type (unitType: 'any').
  {
    const zealotAtkCard = COMBAT_CARDS.find((c) => c.unitType === 'zealot' && c.attack === 6 && c.defense === 7)!;
    const zealotDefCard = COMBAT_CARDS.find((c) => c.unitType === 'zealot' && c.attack === 6 && c.defense === 6)!;
    const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 213);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = [];
    g.factions.raynor!.hand = [];
    g.factions.raynor!.combatDeck = [zealotAtkCard.id, zealotAtkCard.id];
    g.factions.raynor!.combatDiscard = [];
    g.factions.tassadar!.hand = ['protoss-tech-shield-battery-c1', zealotDefCard.id];
    g.factions.tassadar!.combatDeck = [];
    g.factions.tassadar!.combatDiscard = [];
    source.occupants.push({ faction: 'raynor', unitType: 'zealot' });
    target.occupants.push({ faction: 'tassadar', unitType: 'zealot' });
    target.base = 'tassadar';
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
    const defenderSurvives = !g2.planets[planet.id]!.areas[target.id]!.occupants
      .some((o) => o.faction === 'tassadar' && o.unitType === 'zealot');
    check('Shield Battery (+2 Health on base) saves the defender on their own base', !defenderSurvives);
  }

  // 28c. Defense Matrix (terran-tech-15, unitType science-vessel, specialtySupport, "+1 Health
  // where the Science Vessel supports"): eligible via a SUPPORTING Science Vessel, independent of
  // the front-line unit's own type and regardless of whose base the battle is on.
  {
    const matrixAtkCard = COMBAT_CARDS.find((c) => c.unitType === 'marine' && c.attack === 5 && c.defense === 4)!;
    const matrixDefCard = COMBAT_CARDS.find((c) => c.unitType === 'marine' && c.attack === 5 && c.defense === 5)!;
    const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 214);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = [];
    g.factions.raynor!.hand = [];
    g.factions.raynor!.combatDeck = [matrixAtkCard.id, matrixAtkCard.id];
    g.factions.raynor!.combatDiscard = [];
    g.factions.tassadar!.hand = [matrixDefCard.id];
    g.factions.tassadar!.technologyInPlay = ['terran-tech-defense-matrix'];
    g.factions.tassadar!.combatDeck = [];
    g.factions.tassadar!.combatDiscard = [];
    source.occupants.push({ faction: 'raynor', unitType: 'marine' });
    target.occupants.push({ faction: 'tassadar', unitType: 'marine' });
    target.occupants.push({ faction: 'tassadar', unitType: 'science-vessel' });
    target.base = undefined;
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
    const defenderSurvives = !g2.planets[planet.id]!.areas[target.id]!.occupants
      .some((o) => o.faction === 'tassadar' && o.unitType === 'marine');
    check('Defense Matrix (+1 Health) applies via a supporting Science Vessel, regardless of base', !defenderSurvives);
  }
}

// 29. Reinforcement cards carrying `keywords` (Psionic Storm, Irradiate: "+N Att, Ground/Fly
// Splash" — extends the existing splash-trigger/detector consultation, previously read only from
// the mandatory standard card, to also read from an accompanying Reinforcement card) and the
// `requiresVsGround` gate (Sunken Colony: "+2 Att on base vs ground").
{
  // 29a. Psionic Storm (protoss-tech-5, high-templar): eligible via `specialtySupport` (a
  // High Templar supporting the front line, since High Templar is an assist-only unit and can
  // never itself be a front-line unit). Its Reinforcement card's own `splash` keyword must
  // trigger the once-per-battle splash resolution and destroy a second, unengaged defender unit
  // beyond the one killed by the boosted front-line attack.
  {
    const zealotCard = COMBAT_CARDS.find((c) => c.unitType === 'zealot' && c.attack === 6 && c.defense === 7)!;
    const zerglingDefCard = COMBAT_CARDS.find((c) => c.unitType === 'zergling' && c.attack === 5 && c.defense === 5)!;
    const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 215);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = [];
    g.factions.tassadar!.hand = [];
    g.factions.tassadar!.combatDeck = ['protoss-tech-psionic-storm-c1', zealotCard.id];
    g.factions.tassadar!.combatDiscard = [];
    g.factions.overmind!.hand = [];
    g.factions.overmind!.combatDeck = [zerglingDefCard.id];
    g.factions.overmind!.combatDiscard = [];
    source.occupants.push({ faction: 'tassadar', unitType: 'zealot' });
    source.occupants.push({ faction: 'tassadar', unitType: 'high-templar' });
    target.occupants.push({ faction: 'overmind', unitType: 'zergling' });
    target.occupants.push({ faction: 'overmind', unitType: 'zergling' });
    let g2 = placeOrder(g, 'tassadar', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { tassadar: () => target.id } });
    const survivors = g2.planets[planet.id]!.areas[target.id]!.occupants.filter((o) => o.faction === 'overmind');
    check('Psionic Storm splash (via Reinforcement keywords) destroys both the front-line and a second defender', survivors.length === 0);
  }

  // 29b. Irradiate (terran-tech-16, science-vessel): same specialtySupport + splash-from-
  // Reinforcement mechanism, Terran side (Science Vessel is likewise assist-only).
  {
    const marineCard = COMBAT_CARDS.find((c) => c.unitType === 'marine' && c.attack === 6 && c.defense === 4)!;
    const zerglingDefCard = COMBAT_CARDS.find((c) => c.unitType === 'zergling' && c.attack === 5 && c.defense === 5)!;
    const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 216);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = [];
    g.factions.raynor!.hand = [];
    g.factions.raynor!.combatDeck = ['terran-tech-irradiate-c1', marineCard.id];
    g.factions.raynor!.combatDiscard = [];
    g.factions.overmind!.hand = [];
    g.factions.overmind!.combatDeck = [zerglingDefCard.id];
    g.factions.overmind!.combatDiscard = [];
    source.occupants.push({ faction: 'raynor', unitType: 'marine' });
    source.occupants.push({ faction: 'raynor', unitType: 'science-vessel' });
    target.occupants.push({ faction: 'overmind', unitType: 'zergling' });
    target.occupants.push({ faction: 'overmind', unitType: 'zergling' });
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
    const survivors = g2.planets[planet.id]!.areas[target.id]!.occupants.filter((o) => o.faction === 'overmind');
    check('Irradiate splash (via Reinforcement keywords) destroys both the front-line and a second defender', survivors.length === 0);
  }

  // 29c/d. Sunken Colony (zerg-tech-17, any, "+2 Att on base vs ground"): a defender's counter-
  // attack becomes lethal against a GROUND attacker on the defender's own base, but the same
  // bonus is withheld (attacker survives) against a FLYING attacker, even though the defender
  // holds the identical Sunken Colony reinforcement card in both cases.
  function sunkenSetup(seed: number, attUnitType: string, attCard: { id: string }) {
    const zerglingAtkCard = COMBAT_CARDS.find((c) => c.unitType === 'zergling' && c.attack === 4 && c.defense === 5)!;
    const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], seed);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = []; source.base = undefined;
    source.strategic = false; target.strategic = false;
    g.factions.raynor!.hand = [];
    g.factions.raynor!.combatDeck = [attCard.id];
    g.factions.raynor!.combatDiscard = [];
    g.factions.overmind!.hand = ['zerg-tech-sunken-colony-c1', zerglingAtkCard.id];
    g.factions.overmind!.combatDeck = [];
    g.factions.overmind!.combatDiscard = [];
    source.occupants.push({ faction: 'raynor', unitType: attUnitType });
    target.occupants.push({ faction: 'overmind', unitType: 'zergling' });
    target.base = 'overmind';
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
    const p2 = g2.planets[planet.id]!;
    const raynorAlive = p2.areas[source.id]!.occupants.some((o) => o.faction === 'raynor')
      || p2.areas[target.id]!.occupants.some((o) => o.faction === 'raynor');
    return !raynorAlive;
  }
  const marineCard = COMBAT_CARDS.find((c) => c.unitType === 'marine' && c.attack === 5 && c.defense === 5)!;
  const valkyrieCard = COMBAT_CARDS.find((c) => c.unitType === 'valkyrie' && c.attack === 7 && c.defense === 6)!;
  check('Sunken Colony (+2 Att on base vs ground) kills a ground attacker', sunkenSetup(217, 'marine', marineCard));
  check('Sunken Colony is withheld (attacker survives) vs a flying attacker', !sunkenSetup(218, 'valkyrie', valkyrieCard));
}

// 30. Scanner Sweep (terran-tech-20, "Ditch this card for a Detector") — the detector keyword
// consulted from an accompanying Reinforcement card also cancels cloaking, mirroring the
// Psionic Storm/Irradiate splash primitive (section 29) but for the detector check instead.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  const strongZealot = [...COMBAT_CARDS].filter((c) => c.unitType === 'zealot').sort((a, b) => b.attack - a.attack)[0]!;
  function scannerBattle(seed: number, withScanner: boolean) {
    const g = newGame('base+bw', seatsF, seed);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = [];
    g.factions.raynor!.hand = [];
    g.factions.raynor!.technologyInPlay = withScanner ? ['terran-tech-scanner-sweep'] : [];
    g.factions.raynor!.combatDeck = [strongZealot.id, strongZealot.id, strongZealot.id];
    g.factions.raynor!.combatDiscard = [];
    g.factions.tassadar!.hand = [];
    g.factions.tassadar!.combatDeck = [];
    g.factions.tassadar!.combatDiscard = [];
    source.occupants.push({ faction: 'raynor', unitType: 'zealot' });
    target.occupants.push({ faction: 'tassadar', unitType: 'dark-templar' }); // cloaking (bw)
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
    return Object.values(g2.planets[planet.id]!.areas).some((a) => a.occupants.some((o) => o.unitType === 'dark-templar'));
  }
  check('without Scanner Sweep, a cloaked defender survives (baseline)', scannerBattle(301, false));
  check('Scanner Sweep (play area, returned at battle start) gives Detector and cancels enemy cloaking', !scannerBattle(302, true));
}

// 31. Regrouping Phase step 9 "Discard Combat Cards" (StarCraft_rules.pdf.txt p.14): players
// discard down to their hand limit (6 normally, 8 for Terran) at the end of every round; a
// "Hand limit +1" play-area technology (Khaydarin Core/Improved Reactors/Gamete Meiosis) raises
// that limit by 1 per copy in play.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  const anyCard = COMBAT_CARDS[0]!;
  {
    const g = newGame('base+bw', seatsF, 401);
    g.factions.tassadar!.hand = Array.from({ length: 9 }, () => anyCard.id); // protoss limit = 6
    const g2 = runRegroup(g);
    check('Discard Combat Cards enforces the base hand limit (6) at Regrouping Phase end',
      g2.factions.tassadar!.hand.length === 6);
  }
  {
    const g = newGame('base+bw', seatsF, 402);
    g.factions.raynor!.hand = Array.from({ length: 10 }, () => anyCard.id); // terran limit = 8
    const g2 = runRegroup(g);
    check('Discard Combat Cards enforces the Terran hand limit (8)',
      g2.factions.raynor!.hand.length === 8);
  }
  {
    const g = newGame('base+bw', seatsF, 403);
    g.factions.tassadar!.hand = Array.from({ length: 9 }, () => anyCard.id);
    g.factions.tassadar!.technologyInPlay = ['protoss-tech-khaydarin-core']; // Khaydarin Core (Hand limit +1)
    const g2 = runRegroup(g);
    check('Khaydarin Core (Hand limit +1) raises the discard threshold to 7',
      g2.factions.tassadar!.hand.length === 7);
  }
}

// 32. Arbiter's "Cloaking Field" (protoss-tech, play-area, permanent — no card draw needed): a
// front-line ally survives destruction (withdraws) whenever an Arbiter supports its skirmish,
// as long as the owner has purchased this technology, mirroring the intrinsic-unit cloaking
// check but gated on `technologyInPlay` + a support Arbiter instead of a unit/card keyword.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  const cloakingFieldTechId = TECHNOLOGY_CARDS.find((t) => t.race === 'protoss' && t.name === 'Cloaking Field')!.id;
  const strongZergling = [...COMBAT_CARDS].filter((c) => c.unitType === 'zergling').sort((a, b) => b.attack - a.attack)[0]!;
  const weakZealot = [...COMBAT_CARDS].filter((c) => c.unitType === 'zealot').sort((a, b) => a.attack - b.attack)[0]!;
  function arbiterBattle(seed: number, withTech: boolean) {
    const g = newGame('base+bw', seatsF, seed);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = []; source.base = undefined;
    source.strategic = false; target.strategic = false;
    g.factions.tassadar!.hand = [];
    g.factions.tassadar!.combatDeck = [weakZealot.id];
    g.factions.tassadar!.combatDiscard = [];
    g.factions.tassadar!.technologyInPlay = withTech ? [cloakingFieldTechId] : [];
    g.factions.overmind!.hand = [];
    g.factions.overmind!.combatDeck = [strongZergling.id];
    g.factions.overmind!.combatDiscard = [];
    source.occupants.push({ faction: 'tassadar', unitType: 'zealot' }, { faction: 'tassadar', unitType: 'arbiter' });
    target.occupants.push({ faction: 'overmind', unitType: 'zergling' });
    target.base = 'overmind';
    let g2 = placeOrder(g, 'tassadar', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { tassadar: () => target.id } });
    const p2 = g2.planets[planet.id]!;
    return p2.areas[source.id]!.occupants.some((o) => o.unitType === 'zealot') || p2.areas[target.id]!.occupants.some((o) => o.unitType === 'zealot');
  }
  check('without Cloaking Field, the supported Zealot dies to a strong Zergling (baseline)', !arbiterBattle(501, false));
  check('Cloaking Field (Arbiter support, no card draw) lets the Zealot survive destruction', arbiterBattle(502, true));
}

// 33. Plague (zerg-tech-9, defiler): same specialtySupport + splash/detector-from-Reinforcement
// mechanism as Psionic Storm/Irradiate, but with NO attack/health bonus of its own (Defiler is
// likewise assist-only) — the front-line unit's own card must secure the kill unassisted, and
// Plague's `splash` keyword still triggers the once-per-battle splash resolution.
{
  const zerglingCard = COMBAT_CARDS.find((c) => c.unitType === 'zergling' && c.attack === 6 && c.defense === 3)!;
  const marineDefCard = COMBAT_CARDS.find((c) => c.unitType === 'marine' && c.attack === 5 && c.defense === 4)!;
  const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 217);
  const planet = Object.values(g.planets)[0]!;
  const areaList = Object.values(planet.areas);
  const source = areaList[0]!; const target = areaList[1]!;
  source.occupants = []; target.occupants = []; source.base = undefined;
    source.strategic = false; target.strategic = false;
  g.factions.overmind!.hand = [];
  g.factions.overmind!.combatDeck = ['zerg-tech-plague-c1', zerglingCard.id];
  g.factions.overmind!.combatDiscard = [];
  g.factions.raynor!.hand = [];
  g.factions.raynor!.combatDeck = [marineDefCard.id];
  g.factions.raynor!.combatDiscard = [];
  source.occupants.push({ faction: 'overmind', unitType: 'zergling' });
  source.occupants.push({ faction: 'overmind', unitType: 'defiler' });
  target.occupants.push({ faction: 'raynor', unitType: 'marine' });
  target.occupants.push({ faction: 'raynor', unitType: 'marine' });
  target.base = 'raynor';
  let g2 = placeOrder(g, 'overmind', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
  g2 = runExecution(g2, { mobilize: { overmind: () => target.id } });
  const survivors = g2.planets[planet.id]!.areas[target.id]!.occupants.filter((o) => o.faction === 'raynor');
  check('Plague splash (via Reinforcement keywords, no stat bonus) destroys both the front-line and a second defender', survivors.length === 0);
}

// 34. Owner-confirmed "force-destroy" and "nullify-attack" tech-card families (Leg Enhancements,
// Charon Boosters, Spawn Brooding, Feedback, Ensnare, Optic Flare, Stasis Field, Dark Swarm) plus
// the vehicle-gate on Heal and the Restoration draw-bonus. Each is isolated with a single
// deterministic skirmish; a shared helper builds the 2-area, 1-attacker-front battle.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  type Setup = {
    attFaction: FactionId; defFaction: FactionId;
    attFront: string; attSupport?: string[]; attDeck: string[]; attTech?: string[];
    defFront: string; defSupport?: string[]; defDeck: string[]; defTech?: string[];
  };
  function setupSkirmish(seed: number, cfg: Setup) {
    const g = newGame('base+bw', seatsF, seed);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = []; source.base = undefined;
    source.strategic = false; target.strategic = false;
    const af = g.factions[cfg.attFaction]!; const df = g.factions[cfg.defFaction]!;
    af.hand = []; af.combatDeck = [...cfg.attDeck]; af.combatDiscard = [];
    df.hand = []; df.combatDeck = [...cfg.defDeck]; df.combatDiscard = [];
    af.technologyInPlay = cfg.attTech ?? [];
    df.technologyInPlay = cfg.defTech ?? [];
    source.occupants.push({ faction: cfg.attFaction, unitType: cfg.attFront as never });
    for (const u of cfg.attSupport ?? []) source.occupants.push({ faction: cfg.attFaction, unitType: u as never });
    target.occupants.push({ faction: cfg.defFaction, unitType: cfg.defFront as never });
    for (const u of cfg.defSupport ?? []) target.occupants.push({ faction: cfg.defFaction, unitType: u as never });
    target.base = cfg.defFaction;
    let g2 = placeOrder(g, cfg.attFaction, { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { [cfg.attFaction]: () => target.id } as never });
    return { g2, sourceId: source.id, targetId: target.id, planetId: planet.id };
  }
  const findCard = (unitType: string, attack: number, defense: number) =>
    COMBAT_CARDS.find((c) => c.unitType === unitType && c.attack === attack && c.defense === defense)!;
  const grantedId = (_unitType: string, name: string) => `${TECHNOLOGY_CARDS.find((t) => t.name === name && t.editions.includes('base+bw'))!.id}-c1`;
  const techId = (_unitType: string, name: string) => TECHNOLOGY_CARDS.find((t) => t.name === name && t.editions.includes('base+bw'))!.id;

  // Leg Enhancements (Protoss BW, play area): "if you are the attacker, your opponent must destroy
  // 1 of his participating ground units whose cost is less than the number of your Zealots".
  // 2 Zealots attacking -> a Marine (cost 1) qualifies; with 1 Zealot nothing qualifies.
  {
    const legEnhId = techId('zealot', 'Leg Enhancements');
    const zealotCard = findCard('zealot', 5, 7);
    const marineCard = findCard('marine', 6, 6);
    function legEnhBattle(seed: number, withTech: boolean, zealots: number) {
      const { g2, targetId, planetId } = setupSkirmish(seed, {
        attFaction: 'tassadar', defFaction: 'raynor',
        attFront: 'zealot', attSupport: Array(zealots - 1).fill('zealot'), attDeck: [zealotCard.id], attTech: withTech ? [legEnhId] : [],
        defFront: 'marine', defSupport: ['marine'], defDeck: [marineCard.id],
      });
      return g2.log.filter((l) => l.msg.startsWith('Leg Enhancements')).length;
    }
    check('without Leg Enhancements nothing is destroyed at battle start (baseline)', legEnhBattle(601, false, 2) === 0);
    check('Leg Enhancements (2 Zealots) forces the rival to destroy a Marine (cost 1 < 2)', legEnhBattle(602, true, 2) === 1);
    check('Leg Enhancements (1 Zealot) has no qualifying target (Marine cost 1 is not < 1)', legEnhBattle(605, true, 1) === 0);
  }

  // Charon Boosters (Terran BW, play area): "if you are the defender and have a Goliath in the
  // battle, opponent must destroy 1 of his participating flying units".
  {
    const charonId = techId('goliath', 'Charon Boosters');
    const mutaCard = COMBAT_CARDS.find((c) => c.unitType === 'mutalisk')!;
    const goliathCard = COMBAT_CARDS.find((c) => c.unitType === 'goliath')!;
    function charonBattle(seed: number, withTech: boolean) {
      const { g2 } = setupSkirmish(seed, {
        attFaction: 'overmind', defFaction: 'raynor',
        attFront: 'mutalisk', attSupport: ['mutalisk'], attDeck: [mutaCard.id],
        defFront: 'goliath', defDeck: [goliathCard.id], defTech: withTech ? [charonId] : [],
      });
      return g2.log.filter((l) => l.msg.startsWith('Charon Boosters')).length;
    }
    check('without Charon Boosters no flyer is destroyed at battle start (baseline)', charonBattle(603, false) === 0);
    check('Charon Boosters (defending Goliath) forces the attacker to destroy 1 flying unit', charonBattle(604, true) === 1);
  }
  // Spawn Brooding (Queen, Reinforcement): caster's owner chooses which rival ground unit dies.
  {
    const spawnId = grantedId('queen', 'Spawn Brooding');
    const zerglingCard = findCard('zergling', 4, 5);
    const marineCard = findCard('marine', 6, 6);
    function spawnBattle(seed: number, withCard: boolean) {
      const { g2, targetId, planetId } = setupSkirmish(seed, {
        attFaction: 'overmind', defFaction: 'raynor',
        attFront: 'zergling', attSupport: ['queen'], attDeck: withCard ? [zerglingCard.id, spawnId] : [zerglingCard.id],
        defFront: 'marine', defSupport: ['marine'], defDeck: [marineCard.id],
      });
      return g2.planets[planetId]!.areas[targetId]!.occupants.filter((o) => o.unitType === 'marine' && o.faction === 'raynor').length;
    }
    check('without Spawn Brooding, both defender marines survive (baseline)', spawnBattle(605, false) === 2);
    check('Spawn Brooding force-destroys a rival ground unit regardless of combat math', spawnBattle(606, true) === 1);
  }

  // Feedback (Dark Archon, Reinforcement): destroys a rival assist unit; requires the Dark
  // Archon (caster's own support) to survive.
  {
    const feedbackId = grantedId('dark-archon', 'Feedback');
    const dragoonCard = findCard('dragoon', 5, 7);
    const marineCard = findCard('marine', 6, 6);
    function feedbackBattle(seed: number, withCard: boolean) {
      const { g2, targetId, planetId } = setupSkirmish(seed, {
        attFaction: 'tassadar', defFaction: 'raynor',
        attFront: 'dragoon', attSupport: ['dark-archon'], attDeck: withCard ? [dragoonCard.id, feedbackId] : [dragoonCard.id],
        defFront: 'marine', defSupport: ['science-vessel'], defDeck: [marineCard.id],
      });
      return g2.planets[planetId]!.areas[targetId]!.occupants.some((o) => o.unitType === 'science-vessel');
    }
    check('without Feedback, the rival Science Vessel (assist) survives (baseline)', feedbackBattle(607, false));
    check('Feedback destroys the rival assist unit while the Dark Archon survives', !feedbackBattle(608, true));
  }

  // Ensnare (Queen, Reinforcement): zeroes the opponent's numeric support bonus for this
  // skirmish only.
  {
    const ensnareId = grantedId('queen', 'Ensnare');
    const zerglingCard = findCard('zergling', 5, 6);
    const marineCard = findCard('marine', 5, 4);
    function ensnareBattle(seed: number, withCard: boolean) {
      const { g2, sourceId, targetId, planetId } = setupSkirmish(seed, {
        attFaction: 'overmind', defFaction: 'raynor',
        attFront: 'zergling', attSupport: ['queen'], attDeck: withCard ? [zerglingCard.id, ensnareId] : [zerglingCard.id],
        defFront: 'marine', defSupport: ['marine'], defDeck: [marineCard.id],
      });
      const p = g2.planets[planetId]!;
      return p.areas[sourceId]!.occupants.some((o) => o.unitType === 'zergling') || p.areas[targetId]!.occupants.some((o) => o.unitType === 'zergling');
    }
    check('without Ensnare, the marine\'s +1 support bonus is lethal to the zergling (baseline)', !ensnareBattle(609, false));
    check('Ensnare nullifies the opposing support bonus, and the zergling survives', ensnareBattle(610, true));
  }

  // Optic Flare (Medic, Reinforcement): reduces the opponent's attack to 0 for this skirmish.
  {
    const opticId = grantedId('medic', 'Optic Flare');
    const marineCard = findCard('marine', 6, 6);
    const zerglingCard = findCard('zergling', 6, 3);
    function opticBattle(seed: number, withCard: boolean) {
      const { g2, sourceId, targetId, planetId } = setupSkirmish(seed, {
        attFaction: 'raynor', defFaction: 'overmind',
        attFront: 'marine', attSupport: ['medic'], attDeck: withCard ? [marineCard.id, opticId] : [marineCard.id],
        defFront: 'zergling', defDeck: [zerglingCard.id],
      });
      const p = g2.planets[planetId]!;
      return p.areas[sourceId]!.occupants.some((o) => o.unitType === 'marine') || p.areas[targetId]!.occupants.some((o) => o.unitType === 'marine');
    }
    check('without Optic Flare, the strong zergling attack is lethal to the marine (baseline)', !opticBattle(611, false));
    check('Optic Flare zeroes the opponent\'s attack, and the marine survives', opticBattle(612, true));
  }

  // Stasis Field (Arbiter, Reinforcement): both sides have attack 0 for this skirmish.
  {
    const stasisId = grantedId('arbiter', 'Stasis Field');
    const zealotCard = findCard('zealot', 7, 5);
    const marineCard = findCard('marine', 6, 4);
    function stasisBattle(seed: number, withCard: boolean) {
      const { g2, sourceId, targetId, planetId } = setupSkirmish(seed, {
        attFaction: 'tassadar', defFaction: 'raynor',
        attFront: 'zealot', attSupport: ['arbiter'], attDeck: withCard ? [zealotCard.id, stasisId] : [zealotCard.id],
        defFront: 'marine', defDeck: [marineCard.id],
      });
      const p = g2.planets[planetId]!;
      const zealotAlive = p.areas[sourceId]!.occupants.some((o) => o.unitType === 'zealot') || p.areas[targetId]!.occupants.some((o) => o.unitType === 'zealot');
      const marineAlive = p.areas[targetId]!.occupants.some((o) => o.unitType === 'marine');
      return zealotAlive && marineAlive;
    }
    check('without Stasis Field, both units mutually destroy each other (baseline)', !stasisBattle(613, false));
    check('Stasis Field zeroes both attacks, and both units survive', stasisBattle(614, true));
  }

  // Dark Swarm (Defiler, Reinforcement): zeroes the opponent's attack entirely if their
  // front-line unit is a GROUND unit.
  {
    const swarmId = grantedId('defiler', 'Dark Swarm');
    const zerglingCard = findCard('zergling', 4, 5);
    const marineCard = findCard('marine', 6, 6);
    function swarmBattle(seed: number, withCard: boolean) {
      const { g2, sourceId, targetId, planetId } = setupSkirmish(seed, {
        attFaction: 'overmind', defFaction: 'raynor',
        attFront: 'zergling', attSupport: ['defiler'], attDeck: withCard ? [zerglingCard.id, swarmId] : [zerglingCard.id],
        defFront: 'marine', defDeck: [marineCard.id],
      });
      const p = g2.planets[planetId]!;
      return p.areas[sourceId]!.occupants.some((o) => o.unitType === 'zergling') || p.areas[targetId]!.occupants.some((o) => o.unitType === 'zergling');
    }
    check('without Dark Swarm, the marine\'s ground attack is lethal to the zergling (baseline)', !swarmBattle(615, false));
    check('Dark Swarm zeroes the opposing ground unit\'s attack, and the zergling survives', swarmBattle(616, true));
  }

  // Heal (Medic, Reinforcement): +2 Health, but only for a non-vehicle front-line unit
  // (owner-confirmed vehicle list excludes Ghost).
  {
    const healId = grantedId('medic', 'Heal');
    const marineCard = findCard('marine', 6, 4);
    const hydraVsMarine = findCard('zergling', 5, 4);
    function healNonVehicleBattle(seed: number, withCard: boolean) {
      const { g2, sourceId, targetId, planetId } = setupSkirmish(seed, {
        attFaction: 'raynor', defFaction: 'overmind',
        attFront: 'marine', attSupport: ['medic'], attDeck: withCard ? [marineCard.id, healId] : [marineCard.id],
        defFront: 'zergling', defDeck: [hydraVsMarine.id],
      });
      const p = g2.planets[planetId]!;
      return p.areas[sourceId]!.occupants.some((o) => o.unitType === 'marine') || p.areas[targetId]!.occupants.some((o) => o.unitType === 'marine');
    }
    check('without Heal, the zergling attack is lethal to the marine (baseline)', !healNonVehicleBattle(617, false));
    check('Heal grants +2 Health to the non-vehicle marine, and it survives', healNonVehicleBattle(618, true));

    const goliathCard = findCard('goliath', 6, 7);
    const hydraVsGoliath = findCard('hydralisk', 7, 6);
    function healVehicleGateBattle(seed: number) {
      const { g2, sourceId, targetId, planetId } = setupSkirmish(seed, {
        attFaction: 'raynor', defFaction: 'overmind',
        attFront: 'goliath', attSupport: ['medic'], attDeck: [goliathCard.id, healId],
        defFront: 'hydralisk', defDeck: [hydraVsGoliath.id],
      });
      const p = g2.planets[planetId]!;
      return p.areas[sourceId]!.occupants.some((o) => o.unitType === 'goliath') || p.areas[targetId]!.occupants.some((o) => o.unitType === 'goliath');
    }
    check('Heal is withheld from a vehicle (Goliath), which dies to the same attack despite holding the card', !healVehicleGateBattle(619));
  }

  // Restoration (Terran BW, play area): "if you have a Medic in the battle, you may draw 1
  // additional Combat card" (battle start).
  {
    const restorationId = techId('medic', 'Restoration');
    const marineCard = findCard('marine', 5, 5);
    const junk = COMBAT_CARDS.find((c) => c.unitType === 'zergling')!.id;
    function restorationDraws(seed: number, withTech: boolean) {
      const { g2 } = setupSkirmish(seed, {
        attFaction: 'raynor', defFaction: 'overmind',
        attFront: 'marine', attSupport: ['medic'], attDeck: [marineCard.id, junk, junk, junk, junk, junk], attTech: withTech ? [restorationId] : [],
        defFront: 'zergling', defDeck: [junk],
      });
      return g2.log.filter((l) => l.msg.startsWith('Restoration')).length;
    }
    check('without Restoration no extra draw (baseline)', restorationDraws(620, false) === 0);
    check('Restoration with a Medic present draws 1 additional Combat card at battle start', restorationDraws(621, true) === 1);
  }}

// 35. Batch 6: Metabolic Boost (kill-triggered Zergling health), Parasite (Queen becomes a
// detector, play-area), EMP Shockwave (Science Vessel Reinforcement: cancels the opponent's own
// Reinforcement card and grants a conditional attack bonus vs Archon/Protoss).
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  type Setup = {
    attFaction: FactionId; defFaction: FactionId;
    attFront: string; attSupport?: string[]; attDeck: string[]; attHand?: string[]; attTech?: string[];
    defFront: string; defSupport?: string[]; defDeck: string[]; defHand?: string[]; defTech?: string[];
  };
  function setupSkirmish(seed: number, cfg: Setup) {
    const g = newGame('base+bw', seatsF, seed);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = []; source.base = undefined;
    source.strategic = false; target.strategic = false;
    const af = g.factions[cfg.attFaction]!; const df = g.factions[cfg.defFaction]!;
    // Battle-start draw is asymmetric (attacker +3, defender +1 — game.ts ~line 631-632), so a
    // defender-held Reinforcement card (on top of its own front card) must already be sitting in
    // hand BEFORE the battle draw, exactly like a card retained from a previous round; only the
    // front card comes from the fresh 1-card draw.
    af.hand = [...(cfg.attHand ?? [])]; af.combatDeck = [...cfg.attDeck]; af.combatDiscard = [];
    df.hand = [...(cfg.defHand ?? [])]; df.combatDeck = [...cfg.defDeck]; df.combatDiscard = [];
    af.technologyInPlay = cfg.attTech ?? [];
    df.technologyInPlay = cfg.defTech ?? [];
    source.occupants.push({ faction: cfg.attFaction, unitType: cfg.attFront as never });
    for (const u of cfg.attSupport ?? []) source.occupants.push({ faction: cfg.attFaction, unitType: u as never });
    target.occupants.push({ faction: cfg.defFaction, unitType: cfg.defFront as never });
    for (const u of cfg.defSupport ?? []) target.occupants.push({ faction: cfg.defFaction, unitType: u as never });
    target.base = cfg.defFaction;
    let g2 = placeOrder(g, cfg.attFaction, { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { [cfg.attFaction]: () => target.id } as never });
    return { g2, sourceId: source.id, targetId: target.id, planetId: planet.id };
  }
  const findCard = (unitType: string, attack: number, defense: number) =>
    COMBAT_CARDS.find((c) => c.unitType === unitType && c.attack === attack && c.defense === defense)!;
  const grantedId = (_unitType: string, name: string) => `${TECHNOLOGY_CARDS.find((t) => t.name === name && t.editions.includes('base+bw'))!.id}-c1`;
  const techId = (_unitType: string, name: string) => TECHNOLOGY_CARDS.find((t) => t.name === name && t.editions.includes('base+bw'))!.id;

  // Metabolic Boost (Zergling, play-area): +2 Health, but only if the Zergling's own attack
  // destroys its target this skirmish.
  {
    const metabolicId = techId('zergling', 'Metabolic Boost');
    const zerglingCard = findCard('zergling', 5, 4);
    const marineCard = findCard('marine', 5, 4);
    function metabolicBattle(seed: number, withTech: boolean) {
      const { g2, sourceId, targetId, planetId } = setupSkirmish(seed, {
        attFaction: 'overmind', defFaction: 'raynor',
        attFront: 'zergling', attDeck: [zerglingCard.id], attTech: withTech ? [metabolicId] : [],
        defFront: 'marine', defDeck: [marineCard.id],
      });
      const p = g2.planets[planetId]!;
      return p.areas[sourceId]!.occupants.some((o) => o.unitType === 'zergling') || p.areas[targetId]!.occupants.some((o) => o.unitType === 'zergling');
    }
    check('without Metabolic Boost, the marine\'s counter-attack kills the zergling despite its own kill (baseline)', !metabolicBattle(701, false));
    check('Metabolic Boost grants +2 Health after a kill, and the zergling survives the counter-attack', metabolicBattle(702, true));
  }

  // Parasite (Queen, play-area): "queens become detectors" — cancels an opposing cloaked unit's
  // withdrawal, same mechanism as Arbiter's Cloaking Field/Scanner Sweep.
  {
    const parasiteId = techId('queen', 'Parasite');
    const strongZergling = findCard('zergling', 6, 3);
    const weakDarkTemplar = COMBAT_CARDS.find((c) => c.unitType === 'dark-templar' && c.attack === 6 && c.defense === 6)!;
    function parasiteBattle(seed: number, withTech: boolean) {
      const { g2, sourceId, targetId, planetId } = setupSkirmish(seed, {
        attFaction: 'overmind', defFaction: 'tassadar',
        attFront: 'zergling', attSupport: ['queen'], attDeck: [strongZergling.id], attTech: withTech ? [parasiteId] : [],
        defFront: 'dark-templar', defDeck: [weakDarkTemplar.id], // dark-templar: intrinsic cloaking (base game)
      });
      const p = g2.planets[planetId]!;
      void sourceId; void targetId;
      return Object.values(p.areas).some((a) => a.occupants.some((o) => o.unitType === 'dark-templar'));
    }
    check('without Parasite, the cloaked Dark Templar withdraws instead of being destroyed (baseline)', parasiteBattle(703, false));
    check('Parasite grants the Queen a detector, canceling the cloaking and destroying the Dark Templar', !parasiteBattle(704, true));
  }

  // EMP Shockwave (Science Vessel, Reinforcement): cancels the opponent's own Reinforcement card
  // entirely, and grants +3 Att vs Archon (or +1 vs any Protoss unit otherwise).
  {
    const empId = grantedId('science-vessel', 'EMP Shockwave');
    const carapaceId = grantedId('any', 'Improved Carapace'); // zerg 'any' Reinforcement, +1 Health, no support required
    const marineCard = findCard('marine', 5, 4);
    const zerglingCard = findCard('zergling', 4, 5);
    function empCancelBattle(seed: number, withEmp: boolean) {
      const { g2, sourceId, targetId, planetId } = setupSkirmish(seed, {
        attFaction: 'raynor', defFaction: 'overmind',
        attFront: 'marine', attSupport: withEmp ? ['science-vessel'] : [], attDeck: withEmp ? [marineCard.id, empId] : [marineCard.id],
        defFront: 'zergling', defDeck: [zerglingCard.id], defHand: [carapaceId],
      });
      const p = g2.planets[planetId]!;
      return p.areas[sourceId]!.occupants.some((o) => o.unitType === 'zergling') || p.areas[targetId]!.occupants.some((o) => o.unitType === 'zergling');
    }
    check('without EMP Shockwave, the defender\'s Improved Carapace reinforcement lets the zergling survive (baseline)', empCancelBattle(705, false));
    check('EMP Shockwave cancels the opponent\'s Improved Carapace reinforcement, and the zergling is destroyed', !empCancelBattle(706, true));

    const protossZealotCard = findCard('zealot', 5, 6);
    function empArchonBonusBattle(seed: number, withEmp: boolean) {
      const { g2, sourceId, targetId, planetId } = setupSkirmish(seed, {
        attFaction: 'raynor', defFaction: 'tassadar',
        attFront: 'marine', attSupport: withEmp ? ['science-vessel'] : [], attDeck: withEmp ? [marineCard.id, empId] : [marineCard.id],
        defFront: 'zealot', defDeck: [protossZealotCard.id],
      });
      const p = g2.planets[planetId]!;
      return p.areas[sourceId]!.occupants.some((o) => o.unitType === 'zealot') || p.areas[targetId]!.occupants.some((o) => o.unitType === 'zealot');
    }
    check('without EMP Shockwave, the marine\'s attack is not lethal to the zealot (baseline)', empArchonBonusBattle(707, false));
    check('EMP Shockwave\'s +1 vs Protoss bonus makes the same attack lethal to the zealot', !empArchonBonusBattle(708, true));
  }
}

// 36. Batch 7: Infest Command Center (Queen) — a conquered Terran base becomes an Infested
// Command Center installation instead of falling to neutral (sc_bw_rules.pdf.txt "Infested
// Command Center" p.36), and Infested Terran becomes buildable there without an own base.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  const findCard = (unitType: string, attack: number, defense: number) =>
    COMBAT_CARDS.find((c) => c.unitType === unitType && c.attack === attack && c.defense === defense)!;
  const grantedId = (_unitType: string, name: string) => `${TECHNOLOGY_CARDS.find((t) => t.name === name && t.editions.includes('base+bw'))!.id}-c1`;
  const techId = (_unitType: string, name: string) => TECHNOLOGY_CARDS.find((t) => t.name === name && t.editions.includes('base+bw'))!.id;

  function conquerBattle(seed: number, withTech: boolean) {
    const g = newGame('base+bw', seatsF, seed);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = []; source.base = undefined;
    source.strategic = false; target.strategic = false;
    const af = g.factions.overmind!; const df = g.factions.raynor!;
    const strongZergling = findCard('zergling', 6, 3);
    const marineCard = findCard('marine', 5, 4);
    af.hand = []; af.combatDeck = [strongZergling.id]; af.combatDiscard = [];
    df.hand = []; df.combatDeck = [marineCard.id]; df.combatDiscard = [];
    af.technologyInPlay = withTech ? [techId('queen', 'Infest Command Center')] : [];
    source.occupants.push({ faction: 'overmind', unitType: 'zergling' as never });
    if (withTech) source.occupants.push({ faction: 'overmind', unitType: 'queen' as never });
    target.occupants.push({ faction: 'raynor', unitType: 'marine' as never });
    target.base = 'raynor';
    let g2 = placeOrder(g, 'overmind', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { overmind: () => target.id } as never });
    return g2.planets[planet.id]!.areas[target.id]!;
  }
  const withoutTech = conquerBattle(801, false);
  check('without Infest Command Center, the conquered base stays until Regrouping step 1 (baseline)',
    withoutTech.base === 'raynor' && withoutTech.installation === undefined);
  const withTech = conquerBattle(802, true);
  check('Infest Command Center converts the conquered base into an Infested Command Center installation',
    withTech.base === undefined && withTech.installation?.kind === 'infested-command-center' && withTech.installation?.faction === 'overmind');

  // Infested Terran: buildable at the installation even with no own base on the planet (only a
  // supporting friendly unit's presence, satisfying the general "Build order has no effect
  // without presence" precondition p.20 — the rule waives the BASE requirement specifically,
  // not general presence).
  {
    const g = newGame('base+bw', seatsF, 803);
    const planet = Object.values(g.planets)[0]!;
    const installArea = Object.values(planet.areas)[0]!;
    installArea.occupants = [{ faction: 'overmind', unitType: 'zergling' as never }];
    installArea.base = undefined;
    installArea.installation = { faction: 'overmind', kind: 'infested-command-center' };
    let g2 = placeOrder(g, 'overmind', { type: 'placeOrder', planet: planet.id, kind: 'build', special: false });
    g2 = runExecution(g2);
    const area2 = g2.planets[planet.id]!.areas[installArea.id]!;
    check('Infested Terran is built at the Infested Command Center installation despite no own base on the planet',
      area2.occupants.some((o) => o.faction === 'overmind' && o.unitType === 'infested-terran'));
  }
}

// 37. Unit-limit-during-attack cap (StarCraft_rules.pdf.txt p.21, "Resolve Battles": a player may
// move a number of units into a battle area equal to that area's unit limit plus two; Pneumatized
// Carapace, zerg-tech play-area, raises this to plus three for its owner). Verified by mobilizing
// a stockpiled force far larger than the cap, redirecting retreating survivors to a THIRD empty
// area (via decisions.retreatTarget) so the default "retreat to the mobilizing area" behavior
// can't mask units that were capped out and never left `source` in the first place — only units
// that actually joined the battle end up in target+thirdArea; the rest remain stranded at source.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  function capBattle(seed: number, withTech: boolean) {
    const g = newGame('base+bw', seatsF, seed);
    const planet = Object.values(g.planets).find((p) => Object.values(p.areas).length >= 3)!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!; const third = areaList[2]!;
    source.occupants = []; target.occupants = []; third.occupants = [];
    source.base = undefined; target.base = undefined; third.base = undefined;
    source.unitLimit = 10; // large stockpile allowed at the source area
    target.unitLimit = 1;  // small: cap = 1+2 = 3 (without tech) or 1+3 = 4 (with tech)
    third.unitLimit = 10;  // ample room to receive every retreating survivor
    g.factions.overmind!.hand = [];
    g.factions.overmind!.combatDeck = [];
    g.factions.overmind!.combatDiscard = [];
    g.factions.overmind!.technologyInPlay = withTech ? [PNEUMATIZED_CARAPACE_TECH_ID_TEST] : [];
    // 6 zerglings stockpiled at source: more than either cap (3 or 4), so the excess must be
    // left behind regardless of which cap applies.
    for (let i = 0; i < 6; i++) source.occupants.push({ faction: 'overmind', unitType: 'zergling' });
    // No defender at all: an uncontested move still exercises the mobilize-time cap (it applies
    // to any battle/contact resolution, not just contested ones with an actual defender present).
    // To force actual "enemy contact" (so the cap-bearing branch of resolveMobilize runs instead
    // of the uncontested-move branch), place a token defender that cannot possibly kill anyone
    // (0-attack card, no reinforcement) so every attacking zergling that joins the battle survives.
    target.occupants.push({ faction: 'raynor', unitType: 'marine' });
    g.factions.raynor!.hand = [];
    const weakMarine = COMBAT_CARDS.filter((c) => c.unitType === 'marine').sort((a, b) => a.attack - b.attack)[0]!;
    g.factions.raynor!.combatDeck = [weakMarine.id];
    g.factions.raynor!.combatDiscard = [];
    const tankyZergling = [...COMBAT_CARDS].filter((c) => c.unitType === 'zergling').sort((a, b) => b.defense - a.defense)[0]!;
    g.factions.overmind!.combatDeck = [tankyZergling.id, tankyZergling.id, tankyZergling.id, tankyZergling.id];
    let g2 = placeOrder(g, 'overmind', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, {
      mobilize: { overmind: () => target.id },
      retreatTarget: { overmind: () => third.id },
    });
    const p2 = g2.planets[planet.id]!;
    const atSource = p2.areas[source.id]!.occupants.filter((o) => o.faction === 'overmind').length;
    const atTarget = p2.areas[target.id]!.occupants.filter((o) => o.faction === 'overmind').length;
    const atThird = p2.areas[third.id]!.occupants.filter((o) => o.faction === 'overmind').length;
    return { atSource, atTarget, atThird, joined: atTarget + atThird };
  }
  const PNEUMATIZED_CARAPACE_TECH_ID_TEST = TECHNOLOGY_CARDS.find((t) => t.name === 'Pneumatized Carapace')!.id;
  const baseline = capBattle(901, false);
  check('without Pneumatized Carapace, only unitLimit+2 = 3 of the 6 stockpiled zerglings join the attack',
    baseline.joined === 3 && baseline.atSource === 3);
  const withTech = capBattle(902, true);
  check('Pneumatized Carapace raises the cap to unitLimit+3 = 4 of the 6 stockpiled zerglings',
    withTech.joined === 4 && withTech.atSource === 2);
}

// 38. Batch 9: Hallucination (High Templar, Reinforcement: "Cancel opponent's standard Combat
// card; he must play another" — StarCraft_rules.pdf.txt "Cancel" keyword worked example, p.38),
// the "Recharge" keyword (sc_bw_rules.pdf.txt p.7, granted by Khaydarin Core/Improved Reactors/
// Gamete Meiosis: a played Reinforcement Technology card returns to hand instead of being
// discarded, once per action phase), and Consume (Defiler, Reinforcement: "Destroy 1 unit or
// worker for 3 combat cards", scoped to the caster's own SUPPORTING units per the user's own
// clarification of the card's use case).
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  type Setup = {
    attFaction: FactionId; defFaction: FactionId;
    attFront: string; attSupport?: string[]; attDeck: string[]; attHand?: string[]; attTech?: string[];
    defFront: string; defSupport?: string[]; defDeck: string[]; defHand?: string[]; defTech?: string[];
  };
  function setupSkirmish(seed: number, cfg: Setup) {
    const g = newGame('base+bw', seatsF, seed);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = []; source.base = undefined;
    source.strategic = false; target.strategic = false;
    const af = g.factions[cfg.attFaction]!; const df = g.factions[cfg.defFaction]!;
    af.hand = [...(cfg.attHand ?? [])]; af.combatDeck = [...cfg.attDeck]; af.combatDiscard = [];
    df.hand = [...(cfg.defHand ?? [])]; df.combatDeck = [...cfg.defDeck]; df.combatDiscard = [];
    af.technologyInPlay = cfg.attTech ?? [];
    df.technologyInPlay = cfg.defTech ?? [];
    source.occupants.push({ faction: cfg.attFaction, unitType: cfg.attFront as never });
    for (const u of cfg.attSupport ?? []) source.occupants.push({ faction: cfg.attFaction, unitType: u as never });
    target.occupants.push({ faction: cfg.defFaction, unitType: cfg.defFront as never });
    for (const u of cfg.defSupport ?? []) target.occupants.push({ faction: cfg.defFaction, unitType: u as never });
    target.base = cfg.defFaction;
    let g2 = placeOrder(g, cfg.attFaction, { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { [cfg.attFaction]: () => target.id } as never });
    return { g2, sourceId: source.id, targetId: target.id, planetId: planet.id };
  }
  const findCard = (unitType: string, attack: number, defense: number) =>
    COMBAT_CARDS.find((c) => c.unitType === unitType && c.attack === attack && c.defense === defense)!;
  const grantedId = (_unitType: string, name: string) => `${TECHNOLOGY_CARDS.find((t) => t.name === name && t.editions.includes('base+bw'))!.id}-c1`;
  const techId = (_unitType: string, name: string) => TECHNOLOGY_CARDS.find((t) => t.name === name && t.editions.includes('base+bw'))!.id;

  // Hallucination (High Templar, specialtySupport): cancels the defender's stronger standard
  // Combat card the instant it's played, forcing a redraw from hand that's weaker.
  {
    const hallucinationId = grantedId('high-templar', 'Hallucination');
    const zealotCard = findCard('zealot', 5, 6);       // attack 5
    const strongMarine = findCard('marine', 6, 6);      // defense 6: survives attack 5
    const weakMarine = findCard('marine', 6, 4);        // defense 4: dies to attack 5
    const nonMatchingFiller = findCard('zergling', 5, 5); // defender's asymmetric +1 draw filler (never matches 'marine')
    function hallucinationBattle(seed: number, withCard: boolean) {
      const { g2, sourceId, targetId, planetId } = setupSkirmish(seed, {
        attFaction: 'tassadar', defFaction: 'raynor',
        attFront: 'zealot', attSupport: withCard ? ['high-templar'] : [],
        attDeck: withCard ? [zealotCard.id, hallucinationId] : [zealotCard.id],
        defFront: 'marine', defHand: [strongMarine.id, weakMarine.id], defDeck: [nonMatchingFiller.id],
      });
      const p = g2.planets[planetId]!;
      return p.areas[sourceId]!.occupants.some((o) => o.unitType === 'marine') || p.areas[targetId]!.occupants.some((o) => o.unitType === 'marine');
    }
    check('without Hallucination, the defender keeps its stronger standard Combat card and survives (baseline)',
      hallucinationBattle(951, false));
    check('Hallucination cancels the stronger card, forcing a weaker redraw that dies to the same attack',
      !hallucinationBattle(952, true));
  }

  // "Recharge" keyword (Khaydarin Core, play-area, 'any'): a played Reinforcement Technology
  // card returns to hand instead of being discarded.
  {
    const khaydarinId = techId('any', 'Khaydarin Core');
    const reinforcementId = 'protoss-tech-singularity-charge-c1'; // Reinforcement, Dragoon specialty support
    const dragoonCard = COMBAT_CARDS.find((c) => c.unitType === 'dragoon' && !c.id.includes('tech'))!;
    const zealotCard = findCard('zealot', 5, 6);
    const zerglingCard = findCard('zergling', 5, 4);
    function rechargeBattle(seed: number, withTech: boolean) {
      const { g2 } = setupSkirmish(seed, {
        attFaction: 'tassadar', defFaction: 'overmind',
        attFront: 'dragoon', attDeck: [dragoonCard.id, reinforcementId], attTech: withTech ? [khaydarinId] : [],
        defFront: 'zergling', defDeck: [zerglingCard.id],
      });
      return g2.factions.tassadar!;
    }
    const without = rechargeBattle(953, false);
    check('without Khaydarin Core, the played Reinforcement card is discarded normally (baseline)',
      without.combatDiscard.includes(reinforcementId) && !without.hand.includes(reinforcementId));
    const withTech = rechargeBattle(954, true);
    check('Khaydarin Core recharges the played Reinforcement card back to hand instead of discarding it',
      withTech.hand.includes(reinforcementId) && !withTech.combatDiscard.includes(reinforcementId));
  }

  // Consume (Zerg, play area): "if you have a Defiler in that battle, you may destroy one of your
  // units in the battle or a worker from your Worker Pool to draw 3 Combat cards". The owner
  // chooses what to destroy (decisions.combatAbility).
  {
    const consumeId = techId('defiler', 'Consume');
    const zerglingCard = findCard('zergling', 5, 5);
    const marineCard = findCard('marine', 6, 6);
    const filler = zerglingCard.id;
    function consumeBattle(seed: number, withTech: boolean, pick: string) {
      const g = newGame('base+bw', seatsF, seed);
      const planet = Object.values(g.planets)[0]!;
      const [source, target] = Object.values(planet.areas) as [typeof planet.areas[string], typeof planet.areas[string]];
      source.occupants = [{ faction: 'overmind', unitType: 'zergling' }, { faction: 'overmind', unitType: 'hydralisk' }, { faction: 'overmind', unitType: 'defiler' as never }];
      target.occupants = [{ faction: 'raynor', unitType: 'marine' }];
      source.base = undefined; target.base = 'raynor'; source.strategic = false; target.strategic = false;
      const af = g.factions.overmind!; const df = g.factions.raynor!;
      af.hand = []; af.combatDeck = [zerglingCard.id, ...Array(9).fill(filler)]; af.combatDiscard = [];
      df.hand = []; df.combatDeck = [marineCard.id]; df.combatDiscard = [];
      af.technologyInPlay = withTech ? [consumeId] : [];
      af.workerPool = 3;
      let g2 = placeOrder(g, 'overmind', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
      g2 = runExecution(g2, { mobilize: { overmind: () => target.id }, combatAbility: { overmind: (_s: string, ab: string) => ab === 'consume' ? pick : ab === 'start-of-battle' ? (pick === 'skip' ? 'none' : 'consume') : 'skip' } } as never);
      return { log: g2.log.filter((l) => l.msg.startsWith('Consume')).map((l) => l.msg), workers: g2.factions.overmind!.workerPool };
    }
    check('without Consume, no Consume effect (baseline)', consumeBattle(955, false, 'worker').log.length === 0);
    const w = consumeBattle(956, true, 'worker');
    check('Consume: owner chooses to destroy a worker from the Worker Pool and draws 3', w.log.some((m) => m.includes('worker')));
    const h = consumeBattle(957, true, 'unit:hydralisk');
    check('Consume: owner may instead destroy his own Hydralisk', h.log.some((m) => m.includes('hydralisk')));
    check('Consume: declining it has no effect', consumeBattle(958, true, 'skip').log.length === 0);
  }}

// 39. Batch 10: Tech-required Units / in-place morphs (Archon, Dark Archon, Lurker, Guardian,
// Devourer — StarCraft_rules.pdf.txt "Tech-required Units" p.36-37 and user-confirmed physical
// card text for the Brood War additions).
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  const techId = (_unitType: string, name: string) => TECHNOLOGY_CARDS.find((t) => t.name === name && t.editions.includes('base+bw'))!.id;

  function morphBuild(seed: number, faction: FactionId, prereqUnit: string, prereqCount: number, techIds: string[]) {
    const g = newGame('base+bw', seatsF, seed);
    const planet = Object.values(g.planets)[0]!;
    const area = Object.values(planet.areas)[0]!;
    area.base = undefined;
    area.occupants = Array.from({ length: prereqCount }, () => ({ faction, unitType: prereqUnit as never }));
    const f = g.factions[faction]!;
    f.technologyInPlay = techIds;
    f.resourceTokens = { minerals: 10, gas: 10 };
    f.workerPool = 20;
    for (const c of Object.values(f.resourceCards)) c.capacity = 10;
    let g2 = placeOrder(g, faction, { type: 'placeOrder', planet: planet.id, kind: 'build', special: false });
    g2 = runExecution(g2);
    return g2.planets[planet.id]!.areas[area.id]!.occupants;
  }

  // Archon: destroying 2 High Templars + 1 gas builds an Archon, even without a base on the
  // planet (only friendly-unit presence is required, same "no base needed" carve-out already
  // established for Infested Terran).
  {
    const archonTechId = techId('high-templar', 'Summon Archon and Dark Archon');
    const withoutTech = morphBuild(1001, 'tassadar', 'high-templar', 2, []);
    check('without the tech, 2 High Templars are never destroyed to build an Archon (baseline)',
      withoutTech.filter((o) => o.unitType === 'high-templar').length === 2 && !withoutTech.some((o) => o.unitType === 'archon'));
    const notEnough = morphBuild(1002, 'tassadar', 'high-templar', 1, [archonTechId]);
    check('with the tech but only 1 High Templar present, the Archon is not built (insufficient prerequisite units)',
      notEnough.filter((o) => o.unitType === 'high-templar').length === 1 && !notEnough.some((o) => o.unitType === 'archon'));
    const built = morphBuild(1003, 'tassadar', 'high-templar', 2, [archonTechId]);
    check('with the tech and 2 High Templars present, both are destroyed and an Archon is built in their area',
      built.filter((o) => o.unitType === 'high-templar').length === 0 && built.some((o) => o.unitType === 'archon'));
  }

  // Dark Archon (user-confirmed: 0 minerals/2 gas, destroy 1 Dark Templar only, no High Templar
  // requirement).
  {
    const darkArchonTechId = techId('dark-templar', 'Summon Archon and Dark Archon');
    const without = morphBuild(1006, 'tassadar', 'dark-templar', 1, []);
    check('without the tech, the Dark Templar is never destroyed to build a Dark Archon (baseline)',
      without.filter((o) => o.unitType === 'dark-templar').length === 1 && !without.some((o) => o.unitType === 'dark-archon'));
    const built = morphBuild(1007, 'tassadar', 'dark-templar', 1, [darkArchonTechId]);
    check('with the tech, destroying 1 Dark Templar (no High Templar needed) morphs it into a Dark Archon',
      built.filter((o) => o.unitType === 'dark-templar').length === 0 && built.some((o) => o.unitType === 'dark-archon'));
  }

  // Lurker Aspect (user-confirmed: 1 mineral/1 gas, in-place morph, destroy 1 Hydralisk).
  {
    const lurkerTechId = techId('hydralisk', 'Lurker Aspect');
    const without = morphBuild(1008, 'overmind', 'hydralisk', 1, []);
    check('without the tech, the Hydralisk never morphs into a Lurker (baseline)',
      without.some((o) => o.unitType === 'hydralisk') && !without.some((o) => o.unitType === 'lurker'));
    const built = morphBuild(1009, 'overmind', 'hydralisk', 1, [lurkerTechId]);
    check('with the tech, the Hydralisk morphs in place into a Lurker',
      !built.some((o) => o.unitType === 'hydralisk') && built.some((o) => o.unitType === 'lurker'));
  }

  // Guardian and Devourer Aspect (user-confirmed: one tech card unlocks BOTH morph targets from
  // the same Mutalisk prerequisite, 1 mineral/1 gas each, destroy 1 Mutalisk each).
  {
    const guardianDevourerTechId = techId('mutalisk', 'Guardian and Devourer Aspect');
    const without = morphBuild(1010, 'overmind', 'mutalisk', 2, []);
    check('without the tech, Mutalisks never morph into Guardians/Devourers (baseline)',
      without.filter((o) => o.unitType === 'mutalisk').length === 2 && !without.some((o) => o.unitType === 'guardian' || o.unitType === 'devourer'));
    const built = morphBuild(1011, 'overmind', 'mutalisk', 2, [guardianDevourerTechId]);
    check('with the tech, both Mutalisks morph into Guardian/Devourer (player choice per build)',
      !built.some((o) => o.unitType === 'mutalisk') && built.filter((o) => o.unitType === 'guardian' || o.unitType === 'devourer').length === 2);
  }
}

// 40-41. Printed play-area/Reinforcement tech semantics (docs/transcription/*-tech.json):
// Observers ("at the start of a battle you may pay 1 gas to have all your units gain Detector"),
// Terran Cloaking Field ("your Wraith and Ghost units in this skirmish gain Cloaking") and
// Disruptive Web ("all opposing ground units in this skirmish lose air-attack capability").
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  type Setup = {
    attFaction: FactionId; defFaction: FactionId;
    attFront: string; attSupport?: string[]; attDeck: string[]; attHand?: string[]; attTech?: string[];
    defFront: string; defDeck: string[];
  };
  function battle(seed: number, cfg: Setup) {
    const g = newGame('base+bw', seatsF, seed);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = []; target.occupants = []; source.base = undefined;
    source.strategic = false; target.strategic = false;
    const af = g.factions[cfg.attFaction]!; const df = g.factions[cfg.defFaction]!;
    af.hand = [...(cfg.attHand ?? [])]; af.combatDeck = [...cfg.attDeck]; af.combatDiscard = [];
    df.hand = []; df.combatDeck = [...cfg.defDeck]; df.combatDiscard = [];
    af.technologyInPlay = cfg.attTech ?? []; df.technologyInPlay = [];
    af.resourceTokens = { minerals: 0, gas: 3 };
    source.occupants.push({ faction: cfg.attFaction, unitType: cfg.attFront as never });
    for (const u of cfg.attSupport ?? []) source.occupants.push({ faction: cfg.attFaction, unitType: u as never });
    target.occupants.push({ faction: cfg.defFaction, unitType: cfg.defFront as never });
    target.base = cfg.defFaction;
    let g2 = placeOrder(g, cfg.attFaction, { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { [cfg.attFaction]: () => target.id }, combatAbility: { [cfg.attFaction]: (_s: string, ab: string, opts: { id: string }[]) => ab === 'start-of-battle' ? (opts.find((o) => o.id !== 'none')?.id ?? 'none') : 'use' } } as never);
    const p = g2.planets[planet.id]!;
    return (unitType: string) => Object.values(p.areas).some((ar) => ar.occupants.some((o) => o.unitType === unitType));
  }

  // Observers: a Burrowed (cloaked) zergling withdraws unless the attacker gains Detector.
  {
    const run = (seed: number, withTech: boolean) => battle(seed, {
      attFaction: 'tassadar', defFaction: 'overmind',
      attFront: 'zealot', attDeck: ['protoss-combat-1-20'], attTech: withTech ? ['protoss-tech-observers'] : [],
      defFront: 'zergling', defDeck: ['zerg-tech-burrow-c1'], // Burrow 0/5: Zealot attack 6 is lethal
    })('zergling');
    check('without Observers, the Burrowed (cloaked) zergling withdraws instead of being destroyed (baseline)', run(1004, false));
    check('Observers: paying 1 gas at battle start grants Detector and the zergling is destroyed', !run(1005, true));
  }

  // Terran Cloaking Field: the front-line Ghost gains Cloaking and withdraws instead of dying.
  {
    const run = (seed: number, withCard: boolean) => battle(seed, {
      attFaction: 'raynor', defFaction: 'tassadar',
      attFront: 'ghost', attDeck: ['terran-combat-1-18'], attHand: withCard ? ['terran-tech-cloaking-field-c1'] : [],
      defFront: 'zealot', defDeck: ['protoss-combat-1-20'], // Zealot attack 6 vs Ghost health 4
    })('ghost');
    check('without Cloaking Field, the Ghost is destroyed by the Zealot (baseline)', !run(1012, false));
    check('Cloaking Field gives the Ghost Cloaking, so it withdraws instead of being destroyed', run(1013, true));
  }

  // Disruptive Web: the defending Goliath (ground) loses its air attack vs the Corsair.
  {
    const run = (seed: number, withCard: boolean) => battle(seed, {
      attFaction: 'tassadar', defFaction: 'raynor',
      attFront: 'corsair', attDeck: ['protoss-combat-20-20'], attHand: withCard ? ['protoss-tech-disruptive-web-c1'] : [],
      defFront: 'goliath', defDeck: ['terran-combat-9-18'], // 6 +2 vs Fly = 8 vs Corsair health 6
    })('corsair');
    check("without Disruptive Web, the Goliath's air attack destroys the Corsair (baseline)", !run(1016, false));
    check('Disruptive Web: the Goliath loses air-attack capability and the Corsair survives', run(1017, true));
  }
}
// 42. Component Limits (StarCraft_rules.pdf.txt p.21-22, "Component Limits and Voluntarily
// Destroying Units"): each unit type is hard-capped, per faction, at the number of physical
// figures provided in the box (UnitDef.figureLimit) — a whole-map cap on units simultaneously in
// play, independent of the per-area unitLimit and per-Build-order unitBuildLimit already
// enforced elsewhere. Marine's figureLimit is 6 (base game box contents).
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  function buildAtCap(seed: number, existingMarines: number) {
    const g = newGame('base+bw', seatsF, seed);
    // newGame's galaxy setup already places starting units (incl. 2 Marines) on raynor's real
    // base planet — clear ALL of raynor's units everywhere first so the figure-cap math below
    // is exact and not skewed by leftover starting forces on some other planet/area.
    for (const p of Object.values(g.planets)) for (const a of Object.values(p.areas)) a.occupants = a.occupants.filter((o) => o.faction !== 'raynor');
    const planet = Object.values(g.planets)[0]!;
    const areas = Object.values(planet.areas);
    for (const a of areas) a.unitLimit = 10; // isolate the figure cap from the (unrelated) per-area cap
    const homeArea = areas[0]!;
    homeArea.base = 'raynor';
    let remaining = existingMarines;
    for (const a of areas) {
      const n = Math.min(remaining, a.unitLimit);
      a.occupants = Array.from({ length: n }, () => ({ faction: 'raynor' as FactionId, unitType: 'marine' }));
      remaining -= n;
      if (remaining <= 0) break;
    }
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'build', special: false });
    g2 = runExecution(g2);
    let total = 0;
    for (const a of Object.values(g2.planets[planet.id]!.areas)) total += a.occupants.filter((o) => o.unitType === 'marine').length;
    return total;
  }
  check('below the figure cap (5 of 6 Marines in play), a Build order adds a 6th Marine (baseline)',
    buildAtCap(1018, 5) === 6);
  check('at the figure cap (6 of 6 Marines already in play), a Build order cannot add a 7th Marine',
    buildAtCap(1019, 6) === 6);
}

// 43. Installations "are destroyed in the same manner as bases" (sc_bw_rules.pdf.txt
// "Installations" p.9) and "an area only containing an installation is considered to be
// controlled by the player who owns the installation" — neither was modeled for installations
// (only for bases) before this fix: (a) the Regrouping Phase's "Destroy Bases and Transports"
// step (StarCraft_rules.pdf.txt p.11) now also destroys an installation sharing its area with
// enemy units, and (b) factionHasPresence/controlsArea now treat an owned installation the same
// as an owned base for presence/control purposes.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];

  // (a) An Infested Command Center (owned by overmind) shares its area with raynor's units (no
  // combat needed — simple presence is enough, exactly like an undefended base) — the
  // installation must be destroyed at the next Regrouping Phase.
  {
    const g = newGame('base+bw', seatsF, 2001);
    const planet = Object.values(g.planets)[0]!;
    const area = Object.values(planet.areas)[0]!;
    area.base = undefined;
    area.installation = { faction: 'overmind', kind: 'infested-command-center' };
    area.occupants = [{ faction: 'raynor', unitType: 'marine' }];
    const g2 = runRegroup(g);
    const survived = g2.planets[planet.id]!.areas[area.id]!.installation;
    check("an enemy installation sharing its area with the attacker's units is destroyed at Regrouping (matches base destruction)",
      survived === undefined);
  }

  // (b) factionHasPresence: a Zerg player whose ONLY foothold on a planet is an owned Infested
  // Command Center (no base, no occupants there) still counts as having presence on that planet.
  {
    const g = newGame('base+bw', seatsF, 2002);
    for (const p of Object.values(g.planets)) for (const a of Object.values(p.areas)) a.occupants = a.occupants.filter((o) => o.faction !== 'overmind');
    const planet = Object.values(g.planets).find((p) => !Object.values(p.areas).some((a) => a.base === 'overmind'))!;
    const area = Object.values(planet.areas)[0]!;
    area.base = undefined;
    area.installation = { faction: 'overmind', kind: 'infested-command-center' };
    check('an installation-only foothold (no base, no occupants) still counts as faction presence on the planet',
      factionHasPresence(g, 'overmind', planet.id));
  }
}

// 44. Tassadar's Special Victory ("Domination"): control more areas than any other single
// player once Stage III is active (user-supplied community rules text).
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  const stage3Id = EVENT_CARDS.find((c) => c.stage === 3)!.id;
  function areaDominance(counts: Record<FactionId, number>) {
    const g = newGame('base+bw', seatsF, 4001);
    const allAreas: { p: string; a: string }[] = [];
    for (const p of Object.values(g.planets)) {
      for (const a of Object.values(p.areas)) { a.base = undefined; a.occupants = []; a.installation = undefined; allAreas.push({ p: p.id, a: a.id }); }
    }
    let cursor = 0;
    for (const seat of seatsF) {
      for (let i = 0; i < (counts[seat] ?? 0); i++) {
        const loc = allAreas[cursor++]!;
        g.planets[loc.p]!.areas[loc.a]!.base = seat;
      }
    }
    g.eventDraw = [stage3Id, ...g.eventDraw];
    return checkSpecialVictory(g);
  }
  const win = areaDominance({ raynor: 3, tassadar: 4, overmind: 2 } as Record<FactionId, number>);
  check("Tassadar wins by Special Victory when he controls strictly more areas than every other individual player",
    win.over && win.kind === 'special' && win.winner === 'tassadar');
  const tie = areaDominance({ raynor: 4, tassadar: 4, overmind: 2 } as Record<FactionId, number>);
  check('Tassadar does NOT qualify for Special Victory when tied (not strictly ahead) with another player',
    !(tie.over && tie.kind === 'special' && tie.winner === 'tassadar'));
}

// 45. Force Mining (economy.md §1): a Resource card at printed capacity 0 can still absorb 1
// extra worker (flipping 'none' -> 'partial') to fund an otherwise-unaffordable purchase, as a
// last resort after normal capacity is exhausted.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  function forceMineBuild(seed: number, withForceMineCard: boolean) {
    const g = newGame('base+bw', seatsF, seed);
    const f = g.factions.raynor!;
    let homeArea: AreaState | undefined; let homePlanetId: string | undefined;
    for (const p of Object.values(g.planets)) {
      const a = Object.values(p.areas).find((a) => a.base === 'raynor');
      if (a) { homeArea = a; homePlanetId = p.id; break; }
    }
    homeArea!.unitLimit = 10;
    // Neutralise BW Strategic Areas: a free special Build's 1-resource discount would make a
    // 1-mineral Marine cost nothing, which is not what this fixture measures.
    for (const a of Object.values(g.planets[homePlanetId!]!.areas)) a.strategic = false;
    const marinesBefore = Object.values(g.planets[homePlanetId!]!.areas).reduce((n, a) => n + a.occupants.filter((o) => o.faction === 'raynor' && o.unitType === 'marine').length, 0);
    f.workerPool = 5; f.unavailableWorkers = 0;
    f.resourceCards = withForceMineCard
      ? { [homeArea!.id]: { areaId: homeArea!.id, type: 'minerals', capacity: 0, workers: 0, depletion: 'none', permanent: false } }
      : {};
    f.permanentResources = [
      { areaId: 'permanent', type: 'minerals', capacity: 0, workers: 0, depletion: 'none', permanent: true },
      { areaId: 'permanent', type: 'gas', capacity: 0, workers: 0, depletion: 'none', permanent: true },
    ];
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: homePlanetId!, kind: 'build', special: false });
    g2 = runExecution(g2);
    const marinesAfter = Object.values(g2.planets[homePlanetId!]!.areas).reduce((n, a) => n + a.occupants.filter((o) => o.faction === 'raynor' && o.unitType === 'marine').length, 0);
    const built = marinesAfter > marinesBefore;
    const depletion = withForceMineCard ? g2.factions.raynor!.resourceCards[homeArea!.id]?.depletion : undefined;
    return { built, depletion };
  }
  const without = forceMineBuild(4010, false);
  check('with zero mineral capacity anywhere (no force-mineable card), a Build order cannot fund even a 1-mineral Marine (baseline)',
    !without.built);
  const withCard = forceMineBuild(4011, true);
  check('with a zero-capacity Resource card present, Force Mining funds the Marine purchase and flips the card to "partial"',
    withCard.built && withCard.depletion === 'partial');
}

// 45b. Build order is fully player-driven (p.20-22): the player picks each purchase (area,
// workers, transports), stops when he wants, then chooses (or declines) a building and module.
{
  const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 4020);
  const f = g.factions.raynor!;
  let home: AreaState | undefined; let pid = '';
  for (const p of Object.values(g.planets)) {
    const a = Object.values(p.areas).find((x) => x.base === 'raynor');
    if (a) { home = a; pid = p.id; break; }
  }
  for (const a of Object.values(g.planets[pid]!.areas)) a.strategic = false;
  home!.unitLimit = 10;
  f.workerPool = 10; f.unavailableWorkers = 0;
  f.resourceCards = { [home!.id]: { areaId: home!.id, type: 'minerals', capacity: 20, workers: 0, depletion: 'none', permanent: false } };
  const kindsSeen: string[] = []; const answers = ['worker', 'transport', 'unit', 'done'];
  let step = 0; let upgradeAsked = 0;
  const workersBefore = f.unavailableWorkers;
  const marinesIn = (st: ReturnType<typeof newGame>) => st.planets[pid]!.areas[home!.id]!.occupants.filter((o) => o.faction === 'raynor' && o.unitType === 'marine').length;
  const before = marinesIn(g);
  let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: pid, kind: 'build', special: false });
  g2 = runExecution(g2, {
    buildUnit: { raynor: (_s, _p, c) => {
      kindsSeen.push(...c.map((x) => x.kind));
      const want = answers[step++] ?? 'done';
      const pick = c.find((x) => x.kind === want && (want !== 'unit' || (x.unitType === 'marine' && x.areaId === home!.id)));
      return pick?.id ?? 'done';
    } },
    buildUpgrade: { raynor: () => { upgradeAsked++; return undefined; } },
  });
  const f2 = g2.factions.raynor!;
  check('Build: candidates include workers, transports, units and Done', ['worker', 'transport', 'unit', 'done'].every((k) => kindsSeen.includes(k)));
  check('Build: player-chosen worker is built', f2.workerPool + f2.unavailableWorkers === 10 + workersBefore + 1);
  check('Build: player-chosen transport is placed', g2.routes.filter((r) => r.transports.includes('raynor')).length === g.routes.filter((r) => r.transports.includes('raynor')).length + 1);
  check('Build: exactly one Marine in the chosen area, then Done stops', marinesIn(g2) === before + 1);
  check('Build: player is asked about building and module and may decline both', upgradeAsked === 2
    && f2.sheet.buildings.length === f.sheet.buildings.length && f2.sheet.modules.length === f.sheet.modules.length);
}

// 46. Aggressive Strategy's hand-limit clause ("Your Combat card hand limit is increased by
// 1"): enforced at Regrouping Phase step 9 ("discard down to hand limit").
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  function handLimitAfterRegroup(withCard: boolean) {
    const g = newGame('base+bw', seatsF, 4020);
    const f = g.factions.tassadar!;
    const limit = f.sheet.handLimit;
    f.hand = f.combatDeck.slice(0, limit + 1);
    if (withCard) f.eventCardsInPlay = ['event-aggressive-strategy'];
    const g2 = runRegroup(g);
    return g2.factions.tassadar!.hand.length;
  }
  check('without Aggressive Strategy, a hand of handLimit+1 is trimmed back down to handLimit at Regrouping (baseline)',
    handLimitAfterRegroup(false) === newGame('base+bw', seatsF, 4020).factions.tassadar!.sheet.handLimit);
  check('with Aggressive Strategy in play, a hand of handLimit+1 is NOT trimmed (the +1 bonus covers it)',
    handLimitAfterRegroup(true) === newGame('base+bw', seatsF, 4020).factions.tassadar!.sheet.handLimit + 1);
}

// 47. Versatile Strategy ("execute 2 Event cards during each future Regrouping Phase instead of
// 1"): both held immediate Event cards execute in the same Regrouping Phase instead of just one.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  function versatileStrategy(withCard: boolean) {
    const g = newGame('base+bw', seatsF, 4030);
    const f = g.factions.raynor!;
    f.eventCardsHeld = ['event-rich-vein', 'event-rich-vein'];
    if (withCard) f.eventCardsInPlay = ['event-versatile-strategy'];
    const before = f.workerPool;
    const g2 = runRegroup(g);
    return g2.factions.raynor!.workerPool - before;
  }
  check('without Versatile Strategy, only 1 of 2 held Event cards executes per Regrouping Phase (+2 workers, baseline)',
    versatileStrategy(false) === 2);
  check('with Versatile Strategy in play, both held Event cards execute (+4 workers)',
    versatileStrategy(true) === 4);
}

// 48. Double Time (Stage III, play-area): "Immediately before executing one of your orders: You
// may discard this card to remove all of your workers from your Resource cards and place them in
// your Worker Pool area" — clears `ResourceCard.workers` and moves those (spent) workers back from
// `unavailableWorkers` into `workerPool`.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  const g = newGame('base+bw', seatsF, 4040);
  const f = g.factions.raynor!;
  f.technologyDeck = []; // isolate: Research purchases nothing, only Double Time's own effect fires
  f.eventCardsInPlay = ['event-double-time'];
  const areaId = Object.keys(f.resourceCards)[0]!;
  f.resourceCards[areaId]!.workers = 3;
  f.workerPool = 10; f.unavailableWorkers = 1;
  let homePlanetId: string | undefined;
  for (const p of Object.values(g.planets)) if (Object.values(p.areas).some((a) => a.base === 'raynor')) { homePlanetId = p.id; break; }
  let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: homePlanetId!, kind: 'research', special: false });
  g2 = runExecution(g2);
  const f2 = g2.factions.raynor!;
  check('Double Time resets the Resource card\'s assigned workers to 0',
    f2.resourceCards[areaId]!.workers === 0);
  check('Double Time discards itself from play after use',
    !f2.eventCardsInPlay.includes('event-double-time'));
  check('Double Time returns the workers on Resource cards to the Worker Pool',
    f2.workerPool === 11 && f2.unavailableWorkers === 0);
}

// 49. Preemptive Action / Unexpected Action: raise the 4-order Planning Phase cap to 5, then
// discard the granting card once the 5th order is actually placed.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  function orderCapRun(withCard: boolean) {
    let g = newGame('base+bw', seatsF, 4050);
    if (withCard) g.factions.raynor!.eventCardsInPlay = ['event-preemptive-action'];
    let placed = 0;
    for (let i = 0; i < 6; i++) {
      const legal = legalPlanningActions(g, 'raynor').filter((a) => a.kind !== 'defend');
      if (legal.length === 0) break;
      g = placeOrder(g, 'raynor', legal[0]!);
      placed += 1;
    }
    return { placed, cardRemains: g.factions.raynor!.eventCardsInPlay.includes('event-preemptive-action') };
  }
  const without = orderCapRun(false);
  check('without Preemptive/Unexpected Action, the Planning Phase caps at 4 orders (baseline)',
    without.placed === 4);
  const withCard = orderCapRun(true);
  check('with Preemptive Action in play, a 5th order can be placed this Planning Phase',
    withCard.placed === 5);
  check('Preemptive Action is discarded once its extra (5th) order slot is used',
    !withCard.cardRemains);
}

// 50. Navigation Error (immediate): swaps one endpoint each between two z-axis navigation
// routes, never connecting both ends of a route to the same planet.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  const g = newGame('base+bw', seatsF, 4060);
  const f = g.factions.raynor!;
  f.eventCardsHeld = ['event-navigation-error'];
  // Force the first two z-axis routes to 4 distinct planets (no shared endpoint), so the swap
  // is guaranteed observable — the default galaxy can coincidentally have the first two z-axis
  // routes share an endpoint value, making a real swap look like a no-op.
  const zIdx = g.routes.map((r, i) => ({ r, i })).filter(({ r }) => r.kind === 'zaxis').slice(0, 2).map(({ i }) => i);
  g.routes[zIdx[0]!] = { ...g.routes[zIdx[0]!]!, a: 'antiga-prime', b: 'tarsonis' };
  g.routes[zIdx[1]!] = { ...g.routes[zIdx[1]!]!, a: 'avernus-station', b: 'vyctor-v' };
  const zBefore = g.routes.filter((r) => r.kind === 'zaxis').map((r) => ({ id: r.id, a: r.a, b: r.b }));
  const g2 = runRegroup(g);
  const zAfter = g2.routes.filter((r) => r.kind === 'zaxis').map((r) => ({ id: r.id, a: r.a, b: r.b }));
  const changed = zBefore.some((r, i) => r.a !== zAfter[i]!.a);
  const noSameEndpointRoute = zAfter.every((r) => r.a !== r.b);
  check('Navigation Error swaps a z-axis route endpoint', changed);
  check('Navigation Error never connects both ends of a z-axis route to the same planet', noSameEndpointRoute);
}

// 51. Specialized Strategy (regroup, "choose up to 2 Combat cards from discard pile or deck to
// hand"): greedy default prefers the discard pile, picking the 2 highest attack+defense cards
// available across discard+deck combined.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  const findCard = (unitType: string, attack: number, defense: number) =>
    COMBAT_CARDS.find((c) => c.unitType === unitType && c.attack === attack && !c.reinforcement && c.defense === defense)!;
  const low = findCard('marine', 5, 4);
  const high = findCard('marine', 6, 6);
  const mid = findCard('marine', 5, 5);
  const g = newGame('base+bw', seatsF, 4070);
  const f = g.factions.raynor!;
  f.hand = [];
  f.combatDiscard = [low.id, high.id];
  f.combatDeck = [mid.id];
  f.eventCardsInPlay = ['event-specialized-strategy'];
  const g2 = runRegroup(g);
  const f2 = g2.factions.raynor!;
  check('Specialized Strategy adds exactly 2 Combat cards to hand',
    f2.hand.filter((id) => id === low.id || id === high.id || id === mid.id).length === 2);
  check('Specialized Strategy picks the 2 highest-value cards (high + mid, not low)',
    f2.hand.includes(high.id) && f2.hand.includes(mid.id) && !f2.hand.includes(low.id));
  check('the chosen cards are removed from their source piles (discard for high, deck for mid)',
    !f2.combatDiscard.includes(high.id) && !f2.combatDeck.includes(mid.id));
}

// 52. Advanced Reconnaissance (play-area, discard-at-start-of-battle): discards itself when a
// battle begins for its owner (the "opponent plays face up first" ordering clause is a
// documented no-op — see PARASITE_TECH_ID's identical face-up rationale — since this
// deterministic engine has no genuine hidden information to reveal earlier).
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  const g = newGame('base+bw', seatsF, 4080);
  const planet = Object.values(g.planets)[0]!;
  const areaList = Object.values(planet.areas);
  const source = areaList[0]!; const target = areaList[1]!;
  source.occupants = [{ faction: 'raynor', unitType: 'marine' }];
  target.occupants = [{ faction: 'tassadar', unitType: 'zealot' }];
  target.base = 'tassadar'; source.base = undefined;
  g.factions.raynor!.eventCardsInPlay = ['event-advanced-reconnaissance'];
  let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
  g2 = runExecution(g2, { mobilize: { raynor: () => target.id } });
  check('Advanced Reconnaissance is discarded once its owner starts a battle',
    !g2.factions.raynor!.eventCardsInPlay.includes('event-advanced-reconnaissance'));
}

// 53. Leadership Stage I selection (base+bw only): overrides starting units/workers per the
// chosen card, and Special Victory gating means a faction WITHOUT its Special Victory
// Leadership card in play cannot win by that path even if it otherwise qualifies.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  const g = newGame('base+bw', seatsF, 5000);
  check('Leadership Stage I: every seat has a chosen Stage I card in base+bw mode',
    seatsF.every((seat) => g.factions[seat]!.leadership?.chosenStage === 1 && g.factions[seat]!.leadership!.inPlay.length === 1));
  check('Leadership Stage I: base mode does not assign leadership cards',
    newGame('base', seatsF, 5000).factions.raynor!.leadership === undefined);

  // Reuse the existing area-dominance setup (see test #44) to give Tassadar area dominance at
  // Stage III, then verify removing his SV Leadership card revokes the win.
  const stage3Id = EVENT_CARDS.find((c) => c.stage === 3)!.id;
  function areaDominanceG(hasCard: boolean) {
    const g = newGame('base+bw', seatsF, 4001);
    const allAreas: { p: string; a: string }[] = [];
    for (const p of Object.values(g.planets)) {
      for (const a of Object.values(p.areas)) { a.base = undefined; a.occupants = []; a.installation = undefined; allAreas.push({ p: p.id, a: a.id }); }
    }
    const counts: Record<FactionId, number> = { raynor: 3, tassadar: 4, overmind: 2 } as Record<FactionId, number>;
    let cursor = 0;
    for (const seat of seatsF) {
      for (let i = 0; i < (counts[seat] ?? 0); i++) {
        const loc = allAreas[cursor++]!;
        g.planets[loc.p]!.areas[loc.a]!.base = seat;
      }
    }
    g.eventDraw = [stage3Id, ...g.eventDraw];
    if (!hasCard) g.factions.tassadar!.leadership = { chosenStage: 1, inPlay: [] };
    return checkSpecialVictory(g);
  }
  const withCard = areaDominanceG(true);
  const withoutCard = areaDominanceG(false);
  check('Special Victory gating: Tassadar wins area-dominance Special Victory with his SV Leadership card in play',
    withCard.over && withCard.kind === 'special' && withCard.winner === 'tassadar');
  check('Special Victory gating: removing the SV Leadership card revokes an otherwise-qualifying Special Victory',
    !withoutCard.over || withoutCard.winner !== 'tassadar');
}

// 54. "Choose Leadership Cards" Regroup step (Stage II/III): a seat whose Stage II Hero card is
// selected gains a Hero unit (Occupant.isHero) in a friendly area once the Event deck's top card
// reaches Stage II ("Place a Vulture with a hero token underneath it in any friendly area").
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  const g = newGame('base+bw', seatsF, 5010);
  const f = g.factions.raynor!;
  f.leadership = { chosenStage: 1, inPlay: [f.leadership!.inPlay[0]!] };
  // Force the Event deck's top card to a Stage II card so the Regroup step fires this round.
  const stage2Id = EVENT_CARDS.find((c) => c.stage === 2)!.id;
  g.eventDraw = [stage2Id, ...g.eventDraw.filter((id) => id !== stage2Id)];
  // The hero must obey the area unit limit, so give Raynor's areas room for it.
  for (const p of Object.values(g.planets)) for (const a of Object.values(p.areas)) {
    if (a.base === 'raynor' || a.occupants.some((o) => o.faction === 'raynor')) { a.unitLimit = 20; a.limitType = 'any'; }
  }
  const g2 = runRegroup(g);
  const f2 = g2.factions.raynor!;
  check('Choose Leadership Cards (Stage II): Raynor is upgraded to chosenStage 2',
    f2.leadership!.chosenStage === 2 && f2.leadership!.inPlay.length === 2);
  const hasHero = Object.values(g2.planets).some((p) => Object.values(p.areas).some((a) => a.occupants.some((o) => o.faction === 'raynor' && o.isHero)));
  check('Choose Leadership Cards (Stage II): a Hero-trait pick grants a Hero unit at the home base',
    hasHero);
}

// 55. Special Order Pool (BW): a special order's Build bonus (+1 unit build limit this order)
// only applies when placed with `special: true`, gated by pool capacity (R&D modules +
// strategic areas controlled).
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  function specialBuildMarines(special: boolean) {
    const g = newGame('base+bw', seatsF, 5020);
    const f = g.factions.raynor!;
    let homeArea: AreaState | undefined; let homePlanetId: string | undefined;
    for (const p of Object.values(g.planets)) {
      const a = Object.values(p.areas).find((a) => a.base === 'raynor');
      if (a) { homeArea = a; homePlanetId = p.id; break; }
    }
    homeArea!.unitLimit = 20;
    f.sheet.modules = ['terran-rnd']; // guarantee at least 1 special-order pool slot (Raynor is terran)
    f.workerPool = 20; f.unavailableWorkers = 0;
    const before = homeArea!.occupants.filter((o) => o.faction === 'raynor' && o.unitType === 'marine').length;
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: homePlanetId!, kind: 'build', special });
    g2 = runExecution(g2);
    const after = Object.values(g2.planets[homePlanetId!]!.areas).reduce((n, a) => n + a.occupants.filter((o) => o.faction === 'raynor' && o.unitType === 'marine').length, 0);
    return after - (Object.values(g.planets[homePlanetId!]!.areas).reduce((n, a) => n + a.occupants.filter((o) => o.faction === 'raynor' && o.unitType === 'marine').length, 0));
  }
  const standardBuilt = specialBuildMarines(false);
  const specialBuilt = specialBuildMarines(true);
  check('Special Order Pool: a special Build order raises the unit build limit by 1 over the standard order',
    specialBuilt === standardBuilt + 1);
}

// 56. Strategic Areas (BW): a STANDARD order (special:false) executed on a planet where the
// seat controls a strategic area still receives the free special bonus (auto-upgrade), not just
// orders explicitly placed as special.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  function standardBuildOnStrategic(strategic: boolean) {
    const g = newGame('base+bw', seatsF, 5601);
    const f = g.factions.raynor!;
    let homeArea: AreaState | undefined; let homePlanetId: string | undefined;
    for (const p of Object.values(g.planets)) {
      const a = Object.values(p.areas).find((a) => a.base === 'raynor');
      if (a) { homeArea = a; homePlanetId = p.id; break; }
    }
    homeArea!.unitLimit = 20;
    homeArea!.strategic = strategic;
    f.sheet.modules = [];
    f.workerPool = 20; f.unavailableWorkers = 0;
    const before = Object.values(g.planets[homePlanetId!]!.areas).reduce((n, a) => n + a.occupants.filter((o) => o.faction === 'raynor' && o.unitType === 'marine').length, 0);
    let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: homePlanetId!, kind: 'build', special: false });
    g2 = runExecution(g2);
    const after = Object.values(g2.planets[homePlanetId!]!.areas).reduce((n, a) => n + a.occupants.filter((o) => o.faction === 'raynor' && o.unitType === 'marine').length, 0);
    return after - before;
  }
  const withoutStrategic = standardBuildOnStrategic(false);
  const withStrategic = standardBuildOnStrategic(true);
  check('Strategic Areas: a standard order on a controlled strategic-area planet is auto-upgraded to the free special bonus (+1 build limit)',
    withStrategic === withoutStrategic + 1);
}

// 64. House rule 'aldaris-balanced': disables both of Aldaris's printed special-victory
// exceptions (rivals' 15->20 conquest-point raise, and Aldaris's automatic End-game Victory).
{
  const seatsA: FactionId[] = ['raynor', 'aldaris', 'overmind'];
  const gDefault = newGame('base+bw', seatsA, 7001);
  const gHouseRule = newGame('base+bw', seatsA, 7001, undefined, ['aldaris-balanced']);
  check('by default, Aldaris in play raises rivals\' normal-victory threshold to 20', normalThreshold(gDefault, 'raynor') === 20);
  check('with aldaris-balanced, rivals keep the standard 15-point threshold', normalThreshold(gHouseRule, 'raynor') === 15);
  check('Aldaris itself always keeps the standard 15-point threshold', normalThreshold(gDefault, 'aldaris') === 15 && normalThreshold(gHouseRule, 'aldaris') === 15);

  function endgame(houseRule: boolean) {
    const g = houseRule
      ? newGame('base+bw', seatsA, 7002, undefined, ['aldaris-balanced'])
      : newGame('base+bw', seatsA, 7002);
    g.endDrawsNear = 2;
    g.factions.raynor!.conquest = 10;
    g.factions.aldaris!.conquest = 1;
    g.factions.overmind!.conquest = 3;
    return checkEndgameVictory(g);
  }
  const defaultOutcome = endgame(false);
  const houseRuleOutcome = endgame(true);
  check('by default, Aldaris wins End-game Victory outright despite trailing in conquest points', defaultOutcome.over && defaultOutcome.kind === 'endgame' && defaultOutcome.winner === 'aldaris');
  check('with aldaris-balanced, End-game Victory instead goes to the highest conquest-point total (raynor)', houseRuleOutcome.over && houseRuleOutcome.kind === 'endgame' && houseRuleOutcome.winner === 'raynor');
}

// 65. Interactive galaxy setup (galaxySetup.ts): a human-drivable state machine mirroring
// StarCraft_rules.pdf.txt p.8-9 "Setting Up the Galaxy" step by step, kept independent from
// newGame's fully-automatic path (see file header for why) but producing an equally legal
// GameState via finalizeGalaxySetup.
{
  const seatsG: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  let gs = beginGalaxySetup('base', seatsG, 99);
  check('galaxy setup starts in round1', gs.phase === 'round1');
  check('every seat gets exactly 2 drafted planets', seatsG.every((s) => gs.hands[s]!.length === 2 &&
    new Set(gs.hands[s]).size === 2));

  // Round 1: each seat freely chooses which of its 2 drafted planets to place; the very first
  // placement needs no connection.
  let firstSeat = currentGalaxyActor(gs)!;
  const firstOptions = planetsToPlaceFor(gs, firstSeat);
  check('round1 offers a real choice between both drafted planets', firstOptions.length === 2);
  let firstPlanet = firstOptions[1]!;
  check('the first planet only chooses its orientation, at the centre', galaxyPlacementOptions(gs, firstPlanet).length === 4 &&
    galaxyPlacementOptions(gs, firstPlanet).every((o) => o.x === 0 && o.y === 0 && o.connects.length === 0));
  gs = placeGalaxyPlanet(gs, firstSeat, firstPlanet, { x: 0, y: 0, rot: 1 }, true);
  check('first planet placed with no connection required', gs.placedOrder[0] === firstPlanet && gs.layout[firstPlanet]!.rot === 1);
  check('base choice recorded when requested', gs.baseChoice[firstSeat] === firstPlanet);
  let threwOnBadConnect = false;
  try { placeGalaxyPlanet(gs, currentGalaxyActor(gs)!, planetsToPlaceFor(gs, currentGalaxyActor(gs)!)[0]!, { x: 3, y: 3, rot: 0 }, false); } catch { threwOnBadConnect = true; }
  check('placing a planet away from the galaxy (no facing slot to connect) throws', threwOnBadConnect);
  let threwOnTop = false;
  try { placeGalaxyPlanet(gs, currentGalaxyActor(gs)!, planetsToPlaceFor(gs, currentGalaxyActor(gs)!)[0]!, { x: 0, y: 0, rot: 0 }, false); } catch { threwOnTop = true; }
  check('placing a planet on top of another throws', threwOnTop);
  while (gs.phase === 'round1') {
    const seat = currentGalaxyActor(gs)!;
    const planetId = planetsToPlaceFor(gs, seat)[0]!;
    const opt = galaxyPlacementOptions(gs, planetId)[0]!;
    const before = gs.routes.length;
    gs = placeGalaxyPlanet(gs, seat, planetId, opt, false);
    check(`${planetId}: the routes placed are exactly the ones its placement forces`, gs.routes.length - before === opt.connects.length &&
      opt.connects.every((c) => gs.routes.some((r) => r.kind === 'normal' && r.a === planetId && r.b === c)));
  }
  check('round1 seats every seat once, then advances to round2', gs.phase === 'round2' && gs.queue.length === seatsG.length);
  check('round2 queue is the reverse of turn order', gs.queue.join(',') === [...gs.turnOrder].reverse().join(','));

  // Round 2: no more choice (only 1 planet remains per seat); force-base rule — a seat that
  // skipped its base in round1 must place it now.
  while (gs.phase === 'round2') {
    const seat = currentGalaxyActor(gs)!;
    const options2 = planetsToPlaceFor(gs, seat);
    check(`${seat} has exactly 1 remaining planet in round2`, options2.length === 1);
    const mustBase = mustPlaceBaseThisTurn(gs, seat);
    gs = placeGalaxyPlanet(gs, seat, options2[0]!, galaxyPlacementOptions(gs, options2[0]!)[0]!, false);
    if (mustBase) check(`${seat} is forced to place its base in round2 if it skipped round1`, gs.baseChoice[seat] !== undefined);
  }
  check('every seat has exactly one base after round2', seatsG.every((s) => gs.baseChoice[s] !== undefined));
  check('all 6 planets are placed after round1+round2', gs.placedOrder.length === seatsG.length * 2);
  check('setup advances to zaxis after round2', gs.phase === 'zaxis' && gs.zaxisQueue.length === seatsG.length);

  // Z-axis: one route per seat between two distinct already-placed planets, each with a free slot.
  while (gs.phase === 'zaxis') {
    const seat = currentGalaxyActor(gs)!;
    const open = planetsWithFreeSlots(gs.placedOrder, gs.routes);
    gs = placeZAxisRoute(gs, seat, open[0]!, open[1]!);
  }
  check('every seat placed its z-axis route or returned it to the box for lack of slots',
    gs.routes.filter((r) => r.kind === 'zaxis').length + gs.setupLog.filter((l) => l.includes('returns to the box')).length === seatsG.length);
  check('no planet holds more route ends than its navigation route slots',
    gs.placedOrder.every((p) => freeRouteSlots(p, gs.routes) >= 0));
  check('setup phase is done after zaxis', gs.phase === 'done');

  const finalState = finalizeGalaxySetup(gs);
  check('finalized galaxy setup produces a legal starting position', seatsG.every((s) => !!finalState.factions[s]));
  check('finalized state gives each seat a base', seatsG.every((s) =>
    Object.values(finalState.planets).some((p) => Object.values(p.areas).some((a) => a.base === s))));
  check('finalized state phase is planning', finalState.phase === 'planning');
  let invOk = true;
  try { checkInvariants(finalState); } catch { invOk = false; }
  check('finalized galaxy setup state holds all invariants', invOk);

  // AI auto-resolution end-to-end (no human input at all) should also reach a legal state.
  let gsAi = beginGalaxySetup('base+bw', seatsG, 4242);
  let guard = 0;
  while (gsAi.phase !== 'done' && guard++ < 200) gsAi = autoResolveGalaxyStep(gsAi);
  check('AI-only galaxy setup terminates', gsAi.phase === 'done');
  const finalAi = finalizeGalaxySetup(gsAi);
  let invAiOk = true;
  try { checkInvariants(finalAi); } catch { invAiOk = false; }
  check('AI-only finalized galaxy setup state holds all invariants', invAiOk);

  // Step 5: "If there are insufficient available slots ... neither end is placed, and the player
  // returns the navigation route tokens to the game box". Six-player galaxies (12 planets, 11+
  // normal routes) fill up: every AI/automatic setup must stay within the slots and return
  // unplaceable z-axis routes instead of overfilling planets.
  const six: FactionId[] = ['raynor', 'mengsk', 'tassadar', 'aldaris', 'overmind', 'kerrigan'];
  let slotsOk = true; let returned = 0;
  for (const mode of ['base', 'base+bw'] as const) {
    for (let seed = 1; seed <= 40; seed++) {
      let g6 = beginGalaxySetup(mode, six, seed);
      let n = 0;
      while (g6.phase !== 'done' && n++ < 400) g6 = autoResolveGalaxyStep(g6);
      returned += g6.setupLog.filter((l) => l.includes('returns to the box')).length;
      const auto = newGame(mode, six, seed);
      for (const st of [finalizeGalaxySetup(g6), auto]) {
        try { checkInvariants(st); } catch { slotsOk = false; }
      }
    }
  }
  check('6-player galaxies (interactive AI + automatic) never exceed planet navigation route slots', slotsOk);
  check(`unplaceable z-axis routes are returned to the box (seen in 6-player galaxies: ${returned})`, returned > 0);
  {
    // Direct: a galaxy where only one planet has a free slot returns the route immediately.
    let gz = beginGalaxySetup('base', ['raynor', 'overmind'], 5);
    let n = 0;
    while (gz.phase !== 'zaxis' && n++ < 20) gz = autoResolveGalaxyStep(gz);
    const blocked = { ...gz, routes: [...gz.routes] };
    for (const p of blocked.placedOrder.slice(1)) {
      while (freeRouteSlots(p, blocked.routes) > 0) blocked.routes.push({ id: `fill-${p}-${blocked.routes.length}`, a: p, b: 'x', kind: 'normal', transports: [] });
    }
    check('canPlaceZAxis is false with fewer than two planets holding a free slot', !canPlaceZAxis(blocked));
  }
  {
    // Forced Navigation Route Placement (p.8) from the tiles' slot positions: Helios and Torus
    // have slots on all four sides, Abaddon only W/E (name at the bottom).
    const layout = { helios: { x: 0, y: 0, rot: 0 }, torus: { x: 1, y: 1, rot: 0 } };
    const routes = [{ id: 'r', a: 'torus', b: 'helios', kind: 'normal' as const, transports: [] }];
    const dylar = legalPlacements('base', layout, routes, 'dylar-iv').find((o) => o.x === 1 && o.y === 0 && o.rot === 0);
    check('a tile facing two placed tiles slot-to-slot must connect to both (forced route)',
      !!dylar && dylar.connects.slice().sort().join(',') === 'helios,torus');
    const abaddon = legalPlacements('base', layout, routes, 'abaddon').filter((o) => o.x === 0 && o.y === 1);
    check('Abaddon below Helios: as printed (W/E slots) it only reaches Torus; turned 90° (N/S) only Helios',
      abaddon.find((o) => o.rot === 0)?.connects.join(',') === 'torus' && abaddon.find((o) => o.rot === 1)?.connects.join(',') === 'helios');
    check('a placement whose slots face no placed tile is not legal',
      !legalPlacements('base', { abaddon: { x: 0, y: 0, rot: 0 } }, [], 'halcyon').some((o) => o.x === 0 && o.y === 1 && o.rot === 0));
    let sweepOk = true;
    for (const mode of ['base', 'base+bw'] as const) {
      for (let n = 2; n <= 6; n++) {
        for (let seed = 1; seed <= 30; seed++) {
          const st = newGame(mode, six.slice(0, n), seed * 7 + n);
          if (!st.galaxyLayout || Object.keys(st.galaxyLayout).length !== n * 2) sweepOk = false;
          try { checkInvariants(st); } catch { sweepOk = false; }
        }
      }
    }
    check('automatic setup lays every tile on the grid and its normal routes are exactly the forced ones (2-6 players, both modes)', sweepOk);
  }
}

// ---------------------------------------------------------------------------------------------
// 66. Interactive Execution (pause/resume) — beginExecution/resumeExecution must (a) genuinely
// suspend at a human seat's decision points that have no synchronous hook configured, spanning
// several different PendingChoice kinds in one realistic battle, and (b) produce EXACTLY the
// same final GameState as the synchronous runExecution(...) default-heuristic path when every
// pause is answered with that same default candidate — proving the generator conversion changed
// nothing about non-interactive behavior (the core regression guard for item 4).
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  const zealotCards = COMBAT_CARDS.filter((c) => c.unitType === 'zealot' && !c.reinforcement);
  const weakZealot = zealotCards.find((c) => c.attack === 5 && c.defense === 6)!;
  const strongZealot2 = zealotCards.find((c) => c.attack === 6 && c.defense === 7)!;
  check('found the two zealot combat cards needed for the interactive-execution scenario', !!weakZealot && !!strongZealot2);

  function makeScenario(seed: number) {
    const g = newGame('base+bw', seatsF, seed);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    const source = areaList[0]!;
    const target = areaList[1]!;
    source.occupants = [{ faction: 'raynor', unitType: 'zealot' }, { faction: 'raynor', unitType: 'high-templar' }];
    target.occupants = [{ faction: 'tassadar', unitType: 'zealot' }];
    g.factions.raynor!.hand = [];
    g.factions.raynor!.combatDeck = [weakZealot.id, weakZealot.id, weakZealot.id];
    g.factions.raynor!.combatDiscard = [];
    g.factions.tassadar!.hand = [];
    g.factions.tassadar!.combatDeck = [strongZealot2.id];
    g.factions.tassadar!.combatDiscard = [];
    const g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    return { g2, planetId: planet.id, targetId: target.id };
  }

  // 66a. Baseline: fully synchronous, no decisions at all (default heuristics throughout).
  const { g2: base1, planetId: planetId1, targetId: targetId1 } = makeScenario(501);
  const expected = runExecution(base1);
  const repelled = expected.planets[planetId1]!.areas[targetId1]!.occupants.some((o) => o.faction === 'tassadar');
  check('scenario baseline: defender repels the attack (front-line zealot survives)', repelled);

  // 66a'. Online drop: raynor's player disconnects at his first pending decision. The pending
  // decision is handed to the AI (AI_TAKEOVER) and, with the live predicate now false, no later
  // decision pauses for raynor — the phase ends exactly as if raynor had been an AI seat all along.
  {
    const { g2: drop } = makeScenario(501);
    let online = true;
    let sess = beginExecution(drop, undefined, (seat) => seat === 'raynor' && online);
    const pausedFirst = !sess.done;
    let loops = 0;
    while (!sess.done && loops++ < 50) { online = false; sess = resumeExecution(sess, AI_TAKEOVER); }
    check('a dropped player\'s pending decision is taken by the AI and the phase ends as for an AI seat',
      pausedFirst && loops === 1 && JSON.stringify(sess.state!.planets) === JSON.stringify(expected.planets));
  }

  // 66b. Interactive path: raynor is the only interactive seat, no synchronous hooks at all —
  // several of raynor's decision points (mobilize/combatPairing/combatSupport/combat/
  // combatReinforcement/retreatTarget) must genuinely pause, not silently use the default.
  const { g2: base2 } = makeScenario(501);
  let session = beginExecution(base2, undefined, ['raynor']);
  const seenKinds = new Set<string>();
  let guardLoops = 0;
  while (!session.done && guardLoops++ < 500) {
    const choice = session.pendingChoice!;
    seenKinds.add(choice.kind);
    let answer: unknown;
    switch (choice.kind) {
      case 'mobilize': {
        const d = choice.candidates.find((c) => c.enemyContact) ?? choice.candidates[0];
        answer = d?.areaId; break;
      }
      case 'mobilizeMove': answer = undefined; break; // engine greedy default
      case 'combatPairing': answer = choice.ctx.defFrontTypes.map((_, i) => i); break;
      case 'combatSupport': answer = choice.eligibleSkirmishIndices[0]; break;
      case 'combat': {
        const d = choice.candidates.find((c) => c.matchesUnit) ?? choice.candidates[0];
        answer = d?.cardId; break;
      }
      case 'combatReinforcement': answer = choice.candidates[0]?.cardId; break;
      case 'buildUnit': case 'buildUpgrade': case 'buildBase': answer = undefined; break; // engine default
      case 'retreatTarget': {
        const d = choice.candidates.find((c) => c.isMobilizingArea) ?? choice.candidates[0];
        answer = d?.areaId; break;
      }
    }
    session = resumeExecution(session, answer);
  }
  check('interactive session terminates within a bounded number of resumes', session.done);
  check('interactive session genuinely paused at least once for mobilize', seenKinds.has('mobilizeMove'));
  check('interactive session genuinely paused at least once for retreatTarget', seenKinds.has('retreatTarget'));
  check(
    "answering every pause with the same default candidate reproduces runExecution's exact final state",
    JSON.stringify(session.state) === JSON.stringify(expected),
  );
}

// ---------------------------------------------------------------------------------------------
// 66+. Closing per-card test-coverage gaps (every implemented Event card gets at least one
// dedicated test). Leadership cards are covered by tests 95-98 (real card texts).

const STAGE2_EVENT_ID = EVENT_CARDS.find((c) => c.stage === 2)!.id;
const STAGE3_EVENT_ID = EVENT_CARDS.find((c) => c.stage === 3)!.id;

// 66. Event cards: racial free-unit grants (Scouting Party / Air Support / Reinforcements /
// Flagship), each keyed off the acting faction's race — tested here with a terran seat.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  function grantedUnits(cardId: string) {
    let g = newGame('base+bw', seatsF, 9101);
    g.factions.raynor!.eventCardsHeld = [cardId];
    g = runRegroup(g);
    return Object.values(g.planets).flatMap((p) => Object.values(p.areas)).flatMap((a) => a.occupants)
      .filter((o) => o.faction === 'raynor').map((o) => o.unitType);
  }
  check('Scouting Party grants a terran seat 2 free Marines', grantedUnits('event-scouting-party').filter((t) => t === 'marine').length >= 2);
  check('Air Support grants a terran seat 1 free Wraith', grantedUnits('event-air-support').includes('wraith'));
  check('Reinforcements grants a terran seat 1 free Marine + 1 free Siege Tank',
    grantedUnits('event-reinforcements').includes('marine') && grantedUnits('event-reinforcements').includes('siege-tank'));
  check('Flagship grants a terran seat 1 free Battlecruiser', grantedUnits('event-flagship').includes('battlecruiser'));
}

// 67. Technological Advance: discounted (not free) technology purchase, still shuffling the
// discard pile into the Combat deck (matches Technological Breakthrough's reshuffle, minus the
// "free" part).
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  let g = newGame('base+bw', seatsF, 9102);
  const f = g.factions.raynor!;
  const before = { deck: new Set(f.technologyDeck), workers: f.workerPool };
  f.eventCardsHeld = ['event-technological-advance'];
  g = runRegroup(g);
  const af = g.factions.raynor!;
  const boughtId = [...before.deck].find((id) => !af.technologyDeck.includes(id));
  check('Technological Advance purchases a technology (removed from the deck)', !!boughtId);
  if (boughtId) {
    const cost = techOfCopy(boughtId)!.cost;
    const fullPrice = cost.minerals + cost.gas;
    check('Technological Advance applies a 1-resource discount off that technology\'s full price',
      before.workers - af.workerPool === Math.max(0, fullPrice - 1));
  }
}

// 68. Encrypted Data Chip: grants 1 mineral resource token (the card's stated free-technology
// sub-choice among Parasite/Cloaking Field/Restoration is a disclosed M2 gap — not tested here
// since it is not yet implemented in applyImmediateEventEffect).
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  let g = newGame('base+bw', seatsF, 9103);
  const before = g.factions.raynor!.resourceTokens.minerals;
  g.factions.raynor!.eventCardsHeld = ['event-encrypted-data-chip'];
  g = runRegroup(g);
  check('Encrypted Data Chip grants +1 mineral resource token', g.factions.raynor!.resourceTokens.minerals === before + 1);
}

// 69. Base Construction: discounted (not free) building/module purchase.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  let g = newGame('base+bw', seatsF, 9104);
  const f = g.factions.raynor!;
  const before = { b: new Set(f.sheet.buildings), m: new Set(f.sheet.modules), workers: f.workerPool };
  f.eventCardsHeld = ['event-base-construction'];
  g = runRegroup(g);
  const af = g.factions.raynor!;
  const boughtBuildingId = af.sheet.buildings.find((id) => !before.b.has(id));
  const boughtModuleId = af.sheet.modules.find((id) => !before.m.has(id));
  check('Base Construction purchases a building or module', !!(boughtBuildingId || boughtModuleId));
  const cost = boughtBuildingId ? CATALOG.buildings[boughtBuildingId]!.cost : boughtModuleId ? CATALOG.modules[boughtModuleId]!.cost : undefined;
  if (cost) {
    check('Base Construction applies a 1-resource discount off that item\'s full price',
      before.workers - af.workerPool === Math.max(0, cost.minerals + cost.gas - 1));
  }
}

// 70. Stalling Tactic: +1 conquest point (beyond the standard per-round conquest scoring), then
// the card is shuffled back into the Event deck (rather than discarded, per its printed text).
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  function stallingTacticRun(withCard: boolean) {
    let g = newGame('base+bw', seatsF, 9105);
    if (withCard) g.factions.raynor!.eventCardsHeld = ['event-stalling-tactic'];
    g = runRegroup(g);
    return g;
  }
  const without = stallingTacticRun(false);
  const withCard = stallingTacticRun(true);
  check('Stalling Tactic grants +1 conquest point beyond standard per-round scoring',
    withCard.factions.raynor!.conquest === without.factions.raynor!.conquest + 1);
  check('Stalling Tactic is shuffled back into the Event deck (not discarded)', withCard.eventDraw.includes('event-stalling-tactic'));
}

// 71. The End Draws Near: placed in the COMMON play area (not a player's), incrementing the
// shared counter checkEndgameVictory reads (a second copy of this card ending the game outright
// is already covered by test 64's manual endDrawsNear=2 scenario).
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  let g = newGame('base+bw', seatsF, 9106);
  const before = g.endDrawsNear;
  g.factions.raynor!.eventCardsHeld = ['event-the-end-draws-near'];
  g = runRegroup(g);
  check('The End Draws Near increments the shared common-play-area counter', g.endDrawsNear === before + 1);
  check('The End Draws Near is not added to the owner\'s own play area', !g.factions.raynor!.eventCardsInPlay.includes('event-the-end-draws-near'));
}

// 72. Refinery Sabotage: depletes 2 of an opponent's resource areas — and Riches of Aiur
// (Aldaris, Leadership Stage I) makes its holder fully immune to this and every other
// resource-sabotage Event card.
{
  const seatsF: FactionId[] = ['raynor', 'aldaris', 'overmind'];
  function sabotage(immune: boolean) {
    let g = newGame('base+bw', seatsF, 9107);
    g.turnOrder = ['raynor', 'aldaris', 'overmind']; // guarantee firstOpponent(raynor) === 'aldaris'
    for (const c of Object.values(g.factions.aldaris!.resourceCards)) c.depletion = 'none';
    for (const p of Object.values(g.planets)) for (const a of Object.values(p.areas)) if (g.factions.aldaris!.resourceCards[a.id]) a.depletion = 'none';
    if (immune) g.factions.aldaris!.leadership = { chosenStage: 1, inPlay: ['leadership-aldaris-riches-of-aiur'] };
    g.factions.raynor!.eventCardsHeld = ['event-refinery-sabotage'];
    g = runRegroup(g);
    return Object.values(g.factions.aldaris!.resourceCards).filter((c) => c.depletion !== 'none').length;
  }
  check('Refinery Sabotage partially depletes 2 of a non-immune opponent\'s resource areas', sabotage(false) === 2);
  check('Riches of Aiur grants full immunity to Refinery Sabotage', sabotage(true) === 0);
}

// 73. Desperate Measures: once, lets a special order execute even with the Special Order Pool
// full (bypassing the "Event Card Option" block), discarding itself afterward.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  function desperateMeasuresBuild(withCard: boolean, special = true) {
    const g = newGame('base+bw', seatsF, 9108);
    const f = g.factions.overmind!;
    let homeArea: AreaState | undefined; let homePlanetId: string | undefined;
    for (const p of Object.values(g.planets)) {
      const a = Object.values(p.areas).find((a) => a.base === 'overmind');
      if (a) { homeArea = a; homePlanetId = p.id; break; }
    }
    homeArea!.unitLimit = 20; homeArea!.strategic = false;
    f.sheet.modules = []; f.workerPool = 20; f.unavailableWorkers = 0;
    if (withCard) f.eventCardsInPlay = ['event-desperate-measures'];
    const before = Object.values(g.planets[homePlanetId!]!.areas).reduce((n, a) => n + a.occupants.filter((o) => o.faction === 'overmind').length, 0);
    let g2 = placeOrder(g, 'overmind', { type: 'placeOrder', planet: homePlanetId!, kind: 'build', special });
    g2 = runExecution(g2);
    const after = Object.values(g2.planets[homePlanetId!]!.areas).reduce((n, a) => n + a.occupants.filter((o) => o.faction === 'overmind').length, 0);
    return { built: after - before, cardRemains: g2.factions.overmind!.eventCardsInPlay.includes('event-desperate-measures') };
  }
  const standard = desperateMeasuresBuild(false, false).built;
  check('without Desperate Measures, a special order at 0 R&D modules/0 strategic areas is blocked (0 units built)',
    desperateMeasuresBuild(false).built === 0);
  const withCard = desperateMeasuresBuild(true);
  check('Desperate Measures lets that same special order execute (+1 unit over standard) despite the pool being unavailable',
    withCard.built === standard + 1);
  check('Desperate Measures discards itself once used', !withCard.cardRemains);
}

// 74. Unconventional Strategy: removes the base-game special-order PLACEMENT cap outright, and
// (in Brood War) bypasses the Special Order Pool without being discarded (a Strategy card, only
// superseded by another Strategy card).
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  // 74a. Base game: without R&D modules, no special order can normally be PLACED at all.
  {
    function specialPlaceable(withCard: boolean) {
      const g = newGame('base', seatsF, 9109);
      g.factions.raynor!.sheet.modules = [];
      if (withCard) g.factions.raynor!.eventCardsInPlay = ['event-unconventional-strategy'];
      return legalPlanningActions(g, 'raynor').some((a) => a.special);
    }
    check('Base game: with 0 R&D modules, special orders cannot normally be placed', !specialPlaceable(false));
    check('Unconventional Strategy lets a base-game seat place special orders with 0 R&D modules', specialPlaceable(true));
  }
  // 74b. Brood War: bypasses the full Special Order Pool, and stays in play afterward.
  {
    function bypassBuild(special: boolean, withCard: boolean) {
      const g = newGame('base+bw', seatsF, 9110);
      const f = g.factions.overmind!;
      let homeArea: AreaState | undefined; let homePlanetId: string | undefined;
      for (const p of Object.values(g.planets)) {
        const a = Object.values(p.areas).find((a) => a.base === 'overmind');
        if (a) { homeArea = a; homePlanetId = p.id; break; }
      }
      homeArea!.unitLimit = 20; homeArea!.strategic = false;
      f.sheet.modules = []; f.workerPool = 20; f.unavailableWorkers = 0;
      if (withCard) f.eventCardsInPlay = ['event-unconventional-strategy'];
      const before = Object.values(g.planets[homePlanetId!]!.areas).reduce((n, a) => n + a.occupants.filter((o) => o.faction === 'overmind').length, 0);
      let g2 = placeOrder(g, 'overmind', { type: 'placeOrder', planet: homePlanetId!, kind: 'build', special });
      g2 = runExecution(g2);
      const after = Object.values(g2.planets[homePlanetId!]!.areas).reduce((n, a) => n + a.occupants.filter((o) => o.faction === 'overmind').length, 0);
      return { built: after - before, cardRemains: g2.factions.overmind!.eventCardsInPlay.includes('event-unconventional-strategy') };
    }
    const standard = bypassBuild(false, false).built;
    check('without Unconventional Strategy, a special order at 0 R&D modules/0 strategic areas is blocked (0 units built)',
      bypassBuild(true, false).built === 0);
    const withCard = bypassBuild(true, true);
    check('Unconventional Strategy bypasses the full Special Order Pool (+1 unit over standard)', withCard.built === standard + 1);
    check('Unconventional Strategy stays in play afterward (not single-use, unlike Desperate Measures)', withCard.cardRemains);
  }
}

// 75. Unexpected Action: "Discard at the end of the Planning Phase: Place one of your orders ...
// This will be the fifth order you place this phase" — only offered once every normal placement
// of every seat is over.
{
  const seatsF: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  let g = newGame('base+bw', seatsF, 9111);
  g.factions.raynor!.eventCardsInPlay = ['event-unexpected-action'];
  let placed = 0; let othersDoneBefore5th = false;
  for (let i = 0; i < 30; i++) {
    const seat = nextPlanningSeat(g);
    if (!seat) break;
    const legal = legalPlanningActions(g, seat).filter((a) => a.kind !== 'defend' && a.type !== 'skip');
    if (legal.length === 0) break;
    if (seat === 'raynor' && placed === 4) othersDoneBefore5th = countPlacedOrders(g, 'tassadar') === 4 && countPlacedOrders(g, 'overmind') === 4;
    g = placeOrder(g, seat, legal[0]!);
    if (seat === 'raynor') placed += 1;
  }
  check('Unexpected Action also raises the Planning Phase cap to 5 orders', placed === 5);
  check('Unexpected Action\'s 5th order is placed at the end of the Planning Phase', othersDoneBefore5th);
  check('Unexpected Action is discarded once its extra (5th) order slot is used', !g.factions.raynor!.eventCardsInPlay.includes('event-unexpected-action'));
}

// 76-79. Special Victory objectives for the 4 factions not yet covered by a dedicated test
// (Tassadar's "Domination" is already covered by test 44). Each relies on `newGame('base+bw',
// ...)`'s default Stage I pick already granting that faction's own Special Victory Leadership
// card (pickLeadershipCard prefers the 'special-victory'-trait card at Stage I), matching how
// test 44 needed no extra Leadership setup either.
{
  const stage3Id = STAGE3_EVENT_ID;

  // 76. Overmind ("The Swarm"): control bases on 3 distinct planets.
  {
    const seatsF: FactionId[] = ['raynor', 'overmind', 'tassadar'];
    function overmindBases(n: number) {
      const g = newGame('base+bw', seatsF, 9201);
      const planets = Object.values(g.planets);
      for (const p of planets) for (const a of Object.values(p.areas)) if (a.base === 'overmind') a.base = undefined;
      for (let i = 0; i < n; i++) { const a = Object.values(planets[i]!.areas)[0]!; a.base = 'overmind'; a.occupants = a.occupants.filter((o) => o.faction === 'overmind'); }
      g.eventDraw = [stage3Id, ...g.eventDraw];
      return checkSpecialVictory(g);
    }
    const win3 = overmindBases(3); const win2 = overmindBases(2);
    check('Overmind wins Special Victory with bases on 3 distinct planets', win3.over && win3.kind === 'special' && win3.winner === 'overmind');
    check('Overmind does NOT qualify with only 2 bases', !(win2.over && win2.kind === 'special' && win2.winner === 'overmind'));
  }

  // 77. Raynor ("Raynor's Raiders"): control 6 resource-yielding (mineral/gas) areas.
  {
    const seatsF: FactionId[] = ['raynor', 'overmind', 'tassadar'];
    function raynorResourceAreas(n: number) {
      const g = newGame('base+bw', seatsF, 9202);
      const resourceAreas = Object.values(g.planets).flatMap((p) => Object.values(p.areas)).filter((a) => a.yields === 'minerals' || a.yields === 'gas');
      for (const a of resourceAreas) { a.base = undefined; a.occupants = []; }
      for (let i = 0; i < n && i < resourceAreas.length; i++) resourceAreas[i]!.base = 'raynor';
      g.eventDraw = [stage3Id, ...g.eventDraw];
      return checkSpecialVictory(g);
    }
    const win6 = raynorResourceAreas(6); const win5 = raynorResourceAreas(5);
    check('Raynor wins Special Victory controlling 6 resource-yielding areas', win6.over && win6.kind === 'special' && win6.winner === 'raynor');
    check('Raynor does NOT qualify with only 5 resource-yielding areas', !(win5.over && win5.kind === 'special' && win5.winner === 'raynor'));
  }

  // 78. Kerrigan ("A New Power Rising"): control conquest-point areas (up to 3, or all of them
  // if fewer than 3 exist on the board — official FAQ rule, already coded in victory.ts).
  {
    const seatsF: FactionId[] = ['raynor', 'overmind', 'kerrigan'];
    function kerriganConquestAreas(n: number) {
      const g = newGame('base+bw', seatsF, 9203);
      const conquestAreas = Object.values(g.planets).flatMap((p) => Object.values(p.areas)).filter((a) => a.yields === 'conquest');
      for (const a of conquestAreas) { a.base = undefined; a.occupants = []; }
      for (let i = 0; i < n && i < conquestAreas.length; i++) conquestAreas[i]!.base = 'kerrigan';
      g.eventDraw = [stage3Id, ...g.eventDraw];
      return checkSpecialVictory(g);
    }
    const win3 = kerriganConquestAreas(3); const win2 = kerriganConquestAreas(2);
    check('Kerrigan wins Special Victory controlling 3 conquest-point areas', win3.over && win3.kind === 'special' && win3.winner === 'kerrigan');
    check('Kerrigan does NOT qualify with only 2 conquest-point areas', !(win2.over && win2.kind === 'special' && win2.winner === 'kerrigan'));
  }

  // 79. Mengsk ("Terran Dominion"): control every area on 2 distinct planets.
  {
    const seatsF: FactionId[] = ['raynor', 'overmind', 'mengsk'];
    function mengskFullPlanets(n: number) {
      const g = newGame('base+bw', seatsF, 9204);
      const planets = Object.values(g.planets);
      for (const p of planets) for (const a of Object.values(p.areas)) { a.base = undefined; a.occupants = []; }
      for (let i = 0; i < n; i++) for (const a of Object.values(planets[i]!.areas)) a.base = 'mengsk';
      g.eventDraw = [stage3Id, ...g.eventDraw];
      return checkSpecialVictory(g);
    }
    const win2 = mengskFullPlanets(2); const win1 = mengskFullPlanets(1);
    check('Mengsk wins Special Victory fully controlling 2 distinct planets', win2.over && win2.kind === 'special' && win2.winner === 'mengsk');
    check('Mengsk does NOT qualify fully controlling only 1 planet', !(win1.over && win1.kind === 'special' && win1.winner === 'mengsk'));
  }
}

// 90. Real Combat cards (VASSAL transcription) — StarCraft_rules.pdf.txt p.28-30, p.38-39.
{
  const real = (id: string) => REAL_COMBAT_CARDS.find((c) => c.id === id)!;

  // 90a. Starting decks: Brood War = 20 Combat cards per race (sc_bw_rules p.4).
  for (const race of ['terran', 'protoss', 'zerg'] as const) {
    check(`${race} base+bw starting Combat deck has 20 cards`, startingCombatDeck(race, 'base+bw').length === 20);
    check(`${race} base starting deck holds only core (N/18) cards`, startingCombatDeck(race, 'base').every((c) => c.deckSize === 18));
  }
  check('every real standard Combat card has icons, major and minor values', REAL_COMBAT_CARDS.every((c) =>
    (c.icons?.length ?? 0) > 0 && (c.reinforcement || (c.minorAttack !== undefined && c.minorDefense !== undefined))));

  // 90b. Icon match -> major values; no match -> printed minor values and no abilities.
  const t1 = real('terran-combat-1-18'); // Marine/Ghost/Firebat 6/4, minor 2/5
  const fm = cardFace(t1, 'marine');
  check('matching icon (Marine) uses MAJOR values 6/4', fm.major && fm.attack === 6 && fm.health === 4);
  const fv = cardFace(t1, 'vulture');
  check('non-matching unit (Vulture) uses the printed MINOR values 2/5', !fv.major && fv.attack === 2 && fv.health === 5);
  check('cardMatchesUnit follows the card icons', cardMatchesUnit(t1, 'ghost') && !cardMatchesUnit(t1, 'goliath'));

  // 90c. Per-unit gated abilities: Terran 4/20 splashes only with a front-line Firebat.
  const t4 = real('terran-combat-4-20');
  check('Terran 4/20 grants ground splash to a front-line Firebat', cardFace(t4, 'firebat').splash?.kind === 'ground');
  check('Terran 4/20 grants no splash to a front-line Marine (gate: Firebat)', cardFace(t4, 'marine').splash === undefined);
  check('Terran 4/20 for a non-matching unit: minor values, no splash',
    cardFace(t4, 'goliath').attack === t4.minorAttack && cardFace(t4, 'goliath').splash === undefined);
  const z19 = real('zerg-combat-19-20');
  check('Zerg 19/20: Lurker gets splash, Devourer gets +1 health instead',
    cardFace(z19, 'lurker').splash?.kind === 'ground' && cardFace(z19, 'lurker').health === z19.defense
    && cardFace(z19, 'devourer').splash === undefined && cardFace(z19, 'devourer').health === z19.defense + 1);

  // 90d. "+N attack vs flying" applies only against a flying opponent unit.
  const t9 = real('terran-combat-9-18'); // Goliath gate +2 vs flying
  check('Goliath +2 vs flying applies against a Mutalisk', cardFace(t9, 'goliath', 'mutalisk').attack === t9.attack + 2);
  check('Goliath +2 vs flying does not apply against a Zergling', cardFace(t9, 'goliath', 'zergling').attack === t9.attack);
  check('Goliath-gated vs-flying bonus does not apply to a Wraith front line', cardFace(t9, 'wraith', 'mutalisk').attack === t9.attack);

  // Engine-level skirmish harness with the real cards.
  const seatsR: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  type RealSetup = {
    att: FactionId; def: FactionId; attUnits: string[]; defUnits: string[];
    attDeck: string[]; defDeck: string[]; decisions?: Record<string, unknown>;
  };
  function realBattle(seed: number, cfg: RealSetup) {
    const g = newGame('base+bw', seatsR, seed);
    const planet = Object.values(g.planets)[0]!;
    const [source, target] = Object.values(planet.areas) as AreaState[];
    source!.occupants = []; target!.occupants = []; source!.base = undefined;
    source!.strategic = false; target!.strategic = false;
    const af = g.factions[cfg.att]!; const df = g.factions[cfg.def]!;
    af.hand = []; af.combatDeck = [...cfg.attDeck]; af.combatDiscard = [];
    df.hand = []; df.combatDeck = [...cfg.defDeck]; df.combatDiscard = [];
    for (const u of cfg.attUnits) source!.occupants.push({ faction: cfg.att, unitType: u as never });
    for (const u of cfg.defUnits) target!.occupants.push({ faction: cfg.def, unitType: u as never });
    target!.base = cfg.def;
    let g2 = placeOrder(g, cfg.att, { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { [cfg.att]: () => target!.id } as never, ...(cfg.decisions ?? {}) } as never);
    return { g2, source: source!.id, target: target!.id, planet: planet.id };
  }

  // 90e. Engine applies minor values when the played card does not match the front-line unit.
  {
    const { g2 } = realBattle(2001, {
      att: 'raynor', def: 'overmind', attUnits: ['vulture'], defUnits: ['zergling'],
      attDeck: ['terran-combat-1-18'], defDeck: ['zerg-combat-1-18'],
    });
    const r = g2.lastBattle?.skirmishes[0]?.result;
    check('battle view records the Vulture playing a Marine card at minor 2/5',
      !!r && r.attMajor === false && r.attAttack === 2 && r.attHealth === 5);
    check('battle view records the Zergling playing its own card at major 4/5',
      !!r && r.defMajor === true && r.defAttack === 4 && r.defHealth === 5);
  }

  // 90f. Blind top-of-deck play (p.28) is offered and resolves the deck's top card.
  {
    let offered = false;
    const { g2 } = realBattle(2002, {
      att: 'raynor', def: 'overmind', attUnits: ['marine'], defUnits: ['zergling'],
      attDeck: ['terran-combat-1-18', 'terran-combat-2-18', 'terran-combat-3-18', 'terran-combat-6-18'],
      defDeck: ['zerg-combat-1-18'],
      decisions: { combat: { raynor: (_s: unknown, _u: unknown, cands: { cardId: string }[]) => { offered = true; void cands; return DRAW_FROM_DECK; } } },
    });
    const sk = g2.lastBattle?.skirmishes[0];
    check('the combat choice accepts DRAW_FROM_DECK', offered && sk?.attCards?.fromDeck === true);
    check('the blind card is the Combat deck top (Terran 6/18, after drawing 3)', sk?.attCards?.cardId === 'terran-combat-6-18');
  }

  // 90g. Splash triggers on a kill and the VICTIM'S OWNER picks the destroyed unit (p.39).
  {
    let asked: { seat: string; options: string[] } | undefined;
    const { g2, target } = realBattle(2003, {
      att: 'overmind', def: 'tassadar', attUnits: ['lurker'], defUnits: ['zealot', 'zealot', 'dragoon'],
      attDeck: ['zerg-combat-19-20'], defDeck: ['protoss-combat-3-18'],
      decisions: {
        splashVictim: { tassadar: (seat: string, _hit: unknown, unitTypes: string[]) => { asked = { seat, options: unitTypes }; return unitTypes[0]!; } },
      },
    });
    const fr = g2.lastBattle?.skirmishes[0]?.result;
    check('Lurker with Zerg 19/20 destroys the front Zealot', !!fr?.defFrontDestroyed);
    check('splash victim is chosen by the defender (Tassadar)', asked?.seat === 'tassadar');
    check('untargeted ground splash offers every surviving ground unit (Zealot and Dragoon)',
      !!asked && asked.options.some((u) => u.startsWith('zealot')) && asked.options.some((u) => u.startsWith('dragoon')));
    check('Terran 4/20 splash is restricted to its printed targets (Marine/Zealot/Zergling)',
      JSON.stringify(cardFace(t4, 'firebat').splash?.targets) === JSON.stringify(['marine', 'zealot', 'zergling']));
    void target;
  }
}

// 91. Core cards removed by Brood War (docs/transcription/core-removed-combat.json; BGG 30104
// scans of the printed pre-BW cards) and the core Scourge card ability (FAQ v1.1 errata).
{
  const real = (id: string) => REAL_COMBAT_CARDS.find((c) => c.id === id)!;
  for (const race of ['terran', 'protoss', 'zerg'] as const) {
    const deck = startingCombatDeck(race, 'base');
    check(`${race} base starting Combat deck is the full 18-card core deck (1..18)`,
      deck.length === 18 && [...new Set(deck.map((c) => c.number))].length === 18);
    check(`${race} base+bw deck contains none of the BW-removed core cards`,
      startingCombatDeck(race, 'base+bw').every((c) => c.deckSize === 20 || ![...(
        { terran: [4, 5, 15, 17, 18], zerg: [6, 10, 11, 12, 14], protoss: [1, 2, 9] }[race])].includes(c.number!)));
  }
  const p9 = real('protoss-combat-9-18');
  check('Protoss 9/18 (Scout) prints 7/8, minor 4/3, +1 vs flying',
    cardFace(p9, 'scout', 'mutalisk').attack === 8 && cardFace(p9, 'scout', 'zergling').attack === 7
    && cardFace(p9, 'zealot').attack === 4 && cardFace(p9, 'zealot').health === 3);
  const t15 = real('terran-combat-15-18');
  check('Terran 15/18: only a Goliath front line gets +1 vs flying',
    cardFace(t15, 'goliath', 'wraith').attack === 8 && cardFace(t15, 'vulture', 'wraith').attack === 7);
  const t4c = real('terran-combat-4-18');
  check('Terran 4/18 (core) splash is not Firebat-gated (Marine front line also splashes)',
    cardFace(t4c, 'marine').splash?.kind === 'ground' && cardFace(t4c, 'firebat').splash?.kind === 'ground');
  const t17c = real('terran-combat-17-18');
  check('Terran 17/18 core reinforcement prints Science Vessel instead of Valkyrie',
    !!t17c.reinforcement && t17c.icons!.includes('science-vessel') && !t17c.icons!.includes('valkyrie'));
  const z10 = real('zerg-combat-10-18');
  check('Zerg 10/18 (Scourge) prints major 0/8 and minor 5/2 with the Scourge ability',
    cardFace(z10, 'scourge').attack === 0 && cardFace(z10, 'scourge').health === 8 && cardFace(z10, 'scourge').scourgeStrike
    && cardFace(z10, 'mutalisk').attack === 5 && !cardFace(z10, 'mutalisk').scourgeStrike);

  function modeBattle(mode: 'base' | 'base+bw', seed: number, att: FactionId, def: FactionId,
    attUnits: string[], defUnits: string[], attDeck: string[], defDeck: string[], defHand: string[] = []) {
    const g = newGame(mode, ['raynor', 'tassadar', 'overmind'], seed);
    const planet = Object.values(g.planets)[0]!;
    const [source, target] = Object.values(planet.areas) as AreaState[];
    source!.occupants = []; target!.occupants = []; source!.base = undefined;
    source!.strategic = false; target!.strategic = false;
    const af = g.factions[att]!; const df = g.factions[def]!;
    af.hand = []; af.combatDeck = [...attDeck]; af.combatDiscard = [];
    df.hand = [...defHand]; df.combatDeck = [...defDeck]; df.combatDiscard = [];
    for (const u of attUnits) source!.occupants.push({ faction: att, unitType: u as never });
    for (const u of defUnits) target!.occupants.push({ faction: def, unitType: u as never });
    target!.base = def;
    let g2 = placeOrder(g, att, { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { [att]: () => target!.id } as never } as never);
    return g2.lastBattle?.skirmishes[0]?.result;
  }
  {
    const r = modeBattle('base', 3101, 'overmind', 'raynor', ['scourge'], ['battlecruiser'], ['zerg-combat-10-18'], ['terran-combat-1-18']);
    check('base: Scourge card destroys the Scourge and the flying enemy front line', !!r?.attFrontDestroyed && !!r?.defFrontDestroyed);
  }
  {
    const r = modeBattle('base', 3105, 'overmind', 'raynor', ['scourge'], ['wraith'], ['zerg-combat-10-18'], ['terran-combat-1-18'], ['terran-tech-cloaking-field-c1']); // Cloaking Field gives the Wraith Cloaking
    check('base: a cloaked Wraith withdraws from the Scourge card (no detector, FAQ)', !!r?.attFrontDestroyed && !r?.defFrontDestroyed);
  }
  {
    const r = modeBattle('base', 3102, 'overmind', 'raynor', ['scourge'], ['marine'], ['zerg-combat-10-18'], ['terran-combat-1-18']);
    check('base: Scourge card vs a ground front line destroys only the Scourge', !!r?.attFrontDestroyed && !r?.defFrontDestroyed);
  }
  {
    const r = modeBattle('base', 3103, 'overmind', 'raynor', ['scourge'], ['wraith'], ['zerg-combat-1-18'], ['terran-combat-1-18']);
    check('base: a Scourge playing a non-Scourge card has no Sacrifice keyword (survives 2 vs 3)', !r?.attFrontDestroyed && !r?.defFrontDestroyed);
  }
  {
    const r = modeBattle('base+bw', 3104, 'overmind', 'raynor', ['scourge'], ['battlecruiser'], ['zerg-combat-1-18'], ['terran-combat-1-18']);
    check('base+bw: the Faction Sheet Sacrifice keyword destroys the front-line Scourge', !!r?.attFrontDestroyed);
  }
  {
    const r = modeBattle('base+bw', 3106, 'overmind', 'raynor', ['scourge'], ['wraith'], ['zerg-combat-1-18'], ['terran-combat-1-18'], ['terran-tech-cloaking-field-c1']);
    check('base+bw: Sacrifice is ignored vs a cloaked Wraith without a detector (BW FAQ)', !r?.attFrontDestroyed);
  }
}

// 90. Interactive Regrouping: Event-card play, its choices and the hand-limit discard pause for a
// human seat instead of being auto-resolved ("never auto-decide what a human could choose").
{
  const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 9301);
  const f = g.factions.raynor!;
  f.eventCardsHeld = ['event-stellar-maelstrom', 'event-rich-vein'];
  f.hand = [...f.combatDeck.slice(0, 10)];
  const handBefore = f.hand.length;
  const workersBefore = f.workerPool;
  let session = beginRegroup(g, undefined, ['raynor']);
  const contexts: string[] = [];
  let guard = 0;
  while (!session.done && guard++ < 50) {
    const c = session.pendingChoice!;
    if (c.kind !== 'option') break;
    contexts.push(c.context);
    let answer: string | undefined;
    if (c.context === 'event-play') answer = c.options.find((o) => o.label.startsWith('Rich Vein'))?.id;
    else if (c.context === 'event-rich-vein') answer = 'skip';
    else answer = c.options[c.options.length - 1]!.id; // discard the last card each time
    session = resumeExecution(session, answer);
  }
  const af = session.state?.factions.raynor;
  check('Regroup: the human chooses which Event card to execute', contexts[0] === 'event-play');
  check('Regroup: the chosen Event card (Rich Vein) resolves; the other is discarded without effect',
    !!af && af.workerPool >= workersBefore + 2 && !session.state!.log.some((l) => l.msg.includes('destroys') && l.seat === 'raynor'));
  check('Regroup: Rich Vein\'s optional depletion removal is a choice', contexts.includes('event-rich-vein'));
  check('Regroup: hand-limit discard asks the human card by card', contexts.filter((c) => c === 'hand-discard').length === handBefore - 8
    && af?.hand.length === 8);
}
// 91. Faithful Mobilize (StarCraft_rules.pdf.txt p.23): units from several areas of the active
// planet (and transported from linked planets) move one by one into areas of the ACTIVE planet
// only, into at most one enemy area; Air Support's Limited Orbital Defense blocks transporting
// into an enemy base area unless the Offensive module destroys the transport used.
{
  const seatsM: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  const g = newGame('base+bw', seatsM, 9401);
  const planet = Object.values(g.planets).find((p) => Object.keys(p.areas).length >= 3)!;
  for (const a of Object.values(g.planets).flatMap((p) => Object.values(p.areas))) { a.occupants = []; a.base = undefined; }
  const [a0, a1, a2] = Object.values(planet.areas);
  a0!.occupants = [{ faction: 'raynor', unitType: 'marine' }];
  a1!.occupants = [{ faction: 'raynor', unitType: 'marine' }];
  a2!.occupants = [{ faction: 'tassadar', unitType: 'zealot' }];
  const g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
  let session = beginExecution(g2, undefined, ['raynor']);
  let offPlanet = false; let sawTwoOrigins = false; let guard = 0; let battleLocked = true;
  const picks: string[] = [];
  while (!session.done && guard++ < 200) {
    const c = session.pendingChoice!;
    let answer: unknown;
    if (c.kind === 'mobilizeMove') {
      if (c.options.some((o) => o.id !== 'done' && o.id !== 'destroy' && !(o.toAreaId in planet.areas))) offPlanet = true;
      if (new Set(c.options.filter((o) => o.id !== 'done' && o.id !== 'destroy').map((o) => o.fromAreaId)).size >= 2) sawTwoOrigins = true;
      if (c.battleAreaId && c.options.some((o) => o.battle && o.toAreaId !== c.battleAreaId)) battleLocked = false;
      const next = c.options.find((o) => o.battle && o.count === 1);
      answer = next ? next.id : 'done';
      picks.push(String(answer));
    }
    session = resumeExecution(session, answer);
  }
  const lb = session.state!.lastBattle;
  check('Mobilize: destinations are always on the active planet', !offPlanet);
  check('Mobilize: units from several areas of the active planet can be moved', sawTwoOrigins);
  check('Mobilize: only one enemy area may be attacked', battleLocked);
  check('Mobilize: both Marines from two different areas join the same attack', lb?.attackers.length === 2);
  check('Mobilize: the attackers leave their origin areas', !session.state!.planets[planet.id]!.areas[a0!.id]!.occupants.some((o) => o.faction === 'raynor' && o.unitType === 'marine' && !session.state!.planets[planet.id]!.areas[a2!.id]!.occupants.includes(o))
    || lb?.outcome === 'defender-holds');
}
{
  const seatsM: FactionId[] = ['raynor', 'tassadar', 'overmind'];
  const mk = (offensive: boolean) => {
    const g = newGame('base+bw', seatsM, 9402);
    for (const a of Object.values(g.planets).flatMap((p) => Object.values(p.areas))) { a.occupants = []; a.base = undefined; }
    for (const r of g.routes) r.transports = [];
    const route = g.routes[0]!;
    const active = g.planets[route.a]!; const other = g.planets[route.b]!;
    route.transports = ['raynor'];
    const [baseArea, freeArea] = Object.values(active.areas);
    baseArea!.base = 'tassadar';
    g.factions.tassadar!.sheet.modules = ['protoss-air-support'];
    if (offensive) g.factions.raynor!.sheet.modules = ['terran-offensive'];
    Object.values(other.areas)[0]!.occupants = [{ faction: 'raynor', unitType: 'marine' }];
    const g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: active.id, kind: 'mobilize', special: false });
    return { g2, baseArea: baseArea!, freeArea, routeId: route.id };
  };
  {
    const { g2, baseArea, freeArea } = mk(false);
    const session = pastEventOption(beginExecution(g2, undefined, ['raynor']));
    const c = session.pendingChoice;
    const opts = c?.kind === 'mobilizeMove' ? c.options : [];
    check('Air Support: Limited Orbital Defense blocks transporting into the enemy base area', !opts.some((o) => o.toAreaId === baseArea.id));
    check('Air Support: transporting to other areas of the active planet is still allowed', !!freeArea && opts.some((o) => o.toAreaId === freeArea.id && o.transported));
  }
  {
    const { g2, baseArea, routeId } = mk(true);
    let session = pastEventOption(beginExecution(g2, undefined, ['raynor']));
    const c = session.pendingChoice;
    const evade = c?.kind === 'mobilizeMove' ? c.options.find((o) => o.toAreaId === baseArea.id && o.evadesOrbitalDefense) : undefined;
    check('Offensive module: transporting into the protected base area is offered (evading Orbital Defense)', !!evade);
    if (evade) {
      session = resumeExecution(session, evade.id);
      let guard = 0;
      while (!session.done && guard++ < 50) session = resumeExecution(session, session.pendingChoice?.kind === 'mobilizeMove' ? 'done' : undefined);
      check('Offensive module: the transport used is destroyed', !session.state!.routes.find((r) => r.id === routeId)!.transports.includes('raynor'));
      check('Offensive module: the Marine reached the enemy base area', session.state!.planets[g2.routes.find((r) => r.id === routeId)!.a]!.areas[baseArea.id]!.occupants.some((o) => o.faction === 'raynor'));
    }
  }
}

// 92. Modules: real token-back costs, per-race token limits, BW modules only with the expansion.
{
  const gb = newGame('base', ['raynor', 'tassadar', 'overmind'], 9501);
  const r = gb.factions.raynor!;
  const baseCands = moduleCandidates(r, 'base');
  check('Modules: base mode offers no Brood War modules', baseCands.every((m) => CATALOG.modules[m.id]!.expansion === 'base'));
  check('Modules: real costs (Supply 1m, R&D 2m, Air Support 3m)',
    CATALOG.modules['terran-supply']!.cost.minerals === 1 && CATALOG.modules['terran-supply']!.cost.gas === 0
    && CATALOG.modules['protoss-rnd']!.cost.minerals === 2 && CATALOG.modules['zerg-air-support']!.cost.minerals === 3);
  r.sheet.modules = ['terran-supply', 'terran-supply'];
  check('Modules: a third Supply module may still be built', moduleCandidates(r, 'base').some((m) => m.id === 'terran-supply'));
  r.sheet.modules = ['terran-supply', 'terran-supply', 'terran-supply', 'terran-air-support'];
  const after = moduleCandidates(r, 'base').map((m) => m.id);
  check('Modules: no more than 3 Supply / 1 Air Support tokens', !after.includes('terran-supply') && !after.includes('terran-air-support'));
  check('Modules: Zerg has no Supply module', moduleCandidates(gb.factions.overmind!, 'base+bw').every((m) => CATALOG.modules[m.id]!.kind !== 'supply'));
  check('Modules: base+bw offers the three BW modules', ['defensive', 'assist', 'offensive'].every((k) => moduleCandidates(r, 'base+bw').some((m) => CATALOG.modules[m.id]!.kind === k)));
}

// 93. Defensive module (BW): the defender may switch two of his units between skirmishes.
{
  const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 9601);
  const planet = Object.values(g.planets).find((p) => Object.keys(p.areas).length >= 2)!;
  for (const a of Object.values(planet.areas)) { a.occupants = []; a.base = undefined; }
  const [src, target] = Object.values(planet.areas);
  src!.occupants = [{ faction: 'raynor', unitType: 'marine' }, { faction: 'raynor', unitType: 'marine' }];
  target!.occupants = [{ faction: 'tassadar', unitType: 'zealot' }, { faction: 'tassadar', unitType: 'dragoon' }];
  g.factions.tassadar!.sheet.modules = ['protoss-defensive'];
  let offered: string[] = [];
  const g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
  const out = runExecution(g2, {
    mobilize: { raynor: () => target!.id },
    combatAbility: { tassadar: (_s: string, ab: string, opts: { id: string; label: string }[]) => { if (ab === 'defensive-module') { offered = opts.map((o) => o.label); return opts[0]!.id; } return 'skip'; } },
  } as never);
  const sk0 = out.lastBattle?.skirmishes[0];
  check('Defensive module: the defender is offered a switch', offered.length >= 2);
  check('Defensive module: the switch changes the match-ups (Dragoon now faces skirmish #1)', sk0?.def.unitType === 'dragoon');
  check('Defensive module: not offered without the module / in base mode', (() => {
    const gb = newGame('base', ['raynor', 'tassadar', 'overmind'], 9601);
    const pb = gb.planets[planet.id] ?? Object.values(gb.planets).find((p) => Object.keys(p.areas).length >= 2)!;
    for (const a of Object.values(pb.areas)) { a.occupants = []; a.base = undefined; }
    const [s2, t2] = Object.values(pb.areas);
    s2!.occupants = [{ faction: 'raynor', unitType: 'marine' }, { faction: 'raynor', unitType: 'marine' }];
    t2!.occupants = [{ faction: 'tassadar', unitType: 'zealot' }, { faction: 'tassadar', unitType: 'dragoon' }];
    gb.factions.tassadar!.sheet.modules = ['protoss-defensive'];
    let asked = false;
    runExecution(placeOrder(gb, 'raynor', { type: 'placeOrder', planet: pb.id, kind: 'mobilize', special: false }), {
      mobilize: { raynor: () => t2!.id },
      combatAbility: { tassadar: (_s: string, ab: string) => { if (ab === 'defensive-module') asked = true; return 'skip'; } },
    } as never);
    return !asked;
  })());
}
// 94. Maelstrom / Recall (Protoss technologies, faithful card texts).
{
  const setup = (seed: number) => {
    const g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], seed);
    const planets = Object.values(g.planets).filter((p) => Object.keys(p.areas).length >= 2);
    const planet = planets[0]!; const other = planets[1]!;
    for (const p of [planet, other]) for (const a of Object.values(p.areas)) { a.occupants = []; a.base = undefined; }
    return { g, planet, other };
  };
  {
    const { g, planet } = setup(9701);
    const [src, target] = Object.values(planet.areas);
    src!.occupants = [{ faction: 'raynor', unitType: 'marine' }];
    target!.occupants = [{ faction: 'tassadar', unitType: 'dark-archon' }];
    g.factions.tassadar!.technologyInPlay.push('protoss-tech-maelstrom');
    const out = runExecution(placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false }), { mobilize: { raynor: () => target!.id } } as never);
    check('Maelstrom: blocks the move into the Dark Archon area (no battle)', !out.lastBattle && out.planets[planet.id]!.areas[target!.id]!.occupants.every((o) => o.faction === 'tassadar'));
    check('Maelstrom: returns to the Technology deck after use', !out.factions.tassadar!.technologyInPlay.includes('protoss-tech-maelstrom') && out.factions.tassadar!.technologyDeck.some((id) => id.includes('maelstrom')));
  }
  {
    const { g, planet, other } = setup(9702);
    const [a1, a2] = Object.values(planet.areas);
    a1!.occupants = [{ faction: 'tassadar', unitType: 'arbiter' }, { faction: 'tassadar', unitType: 'zealot' }];
    a2!.occupants = [];
    const far = Object.values(other.areas)[0]!;
    far.occupants = [{ faction: 'tassadar', unitType: 'dragoon' }];
    g.factions.tassadar!.technologyInPlay.push('protoss-tech-recall');
    let sess = beginExecution(placeOrder(g, 'tassadar', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false }), undefined, ['tassadar']);
    let sawRecall = false;
    for (let i = 0; i < 20 && !sess.done; i++) {
      const pc = sess.pendingChoice!;
      if (pc.kind === 'mobilizeMove') {
        const mv = pc.options.find((o) => o.unitType === 'zealot' && o.toAreaId === a2!.id);
        sess = resumeExecution(sess, pc.movedCount === 0 && mv ? mv.id : 'done');
      } else if (pc.kind === 'option' && pc.context === 'recall') {
        sawRecall = true;
        const r = pc.options.find((o) => o.id.startsWith(`${other.id}/`) && o.id.endsWith(`|${a1!.id}`));
        sess = resumeExecution(sess, r?.id ?? 'skip');
      } else sess = resumeExecution(sess, undefined);
    }
    const out = sess.state!;
    check('Recall: offered after moving units during Mobilize', sawRecall);
    check('Recall: the Dragoon from another planet joins the Arbiter', out.planets[planet.id]!.areas[a1!.id]!.occupants.some((o) => o.unitType === 'dragoon')
      && !out.planets[other.id]!.areas[far.id]!.occupants.some((o) => o.unitType === 'dragoon'));
  }
}
// ---------------------------------------------------------------------------------------------
// 95+. Real Leadership cards (sc_bw_rules.pdf.txt p.9-10; verbatim card texts in
// src/data/decks/leadershipCards.ts). Every card's printed effect, with its choice points driven
// through the generic 'option' hook (the same contexts an interactive seat answers in the UI).
{
  type OptMap = Record<string, string | ((opts: { id: string; label: string }[]) => string | undefined)>;
  const optionHook = (bySeat: Partial<Record<FactionId, OptMap>>) => Object.fromEntries(Object.entries(bySeat).map(([seat, map]) =>
    [seat, (_s: FactionId, ctx: string, opts: { id: string; label: string }[]) => { const v = map![ctx]; return typeof v === 'function' ? v(opts) : v; }]));
  const LC = (id: string) => LEADERSHIP_CARDS_BY_ID.get(id)!;
  const areasAll = (g: GameState) => Object.values(g.planets).flatMap((p) => Object.values(p.areas));
  const unitsOn = (g: GameState, seat: FactionId) => areasAll(g).flatMap((a) => a.occupants).filter((o) => o.faction === seat);
  const heroesOf = (g: GameState, seat: FactionId, type: string) => unitsOn(g, seat).filter((o) => o.isHero && o.unitType === type);
  const pickCards = (picks: Partial<Record<FactionId, string[]>>) => Object.fromEntries(Object.entries(picks).map(([seat, ids]) =>
    [seat, (_st: number, cands: { id: string }[]) => cands.find((c) => ids!.includes(c.id))?.id ?? cands[0]!.id]));
  // Puts a Stage II/III Event card on top of the deck and marks every seat but `active` as having
  // already chosen all its Leadership cards, so only `active` picks this Regrouping Phase.
  function stageUp(g: GameState, stage: 2 | 3, active: FactionId[], activeFrom: 1 | 2 = 1) {
    g.eventDraw = [stage === 2 ? STAGE2_EVENT_ID : STAGE3_EVENT_ID, ...g.eventDraw];
    for (const seat of g.turnOrder) g.factions[seat]!.leadership!.chosenStage = active.includes(seat) ? activeFrom : 3;
  }
  const roomy = (g: GameState, seat: FactionId) => { for (const a of areasAll(g)) if (a.base === seat || a.occupants.some((o) => o.faction === seat)) { a.unitLimit = 20; a.limitType = 'any'; } };
  const basePlanetIds = (g: GameState, seat: FactionId) => Object.values(g.planets).filter((p) => Object.values(p.areas).some((a) => a.base === seat)).map((p) => p.id);

  // 95. Stage I setup: every one of the 18 Stage I cards' printed starting units / workers /
  // transports, plus each card's own setup effect.
  const ALL: FactionId[] = ['raynor', 'overmind', 'tassadar', 'mengsk', 'kerrigan', 'aldaris'];
  LEADERSHIP_CARDS.filter((c) => c.stage === 1).forEach((card, i) => {
    const seat = card.faction as FactionId;
    const seatsS = [seat, ...ALL.filter((x) => x !== seat).slice(0, 2)];
    const g = newGame('base+bw', seatsS, 9900 + i, undefined, undefined, { leadershipCard: { [seat]: () => card.id } });
    const f = g.factions[seat]!;
    const want = new Map<string, number>(); for (const u of card.startingUnits ?? []) want.set(u.unitType, (want.get(u.unitType) ?? 0) + u.count);
    const got = new Map<string, number>(); for (const o of unitsOn(g, seat)) got.set(o.unitType, (got.get(o.unitType) ?? 0) + 1);
    check(`Stage I "${card.name}": printed starting units placed (${[...want].map(([t, n]) => `${n} ${t}`).join(', ')})`,
      want.size > 0 && [...want].every(([t, n]) => got.get(t) === n) && [...got.keys()].every((t) => want.has(t)));
    check(`Stage I "${card.name}": ${card.startingWorkers} starting workers`, f.workerPool === card.startingWorkers);
    const transports = g.routes.filter((r) => r.transports.includes(seat)).length;
    if (card.effect === 'glimpse-the-future') {
      const home = basePlanetIds(g, seat);
      check('Glimpse the Future: a transport on each navigation route of the planet with your base',
        g.routes.filter((r) => home.includes(r.a) || home.includes(r.b)).every((r) => r.transports.includes(seat)));
    } else {
      check(`Stage I "${card.name}": ${card.startingTransports ?? 0} starting transport(s) on routes`, transports === (card.startingTransports ?? 0));
    }
    check(`Stage I "${card.name}" is in play with chosenStage 1`, f.leadership?.chosenStage === 1 && f.leadership.inPlay.includes(card.id));
    const base = newGame('base+bw', seatsS, 9900 + i);
    if (card.effect === 'orbital-platform' || card.effect === 'endless-hunger') {
      const [m, gas] = card.permanentResources!;
      check(`"${card.name}" adds ${m} mineral / ${gas} gas to the permanent resources (card scan icons)`,
        f.permanentResources[0].capacity === base.factions[seat]!.permanentResources[0].capacity + m
        && f.permanentResources[1].capacity === base.factions[seat]!.permanentResources[1].capacity + gas);
    }
    if (card.effect === 'covert-operations') {
      check('Covert Operations: 3 Ghosts start on the card', (f.leadership!.cardUnits?.[card.id] ?? []).filter((o) => o.unitType === 'ghost').length === 3);
    }
    if (card.effect === 'the-overmind' || card.effect === 'warp-gate') {
      const kind = card.effect === 'the-overmind' ? 'overmind' : 'warp-gate';
      const tok = areasAll(g).filter((a) => a.installation?.faction === seat && a.installation.kind === kind);
      check(`"${card.name}": its token is placed in a friendly area after the starting units`,
        tok.length === 1 && (tok[0]!.base === seat || tok[0]!.occupants.some((o) => o.faction === seat)));
    }
    if (card.effect === 'storage-facilities') {
      check('Storage Facilities: 3 resource tokens of your choice at the start of the game', f.resourceTokens.minerals + f.resourceTokens.gas === 3);
    }
    if (card.effect === 'forward-planning') check('Forward Planning: a base on each of the 2 planets you place', basePlanetIds(g, seat).length === 2);
    if (card.effect === 'emperor-arcturus-i') check('Emperor Arcturus I: default keeps the first player token', g.firstPlayer === 'mengsk' && g.turnOrder[0] === 'mengsk');
  });
  {
    const g = newGame('base+bw', ['raynor', 'overmind'], 9950, undefined, undefined, {
      leadershipCard: { raynor: () => 'leadership-raynor-storage-facilities' },
      option: optionHook({ raynor: { 'storage-facilities-token': 'gas' } }),
    });
    check('Storage Facilities: the 3 setup tokens are of the player\'s choice (all gas)', g.factions.raynor!.resourceTokens.gas === 3 && g.factions.raynor!.resourceTokens.minerals === 0);
  }
  // Emperor Arcturus I in the interactive galaxy setup: select both planet tokens, give the first
  // player token away.
  {
    const gs = beginGalaxySetup('base+bw', ['raynor', 'mengsk', 'overmind'], 9951, undefined, undefined, { mengsk: 'leadership-mengsk-emperor-arcturus-i' });
    check('Emperor Arcturus I: galaxy setup opens with the Arcturus decision', gs.phase === 'arcturus' && currentGalaxyActor(gs) === 'mengsk');
    const pick: [string, string] = [gs.pool![gs.pool!.length - 1]!, gs.pool![gs.pool!.length - 2]!];
    const gs2 = arcturusSelect(gs, 'mengsk', pick as [never, never], 'overmind');
    check('Emperor Arcturus I: Mengsk receives exactly the 2 planet tokens he selected', gs2.hands.mengsk!.join() === pick.join());
    check('Emperor Arcturus I: the first player token goes to the chosen player', gs2.turnOrder[0] === 'overmind' && gs2.phase === 'round1');
  }

  // 96. Hero cards: the hero is placed with a hero token in a friendly area, plus its one-time
  // extras (The Norad II deck search, Sarah Kerrigan's free technology).
  const HEROES: [FactionId, string, FactionId[]][] = [
    ['aldaris', 'leadership-aldaris-fenix', ['aldaris', 'raynor']],
    ['tassadar', 'leadership-tassadar-gantrithor', ['tassadar', 'raynor']],
    ['tassadar', 'leadership-tassadar-zeratul', ['tassadar', 'raynor']],
    ['overmind', 'leadership-overmind-torrasque', ['overmind', 'raynor']],
    ['mengsk', 'leadership-mengsk-the-norad-ii', ['mengsk', 'raynor']],
    ['raynor', 'leadership-raynor-jim-raynor', ['raynor', 'overmind']],
    ['kerrigan', 'leadership-kerrigan-sarah-kerrigan', ['kerrigan', 'raynor']],
  ];
  HEROES.forEach(([seat, id, seatsH], i) => {
    const card = LC(id);
    let g = newGame('base+bw', seatsH, 9960 + i);
    roomy(g, seat);
    stageUp(g, 2, [seat]);
    // Empty hand: isolates the deck search from the Regroup hand-limit discard.
    if (card.effect === 'the-norad-ii') { const f0 = g.factions[seat]!; f0.combatDeck.push(...f0.hand); f0.hand = []; }
    const before = clone(g.factions[seat]!);
    g = runRegroup(g, { leadershipCard: pickCards({ [seat]: [id] }) });
    const f = g.factions[seat]!;
    check(`Hero "${card.name}": a ${card.heroUnitType} with a hero token is placed in a friendly area`,
      heroesOf(g, seat, card.heroUnitType!).length === 1 && f.leadership!.inPlay.includes(id) && f.leadership!.chosenStage === 2);
    if (card.effect === 'the-norad-ii') {
      check('The Norad II: one Combat card searched from the deck into the hand', f.hand.length >= before.hand.length + 1 && f.combatDeck.length === before.combatDeck.length - 1);
    }
    if (card.effect === 'sarah-kerrigan') {
      const psc = (ids: string[]) => ids.some((x) => TECHNOLOGY_CARDS_BY_ID.get(techIdOfCopy(x) ?? x)?.name === 'Psionic Storm and Cloaking');
      check('Sarah Kerrigan: "Psionic Storm and Cloaking" is in the Technology deck before', psc(before.technologyDeck));
      check('Sarah Kerrigan: researched for free — moved out of the Technology deck into the Combat deck (FAQ)',
        !psc(f.technologyDeck) && psc(f.combatDeck) && f.resourceTokens.minerals === before.resourceTokens.minerals);
    }
  });
  {
    // Fenix may be placed on the "Conclave Fleet" card.
    let g = newGame('base+bw', ['aldaris', 'raynor'], 9970, undefined, undefined, { leadershipCard: { aldaris: () => 'leadership-aldaris-conclave-fleet' } });
    stageUp(g, 2, ['aldaris']);
    g = runRegroup(g, { leadershipCard: pickCards({ aldaris: ['leadership-aldaris-fenix'] }), option: optionHook({ aldaris: { 'leadership-hero-area': 'card:leadership-aldaris-conclave-fleet' } }) });
    check('Fenix: may be placed on the "Conclave Fleet" card', (g.factions.aldaris!.leadership!.cardUnits?.['leadership-aldaris-conclave-fleet'] ?? []).some((o) => o.isHero && o.unitType === 'dragoon'));
  }
  {
    // No free figure: the player may destroy a friendly unit of the hero's type to gain it.
    let g = newGame('base+bw', ['raynor', 'overmind'], 9971);
    roomy(g, 'raynor');
    const home = areasAll(g).find((a) => a.base === 'raynor')!;
    const limit = CATALOG.units.vulture!.figureLimit;
    for (const o of unitsOn(g, 'raynor').filter((o) => o.unitType === 'vulture')) void o;
    while (unitsOn(g, 'raynor').filter((o) => o.unitType === 'vulture').length < limit) home.occupants.push({ faction: 'raynor', unitType: 'vulture' });
    stageUp(g, 2, ['raynor']);
    g = runRegroup(g, { leadershipCard: pickCards({ raynor: ['leadership-raynor-jim-raynor'] }) });
    check('Hero with every figure built: a friendly unit of that type is destroyed to free the figure (p.10)',
      heroesOf(g, 'raynor', 'vulture').length === 1 && unitsOn(g, 'raynor').filter((o) => o.unitType === 'vulture').length === limit);
  }

  // Hero combat bonuses (custom fixture cards with exact numbers).
  const fx = (id: string, unitType: string, race: 'terran' | 'zerg' | 'protoss', attack: number, defense: number) =>
    ({ id, unitType, icons: [unitType], race, expansion: 'base', attack, defense, minorAttack: attack, minorDefense: defense, meta: { provenance: 'placeholder', source: 'test fixture' } }) as never;
  registerCombatCards([
    fx('zz-dragoon-1-5', 'dragoon', 'protoss', 1, 5), fx('zz-zergling-6-9', 'zergling', 'zerg', 6, 9),
    fx('zz-carrier-1-5', 'carrier', 'protoss', 1, 5), fx('zz-marine-5-9', 'marine', 'terran', 5, 9),
    fx('zz-dt-5-5', 'dark-templar', 'protoss', 5, 5), fx('zz-zealot-5-6', 'zealot', 'protoss', 5, 6),
    fx('zz-bc-1-5', 'battlecruiser', 'terran', 1, 5), fx('zz-vulture-5-9', 'vulture', 'terran', 5, 9),
    fx('zz-zealot-1-6', 'zealot', 'protoss', 1, 6),
  ]);
  function heroBattle(att: FactionId, attUnits: Occupant[], attCard: string, def: FactionId, defUnits: Occupant[], defCard: string, inPlay: string[], seed: number) {
    const g = newGame('base+bw', [att, def], seed);
    const planet = Object.values(g.planets)[0]!;
    const areaList = Object.values(planet.areas);
    for (const a of areaList) { a.occupants = []; a.base = undefined; a.strategic = false; a.installation = undefined; a.unitLimit = 20; a.limitType = 'any'; }
    const source = areaList[0]!; const target = areaList[1]!;
    source.occupants = attUnits.map((o) => ({ ...o })); target.occupants = defUnits.map((o) => ({ ...o })); target.base = def;
    for (const [seat, card] of [[att, attCard], [def, defCard]] as const) {
      const f = g.factions[seat]!; f.hand = []; f.combatDeck = [card, card, card, card, card, card]; f.combatDiscard = [];
    }
    g.factions[att]!.leadership = { chosenStage: 2, inPlay };
    let g2 = placeOrder(g, att, { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    g2 = runExecution(g2, { mobilize: { [att]: () => target.id } });
    const on = (seat: FactionId) => Object.values(g2.planets[planet.id]!.areas).flatMap((a) => a.occupants).filter((o) => o.faction === seat);
    return { att: on(att), def: on(def), g: g2 };
  }
  {
    const run = (withCard: boolean) => heroBattle('aldaris', [{ faction: 'aldaris', unitType: 'dragoon', isHero: true }], 'zz-dragoon-1-5',
      'overmind', [{ faction: 'overmind', unitType: 'zergling' }], 'zz-zergling-6-9', withCard ? ['leadership-aldaris-fenix'] : [], 9980);
    check('Fenix: without the card a 5-health front-line Dragoon dies to 6 attack (baseline)', run(false).att.length === 0);
    check('Fenix: +2 health as a front-line unit — survives the same skirmish', run(true).att.some((o) => o.isHero));
  }
  {
    const run = (withCard: boolean) => heroBattle('tassadar', [{ faction: 'tassadar', unitType: 'carrier', isHero: true }], 'zz-carrier-1-5',
      'raynor', [{ faction: 'raynor', unitType: 'marine' }], 'zz-marine-5-9', withCard ? ['leadership-tassadar-gantrithor'] : [], 9981);
    check('Gantrithor: baseline 5-health Carrier dies to 5 attack', run(false).att.length === 0);
    check('Gantrithor: +1 health as a front-line unit — survives', run(true).att.some((o) => o.isHero));
  }
  {
    const run = (withCard: boolean) => heroBattle('tassadar', [{ faction: 'tassadar', unitType: 'dark-templar', isHero: true }], 'zz-dt-5-5',
      'aldaris', [{ faction: 'aldaris', unitType: 'zealot' }, { faction: 'aldaris', unitType: 'zealot' }], 'zz-zealot-5-6', withCard ? ['leadership-tassadar-zeratul'] : [], 9982);
    const without = run(false); const withC = run(true);
    check('Zeratul: baseline — both defending Zealots survive (5 attack vs 6 health)', without.def.length === 2);
    check('Zeratul: "your opponent must destroy one of his ground units" at the start of the battle, then +1 attack kills the other',
      withC.def.length === 0 && withC.g.log.some((l) => l.msg.startsWith('Zeratul:')));
  }
  {
    const run = (withCard: boolean) => heroBattle('mengsk', [{ faction: 'mengsk', unitType: 'battlecruiser', isHero: true }], 'zz-bc-1-5',
      'raynor', [{ faction: 'raynor', unitType: 'marine' }], 'zz-marine-5-9', withCard ? ['leadership-mengsk-the-norad-ii'] : [], 9983);
    check('The Norad II: baseline 5-health Battlecruiser dies to 5 attack', run(false).att.length === 0);
    check('The Norad II: +1 health as a front-line unit — survives', run(true).att.some((o) => o.isHero));
  }
  {
    const run = (withCard: boolean) => heroBattle('raynor', [{ faction: 'raynor', unitType: 'vulture', isHero: true }], 'zz-vulture-5-9',
      'tassadar', [{ faction: 'tassadar', unitType: 'zealot' }], 'zz-zealot-1-6', withCard ? ['leadership-raynor-jim-raynor'] : [], 9984);
    check('Jim Raynor: baseline 5 attack does not kill a 6-health Zealot', run(false).def.length === 1);
    check('Jim Raynor: present at the start of the battle — +1 attack in each skirmish kills it', run(true).def.length === 0);
  }
  {
    const real = (pred: (c: (typeof REAL_COMBAT_CARDS)[number]) => boolean) => REAL_COMBAT_CARDS.find(pred)!;
    const marineCard = real((c) => c.id === 'terran-combat-1-18');
    const kf = cardFace(marineCard, { unitType: 'infested-terran', isHero: true });
    check('Sarah Kerrigan: uses the major values of every Combat card (a Marine card)', kf.major && kf.attack === marineCard.attack && kf.health === marineCard.defense);
    check('a plain Infested Terran uses the minor values of the same card', !cardFace(marineCard, 'infested-terran').major);
    // High Templar icons only appear on Technology-card Combat cards; use a High-Templar-only face.
    const ht = { ...real((c) => !c.reinforcement), icons: ['high-templar'] };
    check('Fenix: able to use High Templar Combat cards', cardMatchesOccupant(ht, { unitType: 'dragoon', isHero: true }) && !cardMatchesOccupant(ht, { unitType: 'dragoon' }));
  }
  {
    // Torrasque: "At the end of each Regrouping Phase, if Torrasque is not in play, you may place
    // him in an area containing 1 of your bases or Overmind tokens."
    const g0 = newGame('base+bw', ['overmind', 'raynor'], 9985);
    roomy(g0, 'overmind');
    g0.factions.overmind!.leadership!.inPlay.push('leadership-overmind-torrasque');
    g0.factions.overmind!.leadership!.chosenStage = 3; g0.factions.raynor!.leadership!.chosenStage = 3;
    const g = runRegroup(g0);
    const hero = areasAll(g).find((a) => a.occupants.some((o) => o.isHero && o.unitType === 'ultralisk' && o.faction === 'overmind'));
    check('Torrasque: returns at the end of the Regrouping Phase to an area with a base / Overmind token',
      !!hero && (hero.base === 'overmind' || hero.installation?.kind === 'overmind'));
    const g2 = runRegroup(g0, { option: optionHook({ overmind: { 'leadership-hero-area': 'skip' } }) });
    check('Torrasque: the return is optional ("you may")', heroesOf(g2, 'overmind', 'ultralisk').length === 0);
  }

  // 97. Special Victory cards: each objective wins during a Stage III Regrouping Phase only with
  // that faction's Special Victory card; Predestined gates Aldaris's 20-point / End Draws Near rules.
  {
    function svBoard(seat: FactionId, withSv: boolean) {
      const other = seat === 'raynor' ? 'overmind' : 'raynor';
      const stage1 = LEADERSHIP_CARDS_BY_FACTION_STAGE.get(`${seat}:1`)!;
      const pick = withSv ? stage1.find((c) => c.trait === 'special-victory')! : stage1.find((c) => c.trait !== 'special-victory')!;
      const g = newGame('base+bw', [seat, other], 9990, undefined, undefined, { leadershipCard: { [seat]: () => pick.id } });
      for (const a of areasAll(g)) { a.base = undefined; a.occupants = []; a.installation = undefined; a.specialConquest = undefined; }
      const planets = Object.values(g.planets);
      if (seat === 'overmind') planets.slice(0, 3).forEach((p) => { Object.values(p.areas)[0]!.base = seat; });
      if (seat === 'raynor') areasAll(g).filter((a) => a.yields === 'minerals' || a.yields === 'gas').slice(0, 6).forEach((a) => { a.base = seat; });
      if (seat === 'kerrigan') areasAll(g).filter((a) => a.yields === 'conquest').slice(0, 3).forEach((a) => { a.base = seat; });
      if (seat === 'mengsk') planets.slice(0, 2).forEach((p) => Object.values(p.areas).forEach((a) => { a.base = seat; }));
      if (seat === 'tassadar') areasAll(g)[0]!.base = seat;
      g.eventDraw = [STAGE3_EVENT_ID, ...g.eventDraw];
      return checkSpecialVictory(g);
    }
    for (const [seat, objective] of [['overmind', 'a base on 3 different planets'], ['raynor', '6 mineral/gas areas'], ['kerrigan', '3 conquest-point areas'],
      ['mengsk', 'every area on 2 planets'], ['tassadar', 'more areas than each opponent']] as [FactionId, string][]) {
      const w = svBoard(seat, true); const wo = svBoard(seat, false);
      check(`Special Victory (${seat}: ${objective}) wins with the Special Victory card`, w.over && w.kind === 'special' && w.winner === seat);
      check(`Special Victory (${seat}) cannot be won without the Special Victory card`, !(wo.over && wo.winner === seat));
    }
    // Tactical Mastery's special conquest point tokens make an area "provide conquest points".
    function npr(withToken: boolean) {
      const g = newGame('base+bw', ['kerrigan', 'raynor'], 9991, undefined, undefined, { leadershipCard: { kerrigan: () => 'leadership-kerrigan-a-new-power-rising' } });
      for (const a of areasAll(g)) { a.base = undefined; a.occupants = []; a.installation = undefined; a.specialConquest = undefined; }
      const conquestAreas = areasAll(g).filter((a) => a.yields === 'conquest');
      conquestAreas.slice(0, 2).forEach((a) => { a.base = 'kerrigan'; });
      conquestAreas.slice(2).forEach((a) => { a.base = 'raynor'; });
      const plain = areasAll(g).find((a) => a.yields !== 'conquest')!;
      plain.base = 'kerrigan';
      if (withToken) plain.specialConquest = 1;
      g.eventDraw = [STAGE3_EVENT_ID, ...g.eventDraw];
      return { r: checkSpecialVictory(g), enough: conquestAreas.length >= 3 };
    }
    const tok = npr(true); const noTok = npr(false);
    check('A New Power Rising: an area holding a Tactical Mastery token counts as an area that provides conquest points',
      tok.enough && tok.r.over && tok.r.winner === 'kerrigan');
    check('A New Power Rising: without the token, 2 conquest areas + a plain area do not win', !(noTok.r.over && noTok.r.winner === 'kerrigan'));
    // Predestined.
    const withP = newGame('base+bw', ['aldaris', 'raynor'], 9992, undefined, undefined, { leadershipCard: { aldaris: () => 'leadership-aldaris-predestined' } });
    const withoutP = newGame('base+bw', ['aldaris', 'raynor'], 9992, undefined, undefined, { leadershipCard: { aldaris: () => 'leadership-aldaris-riches-of-aiur' } });
    check('Predestined: opponents need 20 conquest points', normalThreshold(withP, 'raynor') === 20);
    check('without Predestined (BW): opponents need the standard 15', normalThreshold(withoutP, 'raynor') === 15);
    withP.endDrawsNear = 2; withoutP.endDrawsNear = 2; withoutP.factions.raynor!.conquest = 9;
    check('Predestined: 2 "The End Draws Near" played — Aldaris wins', (checkEndgameVictory(withP) as { winner?: unknown }).winner === 'aldaris');
    check('without Predestined the End-game Victory goes to the most conquest points', (checkEndgameVictory(withoutP) as { winner?: unknown }).winner === 'raynor');
  }

  // 98. Choice points of Stage II/III one-time effects.
  {
    // Psi-Disruptor: planet choice; opposing units retreat along their own transports, else die.
    function psi(withTransport: boolean) {
      const g = newGame('base+bw', ['raynor', 'overmind'], 9993);
      const planets = Object.values(g.planets);
      const target = planets.find((p) => !Object.values(p.areas).some((a) => a.base))!;
      const decoy = planets.find((p) => p !== target && !Object.values(p.areas).some((a) => a.base))!;
      for (const p of [target, decoy]) for (const a of Object.values(p.areas)) { a.occupants = []; a.unitLimit = 20; a.limitType = 'any'; }
      const [ta, tb] = Object.values(target.areas);
      ta!.occupants.push({ faction: 'raynor', unitType: 'marine' });
      tb!.occupants.push({ faction: 'overmind', unitType: 'zergling' }, { faction: 'overmind', unitType: 'hydralisk' });
      const [da, db] = Object.values(decoy.areas);
      da!.occupants.push({ faction: 'raynor', unitType: 'marine' });
      db!.occupants.push({ faction: 'overmind', unitType: 'zergling' }, { faction: 'overmind', unitType: 'zergling' }, { faction: 'overmind', unitType: 'zergling' });
      for (const r of g.routes) r.transports = r.transports.filter((t) => t !== 'overmind');
      const exit = g.routes.find((r) => (r.a === target.id || r.b === target.id) && r.a !== decoy.id && r.b !== decoy.id)!;
      if (withTransport) exit.transports.push('overmind');
      const dest = exit.a === target.id ? exit.b : exit.a;
      for (const a of Object.values(g.planets[dest]!.areas)) { a.unitLimit = 20; a.limitType = 'any'; }
      g.factions.raynor!.leadership!.chosenStage = 2; g.factions.overmind!.leadership!.chosenStage = 3;
      g.eventDraw = [STAGE3_EVENT_ID, ...g.eventDraw];
      const before = unitsOn(g, 'overmind').length;
      const out = runRegroup(g, { leadershipCard: pickCards({ raynor: ['leadership-raynor-psi-disruptor'] }), option: optionHook({ raynor: { 'psi-disruptor-planet': target.id } }) });
      const onTarget = Object.values(out.planets[target.id]!.areas).flatMap((a) => a.occupants).filter((o) => o.faction === 'overmind').length;
      const onDecoy = Object.values(out.planets[decoy.id]!.areas).flatMap((a) => a.occupants).filter((o) => o.faction === 'overmind').length;
      const onDest = Object.values(out.planets[dest]!.areas).flatMap((a) => a.occupants).filter((o) => o.faction === 'overmind').length;
      return { onTarget, onDecoy, onDest, lost: before - unitsOn(out, 'overmind').length };
    }
    const a = psi(true); const b = psi(false);
    check('Psi-Disruptor: the chosen planet (not the default heaviest one) is cleared of opposing units', a.onTarget === 0 && a.onDecoy === 3);
    check('Psi-Disruptor: units retreat to an adjacent planet linked by their transport', a.onDest >= 2 && a.lost === 0);
    check('Psi-Disruptor: units unable to retreat are destroyed', b.onTarget === 0 && b.lost === 2);
  }
  {
    // Ultimate Sacrifice: destroy one friendly unit, then every unit in a chosen area of that planet.
    const g = newGame('base+bw', ['tassadar', 'raynor'], 9994);
    const planet = Object.values(g.planets).find((p) => Object.keys(p.areas).length >= 3 && !Object.values(p.areas).some((a) => a.base))!;
    const [x, y, z] = Object.values(planet.areas);
    for (const a of [x, y, z]) { a!.occupants = []; a!.unitLimit = 20; a!.limitType = 'any'; }
    x!.occupants.push({ faction: 'tassadar', unitType: 'zealot' });
    y!.occupants.push({ faction: 'raynor', unitType: 'marine' }, { faction: 'raynor', unitType: 'marine' });
    z!.occupants.push({ faction: 'raynor', unitType: 'marine' }, { faction: 'raynor', unitType: 'firebat' }, { faction: 'raynor', unitType: 'marine' });
    stageUp(g, 3, ['tassadar'], 2);
    const out = runRegroup(g, {
      leadershipCard: pickCards({ tassadar: ['leadership-tassadar-ultimate-sacrifice'] }),
      option: optionHook({ tassadar: { 'ultimate-sacrifice-unit': `${x!.id}:0`, 'ultimate-sacrifice-area': y!.id } }),
    });
    const at = (id: string) => out.planets[planet.id]!.areas[id]!.occupants;
    check('Ultimate Sacrifice: the chosen friendly unit is destroyed', !at(x!.id).some((o) => o.faction === 'tassadar'));
    check('Ultimate Sacrifice: every unit in the chosen area (not the default biggest one) is destroyed', at(y!.id).length === 0 && at(z!.id).length === 3);
  }
  {
    // Gantrithor's death trigger fires when he is the Ultimate Sacrifice.
    const g = newGame('base+bw', ['tassadar', 'raynor'], 9995);
    const planet = Object.values(g.planets).find((p) => Object.keys(p.areas).length >= 3 && !Object.values(p.areas).some((a) => a.base))!;
    const [x, y, z] = Object.values(planet.areas);
    for (const a of [x, y, z]) { a!.occupants = []; a!.unitLimit = 20; a!.limitType = 'any'; }
    x!.occupants.push({ faction: 'tassadar', unitType: 'carrier', isHero: true });
    y!.occupants.push({ faction: 'raynor', unitType: 'marine' });
    z!.occupants.push({ faction: 'raynor', unitType: 'battlecruiser' });
    g.factions.tassadar!.leadership!.inPlay.push('leadership-tassadar-gantrithor');
    stageUp(g, 3, ['tassadar'], 2);
    const out = runRegroup(g, {
      leadershipCard: pickCards({ tassadar: ['leadership-tassadar-ultimate-sacrifice'] }),
      option: optionHook({ tassadar: { 'ultimate-sacrifice-unit': `${x!.id}:0`, 'gantrithor': `unit:${z!.id}:0`, 'ultimate-sacrifice-area': y!.id } }),
    });
    check('Gantrithor: "When this hero is destroyed, you may destroy 1 enemy unit ... on the same planet"',
      out.planets[planet.id]!.areas[z!.id]!.occupants.length === 0 && out.planets[planet.id]!.areas[y!.id]!.occupants.length === 0);
  }
  {
    // Return to Aiur: up to 8 transports (7 tokens per faction), immune next round.
    const g = newGame('base+bw', ['tassadar', 'overmind'], 9996);
    for (const r of g.routes) r.transports = r.transports.filter((t) => t !== 'tassadar');
    // A transport on a route of the base planet survives Regrouping step 1.
    const homeId = Object.values(g.planets).find((p) => Object.values(p.areas).some((a) => a.base === 'tassadar'))!.id;
    const idxA = g.routes.findIndex((r) => r.a === homeId || r.b === homeId);
    g.routes[idxA]!.transports.push('tassadar');
    stageUp(g, 3, ['tassadar'], 2);
    const out = runRegroup(g, {
      leadershipCard: pickCards({ tassadar: ['leadership-tassadar-return-to-aiur'] }),
      option: optionHook({ tassadar: { 'return-to-aiur-destroy': (o) => o.find((x) => x.id === String(idxA))?.id ?? 'done' } }),
    });
    const mine = out.routes.filter((r) => r.transports.includes('tassadar')).length;
    check('Return to Aiur: transports placed up to the 7 transport tokens of the faction (after voluntarily destroying one)',
      mine === Math.min(7, g.routes.length) && out.log.some((l) => l.msg.includes('voluntarily destroys')));
    check('Return to Aiur: transports are immune during the next round', out.factions.tassadar!.leadership!.transportImmuneRound === out.round);
    // The Swarm Flies cannot destroy them that round, but destroys other enemy transports.
    const g2 = clone(out);
    const raynorRoute = g2.routes.find((r) => !r.transports.includes('tassadar'));
    g2.factions.overmind!.leadership!.chosenStage = 2; g2.factions.tassadar!.leadership!.chosenStage = 3;
    g2.eventDraw = [STAGE3_EVENT_ID, ...g2.eventDraw.filter((id) => id !== STAGE3_EVENT_ID)];
    void raynorRoute;
    const out2 = runRegroup(g2, { leadershipCard: pickCards({ overmind: ['leadership-overmind-the-swarm-flies'] }) });
    check('The Swarm Flies: cannot destroy Return to Aiur transports during the immunity round',
      out2.routes.filter((r) => r.transports.includes('tassadar')).length === mine);
  }
  {
    // The Swarm Flies: up to 1 enemy transport per route, each a "may".
    const g = newGame('base+bw', ['overmind', 'raynor'], 9997);
    for (const r of g.routes) r.transports = ['raynor'];
    stageUp(g, 3, ['overmind'], 2);
    const spare = g.routes[1]!.id;
    let n = 0;
    const out = runRegroup(g, {
      leadershipCard: pickCards({ overmind: ['leadership-overmind-the-swarm-flies'] }),
      option: optionHook({ overmind: { 'swarm-flies': (o) => (n++ === 1 ? 'skip' : o[0]!.id) } }),
    });
    check('The Swarm Flies: destroys 1 enemy transport on each route the player chooses', out.routes.filter((r) => r.transports.includes('raynor')).length === 1
      && out.routes.find((r) => r.id === spare)!.transports.includes('raynor'));
  }
  {
    // Khala Devotee: at the end of the Planning Phase the bottom order of a chosen stack goes on top.
    function khala(answer: string | undefined) {
      let g = newGame('base+bw', ['raynor', 'aldaris'], 9998);
      g.factions.aldaris!.leadership!.inPlay.push('leadership-aldaris-khala-devotee');
      const planet = Object.values(g.planets).find((p) => factionHasPresence(g, 'raynor', p.id) && !Object.values(p.areas).some((a) => a.base === 'aldaris'))!;
      planet.orderStack = [{ faction: 'raynor', kind: 'research', special: false }, { faction: 'aldaris', kind: 'research', special: false }];
      g.phase = 'planning';
      g = runExecution(g, { option: optionHook({ aldaris: { 'khala-devotee': answer ?? 'skip' } }) as never });
      const firstResolve = g.log.findIndex((l) => l.msg.includes('Khala Devotee'));
      return { moved: firstResolve >= 0, log: g.log };
    }
    const planetOf = (g0: GameState) => Object.values(g0.planets).find((p) => factionHasPresence(g0, 'raynor', p.id) && !Object.values(p.areas).some((a) => a.base === 'aldaris'))!.id;
    const pid = planetOf(newGame('base+bw', ['raynor', 'aldaris'], 9998));
    check('Khala Devotee: the chosen stack\'s bottom order (Aldaris) is moved to the top', khala(pid).moved);
    check('Khala Devotee: optional ("you may") — skipping leaves the stacks alone', !khala(undefined).moved);
  }
  {
    // Tactical Mastery: 2 special conquest point tokens in areas of the player's choice, worth 1 CP each.
    function tm(own: boolean) {
      const g = newGame('base+bw', ['mengsk', 'raynor'], 9999);
      const empty = areasAll(g).filter((a) => a.yields !== 'conquest' && !a.base && a.occupants.length === 0 && !a.installation);
      // Two areas the Terran controls (a Marine in each) vs two empty areas.
      empty.slice(0, 2).forEach((a) => { a.occupants.push({ faction: 'mengsk', unitType: 'marine' }); });
      const targets = own ? empty.slice(0, 2) : empty.slice(2, 4);
      let k = 0;
      stageUp(g, 2, ['mengsk']);
      const before = g.factions.mengsk!.conquest;
      const out = runRegroup(g, {
        leadershipCard: pickCards({ mengsk: ['leadership-mengsk-tactical-mastery'] }),
        option: optionHook({ mengsk: { 'tactical-mastery-area': () => targets[k++]!.id } }),
      });
      return { gained: out.factions.mengsk!.conquest - before, tokens: targets.every((t) => areasAll(out).find((a) => a.id === t.id)!.specialConquest === 1), n: targets.length };
    }
    const own = tm(true); const far = tm(false);
    check('Tactical Mastery: the 2 tokens go to the chosen areas', own.n === 2 && own.tokens && far.tokens);
    check('Tactical Mastery: each controlled token area provides 1 extra conquest point', own.gained === far.gained + 2);
  }
  {
    // Subtle Planning: discard to choose after all other players have revealed.
    function sp(discard: boolean) {
      const g = newGame('base+bw', ['raynor', 'overmind', 'tassadar'], 10000);
      g.factions.raynor!.eventCardsInPlay.push('event-subtle-planning');
      g.eventDraw = [STAGE2_EVENT_ID, ...g.eventDraw];
      const seen: string[] = [];
      const out = runRegroup(g, {
        leadershipCard: { raynor: (_st, c) => { seen.push(`raynor@${g.factions.overmind ? 'x' : ''}`); return c[0]!.id; } },
        option: optionHook({ raynor: { 'subtle-planning': discard ? 'discard' : 'keep' } }),
      });
      const msgs = out.log.map((l) => `${l.seat ?? ''}|${l.msg}`);
      const raynorReveal = msgs.findIndex((m) => m.startsWith('raynor|') && m.includes('reveals Leadership card'));
      const othersReveal = msgs.map((m, i) => (m.includes('reveals Leadership card') && !m.startsWith('raynor|') ? i : -1)).filter((i) => i >= 0);
      return { late: othersReveal.every((i) => i < raynorReveal), kept: out.factions.raynor!.eventCardsInPlay.includes('event-subtle-planning'), stage: out.factions.raynor!.leadership!.chosenStage, msgs };
    }
    const d = sp(true); const k = sp(false);
    check('Subtle Planning: discarded — the holder reveals after every other player', d.late && !d.kept && d.stage === 2);
    check('Subtle Planning: kept — stays in play, normal simultaneous choice', k.kept && k.stage === 2);
  }
  {
    // Inspiring Leadership: select and execute one unused Stage II card.
    const g = newGame('base+bw', ['raynor', 'overmind'], 10001);
    const L0 = g.factions.raynor!.leadership!;
    L0.chosenStage = 3; L0.chosen = [...(L0.chosen ?? []), 'leadership-raynor-jim-raynor', 'leadership-raynor-to-the-bitter-end'];
    g.factions.overmind!.leadership!.chosenStage = 3;
    g.factions.raynor!.eventCardsHeld = ['event-inspiring-leadership'];
    let offered: string[] = [];
    const out = runRegroup(g, { option: optionHook({ raynor: { 'inspiring-leadership': (o) => { offered = o.map((x) => x.id); return 'leadership-raynor-make-do-with-little'; } } }) });
    check('Inspiring Leadership: only unused Stage II cards are offered', offered.length === 1 && offered[0] === 'leadership-raynor-make-do-with-little');
    check('Inspiring Leadership: the selected Stage II card is executed (now in play)', out.factions.raynor!.leadership!.inPlay.includes('leadership-raynor-make-do-with-little'));
  }
  {
    // Cerebrate Doggath: token placed; 1 free order at the start of each Planning Phase.
    let g = newGame('base+bw', ['overmind', 'raynor'], 10002);
    stageUp(g, 2, ['overmind']);
    g = runRegroup(g, { leadershipCard: pickCards({ overmind: ['leadership-overmind-cerebrate-doggath'] }) });
    check('Cerebrate Doggath: the Cerebrate token is placed in a friendly area', areasAll(g).some((a) => a.installation?.faction === 'overmind' && a.installation.kind === 'cerebrate'));
    g.phase = 'planning';
    check('Cerebrate Doggath: the free order is placed first, before the normal turn order', nextPlanningSeat(g) === 'overmind'
      && legalPlanningActions(g, 'overmind').some((a) => a.type === 'skip'));
    let placed = 0;
    for (let i = 0; i < 12; i++) {
      const seat = nextPlanningSeat(g); if (!seat) break;
      const legal = legalPlanningActions(g, seat).filter((a) => a.kind !== 'defend' && a.type !== 'skip');
      if (legal.length === 0) { g = placeOrder(g, seat, legalPlanningActions(g, seat).find((a) => a.type === 'skip')!); continue; }
      g = placeOrder(g, seat, legal[0]!);
      if (seat === 'overmind') placed++;
    }
    check('Cerebrate Doggath: 5 orders — the free one does not count towards the limit of 4', placed === 5);
    const noTok = clone(g); void noTok;
  }
  {
    // The Will of the Conclave: 2 orders per turn during the next Planning Phase, max 8.
    function will(active: boolean) {
      let g = newGame('base+bw', ['aldaris', 'raynor'], 10003);
      if (active) g.factions.aldaris!.leadership!.willOfConclaveRound = g.round;
      let placed = 0; let consecutive = 0; let last: FactionId | undefined;
      for (let i = 0; i < 30; i++) {
        const seat = nextPlanningSeat(g); if (!seat) break;
        const legal = legalPlanningActions(g, seat).filter((a) => a.kind !== 'defend' && a.type !== 'skip');
        if (legal.length === 0) break;
        g = placeOrder(g, seat, legal[0]!);
        if (seat === 'aldaris') { placed++; consecutive = last === 'aldaris' ? consecutive + 1 : 1; }
        last = seat;
      }
      return { placed, consecutive };
    }
    check('baseline: 4 orders', will(false).placed === 4);
    const w = will(true);
    check('The Will of the Conclave: 2 orders each time you would normally place 1 (8 total)', w.placed === 8);
    const g = newGame('base+bw', ['aldaris', 'raynor'], 10003);
    g.factions.aldaris!.leadership!.willOfConclaveRound = g.round;
    let g1 = g; for (let i = 0; i < 4; i++) { const seat = nextPlanningSeat(g1)!; if (seat === 'aldaris') break; g1 = placeOrder(g1, seat, legalPlanningActions(g1, seat).filter((a) => a.kind !== 'defend')[0]!); }
    g1 = placeOrder(g1, 'aldaris', legalPlanningActions(g1, 'aldaris').filter((a) => a.kind !== 'defend')[0]!);
    check('The Will of the Conclave: the second order of a turn is optional (skip offered)', nextPlanningSeat(g1) === 'aldaris' && legalPlanningActions(g1, 'aldaris').some((a) => a.type === 'skip'));
  }
  {
    // The Sons of Korhal: the Star order token, executed as a chosen order kind.
    let g = newGame('base+bw', ['mengsk', 'raynor'], 10004, undefined, undefined, { leadershipCard: { mengsk: () => 'leadership-mengsk-the-sons-of-korhal' } });
    const star = legalPlanningActions(g, 'mengsk').find((a) => a.star)!;
    check('The Sons of Korhal: the Star order token can be placed', !!star);
    g = placeOrder(g, 'mengsk', star);
    check('The Sons of Korhal: one Star order token per Planning Phase', !legalPlanningActions(g, 'mengsk').some((a) => a.star));
    const out = runExecution(g, { option: optionHook({ mengsk: { 'star-order-kind': 'research', 'star-order-special': 'no' } }) as never });
    check('The Sons of Korhal: the Star order is executed as the chosen order (Research)', out.log.some((l) => l.msg.includes('Star order executed as a research order')));
  }
  {
    // Terran Civilization / Deathblow: next Action Phase, orders may execute as special Build / Mobilize.
    let g = newGame('base+bw', ['mengsk', 'raynor'], 10005);
    stageUp(g, 3, ['mengsk'], 2);
    g = runRegroup(g, { leadershipCard: pickCards({ mengsk: ['leadership-mengsk-terran-civilization'] }) });
    const f = g.factions.mengsk!;
    check('Terran Civilization: free level 3 Barracks, Factory and Starport', ['barracks', 'factory', 'starport'].every((t) => f.sheet.buildings.includes(`terran-${t}-3`)));
    check('Terran Civilization: active during the next Action Phase', f.leadership!.terranCivilizationRound === g.round);
    const home = basePlanetIds(g, 'mengsk')[0]!;
    g.phase = 'planning';
    g = placeOrder(g, 'mengsk', { type: 'placeOrder', planet: home, kind: 'research', special: false });
    const out = runExecution(g, { option: optionHook({ mengsk: { 'terran-civilization': 'yes' } }) as never });
    check('Terran Civilization: a revealed Research order executes as a special Build order', out.log.some((l) => l.msg.includes('Terran Civilization: order executed as a special build')));
    let g2 = newGame('base+bw', ['kerrigan', 'raynor'], 10006);
    stageUp(g2, 3, ['kerrigan'], 2);
    g2 = runRegroup(g2, { leadershipCard: pickCards({ kerrigan: ['leadership-kerrigan-deathblow'] }) });
    check('Deathblow: active during the next Action Phase', g2.factions.kerrigan!.leadership!.deathblowRound === g2.round);
    g2.phase = 'planning';
    g2 = placeOrder(g2, 'kerrigan', { type: 'placeOrder', planet: basePlanetIds(g2, 'kerrigan')[0]!, kind: 'build', special: false });
    const out2 = runExecution(g2, { option: optionHook({ kerrigan: { deathblow: 'yes' } }) as never });
    check('Deathblow: a revealed order executes as a special Mobilize order', out2.log.some((l) => l.msg.includes('Deathblow: order executed as a special mobilize')));
  }
  {
    // Make Do with Little: R&D / Supply modules count double.
    const g = newGame('base+bw', ['raynor', 'overmind'], 10007);
    g.factions.raynor!.sheet.modules = ['terran-rnd'];
    for (const a of areasAll(g)) a.strategic = false;
    const base = specialCapacityFor(g, 'raynor');
    g.factions.raynor!.leadership!.inPlay.push('leadership-raynor-make-do-with-little');
    check('Make Do with Little: each R&D module is treated as 2 modules', specialCapacityFor(g, 'raynor') === base * 2 && base === 1);
  }
  {
    // Destiny: this Regrouping Phase's Special and Normal Victory checks are skipped.
    function destiny(pick: string) {
      const g = newGame('base+bw', ['aldaris', 'raynor'], 10008);
      stageUp(g, 3, ['aldaris'], 2);
      g.factions.raynor!.conquest = 30;
      return runRegroup(g, { leadershipCard: pickCards({ aldaris: [pick] }) });
    }
    check('baseline: a player at 30 conquest points wins in the Normal Victory check', !!destiny('leadership-aldaris-the-will-of-the-conclave').winner);
    check('Destiny: the Normal Victory check of this Regrouping Phase is skipped', !destiny('leadership-aldaris-destiny').winner);
  }
  {
    // The Overmind: +1 CP at the start of each Regrouping Phase while the token is in play.
    const g = newGame('base+bw', ['overmind', 'raynor'], 10009, undefined, undefined, { leadershipCard: { overmind: () => 'leadership-overmind-the-overmind' } });
    const noTok = clone(g);
    for (const a of areasAll(noTok)) if (a.installation?.kind === 'overmind') a.installation = undefined;
    check('The Overmind: +1 conquest point while the Overmind token is in play',
      runRegroup(g).factions.overmind!.conquest === runRegroup(noTok).factions.overmind!.conquest + 1);
    // Storage Facilities: 1 token per Worker Pool worker (max 3) at the start of each Regrouping Phase.
    const s0 = newGame('base+bw', ['raynor', 'overmind'], 10010, undefined, undefined, { leadershipCard: { raynor: () => 'leadership-raynor-storage-facilities' } });
    s0.factions.raynor!.resourceTokens = { minerals: 0, gas: 0 };
    const pool = s0.factions.raynor!.workerPool;
    const s1 = runRegroup(s0, { option: optionHook({ raynor: { 'storage-facilities-token': 'gas' } }) });
    check(`Storage Facilities: ${Math.min(3, pool)} resource token(s) of your choice at the start of the Regrouping Phase`, s1.factions.raynor!.resourceTokens.gas >= Math.min(3, pool));
  }
  {
    // Riches of Aiur: undeplete up to 2 partially depleted Resource cards at the end of the Regrouping Phase.
    const g = newGame('base+bw', ['aldaris', 'raynor'], 10011, undefined, undefined, { leadershipCard: { aldaris: () => 'leadership-aldaris-riches-of-aiur' } });
    const cards = Object.values(g.factions.aldaris!.resourceCards);
    for (const c of cards) c.depletion = 'partial';
    const out = runRegroup(g);
    const partial = Object.values(out.factions.aldaris!.resourceCards).filter((c) => c.depletion === 'partial').length;
    check('Riches of Aiur: up to 2 partially depleted Resource cards are undepleted', partial === Math.max(0, cards.length - 2) && cards.length >= 1);
  }
  {
    // Warp Gate: at the end of each Regrouping Phase, move units from its area to any friendly or empty area.
    const g = newGame('base+bw', ['tassadar', 'raynor'], 10012, undefined, undefined, { leadershipCard: { tassadar: () => 'leadership-tassadar-warp-gate' } });
    const gate = areasAll(g).find((a) => a.installation?.kind === 'warp-gate')!;
    gate.occupants = [{ faction: 'tassadar', unitType: 'zealot' }, { faction: 'tassadar', unitType: 'zealot' }];
    const far = areasAll(g).find((a) => !a.base && a.occupants.length === 0 && a.unitLimit >= 2 && a.limitType !== 'flying')!;
    const out = runRegroup(g, { option: optionHook({ tassadar: { 'warp-gate-move': far.id } }) });
    check('Warp Gate: units move from the Warp Gate area to the chosen empty area on any planet',
      areasAll(out).find((a) => a.id === far.id)!.occupants.filter((o) => o.faction === 'tassadar').length === 2);
    check('Warp Gate: optional — the default leaves them', areasAll(runRegroup(g)).find((a) => a.id === gate.id)!.occupants.length === 2);
  }
  {
    // Conclave Fleet: built units may go on the card; on a Mobilize reveal they may move to a friendly base area.
    const g = newGame('base+bw', ['aldaris', 'raynor'], 10013, undefined, undefined, { leadershipCard: { aldaris: () => 'leadership-aldaris-conclave-fleet' } });
    g.factions.aldaris!.leadership!.cardUnits = { 'leadership-aldaris-conclave-fleet': [{ faction: 'aldaris', unitType: 'zealot' }] };
    const baseArea = areasAll(g).find((a) => a.base === 'aldaris')!; baseArea.unitLimit = 20;
    const pid = basePlanetIds(g, 'aldaris')[0]!;
    let g2 = placeOrder(g, 'raynor', legalPlanningActions(g, 'raynor').find((a) => a.kind === 'mobilize')!);
    const out = runExecution(g2, { option: optionHook({ aldaris: { 'conclave-fleet': `zealot|${baseArea.id}` } }) as never });
    void pid;
    check('Conclave Fleet: when any player\'s Mobilize order is revealed, units move from the card to a friendly base area',
      (out.factions.aldaris!.leadership!.cardUnits?.['leadership-aldaris-conclave-fleet'] ?? []).length === 0
      && areasAll(out).find((a) => a.id === baseArea.id)!.occupants.filter((o) => o.unitType === 'zealot' && o.faction === 'aldaris').length >= 1);
    g2 = clone(g);
    g2.phase = 'planning';
    g2.factions.aldaris!.workerPool = 20; g2.factions.aldaris!.resourceTokens = { minerals: 20, gas: 20 };
    for (const c of Object.values(g2.factions.aldaris!.resourceCards)) c.capacity = 9;
    g2 = placeOrder(g2, 'aldaris', { type: 'placeOrder', planet: pid, kind: 'build', special: false });
    void g2;
  }
  {
    // To the Bitter End / Hasten the End / Teeming Spawn / Scorched Earth Policy / Subtle Influence.
    let g = newGame('base+bw', ['raynor', 'overmind', 'tassadar'], 10014);
    g.factions.overmind!.conquest = 5; g.factions.tassadar!.conquest = 1;
    stageUp(g, 3, ['raynor'], 2);
    const before = { o: g.factions.overmind!.conquest, t: g.factions.tassadar!.conquest };
    const bitter = runRegroup(g, { leadershipCard: pickCards({ raynor: ['leadership-raynor-to-the-bitter-end'] }) });
    const ref = runRegroup(g, { leadershipCard: pickCards({ raynor: ['leadership-raynor-psi-disruptor'] }), option: optionHook({ raynor: { 'psi-disruptor-planet': basePlanetIds(g, 'raynor')[0]! } }) });
    check('To the Bitter End: each opponent loses 2 conquest points (not below 0)',
      bitter.factions.overmind!.conquest === ref.factions.overmind!.conquest - Math.min(2, before.o)
      && bitter.factions.tassadar!.conquest === ref.factions.tassadar!.conquest - Math.min(2, before.t) && before.t === 1);

    const h = newGame('base+bw', ['kerrigan', 'raynor'], 10015);
    stageUp(h, 2, ['kerrigan']);
    const held = h.factions.kerrigan!.eventCardsHeld.length;
    const hOut = runRegroup(h, { leadershipCard: pickCards({ kerrigan: ['leadership-kerrigan-hasten-the-end'] }) });
    check('Hasten the End: draws the top 4 Event cards', hOut.log.some((l) => l.msg === 'Hasten the End: draws 4 Event card(s)') && held >= 0);

    const t = newGame('base+bw', ['overmind', 'raynor'], 10016);
    for (const c of Object.values(t.factions.overmind!.resourceCards)) c.workers = 1;
    stageUp(t, 3, ['overmind'], 2);
    const tOut = runRegroup(t, { leadershipCard: pickCards({ overmind: ['leadership-overmind-teeming-spawn'] }) });
    check('Teeming Spawn: executes a Build order on a chosen planet', tOut.log.some((l) => l.msg.startsWith('Teeming Spawn: executes a Build order')));
    check('Teeming Spawn: then every worker returns to the Worker Pool',
      Object.values(tOut.factions.overmind!.resourceCards).every((c) => c.workers === 0) && tOut.factions.overmind!.permanentResources.every((c) => c.workers === 0));

    const se = newGame('base+bw', ['mengsk', 'raynor'], 10017);
    roomy(se, 'mengsk');
    stageUp(se, 3, ['mengsk'], 2);
    const bc0 = unitsOn(se, 'mengsk').filter((o) => o.unitType === 'battlecruiser' || o.unitType === 'siege-tank').length;
    let k = 0;
    const seOut = runRegroup(se, {
      leadershipCard: pickCards({ mengsk: ['leadership-mengsk-scorched-earth-policy'] }),
      option: optionHook({ mengsk: { 'scorched-earth-unit': () => (k++ === 0 ? 'battlecruiser' : 'siege-tank') } }),
    });
    const got = unitsOn(seOut, 'mengsk');
    check('Scorched Earth Policy: 2 free Battlecruisers or Siege Tanks of the player\'s choice',
      got.filter((o) => o.unitType === 'battlecruiser' || o.unitType === 'siege-tank').length === bc0 + 2
      && got.some((o) => o.unitType === 'battlecruiser') && got.some((o) => o.unitType === 'siege-tank'));
    check('Scorched Earth Policy: stays in play (Collateral Damage for front-line Battlecruisers)', seOut.factions.mengsk!.leadership!.inPlay.includes('leadership-mengsk-scorched-earth-policy'));

    const si = newGame('base+bw', ['kerrigan', 'raynor'], 10018);
    stageUp(si, 3, ['kerrigan'], 2);
    let siOut = runRegroup(si, { leadershipCard: pickCards({ kerrigan: ['leadership-kerrigan-subtle-influence'] }) });
    const pidSI = siOut.subtleInfluence?.planetId;
    check('Subtle Influence: a planet where Kerrigan has more units than each other player is chosen', !!pidSI && siOut.subtleInfluence!.round === siOut.round);
    if (pidSI) {
      siOut = placeOrder(siOut, 'raynor', { type: 'placeOrder', planet: pidSI, kind: 'research', special: false });
      check('Subtle Influence: opponents may not place more than 1 order token on that planet', !legalPlanningActions(siOut, 'raynor').some((a) => a.planet === pidSI && a.kind !== 'defend'));
    }
  }
}

// 99+. Closing the disclosed engine gaps (Defend sub-steps, Subtle Influence, Strategic Areas,
// tiebreakers, starting-unit areas, event/ability choice points, start-of-battle, cloaking
// withdrawal, Collateral Damage workers, Gantrithor, Mind Control, voluntary destruction).
{
  type Hook = (seat: FactionId, ctx: string, opts: { id: string; label: string }[]) => string | undefined;
  const optHook = (m: Partial<Record<FactionId, Record<string, string | ((opts: { id: string }[]) => string)>>>, seen?: string[]) => {
    const out: Partial<Record<FactionId, Hook>> = {};
    for (const seat of Object.keys(m) as FactionId[]) {
      out[seat] = (_s, ctx, opts) => { seen?.push(ctx); const v = m[seat]![ctx]; return typeof v === 'function' ? v(opts) : v; };
    }
    return out;
  };
  const areasOfG = (g: GameState) => Object.values(g.planets).flatMap((p) => Object.values(p.areas));
  const basePlanetOf = (g: GameState, seat: FactionId) => Object.values(g.planets).find((p) => Object.values(p.areas).some((a) => a.base === seat))!;
  const card = (unitType: string, best: 'attack' | 'defense' | 'lowDefense' | 'lowAttack') => COMBAT_CARDS.filter((c) => c.unitType === unitType && !c.reinforcement)
    .sort((x, y) => best === 'attack' ? y.attack - x.attack : best === 'defense' ? y.defense - x.defense : best === 'lowAttack' ? x.attack - y.attack : x.defense - y.defense)[0]!.id;
  // A battle on a planet with >= 3 areas, every area cleared (limit 5, any unit type).
  function arena(seed: number, att: FactionId, def: FactionId, mode: 'base' | 'base+bw' = 'base+bw', seats: FactionId[] = [att, def]) {
    const g = newGame(mode, seats, seed);
    const planet = Object.values(g.planets).find((p) => Object.keys(p.areas).length >= 3)!;
    const areas = Object.values(planet.areas);
    for (const a of areas) { a.occupants = []; a.base = undefined; a.strategic = false; a.installation = undefined; a.guard = undefined; a.unitLimit = 5; a.limitType = 'any'; }
    for (const seat of seats) { const f = g.factions[seat]!; f.hand = []; f.combatDiscard = []; f.eventCardsInPlay = []; }
    return { g, planet, source: areas[0]!, target: areas[1]!, spare: areas[2]! };
  }
  const mobilizeInto = (g: GameState, att: FactionId, planetId: string, targetId: string, extra: Record<string, unknown> = {}) =>
    runExecution(placeOrder(g, att, { type: 'placeOrder', planet: planetId, kind: 'mobilize', special: false }), { mobilize: { [att]: () => targetId }, ...extra } as never);

  // 99. (A) Defend order (sc_bw_rules.pdf.txt p.29): the player chooses the friendly area, may
  // first move units into it "as if he were executing a Mobilize order", then places the guard.
  {
    const g = newGame('base+bw', ['raynor', 'overmind'], 9901);
    const planet = basePlanetOf(g, 'raynor');
    const areas = Object.values(planet.areas);
    for (const a of areas) { a.occupants = []; a.unitLimit = 5; a.limitType = 'any'; if (a.base !== 'raynor') a.base = undefined; }
    const baseArea = areas.find((a) => a.base === 'raynor')!;
    const other = areas.find((a) => a !== baseArea)!;
    baseArea.occupants = [{ faction: 'raynor', unitType: 'marine' }, { faction: 'raynor', unitType: 'marine' }];
    other.occupants = [{ faction: 'raynor', unitType: 'firebat' }];
    const action = legalPlanningActions(g, 'raynor').find((a) => a.kind === 'defend' && a.planet === planet.id)!;
    let session = beginPlaceOrder(g, 'raynor', action, undefined, ['raynor']);
    const contexts: string[] = []; let areaOffered = false;
    for (let i = 0; i < 20 && !session.done; i++) {
      const c = session.pendingChoice!;
      if (c.kind !== 'option') break;
      contexts.push(c.context);
      let ans = 'done';
      if (c.context === 'defend-area') { areaOffered = c.options.some((o) => o.id === other.id) && c.options.some((o) => o.id === baseArea.id); ans = other.id; }
      else if (c.context === 'defend-move' && contexts.filter((x) => x === 'defend-move').length === 1) ans = c.options.find((o) => o.id.startsWith(`${baseArea.id}|marine`))!.id;
      session = resumeExecution(session, ans);
    }
    const out = session.state!;
    const o2 = out.planets[planet.id]!.areas;
    check('Defend: the player chooses the friendly area for the order/guard token (choice offered)', areaOffered && contexts[0] === 'defend-area');
    check('Defend: units may first be moved into the chosen area (one Marine moved)', o2[other.id]!.occupants.filter((o) => o.faction === 'raynor').length === 2
      && o2[baseArea.id]!.occupants.length === 1);
    check('Defend: the guard token is placed in the chosen area', o2[other.id]!.guard === 'raynor' && o2[baseArea.id]!.guard !== 'raynor');
    check('Defend: the order is not placed in an order stack', countPlacedOrders(out, 'raynor') === countPlacedOrders(g, 'raynor'));
  }
  // 100. (A) Fortified Position ("Immediately execute a Defend order"): the area is a choice.
  {
    const g = newGame('base+bw', ['raynor', 'overmind'], 9902);
    g.factions.raynor!.eventCardsHeld = ['event-fortified-position'];
    let chosen = '';
    const seen: string[] = [];
    const out = runRegroup(g, { option: optHook({ raynor: { 'defend-area': (opts) => (chosen = opts[opts.length - 1]!.id) } }, seen) as never });
    check('Fortified Position: asks for the Defend area', seen.includes('defend-area'));
    check('Fortified Position: the guard token goes to the chosen area', areasOfG(out).find((a) => a.id === chosen)?.guard === 'raynor');
  }
  // 101. (K) Subtle Influence: a Defend order placed on the planet is that opponent's 1 order there.
  {
    const g = newGame('base+bw', ['raynor', 'kerrigan'], 9903);
    const pid = basePlanetOf(g, 'raynor').id;
    g.subtleInfluence = { seat: 'kerrigan', planetId: pid, round: g.round };
    check('Subtle Influence (baseline): an order may be placed on the planet', legalPlanningActions(g, 'raynor').some((a) => a.planet === pid));
    const g2 = placeOrder(g, 'raynor', legalPlanningActions(g, 'raynor').find((a) => a.kind === 'defend' && a.planet === pid)!);
    check('Subtle Influence: after a Defend order there, no further order token on that planet', !legalPlanningActions(g2, 'raynor').some((a) => a.planet === pid));
  }
  // 102. (B) Strategic Areas: "may treat all order tokens ... as if they were special" — a choice.
  {
    function strategic(answer: string | undefined) {
      const g = newGame('base+bw', ['raynor', 'overmind'], 9904);
      const planet = basePlanetOf(g, 'raynor');
      for (const a of areasOfG(g)) a.strategic = false;
      Object.values(planet.areas).find((a) => a.base === 'raynor')!.strategic = true;
      const g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'research', special: false });
      const seen: string[] = [];
      const out = runExecution(g2, { option: optHook({ raynor: answer ? { 'strategic-area': answer } : {} }, seen) } as never);
      return { seen, upgraded: out.log.some((l) => l.msg.includes('treated as a special order')), pool: out.factions.raynor!.orders.specialPool };
    }
    const yes = strategic(undefined); const no = strategic('standard');
    check('Strategic Areas: the owner is asked whether to treat a standard order as special', yes.seen.includes('strategic-area'));
    check('Strategic Areas: default treats it as special; the order never enters the special pool', yes.upgraded && yes.pool === 0);
    check('Strategic Areas: the owner may decline (executed as a standard order)', !no.upgraded && no.pool === 0);
  }
  // 103. (H) Tiebreakers (p.17): resources, then areas, then bases, then Worker Pool, else shared.
  {
    const g = newGame('base', ['raynor', 'overmind'], 9905);
    for (const a of areasOfG(g)) { a.occupants = []; a.base = undefined; }
    for (const id of ['raynor', 'overmind'] as FactionId[]) {
      const f = g.factions[id]!; f.resourceCards = {}; for (const c of f.permanentResources) c.capacity = 0; f.workerPool = 3;
    }
    check('Tiebreak: everything equal — the tied players share the victory', breakTies(g, [['raynor'], ['overmind']]).length === 2);
    g.factions.overmind!.workerPool = 4;
    check('Tiebreak: last criterion — most workers in the Worker Pool', breakTies(g, [['raynor'], ['overmind']]).flat().join() === 'overmind');
    g.factions.raynor!.permanentResources[0].capacity = 1;
    check('Tiebreak: first criterion — most total resources wins before Worker Pool', breakTies(g, [['raynor'], ['overmind']]).flat().join() === 'raynor');
    const v = newGame('base', ['raynor', 'overmind'], 9906);
    v.factions.raynor!.conquest = 15; v.factions.overmind!.conquest = 15;
    v.factions.overmind!.permanentResources[0].capacity += 50;
    check('Normal Victory: tied conquest points are broken by total resources', runRegroup(v).winner === 'overmind');
  }
  // 104. (J) Starting units: "places his starting units on any of the areas on the planet that
  // contains his base" — one choice per unit for a human seat.
  {
    const g = newGame('base', ['raynor', 'overmind'], 9907);
    const planet = basePlanetOf(g, 'raynor');
    let session = beginLeadershipSetup(g, undefined, ['raynor']);
    let asked = 0; let target = '';
    for (let i = 0; i < 40 && !session.done; i++) {
      const c = session.pendingChoice!;
      if (c.kind !== 'option') break;
      let ans = c.options[0]!.id;
      if (c.context === 'setup-unit-area' && c.seat === 'raynor') { asked++; ans = c.options[c.options.length - 1]!.id; target ||= ans; }
      session = resumeExecution(session, ans);
    }
    const out = session.state!;
    const units = Object.values(out.planets[planet.id]!.areas).flatMap((a) => a.occupants.filter((o) => o.faction === 'raynor'));
    // Raynor's Faction Sheet: 2 Marines, 1 Firebat, 1 Vulture.
    check('Starting units: the human chooses the area of each starting unit', asked === 4);
    check('Starting units: all stay on the base planet within unit limits', units.length === 4
      && Object.values(out.planets[planet.id]!.areas).every((a) => a.occupants.length <= a.unitLimit)
      && out.planets[planet.id]!.areas[target]!.occupants.some((o) => o.faction === 'raynor'));
  }
  // 105. (G) Double Time / Desperate Measures are "you may" — the owner may keep the card.
  {
    const g = newGame('base+bw', ['raynor', 'overmind'], 9908);
    const f = g.factions.raynor!;
    f.eventCardsInPlay = ['event-double-time']; f.technologyDeck = [];
    const rc = Object.values(f.resourceCards)[0]!; rc.workers = 1; f.unavailableWorkers += 1;
    const g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: basePlanetOf(g, 'raynor').id, kind: 'research', special: false });
    const kept = runExecution(g2, { option: optHook({ raynor: { 'double-time': 'keep' } }) } as never);
    check('Double Time: declining keeps the card in play and the workers on the Resource card',
      kept.factions.raynor!.eventCardsInPlay.includes('event-double-time') && !kept.log.some((l) => l.msg.startsWith('Double Time discarded')));
    const d = newGame('base+bw', ['overmind', 'raynor'], 9909);
    for (const a of areasOfG(d)) a.strategic = false;
    d.factions.overmind!.eventCardsInPlay = ['event-desperate-measures'];
    d.factions.overmind!.sheet.modules = [];
    const d2 = placeOrder(d, 'overmind', { type: 'placeOrder', planet: basePlanetOf(d, 'overmind').id, kind: 'build', special: true });
    const keep = runExecution(d2, { option: optHook({ overmind: { 'desperate-measures': 'keep' } }) } as never);
    check('Desperate Measures: declining keeps it; the full pool makes the order the Event Card Option',
      keep.factions.overmind!.eventCardsInPlay.includes('event-desperate-measures') && keep.log.some((l) => l.msg.includes('pool full, drew an Event card')));
  }
  // 106. (C/G) Start of battle (p.27): "first the attacker, then the defender, may each use one
  // such ability" — one menu per side; the defender's Retreat cancels the battle before any draw.
  {
    const { g, planet, source, target } = arena(9910, 'raynor', 'tassadar');
    source.occupants = [{ faction: 'raynor', unitType: 'marine' }];
    target.occupants = [{ faction: 'tassadar', unitType: 'zealot' }];
    g.factions.raynor!.combatDeck = Array(6).fill(card('marine', 'attack'));
    g.factions.tassadar!.combatDeck = Array(6).fill(card('zealot', 'defense'));
    g.factions.tassadar!.eventCardsInPlay = ['event-retreat', 'event-flawless-defense-plan'];
    const menus: string[][] = [];
    const out = mobilizeInto(g, 'raynor', planet.id, target.id, { combatAbility: {
      tassadar: (_s: string, ab: string, opts: { id: string }[]) => { if (ab === 'start-of-battle') { menus.push(opts.map((o) => o.id)); return 'retreat'; } return opts[0]!.id; },
    } });
    check('Start of battle: the defender\'s abilities form ONE menu (Retreat and Flawless Defense Plan + none)',
      menus.length === 1 && ['retreat', 'event-flawless-defense-plan', 'none'].every((x) => menus[0]!.includes(x)));
    check('Start of battle: only one ability used (Flawless Defense Plan stays in play)', out.factions.tassadar!.eventCardsInPlay.includes('event-flawless-defense-plan'));
    check('Retreat (defender): no Combat cards drawn', out.factions.raynor!.hand.length === 0 && out.factions.tassadar!.hand.length === 0);
  }
  // 107. (C/G) Retreat used by the attacker: his units move to the chosen friendly/empty area.
  {
    const { g, planet, source, target, spare } = arena(9911, 'raynor', 'tassadar');
    source.occupants = [{ faction: 'raynor', unitType: 'marine' }];
    target.occupants = [{ faction: 'tassadar', unitType: 'zealot' }];
    g.factions.raynor!.combatDeck = Array(6).fill(card('marine', 'attack'));
    g.factions.tassadar!.combatDeck = Array(6).fill(card('zealot', 'defense'));
    g.factions.raynor!.eventCardsInPlay = ['event-retreat'];
    const out = mobilizeInto(g, 'raynor', planet.id, target.id, { combatAbility: {
      raynor: (_s: string, ab: string) => ab === 'start-of-battle' ? 'retreat' : ab === 'retreat-destination' ? spare.id : 'none',
    } });
    const p = out.planets[planet.id]!.areas;
    check('Retreat (attacker): the battle is canceled and his units move to the chosen area',
      p[spare.id]!.occupants.some((o) => o.faction === 'raynor') && p[target.id]!.occupants.some((o) => o.faction === 'tassadar')
      && out.factions.raynor!.hand.length === 0 && !out.factions.raynor!.eventCardsInPlay.includes('event-retreat'));
  }
  // 108. (E) Gantrithor fires for every destruction source: retreat overflow with no legal area.
  {
    const { g, planet, source, target, spare } = arena(9912, 'raynor', 'tassadar');
    for (const a of Object.values(planet.areas)) if (a !== source && a !== target) a.occupants = [{ faction: 'raynor', unitType: 'marine' }];
    source.occupants = [{ faction: 'raynor', unitType: 'marine' }];
    target.occupants = [{ faction: 'tassadar', unitType: 'carrier', isHero: true }];
    g.factions.tassadar!.leadership = { chosenStage: 2, inPlay: ['leadership-tassadar-gantrithor'], chosen: ['leadership-tassadar-gantrithor'] };
    g.factions.tassadar!.eventCardsInPlay = ['event-retreat'];
    g.factions.raynor!.combatDeck = Array(6).fill(card('marine', 'attack'));
    const out = mobilizeInto(g, 'raynor', planet.id, target.id, {
      combatAbility: { tassadar: (_s: string, ab: string) => ab === 'start-of-battle' ? 'retreat' : 'none' },
      option: optHook({ tassadar: { gantrithor: `unit:${spare.id}:0` } }),
    });
    check('Gantrithor: destroyed by Retreat overflow (no legal area), its death trigger destroys an enemy unit',
      !areasOfG(out).some((a) => a.occupants.some((o) => o.isHero && o.faction === 'tassadar'))
      && out.planets[planet.id]!.areas[spare.id]!.occupants.length === 0);
  }
  // 109. (C) Cloaking (p.38): the cloaked unit withdraws to a friendly/empty area of the owner's
  // choice, or is destroyed if he places it nowhere.
  {
    function cloak(answer: 'spare' | 'destroy') {
      const { g, planet, source, target, spare } = arena(9913, 'raynor', 'tassadar');
      source.occupants = [{ faction: 'raynor', unitType: 'zealot' }];
      target.occupants = [{ faction: 'tassadar', unitType: 'dark-templar' }];
      g.factions.raynor!.combatDeck = Array(6).fill(card('zealot', 'attack'));
      g.factions.tassadar!.combatDeck = Array(6).fill(card('dark-templar', 'lowDefense'));
      const out = mobilizeInto(g, 'raynor', planet.id, target.id, { combatAbility: {
        tassadar: (_s: string, ab: string) => ab === 'cloak-withdraw' ? (answer === 'spare' ? spare.id : 'destroy') : 'none',
      } });
      return { dt: (id: string) => out.planets[planet.id]!.areas[id]!.occupants.some((o) => o.unitType === 'dark-templar'), spareId: spare.id, any: areasOfG(out).some((a) => a.occupants.some((o) => o.unitType === 'dark-templar')) };
    }
    const w = cloak('spare');
    check('Cloaking: the destroyed cloaked unit withdraws to the owner\'s chosen area', w.dt(w.spareId));
    check('Cloaking: placing it nowhere destroys it', !cloak('destroy').any);
  }
  // 110. (F) Collateral Damage: "destroy an enemy base, installation, or all enemy workers there".
  {
    const collCard = COMBAT_CARDS.find((c) => c.unitType === 'infested-terran' && c.keywords?.includes('collateral-damage'))!;
    const { g, planet, source, target } = arena(9914, 'overmind', 'raynor', 'base'); // base: no BW Faction-Sheet self-destruction
    source.occupants = [{ faction: 'overmind', unitType: 'infested-terran' }];
    target.occupants = [{ faction: 'raynor', unitType: 'zergling' }];
    target.base = 'raynor';
    g.factions.overmind!.combatDeck = Array(6).fill(collCard.id);
    g.factions.raynor!.combatDeck = []; // as in 24e: the defender has no card, the Infested Terran survives
    const df = g.factions.raynor!;
    df.resourceCards[target.id] = { ...Object.values(df.resourceCards)[0]!, workers: 2 };
    df.unavailableWorkers += 2;
    let offered: string[] = [];
    const out = mobilizeInto(g, 'overmind', planet.id, target.id, { combatAbility: {
      overmind: (_s: string, ab: string, opts: { id: string }[]) => { if (ab === 'collateral-damage') { offered = opts.map((o) => o.id); return 'workers'; } return 'none'; },
    } });
    check('Collateral Damage: the owner chooses among base / workers (/ installation) / skip', ['base', 'workers', 'skip'].every((x) => offered.includes(x)));
    check('Collateral Damage: choosing workers destroys all enemy workers there (base kept)',
      out.factions.raynor!.resourceCards[target.id]!.workers === 0 && out.factions.raynor!.unavailableWorkers === df.unavailableWorkers - 2);
  }
  // 110b. Collateral Damage in base+bw via its BW source: the BW "Siege Mode" Technology card
  // (ground splash + Collateral Damage). All three options are offered and each one resolves.
  {
    const collBw = (pick: string) => {
      const { g, planet, source, target } = arena(9915, 'raynor', 'overmind', 'base+bw');
      source.occupants = [{ faction: 'raynor', unitType: 'siege-tank' }];
      target.occupants = [{ faction: 'overmind', unitType: 'zergling' }, { faction: 'overmind', unitType: 'mutalisk' }]; // air: survives ground splash, defender keeps the area
      target.base = 'overmind';
      target.installation = { faction: 'overmind', kind: 'infested-command-center' };
      g.factions.raynor!.combatDeck = Array(6).fill('terran-tech-siege-mode-c1');
      g.factions.overmind!.combatDeck = [];
      const df = g.factions.overmind!;
      df.resourceCards[target.id] = { ...Object.values(df.resourceCards)[0]!, workers: 2 };
      df.unavailableWorkers += 2;
      let offered: string[] = [];
      const out = mobilizeInto(g, 'raynor', planet.id, target.id, { combatAbility: {
        raynor: (_s: string, ab: string, opts: { id: string }[]) => { if (ab === 'collateral-damage') { offered = opts.map((o) => o.id); return pick; } return 'none'; },
      } });
      const a = out.planets[planet.id]!.areas[target.id]!;
      return { offered, a, rc: out.factions.overmind!.resourceCards[target.id], unavail: out.factions.overmind!.unavailableWorkers, before: df.unavailableWorkers };
    };
    const rb = collBw('base');
    check('Collateral Damage (base+bw, BW Siege Mode): base / installation / workers / skip all offered',
      ['base', 'installation', 'workers', 'skip'].every((x) => rb.offered.includes(x)));
    check('Collateral Damage (base+bw): choosing base destroys only the enemy base', rb.a.base === undefined && rb.a.installation?.faction === 'overmind' && rb.rc?.workers === 2);
    const ri = collBw('installation');
    check('Collateral Damage (base+bw): choosing installation destroys only the installation', ri.a.installation === undefined && ri.a.base === 'overmind' && ri.rc?.workers === 2);
    const rw = collBw('workers');
    check('Collateral Damage (base+bw): choosing workers destroys all enemy workers there', rw.rc?.workers === 0 && rw.unavail === rw.before - 2 && rw.a.base === 'overmind' && !!rw.a.installation);
    const rs = collBw('skip');
    check('Collateral Damage (base+bw): skipping leaves base, installation and workers intact', rs.a.base === 'overmind' && !!rs.a.installation && rs.rc?.workers === 2);
  }
  // 110c. base+bw Infested Terran: Sacrifice (FAQ) destroys it automatically, so its Collateral
  // Damage ("if ... not destroyed") cannot trigger — unless Sacrifice is ignored because it cannot
  // attack the opposing front-line unit (ground-only Infested Terran vs an air unit).
  {
    const collCard = COMBAT_CARDS.find((c) => c.unitType === 'infested-terran' && c.keywords?.includes('collateral-damage'))!;
    const itVs = (enemy: string) => {
      const { g, planet, source, target } = arena(9916, 'overmind', 'raynor', 'base+bw');
      source.occupants = [{ faction: 'overmind', unitType: 'infested-terran' }];
      target.occupants = [{ faction: 'raynor', unitType: enemy }, { faction: 'raynor', unitType: enemy }]; // defender keeps the area
      target.base = 'raynor';
      g.factions.overmind!.combatDeck = Array(6).fill(collCard.id);
      g.factions.raynor!.combatDeck = [];
      let offered = false;
      const out = mobilizeInto(g, 'overmind', planet.id, target.id, { combatAbility: {
        overmind: (_s: string, ab: string) => { if (ab === 'collateral-damage') { offered = true; return 'base'; } return 'none'; },
      } });
      return { offered, a: out.planets[planet.id]!.areas[target.id]!, src: out.planets[planet.id]!.areas[source.id]! };
    };
    const vsGround = itVs('marine');
    check('Infested Terran (base+bw) vs ground: Sacrifice destroys it, so no Collateral Damage',
      !vsGround.offered && vsGround.a.base === 'raynor' && ![...vsGround.a.occupants, ...vsGround.src.occupants].some((o) => o.unitType === 'infested-terran'));
    const vsAir = itVs('wraith');
    check('Infested Terran (base+bw) vs air: Sacrifice ignored, it survives and Collateral Damage is offered',
      vsAir.offered && vsAir.a.base === undefined);
  }
  // 110d. Racial abilities printed on every Faction Sheet (both modes): Protoss "Shields" (+2
  // Combat cards when defending), Zerg "Healing" (1 Combat card at the end of each battle),
  // Terran "Liftoff" (move the base to a friendly area during a Mobilize order).
  for (const mode of ['base', 'base+bw'] as const) {
    const fight = (att: FactionId, def: FactionId, au: string, du: string) => {
      const { g, planet, source, target } = arena(9917, att, def, mode);
      source.occupants = [{ faction: att, unitType: au }, { faction: att, unitType: au }];
      target.occupants = [{ faction: def, unitType: du }];
      const out = mobilizeInto(g, att, planet.id, target.id);
      const msgs = out.log.slice(g.log.length);
      return { has: (who: FactionId, k: string) => msgs.some((m) => m.seat === who && m.msg.startsWith(k)) };
    };
    const tvp = fight('raynor', 'tassadar', 'marine', 'zealot');
    const pvt = fight('tassadar', 'raynor', 'zealot', 'marine');
    check(`${mode}: Shields — Protoss defender draws 2 extra Combat cards; not as attacker`,
      tvp.has('tassadar', 'Shields') && !pvt.has('tassadar', 'Shields'));
    const zvt = fight('overmind', 'raynor', 'zergling', 'marine');
    const tvz = fight('raynor', 'kerrigan', 'marine', 'zergling');
    check(`${mode}: Healing — Zerg draws 1 Combat card at the end of each battle (attacking or defending); others do not`,
      zvt.has('overmind', 'Healing') && tvz.has('kerrigan', 'Healing') && !zvt.has('raynor', 'Healing') && !tvp.has('raynor', 'Healing'));

    // Liftoff: base area holds the marines; after they move into an empty area, that area is friendly.
    const liftoff = (race: FactionId, unit: string, pick: boolean) => {
      const { g, planet, source, target, spare } = arena(9918, race, 'overmind', mode);
      source.base = race;
      source.occupants = [{ faction: race, unitType: unit }, { faction: race, unitType: unit }];
      spare.occupants = [{ faction: 'overmind', unitType: 'zergling' }];
      const asked: string[][] = [];
      const out = mobilizeInto(g, race, planet.id, target.id, { option: {
        [race]: (_s: string, ctx: string, opts: { id: string }[]) => { if (ctx === 'liftoff') { asked.push(opts.map((o) => o.id)); return pick ? target.id : 'skip'; } return undefined; },
      } });
      const areas = out.planets[planet.id]!.areas;
      return { asked, baseAt: Object.values(areas).find((a) => a.base === race)?.id, target: target.id, source: source.id, spare: spare.id };
    };
    const lift = liftoff('raynor', 'marine', true);
    check(`${mode}: Liftoff — offered once after movement, only friendly areas (not the enemy one), base moves`,
      lift.asked.length === 1 && lift.asked[0]!.includes(lift.target) && !lift.asked[0]!.includes(lift.spare) && lift.baseAt === lift.target);
    const stay = liftoff('raynor', 'marine', false);
    check(`${mode}: Liftoff — declining keeps the base`, stay.asked.length === 1 && stay.baseAt === stay.source);
    const prot = liftoff('tassadar', 'zealot', true);
    check(`${mode}: Liftoff — Terran only`, prot.asked.length === 0 && prot.baseAt === prot.source);
  }
  // 111. (M) Mind Control (FAQ): a mind-controlled front-line unit plays the top card of its
  // original owner's deck; the card returns to that owner's discard pile.
  {
    const { g, planet, source, target } = arena(9915, 'tassadar', 'overmind', 'base+bw', ['tassadar', 'overmind', 'raynor']);
    source.occupants = [{ faction: 'tassadar', unitType: 'marine', mindControlledFrom: 'raynor' }];
    target.occupants = [{ faction: 'overmind', unitType: 'zergling' }];
    const marineCard = card('marine', 'attack');
    g.factions.raynor!.combatDeck = [marineCard];
    g.factions.tassadar!.combatDeck = Array(6).fill(card('zealot', 'attack'));
    g.factions.overmind!.combatDeck = Array(6).fill(card('zergling', 'defense'));
    const out = mobilizeInto(g, 'tassadar', planet.id, target.id);
    check('Mind Control: the controlled unit\'s card is the top card of the original owner\'s deck',
      out.lastBattle?.skirmishes[0]?.attCards?.cardId === marineCard && out.factions.raynor!.combatDeck.length === 0);
    check('Mind Control: that card is discarded to the original owner', out.factions.raynor!.combatDiscard.includes(marineCard)
      && !out.factions.tassadar!.combatDiscard.includes(marineCard));
  }
  // 112. (G/M) Advanced Reconnaissance: the opponent places first and faceup; Parasite: faceup
  // attacker cards in skirmishes with the defender's Queen.
  {
    function firstPause(seed: number, recon: boolean) {
      const { g, planet, source, target } = arena(seed, 'raynor', 'tassadar');
      source.occupants = [{ faction: 'raynor', unitType: 'marine' }];
      target.occupants = [{ faction: 'tassadar', unitType: 'zealot' }];
      g.factions.raynor!.combatDeck = Array(6).fill(card('marine', 'attack'));
      g.factions.tassadar!.combatDeck = Array(6).fill(card('zealot', 'defense'));
      if (recon) g.factions.raynor!.eventCardsInPlay = ['event-advanced-reconnaissance'];
      const g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
      const session = beginExecution(g2, { mobilize: { raynor: () => target.id }, combatPairing: { raynor: () => [0] }, combatReinforcement: { raynor: () => undefined, tassadar: () => undefined },
        combatAbility: { raynor: (_s: string, ab: string) => ab === 'start-of-battle' ? (recon ? 'advanced-reconnaissance' : 'none') : 'none' } } as never, ['raynor']);
      const c = pastEventOption(session).pendingChoice;
      return c?.kind === 'combat' ? c.battle?.skirmishes[0]?.defCards : 'no-pause';
    }
    const plain = firstPause(9916, false); const rec = firstPause(9917, true);
    check('Advanced Reconnaissance (baseline): the attacker places first (no defender card yet)', plain === undefined);
    check('Advanced Reconnaissance: the defender places first, faceup', typeof rec === 'object' && !!rec.cardId && rec.revealed === true);
    const parasiteId = TECHNOLOGY_CARDS.find((t) => t.name === 'Parasite' && t.editions.includes('base+bw'))!.id;
    const { g, planet, source, target } = arena(9918, 'raynor', 'overmind');
    source.occupants = [{ faction: 'raynor', unitType: 'marine' }];
    target.occupants = [{ faction: 'overmind', unitType: 'zergling' }, { faction: 'overmind', unitType: 'queen' }]; // Queen: support
    g.factions.raynor!.combatDeck = Array(6).fill(card('marine', 'attack'));
    g.factions.overmind!.combatDeck = Array(6).fill(card('zergling', 'defense'));
    g.factions.overmind!.technologyInPlay = [parasiteId];
    const g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
    const session = beginExecution(g2, { mobilize: { raynor: () => target.id }, combatPairing: { raynor: () => [0] }, combatReinforcement: { raynor: () => undefined, overmind: () => undefined },
      combatSupport: { overmind: (_s: string, _u: string, idx: number[]) => idx[0] },
      combatAbility: { raynor: () => 'none', overmind: () => 'none' } } as never, ['overmind']);
    const c = session.pendingChoice;
    check('Parasite: the attacker\'s cards in the Queen\'s skirmish are placed faceup', c?.kind === 'combat' && c.battle?.skirmishes[0]?.attCards?.revealed === true);
  }
  // 113. (L) Voluntary destruction (p.22 sidebar): during his own order (not in battle) the active
  // player may destroy his own units, bases and transports; Gantrithor's trigger still fires.
  {
    const g = newGame('base+bw', ['tassadar', 'raynor'], 9919);
    const planet = basePlanetOf(g, 'tassadar');
    const areas = Object.values(planet.areas);
    for (const a of areas) { a.occupants = []; a.unitLimit = 5; a.limitType = 'any'; }
    const baseArea = areas.find((a) => a.base === 'tassadar')!;
    const enemy = areas.find((a) => a !== baseArea)!;
    enemy.base = undefined;
    baseArea.occupants = [{ faction: 'tassadar', unitType: 'carrier', isHero: true }];
    enemy.occupants = [{ faction: 'raynor', unitType: 'marine' }];
    g.factions.tassadar!.leadership!.inPlay.push('leadership-tassadar-gantrithor');
    const g2 = placeOrder(g, 'tassadar', { type: 'placeOrder', planet: planet.id, kind: 'build', special: false });
    let session = beginExecution(g2, { option: optHook({ tassadar: { gantrithor: `unit:${enemy.id}:0`, 'voluntary-destroy': `unit:${baseArea.id}:0` } }) } as never, ['tassadar']);
    let offered = false; let destroyed = false;
    for (let i = 0; i < 40 && !session.done; i++) {
      const c = session.pendingChoice!;
      let ans: unknown = 'done';
      if (c.kind === 'buildUnit') { if (!destroyed) { offered = c.candidates.some((x) => x.kind === 'destroy'); ans = offered ? 'destroy' : 'done'; destroyed = true; } }
      else if (c.kind === 'option' && c.context === 'voluntary-destroy') ans = c.options.find((o) => o.label.includes('carrier'))!.id;
      else if (c.kind === 'option') ans = c.options[c.options.length - 1]!.id;
      session = resumeExecution(session, ans);
    }
    const out = session.state!;
    check('Voluntary destruction: offered inside the active player\'s Build order', offered);
    check('Voluntary destruction: the chosen unit is destroyed and Gantrithor\'s trigger fires',
      !out.planets[planet.id]!.areas[baseArea.id]!.occupants.some((o) => o.isHero) && out.planets[planet.id]!.areas[enemy.id]!.occupants.length === 0);
    const ai = runExecution(g2);
    check('Voluntary destruction: AI/headless seats never destroy their own units', ai.planets[planet.id]!.areas[baseArea.id]!.occupants.some((o) => o.isHero));
  }
}

// Execution phase order (StarCraft_rules.pdf.txt p.13-14): the first player starts, a player
// chooses among his visible orders, may take the Event Card Option, and an obstructed player
// draws an Event card.
{
  const g = newGame('base', ['raynor', 'tassadar'], 9731);
  for (const pl of Object.values(g.planets)) pl.orderStack = [];
  const [p1, p2] = Object.values(g.planets);
  const r = (faction: FactionId) => ({ faction, kind: 'research' as const, special: false });
  p1!.orderStack = [r('raynor'), r('tassadar')];
  p2!.orderStack = [r('raynor')];
  g.firstPlayer = 'tassadar';
  const held0 = { raynor: g.factions.raynor!.eventCardsHeld.length, tassadar: g.factions.tassadar!.eventCardsHeld.length };
  const seq: string[] = []; const pickOpts: string[][] = [];
  const hook = (seat: string, ctx: string, opts: { id: string }[]) => {
    if (ctx === 'execute-order') { pickOpts.push(opts.map((o) => o.id)); return p2!.id; }
    if (ctx.startsWith('event-card-option')) { const pid = ctx.split(':')[2]!; seq.push(`${seat}@${pid}`); return seat === 'raynor' && pid === p2!.id ? 'event' : 'execute'; }
    return undefined;
  };
  const out = runExecution(g, { option: { raynor: hook, tassadar: hook } } as never);
  const obstructed = out.log.filter((e) => e.seat === 'tassadar' && /obstructed/.test(e.msg)).length;
  check('Execution: the first player is obstructed first and draws an Event card (twice here)', obstructed === 2
    && out.factions.tassadar!.eventCardsHeld.length === held0.tassadar + 2);
  check('Execution: the player chooses which visible order to execute', pickOpts.length === 1 && pickOpts[0]!.length === 2 && seq[0] === `raynor@${p2!.id}`);
  check('Execution: Event Card Option draws an Event card instead of executing', out.factions.raynor!.eventCardsHeld.length === held0.raynor + 1);
  check('Execution: orders resolve in turn order until all stacks are empty', seq.join(',') === [`raynor@${p2!.id}`, `raynor@${p1!.id}`, `tassadar@${p1!.id}`].join(',')
    && Object.values(out.planets).every((pl) => pl.orderStack.length === 0));
}

// Host migration: a session journal (start state + human/AI predicate results + AI hook results +
// answers), sent over the wire, rebuilds the paused session exactly — even with differently
// seeded agents on the new host (their results are replayed, not re-run).
{
  const { newJournal, sessionFromJournal, replayJournal } = await import('../src/net/journal');
  let g = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 4242);
  const planner = makeLeaderAgent(7);
  const agents = new Map<FactionId, ReturnType<typeof planner>>();
  const agentFor = (seat: FactionId) => { let a = agents.get(seat); if (!a) { a = planner(seat); agents.set(seat, a); } return a; };
  let checkedRounds = 0; let replayOk = true; let paused = 0;
  for (let round = 0; round < 4 && !g.winner; round++) {
    for (let guard = 0; guard < 60; guard++) {
      const seat = nextPlanningSeat(g); if (!seat) break;
      const legal = legalPlanningActions(g, seat); if (legal.length === 0) break;
      g = placeOrder(g, seat, agentFor(seat).planOrder(g, seat, legal));
    }
    if (g.phase !== 'planning' && g.phase !== 'execution') break;
    const deps = { agentFor, isAi: (s: FactionId) => s !== 'raynor', isHuman: (s: FactionId) => s === 'raynor' };
    const j = newJournal({ kind: 'execution' }, g);
    let sess = sessionFromJournal(j, deps);
    for (let k = 0; k < 3 && !sess.done; k++) { j.answers.push({ a: AI_TAKEOVER }); sess = resumeExecution(sess, AI_TAKEOVER); }
    if (!sess.done) {
      paused++;
      const other = makeLeaderAgent(999);
      const wire = JSON.parse(JSON.stringify(j));
      const r = replayJournal(wire, { ...deps, agentFor: (s) => other(s) });
      // Canonical comparison: the wire drops undefined-valued keys, so key order may differ.
      const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => x && typeof x === 'object' && !Array.isArray(x)
        ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]])) : x);
      replayOk &&= !r.session.done && canon(r.session.working) === canon(sess.working)
        && canon(r.session.pendingChoice) === canon(sess.pendingChoice);
    }
    while (!sess.done) sess = resumeExecution(sess, AI_TAKEOVER);
    g = runRegroup(sess.state!);
    checkedRounds++;
  }
  check(`Host migration: a replayed session journal lands on the same state and pending decision (${paused} paused sessions)`, replayOk && paused > 0 && checkedRounds > 0);
}

// 120. Fidelity audit fixes (core rules setup step 7, Regrouping steps 1-3, components, FAQ).
{
  const g = newGame('base', ['raynor', 'kerrigan'], 12001);
  const r = g.factions.raynor!; const k = g.factions.kerrigan!;
  const unitsOf = (st: GameState, seat: FactionId) => Object.values(st.planets).flatMap((p) => Object.values(p.areas)).flatMap((a) => a.occupants.filter((o) => o.faction === seat));
  check('Setup (base): Faction Sheet starting forces — Raynor 2 Marines, Firebat, Vulture, 8 workers',
    unitsOf(g, 'raynor').map((o) => o.unitType).sort().join() === 'firebat,marine,marine,vulture' && r.workerPool === 8);
  check('Setup (base): Queen of Blades 4 Zerglings, 2 Hydralisks, 7 workers', unitsOf(g, 'kerrigan').length === 6 && k.workerPool === 7);
  check('Setup: permanent resources are 4 minerals and 2 gas', r.permanentResources[0].capacity === 4 && r.permanentResources[1].capacity === 2);
  check('Setup: exactly one starting transport', transportsOwned(g, 'raynor') === 1);
}
{
  // Regrouping step 1: base with an enemy unit in its area falls; transport without a friendly base
  // on either planet is destroyed. Step 2: the Resource card is lost and its workers destroyed.
  const g = newGame('base', ['raynor', 'overmind'], 12002);
  const home = Object.values(g.planets).find((p) => Object.values(p.areas).some((a) => a.base === 'raynor'))!;
  const baseArea = Object.values(home.areas).find((a) => a.base === 'raynor')!;
  const resArea = Object.values(home.areas).find((a) => a.id !== baseArea.id && (a.yields === 'minerals' || a.yields === 'gas'))!;
  for (const a of Object.values(home.areas)) a.occupants = [];
  baseArea.occupants.push({ faction: 'overmind', unitType: 'zergling' });
  const card = g.factions.raynor!.resourceCards[resArea.id]!;
  card.workers = 2; g.factions.raynor!.unavailableWorkers = 2; g.factions.raynor!.workerPool -= 2;
  const ownedBefore = workersOwned(g.factions.raynor!);
  regroupBasesTransportsAndResources(g);
  check('Regroup step 1: a base with enemy units in its area is destroyed', baseArea.base === undefined);
  check('Regroup step 1: a transport with no friendly base on either planet is destroyed', transportsOwned(g, 'raynor') === 0);
  check('Regroup step 2: the Resource card is lost and the workers on it are destroyed',
    !g.factions.raynor!.resourceCards[resArea.id] && workersOwned(g.factions.raynor!) === ownedBefore - 2);
}
{
  // Regrouping step 3: gain the card of a friendly area and of an empty area (sole base owner).
  const g = newGame('base', ['raynor', 'overmind'], 12003);
  const home = Object.values(g.planets).find((p) => Object.values(p.areas).some((a) => a.base === 'raynor'))!;
  const res = Object.values(home.areas).filter((a) => a.yields === 'minerals' || a.yields === 'gas');
  for (const a of res) delete g.factions.raynor!.resourceCards[a.id];
  regroupBasesTransportsAndResources(g);
  check('Regroup step 3: the sole base owner regains every friendly/empty resource area of the planet',
    res.length > 0 && res.every((a) => !!g.factions.raynor!.resourceCards[a.id]));
}
{
  // Order tokens: 2 standard + 1 special of each kind ("6 standard + 3 special order tokens").
  const g = newGame('base', ['raynor', 'overmind'], 12004);
  const pid = Object.keys(g.planets)[0]!;
  check('Order tokens: 2 standard Build tokens available at start', orderTokensLeft(g, 'raynor', 'build', false) === 2);
  let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: pid, kind: 'build', special: false });
  g2 = placeOrder(g2, 'raynor', { type: 'placeOrder', planet: pid, kind: 'build', special: false });
  check('Order tokens: a third standard Build order is not offered', orderTokensLeft(g2, 'raynor', 'build', false) === 0
    && !legalPlanningActions(g2, 'raynor').some((a) => a.type === 'placeOrder' && a.kind === 'build' && !a.special));
}
{
  // Components: 15 worker tokens.
  const g = newGame('base+bw', ['raynor', 'overmind'], 12005);
  g.factions.raynor!.workerPool = 15; g.factions.raynor!.unavailableWorkers = 0;
  g.factions.raynor!.eventCardsHeld = ['event-rich-vein'];
  const out = runRegroup(g);
  check('Components: Rich Vein cannot exceed the 15 worker tokens', workersOwned(out.factions.raynor!) === 15);
}
{
  // FAQ errata: the Special Order Pool ignores strategic areas (modules only).
  const g = newGame('base+bw', ['raynor', 'overmind'], 12006);
  const a = Object.values(Object.values(g.planets)[0]!.areas)[0]!;
  a.strategic = true;
  a.occupants = [{ faction: 'raynor', unitType: 'marine' }]; a.base = undefined; a.installation = undefined;
  check('Special Order Pool: strategic areas do not raise the pool capacity (FAQ errata)', specialCapacityFor(g, 'raynor') === 0);
}
{
  // FAQ: two "The End Draws Near" — both are played, the benefit is gained once, the rest discarded.
  const g = newGame('base+bw', ['raynor', 'overmind'], 12007);
  const end = EVENT_CARDS.filter((c) => c.placement === 'common-play-area');
  if (end.length === 0) check('found "The End Draws Near"', false);
  else {
    g.factions.raynor!.eventCardsHeld = [end[0]!.id, end[0]!.id, 'event-rich-vein'];
    const cp = g.factions.raynor!.conquest; const ends = g.endDrawsNear;
    const out = runRegroup(g);
    check('The End Draws Near ×2: both played, +1 conquest point once, other Event cards discarded',
      out.endDrawsNear === ends + 2 && out.factions.raynor!.conquest - cp <= 1 + 0
      && out.factions.raynor!.eventCardsHeld.length === 0 && workersOwned(out.factions.raynor!) === workersOwned(g.factions.raynor!));
  }
}

{
  // Research: drawing the 3 Combat cards is optional (p.23 "Draw Three Combat Cards (optional)").
  const g = newGame('base', ['raynor', 'overmind'], 12008);
  const pid = Object.values(g.planets).find((p) => Object.values(p.areas).some((a) => a.base === 'raynor'))!.id;
  const hand = g.factions.raynor!.hand.length;
  let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: pid, kind: 'research', special: false });
  g2 = runExecution(g2, { option: { raynor: (_s: unknown, ctx: string) => (ctx === 'research-combat-draw' ? 'skip' : undefined) } } as never);
  check('Research: the player may decline to draw the 3 Combat cards', g2.factions.raynor!.hand.length === hand);
  // "If a player ever draws the last card ... he must immediately shuffle" the discards.
  const g3 = newGame('base', ['raynor', 'overmind'], 12009);
  const f = g3.factions.raynor!;
  f.combatDiscard = [...f.combatDeck.slice(3)]; f.combatDeck = f.combatDeck.slice(0, 3);
  let g4 = placeOrder(g3, 'raynor', { type: 'placeOrder', planet: Object.values(g3.planets).find((p) => Object.values(p.areas).some((a) => a.base === 'raynor'))!.id, kind: 'research', special: false });
  g4 = runExecution(g4, { research: { raynor: () => undefined } } as never);
  check('Combat deck: drawing the last card reshuffles the discard pile immediately',
    g4.factions.raynor!.combatDeck.length > 0 && g4.factions.raynor!.combatDiscard.length === 0);
}
{
  // Two navigation routes to the same planet must not list its areas twice as retreat destinations.
  const g = newGame('base', ['raynor', 'overmind'], 12010);
  const [p1, p2] = Object.keys(g.planets);
  g.routes.push({ id: 'dup-1', a: p1!, b: p2!, transports: ['raynor'] } as never, { id: 'dup-2', a: p1!, b: p2!, transports: ['raynor'] } as never);
  const ids = legalRetreatDestinations(g, 'raynor', p1!, '').map((c) => c.areaId);
  check('Retreat destinations are unique when two routes link the same planets', ids.length === new Set(ids).size);
}
{
  // p.19 "A player may fully deplete a Resource card during a single build or research action":
  // an undepleted card offers 2 force-mined resources; spendable is capped by free workers.
  const g = newGame('base', ['raynor', 'overmind'], 12011);
  const f = g.factions.raynor!;
  f.permanentResources.forEach((c) => { c.workers = c.capacity; });
  f.resourceCards = { 'x:0': { areaId: 'x:0', type: 'minerals', capacity: 1, workers: 0, depletion: 'none', permanent: false } } as never;
  const sp = spendableResources(f);
  check('Spendable: an undepleted card can be force mined twice (+2)', sp.minerals === 1 && sp.forceMinerals === 2 && sp.total === Math.min(f.workerPool, 3));
  f.workerPool = 2;
  check('Spendable: the total is capped by the free workers', spendableResources(f).total === 2);
}
{
  // p.18-19: which Resource cards pay, and whether to force mine, is the player's choice. The
  // default (AI) follows the rulebook tip: permanent resources first, force mining only if needed.
  const g = newGame('base', ['raynor', 'overmind'], 12012);
  const f = g.factions.raynor!;
  f.permanentResources.forEach((c) => { c.workers = 0; });
  const permMin = f.permanentResources.findIndex((c) => c.type === 'minerals');
  const permCap = f.permanentResources[permMin]!.capacity;
  f.resourceCards = { 'x:0': { areaId: 'x:0', type: 'minerals', capacity: 1, workers: 0, depletion: 'none', permanent: false } } as never;
  f.workerPool = 10;
  const def = defaultPaymentPlan(f, { minerals: 1, gas: 0 })!;
  check('Payment default: permanent resources first, no force mining', def[`perm:${permMin}`] === 1 && !def['x:0']);
  check('Payment: choosing between permanent and a planet card is a real decision', paymentHasChoice(f, { minerals: 1, gas: 0 }));
  const needForce = defaultPaymentPlan(f, { minerals: permCap + 2, gas: 0 })!;
  check('Payment default force mines only what capacity cannot cover', needForce['x:0'] === 2);
  check('Payment: overpaying is not a valid plan', !isValidPaymentPlan(f, { minerals: 1, gas: 0 }, { [`perm:${permMin}`]: 1, 'x:0': 1 }));
  check('Payment: permanent resources cannot be force mined', !isValidPaymentPlan(f, { minerals: permCap + 1, gas: 0 }, { [`perm:${permMin}`]: permCap + 1 }));
  check('Payment: force mining a card twice in one action is legal (p.19)', isValidPaymentPlan(f, { minerals: 3, gas: 0 }, { 'x:0': 3 }));

  // Interactive Build: the human pays a worker by force mining the planet card although the
  // permanent mineral still had room (e.g. to deplete an area about to be lost, p.19 tip).
  const home = Object.values(g.planets).find((p) => Object.values(p.areas).some((a) => a.base === 'raynor'))!;
  const area = Object.values(home.areas).find((a) => a.base === 'raynor')!;
  f.resourceCards = { [area.id]: { areaId: area.id, type: 'minerals', capacity: 1, workers: 1, depletion: 'none', permanent: false } } as never;
  let g2 = placeOrder(g, 'raynor', { type: 'placeOrder', planet: home.id, kind: 'build', special: false });
  let sess = beginExecution(g2, undefined, ['raynor']);
  let builtOnce = false; let sawPayment = false; let loops = 0;
  while (!sess.done && loops++ < 100) {
    const c = sess.pendingChoice!;
    let a: unknown;
    if (c.kind === 'option') a = String(c.context).startsWith('event-card-option') ? 'execute' : c.options[0]?.id;
    else if (c.kind === 'buildUnit') { a = !builtOnce && c.candidates.some((x) => x.id === 'worker') ? 'worker' : 'done'; builtOnce = true; }
    else if (c.kind === 'payment') { sawPayment = true; a = { [area.id]: 1 }; }
    sess = resumeExecution(sess, a);
  }
  const fc = sess.state!.factions.raynor!;
  check('Interactive Build pauses for the payment decision', sawPayment);
  check('A chosen force-mine is applied: card partially depleted, permanent untouched',
    fc.resourceCards[area.id]?.depletion === 'partial' && fc.permanentResources[permMin]!.workers === 0
    && Object.values(sess.state!.planets[home.id]!.areas).find((a) => a.id === area.id)!.depletion === 'partial');
}
{
  // p.35 "Tech-required units": "a player can only destroy a unit that existed on the active planet
  // before the Build order was executed" — a Hydralisk built in this order cannot become a Lurker.
  const lurkerIds = TECHNOLOGY_CARDS.filter((c) => c.name === 'Lurker Aspect').map((c) => c.id);
  const morphOffers = (preHydra: boolean): boolean => {
    const g = newGame('base', ['overmind', 'raynor'], 12013);
    const f = g.factions.overmind!;
    f.technologyInPlay.push(...lurkerIds);
    if (!f.sheet.buildings.includes('zerg-spawning-pool-2')) f.sheet.buildings.push('zerg-spawning-pool-2');
    f.workerPool = 10;
    f.permanentResources.forEach((c) => { c.capacity = 5; c.workers = 0; });
    const home = Object.values(g.planets).find((p) => Object.values(p.areas).some((a) => a.base === 'overmind'))!;
    const area = Object.values(home.areas).find((a) => a.base === 'overmind')!;
    area.occupants = area.occupants.filter((o) => o.faction !== 'overmind' || o.unitType !== 'hydralisk');
    if (preHydra) area.occupants.push({ faction: 'overmind', unitType: 'hydralisk' });
    let sawMorph = false; let step = 0; let builtHydra = false;
    const g2 = placeOrder(g, 'overmind', { type: 'placeOrder', planet: home.id, kind: 'build', special: false });
    runExecution(g2, { buildUnit: { overmind: (_s: FactionId, _p: string, opts: { id: string; kind: string }[]) => {
      if (step++ === 0) { const h = opts.find((o) => o.id.startsWith('unit:hydralisk')); builtHydra = !!h; return h ? h.id : 'done'; }
      if (opts.some((o) => o.kind === 'morph')) sawMorph = true;
      return 'done';
    } } } as never);
    return builtHydra && sawMorph ? true : builtHydra ? false : (undefined as never);
  };
  check('Lurker: a Hydralisk built in the same Build order cannot be destroyed to build it (p.35)', morphOffers(false) === false);
  check('Lurker: a Hydralisk that existed before the Build order can be (baseline)', morphOffers(true));
}
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);


// Interactive execution first offers the Event Card Option after an order is revealed (p.14);
// tests that target a later choice answer it with "execute".
function pastEventOption<S extends { done: boolean; pendingChoice?: { kind: string; context?: string } }>(session: S): S {
  let s = session;
  while (!s.done && s.pendingChoice?.kind === 'option' && String(s.pendingChoice.context ?? '').startsWith('event-card-option')) {
    s = resumeExecution(s as never, 'execute') as unknown as S;
  }
  return s;
}
