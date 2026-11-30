// Event card catalog: transcribed from the VASSAL module's card face images
// (vmod_extracted/images/*.png — each Event card's front is fully legible art/text).
//
// FIDELITY NOTE (root SPEC §5): card names, stage, and full text are 'owner-verified' — read
// directly off the card images. Per-name COPY COUNTS are derived from the number of distinct
// VASSAL CardSlot pieces sharing that name/stage in vmod_extracted/buildFile.xml.
// RECONCILED: base game alone has 70 Event cards (25 Stage I / 25 Stage II / 20 Stage III —
// StarCraft_rules.pdf.txt:150-151); Brood War adds exactly 7 more Event cards on top of the base
// set (sc_bw_rules.pdf.txt:34, "7 Event cards"). 70 + 7 = 77, matching this file's totals
// (28 Stage I / 28 Stage II / 21 Stage III = +3/+3/+1 vs. base, summing to +7). The counts here
// are correct for base+Brood War combined, not a discrepancy; `copies` is 'owner-verified'.
//
// Stage assignment is 'owner-verified': it matches the VASSAL prototype used for each card
// (eventcard1/2/3 = Stage I/II/III), cross-confirmed against the one stage mapping the
// rulebook states explicitly (sc_bw_rules.pdf.txt:678-681 — "Subtle Planning" (stage I),
// "Heroic Strategy" (stage II), "Inspiring Leadership" (stage III)), which matches exactly.
import type { Meta } from '../../engine/types';

const REF: Meta = {
  provenance: 'owner-verified',
  source: 'vmod_extracted/images/*.png (VASSAL module card faces) + buildFile.xml (stage/copies)',
  notes: ['Base (70) + Brood War (+7) = 77 total; reconciled against StarCraft_rules.pdf.txt:150-151 and sc_bw_rules.pdf.txt:34 (see file header).'],
};

export type EventStage = 1 | 2 | 3;
// 'immediate': resolve once then discard/shuffle back per its own text.
// 'play-area': place in the owner's play area; stays until a stated trigger discards it.
// 'common-play-area': "The End Draws Near" — placed in the shared play area, not a player's.
export type EventPlacement = 'immediate' | 'play-area' | 'common-play-area';

export interface EventCardDef {
  id: string;
  name: string;
  stage: EventStage;
  copies: number;
  category: 'strategy' | 'action' | 'unique';
  placement: EventPlacement;
  /** 'bw': one of the 7 Event cards Brood War adds (sc_bw_rules.pdf.txt:34); never in a base game. */
  expansion: 'base' | 'bw';
  text: string;
  meta: Meta;
}

type Row = [string, EventStage, number, EventCardDef['category'], EventPlacement, string];

