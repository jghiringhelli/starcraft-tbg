import { useState } from 'react';
import type { FactionId } from '../engine/types';
import { CATALOG, pickLeadershipCard } from '../engine/index';
import type { Net } from '../net/session';
import { seatsOf, type NetLobby, type Roster, type SeatId } from '../net/roles';
import { Stage1Picker } from './SetupScreen';

/** Start-screen form for joining an existing online game by code. */
export function JoinScreen({ net, onJoin, onCancel }: {
  net: Net; onJoin: (code: string, name: string) => void; onCancel: () => void;
}) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const ready = code.trim().length >= 4 && name.trim().length > 0 && !net.connected;
  return (
    <div className="setup-screen">
      <header className="app-header"><h1>Join online game</h1></header>
      <main className="app-main setup-main">
        <section className="panel net-form">
          <label>Your name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={16} placeholder="e.g. Jim" />
          </label>
          <label>Game code
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={8} placeholder="ABCDE" />
          </label>
          {net.error && <p className="error">{net.error}</p>}
          <div className="start-actions">
            <button className="primary" disabled={!ready} onClick={() => onJoin(code, name)}>Connect</button>
            <button className="ghost" onClick={onCancel}>Back</button>
          </div>
          <p className="hint">You'll connect directly to the host — no server involved. Ask the host for the 5-letter game code.</p>
        </section>
      </main>
    </div>
  );
}

const seatLabel = (seat: SeatId) => CATALOG.factions[seat]?.leader ?? seat;

/**
 * Minimal "waiting room" banner shown while hosting, BEFORE a GameState exists yet (during
 * SetupScreen and the interactive galaxy-draft screen) — the full NetPanel above needs a `game`/
 * `roster` to render seat rows, neither of which exist yet at this point. This is the one place
 * the game code is visible before the host finishes setting up the galaxy, so friends can join
 * (and just wait) the moment hosting starts, exactly like games/meq — not only once the host has
 * finished drafting the galaxy alone.
 */
export function HostCodeBanner({ net }: { net: Net }) {
  if (net.role !== 'host') return null;
  return (
    <section className="panel net-panel net-panel--waiting">
      <h3>
        Online · <span className="net-role">host</span>
        {net.gameId
          ? <> · code <code className="net-code">{net.gameId}</code></>
          : <> · creating game code…</>}
      </h3>
      <p className="hint">
        {net.gameId
          ? `Share this code with friends — they can join now; after Start Game everyone claims a seat in the lobby. ${net.peers.length} connected.`
          : 'One moment…'}
      </p>
      {net.error && <p className="error">{net.error}</p>}
    </section>
  );
}

/** In-game panel: shows the game code, connected peers, and seat controls. */
export function NetPanel({ net, seats, roster, onClaim, onKick, onLeave }: {
  net: Net; seats: SeatId[]; roster: Roster | null;
  onClaim: (seat: SeatId, release: boolean) => void;
  onKick: (playerId: string) => void;
  onLeave: () => void;
}) {
  if (net.role === 'off') return null;
  const me = net.playerId;
  const isOpenSeat = (seat: SeatId) => {
    const c = roster?.[seat];
    return !c || c.kind === 'open';
  };
  const claimRandom = () => {
    const open = seats.filter(isOpenSeat);
    if (open.length === 0) return;
    const pick = open[Math.floor(Math.random() * open.length)]!;
    onClaim(pick, false);
  };
  return (
    <section className="panel net-panel">
      <h3>
        Online · <span className="net-role">{net.role}</span>
        {net.gameId && <> · code <code className="net-code">{net.gameId}</code></>}
        <span className={`net-dot ${net.connected ? 'ok' : 'bad'}`} title={net.connected ? 'connected' : 'disconnected'} />
      </h3>

      {net.role === 'host' && (
        <div className="net-players">
          <strong>{net.peers.length + 1} connected</strong>
          <ul>
            <li>You (host)</li>
            {net.peers.map((p) => (
              <li key={p.playerId}>
                {p.name}
                <button className="ghost tiny" title="Remove player" onClick={() => onKick(p.playerId)}>kick</button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="net-seats">
        {(() => {
          const iHaveSeat = seats.some((s) => roster?.[s]?.kind === 'human' && roster[s]?.playerId === me);
          const anyOpen = seats.some(isOpenSeat);
          if (iHaveSeat || !anyOpen) return null;
          return (
            <button type="button" className="ghost tiny net-random-claim" onClick={claimRandom}>
              🎲 Claim a random faction
            </button>
          );
        })()}
        {seats.map((seat) => {
          const c = roster?.[seat];
          const owned = c?.kind === 'human';
          const mine = owned && c.playerId === me;
          const offline = owned && c.connected === false;
          const who = !c || c.kind === 'open' ? 'AI / open' : c.kind === 'ai' ? 'AI' : `${c.name}${offline ? ' (disconnected — AI playing until they return)' : ''}`;
          return (
            <div key={seat} className={`net-seat-row${offline ? ' net-seat-offline' : ''}`}>
              <span className="net-seat-name">{seatLabel(seat)}</span>
              <span className="net-seat-who">{who}</span>
              {mine
                ? <button className="ghost tiny" onClick={() => onClaim(seat, true)}>release</button>
                : (!owned && <button className="ghost tiny" onClick={() => onClaim(seat, false)}>claim</button>)}
            </div>
          );
        })}
      </div>

      <button className="ghost tiny" onClick={onLeave}>Leave game</button>
    </section>
  );
}

/**
 * Online pre-game lobby (after the host's "Start Game", before Setting Up the Galaxy): players
 * claim seats and pick their own Stage I Leadership card, so every human makes all of their own
 * setup decisions. Unclaimed seats are played by the AI. Only the host can begin the setup.
 */
export function OnlineLobby({ net, lobby, roster, onClaim, onKick, onLeave, onStage1, onBegin }: {
  net: Net; lobby: NetLobby; roster: Roster | null;
  onClaim: (seat: SeatId, release: boolean) => void;
  onKick: (playerId: string) => void;
  onLeave: () => void;
  onStage1: (seat: FactionId, cardId: string) => void;
  onBegin: () => void;
}) {
  const mine = roster ? seatsOf(roster, net.playerId) : [];
  return (
    <div className="setup-screen online-lobby">
      <header className="app-header">
        <h1>StarCraft: The Board Game</h1>
        <span className="subtitle">Online lobby — {lobby.mode === 'base' ? 'Base game' : 'Base + Brood War'} · {lobby.seats.length} factions</span>
      </header>
      <main className="app-main setup-main">
        <NetPanel net={net} seats={lobby.seats} roster={roster} onClaim={onClaim} onKick={onKick} onLeave={onLeave} />
        {lobby.mode === 'base+bw' && mine.map((seat) => (
          <Stage1Picker key={seat} seat={seat} value={lobby.stage1[seat] ?? pickLeadershipCard(seat, 1)?.id} onChange={(id) => onStage1(seat, id)} />
        ))}
        {net.role === 'host'
          ? <button className="primary" onClick={onBegin}>Begin galaxy setup ▶</button>
          : <p className="hint">{mine.length ? 'Waiting for the host to begin the galaxy setup…' : 'Claim a seat (or stay to spectate) — waiting for the host to begin…'}</p>}
      </main>
    </div>
  );
}
