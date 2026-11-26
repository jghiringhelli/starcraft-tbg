// Order-usefulness evaluation for AI seats (spec/ai.md §3). Reads only what the seat itself may
// know: the public board (units, bases, transports, areas, order-stack ownership) and the seat's
// OWN face-down order tokens — never an opponent's order kinds, hand or decks (root §5).
//
// The numbers estimate what executing an order would achieve on the current board, so the
// planner avoids orders the rulebook says have no effect (Build with no base/unit on the planet,
// Research without a base — p.20/p.24; Mobilize with nothing able to reach the planet — p.23)
// and the executor takes the Event Card Option (p.13) instead of revealing a dead order.
import type { GameState, FactionId, OrderKind, AreaState } from '../engine/types';
import { areasOf, factionHasBase, factionHasPresence, controlsArea, isTeammate } from '../engine/board';

type View = GameState;

// Planets whose units can join a Mobilize on `planetId`: the planet itself plus every planet at
// the other end of a route carrying one of the seat's transports (p.23 "Transporting Units").
export function mobilizeSources(view: View, seat: FactionId, planetId: string): string[] {
  const out = new Set<string>([planetId]);
  for (const r of view.routes) {
    if (!r.transports.includes(seat)) continue;
    if (r.a === planetId) out.add(r.b);
    else if (r.b === planetId) out.add(r.a);
  }
  return [...out];
}

export function ownUnitsOn(view: View, seat: FactionId, planetId: string): number {
  const p = view.planets[planetId];
  return p ? areasOf(p).reduce((n, a) => n + a.occupants.filter((o) => o.faction === seat).length, 0) : 0;
}

export function moversFor(view: View, seat: FactionId, planetId: string): number {
  return mobilizeSources(view, seat, planetId).reduce((n, pid) => n + ownUnitsOn(view, seat, pid), 0);
}

// Units the seat should leave in an area it controls: one in a non-base area worth holding
// (emptying it gives up its conquest points / resource card at Regrouping); none in a base area
// (the base keeps control) unless enemy units are within reach and the leader is cautious.
export function keepBackIn(view: View, seat: FactionId, a: AreaState, planetId: string, aggression: number): number {
  if (!controlsArea(a, seat)) return 0;
  if (a.base === seat) return threatOn(view, seat, planetId) > 0 && aggression < 0.6 ? 1 : 0;
  return areaWorth(view, seat, a, planetId) >= 0.9 ? 1 : 0;
}

// Units that a Mobilize on `planetId` could move without abandoning held areas.
export function spareMovers(view: View, seat: FactionId, planetId: string, aggression: number): number {
  let n = 0;
  for (const pid of mobilizeSources(view, seat, planetId)) {
    const p = view.planets[pid];
    if (!p) continue;
    for (const a of areasOf(p)) {
      const own = a.occupants.filter((o) => o.faction === seat).length;
      n += Math.max(0, own - keepBackIn(view, seat, a, pid, aggression));
    }
  }
  return n;
}

// Resources the seat could spend this round without force mining: limited by both free workers
// and remaining resource-card capacity (economy.md §0), plus BW resource tokens.
export function spendBudget(view: View, seat: FactionId): number {
  const f = view.factions[seat]!;
  let cap = 0;
  for (const c of Object.values(f.resourceCards)) if (c.depletion !== 'depleted') cap += Math.max(0, c.capacity - c.workers);
  for (const c of f.permanentResources) cap += Math.max(0, c.capacity - c.workers);
  return Math.min(f.workerPool, cap) + f.resourceTokens.minerals + f.resourceTokens.gas;
}

function enemyIn(view: View, a: AreaState, seat: FactionId): number {
  return a.occupants.filter((o) => o.faction !== seat && !isTeammate(view, seat, o.faction)).length;
}
function hostile(view: View, a: AreaState, seat: FactionId): boolean {
  const foe = (f?: FactionId) => f !== undefined && f !== seat && !isTeammate(view, seat, f);
  return enemyIn(view, a, seat) > 0 || foe(a.base) || foe(a.installation?.faction);
}
function teammateHeld(view: View, a: AreaState, seat: FactionId): boolean {
  const mate = (f?: FactionId) => f !== undefined && isTeammate(view, seat, f);
  return mate(a.base) || mate(a.installation?.faction) || a.occupants.some((o) => mate(o.faction));
}

export interface OrderEvalOpts { aggression: number }

// Value of an area to the seat if it came to control it: conquest points dominate (they win the
// game), resource areas only pay out while the seat has a base on that planet (Regrouping step
// 2-3), strategic areas feed the BW special-order pool.
export function areaWorth(view: View, seat: FactionId, a: AreaState, planetId: string): number {
  let w = 0.4;
  if (a.yields === 'conquest') w += 2.5 * a.amount;
  // Resource cards are lost / not gained without a base on the planet (Regrouping steps 2-3).
  if (a.yields === 'minerals' || a.yields === 'gas') w += factionHasBase(view, seat, planetId) ? 1.2 * Math.max(1, a.amount / 2) : 0.15;
  if (a.strategic) w += 1;
  if (a.specialConquest) w += 2.5 * a.specialConquest;
  return w;
}

