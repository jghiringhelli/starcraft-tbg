// Persists the user's BYO VASSAL art (see ArtLoader.tsx) across page reloads using IndexedDB
// (object URLs / in-memory state alone only last for the current tab — see art.ts doc comment).
// Blobs are structured-cloneable, so IndexedDB can store the raw image bytes directly; nothing
// ever leaves the browser (same "nothing is uploaded" guarantee ArtLoader already promises).
const DB_NAME = 'sc-tbg-art';
const STORE = 'files';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Overwrites the entire stored art set with `files` (name -> image blob). */
export async function saveArtBlobs(files: { name: string; blob: Blob }[]): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    for (const f of files) tx.objectStore(STORE).put(f.blob, f.name);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

/** Every previously-saved (name, blob) pair, or [] if nothing was ever saved. */
export async function loadArtBlobs(): Promise<{ name: string; blob: Blob }[]> {
  const db = await openDb();
  const out = await new Promise<{ name: string; blob: Blob }[]>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const store = tx.objectStore(STORE);
    const results: { name: string; blob: Blob }[] = [];
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        results.push({ name: String(cursor.key), blob: cursor.value as Blob });
        cursor.continue();
      } else {
        resolve(results);
      }
    };
    req.onerror = () => reject(req.error);
  });
  db.close();
  return out;
}

export async function clearArtBlobs(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
