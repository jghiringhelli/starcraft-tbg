// Renders the galaxy: each planet's areas, occupants, base ownership, and the navigation-route
// graph connecting them (normal + z-axis routes, StarCraft_rules.pdf.txt "Setting Up the
// Galaxy" §5). Art is resolved through the BYO-art index (src/assets/art.ts); every image has a
// text fallback so the board is fully usable with zero art loaded.
//
// Layout: the physical game has no fixed board (players lay real tiles out on the table,
// snapping matching route edges together as they're drafted — see forceLayout.ts's doc comment
// for why there's no single "real" layout to hardcode). A force-directed simulation stands in
// for that physical act: connected planets settle near each other, unconnected ones spread out,
// so the on-screen graph reads the same way a table full of connected hex tiles would.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FactionId, GameState, PlacedOrder, PlanetId } from '../engine/types';
import type { PlanningAction } from '../engine/index';
import { CATALOG } from '../engine/index';
import { unitArt, planetArt, baseTokenArt, orderTokenArt, transportTokenArt } from '../assets/art';
import { computeForceLayout } from './forceLayout';
import PlanetDetail from './PlanetDetail';
import { useGalaxyBackground } from './galaxyBackground';

const RACE_COLOR: Record<string, string> = {
  terran: 'var(--color-terran)', protoss: 'var(--color-protoss)', zerg: 'var(--color-zerg)',
};

export const FACTION_COLOR: Record<string, string> = {
  raynor: 'var(--color-raynor)', mengsk: 'var(--color-mengsk)', tassadar: 'var(--color-tassadar)', aldaris: 'var(--color-aldaris)',
  kerrigan: 'var(--color-kerrigan)', overmind: 'var(--color-overmind)',
};

// Z-axis route pairs are told apart by a printed color + number (rules p.6: "each with the same
// color arrow and matching printed number"); the color is unrelated to any faction's color.
const Z_AXIS_COLORS = ['#f2c14e', '#4ecdf2', '#f2784e', '#a6f24e', '#f24ec8', '#e8e8e8'];

const YIELD_ICON: Record<string, string> = { minerals: '⛏️', gas: '💨', conquest: '🏆', none: '⬡' };

export const ORDER_ICON: Record<string, string> = { build: '🔨', mobilize: '⚔️', research: '🔬', defend: '🛡️' };

function orderLabel(o: PlacedOrder, faceUp: boolean): string {
  if (!faceUp) return '(face down)';
  return o.star ? 'Star order' : `${o.special ? 'special ' : ''}${o.kind}`;
}

/** One order token in a planet's stack: own orders face up, opponents' face down (owner only). */
function OrderToken({ order: o, faceUp }: { order: PlacedOrder; faceUp: boolean }) {
  const art = orderTokenArt(o.faction, o.kind);
  const src = faceUp && !o.star ? art.front : orderTokenArt(o.faction, 'build').back;
  return (
    <span
      className={`order-token ${faceUp ? '' : 'order-token--facedown'} ${o.special && faceUp ? 'order-token--special' : ''}`}
      style={{ background: FACTION_COLOR[o.faction] ?? '#888' }}
    >
      {src ? <img src={src} alt="" /> : faceUp ? (o.star ? '✪' : `${o.special ? '★' : ''}${ORDER_ICON[o.kind]}`) : ''}
      {src && faceUp && (o.special || o.star) ? <span className="order-token__badge">{o.star ? '✪' : '★'}</span> : null}
    </span>
  );
}

const RECT_STORE_KEY = 'sc-tbg-planet-layout';
const LOCK_STORE_KEY = 'sc-tbg-planet-layout-locked';

