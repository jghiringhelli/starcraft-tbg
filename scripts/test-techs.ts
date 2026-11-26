// Technology-card fidelity tests (StarCraft: The Board Game + Brood War). Run with
// `npx tsx scripts/test-techs.ts`. Each mechanic is checked against its printed card text
// (vmod_extracted/images/*Technology Card*.png, docs/transcription/*-tech.json) with a
// deterministic 2-area skirmish and, where meaningful, a baseline control case.
//
// Standard Combat cards used here are synthetic, ability-free fixture cards ("tt-*", registered
// below) so that only the technology card under test changes the outcome; technology cards are
// the REAL catalog printings (copy ids `${techId}-c${n}`).
import { newGame } from '../src/engine/setup';
import { placeOrder, runExecution } from '../src/engine/game';
import type { ExecutionDecisions } from '../src/engine/game';
import { registerCombatCards, COMBAT_CARDS_BY_ID } from '../src/data/decks/combatCards';
import type { CombatCardDef } from '../src/data/decks/combatCards';
import { TECHNOLOGY_CARDS_BY_ID, TECH_COMBAT_CARDS, techOfCopy } from '../src/data/decks/technologyCards';
import type { FactionId, GameState, Occupant, Race, UnitType } from '../src/engine/types';

let failures = 0;
function check(name: string, cond: boolean): void {
  if (cond) { console.log(`  ok  ${name}`); }
  else { console.error(`FAIL  ${name}`); failures++; }
}
// ENGINE BUG tracker: asserts the FAITHFUL (printed-card / rulebook) behaviour. A failure is a
// known, reported engine bug — printed as KNOWN-BUG and not fatal (so `npm test` stays usable
// while src/ is owned elsewhere) unless STRICT_BUGS=1. When it starts passing, promote it to check().
let knownBugs = 0;
function knownBug(name: string, cond: boolean, where: string): void {
  if (cond) { console.log(`  ok  ${name}  (known-bug test now passes: promote to check())`); return; }
  console.error(`KNOWN-BUG  ${name}\n           -> ${where}`);
  knownBugs++;
  if (process.env.STRICT_BUGS) failures++;
}

// ---- Fixture standard Combat cards: one icon, identical major/minor values, no abilities. ----
const FIXTURES: CombatCardDef[] = [];
function fx(race: Race, unitType: UnitType, attack: number, defense: number, tag = ''): string {
  const id = `tt-${race}-${unitType}-${attack}-${defense}${tag}`;
  if (!FIXTURES.some((c) => c.id === id)) {
    FIXTURES.push({
      id, unitType, icons: [unitType], race, expansion: 'base', attack, defense, minorAttack: attack, minorDefense: defense,
      meta: { provenance: 'placeholder', source: 'scripts/test-techs.ts fixture' },
    });
    registerCombatCards(FIXTURES);
  }
  return id;
}
const copy = (techId: string, n = 1) => {
  const id = `${techId}-c${n}`;
  if (!TECH_COMBAT_CARDS.some((c) => c.id === id) && !TECHNOLOGY_CARDS_BY_ID.has(techId)) throw new Error(`unknown tech copy ${id}`);
  return id;
};

