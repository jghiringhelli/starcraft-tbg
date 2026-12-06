// Combat window (StarCraft_rules.pdf.txt p.26-30, p.38-39): a modal overlay over the map that
// shows the battle as players lay it out on the table — one column per skirmish with the attacker
// above and the defender below (front-line unit, supporting units, committed Combat cards) — and
// hosts every human combat decision (pairing, support, card play attacker-first then defender,
// blind deck draw, Reinforcement, resolution order, splash victim). While open it blocks the map;
// it can be minimized to look at the board, but play only continues from the window.
// Hidden information: a committed card is shown face-up only once revealed or to its owner.
import { useState } from 'react';
import type { BattleView, FactionId, PendingChoice, SkirmishSideCards, SkirmishView, CardPlayCandidate } from '../engine/index';
import { CATALOG, DRAW_FROM_DECK, combatCardById, cardIcons } from '../engine/index';
import { combatCardArt, combatCardBackArt, unitArt } from '../assets/art';
import { combatCardLines } from './cardText';

const STAGE_LABEL: Record<string, string> = {
  start: 'Start of battle',
  pairing: 'Pairing front lines', support: 'Assigning support', attackerCards: 'Attacker plays cards',
  defenderCards: 'Defender plays cards', resolving: 'Resolving skirmishes', done: 'Battle over',
};

export const unitLabel = (u: string) => {
  const hero = u.endsWith('*');
  const base = hero ? u.slice(0, -1) : u;
  return base.split('-').map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ') + (hero ? ' (hero)' : '');
};

function UnitChip({ fid, unitType, front, destroyed }: { fid: FactionId; unitType: string; front?: boolean; destroyed?: boolean }) {
  const img = unitArt(fid, unitType);
  return (
    <div className={`cw-unit ${front ? 'cw-unit--front' : ''} ${destroyed ? 'cw-unit--destroyed' : ''}`}
      style={{ borderColor: `var(--color-${fid})` }} title={`${unitLabel(unitType)}${front ? ' — front line' : ' — support'}`}>
      {img ? <img src={img} alt={unitType} /> : <span>{unitLabel(unitType)}</span>}
      {destroyed && <span className="cw-unit__x">✖</span>}
    </div>
  );
}

// Face-up card (art if loaded, text fallback with icons and major/minor values) or a card back.
export function CombatCardTile({ cardId, owner, faceUp, note, small }: {
  cardId?: string; owner: FactionId; faceUp: boolean; note?: string; small?: boolean;
}) {
  const def = cardId ? combatCardById(cardId) : undefined;
  if (!faceUp || !def) {
    const back = combatCardBackArt(owner);
    return (
      <div className={`cw-card cw-card--back ${small ? 'cw-card--small' : ''}`} title="Face-down Combat card">
        {back ? <img src={back} alt="card back" /> : <span>🂠</span>}
        {note && <div className="cw-card__note">{note}</div>}
      </div>
    );
  }
  const img = combatCardArt(def.art, owner);
  const minor = def.minorAttack !== undefined ? ` · minor ${def.minorAttack}/${def.minorDefense}` : '';
  return (
    <div className={`cw-card ${small ? 'cw-card--small' : ''}`}
      title={`${cardIcons(def).map(unitLabel).join(' / ')} — major ${def.attack}/${def.defense}${minor}${def.condition ? ` — ${def.condition}` : ''}`}>
      {img ? <img src={img} alt={def.id} /> : (
        <div className={`cw-card__text cw-card__text--${def.race}`}>
          <div className="cw-card__icons">{def.reinforcement ? 'Reinforcement' : cardIcons(def).map(unitLabel).join(' / ')}</div>
          {def.reinforcement
            ? <div className="cw-card__vals">+{def.attackBonus ?? def.attack} / +{def.healthBonus ?? def.defense}</div>
            : <div className="cw-card__vals" title="major attack · minor attack / minor health · major health"><b>{def.attack}</b> <small>{def.minorAttack}</small> · <small>{def.minorDefense}</small> <b>{def.defense}</b></div>}
          {combatCardLines(def).lines.filter((l) => !/^(Major|Minor|Reinforcement:)/.test(l) && !/deck\)$/.test(l))
            .map((l, i) => <div key={i} className="cw-card__cond">{l}</div>)}
          {def.deckSize === 18 && <div className="cw-card__edition">core edition · no art in module</div>}
        </div>
      )}
      {note && <div className="cw-card__note">{note}</div>}
    </div>
  );
}

