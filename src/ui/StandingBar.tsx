// Global HUD: each faction's progress toward the normal-victory conquest
// threshold (spec root §2 victory paths). This is the "how close is anyone to
// winning right now" readout every player needs at a glance — analogous to
// meq's CounterBar story-track visualization. Aldaris raises rivals'
// threshold to 20 (src/engine/victory.ts normalThreshold); the bar reflects
// each faction's own effective threshold, not a fixed constant.
//
// Team Play (docs/spec/team-play.md): when `game.teams` is set, conquest
// counts torward the SAME team total (rulebook: a team shares one victory),
// so rows are grouped under a "Team A / Team B / …" heading with an
// aggregate progress bar, instead of one flat per-faction list.
import type { FactionId, GameState } from '../engine/types';
import { CATALOG, normalThreshold } from '../engine/index';

const RACE_COLOR: Record<string, string> = {
  terran: 'var(--color-terran)', protoss: 'var(--color-protoss)', zerg: 'var(--color-zerg)',
};

function FactionRow({ game, fid }: { game: GameState; fid: FactionId }) {
  const f = game.factions[fid]!;
  const def = CATALOG.factions[fid]!;
  const threshold = normalThreshold(game, fid);
  const pct = Math.min(100, Math.round((f.conquest / threshold) * 100));
  return (
    <div className={`standing-row ${f.eliminated ? 'is-eliminated' : ''}`} title={`${def.leader}: ${f.conquest} / ${threshold} conquest`}>
      <span className="standing-row__name">{def.leader}</span>
      <div className="standing-row__track">
        <div className="standing-row__fill" style={{ width: `${pct}%`, background: RACE_COLOR[def.race] }} />
      </div>
      <span className="standing-row__value">{f.eliminated ? 'out' : `${f.conquest}/${threshold}`}</span>
    </div>
  );
}

export default function StandingBar({ game }: { game: GameState }) {
  if (!game.teams) {
    return (
      <div className="standing-bar">
        {game.turnOrder.map((fid) => <FactionRow key={fid} game={game} fid={fid} />)}
      </div>
    );
  }
  // Group turnOrder seats by team index, preserving each team's own internal order.
  const byTeam = new Map<number, FactionId[]>();
  for (const fid of game.turnOrder) {
    const t = game.teams[fid];
    if (t === undefined) continue;
    (byTeam.get(t) ?? byTeam.set(t, []).get(t)!).push(fid);
  }
  return (
    <div className="standing-bar standing-bar--teams">
      {[...byTeam.entries()].sort(([a], [b]) => a - b).map(([t, members]) => {
        const threshold = normalThreshold(game, members[0]!); // shared across a team
        const teamConquest = members.reduce((n, fid) => n + game.factions[fid]!.conquest, 0);
        const pct = Math.min(100, Math.round((teamConquest / threshold) * 100));
        return (
          <div key={t} className={`standing-team standing-team--${t}`}>
            <div className="standing-row standing-row--team-total" title={`Team ${String.fromCharCode(65 + t)}: ${teamConquest} / ${threshold} combined conquest`}>
              <span className="standing-row__name">Team {String.fromCharCode(65 + t)}</span>
              <div className="standing-row__track">
                <div className="standing-row__fill" style={{ width: `${pct}%` }} />
              </div>
              <span className="standing-row__value">{teamConquest}/{threshold}</span>
            </div>
            {members.map((fid) => <FactionRow key={fid} game={game} fid={fid} />)}
          </div>
        );
      })}
    </div>
  );
}

