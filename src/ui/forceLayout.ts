// Spatial layout for the galaxy map: the physical game has NO fixed board — players lay real
// die-cut planet tiles out on the table by hand, snapping matching navigation-route edges
// together as they're drafted (StarCraft_rules.pdf.txt "Setting Up the Galaxy" §5-6: routes are
// loose tokens with no printed board graph to derive a canonical layout from — see
// src/data/planets.ts's disclosed-limitation comment). Since the connection graph is different
// every game (draft order + player choices), there IS no single "real" layout to hardcode; a
// force-directed simulation (nodes repel each other, route-edges pull their endpoints toward a
// fixed rest length) is the faithful digital analogue of "spread the connected tiles out on the
// table so every edge is visible" — not an approximation of some canonical picture, since no such
// picture exists for a drafted galaxy.
//
// Deterministic + cheap: seeded PRNG for the initial scatter (so the same galaxy always settles
// into the same layout, keeping screenshots/tests reproducible) and a fixed, small iteration
// count (galaxies never exceed ~18 planets, so this easily finishes in under a millisecond).

export interface LayoutPoint { x: number; y: number; }

/** Small deterministic PRNG (mulberry32) so layout is stable for a given planet id set. */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(ids: string[]): number {
  let h = 2166136261;
  for (const id of ids) for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/**
 * Computes a stable 2D layout (abstract units, roughly centered on the origin) for a set of
 * nodes connected by edges, via a simple spring/repulsion relaxation:
 *  - every pair of nodes repels (Coulomb-like, so unconnected planets never overlap or crowd),
 *  - every edge pulls its two endpoints toward `restLength` (so connected planets end up
 *    adjacent, with the route line between them a natural, uncluttered length).
 * Returns node id -> {x, y}. Pure function of (nodeIds, edges) — same inputs always produce the
 * same layout (see seededRandom above), so it's safe to recompute on every render / memoize on
 * just those two inputs.
 */
export function computeForceLayout(
  nodeIds: string[],
  edges: Array<[string, string]>,
  opts?: { restLength?: number; iterations?: number },
): Record<string, LayoutPoint> {
  const restLength = opts?.restLength ?? 1;
  const iterations = opts?.iterations ?? 300;
  const n = nodeIds.length;
  if (n === 0) return {};
  if (n === 1) return { [nodeIds[0]!]: { x: 0, y: 0 } };

  const rand = seededRandom(hashSeed(nodeIds));
  const pos = new Map<string, LayoutPoint>();
  // Seed on a circle (plus small jitter) rather than fully random — converges faster and more
  // symmetrically than a random scatter for the small, sparse graphs a galaxy ever produces.
  nodeIds.forEach((id, i) => {
    const angle = (2 * Math.PI * i) / n;
    const r = restLength * (1 + n / 6);
    pos.set(id, {
      x: r * Math.cos(angle) + (rand() - 0.5) * 0.2,
      y: r * Math.sin(angle) + (rand() - 0.5) * 0.2,
    });
  });

  const idx = new Map(nodeIds.map((id, i) => [id, i]));
  const edgeIdx = edges
    .filter(([a, b]) => idx.has(a) && idx.has(b) && a !== b)
    .map(([a, b]) => [idx.get(a)!, idx.get(b)!] as [number, number]);

  const repelStrength = restLength * restLength * 0.9;
  const springStrength = 0.12;
  const damping = 0.85;
  const vel = nodeIds.map(() => ({ x: 0, y: 0 }));
  const arr = nodeIds.map((id) => pos.get(id)!);

  for (let iter = 0; iter < iterations; iter++) {
    const force = arr.map(() => ({ x: 0, y: 0 }));
    // Repulsion between every pair (n <= 18, so O(n^2) per iteration is trivial).
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = arr[i]!.x - arr[j]!.x;
        let dy = arr[i]!.y - arr[j]!.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1e-6) { dx = 0.01; dy = 0.01; d2 = 0.0002; }
        const f = repelStrength / d2;
        const d = Math.sqrt(d2);
        const fx = (dx / d) * f; const fy = (dy / d) * f;
        force[i]!.x += fx; force[i]!.y += fy;
        force[j]!.x -= fx; force[j]!.y -= fy;
      }
    }
    // Spring attraction along every drafted route (pulls connected planets to `restLength`).
    for (const [i, j] of edgeIdx) {
      const dx = arr[j]!.x - arr[i]!.x;
      const dy = arr[j]!.y - arr[i]!.y;
      const d = Math.max(0.01, Math.sqrt(dx * dx + dy * dy));
      const stretch = d - restLength;
      const f = springStrength * stretch;
      const fx = (dx / d) * f; const fy = (dy / d) * f;
      force[i]!.x += fx; force[i]!.y += fy;
      force[j]!.x -= fx; force[j]!.y -= fy;
    }
    for (let i = 0; i < n; i++) {
      vel[i]!.x = (vel[i]!.x + force[i]!.x) * damping;
      vel[i]!.y = (vel[i]!.y + force[i]!.y) * damping;
      arr[i]!.x += vel[i]!.x * 0.05;
      arr[i]!.y += vel[i]!.y * 0.05;
    }
  }

  // Re-center on the centroid so the caller can scale/translate to any container size uniformly.
  const cx = arr.reduce((s, p) => s + p.x, 0) / n;
  const cy = arr.reduce((s, p) => s + p.y, 0) / n;
  const out: Record<string, LayoutPoint> = {};
  nodeIds.forEach((id, i) => { out[id] = { x: arr[i]!.x - cx, y: arr[i]!.y - cy }; });
  return out;
}
