// Resource costs for workers, transports, and new bases.
//
// Per StarCraft_rules.pdf.txt line 1358-1361: worker/transport/unit costs are printed on each
// faction's Faction Sheet, and base/building/module costs are printed on the backs of their
// tokens — none of these numbers exist in the extracted rulebook TEXT (they're board-game art).
// The one exception is the transport cost, which the rulebook states explicitly in a worked
// example (line 2934: "He first builds a transport, paying its resource cost (one mineral)").
//
// Worker and base costs were verified against the VASSAL Faction Sheet and base-token scans.
import type { Meta } from '../engine/types';

export interface EconomyCost { minerals: number; gas: number; meta: Meta; }

export const WORKER_COST: EconomyCost = {
  minerals: 1, gas: 0,
  meta: { provenance: 'owner-verified', source: 'Faction Sheet scan (worker/transport cost box: 1 mineral)' },
};

export const TRANSPORT_COST: EconomyCost = {
  minerals: 1, gas: 0,
  meta: { provenance: 'rulebook', source: 'StarCraft_rules.pdf.txt:2934 (Mengsk special Build order example)' },
};

export const NEW_BASE_COST: EconomyCost = {
  minerals: 2, gas: 0,
  meta: { provenance: 'owner-verified', source: 'VASSAL base token back scan (2 minerals)' },
};