function SideCards({ cards, owner, viewers }: { cards?: SkirmishSideCards; owner: FactionId; viewers: FactionId[] }) {
  if (!cards || (!cards.cardId && !cards.fromDeck)) return <div className="cw-card cw-card--empty">no card yet</div>;
  // A blind top-of-deck card is played without looking: hidden even from its owner until revealed.
  const faceUp = cards.revealed || (viewers.includes(owner) && !cards.fromDeck);
  return (
    <div className="cw-cards">
      <CombatCardTile cardId={cards.cardId} owner={owner} faceUp={faceUp && !!cards.cardId}
        note={cards.fromDeck ? 'blind from deck' : undefined} />
      {cards.reinforcementId && (
        <CombatCardTile cardId={cards.reinforcementId} owner={owner} faceUp={faceUp} small note="reinforcement" />
      )}
      {cards.revealed && (cards.discarded ?? []).map((id, i) => (
        <CombatCardTile key={`${id}-${i}`} cardId={id} owner={owner} faceUp small note="discarded (no effect)" />
      ))}
    </div>
  );
}

function SkirmishColumn({ sk, index, battle, viewers, highlight, onPick }: {
  sk: SkirmishView; index: number; battle: BattleView; viewers: FactionId[]; highlight?: string; onPick?: () => void;
}) {
  const r = sk.result;
  const order = battle.resolutionOrder.indexOf(index);
  const val = (major: boolean | undefined, a: number, h: number) =>
    <span className={`cw-vals ${major ? 'cw-vals--major' : 'cw-vals--minor'}`} title={major ? 'Major values (icon matches)' : 'Minor values (no icon match, no abilities)'}>
      ⚔{a} ❤{h} <small>{major ? 'major' : 'minor'}</small>
    </span>;
  return (
    <div className={`cw-skirmish ${highlight ? 'cw-skirmish--highlight' : ''} ${onPick ? 'cw-skirmish--pickable' : ''}`}
      onClick={onPick} role={onPick ? 'button' : undefined}>
      <div className="cw-skirmish__head">
        Skirmish {index + 1}{order >= 0 ? ` · resolved #${order + 1}` : ''}{highlight ? ` — ${highlight}` : ''}
      </div>
      <div className="cw-side cw-side--att">
        <div className="cw-units">
          <UnitChip fid={battle.attacker} unitType={sk.att.unitType} front destroyed={r?.attFrontDestroyed} />
          {sk.attSupport.map((u, i) => <UnitChip key={i} fid={battle.attacker} unitType={u} />)}
        </div>
        <SideCards cards={sk.attCards} owner={battle.attacker} viewers={viewers} />
        {r && val(r.attMajor, r.attAttack, r.attHealth)}
      </div>
      <div className="cw-vs">vs</div>
      <div className="cw-side cw-side--def">
        {r && val(r.defMajor, r.defAttack, r.defHealth)}
        <SideCards cards={sk.defCards} owner={battle.defender} viewers={viewers} />
        <div className="cw-units">
          <UnitChip fid={battle.defender} unitType={sk.def.unitType} front destroyed={r?.defFrontDestroyed} />
          {sk.defSupport.map((u, i) => <UnitChip key={i} fid={battle.defender} unitType={u} />)}
        </div>
      </div>
    </div>
  );
}

