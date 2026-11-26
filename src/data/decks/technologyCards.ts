// Technology card catalog (StarCraft_rules.pdf.txt "Technology Cards" p.14-15, Research order
// p.23-24; sc_bw_rules.pdf.txt). Data is GENERATED (technologyCardData.ts, from the VASSAL card
// transcriptions in docs/transcription/*-tech.json); this module adds types, lookups and the
// per-mode / per-leader Technology deck.
//
// Placement (printed on each card, confirmed with the user):
//   - 'combat-deck' (default): on purchase every copy is shuffled into the owner's Combat deck and
//     is thereafter a Combat card (stat card with icons + major/minor values, or a Reinforcement).
//   - 'play-area': "Place in your play area" — a permanent ability, never drawn.
//   - 'return-to-tech-deck': a Combat card that, after use, goes back to the Technology deck
//     (each physical copy individually) and must be bought again.
//
// Editions: Brood War reprinted 8 core titles (Siege Mode, Lockdown, Metabolic Boost, Guardian
// Aspect -> Guardian and Devourer Aspect, Improved Flyer Attack, Dark Swarm, Increased Reaver
// Capacity, Summon Archon -> Summon Archon and Dark Archon). Base mode uses the core printings
// (ids ending in `-core`, docs/transcription/core-removed-tech.json); base+bw uses the BW ones.
//
// Copy ids: physical copy i (1-based) of technology `T` is `T-c{i}`. The Technology deck holds copy
// ids; a combat-deck/return copy id is also the id of its Combat card.

import type { Race, Expansion, UnitType, FactionId, Meta } from '../../engine/types';
import type { CombatCardDef } from './combatCards';
import { REAL_TECHNOLOGY_CARDS } from './technologyCardData';

export type CardPlacement = 'combat-deck' | 'play-area' | 'return-to-tech-deck';
export type TechEdition = 'base' | 'base+bw';

// One physical copy's Combat-card face (see CombatCardDef for every field's rule citation).
export type GrantedCard = Omit<CombatCardDef, 'id' | 'race' | 'expansion' | 'meta' | 'unitType' | 'icons'>;

export interface TechUnlock {
  unitType: UnitType;
  // 'unit' = "paying their cost" (BW wording): the unit's Faction Sheet cost.
  cost: { minerals: number; gas: number } | 'unit';
  destroys: { unitType: UnitType; count: number };
}

export interface RawTechnologyCard {
  id: string;
  name: string;
  race: Race;
  expansion: Expansion;           // printed edition mark (BW glyph or not)
  editions: TechEdition[];        // game modes whose Technology deck contains this printing
  leader?: FactionId;             // only in this faction's deck (Queen of Blades' Kerrigan card)
  icons: (UnitType | 'any' | 'sarah-kerrigan')[];
  cost: { minerals: number; gas: number };
  copies: number;
  placement: CardPlacement;
  art?: Partial<Record<string, string>>;
  cards?: GrantedCard[];          // one per physical copy (absent for play-area titles)
  // Tech-required units (StarCraft_rules.pdf.txt "Tech-required Units" p.36-37).
  unlocks?: TechUnlock[];
}

export interface TechnologyCardDef extends RawTechnologyCard {
  unitType: UnitType | 'any';     // first printed icon (UI grouping)
  meta: Meta;
}

const REAL: Meta = {
  provenance: 'owner-verified',
  source: 'VASSAL module card scans, docs/transcription/{race}-tech.json + core-removed-tech.json',
};

export const TECHNOLOGY_CARDS: TechnologyCardDef[] = REAL_TECHNOLOGY_CARDS.map((t) => ({
  ...t,
  unitType: (t.icons[0] === 'sarah-kerrigan' ? 'infested-terran' : t.icons[0]) as UnitType | 'any',
  meta: REAL,
}));

export const TECHNOLOGY_CARDS_BY_ID = new Map(TECHNOLOGY_CARDS.map((t) => [t.id, t]));

