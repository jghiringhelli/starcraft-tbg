// Game-over banner with the final standing (conquest, bases, resources, workers) and the
// notices of eliminated factions ("A player with no bases and no units on the board is
// eliminated", StarCraft_rules.pdf.txt p.12) so nobody has to dig through the log.
import { useEffect, useRef } from 'react';
import type { FactionId, GameState } from '../engine/types';
import { CATALOG } from '../engine/index';
import { normalThreshold } from '../engine/victory';

const KIND_LABEL: Record<string, string> = {
  normal: 'Normal victory (conquest points)',
  special: 'Special victory',
  endgame: 'End of the game (Stage III)',
  elimination: 'All opponents eliminated',
};

function victoryKind(game: GameState): string | undefined {
  const line = [...game.log].reverse().find((l) => l.msg.startsWith('game over ('));
  const kind = line?.msg.slice('game over ('.length).split(')')[0];
  return kind ? KIND_LABEL[kind] ?? kind : undefined;
}

function eliminatedRound(game: GameState, seat: FactionId): number | undefined {
  return game.log.find((l) => l.seat === seat && l.msg.startsWith('eliminated'))?.round;
}

export function EliminationNotices({ game }: { game: GameState }) {
  const out = game.turnOrder.filter((fid) => game.factions[fid]!.eliminated);
  if (out.length === 0 || game.winner) return null;
  return (
    <div className="elimination-banner" role="status">
      {out.map((fid) => {
        const r = eliminatedRound(game, fid);
        return (
          <span key={fid}>
            ☠ {CATALOG.factions[fid]?.leader ?? fid} eliminated{r ? ` in round ${r}` : ''}: no bases and no units left on the board.
          </span>
        );
      })}
    </div>
  );
}

export default function GameOverPanel({ game }: { game: GameState }) {
  const ref = useRef<HTMLDivElement>(null);
  const over = !!game.winner;
  useEffect(() => { if (over) ref.current?.scrollIntoView({ block: 'start' }); }, [over]);
  if (!game.winner) return null;
  const winners = new Set<FactionId>(Array.isArray(game.winner) ? game.winner : [game.winner]);
  const kind = victoryKind(game);
  const rows = game.turnOrder.map((fid) => {
    const f = game.factions[fid]!;
    let bases = 0;
    for (const p of Object.values(game.planets)) for (const a of Object.values(p.areas)) if (a.base === fid) bases++;
    const resources = [...Object.values(f.resourceCards), ...f.permanentResources]
      .filter((c) => c.depletion !== 'depleted').reduce((n, c) => n + c.capacity, 0);
    return { fid, f, bases, resources };
  }).sort((a, b) => Number(winners.has(b.fid)) - Number(winners.has(a.fid)) || b.f.conquest - a.f.conquest);
  return (
    <div ref={ref} className="game-over-banner" role="dialog" aria-label="Game over">
      <div className="game-over-banner__title">
        🏆 Game over — {[...winners].map((w) => CATALOG.factions[w]?.leader ?? w).join(' & ')} win{winners.size === 1 ? 's' : ''}
        {kind && <span className="game-over-banner__kind"> · {kind} · round {game.round}</span>}
      </div>
      <table className="game-over-table">
        <thead>
          <tr><th>Faction</th><th>Conquest</th><th>Bases</th><th>Resources</th><th>Workers</th><th /></tr>
        </thead>
        <tbody>
          {rows.map(({ fid, f, bases, resources }) => (
            <tr key={fid} className={winners.has(fid) ? 'is-winner' : ''}>
              <td style={{ color: `var(--color-${fid})` }}>{CATALOG.factions[fid]?.leader ?? fid}{game.teams?.[fid] !== undefined ? ` (team ${game.teams[fid]! + 1})` : ''}</td>
              <td>{f.conquest} / {normalThreshold(game, fid)}</td>
              <td>{bases}</td>
              <td>{resources}</td>
              <td>{f.workerPool + f.unavailableWorkers}</td>
              <td>{f.eliminated ? 'eliminated' : winners.has(fid) ? '🏆' : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
