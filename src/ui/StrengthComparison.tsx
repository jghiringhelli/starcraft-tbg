// Quick strength comparison: shows each faction's military power at a glance.
// This helps players assess relative positions without needing to inspect each planet.
import type { GameState, FactionId } from '../engine/types';
import { CATALOG } from '../engine/index';

const RACE_COLOR: Record<string, string> = {
  terran: 'var(--color-terran)', protoss: 'var(--color-protoss)', zerg: 'var(--color-zerg)',
};

export default function StrengthComparison({ game }: { game: GameState }) {
  const strengths = game.turnOrder.map((fid) => {
    const f = game.factions[fid]!;
    const def = CATALOG.factions[fid]!;
    
    // Count units per faction across all planets
    let unitCount = 0;
    for (const p of Object.values(game.planets)) {
      for (const area of Object.values(p.areas)) {
        unitCount += area.occupants.filter(o => o.faction === fid).length;
      }
    }
    
    // Technology cards owned: play-area techs plus tech-granted cards in the Combat deck/hand/discard
    const techCount = f.technologyInPlay.length
      + [...f.combatDeck, ...f.hand, ...f.combatDiscard].filter((id) => id.includes('-granted-')).length;
    
    // Conquest points for reference
    const cp = f.conquest;
    
    return { fid, def, unitCount, techCount, cp };
  });
  
  // Find max values for scaling bars
  const maxUnits = Math.max(...strengths.map(s => s.unitCount), 1);
  const maxTech = Math.max(...strengths.map(s => s.techCount), 1);
  
  return (
    <div className="strength-comparison">
      <div className="strength-comparison__title">⚔️ Faction Strength</div>
      {strengths.map(({ fid, def, unitCount, techCount, cp }) => (
        <div key={fid} className="strength-row">
          <span className="strength-row__leader" style={{ color: RACE_COLOR[def.race] }}>
            {def.leader}
          </span>
          
          {/* Units bar */}
          <div className="strength-metric">
            <div className="strength-metric__bar" title={`${unitCount} unit(s)`}>
              <div 
                className="strength-metric__fill strength-metric__fill--units"
                style={{ width: `${(unitCount / maxUnits) * 100}%` }}
              />
            </div>
            <span className="strength-metric__label">{unitCount}U</span>
          </div>
          
          {/* Tech bar */}
          <div className="strength-metric">
            <div className="strength-metric__bar" title={`${techCount} tech card(s)`}>
              <div 
                className="strength-metric__fill strength-metric__fill--tech"
                style={{ width: `${(techCount / maxTech) * 100}%` }}
              />
            </div>
            <span className="strength-metric__label">{techCount}T</span>
          </div>
          
          {/* CP indicator */}
          <div className="strength-metric">
            <span 
              className="strength-metric__cp"
              title={`${cp} Conquest Point(s)`}
            >
              {cp}CP
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
