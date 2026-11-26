// Restores BYO VASSAL art saved in IndexedDB (artDb.ts) into the in-memory art index.
// Called once at app startup so art is available everywhere (resumed games included),
// not only after the setup screen's ArtLoader mounts.
import { buildArtIndex } from './artMatch';
import { setUserArt, getUserArt } from './art';
import { loadArtBlobs } from './artDb';

let pending: Promise<number> | null = null;

/** Resolves to the number of restored files (0 if nothing stored or already loaded). */
export function restorePersistedArt(): Promise<number> {
  if (getUserArt()) return Promise.resolve(0);
  if (pending) return pending;
  pending = loadArtBlobs()
    .then((stored) => {
      if (stored.length === 0 || getUserArt()) return 0;
      const files = stored.map((s) => ({ name: s.name, url: URL.createObjectURL(s.blob) }));
      setUserArt(buildArtIndex(files));
      return files.length;
    })
    .catch(() => 0)
    .finally(() => { pending = null; });
  return pending;
}
