// AI telemetry (spec/ai.md §4 acceptance): each leader agent should win significantly more
// than randomAgent over a seeded batch, and never emit an illegal action (asserted by the
// engine's own legalPlanningActions gate — any illegal action throws inside placeOrder).
import type { FactionId } from '../src/engine/types';
import { playGame } from './headless';
import { makeRandomAgent } from '../src/ai/baseline';
import { makeLeaderAgent } from '../src/ai/leader';

const ALL: FactionId[] = ['raynor', 'mengsk', 'tassadar', 'aldaris', 'kerrigan', 'overmind'];
const GAMES = 60;

function runBatch(agentFactory: (seed: number) => ReturnType<typeof makeLeaderAgent>): Record<string, number> {
  const wins: Record<string, number> = Object.fromEntries(ALL.map((f) => [f, 0]));
  for (let g = 0; g < GAMES; g++) {
    const seed = 5000 + g;
    const result = playGame('base+bw', ALL, seed, agentFactory(seed), 80);
    const winners = Array.isArray(result.winner) ? result.winner : result.winner === 'none' ? [] : [result.winner];
    for (const w of winners) wins[w] = (wins[w] ?? 0) + 1 / winners.length;
  }
  return wins;
}

console.log(`--- ${GAMES} games, all 6 factions, random agents ---`);
const randomWins = runBatch(makeRandomAgent);
console.log(randomWins);

console.log(`\n--- ${GAMES} games, all 6 factions, leader agents ---`);
const leaderWins = runBatch(makeLeaderAgent);
console.log(leaderWins);

const randomMax = Math.max(...Object.values(randomWins));
const leaderSpread = Math.max(...Object.values(leaderWins)) - Math.min(...Object.values(leaderWins));
console.log(`\nrandom-agent max share: ${randomMax}/${GAMES} (expect ~uniform ~${GAMES / 6})`);
console.log(`leader-agent win spread across factions: ${leaderSpread}/${GAMES} (expect differentiation, not uniform)`);
