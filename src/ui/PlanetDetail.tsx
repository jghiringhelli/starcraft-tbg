// Big-picture planet detail popover: shows the full-size printed tile art (if the user has
// loaded VASSAL art) plus every area's mechanical conditions transcribed from that same tile
// (src/data/planets.ts — yield type, resource amount, unit limit, ground/flying restriction,
// strategic-area flag). Opened from a small "🔍" button on any planet card, in both the
// galaxy-setup hand/map and the main Planning-phase board, so a player can always see exactly
// what a planet offers before committing to draft it or act on it.
import type { PlanetId } from '../engine/types';
import { PLANETS } from '../data/planets';
import { planetArt } from '../assets/art';

const YIELD_LABEL: Record<string, string> = {
  minerals: '⛏️ Minerals', gas: '💨 Gas', conquest: '🏆 Conquest', none: '— (no resource)',
};

export default function PlanetDetail({ planetId, onClose }: { planetId: PlanetId; onClose: () => void }) {
  const def = PLANETS[planetId];
  const art = planetArt(planetId);
  if (!def) return null;
  return (
    <div className="planet-detail-backdrop" onClick={onClose}>
      <div className="panel planet-detail" onClick={(e) => e.stopPropagation()}>
        <div className="planet-detail__header">
          <h3>{def.name}</h3>
          <span className="badge">{def.expansion === 'bw' ? 'Brood War' : 'Base game'}</span>
          {def.large && <span className="badge">large (5 areas, no internal adjacency limit)</span>}
          <button className="ghost tiny planet-detail__close" onClick={onClose}>✕</button>
        </div>
        {art.overview
          ? <img className="planet-detail__art" src={art.overview} alt={def.name} />
          : <div className="planet-detail__art planet-detail__art--placeholder">No art loaded — showing conditions only</div>}
        <div className="planet-detail__areas">
          {def.areas.map((a, i) => (
            <div key={i} className={`area-cell area-cell--${a.yields} planet-detail__area`}>
              <div className="area-cell__meta">
                <span>{YIELD_LABEL[a.yields] ?? a.yields}{a.yields !== 'none' ? ` — ${a.amount}` : ''}</span>
              </div>
              <div className="planet-detail__area-limit">
                Unit limit {a.unitLimit}{a.limitType !== 'any' ? ` (${a.limitType} only)` : ''}
              </div>
              {a.strategic && <div className="planet-detail__area-strategic">⬡ strategic area</div>}
            </div>
          ))}
        </div>
        {def.notes && def.notes.length > 0 && (
          <p className="hint">{def.notes.join(' ')}</p>
        )}
      </div>
    </div>
  );
}
