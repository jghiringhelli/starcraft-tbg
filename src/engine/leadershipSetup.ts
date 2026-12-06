// Brood War Leadership cards at game setup (sc_bw_rules.pdf.txt "Choose Stage I Leadership
// cards" setup step 6, then Galaxy Setup step 7). Shared by the automatic `newGame` (setup.ts)
// and the interactive `finalizeGalaxySetup` (galaxySetup.ts):
//   - `stage1CardFor` / `applyStage1Card`: the card's printed starting units / transports /
//     workers, permanent resources (Endless Hunger, Orbital Platform) and the 3 Ghosts placed on
//     "Covert Operations".
//   - `setupPlacementSteps`: the post-galaxy placement decisions — every seat's starting
//     transport(s) ("1 transport on any route connected to the base planet", core rules step 7;
//     "Glimpse the Future": 1 on each route of the base planet), the Overmind / Warp Gate
//     installation tokens ("After you place starting units, place your ... token in any friendly
//     area") and the 3 starting resource tokens of "Storage Facilities". Written as a generator
//     of PendingChoice 'option' picks so a human seat can answer them (game.ts
//     `beginLeadershipSetup`); `runSetupPlacementSync` answers every pick with its default.
//   - Starting units (core rules setup step 7: "each player places his starting units on any of
//     the areas on the planet that contains his base ... a player may not exceed an area's unit
//     limit"): `placeStartingUnits` puts them down with the default layout, then
//     `setupPlacementSteps` lets every seat (first player, then clockwise) re-choose the area of
//     each starting unit ('setup-unit-area').
import type { FactionId, FactionState, GameState, Mode, PlanetState, AreaState, UnitType } from './types';
import type { PendingChoice, OptionChoice } from './game';
import {
  LEADERSHIP_CARDS_BY_ID, LEADERSHIP_CARDS_BY_FACTION_STAGE, pickLeadershipCard, type LeadershipCardDef,
} from '../data/decks/leadershipCards';
import { log } from './state';
import { CATALOG } from '../data/catalog';

// Core-game starting forces (StarCraft_rules.pdf.txt setup step 7: "The back of each player's
// Faction Sheet lists the number of units, transports, and workers"). Every sheet lists 1
// transport. Values per Faction Sheet back; in Brood War the Stage I Leadership card replaces them.
export const BASE_STARTING_FORCES: Record<string, { units: string[]; workers: number }> = {
  raynor: { units: ['marine', 'marine', 'firebat', 'vulture'], workers: 8 },
  mengsk: { units: ['marine', 'marine', 'firebat', 'ghost'], workers: 8 },
  tassadar: { units: ['zealot', 'zealot', 'zealot'], workers: 8 },
  aldaris: { units: ['zealot', 'zealot', 'dragoon'], workers: 7 },
  overmind: { units: ['zergling', 'zergling', 'zergling', 'zergling', 'hydralisk'], workers: 8 },
  kerrigan: { units: ['zergling', 'zergling', 'zergling', 'zergling', 'hydralisk', 'hydralisk'], workers: 7 },
};

export const COVERT_OPERATIONS_ID = 'leadership-raynor-covert-operations';
export const CONCLAVE_FLEET_ID = 'leadership-aldaris-conclave-fleet';

export function stage1CardFor(mode: Mode, seat: FactionId, pickId?: string): LeadershipCardDef | undefined {
  if (mode !== 'base+bw') return undefined;
  const candidates = LEADERSHIP_CARDS_BY_FACTION_STAGE.get(`${seat}:1`) ?? [];
  return candidates.find((c) => c.id === pickId) ?? pickLeadershipCard(seat, 1);
}

export function startingUnitTypesFor(card: LeadershipCardDef | undefined, seat: FactionId): string[] {
  return card?.startingUnits ? card.startingUnits.flatMap((u) => Array<string>(u.count).fill(u.unitType)) : BASE_STARTING_FORCES[seat]!.units;
}

// Sheet-level effects of the chosen Stage I card (no board placement).
export function applyStage1Card(f: FactionState, card: LeadershipCardDef): void {
  f.leadership = { chosenStage: 1, inPlay: [card.id], chosen: [card.id] };
  if (card.startingWorkers !== undefined) f.workerPool = card.startingWorkers;
  if (card.permanentResources) {
    // Endless Hunger / Orbital Platform: "add the following to your permanent resources".
    f.permanentResources[0].capacity += card.permanentResources[0];
    f.permanentResources[1].capacity += card.permanentResources[1];
  }
  if (card.id === COVERT_OPERATIONS_ID) {
    f.leadership.cardUnits = { [card.id]: [0, 1, 2].map(() => ({ faction: f.id, unitType: 'ghost' as UnitType })) };
  }
}

