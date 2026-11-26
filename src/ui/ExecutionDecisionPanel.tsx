// Renders the single currently-pending human decision during an interactive Execution phase
// (see src/engine/game.ts PendingChoice/choose() doc comment): one button per legal candidate,
// grouped/labelled per decision kind. "Every action a human can choose must be choosable" — this
// is the UI half of that requirement; the engine half is beginExecution/resumeExecution pausing
// a generator instead of silently applying a default heuristic for an interactive seat.
import { useState } from 'react';
import type { PendingChoice } from '../engine/index';
import type { Fmt } from './labels';

export default function ExecutionDecisionPanel({ choice, onAnswer, fmt = (s) => s ?? '' }: {
  choice: PendingChoice;
  onAnswer: (answer: unknown) => void;
  fmt?: Fmt;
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
      return (
        <div className="execution-decision">
          <h3>{fmt(choice.prompt)}</h3>
          <div className="execution-decision__options execution-decision__options--column">
            {choice.options.map((o) => (
              <button key={o.id} className={o.id === 'skip' || o.id === 'no' ? 'secondary' : undefined} onClick={() => onAnswer(o.id)}>
                {fmt(o.label)}
              </button>
            ))}
          </div>
        </div>
      );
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
