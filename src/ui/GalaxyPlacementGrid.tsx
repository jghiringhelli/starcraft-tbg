// Table view of the galaxy during planet placement (StarCraft_rules.pdf.txt p.8): every placed
// tile in its grid cell with its navigation-route slots (ticks) and normal routes, plus the
// empty cells where the planet being placed can legally go. Clicking a cell shows its legal
// orientations; each option states the routes that placement forces (galaxyGeometry.ts).
import type { PlanetId, RouteState } from '../engine/types';
import { slotSidesAt, type GalaxyLayout, type PlacementOption, type Side } from '../engine/galaxyGeometry';
import { PLANETS } from '../data/planets';

const CELL = 92;
const R = 30;
const TICK: Record<Side, [number, number]> = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };

function Tile({ planet, x, y, rot, ghost }: { planet: PlanetId; x: number; y: number; rot: number; ghost?: boolean }) {
  const cx = x * CELL; const cy = y * CELL;
  return (
    <g className={`galaxy-grid__tile${ghost ? ' galaxy-grid__tile--ghost' : ''}`} data-planet={planet}>
      <circle cx={cx} cy={cy} r={R} />
      {slotSidesAt(planet, rot).map((s) => (
        <line key={s} className="galaxy-grid__slot" x1={cx + TICK[s][0] * (R - 6)} y1={cy + TICK[s][1] * (R - 6)}
          x2={cx + TICK[s][0] * (R + 6)} y2={cy + TICK[s][1] * (R + 6)} />
      ))}
      <text x={cx} y={cy + 4} textAnchor="middle">{PLANETS[planet]?.name ?? planet}</text>
    </g>
  );
}

export default function GalaxyPlacementGrid({ layout, routes, planet, options, selected, onSelect }: {
  layout: GalaxyLayout;
  routes: readonly RouteState[];
  /** The planet being placed (null: just show the table). */
  planet: PlanetId | null;
  options: PlacementOption[];
  selected: PlacementOption | null;
  onSelect: (o: PlacementOption) => void;
}) {
  const cells = new Map<string, PlacementOption[]>();
  for (const o of options) cells.set(`${o.x},${o.y}`, [...(cells.get(`${o.x},${o.y}`) ?? []), o]);
  const pts = [...Object.values(layout), ...options];
  const xs = pts.map((p) => p.x); const ys = pts.map((p) => p.y);
  const minX = Math.min(0, ...xs); const maxX = Math.max(0, ...xs);
  const minY = Math.min(0, ...ys); const maxY = Math.max(0, ...ys);
  const pad = 0.6 * CELL;
  const vb = `${minX * CELL - pad} ${minY * CELL - pad} ${(maxX - minX) * CELL + 2 * pad} ${(maxY - minY) * CELL + 2 * pad}`;
  const selectedCell = selected ? `${selected.x},${selected.y}` : null;
  const rotations = selectedCell ? cells.get(selectedCell) ?? [] : [];
  return (
    <div className="galaxy-grid">
      <svg viewBox={vb} className="galaxy-grid__svg" role="img" aria-label="Galaxy table layout">
        {routes.filter((r) => r.kind === 'normal' && layout[r.a] && layout[r.b]).map((r) => (
          <line key={r.id} className="galaxy-grid__route" x1={layout[r.a]!.x * CELL} y1={layout[r.a]!.y * CELL}
            x2={layout[r.b]!.x * CELL} y2={layout[r.b]!.y * CELL} />
        ))}
        {selected && planet && selected.connects.map((c) => (
          <line key={`f-${c}`} className="galaxy-grid__route galaxy-grid__route--forced" x1={selected.x * CELL} y1={selected.y * CELL}
            x2={layout[c]!.x * CELL} y2={layout[c]!.y * CELL} />
        ))}
        {Object.entries(layout).map(([id, t]) => <Tile key={id} planet={id} x={t.x} y={t.y} rot={t.rot} />)}
        {planet && [...cells.entries()].map(([k, opts]) => k === selectedCell ? null : (
          <circle key={k} className="galaxy-grid__cell--candidate" data-cell={k} cx={opts[0]!.x * CELL} cy={opts[0]!.y * CELL} r={R}
            onClick={() => onSelect(opts[0]!)} />
        ))}
        {planet && selected && <Tile planet={planet} x={selected.x} y={selected.y} rot={selected.rot} ghost />}
      </svg>
      {planet && selected && (
        <div className="galaxy-rot-options">
          <p className="hint">Orientation of {PLANETS[planet]?.name ?? planet} here (routes are forced by the facing slots):</p>
          {rotations.map((o) => (
            <button key={o.rot} type="button"
              className={`galaxy-rot-option ${o.rot === selected.rot ? 'galaxy-rot-option--selected primary' : ''}`}
              onClick={() => onSelect(o)}>
              ↻ {o.rot * 90}° — {o.connects.length ? `connects to ${o.connects.map((c) => PLANETS[c]?.name ?? c).join(', ')}` : 'first planet'}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