// Default layout of the starting units (the AI/headless answer to every 'setup-unit-area' pick
// in `setupPlacementSteps`): the base planet's areas in slot order obeying unit limits, overflow
// into the base area.
export function placeStartingUnits(basePlanets: PlanetState[], seat: FactionId, unitTypes: string[]): void {
  const areas = basePlanets.flatMap((p) => Object.values(p.areas).sort((x, y) => x.slot - y.slot));
  const anchor = areas.find((a) => a.base === seat) ?? areas[0];
  for (const unitType of unitTypes) {
    const spot = areas.find((a) => a.occupants.length < a.unitLimit) ?? anchor;
    spot?.occupants.push({ faction: seat, unitType: unitType as UnitType });
  }
}

export type SetupAsk = (
  seat: FactionId, context: string, prompt: string, options: OptionChoice[], fallback: string | undefined,
) => Generator<PendingChoice, string | undefined, unknown>;

const areasIn = (s: GameState) => Object.values(s.planets).flatMap((p) => Object.values(p.areas));
const isFriendlyArea = (a: AreaState, seat: FactionId) =>
  a.occupants.every((o) => o.faction === seat) && (!a.base || a.base === seat)
  && (!a.installation || a.installation.faction === seat)
  && (a.base === seat || a.occupants.some((o) => o.faction === seat));
const leadershipCardOf = (s: GameState, seat: FactionId, effect: string) =>
  (s.factions[seat]!.leadership?.inPlay ?? []).map((id) => LEADERSHIP_CARDS_BY_ID.get(id)).find((c) => c?.effect === effect);

// Places an installation token ("place your <kind> token in any friendly area"). One installation
// per area (sc_bw_rules.pdf.txt "Installations").
export function* placeInstallationToken(
  s: GameState, seat: FactionId, kind: 'overmind' | 'warp-gate' | 'cerebrate', ask: SetupAsk, cardName: string,
): Generator<PendingChoice, void, unknown> {
  const cands = areasIn(s).filter((a) => isFriendlyArea(a, seat) && !a.installation);
  if (cands.length === 0) { log(s, { seat, msg: `${cardName}: no friendly area for the ${kind} token` }); return; }
  const fb = [...cands].sort((x, y) => Number(x.base === seat) - Number(y.base === seat)
    || y.occupants.length - x.occupants.length)[0]!;
  const id = yield* ask(seat, `leadership-${kind}-token`, `${cardName}: place your ${kind === 'warp-gate' ? 'Warp Gate' : kind === 'overmind' ? 'Overmind' : 'Cerebrate'} token in which friendly area?`,
    cands.map((a) => ({ id: a.id, label: `${a.id} (${a.occupants.length}/${a.unitLimit} units${a.base ? ', base' : ''})` })), fb.id);
  const a = cands.find((x) => x.id === id) ?? fb;
  a.installation = { faction: seat, kind };
  log(s, { seat, msg: `${cardName}: ${kind} token placed in ${a.id}` });
}

const fitsUnitType = (a: AreaState, unitType: string) =>
  a.limitType === undefined || a.limitType === 'any' || a.limitType === CATALOG.units[unitType]?.movement;

// "Each player places his starting units on any of the areas on the planet that contains his
// base" (core rules setup step 7), obeying unit limits: every starting unit is lifted and placed
// again one at a time on an area of the base planet(s) chosen by its owner. The default
// reproduces `placeStartingUnits`' layout.
function* chooseStartingUnitAreas(s: GameState, seat: FactionId, basePlanetIds: string[], ask: SetupAsk): Generator<PendingChoice, void, unknown> {
  const areas = basePlanetIds.flatMap((pid) => Object.values(s.planets[pid]!.areas).sort((x, y) => x.slot - y.slot));
  const units = areas.flatMap((a) => a.occupants.filter((o) => o.faction === seat && !o.isHero));
  if (units.length === 0) return;
  for (const a of areas) a.occupants = a.occupants.filter((o) => !units.includes(o));
  const anchor = areas.find((a) => a.base === seat) ?? areas[0]!;
  for (let i = 0; i < units.length; i++) {
    const u = units[i]!;
    const cands = areas.filter((a) => a.occupants.length < a.unitLimit && fitsUnitType(a, u.unitType)
      && a.occupants.every((o) => o.faction === seat) && (!a.base || a.base === seat));
    if (cands.length === 0) { anchor.occupants.push(u); continue; }
    const fb = cands[0]!;
    const id = yield* ask(seat, 'setup-unit-area', `Place your starting ${u.unitType} (${i + 1}/${units.length}) in which area of your base planet?`,
      cands.map((a) => ({ id: a.id, label: `${a.id} (${a.occupants.length}/${a.unitLimit} units${a.base === seat ? ', your base' : ''})` })), fb.id);
    (cands.find((a) => a.id === id) ?? fb).occupants.push(u);
  }
}