const ROWS: Row[] = [
  // ---- Stage I ----
  ['Advanced Reconnaissance', 1, 2, 'action', 'play-area',
    'Place in your play area. Discard at the start of a battle: Your opponent must play his Combat cards first in the battle, and he must place them all faceup.'],
  ['Aggressive Strategy', 1, 2, 'strategy', 'play-area',
    'Strategy. Place in your play area. Your Combat card hand limit is increased by 1. In addition, you may draw 1 additional Combat card each time you start a battle. You must discard this card if you execute another Strategy Event card.'],
  ['Base Construction', 1, 2, 'action', 'immediate',
    'Immediately purchase one building or module at a discount of 1 resource.'],
  ['Defensive Strategy', 1, 2, 'strategy', 'play-area',
    'Strategy. Place in your play area. Whenever an opponent starts a battle against you, you may draw 2 additional Combat cards. You must discard this card if you execute another Strategy Event card.'],
  ['Desperate Measures', 1, 1, 'action', 'play-area',
    'Place in your play area. After revealing a special order during the Action Phase, you may discard this card to execute it and place it back in your pile of unused order tokens (instead of in your special order pool).'],
  ['Emergency Rerouting', 1, 2, 'action', 'immediate',
    'Move up to 2 of your transports to any other navigation routes OR gain 1 free transport on any navigation route.'],
  ['Encrypted Data Chip', 1, 1, 'action', 'immediate',
    'Receive 1 mineral or 1 gas resource token. You may then immediately purchase one of the following technologies for free: "Parasite," "Cloaking Field," or "Restoration."'],
  ['Flawless Defense Plan', 1, 2, 'action', 'play-area',
    'Place in your play area. Discard at the start of a battle: In this battle, you gain +2 health in each skirmish.'],
  ['Navigation Error', 1, 2, 'action', 'immediate',
    'Choose either end of any z-axis navigation route. Switch its location with either end of any other z-axis navigation route. Transports on these routes move as well. Both ends of a z-axis navigation route may never connect to the same planet.'],
  ['Preemptive Action', 1, 1, 'action', 'play-area',
    'Place in your play area. Discard at the start of the Planning Phase: Place one of your orders on any planet (according to normal placement rules). You will still place 4 more orders during this planning phase.'],
  ['Refinery Bombardment', 1, 2, 'action', 'immediate',
    'Choose one resource-providing area. If the resource is partially depleted, deplete it. If the resource is undepleted, partially deplete it.'],
  ['Retreat', 1, 2, 'action', 'play-area',
    'Place in your play area. Discard at the start of a battle: The battle is canceled and no cards are drawn. Move all of your units from the area into one friendly or empty area on the same planet. Units in excess of the unit limit are destroyed.'],
  ['Retreat', 2, 2, 'action', 'play-area',
    'Place in your play area. Discard at the start of a battle: The battle is canceled and no cards are drawn. Move all of your units from the area into one friendly or empty area on the same planet. Units in excess of the unit limit are destroyed.'],
  ['Scouting Party', 1, 2, 'action', 'immediate',
    'Immediately gain the following units in one friendly or empty area. 2 free Marines OR 2 free Zerglings OR 1 free Zealot.'],
  ['Subtle Planning', 1, 1, 'action', 'play-area',
    'Place in your play area. During the "Choose Leadership cards" step of the Regrouping Phase, you may discard this card to choose your Leadership card after all other players have revealed theirs.'],
  ['Technological Advance', 1, 2, 'action', 'immediate',
    'Immediately purchase the technology of your choice at a discount of 1 resource. You may choose to add one of the purchased cards directly to your hand. Then shuffle your discard pile into your Combat deck.'],
  ['Versatile Strategy', 1, 2, 'strategy', 'play-area',
    'Strategy. Place in your play area. You may execute 2 Event cards during each future Regrouping Phase (instead of 1). You must discard this card if you execute another Strategy Event card.'],

  // ---- Stage II ----
  ['Adaptive Strategy', 2, 1, 'strategy', 'play-area',
    'Strategy. Place in your play area. When playing a Combat card directly from your deck, you may draw 2, look at them, and choose 1 to play and 1 to discard. You must discard this card if you execute another Strategy Event card.'],
  ['Air Support', 2, 2, 'action', 'immediate',
    'Immediately gain the following units in one friendly or empty area. 1 free Wraith OR 1 free Mutalisk OR 1 free Scout.'],
  ['Brilliant Engineering', 2, 1, 'action', 'immediate',
    'Immediately receive one free building or module.'],
  ['Fortified Position', 2, 1, 'action', 'immediate',
    'Immediately execute a Defend order, then place it back in your pile of unused order tokens.'],
  ['Heroic Strategy', 2, 1, 'strategy', 'play-area',
    'Strategy. Place in your play area. Gain Collateral Damage in skirmishes where you exceed your opponent\'s health by 3 or more, or you have a front-line hero unit. You must discard this card if you execute another Strategy Event card.'],
  ['Industrial Strategy', 2, 1, 'strategy', 'play-area',
    'Strategy. Place in your play area. At the start of each Regrouping Phase: You may spend 1 mineral and 1 gas to gain 1 conquest point. You must discard this card if you execute another Strategy Event card.'],
  ['Invasion Preparation', 2, 2, 'action', 'immediate',
    'Immediately gain 1 free transport in each of two different navigation routes OR gain 1 free Wraith, Scout, or Mutalisk in one friendly area.'],
  ['Flawless Attack Plan', 2, 2, 'action', 'play-area',
    'Place in your play area. Discard at the start of a battle: In this battle, you gain +2 attack in each skirmish.'],
  ['Progressive Strategy', 2, 2, 'strategy', 'play-area',
    'Strategy. Place in your play area. At the start of each Regrouping Phase: You may draw the top card of the Event deck. You must discard this card if you execute another Strategy Event card.'],
  ['Refinery Sabotage', 2, 2, 'action', 'immediate',
    'Choose up to two resource-providing areas. In each of the areas, if the resource is partially depleted, deplete it. If the resource is undepleted, partially deplete it.'],
  ['Reinforcements', 2, 2, 'action', 'immediate',
    'Immediately gain the following units in one friendly or empty area. 1 free Marine and 1 free Siege Tank OR 1 free Hydralisk and 1 free Ultralisk OR 1 free Zealot and 1 free Reaver.'],
  ['Rich Vein', 2, 2, 'action', 'immediate',
    'Immediately gain 2 free workers and place them in your Worker Pool area. You may then remove a partially depleted token from one resource of your choice. (If you do, also flip the corresponding Resource card faceup.)'],
  ['Saboteur', 2, 2, 'action', 'immediate',
    'Choose one Event card in an opponent\'s play area and discard it from play.'],
  ['Specialized Strategy', 2, 1, 'strategy', 'play-area',
    'Strategy. Place in your play area. At the start of each Regrouping Phase: Choose up to 2 Combat cards from your discard pile or deck and add them to your hand. You must discard this card if you execute another Strategy Event card.'],
  ['Stellar Maelstrom', 2, 2, 'action', 'immediate',
    'Immediately choose one navigation route. Any transports in the navigation route are destroyed.'],
  ['Unexpected Action', 2, 1, 'action', 'play-area',
    'Place in your play area. Discard at the end of the Planning Phase: Place one of your orders on any planet (according to normal placement rules). This will be the fifth order you place this phase.'],
  ["Xel'Naga Artifact", 2, 1, 'action', 'immediate',
    'Receive 2 mineral and 1 gas resource tokens. You may then immediately purchase one of the following technologies for free: "Consume," "Defensive Matrix," or "Maelstrom."'],

  // ---- Stage III ----
  ['Accelerated Progress', 3, 2, 'action', 'immediate',
    'Draw the top card of the Event deck and immediately execute it.'],
  ['Double Time', 3, 2, 'action', 'play-area',
    'Place in your play area. Immediately before executing one of your orders: You may discard this card to remove all of your workers from your Resource cards and place them in your Worker Pool area.'],
  ['Flagship', 3, 2, 'action', 'immediate',
    'Immediately gain the following units in one friendly or empty area. 1 free Battlecruiser OR 1 free Guardian and 1 free Scourge OR 1 free Carrier.'],
  ['Informant', 3, 2, 'action', 'immediate',
    'Immediately take one Event card that is in an opponent\'s play area and execute it (place it in your play area instead).'],
  ['Inspiring Leadership', 3, 1, 'action', 'immediate',
    'Immediately select, and execute, one of your unused Stage II Leadership cards.'],
  ['Materials Shortage', 3, 1, 'action', 'immediate',
    'Choose up to three resource-providing areas. In each of the areas, if the resource is partially depleted, deplete it. If the resource is undepleted, partially deplete it.'],
  ['Stalling Tactic', 3, 3, 'action', 'immediate',
    'Gain 1 conquest point and shuffle this card back into the Event card deck.'],
  ['Surprise Assault', 3, 2, 'action', 'immediate',
    'Immediately choose one area. You may move up to two of your units from the chosen area to one empty or friendly area on any planet. Units in excess of the unit limit are destroyed.'],
  ['Technological Breakthrough', 3, 2, 'action', 'immediate',
    'Immediately receive the technology of your choice for free. You may choose to add any of the newly gained Technology cards directly into your hand. Then shuffle your discard pile into your Combat deck.'],
  ['The End Draws Near', 3, 3, 'unique', 'common-play-area',
    'You must immediately execute this card and place it into the common play area. You may then either gain 1 conquest point OR execute another Event card. If two or more "The End Draws Near" cards are in the common play area at the end of the Play Event Cards step, the game ends.'],
  ['Unconventional Strategy', 3, 1, 'strategy', 'play-area',
    'Strategy. Place in your play area. You may use each of your special orders each Planning Phase (no matter how many R&D modules you have). You must discard this card if you execute another Strategy Event card.'],
];