export function mobilizeValue(view: View, seat: FactionId, planetId: string, opts: OrderEvalOpts): number {
  const planet = view.planets[planetId];
  if (!planet) return -3;
  const movers = spareMovers(view, seat, planetId, opts.aggression);
  if (movers === 0) return factionHasBase(view, seat, planetId) ? -0.5 : -3;
  const peaceful: number[] = [];
  let attack = -Infinity;
  for (const a of areasOf(planet)) {
    if (controlsArea(a, seat) || teammateHeld(view, a, seat)) continue;
    const worth = areaWorth(view, seat, a, planetId);
    const foes = enemyIn(view, a, seat);
    // Moving into an area holding only an enemy base is not a battle; the base is destroyed at
    // Regrouping step 1 if our units still share its area.
    if (foes === 0) { peaceful.push(worth + (hostile(view, a, seat) ? 3 : 0)); continue; }
    const enemyBase = a.base !== undefined && a.base !== seat ? 2 : 0;
    const edge = movers - foes; // numbers are the only public strength proxy before cards are seen
    const v = (worth + enemyBase) * (edge > 0 ? 1 : edge === 0 ? 0.45 : 0.15) + opts.aggression * 1.5 + Math.min(edge, 3) * 0.3;
    attack = Math.max(attack, v);
  }
  peaceful.sort((x, y) => y - x);
  const spread = Math.min(movers, peaceful.length);
  const peacefulGain = peaceful.slice(0, spread).reduce((n, w) => n + w, 0);
  const best = Math.max(peacefulGain, attack, 0);
  return best === 0 ? 0.2 : 0.8 + best;
}

export function buildValue(view: View, seat: FactionId, planetId: string): number {
  const planet = view.planets[planetId];
  if (!planet || !factionHasPresence(view, seat, planetId)) return -3; // "the Build order has no effect" (p.20)
  const budget = spendBudget(view, seat);
  if (factionHasBase(view, seat, planetId)) {
    if (budget === 0) return 0.1;
    const limit = view.factions[seat]!.sheet.unitBuildLimit;
    return 1.5 + Math.min(budget, 2 * limit + 2) * 0.55;
  }
  // Unit present, no base: a building/module (step 2) and a new base (step 3, 2 minerals) —
  // expansion makes the planet's resource areas pay out.
  if (budget < 2) return 0.2;
  const resourceAreas = areasOf(planet).filter((a) => (a.yields === 'minerals' || a.yields === 'gas') && !hostile(view, a, seat));
  return 2 + resourceAreas.length * 0.9;
}

export function researchValue(view: View, seat: FactionId, planetId: string): number {
  if (!factionHasBase(view, seat, planetId)) return -3; // research needs a base (p.24)
  const f = view.factions[seat]!;
  const budget = spendBudget(view, seat);
  const thinHand = Math.max(0, f.sheet.handLimit - f.hand.length - 3) * 0.15;
  return 1.6 + (budget >= 2 && f.technologyDeck.length > 0 ? 1 : 0) + thinHand;
}

export function orderValue(view: View, seat: FactionId, kind: OrderKind, planetId: string, opts: OrderEvalOpts): number {
  switch (kind) {
    case 'mobilize': return mobilizeValue(view, seat, planetId, opts);
    case 'build': return buildValue(view, seat, planetId);
    case 'research': return researchValue(view, seat, planetId);
    default: return 0;
  }
}

// The seat's own face-down orders already on the board this round (its own tokens only).
export function ownPlacedOrders(view: View, seat: FactionId): { planet: string; kind: OrderKind }[] {
  const out: { planet: string; kind: OrderKind }[] = [];
  for (const p of Object.values(view.planets)) {
    for (const o of p.orderStack) if (o.faction === seat && !o.star) out.push({ planet: p.id, kind: o.kind });
  }
  return out;
}

// Threat to the seat's holdings on a planet: enemy units that could reach it (on it or on an
// adjacent planet), relevant for the BW Defend order.
export function threatOn(view: View, seat: FactionId, planetId: string): number {
  const near = new Set<string>([planetId]);
  for (const r of view.routes) { if (r.a === planetId) near.add(r.b); if (r.b === planetId) near.add(r.a); }
  let n = 0;
  for (const pid of near) {
    const p = view.planets[pid];
    if (!p) continue;
    for (const a of areasOf(p)) n += enemyIn(view, a, seat);
  }
  return n;
}
