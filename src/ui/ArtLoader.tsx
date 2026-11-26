// BYO-art loader: lets a user supply their own copy of the VASSAL module art at
// runtime. The public build ships no copyrighted art (see assets/art-manifest.json
// `_meta`), so this is how players see the "real" scans. Pick the VASSAL module
// file itself (a `.vmod`, which is just a ZIP) — no need to unzip it manually,
// the app reads every image inside and matches filenames to the catalog.
// Image bytes are additionally saved to IndexedDB (src/assets/artDb.ts), so once
// loaded, art is remembered across reloads/new tabs on this machine — no need to
// re-pick the module every session. Nothing is ever uploaded anywhere.
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildArtIndex, matchExpected } from '../assets/artMatch';
import { setUserArt, getUserArt, expectedArtNames } from '../assets/art';
import { saveArtBlobs, clearArtBlobs } from '../assets/artDb';
import { restorePersistedArt } from '../assets/artRestore';

interface Props { onLoaded?: (matched: number, total: number) => void; }

const IMAGE_RE = /\.(png|jpe?g|gif|webp|bmp)$/i;

export default function ArtLoader({ onLoaded }: Props) {
  const vmodRef = useRef<HTMLInputElement>(null);
  const dirRef = useRef<HTMLInputElement>(null);
  const urlsRef = useRef<string[]>([]);
  const [summary, setSummary] = useState<{ loaded: number; matched: number; total: number; fromEarlier: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const expectedTotal = useMemo(() => expectedArtNames().length, []);

  useEffect(() => {
    const existing = getUserArt();
    if (existing) {
      const expected = expectedArtNames();
      const matched = expected.filter((f) => matchExpected(f, existing)).length;
      setSummary({ loaded: existing.size, matched, total: expected.length, fromEarlier: true });
      return;
    }
    // Nothing loaded yet in THIS tab — check IndexedDB for art saved on a previous visit
    // (persists across reloads/new tabs, unlike the object-URL index above) and restore it
    // automatically so the player never has to re-pick their VASSAL module every session.
    let cancelled = false;
    restorePersistedArt().then(() => {
      const index = getUserArt();
      if (cancelled || !index) return;
      const expected = expectedArtNames();
      const matched = expected.filter((f) => matchExpected(f, index)).length;
      setSummary({ loaded: index.size, matched, total: expected.length, fromEarlier: true });
      onLoaded?.(matched, expected.length);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    dirRef.current?.setAttribute('webkitdirectory', '');
    dirRef.current?.setAttribute('directory', '');
  }, []);

  const dropOldUrls = () => {
    for (const u of urlsRef.current) URL.revokeObjectURL(u);
    urlsRef.current = [];
  };

  const applyFiles = (files: { name: string; url: string }[], blobs: { name: string; blob: Blob }[]) => {
    const index = buildArtIndex(files);
    setUserArt(index);
    const expected = expectedArtNames();
    const matched = expected.filter((f) => matchExpected(f, index)).length;
    setSummary({ loaded: files.length, matched, total: expected.length, fromEarlier: false });
    onLoaded?.(matched, expected.length);
    // Persist to IndexedDB in the background so this doesn't need to be re-loaded next visit
    // (see artDb.ts) — the loader's own UI already reflects success via the state above, so a
    // slow/failed save (private browsing, quota) is silently non-fatal here.
    saveArtBlobs(blobs).catch(() => {});
  };

  const ingest = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    dropOldUrls();
    const files: { name: string; url: string }[] = [];
    const blobs: { name: string; blob: Blob }[] = [];
    for (const file of Array.from(fileList)) {
      const name = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      if (!IMAGE_RE.test(name)) continue;
      const url = URL.createObjectURL(file);
      urlsRef.current.push(url);
      files.push({ name, url });
      blobs.push({ name, blob: file });
    }
    applyFiles(files, blobs);
  };

  const ingestVmod = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const { default: JSZip } = await import('jszip');
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      dropOldUrls();
      const files: { name: string; url: string }[] = [];
      const blobs: { name: string; blob: Blob }[] = [];
      for (const entry of Object.values(zip.files)) {
        if (entry.dir) continue;
        const base = entry.name.replace(/^.*[\\/]/, '');
        if (!IMAGE_RE.test(base)) continue;
        const blob = await entry.async('blob');
        const url = URL.createObjectURL(blob);
        urlsRef.current.push(url);
        files.push({ name: base, url });
        blobs.push({ name: base, blob });
      }
      if (!files.length) {
        setError('No images found inside that file — is it the StarCraft: The Board Game VASSAL module?');
        return;
      }
      applyFiles(files, blobs);
    } catch {
      setError('Could not read that file as a VASSAL module (.vmod / .zip).');
    } finally {
      setBusy(false);
      if (vmodRef.current) vmodRef.current.value = '';
    }
  };

  const clear = () => {
    dropOldUrls();
    setUserArt(null);
    setSummary(null);
    setError(null);
    if (vmodRef.current) vmodRef.current.value = '';
    if (dirRef.current) dirRef.current.value = '';
    onLoaded?.(0, expectedTotal);
    clearArtBlobs().catch(() => {});
  };

  return (
    <div className="art-loader">
      <p className={`art-status ${summary ? 'art-status--on' : 'art-status--off'}`}>
        {summary
          ? <>✅ Art loaded{summary.fromEarlier ? ' (remembered from a previous visit)' : ''} — {summary.matched} / {summary.total} images matched</>
          : <>⬜ Not loaded — the game will show text/placeholder cards</>}
      </p>
      <div className="art-loader__actions">
        <button type="button" className="secondary" onClick={() => vmodRef.current?.click()} disabled={busy}>
          {busy ? 'Loading module…' : '📦 Load VASSAL module (.vmod)…'}
        </button>
        {summary && <button type="button" className="ghost" onClick={clear} disabled={busy}>Clear art</button>}
      </div>
      <div className="art-loader__actions art-loader__actions--secondary">
        <span className="muted">or, from extracted files:</span>
        <button type="button" className="ghost" onClick={() => dirRef.current?.click()} disabled={busy}>Load art folder…</button>
      </div>

      <input ref={vmodRef} type="file" accept=".vmod,.zip" hidden onChange={(e) => ingestVmod(e.target.files?.[0] ?? null)} />
      <input ref={dirRef} type="file" multiple hidden onChange={(e) => ingest(e.target.files)} />

      {error && <p className="art-loader__summary art-loader__summary--error">{error}</p>}

      {!summary && (
        <p className="art-loader__summary art-loader__summary--hint">
          Bring your own art: pick your StarCraft: The Board Game VASSAL module (.vmod) —
          no need to unzip it. Nothing is uploaded; images stay in this browser tab only.
        </p>
      )}
    </div>
  );
}
