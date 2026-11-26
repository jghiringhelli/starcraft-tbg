// Interactive "Setting Up the Galaxy" (StarCraft_rules.pdf.txt p.8-9), driven by
// src/engine/galaxySetup.ts. Sits between SetupScreen and the main play screen: the human
// seat clicks its own choices; every other seat auto-resolves instantly via
// `autoResolveGalaxyStep` (App.tsx's effect), same pattern as planning-phase AI auto-play.
//
// Online, every connected human's seat is interactive: each browser renders this screen for
// its own seat and emits `GalaxyAction`s (`onAct`); the host applies them (App.tsx).
import { useState } from 'react';
import type { FactionId, PlanetId } from '../engine/types';
import type { GalaxySetupState, GalaxyAction } from '../engine/galaxySetup';
import {
  currentGalaxyActor, planetsToPlaceFor, mustPlaceBaseThisTurn, galaxyPlacementOptions,
} from '../engine/galaxySetup';
import type { PlacementOption } from '../engine/galaxyGeometry';
import GalaxyPlacementGrid from './GalaxyPlacementGrid';
import { freeRouteSlots, planetsWithFreeSlots } from '../engine/routeSlots';
import BoardPanel from './BoardPanel';
import PlanetDetail from './PlanetDetail';
import GalaxyBackgroundPicker from './GalaxyBackgroundPicker';
import { planetArt } from '../assets/art';
import { PLANETS } from '../data/planets';

interface Props {
  gs: GalaxySetupState;
  /** The seat this browser decides for right now (null: spectating, e.g. an online player without a seat). */
  human: FactionId | null;
  onAct: (a: GalaxyAction) => void;
}