// ---- Deterministic battle harness (modeled on run-all-tests.ts test 34/35 `setupSkirmish`). ----
type UnitSpec = UnitType | Occupant;
interface Battle {
  mode?: 'base' | 'base+bw';
  seats?: FactionId[];
  att: FactionId; def: FactionId;
  attUnits: UnitSpec[]; defUnits: UnitSpec[];
  attDeck: string[]; defDeck: string[];
  attTech?: string[]; defTech?: string[];
  decisions?: ExecutionDecisions;
  before?: (g: GameState, ctx: { planetId: string; sourceId: string; targetId: string }) => void;
}
function battle(seed: number, b: Battle) {
  const seats = b.seats ?? [b.att, b.def];
  const g = newGame(b.mode ?? 'base+bw', seats, seed);
  const planet = Object.values(g.planets)[0]!;
  const areaList = Object.values(planet.areas);
  const source = areaList[0]!; const target = areaList[1]!;
  for (const a of areaList) { a.occupants = []; }
  source.base = undefined; source.strategic = false; target.strategic = false;
  const af = g.factions[b.att]!; const df = g.factions[b.def]!;
  af.hand = []; af.combatDeck = [...b.attDeck]; af.combatDiscard = [];
  df.hand = []; df.combatDeck = [...b.defDeck]; df.combatDiscard = [];
  af.technologyInPlay = b.attTech ?? [];
  df.technologyInPlay = b.defTech ?? [];
  const occ = (faction: FactionId, u: UnitSpec): Occupant => typeof u === 'string' ? { faction, unitType: u } : { ...u, faction };
  for (const u of b.attUnits) source.occupants.push(occ(b.att, u));
  for (const u of b.defUnits) target.occupants.push(occ(b.def, u));
  target.base = b.def;
  const ctx = { planetId: planet.id, sourceId: source.id, targetId: target.id };
  b.before?.(g, ctx);
  let g2 = placeOrder(g, b.att, { type: 'placeOrder', planet: planet.id, kind: 'mobilize', special: false });
  g2 = runExecution(g2, { ...b.decisions, mobilize: { [b.att]: () => target.id } as never });
  battlePlanetOf.set(g2, planet.id);
  const battleLog = g2.log.map((l) => l.msg);
  if (process.env.TT_DEBUG) console.log(`  [seed ${seed}]`, battleLog.join(' | '), '\n   planet:', JSON.stringify(Object.values(g2.planets[planet.id]!.areas).map((a) => [a.id, a.base, a.occupants])));
  return { g2, ...ctx, battleLog };
}
const allOccupants = (g: GameState) => Object.values(g.planets).flatMap((p) => Object.values(p.areas)).flatMap((a) => a.occupants);
// Units on the battle planet (the only planet the harness empties; others hold starting forces).
const battlePlanetOf = new WeakMap<GameState, string>();
const battleOccupants = (g: GameState) => Object.values(g.planets[battlePlanetOf.get(g)!]!.areas).flatMap((a) => a.occupants);
const count = (g: GameState, faction: FactionId, unitType?: string) =>
  battleOccupants(g).filter((o) => o.faction === faction && (!unitType || o.unitType === unitType)).length;
const logCount = (log: string[], re: RegExp) => log.filter((m) => re.test(m)).length;
const battleFought = (log: string[]) => log.some((m) => /skirmish|destroy|splash|Nuke|Mind Control|wins|retreat/i.test(m));

// =====================================================================================
// 1. Base-mode purity of the Technology / Combat decks.
// =====================================================================================
console.log('\n1. Base-mode deck purity');
{
  const terrans: FactionId[] = ['raynor', 'mengsk'];
  const protoss: FactionId[] = ['tassadar', 'aldaris'];
  const zerg: FactionId[] = ['overmind', 'kerrigan'];
  let combos = 0; let techPure = true; let combatPure = true; let siegeCore = true; let noBwSiege = true;
  const offenders: string[] = [];
  for (const t of terrans) for (const p of protoss) for (const z of zerg) {
    const g = newGame('base', [t, p, z], 1000 + combos++);
    for (const seat of [t, p, z]) {
      const f = g.factions[seat]!;
      for (const id of f.technologyDeck) {
        const tech = techOfCopy(id);
        if (!tech || tech.expansion === 'bw' || !tech.editions.includes('base')) { techPure = false; offenders.push(`${seat}:${id}`); }
      }
      for (const id of [...f.combatDeck, ...f.hand, ...f.combatDiscard]) {
        const c = COMBAT_CARDS_BY_ID.get(id) ?? TECH_COMBAT_CARDS.find((x) => x.id === id);
        if (!c || c.expansion === 'bw' || (c.deckSize !== undefined && c.deckSize !== 18)) { combatPure = false; offenders.push(`${seat}:${id}`); }
      }
    }
    const tf = g.factions[t]!;
    if (!tf.technologyDeck.some((id) => id.startsWith('terran-tech-siege-mode-core-c'))) siegeCore = false;
    if (tf.technologyDeck.some((id) => /^terran-tech-siege-mode-c\d+$/.test(id))) noBwSiege = false;
  }
  check(`all 8 base-mode faction combinations were checked (${combos})`, combos === 8);
  check('base mode: no Technology deck holds a BW printing (expansion "bw" or editions without "base")', techPure);
  check('base mode: no Combat deck holds a BW (N/20) Combat card', combatPure);
  if (offenders.length) console.error('      offenders:', offenders.slice(0, 10).join(', '));
  check('base Terran Technology deck uses the core Siege Mode printing (terran-tech-siege-mode-core)', siegeCore);
  check('base Terran Technology deck does not hold the BW Siege Mode printing', noBwSiege);
  const bw = newGame('base+bw', ['raynor', 'tassadar', 'overmind'], 77);
  check('base+bw Protoss Technology deck contains a BW tech (Maelstrom)', bw.factions.tassadar!.technologyDeck.some((id) => techOfCopy(id)?.name === 'Maelstrom'));
  check('base+bw Terran Technology deck uses the BW Siege Mode printing, not the core one',
    bw.factions.raynor!.technologyDeck.some((id) => /^terran-tech-siege-mode-c\d+$/.test(id))
    && !bw.factions.raynor!.technologyDeck.some((id) => id.startsWith('terran-tech-siege-mode-core')));
  check('base Protoss Technology deck has no Maelstrom / Mind Control',
    !newGame('base', ['raynor', 'tassadar', 'overmind'], 77).factions.tassadar!.technologyDeck.some((id) => ['Maelstrom', 'Mind Control'].includes(techOfCopy(id)?.name ?? '')));
}