export const techCopyId = (techId: string, copyIndex: number) => `${techId}-c${copyIndex + 1}`;
export function techIdOfCopy(copyId: string): string | undefined {
  const m = /^(.*)-c\d+$/.exec(copyId);
  return m && TECHNOLOGY_CARDS_BY_ID.has(m[1]!) ? m[1] : undefined;
}
export function techOfCopy(copyId: string): TechnologyCardDef | undefined {
  const id = techIdOfCopy(copyId);
  return id ? TECHNOLOGY_CARDS_BY_ID.get(id) : undefined;
}

// Combat cards of every combat-deck / return-to-tech-deck copy, keyed by copy id.
export const TECH_COMBAT_CARDS: CombatCardDef[] = TECHNOLOGY_CARDS.flatMap((t) => (t.cards ?? []).map((g, i) => ({
  ...g,
  id: techCopyId(t.id, i),
  unitType: t.unitType,
  icons: t.icons as CombatCardDef['icons'],
  race: t.race,
  expansion: t.expansion,
  meta: t.meta,
})));

// A faction's starting Technology deck: every printing of its race available in `mode`, one entry
// per physical copy (p.24: the dots on a card give its number of copies in that deck).
export function technologyDeckFor(race: Race, mode: TechEdition, faction: FactionId): string[] {
  return TECHNOLOGY_CARDS
    .filter((t) => t.race === race && t.editions.includes(mode) && (!t.leader || t.leader === faction))
    .flatMap((t) => Array.from({ length: t.copies }, (_, i) => techCopyId(t.id, i)));
}

// Name-based lookup (core and BW printings share a name but not an id).
export function techInPlayNamed(inPlay: readonly string[], name: string): TechnologyCardDef | undefined {
  for (const id of inPlay) {
    const t = TECHNOLOGY_CARDS_BY_ID.get(id);
    if (t?.name === name) return t;
  }
  return undefined;
}

export const TECHNOLOGY_CARDS_BY_UNIT: Record<string, TechnologyCardDef[]> = TECHNOLOGY_CARDS.reduce(
  (acc, c) => { (acc[c.unitType] ??= []).push(c); return acc; },
  {} as Record<string, TechnologyCardDef[]>,
);

