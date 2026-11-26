import type { FactionId, GameState } from '../engine/types';

export default function LogPanel({ game, viewers = [] }: { game: GameState; viewers?: FactionId[] }) {
  const entries = game.log.slice(-40).reverse();
  return (
    <div className="log-panel">
      <h2>Log</h2>
      <ul className="log-list">
        {entries.map((e, i) => (
          <li key={i}>
            <span className="log-tag">r{e.round}/{e.phase}{e.seat ? ` ${e.seat}` : ''}</span> {e.publicMsg && !(e.seat && viewers.includes(e.seat)) ? e.publicMsg : e.msg}
          </li>
        ))}
      </ul>
    </div>
  );
}
