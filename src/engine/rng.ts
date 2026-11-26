// Single seedable PRNG. All engine randomness flows through here so full games are
// bit-reproducible from (seed, mode, agents). See SPEC.md §4.
// Mulberry32 — small, fast, deterministic. rngState is carried inside GameState.

export function nextRandom(state: number): { value: number; state: number } {
  let t = (state + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, state: t >>> 0 };
}

export function randInt(state: number, maxExclusive: number): { value: number; state: number } {
  const r = nextRandom(state);
  return { value: Math.floor(r.value * maxExclusive), state: r.state };
}

// Fisher–Yates using the carried rng state; returns a new array + advanced state.
export function shuffle<T>(items: readonly T[], state: number): { items: T[]; state: number } {
  const out = items.slice();
  let s = state;
  for (let i = out.length - 1; i > 0; i--) {
    const r = randInt(s, i + 1);
    s = r.state;
    const j = r.value;
    const tmp = out[i]!; out[i] = out[j]!; out[j] = tmp;
  }
  return { items: out, state: s };
}
