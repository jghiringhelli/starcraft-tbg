// Per-seat faction sheet summary: leader, resources, orders remaining, conquest.
import type { FactionId, GameState } from '../engine/types';
import { CATALOG } from '../engine/index';
import { unitsInPlay } from '../engine/board';
import { orderTokensSummary } from './labels';
import { buildingArt, combatCardArt, factionIcon, factionPortrait, moduleArt, workerIcon } from '../assets/art';
import { TECHNOLOGY_CARDS_BY_ID, technologyDeckFor, techIdOfCopy, techEffect } from '../data/decks/technologyCards';
import { COMBAT_CARDS_BY_ID } from '../data/decks/combatCards';

export default function FactionPanel({ game, seat, isHuman }: { game: GameState; seat: FactionId; isHuman: boolean }) {
  const f = game.factions[seat]!;
  const def = CATALOG.factions[seat]!;
  const portrait = factionPortrait(seat);
  const worker = workerIcon(seat);
  const icon = factionIcon(seat);
  const minerals = Object.values(f.resourceCards).filter((c) => c.type === 'minerals').reduce((n, c) => n + c.capacity, 0)
    + f.permanentResources.filter((c) => c.type === 'minerals').reduce((n, c) => n + c.capacity, 0);
  const gas = Object.values(f.resourceCards).filter((c) => c.type === 'gas').reduce((n, c) => n + c.capacity, 0)
    + f.permanentResources.filter((c) => c.type === 'gas').reduce((n, c) => n + c.capacity, 0);

  // Component Limits (StarCraft_rules.pdf.txt p.21-22): unlocked (buildings built) unit types
  // this faction could still place, with how many of the physical-figure cap remain — 0
  // remaining means that type is sold out (all figures already on the map) even if affordable.
  // Same base/BW building-sharing caveat as resolveBuild in game.ts: filter out BW-only unit
  // types when this game is running in base-only mode.
  const unlocked = new Set(
    f.sheet.buildings.flatMap((b) => CATALOG.buildings[b]?.unlocks ?? [])
      .filter((t) => game.mode === 'base+bw' || CATALOG.units[t]?.expansion === 'base'),
  );
  const availability = [...unlocked]
    .map((t) => CATALOG.units[t])
    .filter((u): u is NonNullable<typeof u> => !!u)
    .map((u) => ({ type: u.type, remaining: u.figureLimit - unitsInPlay(game, seat, u.type), cap: u.figureLimit }))
    .sort((a, b) => a.type.localeCompare(b.type));

  // Technology offering (StarCraft_rules.pdf.txt p.24): every distinct Technology this race can
  // research in the current mode, with how many (of its printed `copies`) have already been
  // purchased — any purchased copy leaves `technologyDeck` for good (either into the play area
  // permanently, or shuffled into the Combat deck), so "copies still in technologyDeck" is
  // exactly "not yet researched".
  // This faction's own Technology deck for the game's edition (core vs BW printings, leader cards).
  const deckIds = [...new Set(technologyDeckFor(def.race, game.mode === 'base+bw' ? 'base+bw' : 'base', seat).map((id) => techIdOfCopy(id)!))];
  const techOffering = deckIds
    .map((id) => TECHNOLOGY_CARDS_BY_ID.get(id)!)
    .map((c) => {
      const remaining = f.technologyDeck.filter((id) => techIdOfCopy(id) === c.id).length;
      const researched = c.copies - remaining;
      return { ...c, researched, remaining, effect: techEffect(c) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className={`faction-panel faction-panel--${def.race} ${isHuman ? 'is-human' : ''} ${f.eliminated ? 'is-eliminated' : ''}`}>
      <div className="faction-panel__header">
        {portrait && <img className="faction-portrait" src={portrait} alt="" />}
        <div>
          <strong>{icon && <img className="icon-inline" src={icon} alt="" />} {def.leader}</strong>
          <div className="faction-panel__race">{def.race} · {def.color}{isHuman ? ' · you' : ''}</div>
        </div>
      </div>
      {f.eliminated ? (
        <div className="badge badge--danger">eliminated</div>
      ) : (
        <dl className="faction-stats">
          <div><dt>Workers</dt><dd>{worker && <img className="icon-inline" src={worker} alt="" />} {f.workerPool} ({f.unavailableWorkers} busy)</dd></div>
          <div><dt>Minerals cap</dt><dd>{minerals}</dd></div>
          <div><dt>Gas cap</dt><dd>{gas}</dd></div>
          <div><dt>Orders</dt><dd title="Order tokens left per kind: standard + special (★)">{orderTokensSummary(game, seat)}</dd></div>
          <div><dt>Conquest</dt><dd>{f.conquest}</dd></div>
          <div><dt>Buildings</dt><dd>{f.sheet.buildings.length}</dd></div>
        </dl>
      )}
      {!f.eliminated && (f.sheet.buildings.length > 0 || f.sheet.modules.length > 0) && (
        <div className="faction-panel__availability faction-panel__sheet">
          <div className="faction-panel__availability-title">Buildings &amp; modules</div>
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
        </div>
      )}
      {!f.eliminated && availability.length > 0 && (
        <div className="faction-panel__availability">
          <div className="faction-panel__availability-title">Units available to build</div>
          <ul className="faction-panel__availability-list">
            {availability.map((u) => (
              <li key={u.type} className={u.remaining <= 0 ? 'is-sold-out' : undefined} title={`${u.type}: ${Math.max(u.remaining, 0)} of ${u.cap} figures remaining`}>
                {u.type} <span className="faction-panel__availability-count">{Math.max(u.remaining, 0)}/{u.cap}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!f.eliminated && techOffering.length > 0 && (
        <div className="faction-panel__availability faction-panel__technology">
          <div className="faction-panel__availability-title">Technology</div>
          <ul className="faction-panel__availability-list">
            {techOffering.map((t) => (
              <li
                key={t.id}
                className={t.researched > 0 ? 'is-researched' : undefined}
                title={`${t.name}: ${t.effect} (cost ${t.cost.minerals}m/${t.cost.gas}g, ${t.researched}/${t.copies} researched)`}
              >
                {t.researched > 0 ? '✅' : '⬜'} {t.name}
                {t.copies > 1 ? <span className="faction-panel__availability-count">{t.researched}/{t.copies}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* Hand of Combat cards (StarCraft_rules.pdf.txt "Combat cards" — hidden-information
          contract, consistent with this project's established hidden/public-info rules): the
          specific cards in a faction's hand are secret to every OTHER player, so only the
          human's own seat(s) ever see full card identities here — everyone else sees a count
          only, matching what's visible across the table in the physical game. */}
      {!f.eliminated && (
        <div className="faction-panel__availability faction-panel__hand">
          <div className="faction-panel__availability-title">Combat cards in hand ({f.hand.length})</div>
          {isHuman ? (
            f.hand.length > 0 ? (
              <ul className="faction-panel__availability-list">
                {f.hand.map((id, i) => {
                  const card = COMBAT_CARDS_BY_ID.get(id);
                  const src = combatCardArt(card?.art, seat);
                  const text = card ? `${card.unitType} — ${card.attack}/${card.defense}${card.reinforcement ? ' (Reinforcement)' : ''}` : id;
                  return (
                    <li key={`${id}-${i}`} title={[text, card?.condition].filter(Boolean).join(' · ')} className={src ? 'has-card-art' : undefined}>
                      {src ? <img className="hand-card-art" src={src} alt={text} /> : text}
                    </li>
                  );
                })}
              </ul>
            ) : <div className="hint">empty hand</div>
          ) : <div className="hint">(hidden from other players)</div>}
        </div>
      )}
    </div>
  );
}
