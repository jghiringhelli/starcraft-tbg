// Ad-hoc full-game playthroughs (dev-only, not part of the acceptance suite): drives complete
// games — winner or bust — across a spread of seat counts, team configurations (rulebook Team
// Play Variant: 4 or 6 players, teams of exactly two), and both modes, using the per-leader AI
// (src/ai/leader.ts) for realistic play. Prints a full summary per game for manual review.
import type { FactionId, Mode, HouseRuleId } from '../src/engine/types';
import { playGame } from './headless';
import { makeLeaderAgent } from '../src/ai/leader';

interface Scenario {
  label: string;
  mode: Mode;
  seats: FactionId[];
  teams?: FactionId[][];
  houseRules?: HouseRuleId[];
  seed: number;
}

const SCENARIOS: Scenario[] = [
  { label: '2p FFA (base)', mode: 'base', seats: ['raynor', 'overmind'], seed: 101 },
  { label: '3p FFA (base)', mode: 'base', seats: ['raynor', 'tassadar', 'overmind'], seed: 102 },
  { label: '4p FFA (base)', mode: 'base', seats: ['raynor', 'mengsk', 'tassadar', 'overmind'], seed: 103 },
  {
    label: '4p FFA (base+bw, incl. Aldaris/Kerrigan)', mode: 'base+bw',
    seats: ['raynor', 'mengsk', 'aldaris', 'kerrigan'], seed: 104,
  },
  {
    label: '5p FFA (base+bw)', mode: 'base+bw',
    seats: ['raynor', 'mengsk', 'tassadar', 'aldaris', 'overmind'], seed: 105,
  },
  {
    label: '6p FFA (base+bw, all leaders)', mode: 'base+bw',
    seats: ['raynor', 'mengsk', 'tassadar', 'aldaris', 'kerrigan', 'overmind'], seed: 106,
  },
  {
    label: '4p Team Play 2v2 (base)', mode: 'base',
    seats: ['raynor', 'mengsk', 'tassadar', 'overmind'],
    teams: [['raynor', 'tassadar'], ['mengsk', 'overmind']], seed: 107,
  },
  {
    label: '4p Team Play 2v2 (base+bw, Aldaris/Kerrigan on opposing teams)', mode: 'base+bw',
    seats: ['raynor', 'mengsk', 'aldaris', 'kerrigan'],
    teams: [['raynor', 'aldaris'], ['mengsk', 'kerrigan']], seed: 108,
  },
  {
    // Rulebook: 6-player Team Play is THREE teams of exactly two (not two teams of three) —
    // "the game is played with two or three teams (again, of two players each)".
    label: '6p Team Play — 3 teams of 2 (base+bw, all leaders)', mode: 'base+bw',
    seats: ['raynor', 'mengsk', 'tassadar', 'aldaris', 'kerrigan', 'overmind'],
    teams: [['raynor', 'aldaris'], ['mengsk', 'kerrigan'], ['tassadar', 'overmind']], seed: 109,
  },
  {
    label: '6p Team Play — 3 teams of 2 (base+bw, aldaris-balanced house rule)', mode: 'base+bw',
    seats: ['raynor', 'mengsk', 'tassadar', 'aldaris', 'kerrigan', 'overmind'],
    teams: [['raynor', 'aldaris'], ['mengsk', 'kerrigan'], ['tassadar', 'overmind']],
    houseRules: ['aldaris-balanced'], seed: 110,
  },
];

let failures = 0;
for (const sc of SCENARIOS) {
  console.log(`\n=== ${sc.label} — seats=[${sc.seats.join(', ')}]${sc.teams ? ` teams=${sc.teams.map((t) => t.join('+')).join(' vs ')}` : ''} seed=${sc.seed} ===`);
  try {
    const result = playGame(sc.mode, sc.seats, sc.seed, makeLeaderAgent(sc.seed), 100, sc.teams, sc.houseRules);
    const winner = Array.isArray(result.winner) ? result.winner.join(' + ') : result.winner;
    console.log(`winner: ${winner}  |  rounds: ${result.rounds}`);
    console.log('conquest:', result.conquest);
    console.log('final log:');
    for (const line of result.logTail) console.log('   ' + line);
    if (result.winner === 'none') {
      console.log(`[WARN] no winner within round cap`);
    }
  } catch (e) {
    failures++;
    console.error(`[FAIL] ${sc.label}:`, (e as Error).stack ?? (e as Error).message);
  }
}

console.log(`\n${SCENARIOS.length} full games attempted, ${failures} failures.`);
process.exit(failures ? 1 : 0);
