// Leader-driven agent (spec/ai.md §3 "Per-faction / per-leader strategy").
//
// Weighted evaluation of `legalActions` per ai.md §3 sketch: each of the six leaders gets a
// distinct order-kind weight profile (tempo/economy/attrition/swarm/quality) grounded in
// mechanically CONFIRMED racial/leader traits already in the data (Faction Sheet racial
// abilities, hand limits, unit build-limit rules) rather than invented flavor text. The one
// leader whose exact rulebook-confirmed special-victory objective is implemented (Overmind:
// "control bases on three different planets" — see engine/victory.ts) gets an explicit bonus
// pulling it toward that objective; the other five leaders' objectives are not implementable
// yet (unverified wording — see victory.ts comment), so their profiles are personality-only.
//
// This operates strictly within the same legal-action surface every agent sees (root §5): it
// only re-ranks WHICH (planet, order kind) to choose, never grants illegal actions or hidden
// information.
import type { Agent, AgentFactory } from './types';
import type { FactionId, GameState, OrderKind } from '../engine/types';
import type { PlanningAction, MobilizeCandidate, CardPlayCandidate, SkirmishPairingContext, UnitBuildCandidate, RetreatContext, RetreatCandidate } from '../engine/game';
import { factionHasBase, areasOf, controlsArea, isTeammate } from '../engine/board';
import { orderValue, ownPlacedOrders, spendBudget, threatOn, moversFor } from './evaluate';
import { chooseMobilizeMove, type MobilizeMemory } from './mobilize';
import { specialCapacityFor, countPlacedOrders } from '../engine/game';
import { nextRandom } from '../engine/rng';
import { placementsOrAll } from './baseline';
import { DRAW_FROM_DECK } from '../engine/cardFace';
import { CATALOG } from '../data/catalog';

type Kind = PlanningAction['kind'];

interface LeaderProfile {
  weight: Record<Kind, number>;
  // Extra score for a Build order specifically on a planet the faction has presence on but no
  // base (i.e. pursuing step-3 "new base" — relevant to any multi-planet-base objective).
  wantsNewBases: number;
  // Extra score for a Mobilize order targeting a planet with an uncontrolled conquest-yield area.
  wantsConquestAreas: number;
  // How eagerly the leader picks a fight (vs. peaceful expansion) when its Mobilize order has
  // both an enemy-contact and an empty/expansion candidate available. 0 = always avoid combat
  // unless clearly favorable in numbers, 1 = always prefer combat.
  aggression: number;
  // Extra score for a peaceful Mobilize into a resource-yielding (minerals/gas) area — pulls
  // toward Raynor's confirmed "control six resource areas" special victory.
  wantsResourceAreas: number;
  // Extra score (scaled by how much of the destination planet is already controlled) for a
  // peaceful Mobilize that helps consolidate full control of a planet — pulls toward Mengsk's
  // confirmed "control all areas on two different planets" special victory.
  wantsFullPlanetControl: number;
}

