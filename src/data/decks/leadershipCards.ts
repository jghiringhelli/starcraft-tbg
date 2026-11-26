// Leadership card catalog (base+bw only) — spec/brood-war.md §5. Each faction has 7 cards
// (3 Stage I, 2 Stage II, 2 Stage III); one is chosen per stage (sc_bw_rules.pdf.txt
// "Leadership Cards", setup step 6 and Regrouping step 5).
//
// FIDELITY: every `text` below is the VERBATIM printed card text, transcribed from the real
// card scans shipped in the VASSAL module (vmod_extracted/images/*Strategy Card*.png, file
// named in `image`). Starting units/workers/transports are the card-bottom values (Stage I);
// `permanentResources` are the permanent-resource icons printed on Endless Hunger / Orbital
// Platform (not part of the text box). `effect` is the internal dispatch key consumed by
// game.ts / setup.ts / galaxySetup.ts / victory.ts (one key per card, = slug of the name).
import type { FactionId, Meta, UnitType } from '../../engine/types';

const REF: Meta = {
  provenance: 'owner-verified',
  source: 'VASSAL module card scans (vmod_extracted/images/*Strategy Card*.png), transcribed verbatim',
};

export type LeadershipStage = 1 | 2 | 3;
export type LeadershipTrait = 'special-victory' | 'hero';

export interface LeadershipCardDef {
  id: string;
  faction: FactionId;
  stage: LeadershipStage;
  name: string;
  trait?: LeadershipTrait;
  heroUnitType?: UnitType;
  /** Stage I only: starting units (transports excluded — see startingTransports). */
  startingUnits?: { unitType: UnitType; count: number }[];
  /** Stage I only: number of starting transports printed on the card. */
  startingTransports?: number;
  startingWorkers?: number;
  /** Added permanent resources [minerals, gas] (Endless Hunger, Orbital Platform). */
  permanentResources?: [number, number];
  effect: string;
  image: string;
  text: string;
  meta: Meta;
}

type Row = Omit<LeadershipCardDef, 'id' | 'meta'>;

