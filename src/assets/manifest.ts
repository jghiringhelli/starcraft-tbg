// Asset manifest (spec/assets.md). Every visual resource the UI can render has a stable slot,
// derived from catalog ids so slots exist before any art. `file` stays undefined in the repo and
// is filled locally when VASSAL/TTS art is mounted. The engine and sim NEVER import this module.
import type { FactionId, Expansion } from '../engine/types';
import { CATALOG } from '../data/catalog';

export interface AssetSlot {
  id: string;
  kind: 'unit' | 'planet' | 'card' | 'token' | 'faction-sheet' | 'building' | 'module' | 'route' | 'ui';
  faction?: FactionId;
  expansion: Expansion;
  label: string;       // placeholder text, paraphrase/never verbatim
  render: { w: number; h: number };
  file?: string;       // resolved under public/dev-assets/ at mount time
}

const SIZES = {
  unit: { w: 64, h: 64 },
  card: { w: 240, h: 336 },
  planet: { w: 320, h: 320 },
  token: { w: 48, h: 48 },
  'faction-sheet': { w: 900, h: 600 },
  building: { w: 72, h: 72 },
  module: { w: 48, h: 48 },
  route: { w: 160, h: 40 },
  ui: { w: 32, h: 32 },
} as const;

function buildManifest(): Record<string, AssetSlot> {
  const slots: Record<string, AssetSlot> = {};
  const add = (s: AssetSlot) => { slots[s.id] = s; };

  for (const u of Object.values(CATALOG.units)) {
    add({ id: `unit.${u.race}.${u.type}`, kind: 'unit', expansion: u.expansion,
      label: u.type, render: SIZES.unit });
  }
  for (const b of Object.values(CATALOG.buildings)) {
    add({ id: `building.${b.id}`, kind: 'building', expansion: b.expansion,
      label: `${b.buildingType} ${b.level}`, render: SIZES.building });
  }
  for (const m of Object.values(CATALOG.modules)) {
    add({ id: `module.${m.id}`, kind: 'module', expansion: m.expansion,
      label: m.kind, render: SIZES.module });
  }
  for (const f of Object.values(CATALOG.factions)) {
    add({ id: `faction-sheet.${f.id}`, kind: 'faction-sheet', faction: f.id, expansion: 'base',
      label: `${f.leader} sheet`, render: SIZES['faction-sheet'] });
  }
  // Planet / card / token / route slots are populated when the concrete tile & deck ids land
  // with the art inventory (spec/assets.md §inventory). The generator above is the stable contract.
  return slots;
}

export const ASSET_MANIFEST: Record<string, AssetSlot> = buildManifest();

export function resolveAsset(id: string): string | null {
  return ASSET_MANIFEST[id]?.file ?? null;
}
