// Plain-language rendering of a Combat card's printed data (icons, major/minor values, abilities),
// used where the card is shown without art or in the enlarged card window.
import type { CardAbility, CombatCardDef } from '../data/decks/combatCards';
import { cardIcons } from '../engine/index';

export const unitName = (u: string) => {
  const hero = u.endsWith('*');
  const base = hero ? u.slice(0, -1) : u;
  return base.split('-').map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : w)).join(' ') + (hero ? ' (hero)' : '');
};

const list = (xs: readonly string[]) => xs.map(unitName).join(', ');

function abilityText(a: CardAbility): string {
  const parts: string[] = [];
  if (a.attack) parts.push(`+${a.attack} attack`);
  if (a.health) parts.push(`+${a.health} health`);
  if (a.vsFlyingAttack) parts.push(`+${a.vsFlyingAttack} attack vs flying`);
  if (a.splash) parts.push(`${a.splash} splash damage${a.splashTargets?.length ? ` (only ${list(a.splashTargets)})` : ''}${a.splashUnlessOpponentDetector ? ' unless the opponent has a Detector' : ''}`);
  if (a.collateralDamage) parts.push('Collateral Damage');
  if (a.scourgeStrike) parts.push('if your front-line unit survives, destroy it; if the opposing front-line unit is flying it is destroyed too (no splash)');
  if (a.grantCloaking?.length) parts.push(`your ${list(a.grantCloaking)} gain Cloaking`);
  if (a.nuke) parts.push(`if your front-line unit survives, the opponent destroys ${a.nuke} more unit(s)`);
  const gate = a.gate?.length ? `If your front-line unit is a ${a.gate.map(unitName).join(' or ')}: ` : '';
  return parts.length ? gate + parts.join('; ') : '';
}

/** Title + text lines for a Combat card (no verbatim card prose, only its printed data). */
export function combatCardLines(def: CombatCardDef): { title: string; lines: string[] } {
  const icons = cardIcons(def).map(unitName);
  const edition = def.deckSize ? `card ${def.number}/${def.deckSize} (${def.deckSize === 18 ? 'core' : 'Brood War'} deck)` : '';
  const lines: string[] = [];
  if (def.reinforcement) {
    lines.push(`Reinforcement: +${def.attackBonus ?? def.attack} attack / +${def.healthBonus ?? def.defense} health`);
    if (def.requiresOwnBase) lines.push('Only if you have a base in the area of the battle');
    if (def.requiresFrontLine?.length) lines.push(`Only if your front-line unit is a ${def.requiresFrontLine.map(unitName).join(' or ')}`);
    if (def.workerToUnavailable) lines.push('If possible, move one of your workers from the Worker Pool to the Unavailable Pool');
  } else {
    lines.push(`Major (front-line unit matches an icon): ${def.attack} attack / ${def.defense} health`);
    if (def.minorAttack !== undefined) lines.push(`Minor (no icon matches): ${def.minorAttack} attack / ${def.minorDefense} health`);
  }
  for (const a of def.abilities ?? []) { const t = abilityText(a); if (t) lines.push(t); }
  if (def.splash) lines.push(`${def.splash} splash damage${def.splashTargets?.length ? ` (only ${list(def.splashTargets)})` : ''}`);
  if (def.condition) lines.push(def.condition);
  if (edition) lines.push(edition);
  return { title: def.reinforcement ? 'Reinforcement' : icons.join(' / '), lines };
}