export function* setupPlacementSteps(s: GameState, ask: SetupAsk): Generator<PendingChoice, GameState, unknown> {
  for (const seat of s.turnOrder) {
    const f = s.factions[seat]!;
    const stage1 = (f.leadership?.inPlay ?? []).map((id) => LEADERSHIP_CARDS_BY_ID.get(id)).find((c) => c?.stage === 1);
    const basePlanetIds = Object.values(s.planets).filter((p) => Object.values(p.areas).some((a) => a.base === seat)).map((p) => p.id);
    yield* chooseStartingUnitAreas(s, seat, basePlanetIds, ask);
    const placed = basePlanetIds.flatMap((pid) => Object.values(s.planets[pid]!.areas)).map((a) => {
      const counts = new Map<string, number>();
      for (const o of a.occupants) if (o.faction === seat) counts.set(o.unitType, (counts.get(o.unitType) ?? 0) + 1);
      return counts.size ? `${a.id}: ${[...counts].map(([t, n]) => `${t}${n > 1 ? ` ×${n}` : ''}`).join(', ')}` : '';
    }).filter(Boolean);
    if (placed.length) log(s, { seat, msg: `Setup: starting units placed — ${placed.join('; ')}` });
    const touches = (r: { a: string; b: string }) => basePlanetIds.includes(r.a) || basePlanetIds.includes(r.b);
    if (stage1?.effect === 'glimpse-the-future') {
      // "When placing starting units, place 1 transport on each navigation route of the planet
      // with your base."
      for (const r of s.routes) if (touches(r) && !r.transports.includes(seat)) r.transports.push(seat);
      log(s, { seat, msg: `Glimpse the Future: a transport on each navigation route of the base planet` });
    } else {
      const count = stage1 ? (stage1.startingTransports ?? 0) : 1;
      for (let i = 0; i < count; i++) {
        const routes = s.routes.map((r, idx) => ({ r, idx })).filter(({ r }) => touches(r) && !r.transports.includes(seat));
        if (routes.length === 0) break;
        // Default: a route of a base planet that has none of this seat's transports yet (Forward
        // Planning: one per base planet), in board order.
        const fb = routes.find(({ r }) => !s.routes.some((o) => o.transports.includes(seat)
          && basePlanetIds.some((b) => (o.a === b || o.b === b) && (r.a === b || r.b === b)))) ?? routes[0]!;
        const pick = yield* ask(seat, 'setup-transport', `Place a starting transport (${i + 1}/${count}) on which navigation route of your base planet?`,
          routes.map(({ r, idx }) => ({ id: String(idx), label: `${r.a} ↔ ${r.b}${r.kind === 'zaxis' ? ' (z-axis)' : ''}` })), String(fb.idx));
        const chosen = routes.find(({ idx }) => String(idx) === pick) ?? fb;
        chosen.r.transports.push(seat);
        log(s, { seat, msg: `Setup: starting transport on ${chosen.r.a} ↔ ${chosen.r.b}${chosen.r.kind === 'zaxis' ? ' (z-axis)' : ''}` });
      }
    }
    if (s.mode !== 'base+bw') continue;
    if (leadershipCardOf(s, seat, 'the-overmind')) yield* placeInstallationToken(s, seat, 'overmind', ask, 'The Overmind');
    if (leadershipCardOf(s, seat, 'warp-gate')) yield* placeInstallationToken(s, seat, 'warp-gate', ask, 'Warp Gate');
    if (leadershipCardOf(s, seat, 'storage-facilities')) {
      // "At the start of the game, receive 3 resource tokens of your choice."
      for (let i = 0; i < 3; i++) {
        const fb = i === 1 ? 'gas' : 'minerals';
        const t = yield* ask(seat, 'storage-facilities-token', `Storage Facilities: take a resource token (${i + 1}/3)`,
          [{ id: 'minerals', label: 'Mineral token' }, { id: 'gas', label: 'Gas token' }], fb);
        f.resourceTokens[t === 'gas' ? 'gas' : 'minerals'] += 1;
      }
      log(s, { seat, msg: `Storage Facilities: ${f.resourceTokens.minerals} mineral / ${f.resourceTokens.gas} gas token(s)` });
    }
  }
  return s;
}

// Synchronous driver (newGame / finalizeGalaxySetup default path): every pick takes its hook
// answer (if any) or default.
export function runSetupPlacementSync(
  s: GameState, hook?: Partial<Record<FactionId, (seat: FactionId, context: string, options: OptionChoice[]) => string | undefined>>,
): GameState {
  const ask: SetupAsk = function* (seat, context, _prompt, options, fallback) {
    if (options.length === 0) return undefined;
    const a = hook?.[seat]?.(seat, context, options);
    return options.some((o) => o.id === a) ? a : fallback;
  };
  const r = setupPlacementSteps(s, ask).next();
  if (!r.done) throw new Error('runSetupPlacementSync: unexpected pause');
  return r.value;
}
