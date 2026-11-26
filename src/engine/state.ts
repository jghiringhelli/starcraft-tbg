// State helpers: pure clone, logging, rng draws. No rules here — see orders/combat/regroup.
import type { GameState, LogEntry } from './types';
import { randInt } from './rng';

export function clone<T>(x: T): T {
  return structuredClone(x);
}

export function log(s: GameState, entry: Omit<LogEntry, 'round' | 'phase'>): void {
  s.log.push({ round: s.round, phase: s.phase, ...entry });
}

// Draw an index in [0, n) advancing the carried rng state in-place on the state object.
export function draw(s: GameState, n: number): number {
  const r = randInt(s.rngState, n);
  s.rngState = r.state;
  return r.value;
}
