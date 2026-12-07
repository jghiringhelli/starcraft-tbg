// Modal window for every non-combat human decision (Execution orders, Build purchases, Research,
// Mobilize moves, Event Card Option, event/ability options, setup placements). While it is open
// the game only advances from this window: the map and panels can be observed (minimize it, or
// Esc) but no other game action is offered until the decision is answered. CombatWindow is the
// combat counterpart with the same behaviour.
import { useEffect, useRef, useState } from 'react';
import type { PendingChoice } from '../engine/index';
import type { GameState } from '../engine/types';
import { CATALOG } from '../engine/index';
import { factionPortrait } from '../assets/art';
import ExecutionDecisionPanel from './ExecutionDecisionPanel';
import { orderTokensSummary, type Fmt } from './labels';

const KIND_LABEL: Record<string, string> = {
  mobilize: 'Mobilize', mobilizeMove: 'Mobilize', buildUnit: 'Build', buildUpgrade: 'Build',
  buildBase: 'Build', research: 'Research', retreatTarget: 'Retreat', payment: 'Payment',
};

function optionTitle(context: string | undefined): string {
  const c = context ?? '';
  if (c === 'execute-order') return 'Execution — choose an order';
  if (c.startsWith('event-card-option')) return 'Execution — Event Card Option';
  if (c.startsWith('star-order') ) return 'The Sons of Korhal';
  if (/defend/i.test(c)) return 'Defend order';
  if (/setup|starting|place/i.test(c)) return 'Setup';
  if (/event/i.test(c)) return 'Event card';
  return 'Decision';
}

export function decisionKey(c: PendingChoice): string {
  const any = c as { context?: string; planetId?: string; category?: string };
  return `${c.kind}|${c.seat}|${any.context ?? ''}|${any.planetId ?? ''}|${any.category ?? ''}`;
}

export default function DecisionDialog({ choice, game, fmt, locked, onAnswer }: {
  choice: PendingChoice;
  game: GameState;
  fmt: Fmt;
  locked?: boolean;              // online client: answer sent, waiting for the host
  onAnswer: (answer: unknown) => void;
}) {
  const [minimized, setMinimized] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const seat = choice.seat;
  const def = CATALOG.factions[seat];
  const f = game.factions[seat];
  const planetId = 'planetId' in choice ? (choice as { planetId?: string }).planetId : undefined;
  const kind = choice.kind === 'option' ? optionTitle((choice as { context?: string }).context) : (KIND_LABEL[choice.kind] ?? 'Decision');
  const where = planetId ? ` · ${fmt(planetId)}` : '';

  useEffect(() => {
    if (minimized) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMinimized(true); };
    window.addEventListener('keydown', onKey);
    bodyRef.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus({ preventScroll: true });
    return () => window.removeEventListener('keydown', onKey);
  }, [minimized, choice]);

  if (minimized) {
    return (
      <button className="cw-minipill dlg-pill" onClick={() => setMinimized(false)} style={{ borderColor: `var(--color-${seat})` }}>
        🔔 {kind}{where} — your decision ▲
      </button>
    );
  }
  const minerals = f ? [...Object.values(f.resourceCards), ...f.permanentResources].filter((c) => c.type === 'minerals').reduce((n, c) => n + c.capacity, 0) : 0;
  const gas = f ? [...Object.values(f.resourceCards), ...f.permanentResources].filter((c) => c.type === 'gas').reduce((n, c) => n + c.capacity, 0) : 0;
  const portrait = factionPortrait(seat);
  return (
    <div className="dlg-backdrop" onClick={(e) => e.stopPropagation()}>
      <div className="dlg-window" role="dialog" aria-modal="true" aria-label={`${kind} decision`} style={{ borderColor: `var(--color-${seat})` }}>
        <div className="dlg-header">
          {portrait && <img className="dlg-portrait" src={portrait} alt="" />}
          <div className="dlg-titles">
            <span className="dlg-kind">{kind}{where}</span>
            <span className="dlg-who" style={{ color: `var(--color-${seat})` }}>{def?.leader ?? seat} · round {game.round} · {game.phase}</span>
          </div>
          <span className="cw-header__spacer" />
          <button className="ghost" onClick={() => setMinimized(true)} title="Minimize to look at the board (Esc)">▁ Minimize</button>
        </div>
        {f && (
          <div className="dlg-context" aria-label="Your status">
            <span title="Workers available to assign this round">👷 {f.workerPool} free</span>
            <span title="Mineral capacity on your resource cards">💎 {minerals}</span>
            <span title="Gas capacity on your resource cards">🟢 {gas}</span>
            <span title="Combat cards in hand">🂠 {f.hand.length}</span>
            <span title="Order tokens left per kind: standard + special (★)">📋 {orderTokensSummary(game, seat)}</span>
            <span title="Conquest points">🏆 {f.conquest}</span>
          </div>
        )}
        <div className="dlg-body" ref={bodyRef}>
          {locked
            ? <p className="hint net-awaiting">Sent — waiting for the host…</p>
            : <ExecutionDecisionPanel choice={choice} onAnswer={onAnswer} fmt={fmt} round={game.round} />}
        </div>
      </div>
    </div>
  );
}
