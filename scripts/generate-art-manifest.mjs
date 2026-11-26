// Dev-only generator: cross-references our catalog ids (units/buildings/modules/
// factions/planets — see SPEC.md §5) against the REAL filenames found inside the
// owner's VASSAL module (community "StarCraft + Brood War" module, credited in
// its buildFile.xml to Zackreaver/Caesar; licensed FFG/Blizzard). It reads only
// FILE NAMES (never image bytes) from a local, gitignored extraction directory
// and writes `assets/art-manifest.json`, which therefore contains nothing but
// public unit/card/planet names — no copyrighted art or prose ships in the repo.
//
// At runtime the game never assumes these files exist on disk. Players load
// their OWN copy of the module in-browser (src/ui/ArtLoader.tsx, unzipped with
// JSZip into blob URLs); this manifest only supplies the expected filenames so
// that loaded art can be matched to the right catalog id. See docs/spec/assets.md.
//
// Run manually whenever the catalog changes: `node scripts/generate-art-manifest.mjs`
// Requires vmod_extracted/images to exist locally (see docs/spec/assets.md §2);
// it is NOT required to exist for the game to build/run — only to regenerate.
import { readdirSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const IMAGES_DIR = path.join(ROOT, 'vmod_extracted', 'images');
const OUT_FILE = path.join(ROOT, 'assets', 'art-manifest.json');

const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

function loadInventory() {
  if (!existsSync(IMAGES_DIR)) {
    console.error(`No local extraction at ${IMAGES_DIR} — see docs/spec/assets.md §2. Nothing to generate.`);
    process.exit(1);
  }
  const files = readdirSync(IMAGES_DIR);
  const byNorm = new Map();
  for (const f of files) {
    const key = norm(f);
    if (!byNorm.has(key)) byNorm.set(key, f);
  }
  return byNorm;
}

function find(index, candidates) {
  for (const c of candidates) {
    const hit = index.get(norm(c));
    if (hit) return hit;
  }
  return undefined;
}

// ---- Catalog fixtures (kept in sync with src/data/*.ts by hand; small enough
// to duplicate here rather than pull in the TS build pipeline for a dev script). ----

const FACTIONS = {
  raynor: { artName: 'Jim Raynor', race: 'terran', tokenSlug: 'jimraynor' },
  mengsk: { artName: 'Arcturus Mengsk', altArtName: 'Arcturus', race: 'terran', tokenSlug: 'arcturus' },
  tassadar: { artName: 'Tassadar', race: 'protoss', tokenSlug: 'tassadar' },
  aldaris: { artName: 'Aldaris', race: 'protoss', tokenSlug: 'aldaris' },
  kerrigan: { artName: 'Queen of Blades', altArtName: 'Queen Of Blade', race: 'zerg', tokenSlug: 'queenofblades', workerSlug: 'queenob' },
  overmind: { artName: 'Overmind', race: 'zerg', tokenSlug: 'overmind' },
};

const UNIT_NAMES = {
  marine: 'Marine', firebat: 'Firebat', ghost: 'Ghost', vulture: 'Vulture', goliath: 'Goliath',
  'siege-tank': 'Siege Tank', wraith: 'Wraith', 'science-vessel': 'Science Vessel', battlecruiser: 'Battlecruiser',
  medic: 'Medic', valkyrie: 'Valkyrie',
  zergling: 'Zergling', hydralisk: 'Hydralisk', ultralisk: 'Ultralisk', queen: 'Queen', defiler: 'Defiler',
  scourge: 'Scourge', mutalisk: 'Mutalisk', guardian: 'Guardian', lurker: 'Lurker', devourer: 'Devourer',
  'infested-terran': 'Infested Terran',
  zealot: 'Zealot', dragoon: 'Dragoon', 'high-templar': 'High Templar', archon: 'Archon', reaver: 'Reaver',
  scout: 'Scout', arbiter: 'Arbiter', carrier: 'Carrier', 'dark-templar': 'Dark Templar',
  'dark-archon': 'Dark Archon', corsair: 'Corsair',
};

// Building token art per race (ids from src/data/buildings.ts). Only BW/shared tokens are in the
// module; core-only tokens ('-core' ids) have no scan and fall back to a text label.
const BUILDING_TIERS = {
  terran: [
    ['terran-barracks-1', ['Barracks 1', 'Baraks 1']],
    ['terran-barracks-2', ['Barracks 2', 'Baraks 2']],
    ['terran-barracks-3', ['Barracks 3', 'Baraks 3']],
    ['terran-factory-1', ['Factory 1']],
    ['terran-factory-2', ['Factory 2']],
    ['terran-factory-3', ['Factory 3']],
    ['terran-starport-1', ['Starport 1']],
    ['terran-starport-2', ['Starport 2']],
    ['terran-starport-3', ['Starport 3']],
  ],
  protoss: [
    ['protoss-gateway-1', ['Gateway 1']],
    ['protoss-gateway-2', ['Gateway 2']],
    ['protoss-gateway-3', ['Gateway 3']],
    ['protoss-robotics-1', ['Robotics 1', 'Robotics Bay 1']],
    ['protoss-robotics-2', ['Robotics 2', 'Robotics Bay 2']],
    ['protoss-stargate-1', ['Stargate 1']],
    ['protoss-stargate-2', ['Stargate 2']],
    ['protoss-stargate-3', ['Stargate 3']],
  ],
  zerg: [
    ['zerg-spawning-pool-2', ['Spawning Pool 2']],
    ['zerg-spawning-pool-3', ['Spawning Pool 3']],
    ['zerg-queens-nest-1', ['Queens Nest 1']],
    ['zerg-queens-nest-2', ['Queens Nest 2']],
    ['zerg-spire-1', ['Spire 1']],
    ['zerg-spire-2', ['Spire 2']],
  ],
};

const MODULE_KINDS = {
  supply: 'Supply Module', rnd: 'Research Module', 'air-support': 'Air Support Module',
  defensive: 'Defensive Module', assist: 'Support Module', offensive: 'Offensive Module',
};

const ORDER_LABELS = {
  build: 'Build Order', mobilize: 'Mobilize Order', research: 'Research Order', defend: 'Defend Order',
};

// Real planet names found on the module's planet tokens/tiles (structural fact,
// not copyrighted). BW-only planets flagged; base/BW split mirrors docs/spec/brood-war.md.
const PLANETS = [
  { id: 'abaddon', name: 'Abaddon', exp: 'base' },
  { id: 'antiga-prime', name: 'Antiga Prime', exp: 'base' },
  { id: 'avernus-station', name: 'Avernus Station', exp: 'base' },
  { id: 'bhekar-ro', name: 'Bhekar Ro', exp: 'base' },
  { id: 'braken', name: 'Braken', exp: 'base' },
  { id: 'chau-sara', name: 'Chau Sara', exp: 'base' },
  { id: 'dylar-iv', name: 'Dylar IV', exp: 'base' },
  { id: 'gehenna-station', name: 'Gehenna Station', exp: 'base' },
  { id: 'halcyon', name: 'Halcyon', exp: 'base' },
  { id: 'helios', name: 'Helios', exp: 'base' },
  { id: 'hydrax', name: 'Hydrax', exp: 'base' },
  { id: 'paladino-belt', name: 'Paladino Belt', exp: 'base' },
  { id: 'pridewater', name: 'Pridewater', exp: 'base' },
  { id: 'tarsonis', name: 'Tarsonis', exp: 'base' },
  { id: 'vyctor-v', name: 'Vyctor V', exp: 'base' },
  { id: 'moria', name: 'Moria', exp: 'bw' },      // large planet, sc_bw_rules.pdf
  { id: 'torus', name: 'Torus', exp: 'bw' },
  { id: 'erebus-station', name: 'Erebus Station', exp: 'bw' },
];

function main() {
  const index = loadInventory();
  const unmatched = [];
  const record = (label, filename) => { if (!filename) unmatched.push(label); return filename; };

  const factions = {};
  for (const [fid, f] of Object.entries(FACTIONS)) {
    const names = [f.artName, f.altArtName].filter(Boolean);
    factions[fid] = {
      portrait: record(`${fid}.portrait`, find(index, names.map((n) => `${n}.png`))),
      combatCardBack: record(`${fid}.combatCardBack`, find(index, names.flatMap((n) => [`${n} Combat Card Back.png`, `${n} Combat Card back.png`, `${n} Combat card back.png`, `${n} Combat Card back side.png`]))),
      combatCards: Array.from({ length: 20 }, (_, i) => i + 1)
        .map((n) => find(index, names.map((base) => `${base} Combat Card ${n}.png`)))
        .filter(Boolean),
      orders: Object.fromEntries(Object.entries(ORDER_LABELS).map(([k, label]) => [k, {
        front: find(index, names.flatMap((n) => [`${n} Tokens Front ${label}.png`, `${n} ${label}.png`])),
        back: find(index, names.flatMap((n) => [`${n} Tokens Back ${label}.png`, `${n} ${label} Back.png`, `${n} Order back.png`, `${n} Order Backside.png`, `${n} Order Token Back.png`])),
      }])),
      conquestToken: record(`${fid}.conquestToken`, find(index, [`token-conquest-${f.tokenSlug}.png`])),
      workerIcon: record(`${fid}.workerIcon`, find(index, [`icn_worker_${f.workerSlug || f.tokenSlug}.png`])),
      factionIcon: record(`${fid}.factionIcon`, find(index, [`icn_${fid === 'raynor' ? 'JimRaynor' : fid === 'mengsk' ? 'ArcturusMengsk' : fid === 'kerrigan' ? 'queenblades' : f.artName}.png`])),
    };
  }

  const units = {};
  for (const [fid, f] of Object.entries(FACTIONS)) {
    const names = [f.artName, f.altArtName].filter(Boolean);
    units[fid] = {};
    for (const [unitId, unitLabel] of Object.entries(UNIT_NAMES)) {
      const hit = find(index, names.map((n) => `${n} ${unitLabel}.png`));
      if (hit) units[fid][unitId] = hit;
    }
  }

  const buildings = {};
  for (const [fid, f] of Object.entries(FACTIONS)) {
    const names = [f.artName, f.altArtName].filter(Boolean);
    const tiers = BUILDING_TIERS[f.race];
    buildings[fid] = {};
    for (const [buildingId, labels] of tiers) {
      const hit = find(index, names.flatMap((n) => labels.flatMap((label) => [
        `${n} Tokens Front Side ${label}.png`, `${n} Token ${norm(n)} ${label}.png`,
        `${n} ${label}.png`, `${n} Tokens Front ${label}.png`,
      ])));
      if (hit) buildings[fid][buildingId] = hit;
    }
  }

  const modules = {};
  for (const [fid, f] of Object.entries(FACTIONS)) {
    const names = [f.artName, f.altArtName].filter(Boolean);
    modules[fid] = {};
    for (const [kind, label] of Object.entries(MODULE_KINDS)) {
      const front = find(index, names.flatMap((n) => [`${n} Tokens Front ${label}.png`, `${n} ${label}.png`]));
      const back = find(index, names.flatMap((n) => [`${n} Tokens Back ${label}.png`, `${n} ${label} Back.png`, `${n} ${label} Cost.png`]));
      if (front || back) modules[fid][kind] = { front, back };
    }
  }

  const planets = {};
  for (const p of PLANETS) {
    const upper = p.name.toUpperCase();
    planets[p.id] = {
      overview: find(index, [`${upper}.png`]),
      token: find(index, [`token-planet-${norm(p.name)}.png`]),
    };
  }

  const manifest = {
    _meta: {
      generatedBy: 'scripts/generate-art-manifest.mjs',
      note: 'Filenames only — no image bytes committed. Players supply their own VASSAL module at runtime (src/ui/ArtLoader.tsx). Credit: community module by Zackreaver/Caesar, licensed FFG/Blizzard.',
    },
    factions, units, buildings, modules, planets,
  };

  writeFileSync(OUT_FILE, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Wrote ${OUT_FILE}`);
  if (unmatched.length) {
    console.log(`\nUnmatched (${unmatched.length}):`);
    for (const u of unmatched) console.log(`  - ${u}`);
  }
}

main();
