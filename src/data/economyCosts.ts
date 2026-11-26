// Resource costs for workers, transports, and new bases.
//
// Per StarCraft_rules.pdf.txt line 1358-1361: worker/transport/unit costs are printed on each
// faction's Faction Sheet, and base/building/module costs are printed on the backs of their
// tokens — none of these numbers exist in the extracted rulebook TEXT (they're board-game art).
// The one exception is the transport cost, which the rulebook states explicitly in a worked
// example (line 2934: "He first builds a transport, paying its resource cost (one mineral)").
//
// Until the owner supplies the physical Faction Sheet / token-back values, worker and base
// costs below are 'placeholder' (a reasonable low value consistent with the cheapest catalogued
// units), matching the existing placeholder convention in src/data/modules.ts.
import type { Meta } from '../engine/types';

export interface EconomyCost { minerals: number; gas: number; meta: Meta; }

export const WORKER_COST: EconomyCost = {
  minerals: 1, gas: 0,
  meta: { provenance: 'placeholder', source: 'Faction Sheet (not in extracted rulebook text)', notes: ['cost pending'] },
};

export const TRANSPORT_COST: EconomyCost = {
  minerals: 1, gas: 0,
  meta: { provenance: 'rulebook', source: 'StarCraft_rules.pdf.txt:2934 (Mengsk special Build order example)' },
};

export const NEW_BASE_COST: EconomyCost = {
  minerals: 2, gas: 0,
  meta: { provenance: 'placeholder', source: 'base token back (not in extracted rulebook text)', notes: ['cost pending'] },
};