const PROFILES: Record<string, LeaderProfile> = {
  // Tempo + card advantage (8-card hand, p.19 "Versatility"): keep building units and teching.
  // Also pursues its confirmed SV: control six resource (minerals/gas) areas.
  raynor: { weight: { build: 3, research: 3, mobilize: 2, defend: 1 }, wantsNewBases: 0, wantsConquestAreas: 1, aggression: 0.5, wantsResourceAreas: 2, wantsFullPlanetControl: 0 },
  // Pressures conquest points: aggressive mobilize toward CP areas. Also pursues its confirmed
  // SV: control every area on two different planets (full-planet consolidation).
  mengsk: { weight: { build: 2, research: 1, mobilize: 3, defend: 1 }, wantsNewBases: 0, wantsConquestAreas: 3, aggression: 0.85, wantsResourceAreas: 0, wantsFullPlanetControl: 2 },
  // Quality units over quantity: research-heavy, cautious mobilize. Also pursues its confirmed
  // SV: control more areas on the board than any other single player (area-count dominance).
  tassadar: { weight: { build: 2, research: 3, mobilize: 2, defend: 2 }, wantsNewBases: 1, wantsConquestAreas: 1, aggression: 0.3, wantsResourceAreas: 0, wantsFullPlanetControl: 0 },
  // Attrition/endgame clock: fortify (defend/build) and keep drawing events (research) to hunt
  // "The End Draws Near"; avoids overextending into risky attacks.
  aldaris: { weight: { build: 2, research: 3, mobilize: 1, defend: 3 }, wantsNewBases: 0, wantsConquestAreas: 1, aggression: 0.2, wantsResourceAreas: 0, wantsFullPlanetControl: 0 },
  // Swarm tempo + building-type expansion (unit build limit = 2x distinct building types):
  // spread aggressively, spam cheap units. Also pursues its confirmed SV: control three
  // conquest-point areas.
  kerrigan: { weight: { build: 3, research: 1, mobilize: 3, defend: 1 }, wantsNewBases: 1, wantsConquestAreas: 3, aggression: 0.8, wantsResourceAreas: 0, wantsFullPlanetControl: 0 },
  // Its confirmed special victory ("bases on three different planets") is a pure expansion race.
  overmind: { weight: { build: 3, research: 1, mobilize: 2, defend: 1 }, wantsNewBases: 3, wantsConquestAreas: 1, aggression: 0.4, wantsResourceAreas: 0, wantsFullPlanetControl: 0 },
};

const DEFAULT_PROFILE: LeaderProfile = {
  weight: { build: 2, research: 2, mobilize: 2, defend: 2 }, wantsNewBases: 0, wantsConquestAreas: 1, aggression: 0.5,
  wantsResourceAreas: 0, wantsFullPlanetControl: 0,
};

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// Score one Mobilize destination candidate for a given leader profile. Combat candidates are
// weighted by aggression + conquest-point desire + numeric favorability (own movers vs. the
// defender's headcount there); peaceful candidates are weighted by the inverse of aggression,
// plus a strong pull toward founding a base on a planet the leader doesn't have one on yet
// (the same lever that drives Overmind toward its confirmed 3-planet special victory), plus
// pulls toward resource areas (Raynor's confirmed SV) and toward consolidating full control of
// a planet already partly held (Mengsk's confirmed SV, scaled by how much of that planet is
// already controlled — 0 if none, up to just-shy-of-1 for the last uncontrolled area).
function scoreMobilizeCandidate(
  profile: LeaderProfile, c: MobilizeCandidate, ownMovers: number, planetControlFraction: number,
): number {
  if (c.enemyContact) {
    let score = profile.aggression * 3 + (ownMovers - c.enemyUnitCount) * 0.5;
    if (c.conquestYield) score += profile.wantsConquestAreas;
    return score;
  }
  let score = (1 - profile.aggression) * 1.5;
  if (!c.hasOwnBase) score += profile.wantsNewBases;
  if (c.resourceYield) score += profile.wantsResourceAreas;
  score += profile.wantsFullPlanetControl * planetControlFraction;
  return score;
}

// Choose which combat card to play for a front-line unit (spec/combat.md §3). Candidates carry
// the card's real face for this unit (engine/cardFace.ts): MAJOR values + abilities when an icon
// matches, otherwise the printed MINOR values — so an off-type card can occasionally beat a
// matching one and is scored on its own numbers. Economize per the strategy guide ("know when you
// can use minor values... especially when you know the high cards are already used" —
// docs/manuals/strategy_guide.pdf.txt): an aggressive leader spends its strongest card now; a
// cautious one plays its weakest matching card (saving strong ones), or its best off-type card when
// nothing matches. With an empty hand it plays the top of its Combat deck blind (p.28).
function chooseCombatCard(profile: LeaderProfile, candidates: CardPlayCandidate[]): string {
  if (candidates.length === 0) return DRAW_FROM_DECK;
  const score = (c: CardPlayCandidate) => c.attack + 0.8 * c.defense;
  const byScore = [...candidates].sort((a, b) => score(a) - score(b));
  if (profile.aggression >= 0.6) return byScore[byScore.length - 1]!.cardId;
  const majors = byScore.filter((c) => c.matchesUnit);
  return (majors[0] ?? byScore[byScore.length - 1]!).cardId;
}