function loadManualLayout(): Record<string, { x: number; y: number }> {
  try {
    const raw = localStorage.getItem(RECT_STORE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}

interface Rect { x: number; y: number; w: number; h: number; }

// Whichever faction owns a Resource card for this area (only its base-planet's owner ever has
// one — see setup.ts/galaxySetup.ts finalize), and how many of its workers currently sit there.
function workersOn(factions: GameState['factions'] | undefined, areaId: string): { workers: number; capacity: number } | undefined {
  if (!factions) return undefined;
  for (const f of Object.values(factions)) {
    const c = f?.resourceCards[areaId];
    if (c) return { workers: c.workers, capacity: c.capacity };
  }
  return undefined;
}

function areaTooltip(area: any, factions?: GameState['factions']): string {
  const parts: string[] = [];
  
  // Yield & amount
  if (area.yields !== 'none') {
    const icon = YIELD_ICON[area.yields];
    parts.push(`${icon} ${area.yields}: ${area.amount}`);
  } else {
    parts.push('⬡ none');
  }
  
  // Unit limit
  parts.push(`• max ${area.unitLimit} unit(s)`);
  
  // Base owner
  if (area.base) {
    parts.push(`• base: ${area.base}`);
  }
  
  // Workers
  const w = workersOn(factions, area.id);
  if (w) {
    parts.push(`• workers: ${w.workers}/${w.capacity}`);
  }
  
  // Occupants
  if (area.occupants.length > 0) {
    const byFaction = new Map<string, string[]>();
    for (const occ of area.occupants) {
      if (!byFaction.has(occ.faction)) byFaction.set(occ.faction, []);
      byFaction.get(occ.faction)!.push(occ.unitType);
    }
    for (const [faction, units] of byFaction) {
      parts.push(`• ${faction}: ${units.join(', ')}`);
    }
  }
  
  // Strategic status
  if (area.strategic) {
    parts.push('★ strategic (gold order slot)');
  }
  
  return parts.join('\n');
}

// Helper: shows what actions are available for a planet (for tooltips)
function planetActionPreview(planetId: string, legalActions?: any[]): string | null {
  if (!legalActions || legalActions.length === 0) return null;
  
  const actionsHere = legalActions.filter((a) => a.planet === planetId);
  if (actionsHere.length === 0) return null;
  
  const actionsByKind = new Map<string, boolean>();
  for (const a of actionsHere) {
    actionsByKind.set(a.special ? `${a.kind}★` : a.kind, true);
  }
  
  return `\n\n📍 Available actions here:\n${[...actionsByKind.keys()].map((k) => `  • ${k}`).join('\n')}`;
}


function Occ({ occ, small }: { occ: { faction: string; unitType: string }; small?: boolean }) {
  const src = unitArt(occ.faction as never, occ.unitType);
  const def = CATALOG.units[occ.unitType];
  const color = def ? RACE_COLOR[def.race] : '#888';
  return (
    <span className={`unit-chip ${small ? 'unit-chip--sprite' : ''}`} style={{ borderColor: color }} title={`${occ.faction}: ${occ.unitType}`}>
      {src ? <img src={src} alt={occ.unitType} /> : <span className="unit-chip__text">{occ.unitType.slice(0, 3)}</span>}
    </span>
  );
}

// Each area's "clock" center angle in degrees (0 = 12 o'clock, clockwise), matching how the
// physical tile art actually lays areas out in reading order (top row before bottom row, left
// before right) — verified against vmod_extracted/images for a 2-area (Abaddon: left/right),
// 3-area (Tarsonis: top / bottom-left / bottom-right), 4-area (Dylar IV, Helios: the standard
// "+"-cross quadrants NW/NE/SW/SE), and the game's one 5-area large planet (Moria: an "X"-cross
// N/E/S/W quadrant split, PLUS a 5th satellite conquest-area bump drawn outside the main circle
// — see areaIsSatellite below, callers must render slot 4 separately, not as a pie slice).
function areaCenterAngle(slot: number, count: number, large: boolean): number {
  if (large) return [0, 90, 270, 180][slot] ?? 0;
  if (count === 2) return [270, 90][slot] ?? 0;
  if (count === 3) return [0, 240, 120][slot] ?? 0;
  if (count === 4) return [315, 45, 225, 135][slot] ?? 0;
  return (360 / count) * slot; // fallback for any unexpected area count
}
function areaSliceWidth(count: number, large: boolean): number {
  return 360 / (large ? 4 : count);
}
function areaIsSatellite(slot: number, large: boolean): boolean {
  return large && slot === 4;
}
function pointOnCircle(cx: number, cy: number, r: number, centerDeg: number): { x: number; y: number } {
  const rad = (centerDeg * Math.PI) / 180;
  return { x: cx + r * Math.sin(rad), y: cy - r * Math.cos(rad) };
}
function pieSlicePath(cx: number, cy: number, r: number, centerDeg: number, widthDeg: number): string {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const startDeg = centerDeg - widthDeg / 2;
  const endDeg = centerDeg + widthDeg / 2;
  const sx = cx + r * Math.sin(toRad(startDeg));
  const sy = cy - r * Math.cos(toRad(startDeg));
  const ex = cx + r * Math.sin(toRad(endDeg));
  const ey = cy - r * Math.cos(toRad(endDeg));
  const largeArc = widthDeg > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${sx.toFixed(2)} ${sy.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${ex.toFixed(2)} ${ey.toFixed(2)} Z`;
}

interface Props {
  // Seats this screen plays: their order tokens show face up; every other order on the board is
  // face down (StarCraft_rules.pdf.txt p.11 "placing it facedown ... prevents opposing players from
  // seeing what type of order it is") — only its owner (token colour) is public.
  viewers?: FactionId[];
  // Only `planets`/`routes` are read — a `Pick` (not the full `GameState`) lets this component
  // double as the interactive galaxy-setup map (GalaxySetupScreen), which carries a
  // GalaxySetupState rather than a finished GameState until `finalizeGalaxySetup` runs.
  game: Pick<GameState, 'planets' | 'routes' | 'galaxyLayout'>;
  // Optional, main-play-screen only: lets each minerals/gas area show how many workers are
  // currently assigned to harvest it (StarCraft_rules.pdf.txt p.24-25 "a player pays resource
  // costs by assigning his workers to [a] Resource card" — workers sit there, at risk if the
  // area is lost, until the next Regrouping Phase's Retrieve Workers step returns them).
  factions?: GameState['factions'];
  // Order-placement UX (Planning phase only): when `legal` is supplied, clicking an orderable
  // planet card selects it and shows its available order buttons inline (spec: "clic en los
  // planetas... seleccionando las ordenes y el planeta donde se hacen"). Omit both to render a
  // read-only board (e.g. for a spectating client or a non-human seat's turn).
  legal?: PlanningAction[];
  onAct?: (a: PlanningAction) => void;
  // "Select an action, then click a target planet" flow (App.tsx action toolbar): when set, a
  // click on a planet that has a matching legal action resolves it immediately instead of
  // opening the per-planet action menu; the matrix stays available as a second, planet-first way
  // to do the same thing.
  pendingActionKind?: { kind: PlanningAction['kind']; special: boolean; star?: boolean } | null;
  onPendingActionConsumed?: () => void;
  // Galaxy-setup UX (see GalaxySetupScreen): when supplied, clicking ANY planet card (even one
  // not yet on the board's routes — i.e. one of the current drafter's undrafted hand planets)
  // reports the click instead of opening the order picker.
  onSelectPlanet?: (planetId: string) => void;
  selectablePlanets?: Set<string>;
  // The planet a pending decision is about (DecisionDialog / CombatWindow): ringed on the map.
  focusPlanet?: string;
}

// Pan/zoom bounds, mirrored from games/meq's Board.tsx: z is relative to the "whole map fits
// the viewport" baseline (not a literal CSS scale), so z=1 always means "fully zoomed out" and
// z=MAX_ZOOM is the closest the player can get in. Dragging is clamped so a board edge can never
// be pulled away from the viewport, leaving empty background revealed.
const MIN_ZOOM = 1;
const MAX_ZOOM = 5;

// Highlights the areas whose units, base, installation or guard changed with the last state update
// (a move, a battle, a build...), so every player can follow what just happened on the board.
function areaSignature(a: GameState['planets'][string]['areas'][string]): string {
  return JSON.stringify([a.occupants.map((o) => `${o.faction}:${o.unitType}`).sort(), a.base ?? '', a.installation ?? '', a.guard ?? '']);
}
function useChangedAreas(game: Pick<GameState, 'planets'>): Set<string> {
  const prev = useRef<Map<string, string> | null>(null);
  const [changed, setChanged] = useState<Set<string>>(new Set());
  useEffect(() => {
    const now = new Map<string, string>();
    for (const p of Object.values(game.planets)) for (const a of Object.values(p.areas)) now.set(a.id, areaSignature(a));
    const before = prev.current;
    prev.current = now;
    if (!before) return;
    const diff = new Set<string>();
    for (const [id, sig] of now) if (before.has(id) && before.get(id) !== sig) diff.add(id);
    if (diff.size === 0) return;
    setChanged(diff);
    const t = setTimeout(() => setChanged(new Set()), 4000);
    return () => clearTimeout(t);
  }, [game]);
  return changed;
}

export default function BoardPanel({ game, legal, onAct, onSelectPlanet, selectablePlanets, factions, pendingActionKind, onPendingActionConsumed, focusPlanet, viewers = [] }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef(new Map<string, HTMLDivElement>());
  const [rects, setRects] = useState<Record<string, Rect>>({});
  const [openPlanet, setOpenPlanet] = useState<string | null>(null);
  const [detailPlanet, setDetailPlanet] = useState<PlanetId | null>(null);
  const [viewportSize, setViewportSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState({ z: 1, x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null);
  // Manual planet rearrangement (spec: "una vez la galaxia esta formada, el jugador deberia
  // poder reacomodar los planetas arrastrandolos, potencialmente dejando un lock"): the
  // force-directed layout below is just a starting arrangement — a player may drag any planet
  // card to a spot they prefer (e.g. matching their physical table layout), persisted in
  // localStorage (per-planet-id, so it carries over between games) until "Reset layout" is
  // clicked. Locked by default so normal play (click-to-select/order) is unaffected; toggling
  // the lock off is required before a drag is recognized as a move rather than a click.
  const [manualPos, setManualPos] = useState<Record<string, { x: number; y: number }>>(loadManualLayout);
  const [layoutLocked, setLayoutLocked] = useState(() => localStorage.getItem(LOCK_STORE_KEY) !== 'false');
  const cardDragRef = useRef<{ id: string; x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null);

  const changedAreas = useChangedAreas(game);

  const byPlanet = useMemo(() => {
    const m = new Map<string, PlanningAction[]>();
    for (const a of legal ?? []) {
      const list = m.get(a.planet) ?? [];
      list.push(a);
      m.set(a.planet, list);
    }
    return m;
  }, [legal]);

  const planetIds = useMemo(() => Object.keys(game.planets), [game.planets]);
  const routeKey = useMemo(() => game.routes.map((r) => `${r.a}-${r.b}`).sort().join(','), [game.routes]);
  // Force-directed layout (forceLayout.ts) decides WHERE in 2D space each planet card sits —
  // the faithful digital analogue of players spreading connected tiles out on the table (see
  // that module's doc comment for why there's no fixed "real" layout to hardcode instead).
  // When the real table layout is known (every tile's grid cell from galaxy setup —
  // galaxyGeometry.ts), the board mirrors it; the force layout is only a fallback.
  const gridKey = planetIds.map((id) => { const t = game.galaxyLayout?.[id]; return t ? `${t.x},${t.y}` : '-'; }).join(';');
  const layout = useMemo(
    () => (planetIds.length > 0 && planetIds.every((id) => game.galaxyLayout?.[id])
      ? Object.fromEntries(planetIds.map((id) => [id, { x: game.galaxyLayout![id]!.x, y: game.galaxyLayout![id]!.y }]))
      : computeForceLayout(planetIds, game.routes.map((r) => [r.a, r.b] as [string, string]))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [planetIds.join(','), routeKey, gridKey],
  );
  // Manual drag overrides (see manualPos doc comment above) win over the computed layout,
  // one planet at a time — a planet never dragged keeps its force-directed spot.
  const effectiveLayout = useMemo(() => {
    const out = { ...layout };
    for (const [id, pos] of Object.entries(manualPos)) if (out[id]) out[id] = pos;
    return out;
  }, [layout, manualPos]);
  const CARD_W = 200; // sprite diameter; the banner strip + order popover add height below it
  const SCALE = 260;
  const bbox = useMemo(() => {
    const xs = Object.values(effectiveLayout).map((p) => p.x);
    const ys = Object.values(effectiveLayout).map((p) => p.y);
    return {
      minX: xs.length ? Math.min(...xs) : 0, maxX: xs.length ? Math.max(...xs) : 0,
      minY: ys.length ? Math.min(...ys) : 0, maxY: ys.length ? Math.max(...ys) : 0,
    };
  }, [effectiveLayout]);
  const PAD = CARD_W / 2 + 40;
  const mapWidth = (bbox.maxX - bbox.minX) * SCALE + PAD * 2;
  const mapHeight = (bbox.maxY - bbox.minY) * SCALE + PAD * 2 + 80; // extra headroom for tall cards (Moria's 5 areas)
  const pixelPos = (id: string): { left: number; top: number } => {
    const p = effectiveLayout[id];
    if (!p) return { left: 0, top: 0 };
    return { left: (p.x - bbox.minX) * SCALE + PAD, top: (p.y - bbox.minY) * SCALE + PAD };
  };

  // Fit-to-viewport baseline scale: at view.z===MIN_ZOOM the whole mapWidth×mapHeight content
  // is visible inside the (typically smaller) viewport, same idea as meq's Board.tsx SVG
  // viewBox+preserveAspectRatio="meet". renderScale is the actual CSS pixel scale applied.
  const baseFit = (vw: number, vh: number) => (vw > 0 && vh > 0 && mapWidth > 0 && mapHeight > 0
    ? Math.min(vw / mapWidth, vh / mapHeight) || 1
    : 1);
  const clampPan = (z: number, x: number, y: number, vw: number, vh: number) => {
    const rs = baseFit(vw, vh) * z;
    const maxX = Math.max(0, (mapWidth * rs - vw) / 2);
    const maxY = Math.max(0, (mapHeight * rs - vh) / 2);
    return { x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) };
  };

  // Reset the view whenever the galaxy's shape changes (a planet/route is added during setup) —
  // otherwise a zoomed/panned view from before could leave a newly-placed planet off-screen.
  useEffect(() => {
    setView({ z: MIN_ZOOM, x: 0, y: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planetIds.join(','), routeKey]);

  useLayoutEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const measure = () => setViewportSize({ w: vp.clientWidth, h: vp.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(vp);
    return () => ro.disconnect();
  }, []);

  // Wheel-to-zoom, centred on the cursor. Attached as a NATIVE non-passive listener (React's
  // onWheel is passive, so preventDefault() there is ignored and the page scrolls instead).
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = vp.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      setView((v) => {
        const bf = baseFit(rect.width, rect.height);
        const rsBefore = bf * v.z;
        const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.z * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
        const rsAfter = bf * z;
        const offXBefore = (rect.width - mapWidth * rsBefore) / 2 + v.x;
        const offYBefore = (rect.height - mapHeight * rsBefore) / 2 + v.y;
        const mapX = (cx - offXBefore) / rsBefore;
        const mapY = (cy - offYBefore) / rsBefore;
        const offXAfter = cx - mapX * rsAfter;
        const offYAfter = cy - mapY * rsAfter;
        const x = offXAfter - (rect.width - mapWidth * rsAfter) / 2;
        const y = offYAfter - (rect.height - mapHeight * rsAfter) / 2;
        return { z, ...clampPan(z, x, y, rect.width, rect.height) };
      });
    };
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapWidth, mapHeight]);

  // Drag-to-pan from anywhere in the viewport. Pointer capture is only claimed once the
  // pointer has actually moved past a small threshold — a plain click (no movement) never
  // captures, so clicking a planet card or an order button still fires its own onClick exactly
  // as before; only a real drag suppresses the click (the browser retargets it to the captured
  // element instead of the child under the original press).
  const onPointerDown = (e: React.PointerEvent) => {
    dragRef.current = { x: e.clientX, y: e.clientY, ox: view.x, oy: view.y, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) > 3) {
      d.moved = true;
      setDragging(true);
      try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    if (d.moved) {
      const rect = viewportRef.current?.getBoundingClientRect();
      const vw = rect?.width ?? viewportSize.w;
      const vh = rect?.height ?? viewportSize.h;
      setView((v) => ({ z: v.z, ...clampPan(v.z, d.ox + dx, d.oy + dy, vw, vh) }));
    }
  };
  const endDrag = () => {
    setDragging(false);
    setTimeout(() => { dragRef.current = null; }, 0);
  };
  const zoomBy = (factor: number) => setView((v) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    const vw = rect?.width ?? viewportSize.w;
    const vh = rect?.height ?? viewportSize.h;
    const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.z * factor));
    return { z, ...clampPan(z, v.x, v.y, vw, vh) };
  });
  const resetView = () => setView({ z: MIN_ZOOM, x: 0, y: 0 });

  // Per-planet drag (only active while unlocked — see manualPos doc comment above). Screen-pixel
  // deltas are converted to layout-space deltas by undoing the current renderScale/SCALE, so a
  // drag feels 1:1 under the cursor at any zoom level. stopPropagation keeps this from also
  // starting the viewport's own pan-drag (onPointerDown on the outer viewport div).
  const onCardPointerDown = (id: string) => (e: React.PointerEvent) => {
    if (layoutLocked) return;
    e.stopPropagation();
    const p = effectiveLayout[id];
    if (!p) return;
    cardDragRef.current = { id, x: e.clientX, y: e.clientY, ox: p.x, oy: p.y, moved: false };
  };
  const onCardPointerMove = (e: React.PointerEvent) => {
    const d = cardDragRef.current;
    if (!d) return;
    e.stopPropagation();
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) > 3) {
      d.moved = true;
      try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    if (d.moved) {
      const layoutDx = dx / (renderScale * SCALE);
      const layoutDy = dy / (renderScale * SCALE);
      setManualPos((prev) => ({ ...prev, [d.id]: { x: d.ox + layoutDx, y: d.oy + layoutDy } }));
    }
  };
  const endCardDrag = () => {
    const d = cardDragRef.current;
    if (d?.moved) {
      setManualPos((prev) => { localStorage.setItem(RECT_STORE_KEY, JSON.stringify(prev)); return prev; });
    }
    setTimeout(() => { cardDragRef.current = null; }, 0);
  };
  const toggleLayoutLock = () => setLayoutLocked((v) => {
    localStorage.setItem(LOCK_STORE_KEY, String(!v));
    return !v;
  });
  const resetLayout = () => { setManualPos({}); localStorage.removeItem(RECT_STORE_KEY); };

  const renderScale = baseFit(viewportSize.w, viewportSize.h) * view.z;
  const mapOffsetX = (viewportSize.w - mapWidth * renderScale) / 2 + view.x;
  const mapOffsetY = (viewportSize.h - mapHeight * renderScale) / 2 + view.y;

  // Still measure each card's ACTUAL rendered box (variable height per planet — Moria has 5
  // areas, most have 2-3) so route lines terminate at true visual centers, not the fixed anchor
  // point the layout above places the card's center on. Uses offsetWidth/offsetHeight (the
  // element's own untransformed layout box) rather than getBoundingClientRect, because the
  // container now carries a CSS pan/zoom transform — getBoundingClientRect would return
  // post-transform screen pixels, which the (unscaled, local-space) route-line <svg> below
  // can't use directly.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const measure = () => {
      const next: Record<string, Rect> = {};
      for (const [id, el] of cardRefs.current) {
        const { left, top } = pixelPos(id); // card's local-space CENTER (see translate(-50%,-50%))
        const w = el.offsetWidth, h = el.offsetHeight;
        next[id] = { x: left - w / 2, y: top - h / 2, w, h };
      }
      setRects(next);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    for (const el of cardRefs.current.values()) ro.observe(el);
    window.addEventListener('resize', measure);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.planets, game.routes, effectiveLayout]);

  const planetClickable = (id: string) => selectablePlanets?.has(id) ?? byPlanet.has(id);
  const customBackground = useGalaxyBackground();

  return (
    <div className="board-panel">
      <h2>Galaxy</h2>
      <div
        className={`galaxy-map-viewport ${dragging ? 'galaxy-map-viewport--dragging' : ''}`}
        ref={viewportRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
      >
        <div className="board-controls">
          <button type="button" onClick={() => zoomBy(1.25)} title="Zoom in">＋</button>
          <button type="button" onClick={() => zoomBy(1 / 1.25)} title="Zoom out">－</button>
          <button type="button" onClick={resetView} title="Reset view">⟲</button>
          <button
            type="button"
            onClick={toggleLayoutLock}
            title={layoutLocked ? 'Unlock to drag planets to new positions' : 'Lock planet positions'}
            className={layoutLocked ? undefined : 'is-active'}
          >
            {layoutLocked ? '🔒' : '🔓'}
          </button>
          {!layoutLocked && (
            <button type="button" className="board-controls__wide" onClick={resetLayout} title="Reset to the automatic layout">Reset layout</button>
          )}
        </div>
        <div
          className={`galaxy-map ${customBackground ? '' : 'galaxy-map--starfield'}`}
          ref={containerRef}
          style={{
            width: mapWidth, height: mapHeight,
            transform: `translate(${mapOffsetX}px, ${mapOffsetY}px) scale(${renderScale})`,
            transformOrigin: '0 0',
            ...(customBackground ? { backgroundImage: `url(${customBackground})`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}),
          }}
        >
        <svg className="galaxy-routes" aria-hidden="true" width={mapWidth} height={mapHeight}>
          {(() => {
            // Parallel routes between the same two planets (a z-axis may join already-adjacent
            // planets — FAQ "Can Z-Axis navigation routes be placed on two planets that are
            // already adjacent? Yes") are bowed apart so each stays visible.
            const pairKey = (r: { a: string; b: string }) => [r.a, r.b].sort().join('|');
            const byPair = new Map<string, string[]>();
            for (const r of game.routes) byPair.set(pairKey(r), [...(byPair.get(pairKey(r)) ?? []), r.id]);
            const zNumber = new Map(game.routes.filter((r) => r.kind === 'zaxis').map((r, i) => [r.id, i + 1]));
            // Exit point of a center-to-center segment from a card's box, as a fraction of its length.
            const exitT = (rc: Rect, dx: number, dy: number) =>
              Math.min(Math.abs(dx) > 1e-6 ? (rc.w / 2) / Math.abs(dx) : 1, Math.abs(dy) > 1e-6 ? (rc.h / 2) / Math.abs(dy) : 1);
            return game.routes.map((r) => {
              const a = rects[r.a]; const b = rects[r.b];
              if (!a || !b) return null;
              const ax = a.x + a.w / 2; const ay = a.y + a.h / 2;
              const bx = b.x + b.w / 2; const by = b.y + b.h / 2;
              const dx = bx - ax; const dy = by - ay; const len = Math.hypot(dx, dy) || 1;
              const siblings = byPair.get(pairKey(r))!;
              const k = siblings.indexOf(r.id);
              const sign = r.a < r.b ? 1 : -1; // same bow direction whatever the route's a/b order
              const bow = (k - (siblings.length - 1) / 2) * 56 * sign;
              const cx = (ax + bx) / 2 - (dy / len) * bow; const cy = (ay + by) / 2 + (dx / len) * bow;
              const at = (t: number) => ({
                x: (1 - t) * (1 - t) * ax + 2 * (1 - t) * t * cx + t * t * bx,
                y: (1 - t) * (1 - t) * ay + 2 * (1 - t) * t * cy + t * t * by,
              });
              const mid = at(0.5);
              const owners = r.transports;
              const z = zNumber.get(r.id);
              const zColor = z ? Z_AXIS_COLORS[(z - 1) % Z_AXIS_COLORS.length]! : undefined;
              const stroke = zColor ?? '#7d8fb3';
              const ta = Math.min(0.45, exitT(a, dx, dy) + 16 / len);
              const tb = Math.max(0.55, 1 - exitT(b, dx, dy) - 16 / len);
              const major = at(ta); const minor = at(tb);
              const routeTitle = `${z ? `Z-axis route Z${z}` : 'Navigation route'}: ${game.planets[r.a]?.name ?? r.a} ↔ ${game.planets[r.b]?.name ?? r.b}`
                + (owners.length ? ` — transports: ${owners.map((o) => CATALOG.factions[o]?.leader ?? o).join(', ')}` : ' — no transports');
              const chipW = 22; const startX = mid.x - (owners.length * (chipW + 3) - 3) / 2;
              return (
                <g key={r.id} className={`galaxy-route ${z ? 'galaxy-route--zaxis' : ''}`}>
                  <title>{routeTitle}</title>
                  <path
                    d={`M ${ax} ${ay} Q ${cx} ${cy} ${bx} ${by}`}
                    fill="none" stroke={stroke}
                    strokeWidth={z ? 3 : 2.5}
                    strokeDasharray={z ? '9 6' : undefined}
                    opacity={0.8}
                  />
                  {z && (
                    <>
                      <g className="zaxis-end zaxis-end--major" transform={`translate(${major.x} ${major.y})`}>
                        <circle r={13} fill={zColor} stroke="#0b0f18" strokeWidth={2} />
                        <text textAnchor="middle" dy="4" fontSize="11" fontWeight="700" fill="#0b0f18">Z{z}</text>
                      </g>
                      {/* Minor end: flipped to its warning side while transports sit on the route,
                          shown here as a small copy of each owner's transport token. */}
                      <g className="zaxis-end zaxis-end--minor" transform={`translate(${minor.x} ${minor.y})`}>
                        {owners.length === 0 ? (
                          <>
                            <circle r={10} fill={zColor} stroke={zColor} strokeWidth={2} />
                            <text textAnchor="middle" dy="3.5" fontSize="9" fontWeight="700" fill="#0b0f18">{z}</text>
                          </>
                        ) : owners.map((o, i) => {
                          const ox = (i - (owners.length - 1) / 2) * 26;
                          const img = transportTokenArt(o);
                          return (
                            <g key={o} transform={`translate(${ox} 0)`}>
                              <circle r={12} fill={FACTION_COLOR[o] ?? '#888'} stroke={zColor} strokeWidth={2.5} />
                              {img
                                ? <image href={img} x={-11} y={-11} width={22} height={22} preserveAspectRatio="xMidYMid meet" />
                                : <text textAnchor="middle" dy="3.5" fontSize="9">🚀</text>}
                            </g>
                          );
                        })}
                      </g>
                    </>
                  )}
                  {!z && owners.map((o, i) => (
                    <g key={o} className="route-transport" transform={`translate(${startX + i * (chipW + 3)} ${mid.y - 9})`}>
                      <rect width={chipW} height={18} rx={4} fill={FACTION_COLOR[o] ?? '#888'} stroke="#0b0f18" strokeWidth={1.5} />
                      {transportTokenArt(o)
                        ? <image href={transportTokenArt(o)} x={1} y={1} width={chipW - 2} height={16} preserveAspectRatio="xMidYMid meet" />
                        : <text x={chipW / 2} y={13} textAnchor="middle" fontSize="12">🚀</text>}
                    </g>
                  ))}
                </g>
              );
            });
          })()}
        </svg>
        {Object.values(game.planets).map((planet) => {
          const art = planetArt(planet.id);
          const clickable = planetClickable(planet.id);
          const isOpen = openPlanet === planet.id;
          const actions = byPlanet.get(planet.id) ?? [];
          const { left, top } = pixelPos(planet.id);
          const areas = Object.values(planet.areas);
          const isTargetable = !!pendingActionKind && actions.some((a) => a.kind === pendingActionKind.kind && a.special === pendingActionKind.special && !!a.star === !!pendingActionKind.star);
          const cardClick = clickable ? () => {
            if (cardDragRef.current?.moved) return; // suppress the click that follows a real drag
            if (onSelectPlanet) { onSelectPlanet(planet.id); return; }
            if (pendingActionKind && onAct) {
              const match = actions.find((a) => a.kind === pendingActionKind.kind && a.special === pendingActionKind.special && !!a.star === !!pendingActionKind.star);
              if (match) { onAct(match); onPendingActionConsumed?.(); return; }
            }
            setOpenPlanet((cur) => (cur === planet.id ? null : planet.id));
          } : undefined;
          return (
            <div
              className={`planet-card planet-card--positioned ${clickable ? 'planet-card--clickable' : ''} ${isOpen ? 'planet-card--selected' : ''} ${!layoutLocked ? 'planet-card--draggable' : ''} ${isTargetable ? 'planet-card--targetable' : ''} ${focusPlanet === planet.id ? 'planet-card--focus' : ''}`}
              key={planet.id}
              style={{ left, top, width: CARD_W, transform: 'translate(-50%, -50%)' }}
              ref={(el) => { if (el) cardRefs.current.set(planet.id, el); else cardRefs.current.delete(planet.id); }}
              onClick={cardClick}
              onPointerDown={onCardPointerDown(planet.id)}
              onPointerMove={onCardPointerMove}
              onPointerUp={endCardDrag}
              role={clickable ? 'button' : undefined}
              tabIndex={clickable ? 0 : undefined}
            >
              {/* Circular planet sprite: the real printed tile's art (if loaded) or a text/color
                  fallback, divided into its actual areas as clickable pie-slice "buttons" (see
                  areaCenterAngle's doc comment for how each slot's wedge is derived) — clicking
                  ANY slice is equivalent to clicking the card (orders target the whole planet
                  per StarCraft_rules.pdf.txt "the order area of an eligible planet", not a
                  specific area), it just gives every visible area its own clickable affordance. */}
              <div className={`planet-sprite ${art.overview ? '' : 'planet-sprite--no-art'}`}>
                {art.overview && <img className="planet-sprite__img" src={art.overview} alt="" />}
                <svg className="planet-sprite__overlay" viewBox="0 0 100 100" aria-hidden="true">
                  {areas.map((area, slot) => {
                    if (areaIsSatellite(slot, planet.large)) return null;
                    const centerDeg = areaCenterAngle(slot, areas.length, planet.large);
                    const width = areaSliceWidth(areas.length, planet.large);
                    const d = pieSlicePath(50, 50, 47, centerDeg, width);
                    return (
                      <path
                        key={area.id}
                        d={d}
                        className={`planet-sprite__area planet-sprite__area--${area.yields} ${clickable ? 'planet-sprite__area--clickable' : ''} ${changedAreas.has(area.id) ? 'planet-sprite__area--changed' : ''}`}
                      >
                        <title>{areaTooltip(area, factions) + (planetActionPreview(planet.id, legal) ?? '')}</title>
                      </path>
                    );
                  })}
                </svg>
                {!art.overview && <span className="planet-sprite__placeholder-name">{planet.name}</span>}
                {areas.map((area, slot) => {
                  if (areaIsSatellite(slot, planet.large)) return null;
                  const centerDeg = areaCenterAngle(slot, areas.length, planet.large);
                  const { x, y } = pointOnCircle(50, 50, 30, centerDeg);
                  const workers = workersOn(factions, area.id);
                  return (
                    <div key={area.id} className="planet-sprite__label" style={{ left: `${x}%`, top: `${y}%` }}>
                      <span className="planet-sprite__label-yield">
                        {YIELD_ICON[area.yields]}{area.yields !== 'none' ? area.amount : ''}
                      </span>
                      {workers && (
                        <span className="planet-sprite__label-workers" title={`${workers.workers} of ${workers.capacity} worker(s) assigned here`}>
                          👷{workers.workers}/{workers.capacity}
                        </span>
                      )}
                      {area.base && (() => {
                        const baseArt = baseTokenArt(area.base);
                        return (
                          <span className="planet-sprite__label-base" title={`base: ${area.base}`}>
                            {baseArt ? <img src={baseArt} alt="" className="planet-sprite__base-img" /> : '🚩'}
                          </span>
                        );
                      })()}
                      {area.guard && (
                        <span className="planet-sprite__label-guard" style={{ background: FACTION_COLOR[area.guard] ?? '#888' }}
                          title={`Guard token (${area.guard}): at the start of a battle here the defender may discard it for +2 health in each skirmish`}>🛡️</span>
                      )}
                      {area.occupants.length > 0 && (
                        <span className="planet-sprite__label-occ" title={`${area.occupants.length} unit(s): ${area.occupants.map(o => o.unitType).join(', ')}`}>
                          <span className="unit-count-badge">{area.occupants.length}U</span>
                          {area.occupants.map((o, i) => <Occ key={i} occ={o} small />)}
                        </span>
                      )}
                    </div>
                  );
                })}
                {planet.large && areas[4] && (() => {
                  const area = areas[4]!;
                  const workers = workersOn(factions, area.id);
                  return (
                    <button
                      type="button"
                      className={`planet-sprite__satellite planet-sprite__area--${area.yields} ${clickable ? 'planet-sprite__area--clickable' : ''} ${changedAreas.has(area.id) ? 'planet-sprite__satellite--changed' : ''}`}
                      onClick={cardClick ? (e) => { e.stopPropagation(); cardClick(); } : undefined}
                      title={areaTooltip(area, factions) + (planetActionPreview(planet.id, legal) ?? '')}
                    >
                      <span className="planet-sprite__label-yield">
                        {YIELD_ICON[area.yields]}{area.amount}
                      </span>
                      {workers && (
                        <span className="planet-sprite__label-workers" title={`${workers.workers} of ${workers.capacity} worker(s) assigned here`}>
                          👷{workers.workers}/{workers.capacity}
                        </span>
                      )}
                      {area.base && (() => {
                        const baseArt = baseTokenArt(area.base);
                        return (
                          <span className="planet-sprite__label-base" title={`base: ${area.base}`}>
                            {baseArt ? <img src={baseArt} alt="" className="planet-sprite__base-img" /> : '🚩'}
                          </span>
                        );
                      })()}
                      {area.guard && (
                        <span className="planet-sprite__label-guard" style={{ background: FACTION_COLOR[area.guard] ?? '#888' }}
                          title={`Guard token (${area.guard}): at the start of a battle here the defender may discard it for +2 health in each skirmish`}>🛡️</span>
                      )}
                      {area.occupants.length > 0 && (
                        <span className="planet-sprite__label-occ" title={`${area.occupants.length} unit(s): ${area.occupants.map(o => o.unitType).join(', ')}`}>
                          <span className="unit-count-badge">{area.occupants.length}U</span>
                          {area.occupants.map((o, i) => <Occ key={i} occ={o} small />)}
                        </span>
                      )}
                    </button>
                  );
                })()}
                <button
                  type="button"
                  className="ghost tiny planet-sprite__info"
                  title="View planet conditions"
                  onClick={(e) => { e.stopPropagation(); setDetailPlanet(planet.id); }}
                >
                  🔍
                </button>
              </div>
              <div className="planet-sprite__banner">
                <span className="planet-sprite__name">
                  {planet.name}
                  {planet.large && <span className="badge">large</span>}
                </span>
                {clickable && (
                  <button type="button" className="ghost tiny planet-sprite__order-btn" onClick={(e) => { e.stopPropagation(); cardClick?.(); }}>
                    {isOpen ? '▲' : '☰'} {onSelectPlanet ? 'select' : 'orders'}
                  </button>
                )}
              </div>
              {planet.orderStack.length > 0 && (
                <div
                  className="order-stack-hint"
                  title={planet.orderStack.map((o, i) => `${i + 1}. ${o.faction} ${orderLabel(o, viewers.includes(o.faction))}`).join('\n')}
                >
                  {planet.orderStack.map((o, i) => <OrderToken key={i} order={o} faceUp={viewers.includes(o.faction)} />)}
                </div>
              )}
              {isOpen && onAct && actions.length > 0 && (
                <div className="planet-card__orders" onClick={(e) => e.stopPropagation()}>
                  {actions.map((a, i) => (
                    <button key={i} onClick={() => { onAct(a); setOpenPlanet(null); }}>
                      {a.star ? '✪ Star order' : `${a.special ? '★ ' : ''}${a.kind}`}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        </div>
      </div>
      {detailPlanet && <PlanetDetail planetId={detailPlanet} onClose={() => setDetailPlanet(null)} />}
    </div>
  );
}

