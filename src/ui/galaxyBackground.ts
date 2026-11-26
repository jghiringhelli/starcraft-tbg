// Lightweight global store for the galaxy map's background image (the "lindo fondo de la
// galaxia" the user asked for) — deliberately NOT part of GameState (it's a pure display
// preference, not game data) and NOT persisted to localStorage (a data-URL/object-URL image can
// be several MB; see persistence.ts's existing policy of keeping loaded art tab-local only, not
// saved/synced). Two choices, switchable any time from the right-hand rail
// (GalaxyBackgroundPicker.tsx):
//   - the bundled default: a procedurally-generated CSS starfield (BoardPanel.tsx's
//     `.galaxy-map--starfield` class) — code-generated, so there's zero copyright/licensing
//     question, unlike a scraped "public domain" image of uncertain provenance.
//   - a custom image the player supplies themselves (e.g. their own ComfyUI generation) via a
//     file picker — kept as an in-memory object URL, this browser tab only.
import { useEffect, useState } from 'react';

const listeners = new Set<() => void>();
let customUrl: string | null = null;

export function getGalaxyBackground(): string | null { return customUrl; }

export function setGalaxyBackground(url: string | null): void {
  if (customUrl && customUrl.startsWith('blob:')) URL.revokeObjectURL(customUrl);
  customUrl = url;
  listeners.forEach((l) => l());
}

/** Re-renders the calling component whenever the background choice changes. */
export function useGalaxyBackground(): string | null {
  const [value, setValue] = useState(customUrl);
  useEffect(() => {
    const listener = () => setValue(customUrl);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);
  return value;
}