function unitValue(unitType: string): number {
  const def = CATALOG.units[unitType];
  return def ? def.cost.minerals + def.cost.gas : 0;
}

// Choose which unit type to build in a Build order's unit slot (spec/orders.md §1). The
// strategy guide repeatedly frames unit composition as a quality-vs-quantity tradeoff (e.g.
// Protoss "have fewer of them on the board... but every advantage from your higher stats"
// vs. Terran/Zerg relying on cheap-unit numbers — docs/manuals/strategy_guide.pdf.txt): an
// aggressive leader (aggression >= 0.6) buys the strongest affordable unit to front-load combat
// power, a cautious leader buys the cheapest affordable unit to maximize headcount/board
// presence per resource spent (more bodies to soak losses / hold more areas).
function chooseBuildUnit(profile: LeaderProfile, candidates: UnitBuildCandidate[]): string {
  // Only unit purchases are profile-driven; workers/transports/morphs/Done fall through to the
  // engine's default ordering (an unrecognised answer = engine fallback).
  const units = candidates.filter((c) => c.kind === 'unit');
  if (units.length === 0) return '';
  const sorted = [...units].sort((a, b) => (a.minerals + a.gas) - (b.minerals + b.gas));
  const pick = profile.aggression >= 0.6 ? sorted[sorted.length - 1]! : sorted[0]!;
  return `${pick.id}+d`;
}

// Choose which legal area a forced retreat moves survivors into (rulebook: "must move all of
// his units that survived the battle to a single friendly or empty area"). The engine's own
// fallback always prefers the mobilizing area regardless of capacity ("Any unit that cannot
// retreat is destroyed" — StarCraft_rules.pdf.txt), so a naive strategy should instead maximize
// survivability: prefer the candidate with the most room (fewest survivors lost to overcrowding),
// tie-broken toward staying on the active planet (an over-extended adjacent-planet retreat is
// harder to reinforce/defend next round) and toward the mobilizing area itself when tied.
function chooseRetreatTarget(ctx: RetreatContext, candidates: RetreatCandidate[]): string {
  const sorted = [...candidates].sort((a, b) => {
    if (b.room !== a.room) return b.room - a.room;
    const aHome = a.planetId === ctx.activePlanetId ? 1 : 0;
    const bHome = b.planetId === ctx.activePlanetId ? 1 : 0;
    if (bHome !== aHome) return bHome - aHome;
    return (b.isMobilizingArea ? 1 : 0) - (a.isMobilizingArea ? 1 : 0);
  });
  return sorted[0]!.areaId;
}

// Attacker chooses the front-line pairing (rulebook, "Attacker Establishes Skirmishes": "it is
// the attacker who chooses which units... will be paired against each other"). Heuristic:
// strength-match by resource cost (a public-info proxy for a unit's toughness/power) — the
// costliest attacker front-line unit faces the costliest defender, and so on down the line.
// This mirrors the strategy guide's advice to "know how you can defeat enemy units and know the
// values" rather than pairing arbitrarily, and avoids the common beginner mistake of wasting an
// expensive unit against a defender a cheap one could just as easily have beaten.
function chooseSkirmishPairing(ctx: SkirmishPairingContext): number[] {
  const pairs = Math.min(ctx.attFrontTypes.length, ctx.defFrontTypes.length);
  const attOrder = ctx.attFrontTypes.slice(0, pairs)
    .map((t, i) => ({ i, v: unitValue(t) }))
    .sort((a, b) => b.v - a.v);
  const defOrder = ctx.defFrontTypes
    .map((t, i) => ({ i, v: unitValue(t) }))
    .sort((a, b) => b.v - a.v)
    .slice(0, pairs);
  const perm = new Array<number>(pairs);
  attOrder.forEach((entry, rank) => { perm[entry.i] = defOrder[rank]!.i; });
  return perm;
}

