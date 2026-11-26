// BYO-art matching: fuzzily map a user's own copy of the VASSAL module art files
// to the filenames the game expects (see assets/art-manifest.json). Pure +
// side-effect-free so it is trivially unit-testable and safe to share between
// the loader UI and the art accessors. Mirrors the pattern proven in games/meq.

/** Fold a filename to a stable, comparable key: strip any directory path, drop
 *  the extension, lowercase, and remove everything that isn't alphanumeric
 *  (this also collapses whitespace/underscores/punctuation typos). Idempotent. */
export function normalizeArtName(name: string): string {
  if (!name) return '';
  const base = name.replace(/^.*[\\/]/, '');
  const stem = base.replace(/\.[^.]+$/, '');
  return stem.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** Build a lookup from normalized-name → blob url for a set of user-supplied
 *  files. The first file wins on a key collision (stable). */
export function buildArtIndex(userFiles: { name: string; url: string }[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const f of userFiles) {
    const key = normalizeArtName(f.name);
    if (!key || index.has(key)) continue;
    index.set(key, f.url);
  }
  return index;
}

/** Look up the user's blob url for an expected game filename, or undefined. */
export function matchExpected(expectedFilename: string, index: Map<string, string>): string | undefined {
  const key = normalizeArtName(expectedFilename);
  if (!key) return undefined;
  return index.get(key);
}