// =====================================================================================
// 2. Siege Mode, core printing (base mode): "Ground Splash Damage." (no Collateral Damage —
//    that is only on the BW reprint: core-removed-tech.json / BW scan "seige tank").
// =====================================================================================
console.log('\n2. Siege Mode (core printing, base mode)');
{
  const siegeCore = copy('terran-tech-siege-mode-core', 1); // 8/8, Ground Splash
  const siegeBw = copy('terran-tech-siege-mode', 2);        // 8/9, Ground Splash + Collateral Damage
  const plainTank = fx('terran', 'siege-tank', 8, 8);
  const weakLing = fx('zerg', 'zergling', 1, 1);
  const tankBattle = (seed: number, mode: 'base' | 'base+bw', card: string) => battle(seed, {
    mode, seats: ['raynor', 'overmind'], att: 'raynor', def: 'overmind',
    attUnits: ['siege-tank'], defUnits: ['zergling', 'hydralisk', 'mutalisk'],
    attDeck: [card], defDeck: [weakLing],
  });
  const base0 = tankBattle(801, 'base', plainTank);
  check('baseline (plain 8/8 Siege Tank card): Zergling dies, Hydralisk survives (no splash)',
    count(base0.g2, 'overmind', 'zergling') === 0 && count(base0.g2, 'overmind', 'hydralisk') === 1 && logCount(base0.battleLog, /splash damage destroys/) === 0);
  const core = tankBattle(801, 'base', siegeCore);
  check('core Siege Mode: the kill triggers Ground Splash — the Hydralisk (ground) is also destroyed',
    count(core.g2, 'overmind', 'zergling') === 0 && count(core.g2, 'overmind', 'hydralisk') === 0 && logCount(core.battleLog, /splash damage destroys overmind's hydralisk/) === 1);
  check('core Siege Mode: ground splash cannot hit the flying Mutalisk', count(core.g2, 'overmind', 'mutalisk') === 1);
  check('core Siege Mode: has NO Collateral Damage — the defender\'s base survives',
    core.g2.planets[core.planetId]!.areas[core.targetId]!.base === 'overmind' && logCount(core.battleLog, /Collateral Damage/) === 0);
  const bw = tankBattle(801, 'base+bw', siegeBw);
  check('control (BW Siege Mode in base+bw): ground splash AND Collateral Damage destroys the base',
    count(bw.g2, 'overmind', 'hydralisk') === 0 && bw.g2.planets[bw.planetId]!.areas[bw.targetId]!.base === undefined && logCount(bw.battleLog, /Collateral Damage destroys overmind's base/) === 1);
}

// =====================================================================================
// 3. Metabolic Boost: "When you are the attacker, gain +2 health if your front-line Zergling
//    unit has sufficient strength to destroy an opposing ground unit." (attacker only)
// =====================================================================================
console.log('\n3. Metabolic Boost (attacker only)');
{
  const ling = fx('zerg', 'zergling', 5, 4);
  const marine = fx('terran', 'marine', 5, 4);
  const lingAttacks = (seed: number, mode: 'base' | 'base+bw', tech: string[]) => {
    const r = battle(seed, { mode, seats: ['overmind', 'raynor'], att: 'overmind', def: 'raynor', attUnits: ['zergling'], defUnits: ['marine'], attDeck: [ling], defDeck: [marine], attTech: tech });
    return { lingAlive: count(r.g2, 'overmind', 'zergling') === 1, marineAlive: count(r.g2, 'raynor', 'marine') === 1 };
  };
  const lingDefends = (seed: number, tech: string[]) => {
    const r = battle(seed, { seats: ['raynor', 'overmind'], att: 'raynor', def: 'overmind', attUnits: ['marine'], defUnits: ['zergling'], attDeck: [marine], defDeck: [ling], defTech: tech });
    return { lingAlive: count(r.g2, 'overmind', 'zergling') === 1, marineAlive: count(r.g2, 'raynor', 'marine') === 1 };
  };
  const a0 = lingAttacks(811, 'base+bw', []);
  check('baseline: attacking 5/4 Zergling vs 5/4 Marine — both die', !a0.lingAlive && !a0.marineAlive);
  const a1 = lingAttacks(811, 'base+bw', ['zerg-tech-metabolic-boost']);
  check('BW Metabolic Boost: ATTACKING Zergling that kills gains +2 health and survives', a1.lingAlive && !a1.marineAlive);
  const a2 = lingAttacks(811, 'base', ['zerg-tech-metabolic-boost-core']);
  check('core Metabolic Boost (base mode): attacking Zergling that kills also survives', a2.lingAlive && !a2.marineAlive);
  const d0 = lingDefends(812, []);
  check('baseline: defending 5/4 Zergling vs attacking 5/4 Marine — both die', !d0.lingAlive && !d0.marineAlive);
  const d1 = lingDefends(812, ['zerg-tech-metabolic-boost']);
  check('Metabolic Boost does NOT apply to a DEFENDING Zergling (it kills the Marine but still dies)', !d1.lingAlive && !d1.marineAlive);
}

// =====================================================================================
// 4. Lockdown (Ghost, Reinforcement): "Opposing Vultures, Goliaths, Siege Tanks, Wraiths,
//    Science Vessels, Valkyries, Dragoons, Corsairs, Scouts, Carriers, and Reavers in this
//    skirmish lose ground and air attack capabilities." Non-mechanical units are unaffected.
// =====================================================================================
console.log('\n4. Lockdown');
{
  const lockBw = copy('terran-tech-lockdown', 1);
  const ghost = fx('terran', 'ghost', 5, 5);
  const ghostVs = (seed: number, defFront: UnitType, withLock: boolean, mode: 'base' | 'base+bw' = 'base+bw', lock = lockBw) => {
    const r = battle(seed, {
      mode, seats: ['raynor', 'tassadar'], att: 'raynor', def: 'tassadar',
      attUnits: ['ghost'], defUnits: [defFront], attDeck: withLock ? [ghost, lock] : [ghost], defDeck: [fx('protoss', defFront, 9, 9)],
    });
    return { ghostAlive: count(r.g2, 'raynor', 'ghost') === 1, log: r.battleLog };
  };
  check('baseline: a 9/9 Dragoon destroys the 5/5 Ghost', !ghostVs(821, 'dragoon', false).ghostAlive);
  check('Lockdown: the opposing Dragoon (mechanical) loses its attack — the Ghost survives', ghostVs(821, 'dragoon', true).ghostAlive);
  check('baseline: a 9/9 Zealot destroys the 5/5 Ghost', !ghostVs(822, 'zealot', false).ghostAlive);
  check('Lockdown does not affect a non-mechanical (biological) Zealot — the Ghost still dies', !ghostVs(822, 'zealot', true).ghostAlive);
  check('core Lockdown (base mode) also disables a Dragoon', ghostVs(823, 'dragoon', true, 'base', copy('terran-tech-lockdown-core', 1)).ghostAlive);
  const coreUnits = TECH_COMBAT_CARDS.find((c) => c.id === copy('terran-tech-lockdown-core', 1))!.loseAttack!.units!;
  const bwUnits = TECH_COMBAT_CARDS.find((c) => c.id === lockBw)!.loseAttack!.units!;
  check('core Lockdown lists no BW-only units; BW reprint adds Valkyries and Corsairs',
    !coreUnits.includes('valkyrie') && !coreUnits.includes('corsair') && bwUnits.includes('valkyrie') && bwUnits.includes('corsair'));
}

// =====================================================================================
// 5. Nuke (Ghost): "End of the Destroy Units Step: If your front-line unit was not destroyed,
//    then your opponent must destroy two additional units at the end of the Splash Damage step.
//    Return to your Technology deck after use."
// =====================================================================================
console.log('\n5. Nuke');
{
  const nuke = copy('terran-tech-nuke', 1); // major 0/6
  const plainGhost = fx('terran', 'ghost', 0, 6);
  const nukeBattle = (seed: number, card: string, lingCard: string) => {
    const r = battle(seed, {
      seats: ['raynor', 'overmind'], att: 'raynor', def: 'overmind',
      attUnits: ['ghost'], defUnits: ['zergling', 'hydralisk', 'mutalisk'],
      attDeck: [card], defDeck: [lingCard],
    });
    return { ...r, zerg: count(r.g2, 'overmind'), ghostAlive: count(r.g2, 'raynor', 'ghost') === 1 };
  };
  const weak = fx('zerg', 'zergling', 1, 1);
  const b0 = nukeBattle(831, plainGhost, weak);
  check('baseline (plain 0/6 Ghost card): Ghost survives, no Zerg unit is destroyed', b0.ghostAlive && b0.zerg === 3);
  const b1 = nukeBattle(831, nuke, weak);
  check('Nuke: Ghost survives -> opponent destroys 2 additional units', b1.ghostAlive && b1.zerg === 1 && logCount(b1.battleLog, /^Nuke destroys overmind's/) === 2);
  check('Nuke returns to the Technology deck (not the Combat discard pile)',
    b1.g2.factions.raynor!.technologyDeck.includes(nuke) && !b1.g2.factions.raynor!.combatDiscard.includes(nuke)
    && !b1.g2.factions.raynor!.combatDeck.includes(nuke) && !b1.g2.factions.raynor!.hand.includes(nuke));
  const strong = fx('zerg', 'zergling', 9, 9);
  const b2 = nukeBattle(832, nuke, strong);
  check('Nuke: front-line Ghost destroyed -> no Nuke (no additional Zerg losses)', !b2.ghostAlive && b2.zerg === 3 && logCount(b2.battleLog, /^Nuke destroys/) === 0);
  check('Nuke returns to the Technology deck even when its Ghost was destroyed', b2.g2.factions.raynor!.technologyDeck.includes(nuke) && !b2.g2.factions.raynor!.combatDiscard.includes(nuke));
  // With only 2 defenders left the Nuke destroys as many as possible.
  const b3 = battle(833, { seats: ['raynor', 'overmind'], att: 'raynor', def: 'overmind', attUnits: ['ghost'], defUnits: ['zergling', 'hydralisk'], attDeck: [nuke], defDeck: [weak] });
  check('Nuke with only 2 defenders destroys both of them', count(b3.g2, 'overmind') === 0);
  // sc_bw_rules.pdf.txt "Heroes" (p.~13): "Heroes are also immune to ... all Technology card
  // abilities that destroy units". The opponent is offered the hero; a faithful engine never offers it.
  const b4 = battle(834, {
    seats: ['raynor', 'overmind'], att: 'raynor', def: 'overmind',
    attUnits: ['ghost'], defUnits: ['zergling', 'hydralisk', { faction: 'overmind', unitType: 'zergling', isHero: true }],
    attDeck: [nuke], defDeck: [weak],
    decisions: { combatLoss: { overmind: (_s, _r, types) => types.includes('zergling*') ? 'zergling*' : types[0]! } },
  });
  const heroLeft = battleOccupants(b4.g2).some((o) => o.faction === 'overmind' && o.isHero);
  check('Nuke cannot destroy a hero (heroes are immune to Technology abilities that destroy units)',
    heroLeft && count(b4.g2, 'overmind') === 1);
}

// =====================================================================================
// 6. Mind Control (Dark Archon, Reinforcement, BW): "Mind Control your opponent's front-line
//    unit." Heroes immune; each Protoss faction controls at most 2 units (sc_bw_rules p.?).
// =====================================================================================
console.log('\n6. Mind Control');
{
  const mc = copy('protoss-tech-mind-control', 1);
  const zealot = fx('protoss', 'zealot', 1, 9);
  const marine = fx('terran', 'marine', 1, 9);
  const vulture = fx('terran', 'vulture', 1, 9);
  const mcBattle = (seed: number, withCard: boolean, defFront: UnitSpec = 'marine', pre?: Battle['before']) => battle(seed, {
    seats: ['tassadar', 'raynor', 'overmind'], att: 'tassadar', def: 'raynor',
    attUnits: ['zealot', 'dark-archon'], defUnits: [defFront],
    attDeck: withCard ? [zealot, mc] : [zealot], defDeck: [typeof defFront === 'string' && defFront === 'marine' ? marine : vulture],
    before: pre,
  });
  const m0 = mcBattle(841, false);
  check('baseline: without Mind Control the surviving Marine stays Raynor\'s', count(m0.g2, 'raynor', 'marine') === 1 && count(m0.g2, 'tassadar', 'marine') === 0);
  const m1 = mcBattle(841, true);
  const stolen = battleOccupants(m1.g2).find((o) => o.unitType === 'marine');
  check('Mind Control: the opponent\'s surviving front-line Marine changes faction (mindControlledFrom = raynor)',
    !!stolen && stolen.faction === 'tassadar' && stolen.mindControlledFrom === 'raynor' && count(m1.g2, 'raynor', 'marine') === 0);
  const m2 = mcBattle(842, true, { faction: 'raynor', unitType: 'vulture', isHero: true });
  const hero = battleOccupants(m2.g2).find((o) => o.unitType === 'vulture');
  check('Mind Control: a hero front-line unit is immune', !!hero && hero.faction === 'raynor' && !hero.mindControlledFrom);
  const m3 = mcBattle(843, true, 'marine', (g, ctx) => {
    const other = Object.values(g.planets).find((p) => p.id !== ctx.planetId)!;
    const area = Object.values(other.areas)[0]!;
    area.occupants.push({ faction: 'tassadar', unitType: 'zergling', mindControlledFrom: 'overmind' });
    area.occupants.push({ faction: 'tassadar', unitType: 'hydralisk', mindControlledFrom: 'overmind' });
  });
  check('Mind Control: a faction already controlling 2 units cannot take a third',
    count(m3.g2, 'raynor', 'marine') === 1 && allOccupants(m3.g2).filter((o) => o.faction === 'tassadar' && o.mindControlledFrom).length === 2);
  const m4 = mcBattle(844, true, 'marine', (g, ctx) => {
    const other = Object.values(g.planets).find((p) => p.id !== ctx.planetId)!;
    Object.values(other.areas)[0]!.occupants.push({ faction: 'tassadar', unitType: 'zergling', mindControlledFrom: 'overmind' });
  });
  check('Mind Control: with 1 controlled unit a second one may still be taken',
    allOccupants(m4.g2).filter((o) => o.faction === 'tassadar' && o.mindControlledFrom).length === 2);
}

// =====================================================================================
// 7. Spider Mines (Vulture): "If none of your opponent's units in this skirmish have the
//    Detector ability, gain Ground Splash Damage."
// =====================================================================================
console.log('\n7. Spider Mines');
{
  const mines = copy('terran-tech-spider-mines', 1); // 7/7
  const plainVulture = fx('terran', 'vulture', 7, 7);
  const weakZealot = fx('protoss', 'zealot', 1, 1);
  const minesBattle = (seed: number, card: string, defUnits: UnitType[]) => {
    const r = battle(seed, {
      seats: ['raynor', 'tassadar'], att: 'raynor', def: 'tassadar',
      attUnits: ['vulture'], defUnits, attDeck: [card], defDeck: [weakZealot],
    });
    return { ...r, splash: logCount(r.battleLog, /splash damage destroys tassadar's/) };
  };
  const s0 = minesBattle(851, plainVulture, ['zealot', 'dragoon']);
  check('baseline (plain 7/7 Vulture card): Zealot dies, no splash, Dragoon survives', s0.splash === 0 && count(s0.g2, 'tassadar', 'dragoon') === 1 && count(s0.g2, 'tassadar', 'zealot') === 0);
  const s1 = minesBattle(851, mines, ['zealot', 'dragoon']);
  check('Spider Mines (no opposing Detector): Ground Splash destroys the Dragoon too', s1.splash === 1 && count(s1.g2, 'tassadar', 'dragoon') === 0);
  const s2 = minesBattle(852, mines, ['zealot', 'dragoon', 'arbiter']);
  check('Spider Mines: an opposing Arbiter (Detector) in the skirmish prevents the splash', s2.splash === 0 && count(s2.g2, 'tassadar', 'dragoon') === 1 && count(s2.g2, 'tassadar', 'zealot') === 0);
  // Detector in a DIFFERENT skirmish of the same battle does not block the splash.
  const v2 = fx('terran', 'vulture', 1, 9);
  const z2 = fx('protoss', 'zealot', 1, 1, '-b');
  const r = battle(853, {
    seats: ['raynor', 'tassadar'], att: 'raynor', def: 'tassadar',
    attUnits: ['vulture', 'vulture'], defUnits: ['zealot', 'zealot', 'dragoon', 'arbiter'],
    attDeck: [mines, v2], defDeck: [weakZealot, z2],
    decisions: {
      combat: { raynor: (_s, _u, cands) => (cands.find((c) => c.cardId === mines) ?? cands[0])!.cardId },
      combatSupport: { tassadar: (_s, unitType, idx) => unitType === 'arbiter' ? idx[idx.length - 1]! : idx[0]! },
    },
  });
  const sks = r.g2.lastBattle?.skirmishes ?? [];
  check('(setup) the Arbiter supports skirmish #2, not the Spider Mines skirmish #1',
    sks.length === 2 && sks[0]!.attCards?.cardId === mines && !sks[0]!.defSupport.includes('arbiter') && sks[1]!.defSupport.includes('arbiter'));
  check('Spider Mines: a Detector supporting a DIFFERENT skirmish does not block the splash', logCount(r.battleLog, /splash damage destroys tassadar's/) === 1);
  // sc_bw_rules.pdf.txt "Splash Damage Immunity": "All heroes are immune to splash damage ... If
  // there are no other eligible units to destroy, the splash damage is ignored."
  const h = battle(854, {
    seats: ['raynor', 'overmind'], att: 'raynor', def: 'overmind',
    attUnits: ['vulture'], defUnits: ['zergling', { faction: 'overmind', unitType: 'zergling', isHero: true }],
    attDeck: [mines], defDeck: [fx('zerg', 'zergling', 1, 1)],
    decisions: { splashVictim: { overmind: (_s, _h, types) => types.includes('zergling*') ? 'zergling*' : types[0]! } },
  });
  check('(setup) the Spider Mines Vulture kills the front-line Zergling', /attack|splash/.test(h.battleLog.join(' ')) && battleOccupants(h.g2).filter((o) => o.faction === 'overmind' && !o.isHero).length === 0);
  check('Spider Mines splash cannot destroy a hero (splash immunity; no other eligible unit -> ignored)',
    battleOccupants(h.g2).some((o) => o.faction === 'overmind' && o.isHero));
}

// Sanity: every scenario above actually produced a battle (guards against a silent no-op setup).
{
  const r = battle(899, { seats: ['raynor', 'overmind'], att: 'raynor', def: 'overmind', attUnits: ['marine'], defUnits: ['zergling'], attDeck: [fx('terran', 'marine', 9, 9)], defDeck: [fx('zerg', 'zergling', 1, 1)] });
  check('harness sanity: a mobilize into an enemy area fights a battle', battleFought(r.battleLog) && count(r.g2, 'overmind', 'zergling') === 0);
}

if (failures > 0) { console.error(`\n${failures} FAILURE(S)`); process.exit(1); }
console.log(knownBugs ? `\nALL PASS (${knownBugs} known engine bug(s) reported above)` : '\nALL PASS');
