// Combat card face resolution (StarCraft_rules.pdf.txt p.28-30, "Combat Card Elements" and
// "Compare Values"): if one of the card's unit icons matches the front-line unit, the player
// uses the card's MAJOR attack/health values and may use its special ability; otherwise he uses
// the printed MINOR values and the special ability does not apply.
import type { CombatCardDef } from '../data/decks/combatCards';
import { CATALOG } from '../data/catalog';

// Sentinel answer to a `combat` choice: play the top card of the Combat deck face-down instead of
// a card from hand ("a player may play the top card of his Combat deck instead", p.28).
export const DRAW_FROM_DECK = '__draw-from-deck__';

export function cardIcons(card: CombatCardDef): string[] {
  return card.icons && card.icons.length > 0 ? card.icons : [card.unitType];
}

export function cardMatchesUnit(card: CombatCardDef, unitType: string): boolean {
  const icons = cardIcons(card);
  return icons.includes('any') || icons.includes(unitType);
}

// Unit icons a front-line unit can use. Leadership heroes (sc_bw_rules.pdf.txt "Hero"; each hero
// unit type belongs to exactly one Leadership card): "Fenix" (hero Dragoon) "is able to use High
// Templar and Dragoon combat cards"; the 'sarah-kerrigan' icon (Psionic Storm and Cloaking)
// matches only the "Sarah Kerrigan" hero (an Infested Terran).
export type FrontUnit = string | { unitType: string; isHero?: boolean };
function iconTypesOf(unit: FrontUnit): string[] {
  const o = typeof unit === 'string' ? { unitType: unit } : unit;
  if (o.isHero && o.unitType === 'dragoon') return ['dragoon', 'high-templar'];
  if (o.isHero && o.unitType === 'infested-terran') return ['infested-terran', 'sarah-kerrigan'];
  return [o.unitType];
}
// "Sarah Kerrigan": "During combat, this hero uses the major values of all Combat cards".
const alwaysMajor = (unit: FrontUnit) => typeof unit !== 'string' && !!unit.isHero && unit.unitType === 'infested-terran';

export function cardMatchesOccupant(card: CombatCardDef, o: { unitType: string; isHero?: boolean }): boolean {
  const icons = cardIcons(card);
  return icons.includes('any') || iconTypesOf(o).some((t) => icons.includes(t));
}

export interface CardFace {
  major: boolean;          // an icon matches -> major values + special abilities
  abilityActive: boolean;  // alias of `major` for keyword abilities carried by the card
  attack: number;          // printed value (major/minor) + active ability bonuses
  health: number;
  splash?: SplashHit;      // splash keyword granted by an active ability
  collateralDamage: boolean;
  scourgeStrike: boolean;  // core Scourge card ability (see CardAbility.scourgeStrike)
  splashUnlessOpponentDetector: boolean; // Spider Mines
  grantCloaking?: string[]; // Burrow
  nuke: number;            // Nuke: extra units the opponent destroys
}

const gateOk = (gate: string[] | undefined, unitType: string) => !gate || gate.length === 0 || gate.includes(unitType);

// `opponentUnitType` (optional) enables "+N attack against a flying unit" abilities. `unit` may be
// the front-line occupant itself (hero-aware matching, see `iconTypesOf`).
export function cardFace(card: CombatCardDef, unit: FrontUnit, opponentUnitType?: string): CardFace {
  const iconMatch = cardMatchesOccupant(card, typeof unit === 'string' ? { unitType: unit } : unit);
  const major = iconMatch || alwaysMajor(unit);
  const types = iconTypesOf(unit);
  let attack = major ? card.attack : (card.minorAttack ?? card.attack);
  let health = major ? card.defense : (card.minorDefense ?? card.defense);
  let splash: SplashHit | undefined;
  let collateralDamage = false;
  let scourgeStrike = false;
  let splashUnlessOpponentDetector = false;
  let grantCloaking: string[] | undefined;
  let nuke = 0;
  if (iconMatch) {
    const oppFlying = !!opponentUnitType && CATALOG.units[opponentUnitType]?.movement === 'flying';
    for (const ab of card.abilities ?? []) {
      if (!types.some((t) => gateOk(ab.gate, t))) continue;
      attack += ab.attack ?? 0;
      health += ab.health ?? 0;
      if (oppFlying) attack += ab.vsFlyingAttack ?? 0;
      if (ab.collateralDamage) collateralDamage = true;
      if (ab.scourgeStrike) scourgeStrike = true;
      if (ab.splashUnlessOpponentDetector) splashUnlessOpponentDetector = true;
      if (ab.grantCloaking) grantCloaking = [...(grantCloaking ?? []), ...ab.grantCloaking];
      nuke += ab.nuke ?? 0;
      if (ab.splash) splash = { kind: ab.splash, targets: ab.splashTargets, cardId: card.id };
    }
    // Legacy reference-sheet data: printed "+N Att vs fly" parsed into `vsFlyAttackBonus`.
    if (!card.abilities && oppFlying) attack += card.vsFlyAttackBonus ?? 0;
    if (!card.abilities && !splash) splash = splashOf(card);
    if (!card.abilities && card.keywords?.includes('collateral-damage')) collateralDamage = true;
  }
  return { major, abilityActive: iconMatch, attack, health, splash, collateralDamage, scourgeStrike, splashUnlessOpponentDetector, grantCloaking, nuke };
}

// "+N attack against a flying unit" currently granted by the card (for Disruptive Web).
export function activeVsFlyingBonus(card: CombatCardDef, unit: FrontUnit): number {
  if (!cardMatchesOccupant(card, typeof unit === 'string' ? { unitType: unit } : unit)) return 0;
  if (!card.abilities) return card.vsFlyAttackBonus ?? 0;
  const types = iconTypesOf(unit);
  return card.abilities.filter((ab) => types.some((t) => gateOk(ab.gate, t))).reduce((n, ab) => n + (ab.vsFlyingAttack ?? 0), 0);
}

// Splash damage (p.39): "ground", "flying" or "ground/flying" — each triggered card forces the
// opponent to destroy one surviving unit of that type (optionally restricted to `targets`).
export type SplashKind = 'ground' | 'flying' | 'ground/flying';
export interface SplashHit { kind: SplashKind; targets?: string[]; cardId: string }
export function splashOf(card: CombatCardDef): SplashHit | undefined {
  if (card.splash) return { kind: card.splash, targets: card.splashTargets, cardId: card.id };
  if (!card.keywords?.includes('splash')) return undefined;
  const t = (card.condition ?? '').toLowerCase();
  const g = t.includes('ground'); const f = t.includes('fly');
  return { kind: g && !f ? 'ground' : f && !g ? 'flying' : 'ground/flying', targets: card.splashTargets, cardId: card.id };
}
