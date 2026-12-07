// Renders the single currently-pending human decision during an interactive Execution phase
// (see src/engine/game.ts PendingChoice/choose() doc comment): one button per legal candidate,
// grouped/labelled per decision kind. "Every action a human can choose must be choosable" — this
// is the UI half of that requirement; the engine half is beginExecution/resumeExecution pausing
// a generator instead of silently applying a default heuristic for an interactive seat.
import { useEffect, useRef, useState } from 'react';
import type { PendingChoice } from '../engine/index';
import type { Fmt } from './labels';

export default function ExecutionDecisionPanel({ choice, onAnswer, fmt = (s) => s ?? '', round }: {
  choice: PendingChoice;
  onAnswer: (answer: unknown) => void;
  fmt?: Fmt;
  round?: number;
}) {
  // Special Build order: the player decides which single purchase gets the 1-resource discount.
  const [useDiscount, setUseDiscount] = useState(false);
  const withDiscount = (id: string, eligible = true) => onAnswer(useDiscount && eligible ? `${id}+d` : id);
  const discountToggle = ('discountAvailable' in choice && choice.discountAvailable) ? (
    <label className="hint">
      <input type="checkbox" checked={useDiscount} onChange={(e) => setUseDiscount(e.target.checked)} />
      {' '}Apply Special Build discount (−1 resource) to this purchase
    </label>
  ) : null;
  switch (choice.kind) {
    case 'mobilize':
      return (
        <div className="execution-decision">
          <h3>choose a Mobilize destination from {fmt(choice.planetId)}</h3>
          <div className="execution-decision__options">
            {choice.candidates.map((c) => (
              <button key={c.areaId} onClick={() => onAnswer(c.areaId)}>
                {fmt(c.areaId)}{c.enemyContact ? ` — battle vs ${c.enemyUnitCount} unit(s)` : ' — move in'}
                {c.hasOwnBase ? ' · your base' : ''}
              </button>
            ))}
          </div>
        </div>
      );
    case 'mobilizeMove': {
      const byOrigin = new Map<string, typeof choice.options>();
      for (const o of choice.options) if (o.id !== 'done' && o.id !== 'destroy') byOrigin.set(o.fromAreaId, [...(byOrigin.get(o.fromAreaId) ?? []), o]);
      const done = choice.options.find((o) => o.id === 'done');
      const destroy = choice.options.find((o) => o.id === 'destroy');
      return (
        <div className="execution-decision">
          <h3>Mobilize on {fmt(choice.planetId)} — {choice.movedCount} unit(s) moved{choice.battleAreaId ? ` · battle in ${fmt(choice.battleAreaId)}` : ''}</h3>
          <p className="hint">Move units one at a time from any area of this planet (or transport them from a linked planet) into areas of this planet. Only one enemy area may be attacked.</p>
          {[...byOrigin].map(([from, opts]) => (
            <div key={from}>
              <strong>From {fmt(from)}</strong>
              <div className="execution-decision__options execution-decision__options--column">
                {opts.map((o) => (
                  <button key={o.id} className={o.battle ? 'danger' : undefined} onClick={() => onAnswer(o.id)}>{fmt(o.label)}</button>
                ))}
              </div>
            </div>
          ))}
          {destroy && <button className="danger" onClick={() => onAnswer('destroy')}>{destroy.label}</button>}
          {done && <button className="secondary" onClick={() => onAnswer('done')}>{done.label}</button>}
        </div>
      );
    }
    case 'buildUnit':
      return (
        <div className="execution-decision">
          <h3>Build on {fmt(choice.planetId)} — units {choice.unitsBuilt}/{choice.unitLimit}</h3>
          <p className="hint">Build workers, transports and units in any order; press Done to go on to buildings/modules.</p>
          {discountToggle}
          <div className="execution-decision__options execution-decision__options--column">
            {choice.candidates.map((c) => (
              <button key={c.id} className={c.kind === 'done' ? 'secondary' : c.kind === 'destroy' ? 'danger' : undefined}
                onClick={() => c.kind === 'done' || c.kind === 'destroy' ? onAnswer(c.id) : withDiscount(c.id, !!c.discountable)}>
                {fmt(c.label)}{c.kind !== 'done' && c.kind !== 'destroy' ? ` (${c.minerals}m/${c.gas}g)` : ''}
              </button>
            ))}
          </div>
        </div>
      );
    case 'buildUpgrade':
      return (
        <div className="execution-decision">
          <h3>purchase a {choice.category} ({fmt(choice.planetId)})?</h3>
          {discountToggle}
          <div className="execution-decision__options execution-decision__options--column">
            {choice.candidates.map((c) => (
              <button key={c.id} onClick={() => withDiscount(c.id)}>{fmt(c.label)} ({c.minerals}m/{c.gas}g)</button>
            ))}
            <button className="secondary" onClick={() => onAnswer(undefined)}>No {choice.category}</button>
          </div>
        </div>
      );
    case 'buildBase':
      return (
        <div className="execution-decision">
          <h3>build a new base on {fmt(choice.planetId)}?</h3>
          {discountToggle}
          <div className="execution-decision__options">
            {choice.candidates.map((c) => (
              <button key={c.areaId} onClick={() => withDiscount(c.areaId)}>{fmt(c.areaId)}</button>
            ))}
            <button className="secondary" onClick={() => onAnswer(undefined)}>No new base</button>
          </div>
        </div>
      );
    case 'option':
      return <OptionPicker choice={choice} onAnswer={onAnswer} fmt={fmt} round={round} />;
    case 'research':
      return (
        <div className="execution-decision">
          <h3>choose a Technology to research on {fmt(choice.planetId)}</h3>
          <div className="execution-decision__options execution-decision__options--column">
            {choice.candidates.map((c) => (
              <button key={c.id} onClick={() => onAnswer(c.id)} title={c.effect}>
                {c.name} ({c.minerals}m/{c.gas}g)
              </button>
            ))}
            <button className="secondary" onClick={() => onAnswer(undefined)}>Skip (don't research)</button>
          </div>
        </div>
      );
    case 'combatPairing': {
      // A genuine free permutation is a lot of buttons for N>3 front lines; offer the identity
      // pairing (rulebook default) plus a reversed pairing as the two most useful presets, which
      // covers every 1v1/2v2 case exactly and is a reasonable, always-legal subset for larger
      // ones (spec/combat.md leaves the exact UI for this player choice open).
      const n = Math.min(choice.ctx.attFrontTypes.length, choice.ctx.defFrontTypes.length);
      const identity = Array.from({ length: choice.ctx.defFrontTypes.length }, (_, i) => i);
      const reversed = [...identity].reverse();
      return (
        <div className="execution-decision">
          <h3>pair front-line units for this battle</h3>
          <p className="hint">Attackers: {choice.ctx.attFrontTypes.join(', ')} vs Defenders: {choice.ctx.defFrontTypes.join(', ')}</p>
          <div className="execution-decision__options">
            <button onClick={() => onAnswer(identity)}>Pair in order (1st vs 1st, 2nd vs 2nd, …)</button>
            {n > 1 && <button onClick={() => onAnswer(reversed)}>Pair reversed (1st vs last, …)</button>}
          </div>
        </div>
      );
    }
    case 'combatSupport':
      return (
        <div className="execution-decision">
          <h3>assign {choice.unitType} to support which skirmish?</h3>
          <div className="execution-decision__options">
            {choice.eligibleSkirmishIndices.map((i) => (
              <button key={i} onClick={() => onAnswer(i)}>Skirmish #{i + 1}</button>
            ))}
          </div>
        </div>
      );
    case 'combat':
      return (
        <div className="execution-decision">
          <h3>play a Combat card for the {choice.unitType}</h3>
          <div className="execution-decision__options">
            {choice.candidates.map((c) => (
              <button key={c.cardId} onClick={() => onAnswer(c.cardId)}>
                {c.cardId}{c.matchesUnit ? ' (major)' : ' (minor)'} — Att {c.attack} / Def {c.defense}
              </button>
            ))}
          </div>
        </div>
      );
    case 'combatReinforcement':
      return (
        <div className="execution-decision">
          <h3>play a Reinforcement card for the {choice.unitType}?</h3>
          <div className="execution-decision__options">
            {choice.candidates.map((c) => (
              <button key={c.cardId} onClick={() => onAnswer(c.cardId)}>
                {c.cardId} (+{c.attackBonus} Att / +{c.healthBonus} Health)
              </button>
            ))}
            <button onClick={() => onAnswer(undefined)}>Skip Reinforcement</button>
          </div>
        </div>
      );
    case 'payment':
      return <PaymentPicker choice={choice} onAnswer={onAnswer} fmt={fmt} />;
    case 'retreatTarget':
      return (
        <div className="execution-decision">
          <h3>choose a retreat destination ({choice.ctx.survivorCount} unit(s) from {fmt(choice.ctx.fromAreaId)})</h3>
          <div className="execution-decision__options">
            {choice.candidates.map((c) => (
              <button key={c.areaId} onClick={() => onAnswer(c.areaId)}>
                {fmt(c.areaId)} — room for {c.room}{c.isMobilizingArea ? ' · mobilizing area' : ''}
              </button>
            ))}
          </div>
        </div>
      );
  }
}

// Optional abilities asked again and again (Liftoff on every Mobilize, ...): the player may decline
// and ask not to be asked about the same thing again until the end of the round (opt-in, per seat).
const DECLINE_IDS = ['skip', 'no'];
const declineKey = (round: number | undefined, seat: string, context: string) => `sctbg-decline:${round ?? '?'}:${seat}:${context}`;
type OptionChoiceT = Extract<PendingChoice, { kind: 'option' }>;
function OptionPicker({ choice, onAnswer, fmt, round }: { choice: OptionChoiceT; onAnswer: (a: unknown) => void; fmt: Fmt; round?: number }) {
  const decline = choice.options.find((o) => DECLINE_IDS.includes(o.id));
  const key = declineKey(round, choice.seat, choice.context);
  const remembered = (() => { try { return !!decline && round !== undefined && sessionStorage.getItem(key) === decline.id; } catch { return false; } })();
  const sent = useRef(false);
  useEffect(() => { if (remembered && decline && !sent.current) { sent.current = true; onAnswer(decline.id); } }, [remembered, decline, onAnswer]);
  return (
    <div className="execution-decision">
      <h3>{fmt(choice.prompt)}</h3>
      <div className="execution-decision__options execution-decision__options--column">
        {choice.options.map((o) => (
          <button key={o.id} className={DECLINE_IDS.includes(o.id) ? 'secondary' : undefined} onClick={() => onAnswer(o.id)}>
            {fmt(o.label)}
          </button>
        ))}
        {decline && round !== undefined && (
          <button className="ghost" title="Answers the same way, without asking, every time this question comes up again this round"
            onClick={() => { try { sessionStorage.setItem(key, decline.id); } catch { /* private mode */ } sent.current = true; onAnswer(decline.id); }}>
            {fmt(decline.label)} — and don't ask again this round
          </button>
        )}
      </div>
    </div>
  );
}

// Payment (p.18-19): the player places one worker per resource on Resource cards of his choice
// and may force mine (one extra worker beyond a card's capacity, at most twice per card).
// Pre-filled with the standard payment (permanent resources first, no force mining unless needed).
export const AUTOPAY_KEY = 'sctbg-autopay';
// Build order (scope) for which the player chose "standard payment for the rest of this Build".
const AUTOPAY_SCOPE_KEY = 'sctbg-autopay-scope';
const scopeAutopay = (scope?: string) => { try { return !!scope && sessionStorage.getItem(AUTOPAY_SCOPE_KEY) === scope; } catch { return false; } };
type PaymentChoice = Extract<PendingChoice, { kind: 'payment' }>;
function PaymentPicker({ choice, onAnswer, fmt }: { choice: PaymentChoice; onAnswer: (a: unknown) => void; fmt: Fmt }) {
  const [plan, setPlan] = useState<Record<string, number>>({ ...choice.defaultPlan });
  const [autopay, setAutopay] = useState(() => { try { return localStorage.getItem(AUTOPAY_KEY) === '1'; } catch { return false; } });
  const forced = (id: string, n: number) => Math.max(0, n - (choice.sources.find((x) => x.id === id)?.free ?? 0));
  const defaultForces = Object.entries(choice.defaultPlan).some(([id, n]) => forced(id, n) > 0);
  const sent = useRef(false);
  useEffect(() => {
    if ((autopay || scopeAutopay(choice.scope)) && !defaultForces && !sent.current) { sent.current = true; onAnswer(choice.defaultPlan); }
  }, [autopay, defaultForces, choice, onAnswer]);
  const paid = (type: 'minerals' | 'gas') => choice.sources.filter((x) => x.type === type).reduce((n, x) => n + (plan[x.id] ?? 0), 0);
  const ok = paid('minerals') === choice.cost.minerals && paid('gas') === choice.cost.gas;
  const setN = (id: string, n: number) => setPlan((p) => ({ ...p, [id]: n }));
  const toggleAuto = (v: boolean) => { setAutopay(v); try { localStorage.setItem(AUTOPAY_KEY, v ? '1' : '0'); } catch { /* private mode */ } };
  return (
    <div className="execution-decision payment-picker">
      <h3>Pay {choice.cost.minerals}💎 {choice.cost.gas}🟢 — {fmt(choice.what)}</h3>
      <div className="execution-decision__options">
        <button disabled={!ok} onClick={() => onAnswer(plan)}>Confirm payment</button>
        <button className="secondary" onClick={() => setPlan({ ...choice.defaultPlan })}>Standard payment</button>
        {choice.scope && !defaultForces && (
          <button className="secondary" title="Pays this and every later purchase of this Build order with the standard payment, unless it would need force mining"
            onClick={() => { try { sessionStorage.setItem(AUTOPAY_SCOPE_KEY, choice.scope!); } catch { /* private mode */ } sent.current = true; onAnswer(choice.defaultPlan); }}>
            Standard payment for the rest of this Build
          </button>
        )}
      </div>
      <p className="hint">Place one worker per resource on the Resource cards you choose. Beyond a card's capacity you force mine it: the 1st time it becomes partially depleted, the 2nd time it is depleted and removed from the game. Permanent resources cannot be force mined.</p>
      {(['minerals', 'gas'] as const).filter((t) => choice.cost[t] > 0).map((t) => (
        <div key={t} className="payment-picker__type">
          <strong>{t === 'minerals' ? '💎 Minerals' : '🟢 Gas'} {paid(t)}/{choice.cost[t]} {paid(t) === choice.cost[t] ? '✓' : ''}</strong>
          <table className="payment-picker__table">
            <tbody>
              {choice.sources.filter((x) => x.type === t && x.free + x.forceable > 0).map((x) => {
                const n = plan[x.id] ?? 0;
                const f = forced(x.id, n);
                const after = f === 0 ? '' : (x.depletion === 'partial' || f === 2) ? ' ⛔ force mined → DEPLETED' : ' ⚠ force mined → partially depleted';
                return (
                  <tr key={x.id} className={f > 0 ? 'payment-picker__forced' : undefined}>
                    <td>{x.permanent ? x.label : fmt(x.label)}{x.depletion === 'partial' ? ' (partially depleted)' : ''}</td>
                    <td className="hint">free {x.free}{x.forceable ? ` · +${x.forceable} force` : ''}</td>
                    <td>
                      <button className="ghost" aria-label={`Fewer from ${x.label}`} disabled={n <= 0} onClick={() => setN(x.id, n - 1)}>−</button>
                      <span className="payment-picker__n">{n}</span>
                      <button className="ghost" aria-label={`More from ${x.label}`} disabled={n >= x.free + x.forceable || paid(t) >= choice.cost[t]} onClick={() => setN(x.id, n + 1)}>+</button>
                    </td>
                    <td>{after}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
      <label className="hint">
        <input type="checkbox" checked={autopay} onChange={(e) => toggleAuto(e.target.checked)} />
        {' '}Confirm the standard payment automatically when it needs no force mining (you can turn this off any time)
      </label>
    </div>
  );
}
