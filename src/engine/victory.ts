// Victory checks (spec/factions §objectives, root §2 victory paths): Elimination, Normal
// (conquest-point), Special and End-game ("The End Draws Near") victories, each with the full
// p.17 tiebreaker chain (`breakTies`) and Team Play aggregation.
import type { GameState, FactionId, Outcome } from './types';
import { areasOf, controlsArea, isTeammate } from './board';
import { EVENT_CARDS } from '../data/decks/eventCards';
import { SV_LEADERSHIP_CARD_ID } from '../data/decks/leadershipCards';

const EVENT_STAGE_BY_ID = new Map(EVENT_CARDS.map((c) => [c.id, c.stage]));

export function activeFactions(s: GameState): FactionId[] {
  return s.turnOrder.filter((id) => !s.factions[id]!.eliminated);
}

// Team Play variant (StarCraft_rules.pdf.txt "Team Play Variant"): groups every seat into its
// team (in turnOrder order, each team listed once, at its first member's position). In standard
// (non-team) games, returns each seat as its own singleton "team" so all victory logic below can
// share one code path without special-casing team vs. solo play.
function teamGroups(s: GameState): FactionId[][] {
  if (!s.teams) return s.turnOrder.map((id) => [id]);
  const seen = new Set<number>();
  const groups: FactionId[][] = [];
  for (const id of s.turnOrder) {
    const team = s.teams[id];
    if (team === undefined || seen.has(team)) continue;
    seen.add(team);
    groups.push(s.turnOrder.filter((other) => s.teams![other] === team));
  }
  return groups;
}

function teamConquest(s: GameState, team: FactionId[]): number {
  return team.reduce((n, id) => n + s.factions[id]!.conquest, 0);
}

// "Count the total number of resources, not the number of Resource cards" (p.17): the printed
// resource values of every Resource card a player holds (area cards still in play + permanent).
export function totalResources(s: GameState, seat: FactionId): number {
  const f = s.factions[seat]!;
  return [...Object.values(f.resourceCards), ...f.permanentResources]
    .filter((c) => c.depletion !== 'depleted').reduce((n, c) => n + c.capacity, 0);
}

function basesInPlay(s: GameState, seat: FactionId): number {
  let n = 0;
  for (const p of Object.values(s.planets)) for (const a of areasOf(p)) if (a.base === seat) n += 1;
  return n;
}

// Tiebreaker chain (StarCraft_rules.pdf.txt p.17 "Normal Victory"): "the tying player with the
// most total resources (gas and minerals) wins ... If there is still a tie, the tying player who
// controls the most areas wins ... the most bases in play ... the most workers in the worker pool
// area of his Faction Sheet ... In the unlikely event that there is still a tie, the tied players
// share a victory." Team Play: "For each tiebreaker, combine both team members' relevant elements
// (resources, territories, bases, or workers)". Callers have already narrowed `tied` by conquest
// points (the first criterion of every victory type).
export function breakTies(s: GameState, tied: FactionId[][]): FactionId[][] {
  const sum = (team: FactionId[], fn: (id: FactionId) => number) => team.reduce((n, id) => n + fn(id), 0);
  const criteria: ((team: FactionId[]) => number)[] = [
    (t) => sum(t, (id) => totalResources(s, id)),
    (t) => sum(t, (id) => areasControlled(s, id)),
    (t) => sum(t, (id) => basesInPlay(s, id)),
    (t) => sum(t, (id) => s.factions[id]!.workerPool),
  ];
  let left = tied;
  for (const c of criteria) {
    if (left.length <= 1) break;
    const best = Math.max(...left.map(c));
    left = left.filter((t) => c(t) === best);
  }
  return left;
}

function winnerOf(teams: FactionId[][]): FactionId | FactionId[] {
  const ids = teams.flat();
  return ids.length === 1 ? ids[0]! : ids;
}

// "The game ends when one or more teams have accumulated a collective total of 30 or more
// conquest points... increased to 40 [if Aldaris is playing], except the Aldaris team, which
// must only accumulate 30." In standard (non-team) play this degenerates to the existing
// per-seat 15/20 thresholds (Aldaris raises rivals' threshold from 15 to 20).
// House rule 'aldaris-balanced' (see types.ts `HouseRuleId`) disables this exception entirely.
// Brood War: Aldaris' raised threshold and End Draws Near win are printed on his "Predestined"
// Special Victory Leadership card ("The number of conquest points needed for each opponent to win
// is raised from 15 to 20. When two or more 'The End Draws Near' Event cards are played, you win
// the game.") — they apply only if he chose it (sc_bw_rules.pdf.txt p.17: without his Special
// Victory card a player "will only be able to win the game by collecting enough conquest points").
function aldarisPredestined(s: GameState): boolean {
  const f = s.factions['aldaris' as FactionId];
  if (!f || f.eliminated) return false;
  if (s.mode !== 'base+bw') return true;
  return f.leadership?.inPlay.includes(SV_LEADERSHIP_CARD_ID.aldaris ?? '') ?? false;
}