// BW Defend order (resolved during Planning; does not use up a turn or one of the 4 orders):
// worth placing where the seat has something to protect within reach of enemy units.
function defendScore(view: GameState, seat: FactionId, planetId: string): number {
  const threat = threatOn(view, seat, planetId);
  if (threat === 0) return 0.3;
  return (factionHasBase(view, seat, planetId) ? 2 : 1) + Math.min(threat, 6) * 0.3;
}

export const makeLeaderAgent = (seedBase: number): AgentFactory => (seat: FactionId): Agent => {
  const profile = PROFILES[seat] ?? DEFAULT_PROFILE;
  let state = (seedBase ^ hash(seat)) >>> 0;
  const mobilizeMemory: MobilizeMemory = { staged: new Map() };
  return {
    name: `leader:${seat}`,
    planOrder(view, s, all): PlanningAction {
      const legal = placementsOrAll(all);
      const placed = ownPlacedOrders(view, s);
      const budget = spendBudget(view, s);
      const spenders = placed.filter((o) => o.kind !== 'mobilize').length;
      const remainingSpecial = specialCapacityFor(view, s) - countPlacedOrders(view, s, true);
      const opts = { aggression: profile.aggression };
      let best = legal[0]!;
      let bestScore = -Infinity;
      for (const action of legal) {
        let score: number;
        if (action.type === 'skip') score = -1;
        else if (action.kind === 'defend') score = defendScore(view, s, action.planet);
        else {
          const kinds: OrderKind[] = action.star ? ['build', 'mobilize', 'research'] : [action.kind];
          let value = Math.max(...kinds.map((k) => {
            let v = orderValue(view, s, k, action.planet, opts);
            // Diminishing returns: a second order of the same kind on the same planet finds the
            // units already moved / the resources already spent.
            const same = placed.filter((o) => o.planet === action.planet && o.kind === k).length;
            if (same > 0) v = (v > 0 ? v * (k === 'mobilize' ? 0.3 : k === 'build' ? 0.35 : 0.45) ** same : v) - 0.3 * same;
            if (k !== 'mobilize' && spenders >= Math.max(1, budget / 2)) v -= 1;
            if (v > 0) v *= 0.6 + 0.2 * (profile.weight[k] ?? 2);
            if (v > 0 && k === 'build' && !factionHasBase(view, s, action.planet)) v += 0.5 * profile.wantsNewBases;
            if (v > 0 && k === 'mobilize') {
              const planet = view.planets[action.planet];
              if (planet && areasOf(planet).some((a) => a.yields === 'conquest' && !controlsArea(a, s))) v += 0.5 * profile.wantsConquestAreas;
            }
            return v;
          }));
          if (action.star) value += 0.3;
          if (action.special) {
            // Special orders only grant their bonus while the Special Order Pool has room (BW) /
            // within the R&D-module placement cap (base); otherwise the order turns into the
            // Event-card consolation (game.ts `resolveSpecialOrderGate`).
            value += remainingSpecial > 0 ? 0.5 : -0.6;
          }
          // Covering an opponent's order delays it (p.13 "Obstructed Orders" strategy note);
          // stack ownership is public, the covered order's kind is not.
          const top = view.planets[action.planet]?.orderStack[0];
          if (top && top.faction !== s && !isTeammate(view, s, top.faction)) value += 0.3;
          score = value;
        }
        const r = nextRandom(state); state = r.state;
        score += r.value * 0.25; // small jitter to break ties / avoid fully deterministic play
        if (score > bestScore) { bestScore = score; best = action; }
      }
      return best;
    },
    chooseOption(view, s, context, options): string | undefined {
      const opts = { aggression: profile.aggression };
      if (context === 'execute-order') {
        // Reveal the most useful visible order first; uncovering another own order is a bonus.
        let pick: string | undefined; let bestScore = -Infinity;
        for (const o of options) {
          const stack = view.planets[o.id]?.orderStack ?? [];
          const top = stack[0];
          if (!top || top.faction !== s) continue;
          const kinds: OrderKind[] = top.star ? ['build', 'mobilize', 'research'] : [top.kind];
          const score = Math.max(...kinds.map((k) => orderValue(view, s, k, o.id, opts))) + (stack[1]?.faction === s ? 0.4 : 0);
          if (score > bestScore) { bestScore = score; pick = o.id; }
        }
        return pick;
      }
      if (context.startsWith('event-card-option:')) {
        // "it is often desirable to take an Event card instead of executing that order's abilities"
        // (p.13 tip) — exactly when the revealed order would achieve nothing now.
        const [, kind, planetId] = context.split(':');
        const kinds: OrderKind[] = kind === 'star' ? ['build', 'mobilize', 'research'] : [kind as OrderKind];
        const value = Math.max(...kinds.map((k) => orderValue(view, s, k, planetId!, opts)));
        return value <= 0.15 ? 'event' : 'execute';
      }
      return undefined;
    },
    chooseMobilizeTarget(view, s, planetId, candidates): string {
      const ownMovers = moversFor(view, s, planetId);
      const controlFractionByPlanet = new Map<string, number>();
      for (const c of candidates) {
        if (controlFractionByPlanet.has(c.planetId)) continue;
        const p = view.planets[c.planetId];
        const areas = p ? areasOf(p) : [];
        const controlled = areas.filter((a) => controlsArea(a, s)).length;
        controlFractionByPlanet.set(c.planetId, areas.length > 0 ? controlled / areas.length : 0);
      }
      let best = candidates[0]!;
      let bestScore = -Infinity;
      for (const c of candidates) {
        const score = scoreMobilizeCandidate(profile, c, ownMovers, controlFractionByPlanet.get(c.planetId) ?? 0);
        if (score > bestScore) { bestScore = score; best = c; }
      }
      return best.areaId;
    },
    chooseMobilizeMove(view, s, planetId, ctx): string {
      return chooseMobilizeMove(view, s, planetId, ctx, profile.aggression, mobilizeMemory);
    },
    chooseCombatCard(_view, _s, _unitType, candidates): string {
      return chooseCombatCard(profile, candidates);
    },
    chooseSkirmishPairing(_view, _s, ctx): number[] {
      return chooseSkirmishPairing(ctx);
    },
    // Support assignment: no per-skirmish composition is exposed to this hook (only eligible
    // skirmish indices), so a targeted heuristic isn't possible; instead spread support across
    // eligible skirmishes via the agent's own seeded jitter rather than always stacking it on
    // the first eligible one (the old engine default), giving a better chance that more than one
    // skirmish benefits from a support boost.
    chooseSupportAssignment(_view, _s, _unitType, eligible, targetable): number {
      // Only a skirmish whose opposing front-line unit it can target gets its support value.
      const pool = targetable && targetable.length > 0 ? targetable : eligible;
      if (pool.length <= 1) return pool[0]!;
      const r = nextRandom(state); state = r.state;
      return pool[Math.floor(r.value * pool.length)]!;
    },
    chooseBuildUnit(_view, _s, _planetId, candidates: UnitBuildCandidate[]): string {
      return chooseBuildUnit(profile, candidates);
    },
    chooseRetreatTarget(_view, _s, ctx: RetreatContext, candidates: RetreatCandidate[]): string {
      return chooseRetreatTarget(ctx, candidates);
    },
  };
};