function PairingPicker({ choice, onAnswer }: { choice: Extract<PendingChoice, { kind: 'combatPairing' }>; onAnswer: (a: unknown) => void }) {
  const { attFrontTypes, defFrontTypes } = choice.ctx;
  const n = Math.min(attFrontTypes.length, defFrontTypes.length);
  const [pairs, setPairs] = useState<(number | null)[]>(() => Array.from({ length: n }, (_, i) => i));
  const complete = pairs.every((p) => p !== null) && new Set(pairs).size === n;
  return (
    <div className="cw-decision">
      <h3>{choice.seat}: pair each attacking front-line unit with a defending unit</h3>
      {(choice.ctx.attSupportTypes?.length || choice.ctx.defSupportTypes?.length) ? (
        <p className="hint">
          Support (assist) units — attacker: {(choice.ctx.attSupportTypes ?? []).map(unitLabel).join(', ') || 'none'};
          defender: {(choice.ctx.defSupportTypes ?? []).map(unitLabel).join(', ') || 'none'}
        </p>
      ) : null}
      <div className="cw-pairing">
        {Array.from({ length: n }, (_, i) => (
          <label key={i} className="cw-pairing__row">
            <span>{unitLabel(attFrontTypes[i]!)} vs</span>
            <select value={pairs[i] ?? ''} onChange={(e) => {
              const v = e.target.value === '' ? null : Number(e.target.value);
              setPairs((p) => p.map((x, j) => (j === i ? v : x === v ? null : x)));
            }}>
              <option value="">—</option>
              {defFrontTypes.map((d, j) => <option key={j} value={j}>{unitLabel(d)} #{j + 1}</option>)}
            </select>
          </label>
        ))}
      </div>
      <button className="primary" disabled={!complete} onClick={() => onAnswer(pairs as number[])}>Confirm pairing</button>
    </div>
  );
}

function Decision({ choice, onAnswer }: { choice: PendingChoice; onAnswer: (a: unknown) => void }) {
  switch (choice.kind) {
    case 'combatPairing': return <PairingPicker choice={choice} onAnswer={onAnswer} />;
    case 'combatSupport':
      return (
        <div className="cw-decision">
          <h3>{choice.seat}: which skirmish does your {unitLabel(choice.unitType)} support?</h3>
          <div className="cw-options">
            {choice.eligibleSkirmishIndices.map((i) => <button key={i} onClick={() => onAnswer(i)}>Skirmish {i + 1}</button>)}
          </div>
        </div>
      );
    case 'combat': {
      const sorted: CardPlayCandidate[] = [...choice.candidates].sort((a, b) => Number(b.matchesUnit) - Number(a.matchesUnit));
      return (
        <div className="cw-decision">
          <h3>{choice.seat}: play a Combat card face-down for your {unitLabel(choice.unitType)}
            {choice.skirmishIndex !== undefined ? ` (skirmish ${choice.skirmishIndex + 1})` : ''}</h3>
          <p className="hint">Major values and abilities apply only if a card icon matches the front-line unit; otherwise the printed minor values apply.</p>
          <div className="cw-hand">
            {sorted.map((c) => (
              <button key={c.cardId} className={`cw-hand__card ${c.matchesUnit ? 'cw-hand__card--major' : ''}`} onClick={() => onAnswer(c.cardId)}>
                <CombatCardTile cardId={c.cardId} owner={choice.seat} faceUp />
                <span className="cw-hand__vals">⚔{c.attack} ❤{c.defense} {c.matchesUnit ? 'major' : 'minor'}</span>
              </button>
            ))}
            {choice.canDrawFromDeck !== false && (
              <button className="cw-hand__card" onClick={() => onAnswer(DRAW_FROM_DECK)} title="Play the top card of your Combat deck face-down without looking (no Reinforcement allowed with it)">
                <CombatCardTile owner={choice.seat} faceUp={false} />
                <span className="cw-hand__vals">Top of deck (blind)</span>
              </button>
            )}
          </div>
        </div>
      );
    }
    case 'combatReinforcement':
      return (
        <div className="cw-decision">
          <h3>{choice.seat}: add a Reinforcement card for your {unitLabel(choice.unitType)}?</h3>
          <div className="cw-hand">
            {choice.candidates.map((c) => (
              <button key={c.cardId} className={`cw-hand__card ${c.eligible ? '' : 'cw-hand__card--ineligible'}`} onClick={() => onAnswer(c.cardId)}
                title={c.eligible ? undefined : 'Not eligible now: it will be discarded without effect when revealed'}>
                <CombatCardTile cardId={c.cardId} owner={choice.seat} faceUp />
                <span className="cw-hand__vals">+{c.attackBonus} ⚔ / +{c.healthBonus} ❤{c.eligible ? '' : ' (no effect)'}</span>
              </button>
            ))}
          </div>
          <button onClick={() => onAnswer(undefined)}>No Reinforcement</button>
        </div>
      );
    case 'skirmishOrder':
      return (
        <div className="cw-decision">
          <h3>{choice.seat}: choose the next skirmish to resolve (click a column or a button)</h3>
          <div className="cw-options">
            {choice.remaining.map((i) => <button key={i} onClick={() => onAnswer(i)}>Resolve skirmish {i + 1}</button>)}
          </div>
        </div>
      );
    case 'splashVictim':
      return (
        <div className="cw-decision">
          <h3>{choice.seat}: splash damage ({choice.hit.kind}{choice.hit.targets ? `: ${choice.hit.targets.map(unitLabel).join(', ')}` : ''}) — choose which of your units is destroyed</h3>
          <div className="cw-options">
            {choice.unitTypes.map((u) => <button key={u} className="danger" onClick={() => onAnswer(u)}>{unitLabel(u)}</button>)}
          </div>
        </div>
      );
    case 'combatLoss':
      return (
        <div className="cw-decision">
          <h3>{choice.seat}: {choice.reason} — choose which of your units is destroyed</h3>
          <div className="cw-options">
            {choice.unitTypes.map((u) => (
              <button key={u} className="danger" onClick={() => onAnswer(u)}>
                {unitLabel(u.replace(/\*$/, ''))}{u.endsWith('*') ? ' (hero)' : ''}
              </button>
            ))}
          </div>
        </div>
      );
    case 'combatAbility':
      return (
        <div className="cw-decision">
          <h3>{choice.seat}: {choice.prompt}</h3>
          <div className="cw-options">
            {choice.options.map((o) => (
              <button key={o.id} className={o.id === 'skip' ? '' : 'primary'} onClick={() => onAnswer(o.id)}>{o.label}</button>
            ))}
          </div>
        </div>
      );
    default:
      return null;
  }
}

const COMBAT_KINDS = new Set(['combatPairing', 'combatSupport', 'combat', 'combatReinforcement', 'skirmishOrder', 'splashVictim', 'combatLoss', 'combatAbility']);
export const isCombatChoice = (c: PendingChoice | null | undefined) => !!c && COMBAT_KINDS.has(c.kind);

export default function CombatWindow({ choice, battle, viewers, onAnswer, onClose, fmt = (s) => s ?? '', locked }: {
  choice?: PendingChoice;
  fmt?: (s: string | undefined) => string;
  locked?: boolean;              // online client: answer sent, waiting for the host
  battle?: BattleView;
  viewers: FactionId[];
  onAnswer?: (answer: unknown) => void;
  onClose?: () => void;          // review mode (finished battle) only
}) {
  const [minimized, setMinimized] = useState(false);
  const view = (choice && 'battle' in choice ? choice.battle : undefined) ?? battle;
  const pairCtx = choice?.kind === 'combatPairing' || choice?.kind === 'combatSupport' ? choice.ctx : undefined;
  const title = view
    ? `⚔ ${view.attacker} attacks ${view.defender} — ${fmt(view.areaId)}`
    : pairCtx?.attacker
      ? `⚔ ${pairCtx.attacker} attacks ${pairCtx.defender} — ${fmt(pairCtx.areaId)}`
      : '⚔ Battle';
  if (minimized) {
    return (
      <button className="cw-minipill" onClick={() => setMinimized(false)}>
        {title}{choice ? ' — decision pending ▲' : ' ▲'}
      </button>
    );
  }
  const highlightFor = (i: number) =>
    choice && (choice.kind === 'combat' || choice.kind === 'combatReinforcement') && choice.skirmishIndex === i ? 'your card' : undefined;
  const orderPick = choice?.kind === 'skirmishOrder' ? choice : undefined;
  return (
    <div className="cw-backdrop" onClick={(e) => e.stopPropagation()}>
      <div className="cw-window" role="dialog" aria-label="Combat window">
        <div className="cw-header">
          <span className="cw-title">{title}</span>
          {view && <span className="cw-stage">{STAGE_LABEL[view.stage] ?? view.stage}{view.outcome ? ` · ${view.outcome}` : ''}</span>}
          <span className="cw-header__spacer" />
          <button className="ghost" onClick={() => setMinimized(true)} title="Minimize to look at the board">▁ Minimize</button>
          {onClose && <button className="ghost" onClick={onClose}>✕ Close</button>}
        </div>
        {view && (
          <div className="cw-legend">
            <span style={{ color: `var(--color-${view.attacker})` }}>▲ Attacker: {view.attacker} ({view.attackers.map(unitLabel).join(', ')})</span>
            <span style={{ color: `var(--color-${view.defender})` }}>▼ Defender: {view.defender} ({view.defenders.map(unitLabel).join(', ')})</span>
          </div>
        )}
        {!view && pairCtx?.attacker && (
          <div className="cw-legend">
            <span style={{ color: `var(--color-${pairCtx.attacker})` }}>▲ Attacker: {pairCtx.attacker} ({[...pairCtx.attFrontTypes, ...(pairCtx.attSupportTypes ?? [])].map(unitLabel).join(', ')})</span>
            <span style={{ color: `var(--color-${pairCtx.defender})` }}>▼ Defender: {pairCtx.defender} ({[...pairCtx.defFrontTypes, ...(pairCtx.defSupportTypes ?? [])].map(unitLabel).join(', ')})</span>
          </div>
        )}
        {view && view.skirmishes.length > 0 && (
          <div className="cw-skirmishes">
            {view.skirmishes.map((sk, i) => (
              <SkirmishColumn key={i} sk={sk} index={i} battle={view} viewers={viewers}
                highlight={highlightFor(i) ?? (orderPick?.remaining.includes(i) ? 'click to resolve' : undefined)}
                onPick={orderPick?.remaining.includes(i) && onAnswer && !locked ? () => onAnswer(i) : undefined} />
            ))}
          </div>
        )}
        {choice && onAnswer && !locked && <Decision choice={choice} onAnswer={onAnswer} />}
        {choice && locked && <p className="hint net-awaiting">Sent — waiting for the host…</p>}
      </div>
    </div>
  );
}