export function normalThreshold(s: GameState, seat: FactionId): number {
  const aldarisInPlay = aldarisPredestined(s);
  if (!aldarisInPlay || s.houseRules?.includes('aldaris-balanced')) return s.teams ? 30 : 15;
  const aldarisTeam = s.teams ? s.teams[seat] === s.teams['aldaris' as FactionId] : seat === 'aldaris';
  if (aldarisTeam) return s.teams ? 30 : 15;
  return s.teams ? 40 : 20;
}

export function checkVictory(s: GameState): Outcome {
  const groups = teamGroups(s);
  const aliveGroups = groups.filter((team) => team.some((id) => !s.factions[id]!.eliminated));

  // Elimination victory: all but one team (or, in standard play, all but one faction) eliminated.
  if (aliveGroups.length === 1) {
    const team = aliveGroups[0]!;
    return { over: true, kind: 'elimination', winner: team.length === 1 ? team[0]! : team };
  }

  // Normal victory: any team's (or, in standard play, any faction's) collective conquest at/above
  // its threshold; ties broken by conquest total, then the p.17 tiebreaker chain.
  const reached = aliveGroups.filter((team) => teamConquest(s, team) >= normalThreshold(s, team[0]!));
  if (reached.length > 0) {
    const best = Math.max(...reached.map((team) => teamConquest(s, team)));
    const winners = breakTies(s, reached.filter((team) => teamConquest(s, team) === best));
    return { over: true, kind: 'normal', winner: winnerOf(winners) };
  }

  return { over: false };
}

// Step 7 "Check for Special Victory" (p.15/17).
//
// stAGe iii restriCtion (StarCraft_rules.pdf.txt): "Most special victory objectives specify
// that they may only be fulfilled during Stage III of the game... if the top card on the Event
// deck is a Stage I or Stage II Event card, play continues normally, even if a player has
// otherwise fulfilled his special victory objective." Aldaris is the sole exception (handled
// separately by checkEndgameVictory) and is unaffected by this gate.
//
// Six of six factions' objectives are implemented, each cross-confirmed by at least two
// independent sources beyond this project's own extracted rulebook text:
// - Overmind: "control bases on three different planets" — directly confirmed in the rulebook
//   itself (StarCraft_rules.pdf.txt:3490-3494, the Team Play example).
// - Jim Raynor: "control six areas containing gas and/or minerals" (including depleted areas)
//   — confirmed verbatim in the official FFG FAQ/Errata (docs/manuals/scbw_faq.pdf.txt,
//   "Jim Raynor needs to control six areas containing gas and/or minerals"), matching
//   docs/manuals/strategy_guide.pdf.txt ("The six areas can be taken...").
// - Queen of Blades (Kerrigan): "control three areas containing conquest points" — confirmed
//   verbatim in the official FFG FAQ/Errata (which also gives the reduced-requirement rule
//   below), matching the strategy guide ("A New Power Rising: ...holding three CP-areas").
// - Arcturus Mengsk: "control all areas on two different planets" — cross-confirmed by the
//   strategy guide ("Terran Dominion: ...control two planets entirely") and independent BGG
//   community reference (thread 246217), consistent wording from two independent sources.
// - Tassadar ("Domination"): "control more areas on the board than any other single player"
//   once Stage III is active — owner-supplied, cross-referenced community summary (no absolute
//   count/majority required, just a strict area-count lead over every other individual player;
//   ties with a teammate in Team Play still disqualify per "any other single player").
function basesOnDistinctPlanets(s: GameState, seat: FactionId): number {
  let count = 0;
  for (const p of Object.values(s.planets)) {
    if (areasOf(p).some((a) => a.base === seat)) count += 1;
  }
  return count;
}

function resourceAreasControlled(s: GameState, seat: FactionId): number {
  let count = 0;
  for (const p of Object.values(s.planets)) {
    for (const a of areasOf(p)) {
      if ((a.yields === 'minerals' || a.yields === 'gas') && controlsArea(a, seat)) count += 1;
    }
  }
  return count;
}

// FFG FAQ: "If a player controls every area of the required type, then he is considered to
// have enough areas" — e.g. with only two conquest-point areas on the board, Kerrigan needs
// just those two, not three.
function conquestAreasControlled(s: GameState, seat: FactionId): { controlled: number; needed: number } {
  let total = 0; let controlled = 0;
  for (const p of Object.values(s.planets)) {
    for (const a of areasOf(p)) {
      // Tactical Mastery's special conquest point tokens make an area "provide conquest points".
      if (a.yields !== 'conquest' && !a.specialConquest) continue;
      total += 1;
      if (controlsArea(a, seat)) controlled += 1;
    }
  }
  return { controlled, needed: Math.min(3, total) };
}

function planetsFullyControlled(s: GameState, seat: FactionId): number {
  let count = 0;
  for (const p of Object.values(s.planets)) {
    const areas = areasOf(p);
    if (areas.length > 0 && areas.every((a) => controlsArea(a, seat))) count += 1;
  }
  return count;
}

