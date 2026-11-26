// CLI entry: run a batch of headless games and print a summary. `npm run sim`.
import { playGame } from './headless';
import { makeRandomAgent } from '../src/ai/baseline';
import type { FactionId, Mode } from '../src/engine/types';

const mode = (process.argv[2] as Mode) ?? 'base';
const games = Number(process.argv[3] ?? 20);
const seats: FactionId[] = ['raynor', 'tassadar', 'overmind'];

const wins: Record<string, number> = {};
let totalRounds = 0;

for (let g = 0; g < games; g++) {
  const res = playGame(mode, seats, 1000 + g, makeRandomAgent(g + 1));
  const w = Array.isArray(res.winner) ? res.winner.join('+') : res.winner;
  wins[w] = (wins[w] ?? 0) + 1;
  totalRounds += res.rounds;
  if (g === 0) {
    console.log(`sample game 0 → winner=${w}, rounds=${res.rounds}`);
    for (const line of res.logTail) console.log('   ' + line);
  }
}

console.log(`\n${games} games (${mode}) — avg rounds ${(totalRounds / games).toFixed(1)}`);
console.log('wins:', wins);