// Paraphrased effect summary (UI/log only; never consulted by the engine).
export const TECH_EFFECT: Record<string, string> = {
  'Bunker': '+3 health if you have a base in the battle area.',
  'Charon Boosters': 'Battle start, as defender with a Goliath: opponent destroys 1 of his flying units.',
  'Cloaking Field': 'Terran: your Wraiths and Ghosts in this skirmish gain Cloaking. Protoss (permanent): with a supporting Arbiter, your other units in that skirmish gain Cloaking.',
  'Defense Matrix': 'Permanent: +1 health in each skirmish with a supporting Science Vessel.',
  'EMP Shockwave': "Cancel the opponent's Reinforcement; +3 attack vs Archon or +1 vs other Protoss.",
  'Heal': 'Medic supporting a front-line Marine/Firebat/Ghost: +2 health.',
  'Improved Reactors': 'Permanent: hand limit +1; Recharge a Reinforcement tech once per Action Phase.',
  'Irradiate': '+1 attack; ground/flying splash (only Marine, Firebat, Ghost, Zealot, High Templar or Zerg).',
  'Lockdown': 'Opposing mechanical units in this skirmish lose ground and air attack.',
  'Nuke': 'Ghost: if your front-line survives, opponent destroys 2 more units after splash. Returns to the Technology deck.',
  'Optic Flare': 'If the opponent has no supporting unit, his attack becomes 0.',
  'Restoration': 'Permanent: battle start, with a Medic in the battle, you may draw 1 card.',
  'Scanner Sweep': 'Permanent: battle start, may return it to the Technology deck so all your units in the battle gain Detector.',
  'Siege Mode': 'Siege Tank stat card: ground splash (BW: and Collateral Damage).',
  'Spider Mines': 'Vulture stat card: ground splash unless an opposing unit in the skirmish has Detector.',
  'Stim Packs': 'Marine/Firebat stat card.',
  'Yamato Gun': 'Battlecruiser stat card.',
  'Burrow': 'Zergling/Hydralisk/Defiler stat card; those units of yours in the skirmish gain Cloaking.',
  'Chitinous Plating': 'Ultralisk stat card.',
  'Consume': 'Permanent: battle start, with a Defiler, may destroy one of your units in the battle or a pool worker to draw 3.',
  'Dark Swarm': 'All units in the skirmish lose ground attack, except Firebats, Zerglings, Ultralisks, Zealots (BW: and Dark Templars).',
  'Ensnare': 'Detector; +1 health; opposing support values become 0.',
  'Gamete Meiosis': 'Permanent: hand limit +1; Recharge a Reinforcement tech once per Action Phase.',
  'Guardian Aspect': 'Permanent: build Guardians for 1 gas by destroying 1 Mutalisk on the active planet.',
  'Guardian and Devourer Aspect': 'Permanent: build Guardians/Devourers at their cost by destroying 1 Mutalisk.',
  'Improved Carapace': '+1 health.',
  'Improved Flyer Attack': 'Guardian (BW: and Devourer) stat card.',
  'Infest Command Center': 'Permanent: battle end, with a Queen present, may replace a Terran base in the area with an Infested Command Center.',
  'Lurker Aspect': 'Permanent: build Lurkers for 1 mineral + 1 gas by destroying 1 Hydralisk.',
  'Metabolic Boost': 'Permanent: as attacker, a front-line Zergling strong enough to destroy its target gains +2 health.',
  'Parasite': 'Permanent: Queens gain Detector; as defender, opponent plays faceup in skirmishes with your Queen.',
  'Plague': 'Detector; ground/flying splash that triggers even without destroying a unit.',
  'Pneumatized Carapace': 'Permanent: when attacking, may exceed the unit limit by 3.',
  'Spawn Brooding': 'End of Destroy Units: opponent destroys one of his listed ground units in the skirmish.',
  'Sunken Colony': 'With your base in the battle area: +2 attack vs a ground unit.',
  'Psionic Storm and Cloaking': 'Sarah Kerrigan: +2 attack, Detector, ground/flying splash; Kerrigan gains Cloaking.',
  'Disruptive Web': 'Opposing ground units lose air attack; his Air Support anti-aircraft is negated.',
  'Feedback': 'Opponent destroys 1 of his assist units in the skirmish; his Reinforcement is canceled if no longer matched.',
  'Hallucination': "Cancel the opponent's standard Combat card; he plays a new one.",
  'Increased Carrier Capacity': 'Carrier stat card. Returns to the Technology deck.',
  'Increased Reaver Capacity': 'Reaver stat card: ground splash (BW: and Collateral Damage). Returns to the Technology deck.',
  'Khaydarin Core': 'Permanent: hand limit +1; Recharge a Reinforcement tech once per Action Phase.',
  'Leg Enhancements': 'Permanent: battle start as attacker, opponent destroys 1 ground unit costing less than your Zealot count.',
  'Maelstrom': 'Permanent until used: on an opposing Mobilize, return it to block moves into areas with your Dark Archons.',
  'Mind Control': "Take control of the opponent's front-line unit.",
  'Observers': 'Permanent: battle start, may pay 1 gas so all your units in the battle gain Detector.',
  'Psionic Storm': '+2 attack, Detector, ground/flying splash.',
  'Recall': 'Permanent: after a Mobilize, may move 1 unit from any planet to an area with your Arbiter.',
  'Shield Battery': '+2 health if you have a base in the battle area.',
  'Singularity Charge': '+1 attack.',
  'Stasis Field': 'Both players have a final attack of 0 in this skirmish.',
  'Summon Archon': 'Permanent: build Archons for 1 gas by destroying 2 High Templars.',
  'Summon Archon and Dark Archon': 'Permanent: build Archons (2 High Templars) / Dark Archons (1 Dark Templar) at their cost.',
};
export const techEffect = (t: { name: string }) => TECH_EFFECT[t.name] ?? '';