const ROWS: Row[] = [
  {"faction": "aldaris", "stage": 1, "name": "Predestined", "effect": "predestined", "trait": "special-victory", "startingUnits": [{"unitType": "zealot", "count": 2}, {"unitType": "dragoon", "count": 1}], "startingTransports": 1, "startingWorkers": 7, "image": "Aldaris Strategy Card Predestined.png", "text": "Special Victory The number of conquest points needed for each opponent to win is raised from 15 to 20. When two or more “The End Draws Near” Event cards are played, you win the game."},
  {"faction": "aldaris", "stage": 1, "name": "Conclave Fleet", "effect": "conclave-fleet", "startingUnits": [{"unitType": "dragoon", "count": 2}], "startingTransports": 1, "startingWorkers": 8, "image": "Aldaris Strategy Card Conclave Fleet.png", "text": "Place in your play area. Whenever you build a unit, you may place it on this card rather than on a planet. When any player's Mobilize order is revealed, you may move any units from this card to a friendly area containing one of your bases (obeying unit limits)."},
  {"faction": "aldaris", "stage": 1, "name": "Riches of Aiur", "effect": "riches-of-aiur", "startingUnits": [{"unitType": "zealot", "count": 1}, {"unitType": "dragoon", "count": 1}], "startingTransports": 1, "startingWorkers": 9, "image": "Aldaris Strategy Card Riches of Aiur.png", "text": "Place in your play area. At the end of each Regrouping Phase, you may “undeplete” up to two partially depleted Resource cards. In addition, your resources may not be depleted by opponents' Event cards."},
  {"faction": "aldaris", "stage": 2, "name": "Fenix", "effect": "fenix", "trait": "hero", "heroUnitType": "dragoon", "image": "Aldaris Strategy Card Fenix.png", "text": "Hero Place a Dragoon with a hero token underneath it in any friendly area or on your “Conclave Fleet” Leadership card (if you selected it). This unit is able to use High Templar and Dragoon combat cards. When this unit is a front-line unit, gain +2 health in the skirmish."},
  {"faction": "aldaris", "stage": 2, "name": "Khala Devotee", "effect": "khala-devotee", "image": "Aldaris Strategy Card Khala Devotee.png", "text": "Place in your play area. At the end of each Planning Phase, you may choose an order stack. Take the bottom order token from that stack and place it on the top."},
  {"faction": "aldaris", "stage": 3, "name": "Destiny", "effect": "destiny", "image": "Aldaris Strategy Card Destiny.png", "text": "The “Check for Special Victory” and “Check for Normal Victory” steps of this Regrouping Phase are skipped."},
  {"faction": "aldaris", "stage": 3, "name": "The Will of the Conclave", "effect": "the-will-of-the-conclave", "image": "Aldaris Strategy Card The Will Of The Conclave.png", "text": "During the next Planning Phase, you may place 2 orders each time you would normally place 1 order (for a maximum of 8 total orders)."},
  {"faction": "tassadar", "stage": 1, "name": "Domination", "effect": "domination", "trait": "special-victory", "startingUnits": [{"unitType": "zealot", "count": 3}], "startingTransports": 1, "startingWorkers": 8, "image": "Tassadar Strategy Card Domination.png", "text": "Special Victory You immediately win the game during a Stage III Regrouping Phase if the following occurs: You control more areas than each individual opponent."},
  {"faction": "tassadar", "stage": 1, "name": "Orbital Platform", "effect": "orbital-platform", "startingUnits": [{"unitType": "dark-templar", "count": 1}, {"unitType": "zealot", "count": 1}], "startingTransports": 1, "startingWorkers": 9, "permanentResources": [2, 0], "image": "Tassadar Strategy Card Orbital Platform.png", "text": "Place this card underneath your Faction Sheet and add the following to your permanent resources."},
  {"faction": "tassadar", "stage": 1, "name": "Warp Gate", "effect": "warp-gate", "startingUnits": [{"unitType": "zealot", "count": 2}, {"unitType": "dragoon", "count": 1}], "startingTransports": 1, "startingWorkers": 7, "image": "Tassadar Strategy Card Warp Gate.png", "text": "Place in your play area. After you place starting units, place your Warp Gate token in any friendly area. At the end of each Regrouping Phase, you may move any units from this area to any one friendly or empty area on any planet."},
  {"faction": "tassadar", "stage": 2, "name": "Gantrithor", "effect": "gantrithor", "trait": "hero", "heroUnitType": "carrier", "image": "Tassadar Strategy Card Gantrithor.png", "text": "Hero Place a Carrier with a hero token underneath it in any friendly area. When this hero is a front-line unit, gain +1 health in the skirmish. When this hero is destroyed, you may destroy 1 enemy unit, base, or installation on the same planet."},
  {"faction": "tassadar", "stage": 2, "name": "Zeratul", "effect": "zeratul", "trait": "hero", "heroUnitType": "dark-templar", "image": "Tassadar Strategy Card Zeratul.png", "text": "Hero Place a Dark Templar with a hero token underneath it in any friendly area. When this hero is a front-line unit, gain +1 attack and +1 health in the skirmish. At the start of a battle: If Zeratul is present, your opponent must destroy one of his ground units."},
  {"faction": "tassadar", "stage": 3, "name": "Return to Aiur", "effect": "return-to-aiur", "image": "Tassadar Strategy Card Return to Aiur.png", "text": "Immediately place up to 8 transports on any navigation route(s). If you cannot place all 8 you may first voluntarily destroy any number of your transports. Your transports cannot be destroyed (except voluntarily) during the next round."},
  {"faction": "tassadar", "stage": 3, "name": "Ultimate Sacrifice", "effect": "ultimate-sacrifice", "image": "Tassadar Strategy Card Ultimate Sacrifice.png", "text": "Destroy one friendly unit to choose any area on the same planet. Destroy all units in the chosen area."},
  {"faction": "overmind", "stage": 1, "name": "The Swarm", "effect": "the-swarm", "trait": "special-victory", "startingUnits": [{"unitType": "zergling", "count": 4}, {"unitType": "hydralisk", "count": 1}], "startingTransports": 1, "startingWorkers": 8, "image": "Overmind Strategy Cards The Swarm.png", "text": "Special Victory You immediately win the game during a Stage III Regrouping Phase if the following occurs: You have a base on at least 3 different planets."},
  {"faction": "overmind", "stage": 1, "name": "Endless Hunger", "effect": "endless-hunger", "startingUnits": [{"unitType": "zergling", "count": 1}, {"unitType": "hydralisk", "count": 2}], "startingTransports": 1, "startingWorkers": 9, "permanentResources": [1, 1], "image": "Overmind Strategy Cards Endless Hunger.png", "text": "Place this card underneath your Faction Sheet and add the following to your permanent resources."},
  {"faction": "overmind", "stage": 1, "name": "The Overmind", "effect": "the-overmind", "startingUnits": [{"unitType": "zergling", "count": 3}, {"unitType": "hydralisk", "count": 2}], "startingTransports": 1, "startingWorkers": 7, "image": "Overmind Strategy Cards The Overmind.png", "text": "Place in your play area. After you place starting units, place your Overmind token in any friendly area. While the token is in play, you receive 1 conquest point at the start of each Regrouping Phase."},
  {"faction": "overmind", "stage": 2, "name": "Torrasque", "effect": "torrasque", "trait": "hero", "heroUnitType": "ultralisk", "image": "Overmind Strategy Cards Torrasque.png", "text": "Hero Place an Ultralisk with a hero token underneath it in any friendly area. At the end of each Regrouping Phase, if Torrasque is not in play, you may place him in an area containing 1 of your bases or Overmind tokens."},
  {"faction": "overmind", "stage": 2, "name": "Cerebrate Doggath", "effect": "cerebrate-doggath", "image": "Overmind Strategy Cards Cerebrate Doggath.png", "text": "Place in your play area. Place your Cerebrate token in any friendly area. While the token is in play, you may place 1 free order at the start of each Planning Phase. This order does not count towards your limit of 4 orders per Planning Phase."},
  {"faction": "overmind", "stage": 3, "name": "Teeming Spawn", "effect": "teeming-spawn", "image": "Overmind Strategy Cards Teeming Spawn.png", "text": "Immediately execute a Build order on any planet. Then, take all of your workers from resource cards and permanent resources and place them into your Worker Pool."},
  {"faction": "overmind", "stage": 3, "name": "The Swarm Flies", "effect": "the-swarm-flies", "image": "Overmind Strategy Cards The Swarm Flies.png", "text": "Destroy up to 1 enemy transport on each navigation route."},
  {"faction": "mengsk", "stage": 1, "name": "Terran Dominion", "effect": "terran-dominion", "trait": "special-victory", "startingUnits": [{"unitType": "marine", "count": 2}, {"unitType": "firebat", "count": 1}, {"unitType": "ghost", "count": 1}], "startingTransports": 1, "startingWorkers": 8, "image": "Arcturus Strategy Card terran dominion.png", "text": "Special Victory You immediately win the game during a Stage III Regrouping Phase if the following occurs: You control every area on 2 planets."},
  {"faction": "mengsk", "stage": 1, "name": "Emperor Arcturus I", "effect": "emperor-arcturus-i", "startingUnits": [{"unitType": "marine", "count": 3}, {"unitType": "firebat", "count": 1}], "startingTransports": 1, "startingWorkers": 9, "image": "Arcturus Strategy Card emperor arcturus.png", "text": "Before players receive starting planet tokens, you may select which starting planet tokens you receive (instead of drawing them randomly). You may then choose to give the first player token to any player."},
  {"faction": "mengsk", "stage": 1, "name": "The Sons of Korhal", "effect": "the-sons-of-korhal", "startingUnits": [{"unitType": "marine", "count": 3}, {"unitType": "medic", "count": 1}, {"unitType": "goliath", "count": 1}], "startingTransports": 1, "startingWorkers": 7, "image": "Arcturus Strategy Card the sons of korhal.png", "text": "Place in your play area. You may use the Star order token. When executing it, you may choose to use it as a Mobilize, Research, or Build order. You may choose to treat it as a special order (following all special order rules and restrictions)."},
  {"faction": "mengsk", "stage": 2, "name": "The Norad II", "effect": "the-norad-ii", "trait": "hero", "heroUnitType": "battlecruiser", "image": "Arcturus Strategy Card the norad 2.png", "text": "Hero Place a Battlecruiser with a hero token underneath it in any friendly area. Then search your deck for any one Combat card and place it in your hand. Then reshuffle your deck. When this hero is a front-line unit, gain +1 health in the skirmish."},
  {"faction": "mengsk", "stage": 2, "name": "Tactical Mastery", "effect": "tactical-mastery", "image": "Arcturus Strategy Card tactical mastery.png", "text": "Place in your play area. Take the 2 special conquest point tokens and place them in any 2 areas not already containing conquest points. An area containing 1 of these tokens is considered to provide 1 conquest point in addition to any other resources or benefits."},
  {"faction": "mengsk", "stage": 3, "name": "Scorched Earth Policy", "effect": "scorched-earth-policy", "image": "Arcturus Strategy Card scorched earth policy.png", "text": "Place 2 free Battlecruisers or Siege Tanks in any friendly area(s). Place in your play area. When you have a front-line Battlecruiser in a skirmish, gain Collateral Damage."},
  {"faction": "mengsk", "stage": 3, "name": "Terran Civilization", "effect": "terran-civilization", "image": "Arcturus Strategy Card terran civilization.png", "text": "Build a free level 3 Barracks, Factory and Starport. Each time you reveal an order during the next Action Phase, you may execute it as if it were a special (gold) Build order. Then place it back in your pile of unused order tokens."},
  {"faction": "raynor", "stage": 1, "name": "Raynor's Raiders", "effect": "raynor-s-raiders", "trait": "special-victory", "startingUnits": [{"unitType": "marine", "count": 2}, {"unitType": "vulture", "count": 1}, {"unitType": "firebat", "count": 1}], "startingTransports": 1, "startingWorkers": 8, "image": "Jim Raynor Strategy Cards raynors raiders.png", "text": "Special Victory You immediately win the game during a Stage III Regrouping Phase if the following occurs: You control at least 6 areas containing minerals and/or gas."},
  {"faction": "raynor", "stage": 1, "name": "Covert Operations", "effect": "covert-operations", "startingUnits": [{"unitType": "marine", "count": 3}, {"unitType": "firebat", "count": 2}], "startingTransports": 1, "startingWorkers": 7, "image": "Jim Raynor Strategy Card covert operations.png", "text": "Place in your play area. Place 3 Ghosts on this card. When you resolve a Mobilize order, you may move any Ghost(s) from this card to the active planet (as if they were on the planet). When you build a Ghost, you may place it on this card (instead of on the active planet)."},
  {"faction": "raynor", "stage": 1, "name": "Storage Facilities", "effect": "storage-facilities", "startingUnits": [{"unitType": "marine", "count": 3}, {"unitType": "vulture", "count": 1}], "startingTransports": 1, "startingWorkers": 9, "image": "Jim Raynor Strategy Cards storage facilities.png", "text": "Place in your play area. At the start of the game, receive 3 resource tokens of your choice. At the start of each Regrouping Phase, gain 1 resource token of your choice for each worker in your Worker Pool (maximum of 3 per Regrouping Phase)."},
  {"faction": "raynor", "stage": 2, "name": "Jim Raynor", "effect": "jim-raynor", "trait": "hero", "heroUnitType": "vulture", "image": "Jim Raynor Strategy Cards jim raynor.png", "text": "Hero Place a Vulture with a hero token underneath it in any friendly area. When it is present at the start of a battle, receive +1 attack in each skirmish. When this hero is a front-line unit, gain +2 health in the skirmish."},
  {"faction": "raynor", "stage": 2, "name": "Make Do with Little", "effect": "make-do-with-little", "image": "Jim Raynor Strategy Cards make due with little.png", "text": "Place in your play area. Each time you execute a Build order, you may build 1 free worker or transport. Each of your “Research and Development” and “Supply” modules are treated as 2 modules of the same type."},
  {"faction": "raynor", "stage": 3, "name": "Psi-Disruptor", "effect": "psi-disruptor", "image": "Jim Raynor Strategy Cards psi-disruptor.png", "text": "Choose a planet with at least 1 friendly unit on it. All opposing units on the planet must immediately retreat (starting with the first player) to adjacent planet(s). Any units that are unable to retreat are destroyed."},
  {"faction": "raynor", "stage": 3, "name": "To the Bitter End", "effect": "to-the-bitter-end", "image": "Jim Raynor Strategy Cards to the bitter end.png", "text": "Each opponent loses 2 conquest points."},
  {"faction": "kerrigan", "stage": 1, "name": "A New Power Rising", "effect": "a-new-power-rising", "trait": "special-victory", "startingUnits": [{"unitType": "zergling", "count": 3}, {"unitType": "hydralisk", "count": 2}], "startingTransports": 1, "startingWorkers": 7, "image": "Queen of Blade Strategy Card A New Power Rising.png", "text": "Special Victory You immediately win the game during a Stage III Regrouping Phase if the following occurs: You control at least 3 areas that provide conquest points."},
  {"faction": "kerrigan", "stage": 1, "name": "Forward Planning", "effect": "forward-planning", "startingUnits": [{"unitType": "zergling", "count": 6}], "startingTransports": 2, "startingWorkers": 8, "image": "Queen of Blade Strategy Card Forward Planning.png", "text": "When setting up the galaxy, you receive 2 bases. During setup, place 1 of them on each planet that you place (instead of 1 base on a single planet)."},
  {"faction": "kerrigan", "stage": 1, "name": "Glimpse the Future", "effect": "glimpse-the-future", "startingUnits": [{"unitType": "infested-terran", "count": 1}, {"unitType": "zergling", "count": 4}], "startingTransports": 0, "startingWorkers": 9, "image": "Queen of Blade Strategy Card Glimpse The Future.png", "text": "During setup, you choose where each player must place his z-axis navigation routes (obeying the normal rules of placement). When placing starting units, place 1 transport on each navigation route of the planet with your base."},
  {"faction": "kerrigan", "stage": 2, "name": "Sarah Kerrigan", "effect": "sarah-kerrigan", "trait": "hero", "heroUnitType": "infested-terran", "image": "Queen of Blade Strategy Card Sarah Kerrigan.png", "text": "Hero Place an Infested Terran with a hero token underneath it in any friendly area. You may then research the “Psionic Storm and Cloaking” Technology cards for free. During combat, this hero uses the major values of all Combat cards and does not have the Sacrifice ability."},
  {"faction": "kerrigan", "stage": 2, "name": "Hasten the End", "effect": "hasten-the-end", "image": "Queen of Blade Strategy Card Hasten The End.png", "text": "Draw the top 4 cards from the Event deck."},
  {"faction": "kerrigan", "stage": 3, "name": "Deathblow", "effect": "deathblow", "image": "Queen of Blade Strategy Card Deathblow.png", "text": "Each time you reveal an order during the next Action Phase, you may execute it as if it were a special (gold) Mobilize order. Then place it back in your pile of unused order tokens."},
  {"faction": "kerrigan", "stage": 3, "name": "Subtle Influence", "effect": "subtle-influence", "image": "Queen of Blade Strategy Card Subtle Influence.png", "text": "Choose a planet on which you have more units than each individual player. During the next Planning Phase, each opponent may not place more than 1 order token on this planet."},
];

