// Research Browser: Shows all available technology cards for the current faction.
// Helps players plan their research orders by seeing costs, benefits, and availability.
import type { FactionId, GameState } from '../engine/types';
import { CATALOG } from '../engine/index';
import { TECHNOLOGY_CARDS_BY_ID, technologyDeckFor, techIdOfCopy, techEffect } from '../data/decks/technologyCards';

export default function ResearchBrowser({ game, seat }: { game: GameState; seat: FactionId }) {
  const f = game.factions[seat]!;
  const def = CATALOG.factions[seat]!;

  // All tech cards for this faction's race in current game mode
  // This faction's own Technology deck for the game's edition (core vs BW printings, leader cards).
  const deckIds = [...new Set(technologyDeckFor(def.race, game.mode === 'base+bw' ? 'base+bw' : 'base', seat).map((id) => techIdOfCopy(id)!))];
  const allTech = deckIds
    .map((id) => TECHNOLOGY_CARDS_BY_ID.get(id)!)
    .map((c) => {
      const remaining = f.technologyDeck.filter((id) => techIdOfCopy(id) === c.id).length;
      const researched = c.copies - remaining;
      return { ...c, researched, remaining, effect: techEffect(c) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  // Group by availability: available (still in deck), researched (sold out), total
  const available = allTech.filter((t) => t.remaining > 0);
  const soldOut = allTech.filter((t) => t.remaining === 0);

  return (
    <div className="research-browser">
      <div className="research-browser__header">
        <h3>🔬 Research Available</h3>
        <span className="research-browser__count">{available.length} to research</span>
      </div>

      {available.length === 0 ? (
        <div className="research-browser__empty">
          All technologies researched! (Or none available for {def.race})
        </div>
      ) : (
        <>
          {/* Available Research */}
          <div className="research-browser__section">
            <div className="research-browser__section-title">Available Now</div>
            <div className="research-browser__cards">
              {available.map((t) => (
                <div key={t.id} className="research-card">
                  <div className="research-card__name">{t.name}</div>
                  <div className="research-card__details">
                    <span className="research-card__cost" title={`Cost: ${t.cost.minerals}M + ${t.cost.gas}G`}>
                      💎 {t.cost.minerals}M {t.cost.gas}G
                    </span>
                    {t.expansion === 'bw' && <span className="research-card__expansion">BW</span>}
                  </div>
                  <div className="research-card__benefit">{t.effect}</div>
                  <div className="research-card__copies" title={`${t.remaining} copy(ies) left in deck`}>
                    {t.remaining}x available
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Sold Out Research */}
          {soldOut.length > 0 && (
            <div className="research-browser__section">
              <div className="research-browser__section-title">Already Researched</div>
              <div className="research-browser__cards research-browser__cards--sold-out">
                {soldOut.map((t) => (
                  <div key={t.id} className="research-card research-card--sold-out">
                    <div className="research-card__name">{t.name}</div>
                    <div className="research-card__details">
                      <span className="research-card__cost">💎 {t.cost.minerals}M {t.cost.gas}G</span>
                    </div>
                    <div className="research-card__benefit">{t.effect}</div>
                    <div className="research-card__sold-out">✓ Complete</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
