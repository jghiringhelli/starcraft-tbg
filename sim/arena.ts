// Head-to-head AI arena: one candidate agent family vs. a baseline family, with seats swapped
// every game so faction strength cancels out. Usage:
//   npx tsx sim/arena.ts [games=40] [baseline=random|greedy|leader] [mode=base|base+bw] [players=2]
// Prints the candidate's share of wins (ties split) — 1/players is parity.
import type { FactionId, Mode } from '../src/engine/types';
import type { AgentFactory } from '../src/ai/types';
import { playGame } from './headless';
import { makeRandomAgent, makeGreedyAgent } from '../src/ai/baseline';
import { makeLeaderAgent } from '../src/ai/leader';

const GAMES = Number(process.argv[2] ?? 40);
const BASE = (process.argv[3] ?? 'random') as 'random' | 'greedy' | 'leader';
const MODE = (process.argv[4] ?? 'base+bw') as Mode;
const PLAYERS = Number(process.argv[5] ?? 2);

const POOL: FactionId[] = MODE === 'base'
  ? ['raynor', 'mengsk', 'tassadar', 'aldaris', 'kerrigan', 'overmind']
  : ['raynor', 'mengsk', 'tassadar', 'aldaris', 'kerrigan', 'overmind'];

function baseline(seed: number): AgentFactory {
  if (BASE === 'greedy') return makeGreedyAgent();
  if (BASE === 'leader') return makeLeaderAgent(seed + 777);
  return makeRandomAgent(seed);
}

let candWins = 0; let decided = 0; let rounds = 0;
const perFaction: Record<string, { games: number; wins: number }> = {};
for (let g = 0; g < GAMES; g++) {
  const seed = 9000 + g;
  const rot = [...POOL.slice(g % POOL.length), ...POOL.slice(0, g % POOL.length)];
  const seats = PLAYERS === 2 ? [rot[0]!, rot[(1 + Math.floor(g / POOL.length)) % 5 + 1 > 5 ? 1 : (1 + Math.floor(g / POOL.length)) % 5 + 1]!] : rot.slice(0, PLAYERS);
  const cand = seats[g % PLAYERS]!;
  const leader = makeLeaderAgent(seed);
  const base = baseline(seed);
  const factory: AgentFactory = (seat) => (seat === cand ? leader(seat) : base(seat));
  const r = playGame(MODE, seats, seed, factory, 40);
  const winners = Array.isArray(r.winner) ? r.winner : r.winner === 'none' ? [] : [r.winner];
  const pf = (perFaction[cand] ??= { games: 0, wins: 0 });
  pf.games++;
  rounds += r.rounds;
  if (process.env.VERBOSE) console.log(g, seats.join(','), 'cand', cand, 'won', winners.join(','), 'r', r.rounds, JSON.stringify(r.conquest), '\n   ', r.logTail.slice(-3).join('\n    '));
  if (winners.length) {
    decided++;
    if (winners.includes(cand)) { candWins += 1 / winners.length; pf.wins += 1 / winners.length; }
  }
}
console.log(`leader vs ${BASE} (${MODE}, ${PLAYERS}p, ${GAMES} games): leader won ${candWins.toFixed(1)}/${decided} decided`
  + ` = ${(100 * candWins / Math.max(1, decided)).toFixed(0)}% (parity ${(100 / PLAYERS).toFixed(0)}%), avg rounds ${(rounds / GAMES).toFixed(1)}`);
console.log(Object.entries(perFaction).map(([f, v]) => `${f} ${v.wins.toFixed(1)}/${v.games}`).join('  '));
