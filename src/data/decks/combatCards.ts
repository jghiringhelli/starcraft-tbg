// Combat card catalog: (unit, attack, defense, condition) triples transcribed from the
// "StarCraft: Unit, Combat & Tech Reference" sheet (fan-made by Steve Evans / bonesaw.us,
// docs/manuals/bw_ref_pages/page0.png [Protoss], page2.png [Terran], page4.png [Zerg]),
// itself compiled from the real printed Combat cards (108 base / more with BW).
//
// FIDELITY NOTE (root SPEC §5): attack/defense numbers and support-unit conditions are read
// directly off that reference sheet and are legible with high confidence — tagged 'owner-verified'.
// CONFIRMED: each row is a faithful transcription of one distinct printed Combat card's stat
// line; every bonus/keyword ("w/ X", "+N Att vs Fly", "Ground/Fly Splash", etc.) is scoped
// exactly as printed to the specific named unit pairing on that card (e.g. the Valkyrie's
// 'w/ Goliath, +2 Att vs fly, Fly Splash' row applies only when paired with a Goliath, not to
// the Valkyrie's other rows) — this scoping is preserved 1:1 in `condition`/`keywords` below.
// Copies: every starting combat card is individually numbered on the physical card ("N/18" in
// the core game, "N/20" with Brood War), so each row is exactly one physical card and the
// starting deck is 18 (core) or 20 (core + Brood War) cards per race, as built by
// startingCombatDeck().

import type { Race, Expansion, UnitType, EffectKey, Meta } from '../../engine/types';

export interface CardAbility {
  gate?: UnitType[];
  attack?: number;
  health?: number;
  vsFlyingAttack?: number;
  splash?: 'ground' | 'flying' | 'ground/flying';
  splashTargets?: UnitType[];
  collateralDamage?: boolean;
  // Core Scourge cards (Zerg 10-12/18, FAQ v1.1 errata, base mode only): "End of the Destroy Units
  // step: if your front-line unit was not destroyed, destroy it. If this happens, and your
  // opponent's front-line unit is flying, it is also destroyed. Does not trigger Splash Damage."
  scourgeStrike?: boolean;
  // Spider Mines: the splash applies only if no opposing unit in the skirmish has Detector.
  splashUnlessOpponentDetector?: boolean;
  // Burrow: your units of these types in this skirmish gain Cloaking.
  grantCloaking?: string[];
  // Nuke: if your front-line unit survives the Destroy Units step, the opponent destroys this many
  // additional units at the end of the Splash Damage step.
  nuke?: number;
}

// "Lose attack capability" family (Lockdown, Dark Swarm, Disruptive Web): the affected units can
// no longer target ground and/or flying units in this skirmish (no damage, no support value against
// that front-line unit — "Attack Capabilities", StarCraft_rules.pdf.txt p.30).
export interface LoseAttack {
  who: 'opponent' | 'both';
  units?: UnitType[];             // only these unit types are affected
  except?: UnitType[];            // every unit except these is affected
  movement?: 'ground' | 'flying'; // only units of this movement type are affected
  capability: 'ground' | 'flying' | 'both'; // which targeting capability is lost
  airSupport?: boolean;           // Disruptive Web: also the opponent's Air Support anti-aircraft bonus
}

