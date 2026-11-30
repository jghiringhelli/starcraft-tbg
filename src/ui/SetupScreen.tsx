// New-game setup: pick mode (base / base+bw), 2–6 factions, which seat is
// human-controlled, an optional Team Play pairing, and a seed. Mirrors
// games/meq's NewGameSetup panel style.
import { useMemo, useState, useEffect } from 'react';
import type { FactionId, Mode, HouseRuleId } from '../engine/types';
import { CATALOG, LEADERSHIP_CARDS_BY_FACTION_STAGE, pickLeadershipCard } from '../engine/index';
import ArtLoader from './ArtLoader';

const ALL_FACTIONS: FactionId[] = ['raynor', 'mengsk', 'tassadar', 'aldaris', 'kerrigan', 'overmind'];

interface Props {
  onStart: (
    mode: Mode, seats: FactionId[], human: FactionId, seed: number, teams?: FactionId[][],
    houseRules?: HouseRuleId[], stage1LeadershipCardId?: string,
  ) => void;
}

export default function SetupScreen({ onStart }: Props) {
  const [mode, setMode] = useState<Mode>('base+bw');
  const [seats, setSeats] = useState<FactionId[]>(['raynor', 'mengsk', 'tassadar', 'overmind']);
  const [human, setHuman] = useState<FactionId>('raynor');
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e9));
  // Leadership Card, Stage I (base+bw only; sc_bw_rules.pdf.txt p.20/34-35): the one Leadership
  // decision this port can surface before the game state even exists (it's a starting-units/
  // worker choice, not a board-dependent one — see `GalaxySetupScreen`'s in-game equivalent for
  // Stage II/III, chosen once the Event deck reaches that stage). Every other seat still uses
  // the deterministic default (`pickLeadershipCard`) — this only ever answers for `human`.
  const [stage1Pick, setStage1Pick] = useState<string | undefined>(undefined);
  useEffect(() => {
    setStage1Pick(pickLeadershipCard(human, 1)?.id);
  }, [human, mode]);
  // Team Play (StarCraft_rules.pdf.txt "Team Play Variant"): only legal with exactly 4 or 6
  // factions, in pairs. `teamOf[seat]` is a 0-based team index; toggling teamPlay off ignores it.
  const [teamPlay, setTeamPlay] = useState(false);
  const [teamOf, setTeamOf] = useState<Partial<Record<FactionId, number>>>({});
  // Optional variant toggles (types.ts `HouseRuleId`); off by default — fully faithful play.
  const [houseRules, setHouseRules] = useState<Set<HouseRuleId>>(new Set());
  const toggleHouseRule = (id: HouseRuleId) => setHouseRules((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const teamPlayEligible = seats.length === 4 || seats.length === 6;
  const teamCount = seats.length / 2;

  const toggle = (fid: FactionId) => {
    setSeats((prev) => {
      const has = prev.includes(fid);
      if (has && prev.length <= 2) return prev; // min 2 factions
      const next = has ? prev.filter((s) => s !== fid) : [...prev, fid];
      if (has && human === fid) setHuman(next[0]!);
      if (next.length !== 4 && next.length !== 6) setTeamPlay(false);
      return next;
    });
  };

  const setTeam = (fid: FactionId, team: number) => setTeamOf((m) => ({ ...m, [fid]: team }));

  const teams: FactionId[][] | undefined = useMemo(() => {
    if (!teamPlay || !teamPlayEligible) return undefined;
    const groups: FactionId[][] = Array.from({ length: teamCount }, () => []);
    for (const fid of seats) {
      const t = teamOf[fid];
      if (t === undefined || t < 0 || t >= teamCount) return undefined; // incomplete assignment
      groups[t]!.push(fid);
    }
    if (groups.some((g) => g.length !== 2)) return undefined; // must be exactly 2 per team
    return groups;
  }, [teamPlay, teamPlayEligible, teamCount, seats, teamOf]);

  const teamsReady = !teamPlay || !!teams;

  return (
    <div className="setup-screen">
      <header className="app-header">
        <h1>StarCraft: The Board Game</h1>
        <span className="subtitle">unofficial fan port — base + Brood War</span>
      </header>
      <p className="fan-disclaimer">
        Unofficial, non-commercial fan project. Not affiliated with or endorsed by
        Blizzard Entertainment or Fantasy Flight Games. All game content, names, and
        art belong to their respective owners.
      </p>
      <main className="app-main setup-main">
        <section className="panel mode-panel">
          <h2>Mode</h2>
          <div className="mode-grid">
            <button
              type="button"
              className={`mode-card ${mode === 'base' ? 'mode-card--selected' : ''}`}
              onClick={() => setMode('base')}
            >
              <div className="mode-card__title">Base game only</div>
              <div className="hint">StarCraft: The Board Game — core rules, no expansion content.</div>
            </button>
            <button
              type="button"
              className={`mode-card ${mode === 'base+bw' ? 'mode-card--selected' : ''}`}
              onClick={() => setMode('base+bw')}
            >
              <div className="mode-card__title">Base + Brood War expansion</div>
              <div className="hint">Brood War rules: Leadership cards, new units, modules, installations, strategic areas, Defend orders and the Brood War Event and Combat cards.</div>
            </button>
          </div>
        </section>

        <section className="panel">
          <h2>Factions ({seats.length} selected, 2–6)</h2>
          <div className="faction-grid">
            {ALL_FACTIONS.map((fid) => {
              const def = CATALOG.factions[fid]!;
              const on = seats.includes(fid);
              return (
                <label key={fid} className={`faction-toggle faction-toggle--${def.race} ${on ? 'is-on' : ''}`}>
                  <input type="checkbox" checked={on} onChange={() => toggle(fid)} />
                  <span className="faction-toggle__name">{def.leader}</span>
                  <span className="faction-toggle__race">{def.race}</span>
                </label>
              );
            })}
          </div>
        </section>

        <section className="panel">
          <h2>Your seat</h2>
          <div className="radio-group">
            {seats.map((fid) => (
              <label key={fid} className="radio-row">
                <input type="radio" checked={human === fid} onChange={() => setHuman(fid)} />
                {CATALOG.factions[fid]!.leader}
              </label>
            ))}
          </div>
        </section>

        {mode === 'base+bw' && (
          <Stage1Picker seat={human} value={stage1Pick} onChange={setStage1Pick} />
        )}

        <section className="panel">
          <h2>Team Play</h2>
          {teamPlayEligible ? (
            <>
              <label className="radio-row">
                <input type="checkbox" checked={teamPlay} onChange={(e) => setTeamPlay(e.target.checked)} />
                Play in {teamCount} teams of 2 (rulebook Team Play Variant — teammates can't attack
                or move into each other's areas; team shares a victory)
              </label>
              {teamPlay && (
                <div className="team-grid">
                  {seats.map((fid) => (
                    <div key={fid} className="team-grid__row">
                      <span className="team-grid__name">{CATALOG.factions[fid]!.leader}</span>
                      <select
                        value={teamOf[fid] ?? ''}
                        onChange={(e) => setTeam(fid, Number(e.target.value))}
                      >
                        <option value="" disabled>team…</option>
                        {Array.from({ length: teamCount }, (_, t) => (
                          <option key={t} value={t}>Team {String.fromCharCode(65 + t)}</option>
                        ))}
                      </select>
                    </div>
                  ))}
                  {!teamsReady && <p className="hint">Assign exactly 2 factions to each team.</p>}
                </div>
              )}
            </>
          ) : (
            <p className="hint">Team Play needs exactly 4 or 6 factions (currently {seats.length}).</p>
          )}
        </section>

        <section className="panel">
          <h2>House Rules (optional)</h2>
          <p className="hint">
            Off by default — every printed rule applies as-is. These are well-known, clearly
            labeled community variants you can opt into; they never invent new mechanics, only
            relax/replace an existing printed exception.
          </p>
          <label className={`radio-row ${seats.includes('aldaris') ? '' : 'is-disabled'}`}>
            <input
              type="checkbox"
              checked={houseRules.has('aldaris-balanced')}
              disabled={!seats.includes('aldaris')}
              onChange={() => toggleHouseRule('aldaris-balanced')}
            />
            Aldaris Balanced Variant — removes Aldaris's two special-victory exceptions (rivals'
            15→20 conquest-point raise, and Aldaris's automatic win on 2+ "The End Draws Near"):
            everyone uses the standard 15/30 threshold and the normal most-conquest-points
            tiebreak for an End-game Victory (BGG-documented balance house rule; official rule
            used when off).
          </label>
          {!seats.includes('aldaris') && <p className="hint">Only relevant when Aldaris is in play.</p>}
        </section>

        <section className="panel">
          <h2>Seed</h2>
          <input
            type="number"
            value={seed}
            onChange={(e) => setSeed(Number(e.target.value) || 0)}
            className="seed-input"
          />
          <p className="hint">Same seed + same seats ⇒ bit-identical game.</p>
        </section>

        <section className="panel">
          <h2>Art (optional)</h2>
          <ArtLoader />
        </section>

        <button
          className="primary start-cta"
          disabled={!teamsReady}
          onClick={() => onStart(
            mode, seats, human, seed, teams, houseRules.size > 0 ? [...houseRules] : undefined,
            mode === 'base+bw' ? stage1Pick : undefined,
          )}
        >
          Start Game
        </button>
      </main>
    </div>
  );
}


/** BW setup step 6: one seat's Stage I Leadership card (also used by the online lobby). */
export function Stage1Picker({ seat, value, onChange }: {
  seat: FactionId; value: string | undefined; onChange: (cardId: string) => void;
}) {
  const candidates = LEADERSHIP_CARDS_BY_FACTION_STAGE.get(`${seat}:1`) ?? [];
  if (candidates.length <= 1) return null;
  return (
    <section className="panel stage1-picker">
      <h2>Leadership Card — Stage I ({CATALOG.factions[seat]!.leader})</h2>
      <p className="hint">
        Chosen once per stage (up to 3 times over the game — Stage II/III are chosen
        in-game during the Regrouping Phase once the Event deck reaches that stage). Sets
        your starting units/workers and, for some cards, a one-time setup bonus. AI seats
        use the default pick (their Special-Victory card, keeping that path open).
      </p>
      <div className="radio-group">
        {candidates.map((c) => (
          <label key={c.id} className="radio-row">
            <input type="radio" checked={value === c.id} onChange={() => onChange(c.id)} />
            <strong>{c.name}</strong>{c.trait === 'special-victory' ? ' — Special Victory' : ''}
            <br />
            <span className="hint">{c.text}</span>
          </label>
        ))}
      </div>
    </section>
  );
}
