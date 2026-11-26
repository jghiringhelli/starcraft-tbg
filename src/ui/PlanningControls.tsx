// Buttons for the human seat's legal planning actions (place order). Grouped
// by planet for readability since a seat may have several orderable planets.
import type { PlanningAction } from '../engine/index';

export default function PlanningControls({ legal, onAct }: { legal: PlanningAction[]; onAct: (a: PlanningAction) => void }) {
  const byPlanet = new Map<string, PlanningAction[]>();
  // 'skip' declines an optional placement (Cerebrate Doggath's free order / Will of the Conclave's
  // second order of the turn).
  const skip = legal.find((a) => a.type === 'skip');
  for (const a of legal) {
    if (a.type === 'skip') continue;
    const list = byPlanet.get(a.planet) ?? [];
    list.push(a);
    byPlanet.set(a.planet, list);
  }
  return (
    <div className="planning-controls">
      <h3>Place an order</h3>
      {skip && <button onClick={() => onAct(skip)}>Skip this optional order</button>}
      {[...byPlanet.entries()].map(([planet, actions]) => (
        <div key={planet} className="planning-controls__row">
          <span className="planning-controls__planet">{planet}</span>
          {actions.map((a, i) => (
            <button key={i} onClick={() => onAct(a)}>{a.star ? '✪ Star order' : `${a.special ? '★ ' : ''}${a.kind}`}</button>
          ))}
        </div>
      ))}
    </div>
  );
}