export interface CombatCardDef {
  id: string;
  // Primary (first-printed) unit icon; `icons` is the full set printed on the card.
  unitType: UnitType | 'any';
  // Unit icons printed on the card (StarCraft_rules.pdf.txt p.28 "Unit Icons"): the card's major
  // values apply if ANY of these matches the front-line unit.
  icons?: (UnitType | 'any' | 'sarah-kerrigan')[];
  // Printed minor values (small numbers, used when no icon matches the front-line unit).
  minorAttack?: number;
  minorDefense?: number;
  // Printed card number and deck size ("N/18" core deck, "N/20" Brood War deck).
  number?: number;
  deckSize?: 18 | 20;
  // Printed special abilities (p.28: usable only when an icon matches the front-line unit). Each
  // entry may carry its own front-line gate ("If your front-line unit is a Firebat ...").
  abilities?: CardAbility[];
  // Splash damage keyword on a Reinforcement card (p.39) and, optionally, the only unit types
  // it may destroy. Standard cards carry splash inside `abilities`.
  splash?: 'ground' | 'flying' | 'ground/flying';
  splashTargets?: UnitType[];
  // Terran BW reinforcement: "if possible, move one of your workers from the Worker Pool to the
  // Unavailable Pool" when played.
  workerToUnavailable?: boolean;
  // Image filename per faction (VASSAL module naming), for the BYO-art pipeline.
  art?: Partial<Record<string, string>>;
  race: Race;
  expansion: Expansion;
  attack: number;
  defense: number;
  condition?: string;      // paraphrased support/target condition printed on the card
  keywords?: EffectKey[];
  // Reinforcement Combat card (see GrantedCard in technologyCards.ts for the authoritative rule
  // citation): played alongside a standard Combat card instead of replacing it.
  reinforcement?: boolean;
  attackBonus?: number;
  healthBonus?: number;
  specialtySupport?: boolean;
  requiresSupport?: boolean;
  requiresOwnBase?: boolean;
  requiresVsGround?: boolean;
  nullifyOpponentSupport?: boolean;
  nullifyAttack?: 'opponent' | 'both';
  forceDestroy?: 'ground' | 'flying' | 'assist';
  nullifyOpponentReinforcement?: boolean;
  // Hallucination (High Templar, Reinforcement): "Cancel your opponent's standard Combat card.
  // He must play a new one (from his choice of his hand or directly from his deck)"
  // (StarCraft_rules.pdf.txt "Cancel" keyword example, p.38). Resolved as: the opponent's
  // already-discarded standard card is voided and replaced by re-invoking the same standard-card
  // pick (their hand already lacks the canceled card since it was removed on play) — if their
  // hand holds no other legal card, this naturally falls through to "directly from his deck" via
  // drawCombatCards. Per the "Cancel" keyword's resolution order, the attacker's Cancel ability
  // always resolves before the defender's.
  cancelOpponentMajorCard?: boolean;
  conditionalAttackBonus?: { unitType?: UnitType; race?: Race; bonus: number }[];
  // Disruptive Web (Corsair, Reinforcement, BW): "strips away the anti-air capabilities of
  // opposing ground units" (user-confirmed card text). Rather than re-modeling every card's
  // baked-in "+N Att vs Fly" number as a live conditional modifier (a catalog-wide change), this
  // derives the exact bonus each such card already prints — parsed once, at load time, from the
  // very same `condition` text that already documents it 1:1 per the FIDELITY NOTE above — so
  // Disruptive Web (and any future "cancel a printed vs-fly bonus" effect) can subtract exactly
  // that amount from the opposing card's effective attack for the skirmish. Undefined/0 for
  // every card that doesn't print such a bonus.
  vsFlyAttackBonus?: number;
  // ---- Technology-card Reinforcement semantics (docs/transcription/*-tech.json) ----
  // Your units of these types in this skirmish gain Cloaking ('sarah-kerrigan' = that hero).
  grantCloaking?: string[];
  loseAttack?: LoseAttack;
  // Heal: also requires your front-line unit to be one of these.
  requiresFrontLine?: UnitType[];
  // Optic Flare: only if the opponent has no supporting unit in this skirmish.
  requiresOpponentNoSupport?: boolean;
  // Plague: its splash triggers whether or not you destroy a unit in this skirmish.
  splashAlwaysTriggers?: boolean;
  // Spawn Brooding: the unit types the opponent may choose among for `forceDestroy`.
  forceDestroyTargets?: UnitType[];
  // Feedback: after the opponent destroys an assist unit, his Reinforcement card is canceled if
  // none of its icons still matches one of his units in the skirmish.
  feedback?: boolean;
  // Mind Control: take control of the opposing front-line unit at the end of the Destroy Units step.
  mindControl?: boolean;
  meta: Meta;
}

import { REAL_COMBAT_CARDS } from './combatCardData';

const REAL: Meta = {
  provenance: 'owner-verified',
  source: 'VASSAL module card scans, transcribed in docs/transcription/{race}-combat.json',
};

export const COMBAT_CARDS: CombatCardDef[] = REAL_COMBAT_CARDS.map((c) => ({ ...c, meta: REAL }));

// Brood War "Combat Card Changes" (sc_bw_rules.pdf.txt p.4): remove these core (N/18) cards from
// each race's deck and add the race's N/20 cards, giving 20-card decks.
export const BW_REMOVED_CORE_NUMBERS: Record<Race, number[]> = {
  terran: [4, 5, 15, 17, 18],
  zerg: [6, 10, 11, 12, 14],
  protoss: [1, 2, 9],
};

// Starting Combat deck of a race for the chosen mode: base = the 18 core cards; base+bw = the core
// cards not removed by Brood War plus the 20-card-deck additions.
// Art: the removed core cards are kept "for any future uses of the core game" (BW p.5), so base mode
// always uses the core values. Core cards whose N/20 reprint only adds expansion units (Zerg 6, 14;
// Protoss 1, 2, 9) reuse the reprint's image; the others have no image until scanned.
export function startingCombatDeck(race: Race, mode: 'base' | 'base+bw'): CombatCardDef[] {
  const own = COMBAT_CARDS.filter((c) => c.race === race);
  if (mode === 'base') return own.filter((c) => c.deckSize === 18);
  const removed = new Set(BW_REMOVED_CORE_NUMBERS[race]);
  return own.filter((c) => c.deckSize === 20 || (c.deckSize === 18 && !removed.has(c.number ?? -1)));
}

export const COMBAT_CARDS_BY_UNIT: Record<string, CombatCardDef[]> = COMBAT_CARDS.reduce(
  (acc, c) => { for (const u of c.icons ?? [c.unitType]) (acc[u] ??= []).push(c); return acc; },
  {} as Record<string, CombatCardDef[]>,
);

export const COMBAT_CARDS_BY_ID = new Map(COMBAT_CARDS.map((c) => [c.id, c]));

// Test hook: makes extra (fixture) cards resolvable by id without adding them to any real deck.
export function registerCombatCards(cards: CombatCardDef[]): void {
  for (const c of cards) COMBAT_CARDS_BY_ID.set(c.id, c);
}