// Tassadar ("Domination"): "control more areas on the board than any other single player" once
// Stage III is active — a strict majority-of-areas count (not conquest points, not an absolute
// area total), so capturing one area from a rival is a two-point swing (own count +1, theirs
// -1). Ties with any other individual player (including a teammate in Team Play — the objective
// reads "any other single player", not "any other team") disqualify.
function areasControlled(s: GameState, seat: FactionId): number {
  let count = 0;
  for (const p of Object.values(s.planets)) {
    for (const a of areasOf(p)) if (controlsArea(a, seat)) count += 1;
  }
  return count;
}

function isStageIII(s: GameState): boolean {
  const topId = s.eventDraw[0];
  if (topId === undefined) return false;
  return EVENT_STAGE_BY_ID.get(topId) === 3;
}

// "Team Play -- Special Victory": "If either member of a team achieves its special victory
// objective, the players win as a team." Ties (2+ teams qualifying simultaneously) break on
// each tying team's total conquest points (sum of both members), then "use the tiebreakers
// listed under 'Normal Victory'" (`breakTies`). In standard play this degenerates to the
// per-faction tiebreak.
export const SPECIAL_VICTORY_TEXT: Partial<Record<FactionId, string>> = {
  overmind: 'a base on at least 3 different planets',
  raynor: 'controls at least 6 areas containing minerals and/or gas',
  kerrigan: 'controls the required conquest-point areas',
  mengsk: 'controls every area on 2 planets',
  tassadar: 'controls more areas than each individual opponent',
};

export function checkSpecialVictory(s: GameState): Outcome {
  if (!isStageIII(s)) return { over: false };
  const alive = activeFactions(s);
  // Leadership gate (base+bw only, sc_bw_rules.pdf.txt p.17): "If a player does not choose his
  // 'Special Victory' Leadership card at the start of the game, then he will only be able to
  // win the game by collecting enough conquest points" — a faction without its SV Leadership
  // card in play cannot qualify for its Special Victory objective at all, regardless of the
  // board state. Base-only games have no Leadership cards, so this gate never applies there.
  const hasSvCard = (id: FactionId) => {
    if (s.mode !== 'base+bw') return true;
    const cardId = SV_LEADERSHIP_CARD_ID[id];
    if (!cardId) return true; // faction has no SV Leadership card defined (e.g. Aldaris — see note below)
    return s.factions[id]!.leadership?.inPlay.includes(cardId) ?? false;
  };
  const qualifies = (id: FactionId) => {
    if (!hasSvCard(id)) return false;
    if (id === 'overmind') return basesOnDistinctPlanets(s, id) >= 3;
    if (id === 'raynor') return resourceAreasControlled(s, id) >= 6;
    if (id === 'kerrigan') {
      const { controlled, needed } = conquestAreasControlled(s, id);
      return controlled >= needed;
    }
    if (id === 'mengsk') return planetsFullyControlled(s, id) >= 2;
    if (id === 'tassadar') {
      const mine = areasControlled(s, id);
      // "You control more areas than each individual opponent" (teammates are not opponents).
      return mine > 0 && alive.every((other) => other === id || isTeammate(s, id, other) || mine > areasControlled(s, other));
    }
    return false;
  };
  const groups = teamGroups(s);
  const winningTeams = groups.filter((team) => team.some((id) => alive.includes(id) && qualifies(id)));
  if (winningTeams.length === 0) return { over: false };
  const best = Math.max(...winningTeams.map((team) => teamConquest(s, team)));
  const top = breakTies(s, winningTeams.filter((team) => teamConquest(s, team) === best));
  return { over: true, kind: 'special', winner: winnerOf(top) };
}

// Step 8 "Play Event Cards" End-game Victory (p.18): if 2+ "The End Draws Near" cards sit in
// the common play area at the end of Step 8, the game ends immediately. Aldaris exception
// (p.18 sidebar): if Aldaris is in play, only Aldaris can win this way, regardless of conquest.
// Otherwise "the player with the most conquest points wins. If two or more players are tied for
// conquest points, use the tiebreakers listed under 'Normal Victory' on page 17" (`breakTies`).
// "Team Play -- End-game Victory": "The team with the most total conquest points... is the
// winner. Exception: If the Aldaris faction is playing, then Aldaris' team automatically wins."
export function checkEndgameVictory(s: GameState): Outcome {
  if (s.endDrawsNear < 2) return { over: false };
  const alive = activeFactions(s);
  const aldaris = aldarisPredestined(s) ? alive.find((id) => id === 'aldaris') : undefined;
  if (aldaris && !s.houseRules?.includes('aldaris-balanced')) {
    const team = s.teams ? teamGroups(s).find((t) => t.includes(aldaris))! : [aldaris];
    return { over: true, kind: 'endgame', winner: team.length === 1 ? team[0]! : team };
  }
  const groups = teamGroups(s).filter((team) => team.some((id) => alive.includes(id)));
  const best = Math.max(...groups.map((team) => teamConquest(s, team)));
  const winners = breakTies(s, groups.filter((team) => teamConquest(s, team) === best));
  return { over: true, kind: 'endgame', winner: winnerOf(winners) };
}