export const LEADERSHIP_CARDS: LeadershipCardDef[] = ROWS.map((r) => ({
  id: `leadership-${r.faction}-${r.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}`,
  ...r, meta: REF,
}));

export const LEADERSHIP_CARDS_BY_ID = new Map(LEADERSHIP_CARDS.map((c) => [c.id, c]));
export const LEADERSHIP_CARDS_BY_FACTION_STAGE = new Map<string, LeadershipCardDef[]>();
for (const c of LEADERSHIP_CARDS) {
  const key = `${c.faction}:${c.stage}`;
  const list = LEADERSHIP_CARDS_BY_FACTION_STAGE.get(key) ?? [];
  list.push(c);
  LEADERSHIP_CARDS_BY_FACTION_STAGE.set(key, list);
}

// The Special Victory Leadership card id for each faction (sc_bw_rules.pdf.txt: "If a player
// does not choose his 'Special Victory' Leadership card at the start of the game, then he will
// only be able to win the game by collecting enough conquest points"). Aldaris' SV card is
// Predestined (20-CP threshold for opponents + "The End Draws Near" win).
export const SV_LEADERSHIP_CARD_ID: Partial<Record<FactionId, string>> = Object.fromEntries(
  LEADERSHIP_CARDS.filter((c) => c.trait === 'special-victory').map((c) => [c.faction, c.id]),
);

// Default (AI / headless) pick: prefers the Special-Victory card at Stage I (keeps the
// faction's own SV path open), then the Hero card, then the first card in catalog order.
// Human seats never use this — they choose via the 'leadership-card' option choice.
export function pickLeadershipCard(faction: FactionId, stage: LeadershipStage, exclude: string[] = []): LeadershipCardDef | undefined {
  const options = (LEADERSHIP_CARDS_BY_FACTION_STAGE.get(`${faction}:${stage}`) ?? []).filter((c) => !exclude.includes(c.id));
  if (options.length === 0) return undefined;
  return options.find((c) => c.trait === 'special-victory')
    ?? options.find((c) => c.trait === 'hero')
    ?? options[0];
}
