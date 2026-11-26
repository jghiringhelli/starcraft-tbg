// Stress harness (dev-only): exercises every mode × seat-count combination with
// several seeds, catching exceptions/invariant breaks that a single `npm run sim`
// batch (fixed seat count) would miss. Not part of the acceptance suite.
import type { Mode, FactionId } from '../src/engine/types';
import { playGame } from './headless';
import { makeLeaderAgent } from '../src/ai/leader';

const ALL: FactionId[] = ['raynor', 'mengsk', 'tassadar', 'aldaris', 'kerrigan', 'overmind'];
const MODES: Mode[] = ['base', 'base+bw'];

function combos(n: number): FactionId[][] {
  // A handful of representative n-faction subsets (not exhaustive C(6,n), enough for coverage).
  const out: FactionId[][] = [];
  out.push(ALL.slice(0, n));
  out.push([...ALL].reverse().slice(0, n));
  if (n >= 2) out.push([ALL[0]!, ALL[5]!, ...ALL.slice(1, n - 1)].slice(0, n));
  return out;
}

let failures = 0;
let games = 0;
for (const mode of MODES) {
  for (let n = 2; n <= 6; n++) {
    for (const seats of combos(n)) {
      for (const seed of [1, 2, 3, 42]) {
        games++;
        try {
          const result = playGame(mode, seats, seed, makeLeaderAgent(seed), 60);
          if (result.winner === 'none') {
            console.log(`[no-winner] mode=${mode} n=${n} seats=${seats.join(',')} seed=${seed} rounds=${result.rounds}`);
          }
        } catch (e) {
          failures++;
          console.error(`[FAIL] mode=${mode} n=${n} seats=${seats.join(',')} seed=${seed}:`, (e as Error).message);
        }
      }
    }
  }
}

console.log(`\n${games} games run, ${failures} failures.`);
process.exit(failures ? 1 : 0);
