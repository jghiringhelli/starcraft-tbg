// Typed accessors over assets/art-manifest.json (expected VASSAL-module filenames
// only — see that file's `_meta` note and docs/spec/assets.md). No image bytes ship
// in this repo; every accessor here resolves through the user's own BYO-art index
// (src/ui/ArtLoader.tsx) and returns undefined when nothing is loaded or matched,
// so the UI always has a text/placeholder fallback path.
import manifest from '../../assets/art-manifest.json';
import { matchExpected } from './artMatch';
import type { FactionId } from '../engine/types';

interface OrderArt { front?: string; back?: string; }
interface FactionArt {
  portrait?: string; combatCardBack?: string; combatCards: string[];
  orders: Record<string, OrderArt>; conquestToken?: string; workerIcon?: string; factionIcon?: string;
  baseToken?: string; transportToken?: string;
}
interface ModuleArt { front?: string; back?: string; }
interface PlanetArt { overview?: string; token?: string; }

interface ArtManifest {
  factions: Record<string, FactionArt>;
  units: Record<string, Record<string, string>>;
  buildings: Record<string, Record<string, string>>;
  modules: Record<string, Record<string, ModuleArt>>;
  planets: Record<string, PlanetArt>;
}

const art = manifest as unknown as ArtManifest;

let userArtIndex: Map<string, string> | null = null;

/** Install (or clear, with null) the user's BYO-art index (see ArtLoader.tsx). */
export function setUserArt(index: Map<string, string> | null): void { userArtIndex = index; }
export function getUserArt(): Map<string, string> | null { return userArtIndex; }

function resolve(filename: string | undefined): string | undefined {
  if (!filename || !userArtIndex) return undefined;
  return matchExpected(filename, userArtIndex);
}

/** Every distinct expected filename in the manifest, for the loader's match-count UI. */
export function expectedArtNames(): string[] {
  const set = new Set<string>();
  const add = (v: unknown) => { if (typeof v === 'string') set.add(v); };
  for (const f of Object.values(art.factions)) {
    add(f.portrait); add(f.combatCardBack); add(f.conquestToken); add(f.workerIcon); add(f.factionIcon); add(f.baseToken); add(f.transportToken);
    f.combatCards.forEach(add);
    for (const o of Object.values(f.orders)) { add(o.front); add(o.back); }
  }
  for (const u of Object.values(art.units)) for (const v of Object.values(u)) add(v);
  for (const b of Object.values(art.buildings)) for (const v of Object.values(b)) add(v);
  for (const m of Object.values(art.modules)) for (const mo of Object.values(m)) { add(mo.front); add(mo.back); }
  for (const p of Object.values(art.planets)) { add(p.overview); add(p.token); }
  return [...set];
}

export function factionPortrait(fid: FactionId): string | undefined { return resolve(art.factions[fid]?.portrait); }
export function factionIcon(fid: FactionId): string | undefined { return resolve(art.factions[fid]?.factionIcon); }
export function workerIcon(fid: FactionId): string | undefined { return resolve(art.factions[fid]?.workerIcon); }
export function baseTokenArt(fid: FactionId): string | undefined { return resolve(art.factions[fid]?.baseToken); }
export function transportTokenArt(fid: FactionId): string | undefined { return resolve(art.factions[fid]?.transportToken); }
export function combatCardBackArt(fid: FactionId): string | undefined { return resolve(art.factions[fid]?.combatCardBack); }
export function orderTokenArt(fid: FactionId, kind: string): OrderArt {
  const o = art.factions[fid]?.orders[kind];
  return { front: resolve(o?.front), back: resolve(o?.back) };
}
export function unitArt(fid: FactionId, unitType: string): string | undefined {
  return resolve(art.units[fid]?.[unitType]);
}
export function buildingArt(fid: FactionId, buildingId: string): string | undefined {
  return resolve(art.buildings[fid]?.[buildingId]);
}
export function moduleArt(fid: FactionId, kind: string): ModuleArt {
  const m = art.modules[fid]?.[kind];
  return { front: resolve(m?.front), back: resolve(m?.back) };
}
export function planetArt(planetId: string): PlanetArt {
  const p = art.planets[planetId];
  return { overview: resolve(p?.overview), token: resolve(p?.token) };
}
/** Face art of a Combat card for the faction that owns it (card.art keyed by FactionId). */
export function combatCardArt(cardArt: Partial<Record<string, string>> | undefined, fid: FactionId): string | undefined {
  return resolve(cardArt?.[fid]);
}
