// Left rail: the viewing player's own dashboard (all his information, laid out as a 2x2 matrix:
// status + Combat hand / technology to research + researched) followed by every other faction's
// public information grouped by team. Hidden information (hands, held Event cards) is only ever
// shown for the viewer's own seats.
import { useEffect, useState, type ReactNode, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { WORKER_COST, TRANSPORT_COST, NEW_BASE_COST } from '../data/economyCosts';
import type { FactionId, GameState } from '../engine/types';
import { CATALOG } from '../engine/index';
import { spendableResources } from '../engine/game';
import { unitsInPlay } from '../engine/board';
import { orderTokensSummary } from './labels';
import { buildingArt, combatCardArt, factionIcon, factionPortrait, moduleArt, workerIcon } from '../assets/art';
import { TECHNOLOGY_CARDS_BY_ID, technologyDeckFor, techIdOfCopy, techEffect, type TechnologyCardDef } from '../data/decks/technologyCards';
import { COMBAT_CARDS_BY_ID } from '../data/decks/combatCards';
import { EVENT_CARDS_BY_ID } from '../data/decks/eventCards';
import { CombatCardTile } from './CombatWindow';
import { combatCardLines, unitName } from './cardText';

type Hover = { x: number; y: number; node: ReactNode } | null;

/** Hover popover + click-to-enlarge window shared by every card/tile in the rail. */
function useCardViewers() {
  const [hover, setHover] = useState<Hover>(null);
  const [zoom, setZoom] = useState<ReactNode | null>(null);
  useEffect(() => {
    if (!zoom) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setZoom(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom]);
  const hoverProps = (node: ReactNode) => ({
    onMouseEnter: (e: MouseEvent) => setHover({ x: e.clientX, y: e.clientY, node }),
    onMouseMove: (e: MouseEvent) => setHover((h) => (h ? { ...h, x: e.clientX, y: e.clientY } : h)),
    onMouseLeave: () => setHover(null),
  });
  // Portaled to <body>: the rail is position:sticky (its own stacking context), which would
  // otherwise trap the popover/window under the board and the action toolbar.
  const layer = createPortal(
    <>
      {hover && (
        <div className="card-popover" style={{
          left: Math.min(hover.x + 18, window.innerWidth - 340),
          top: Math.max(8, Math.min(hover.y - 40, window.innerHeight - 420)),
        }}>{hover.node}</div>
      )}
      {zoom && (
        <div className="card-zoom-backdrop" onClick={() => setZoom(null)} role="dialog" aria-modal="true">
          <div className="card-zoom" onClick={(e) => e.stopPropagation()}>
            <button className="card-zoom__close" onClick={() => setZoom(null)} aria-label="Close">✕</button>
            {zoom}
          </div>
        </div>
      )}
    </>,
    document.body,
  );
  return { hoverProps, setZoom: (n: ReactNode) => { setHover(null); setZoom(n); }, layer };
}

function CombatCardDetail({ cardId, owner }: { cardId: string; owner: FactionId }) {
  const def = COMBAT_CARDS_BY_ID.get(cardId);
  if (!def) return <div>{cardId}</div>;
  const img = combatCardArt(def.art, owner);
  const { title, lines } = combatCardLines(def);
  return (
    <div className="card-detail">
      {img ? <img className="card-detail__img" src={img} alt={title} /> : <div className="card-detail__noart"><CombatCardTile cardId={cardId} owner={owner} faceUp /></div>}
      <div className="card-detail__text">
        <h4>{title}</h4>
        <ul>{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
        {!img && <p className="hint">{Object.keys(def.art ?? {}).length === 0
          ? 'No printed image available for this card (core-set printing that Brood War replaces).'
          : 'Card image not loaded in this browser.'}</p>}
      </div>
    </div>
  );
}

function TechDetail({ tech, owner }: { tech: TechnologyCardDef; owner: FactionId }) {
  const img = combatCardArt(tech.art, owner);
  return (
    <div className="card-detail">
      {img && <img className="card-detail__img" src={img} alt={tech.name} />}
      <div className="card-detail__text">
        <h4>{tech.name} {tech.expansion === 'bw' && <span className="badge">BW</span>}</h4>
        <ul>
          <li>Cost: {tech.cost.minerals} minerals · {tech.cost.gas} gas</li>
          <li>{tech.placement === 'play-area' ? 'Placed in your play area (permanent)' : 'Shuffled into your Combat deck'}</li>
          {techEffect(tech) && <li>{techEffect(tech)}</li>}
          {tech.unlocks?.map((u, i) => <li key={i}>Unlocks {unitName(u.unitType)} (destroys {u.destroys.count} {unitName(u.destroys.unitType)})</li>)}
          {tech.icons.length > 0 && <li>Icons: {tech.icons.map(unitName).join(', ')}</li>}
          <li>{tech.copies} cop{tech.copies === 1 ? 'y' : 'ies'} in the deck</li>
        </ul>
      </div>
    </div>
  );
}

function EventDetail({ id }: { id: string }) {
  const e = EVENT_CARDS_BY_ID.get(id);
  if (!e) return <div>{id}</div>;
  return (
    <div className="card-detail">
      <div className="card-detail__text">
        <h4>{e.name} <span className="badge">Stage {e.stage}</span></h4>
        <p>{e.text}</p>
      </div>
    </div>
  );
}

const modeOf = (game: GameState) => (game.mode === 'base+bw' ? 'base+bw' : 'base') as 'base' | 'base+bw';

function techRows(game: GameState, seat: FactionId) {
  const f = game.factions[seat]!;
  const def = CATALOG.factions[seat]!;
  const copies = technologyDeckFor(def.race, modeOf(game), seat);
  const ids = [...new Set(copies.map((id) => techIdOfCopy(id)!))];
  return ids.map((id) => {
    const t = TECHNOLOGY_CARDS_BY_ID.get(id)!;
    const remaining = f.technologyDeck.filter((c) => techIdOfCopy(c) === id).length;
    return { t, remaining, researched: t.copies - remaining };
  }).sort((a, b) => a.t.name.localeCompare(b.t.name));
}

function TokenChips({ game, seat }: { game: GameState; seat: FactionId }) {
  const f = game.factions[seat]!;
  return (
    <ul className="faction-panel__tokens">
      {f.sheet.buildings.map((b) => {
        const d = CATALOG.buildings[b];
        const label = d ? `${d.buildingType} ${d.level}` : b;
        const src = buildingArt(seat, b);
        return <li key={b} title={label}>{src ? <img src={src} alt={label} /> : <span className="token-chip">{label}</span>}</li>;
      })}
      {f.sheet.modules.map((m, i) => {
        const d = CATALOG.modules[m];
        const label = `${d?.kind ?? m} module`;
        const src = d ? moduleArt(seat, d.kind).front : undefined;
        return <li key={`${m}-${i}`} title={label}>{src ? <img src={src} alt={label} /> : <span className="token-chip">{label}</span>}</li>;
      })}
    </ul>
  );
}

function FactionHeader({ game, seat, you }: { game: GameState; seat: FactionId; you?: boolean }) {
  const def = CATALOG.factions[seat]!;
  const portrait = factionPortrait(seat);
  const icon = factionIcon(seat);
  const team = game.teams?.[seat];
  return (
    <div className="faction-panel__header">
      {portrait && <img className="faction-portrait" src={portrait} alt="" />}
      <div>
        <strong style={{ color: `var(--color-${seat})` }}>{icon && <img className="icon-inline" src={icon} alt="" />} {def.leader}</strong>
        <div className="faction-panel__race">
          {def.race} · {def.color}{you ? ' · you' : ''}
          {team !== undefined && <span className={`team-badge team-badge--${team}`}>Team {String.fromCharCode(65 + team)}</span>}
        </div>
      </div>
    </div>
  );
}

/** Units of this faction's race: figures on the map vs. the component limit, and whether a
 *  building/technology already allows building more. */
function unitRows(game: GameState, seat: FactionId) {
  const f = game.factions[seat]!;
  const race = CATALOG.factions[seat]!.race;
  const mode = modeOf(game);
  const unlocked = new Set(f.sheet.buildings.flatMap((b) => CATALOG.buildings[b]?.unlocks ?? []));
  return Object.values(CATALOG.units)
    .filter((u) => u.race === race && (mode === 'base+bw' || u.expansion === 'base'))
    .map((u) => {
      const builders = Object.values(CATALOG.buildings)
        .filter((b) => b.race === race && b.editions.includes(mode) && b.unlocks.includes(u.type))
        .sort((a, b) => a.level - b.level);
      const need = u.techRequired ? 'a Technology card' : builders[0] ? `${builders[0].buildingType} ${builders[0].level}` : '—';
      return { u, inPlay: unitsInPlay(game, seat, u.type), cap: u.figureLimit, buildable: !u.techRequired && unlocked.has(u.type), need };
    });
}

export function PlayerDashboard({ game, seat }: { game: GameState; seat: FactionId }) {
  const f = game.factions[seat]!;
  const { hoverProps, setZoom, layer } = useCardViewers();
  const sp = spendableResources(f);
  const worker = workerIcon(seat);
  const techs = techRows(game, seat);
  const toResearch = techs.filter((r) => r.remaining > 0);
  const researched = techs.filter((r) => r.researched > 0);
  const affordable = (c: { minerals: number; gas: number }) =>
    c.minerals <= sp.minerals + sp.forceMinerals && c.gas <= sp.gas + sp.forceGas && c.minerals + c.gas <= sp.workers;
  const cards = [...Object.values(f.resourceCards), ...f.permanentResources];
  const units = unitRows(game, seat);

  if (f.eliminated) {
    return <div className="faction-panel is-human is-eliminated"><FactionHeader game={game} seat={seat} you /><div className="badge badge--danger">eliminated</div></div>;
  }
  return (
    <div className={`dashboard faction-panel faction-panel--${f.race} is-human`}>
      {layer}
      <div className="dash-grid">
        <section className="dash-cell">
          <FactionHeader game={game} seat={seat} you />
          <div className="dash-spend" title="What you can still pay this round: each free worker harvests 1 resource from a card with free capacity (p.18-19). Force mining adds up to 2 per non-permanent card.">
            <div className="dash-spend__title">Can spend this round</div>
            <div className="dash-spend__row">
              <span>{worker ? <img className="icon-inline" src={worker} alt="" /> : '👷'} <b>{sp.workers}</b> free workers</span>
              <span>⛏️ <b>{sp.minerals}</b>{sp.forceMinerals ? <small> +{sp.forceMinerals} forced</small> : null}</span>
              <span>💨 <b>{sp.gas}</b>{sp.forceGas ? <small> +{sp.forceGas} forced</small> : null}</span>
              <span>Σ <b>{sp.total}</b></span>
            </div>
          </div>
          <dl className="faction-stats">
            <div><dt>Conquest</dt><dd>{f.conquest}</dd></div>
            <div><dt>Workers</dt><dd>{f.workerPool} pool · {f.unavailableWorkers} busy</dd></div>
            <div><dt>Orders</dt><dd title="Order tokens left per kind: standard + special (★)">{orderTokensSummary(game, seat)}</dd></div>
            {(f.resourceTokens.minerals > 0 || f.resourceTokens.gas > 0) && <div><dt>Stockpile</dt><dd>{f.resourceTokens.minerals}m / {f.resourceTokens.gas}g</dd></div>}
          </dl>
          <div className="dash-sub">Resource cards</div>
          <ul className="dash-resources">
            {cards.map((c, i) => (
              <li key={`${c.areaId}-${i}`} className={`dash-res dash-res--${c.type} ${c.depletion !== 'none' ? `is-${c.depletion}` : ''}`}
                title={`${c.permanent ? 'Permanent resource (Faction Sheet)' : game.planets[c.areaId.split(':')[0]!]?.name ?? c.areaId} — ${c.type} ${c.capacity}, ${c.workers} worker(s) assigned this round${c.depletion !== 'none' ? `, ${c.depletion} depleted` : ''}`}>
                {c.type === 'minerals' ? '⛏️' : '💨'} {c.workers}/{c.capacity}
                <small>{c.permanent ? 'home' : (game.planets[c.areaId.split(':')[0]!]?.name ?? c.areaId)}</small>
              </li>
            ))}
          </ul>
          <div className="dash-sub">Buildings &amp; modules</div>
          <TokenChips game={game} seat={seat} />
          <div className="dash-sub faction-panel__availability-title">Units (on the map / figures)</div>
          <ul className="dash-units faction-panel__availability">
            {units.map(({ u, inPlay, cap, buildable, need }) => (
              <li key={u.type} className={buildable ? (inPlay >= cap ? 'is-sold-out' : 'is-buildable') : 'is-locked'}
                title={`${unitName(u.type)}: ${inPlay} of ${cap} figures on the map · cost ${u.cost.minerals}m/${u.cost.gas}g${buildable ? '' : ` · needs ${need}`}`}>
                {buildable ? '' : '🔒'}{unitName(u.type)} <span className="faction-panel__availability-count">{inPlay}/{cap}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="dash-cell faction-panel__hand">
          <div className="dash-title faction-panel__availability-title">Combat cards in hand ({f.hand.length}) <small>· deck {f.combatDeck.length} · discard {f.combatDiscard.length}</small></div>
          {f.hand.length === 0 ? <div className="hint">empty hand</div> : (
            <ul className="dash-hand">
              {f.hand.map((id, i) => (
                <li key={`${id}-${i}`}>
                  <button className="dash-hand__card" title="Click to enlarge" onClick={() => setZoom(<CombatCardDetail cardId={id} owner={seat} />)}
                    {...hoverProps(<CombatCardDetail cardId={id} owner={seat} />)}>
                    <CombatCardTile cardId={id} owner={seat} faceUp />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {(f.eventCardsHeld.length > 0 || f.eventCardsInPlay.length > 0) && (
            <>
              <div className="dash-sub">Event cards</div>
              <ul className="dash-events">
                {f.eventCardsHeld.map((id, i) => (
                  <li key={`h-${id}-${i}`} {...hoverProps(<EventDetail id={id} />)} onClick={() => setZoom(<EventDetail id={id} />)}>🂠 {EVENT_CARDS_BY_ID.get(id)?.name ?? id} <small>(held)</small></li>
                ))}
                {f.eventCardsInPlay.map((id, i) => (
                  <li key={`p-${id}-${i}`} {...hoverProps(<EventDetail id={id} />)} onClick={() => setZoom(<EventDetail id={id} />)}>📌 {EVENT_CARDS_BY_ID.get(id)?.name ?? id} <small>(in play)</small></li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="dash-cell">
          <div className="dash-title">Research available ({toResearch.length})</div>
          <ul className="dash-tech faction-panel__technology">
            {toResearch.map(({ t, remaining }) => (
              <li key={t.id} className={affordable(t.cost) ? 'is-affordable' : 'is-unaffordable'}
                {...hoverProps(<TechDetail tech={t} owner={seat} />)} onClick={() => setZoom(<TechDetail tech={t} owner={seat} />)}>
                <span className="dash-tech__name">{t.name}{t.expansion === 'bw' ? <sup> BW</sup> : null}</span>
                <span className="dash-tech__cost">{t.cost.minerals}m {t.cost.gas}g{remaining > 1 ? ` ×${remaining}` : ''}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="dash-cell">
          <div className="dash-title">Researched ({researched.length})</div>
          {researched.length === 0 ? <div className="hint">nothing yet</div> : (
            <ul className="dash-tech">
              {researched.map(({ t, researched: n }) => (
                <li key={t.id} className="is-researched"
                  {...hoverProps(<TechDetail tech={t} owner={seat} />)} onClick={() => setZoom(<TechDetail tech={t} owner={seat} />)}>
                  <span className="dash-tech__name">✅ {t.name}</span>
                  <span className="dash-tech__cost">{t.placement === 'play-area' ? 'play area' : 'in deck'}{n > 1 ? ` ×${n}` : ''}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <CostTable game={game} seat={seat} affordable={affordable} />
    </div>
  );
}

/** Faction Sheet price list for this race in this mode: units, buildings and modules. */
function CostTable({ game, seat, affordable }: { game: GameState; seat: FactionId; affordable: (c: { minerals: number; gas: number }) => boolean }) {
  const [open, setOpen] = useState(false);
  const f = game.factions[seat]!;
  const race = CATALOG.factions[seat]!.race;
  const mode = modeOf(game);
  const units = unitRows(game, seat);
  const buildings = Object.values(CATALOG.buildings)
    .filter((b) => b.race === race && b.editions.includes(mode) && b.level > 1)
    .sort((a, b) => a.buildingType.localeCompare(b.buildingType) || a.level - b.level);
  const modules = Object.values(CATALOG.modules).filter((m) => m.race === race && (mode === 'base+bw' || m.expansion === 'base'));
  const cost = (c: { minerals: number; gas: number }) => `${c.minerals}m ${c.gas}g`;
  return (
    <div className="dash-costs">
      <button className="ghost dash-costs__toggle" onClick={() => setOpen((v) => !v)}>{open ? '▾' : '▸'} Build costs</button>
      {open && (
        <div className="dash-costs__grid">
          <table>
            <thead><tr><th>Unit</th><th>Cost</th><th>Map</th><th></th></tr></thead>
            <tbody>
              {units.map(({ u, inPlay, cap, buildable, need }) => (
                <tr key={u.type} className={buildable && affordable(u.cost) && inPlay < cap ? 'is-affordable' : ''}>
                  <td>{unitName(u.type)}</td><td>{cost(u.cost)}</td><td>{inPlay}/{cap}</td><td>{buildable ? '' : `🔒 ${need}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table>
            <thead><tr><th>Building</th><th>Cost</th><th>Unlocks</th></tr></thead>
            <tbody>
              {buildings.map((b) => {
                const owned = f.sheet.buildings.includes(b.id);
                return (
                  <tr key={b.id} className={owned ? 'is-owned' : affordable(b.cost) ? 'is-affordable' : ''}>
                    <td>{owned ? '✅ ' : ''}{b.buildingType} {b.level}</td><td>{cost(b.cost)}</td><td>{b.unlocks.map(unitName).join(', ')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <table>
            <thead><tr><th>Module</th><th>Cost</th><th>Owned</th></tr></thead>
            <tbody>
              {modules.map((m) => {
                const owned = f.sheet.modules.filter((x) => x === m.id).length;
                return (
                  <tr key={m.id} className={owned < m.tokens && affordable(m.cost) ? 'is-affordable' : ''}>
                    <td>{m.kind}</td><td>{cost(m.cost)}</td><td>{owned}/{m.tokens}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <table>
            <thead><tr><th>Other</th><th>Cost</th></tr></thead>
            <tbody>
              {([['Worker', WORKER_COST], ['Transport', TRANSPORT_COST], ['New base', NEW_BASE_COST]] as const).map(([n, c]) => (
                <tr key={n} className={affordable(c) ? 'is-affordable' : ''}><td>{n}</td><td>{cost(c)}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="hint">Green = you can pay it now. Building and module limits per Build order (p.20).</p>
        </div>
      )}
    </div>
  );
}

/** Another faction's public information only (no hand contents, no held Event cards). */
export function PublicFactionPanel({ game, seat }: { game: GameState; seat: FactionId }) {
  const f = game.factions[seat]!;
  const { hoverProps, setZoom, layer } = useCardViewers();
  const sum = (type: 'minerals' | 'gas') => [...Object.values(f.resourceCards), ...f.permanentResources]
    .filter((c) => c.type === type && c.depletion !== 'depleted').reduce((n, c) => n + c.capacity, 0);
  const researched = techRows(game, seat).filter((r) => r.researched > 0);
  const onMap = unitRows(game, seat).filter((r) => r.inPlay > 0);
  return (
    <div className={`faction-panel faction-panel--${f.race} faction-panel--public ${f.eliminated ? 'is-eliminated' : ''}`}>
      {layer}
      <FactionHeader game={game} seat={seat} />
      {f.eliminated ? <div className="badge badge--danger">eliminated</div> : (
        <>
          <dl className="faction-stats faction-stats--compact">
            <div><dt>Conquest</dt><dd>{f.conquest}</dd></div>
            <div><dt>Workers</dt><dd>{f.workerPool} pool · {f.unavailableWorkers} busy</dd></div>
            <div><dt>Resources</dt><dd>⛏️ {sum('minerals')} · 💨 {sum('gas')}</dd></div>
            <div><dt>Orders</dt><dd>{orderTokensSummary(game, seat)}</dd></div>
            <div><dt>Events</dt><dd>{f.eventCardsHeld.length} held</dd></div>
          </dl>
          <div className="faction-panel__hand hint">Combat cards in hand: {f.hand.length} (hidden from other players)</div>
          <TokenChips game={game} seat={seat} />
          {onMap.length > 0 && (
            <div className="dash-inline">{onMap.map(({ u, inPlay }) => `${unitName(u.type)} ×${inPlay}`).join(' · ')}</div>
          )}
          {researched.length > 0 && (
            <ul className="dash-tech dash-tech--compact">
              {researched.map(({ t, researched: n }) => (
                <li key={t.id} {...hoverProps(<TechDetail tech={t} owner={seat} />)} onClick={() => setZoom(<TechDetail tech={t} owner={seat} />)}>
                  <span className="dash-tech__name">✅ {t.name}</span>{n > 1 ? <span className="dash-tech__cost">×{n}</span> : null}
                </li>
              ))}
            </ul>
          )}
          {f.eventCardsInPlay.length > 0 && (
            <ul className="dash-events">
              {f.eventCardsInPlay.map((id, i) => (
                <li key={`${id}-${i}`} {...hoverProps(<EventDetail id={id} />)} onClick={() => setZoom(<EventDetail id={id} />)}>📌 {EVENT_CARDS_BY_ID.get(id)?.name ?? id}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