// The 7 Brood War Event cards (+3 Stage I / +3 Stage II / +1 Stage III vs. the base 25/25/20).
// The rulebook names three ("No Leadership Cards" option, sc_bw_rules.pdf.txt:678-681); the other
// four are the only ones using Brood War-only components: the special order pool (Desperate
// Measures), resource tokens + Brood War technologies (Encrypted Data Chip: Restoration;
// Xel'Naga Artifact: Maelstrom) and the Defend order (Fortified Position).
const BW_EVENTS = new Set(['Subtle Planning', 'Desperate Measures', 'Encrypted Data Chip',
  'Heroic Strategy', 'Fortified Position', "Xel'Naga Artifact", 'Inspiring Leadership']);

// "Retreat" is printed in both Stage I and Stage II (VASSAL: "Retreat.png" / "Retreat Stage 2.png");
// the Stage II printing gets its own id so its stage is tracked correctly.
export const EVENT_CARDS: EventCardDef[] = ROWS.map(([name, stage, copies, category, placement, text], i) => ({
  id: `event-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
    + (ROWS.slice(0, i).some((r) => r[0] === name) ? `-stage-${stage}` : ''),
  name, stage, copies, category, placement, text, expansion: BW_EVENTS.has(name) ? 'bw' : 'base', meta: REF,
}));

/** Both printings of "Retreat" (identical text, Stage I and Stage II). */
export const RETREAT_EVENT_IDS: readonly string[] = EVENT_CARDS.filter((c) => c.name === 'Retreat').map((c) => c.id);

export const EVENT_CARDS_BY_ID = new Map(EVENT_CARDS.map((c) => [c.id, c]));