export default function GalaxySetupScreen({ gs, human, onAct }: Props) {
  const actor = currentGalaxyActor(gs);
  const isHumanTurn = !!human && actor === human;
  const [chosenPlanet, setChosenPlanet] = useState<PlanetId | null>(null);
  const [spot, setSpot] = useState<PlacementOption | null>(null);
  const [placeBaseHere, setPlaceBaseHere] = useState(false);
  const [baseAreaId, setBaseAreaId] = useState<string | null>(null);
  const [zaxisA, setZaxisA] = useState<PlanetId | null>(null);
  const [detailPlanet, setDetailPlanet] = useState<PlanetId | null>(null);
  // "Emperor Arcturus I": up to 2 selected planet tokens (fewer = draw randomly) + first player.
  const [arcturusPicks, setArcturusPicks] = useState<PlanetId[]>([]);
  const [arcturusFirst, setArcturusFirst] = useState<FactionId>(human ?? gs.turnOrder[0]!);

  const handOptions = isHumanTurn && (gs.phase === 'round1' || gs.phase === 'round2')
    ? planetsToPlaceFor(gs, human!) : [];
  // StarCraft_rules.pdf.txt p.9: the base is placed exactly once — either voluntarily in round 1,
  // or forced in round 2 if skipped. Once committed, that decision is final: a seat must NOT be
  // able to also (re)place its base on its other planet.
  const alreadyPlacedBase = !!human && gs.baseChoice[human] !== undefined;
  const forcedBase = isHumanTurn ? mustPlaceBaseThisTurn(gs, human!) : false;
  const willBaseHere = !alreadyPlacedBase && (placeBaseHere || forcedBase);

  // Where/how the chosen planet can go: every legal cell + orientation (galaxyGeometry.ts).
  const spots = chosenPlanet ? galaxyPlacementOptions(gs, chosenPlanet) : [];
  // The galaxy's first tile has a single spot; only its orientation is chosen (default: as printed).
  const placeAt = spot ?? (gs.placedOrder.length === 0 ? spots[0] ?? null : null);
  // Z-axis ends only on planets with a free navigation-route slot.
  const zaxisEnds = new Set<string>(planetsWithFreeSlots(gs.placedOrder, gs.routes).filter((p) => p !== zaxisA));

  const resetPlacementUi = () => { setChosenPlanet(null); setSpot(null); setPlaceBaseHere(false); setBaseAreaId(null); setZaxisA(null); };

  // Choose which planet AND, if basing here, which specific area (StarCraft_rules.pdf.txt p.8:
  // "he may then, if he wishes, place a friendly base on any area of the planet he just placed" —
  // a real per-area choice, not just per-planet). Defaults to the first conquest-yielding area
  // (or, failing that, the highest-value area) so a player who doesn't care can just hit Place,
  // but every area is clickable to override.
  const selectPlanet = (pid: PlanetId) => {
    setChosenPlanet(pid);
    setSpot(null);
    const spec = PLANETS[pid]!;
    const defaultIdx = spec.areas.findIndex((a) => a.yields === 'conquest');
    const fallbackIdx = defaultIdx >= 0 ? defaultIdx
      : spec.areas.reduce((best, a, i) => (a.amount > spec.areas[best]!.amount ? i : best), 0);
    setBaseAreaId(`${pid}:${fallbackIdx}`);
  };

  const confirmPlacement = () => {
    if (!chosenPlanet || !actor || !placeAt) return;
    const act: GalaxyAction = {
      t: 'place', planet: chosenPlanet, at: { x: placeAt.x, y: placeAt.y, rot: placeAt.rot }, base: willBaseHere,
      baseArea: willBaseHere ? (baseAreaId ?? undefined) : undefined,
    };
    resetPlacementUi();
    onAct(act);
  };

  const phaseLabel: Record<GalaxySetupState['phase'], string> = {
    arcturus: 'Emperor Arcturus I — select planet tokens and the first player',
    round1: 'Round 1 — place your first planet',
    round2: 'Round 2 — place your remaining planet',
    zaxis: 'Place your z-axis navigation route',
    done: 'Galaxy setup complete',
  };

  return (
    <div className="setup-screen">
      <header className="app-header">
        <h1>StarCraft: The Board Game</h1>
        <span className="subtitle">Setting Up the Galaxy — {phaseLabel[gs.phase]}</span>
      </header>
      <main className="app-main play-main">
        <aside className="sidebar">
          <p className="hint">
            {actor
              ? (isHumanTurn ? `Your turn (${human})` : `${actor} is placing…`)
              : 'resolving…'}
          </p>
          <div className="galaxy-setup-log">
            {gs.setupLog.slice(-8).map((line, i) => <p key={i} className="hint">{line}</p>)}
          </div>
        </aside>

        <section className="center-column">
          {isHumanTurn && gs.phase === 'arcturus' && (
            <div className="panel galaxy-setup-controls">
              <h3>Emperor Arcturus I</h3>
              <p className="hint">
                Before players receive starting planet tokens, you may select which starting planet tokens you receive
                (instead of drawing them randomly). You may then choose to give the first player token to any player.
              </p>
              <div className="galaxy-hand">
                {(gs.pool ?? []).map((pid) => {
                  const selected = arcturusPicks.includes(pid);
                  return (
                    <div
                      key={pid}
                      className={`planet-card planet-card--clickable ${selected ? 'planet-card--selected' : ''}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => setArcturusPicks((cur) => (selected ? cur.filter((x) => x !== pid) : cur.length < 2 ? [...cur, pid] : cur))}
                    >
                      {planetArt(pid).token && <img className="planet-token" src={planetArt(pid).token} alt="" />}
                      <div>{PLANETS[pid]?.name ?? pid}</div>
                    </div>
                  );
                })}
              </div>
              <label>
                First player:{' '}
                <select value={arcturusFirst} onChange={(e) => setArcturusFirst(e.target.value as FactionId)}>
                  {gs.turnOrder.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <button
                type="button"
                className="primary"
                disabled={arcturusPicks.length === 1}
                onClick={() => {
                  const planets = arcturusPicks.length === 2 ? [arcturusPicks[0]!, arcturusPicks[1]!] as [PlanetId, PlanetId] : undefined;
                  setArcturusPicks([]);
                  onAct({ t: 'arcturus', planets, first: arcturusFirst });
                }}
              >
                {arcturusPicks.length === 2 ? 'Take these 2 planet tokens' : 'Draw randomly'}
              </button>
            </div>
          )}
          {isHumanTurn && gs.phase !== 'zaxis' && gs.phase !== 'done' && gs.phase !== 'arcturus' && (
            <div className="panel galaxy-setup-controls">
              <h3>Choose a planet to place</h3>
              <div className="galaxy-hand">
                {handOptions.map((pid) => {
                  const def = PLANETS[pid]!;
                  const art = planetArt(pid);
                  const selected = chosenPlanet === pid;
                  return (
                    <div
                      key={pid}
                      className={`planet-card planet-card--clickable ${selected ? 'planet-card--selected' : ''}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => { selectPlanet(pid); }}
                    >
                      {art.token && <img className="planet-token" src={art.token} alt="" />}
                      <div>{def.name}{def.large ? ' (large)' : ''}</div>
                      <button
                        type="button"
                        className="ghost tiny planet-card__info"
                        title="View planet conditions"
                        onClick={(e) => { e.stopPropagation(); setDetailPlanet(pid); }}
                      >
                        🔍
                      </button>
                    </div>
                  );
                })}
              </div>
              {chosenPlanet && (
                <>
                  <p className="hint">
                    {gs.placedOrder.length === 0
                      ? `First planet of the galaxy — choose its orientation.`
                      : `Click a dashed spot next to the galaxy, then choose the orientation: ${PLANETS[chosenPlanet]!.name} must connect through facing navigation route slots, and every facing pair gets a route (forced).`}
                    {' '}{PLANETS[chosenPlanet]!.name} has {PLANETS[chosenPlanet]!.routeSlots} slots ({PLANETS[chosenPlanet]!.slotSides.join(', ')} with its name at the bottom).
                  </p>
                  <GalaxyPlacementGrid
                    layout={gs.layout} routes={gs.routes} planet={chosenPlanet} options={spots}
                    selected={placeAt} onSelect={setSpot}
                  />
                  {alreadyPlacedBase ? (
                    <p className="hint">
                      Your base is already placed on {PLANETS[gs.baseChoice[human!]!]!.name} — that choice is final.
                    </p>
                  ) : (
                    <label className="galaxy-base-toggle">
                      <input
                        type="checkbox"
                        checked={willBaseHere}
                        disabled={forcedBase}
                        onChange={(e) => setPlaceBaseHere(e.target.checked)}
                      />
                      Place my base here{forcedBase ? ' (forced — you skipped your base in round 1)' : ''}
                    </label>
                  )}
                  {willBaseHere && (
                    <div className="galaxy-base-area-picker">
                      <p className="hint">Which area hosts your base?</p>
                      <div className="galaxy-base-area-options">
                        {PLANETS[chosenPlanet]!.areas.map((a, i) => {
                          const areaId = `${chosenPlanet}:${i}`;
                          return (
                            <label key={areaId} className={`galaxy-base-area-option area-cell area-cell--${a.yields} ${baseAreaId === areaId ? 'galaxy-base-area-option--selected' : ''}`}>
                              <input
                                type="radio"
                                name="base-area"
                                checked={baseAreaId === areaId}
                                onChange={() => setBaseAreaId(areaId)}
                              />
                              {a.yields}{a.yields !== 'none' ? ` ${a.amount}` : ''} · limit {a.unitLimit}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <button
                    className="primary"
                    disabled={!placeAt}
                    onClick={confirmPlacement}
                  >
                    Place {PLANETS[chosenPlanet]!.name}
                  </button>
                </>
              )}
            </div>
          )}
          {isHumanTurn && gs.phase === 'zaxis' && (
            <div className="panel galaxy-setup-controls">
              <h3>Place your z-axis navigation route</h3>
              <p className="hint">
                Click two already-placed planets on the map to connect with a z-axis route — each end needs a free
                navigation route slot ({gs.placedOrder.filter((p) => freeRouteSlots(p, gs.routes) > 0).length} planets have one).
              </p>
              {zaxisA && <p className="hint">First end: {PLANETS[zaxisA]!.name}. Click the second planet.</p>}
            </div>
          )}
          <BoardPanel
            game={{ planets: gs.planets, routes: gs.routes, galaxyLayout: gs.layout }}
            onSelectPlanet={isHumanTurn ? (pid) => {
              if (gs.phase === 'zaxis') {
                if (!zaxisEnds.has(pid)) return;
                if (!zaxisA) { setZaxisA(pid); return; }
                setZaxisA(null);
                onAct({ t: 'zaxis', a: zaxisA, b: pid });
                return;
              }
            } : undefined}
            selectablePlanets={isHumanTurn && gs.phase === 'zaxis' ? zaxisEnds : new Set<string>()}
          />
        </section>

        <aside className="log-column">
          <div className="panel">
            <GalaxyBackgroundPicker />
          </div>
        </aside>
      </main>
      {detailPlanet && <PlanetDetail planetId={detailPlanet} onClose={() => setDetailPlanet(null)} />}
    </div>
  );
}
