# Assets pipeline (source-agnostic) — `spec/assets.md`

> **Schema:** `gs-assets-v1` · **Parent:** [`../../SPEC.md`](../../SPEC.md) §7 · **Status:** draft M0

## 0. Purpose (Self-describing)

Define how visual art is bound to the game **without the engine or rules ever depending on it**. The
game runs in **placeholder mode** (labelled shapes/text) with zero art. Art is a local, gitignored
enhancement mounted through a stable **manifest** of ids. Art may originate from a **VASSAL** module
or a **Tabletop Simulator** mod; the manifest is identical either way.

## 1. Manifest schema (`src/assets/manifest.ts`)

Every visual resource the UI can render has one `AssetSlot`:

```ts
interface AssetSlot {
  id: string;            // stable, e.g. "unit.terran.marine", "planet.chau-sara", "card.zerg.combat.12"
  kind: 'unit' | 'planet' | 'card' | 'token' | 'faction-sheet' | 'building' | 'module' | 'route' | 'ui';
  faction?: FactionId;   // when faction-specific
  expansion: 'base' | 'bw';
  label: string;         // placeholder text shown when no art is bound (paraphrase, never verbatim)
  render: { w: number; h: number };   // target render box in CSS px (aspect authority)
  file?: string;         // resolved path under public/dev-assets/, filled at mount time
}
```

- Ids are **derived from catalog ids** (`src/data`) so slots exist the moment a unit/card/planet does.
- `file` is empty in the committed repo; it is filled locally when art is mounted.
- The UI resolver: `resolveAsset(id) → file ?? null`; `null` ⇒ render placeholder from `label`+`render`.

## 2. Staging directories (gitignored)

| Dir | Source |
|-----|--------|
| `vmod_extracted/` | unzipped `.vmod` (VASSAL) |
| `tts_extracted/` | downloaded TTS art + sliced per-card images |
| `public/dev-assets/` | final mapped files the UI actually loads |

## 3. VASSAL path

1. `.vmod` is a zip → extract to `vmod_extracted/`.
2. Inventory script lists every image with native `w×h`.
3. Human/agent maps image → manifest id (individual images; arbitrary source names).
4. Copy/resize into `public/dev-assets/`; write `file` into the manifest override.

## 4. Tabletop Simulator path

TTS mods reference **atlas spritesheets** by URL, not bundled files.

1. Parse the mod `.json` (Workshop item or save). Collect `CustomDeck`, `CustomMesh`, `CustomToken`,
   `CustomImage` entries: each carries `FaceURL`/`DiffuseURL` plus, for decks, `NumWidth`×`NumHeight`
   (the atlas grid) and card indices.
2. Download referenced URLs into `tts_extracted/` (dedupe by URL hash).
3. **Slice** each deck atlas into per-card images using `NumWidth`×`NumHeight`; card `n` → cell
   `(n % NumWidth, n / NumWidth)`. Loose tokens/models map 1:1.
4. Map sliced images → manifest ids; copy into `public/dev-assets/`.

> The slicing/inventory script is **not** in M0. This doc fixes its contract so it can be written
> mechanically when the owner supplies a source. Keep it out of the engine/UI import graph (a
> `scripts/` node tool).

## 5. Invariants (Verifiable)

- Engine and `sim/` never import `src/assets` or read `public/dev-assets/`.
- A build with an empty `public/dev-assets/` renders every slot as a labelled placeholder and plays
  identically to a build with full art.
- No file under any staging dir is ever committed (enforced by `.gitignore` + review).
