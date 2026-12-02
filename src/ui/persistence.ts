// M-local-save-load: localStorage persistence for the in-progress solo game,
// so a browser refresh (or closing the tab) doesn't lose an unfinished game.
// Mirrors games/meq's src/play/persistence.ts. Multiplayer games are not
// persisted client-side (see App.tsx net section) — reconnecting clients
// re-sync from the host's broadcast state instead, which stays the single
// source of truth for an online game.
import type { FactionId, GameState } from '../engine/types';
import { techIdOfCopy } from '../data/decks/technologyCards';

const SAVE_KEY = 'starcraft-tbg.save.v1';
const SCHEMA = 1;

export interface SavedGame {
  humanSeat: FactionId;
  state: GameState;
}

interface SaveEnvelope {
  schema: number;
  humanSeat: FactionId;
  savedAt: string;
  state: GameState;
}

function safeGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function safeSet(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* quota / disabled */ }
}
function safeRemove(key: string): void {
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}

/** Persist the current in-progress solo game so it survives a reload. */
export function saveGame(state: GameState, humanSeat: FactionId | null): void {
  if (!humanSeat) return;
  const env: SaveEnvelope = { schema: SCHEMA, humanSeat, savedAt: new Date().toISOString(), state };
  try { safeSet(SAVE_KEY, JSON.stringify(env)); } catch { /* non-serializable — skip */ }
}

/** Load a resumable in-progress game (null if none saved, or it's corrupt). */
export function loadSavedGame(): SavedGame | null {
  const raw = safeGet(SAVE_KEY);
  if (!raw) return null;
  try {
    const env = JSON.parse(raw) as SaveEnvelope;
    if (env.schema !== SCHEMA || !env.state || !env.humanSeat) return null;
    // Saves from before Technology decks held one entry per physical copy are not resumable.
    if (Object.values(env.state.factions ?? {}).some((f) => f.technologyDeck?.some((id) => !techIdOfCopy(id)))) return null;
    return { humanSeat: env.humanSeat, state: env.state };
  } catch { return null; }
}

export function clearSavedGame(): void {
  safeRemove(SAVE_KEY);
}
