// Host migration support: a replayable journal of the host's live interactive session.
//
// The engine is deterministic given its inputs, but a paused session (a generator) cannot be sent
// over the wire. So the host journals every input the session consumed — whether each seat was
// human or AI at each decision point, every AI hook result (agents carry their own tie-break RNG
// and memory, so they are recorded rather than re-run) and every answer to a pending decision —
// and broadcasts it with the state. A client that takes over as host replays the journal from the
// same starting state and lands on the very same pending decision, with nothing re-decided.
import type { FactionId, GameState } from '../engine/types';
import { beginExecution, beginRegroup, beginLeadershipSetup, beginPlaceOrder, resumeExecution } from '../engine/index';
import type { PlanningAction, ExecutionSession } from '../engine/index';
import type { Agent } from '../ai/types';
import { agentDecisions } from '../ai/decisions';

export type JournalOp =
  | { kind: 'execution' }
  | { kind: 'regroup' }
  | { kind: 'setup' }
  | { kind: 'placeOrder'; seat: FactionId; action: PlanningAction };

/** One trace entry: a human/AI predicate result, or an AI hook result (boxed: may be undefined). */
type TraceItem = boolean | { h: unknown };

export interface SessionJournal {
  op: JournalOp;
  start: GameState;
  trace: TraceItem[];
  /** Answers given to the session's pending decisions, in order (boxed: may be undefined). */
  answers: { a: unknown }[];
}

export function newJournal(op: JournalOp, start: GameState): SessionJournal {
  return { op, start, trace: [], answers: [] };
}

/**
 * Inputs for one session run: on a fresh journal everything is live and recorded; on a received
 * journal the recorded entries are consumed first (replay), then it continues live.
 */
export function journalInputs(j: SessionJournal) {
  let i = 0;
  const step = <T>(live: () => T, box: (v: T) => TraceItem, unbox: (t: TraceItem) => T): T => {
    if (i < j.trace.length) return unbox(j.trace[i++]!);
    const v = live();
    j.trace.push(box(v));
    i++;
    return v;
  };
  const pred = (live: (seat: FactionId) => boolean) => (seat: FactionId): boolean =>
    step(() => live(seat), (v) => v, (t) => t === true);
  const hook = <A extends unknown[], R>(fn: (...a: A) => R) => (...a: A): R =>
    step(() => fn(...a), (v) => ({ h: v }), (t) => (t as { h: R }).h);
  // The same agent, with every Execution/Regroup hook journaled (Planning is not part of a session).
  const agent = (a: Agent): Agent => {
    const w: Agent = { ...a };
    const keys = ['chooseOption', 'chooseMobilizeTarget', 'chooseMobilizeMove', 'chooseCombatCard', 'chooseSkirmishPairing',
      'chooseSupportAssignment', 'chooseBuildUnit', 'chooseRetreatTarget'] as const;
    for (const k of keys) {
      const f = a[k] as ((...x: unknown[]) => unknown) | undefined;
      if (f) (w as unknown as Record<string, unknown>)[k] = hook((...x: unknown[]) => f.apply(a, x));
    }
    return w;
  };
  return { pred, agent };
}

export interface SessionDeps {
  agentFor: (seat: FactionId) => Agent;
  /** Is this seat played by the AI right now (Execution hooks)? */
  isAi: (seat: FactionId) => boolean;
  /** Is this seat decided by a human right now (interactive pauses)? */
  isHuman: (seat: FactionId) => boolean;
}

/** Start (fresh journal) or re-run (received journal) the session a journal describes. */
export function sessionFromJournal(j: SessionJournal, deps: SessionDeps): ExecutionSession {
  const inp = journalInputs(j);
  const wrapped = new Map<FactionId, Agent>();
  const agentJ = (seat: FactionId): Agent => {
    let a = wrapped.get(seat);
    if (!a) { a = inp.agent(deps.agentFor(seat)); wrapped.set(seat, a); }
    return a;
  };
  const s = j.start; const op = j.op;
  switch (op.kind) {
    case 'execution': return beginExecution(s, agentDecisions(agentJ, s.turnOrder, s, inp.pred(deps.isAi)), inp.pred(deps.isHuman));
    case 'regroup': return beginRegroup(s, undefined, inp.pred(deps.isHuman));
    case 'setup': return beginLeadershipSetup(s, undefined, inp.pred(deps.isHuman));
    case 'placeOrder': return beginPlaceOrder(s, op.seat, op.action, undefined, [op.seat]);
  }
}

/** Rebuild a session from a received journal: same start, same inputs, same answers. Returns the
 *  session and the (copied) journal that keeps recording from there on. */
export function replayJournal(j: SessionJournal, deps: SessionDeps): { session: ExecutionSession; journal: SessionJournal } {
  const journal: SessionJournal = { op: j.op, start: j.start, trace: [...j.trace], answers: [] };
  let session = sessionFromJournal(journal, deps);
  for (const { a } of j.answers) {
    if (session.done) break;
    journal.answers.push({ a });
    session = resumeExecution(session, a);
  }
  return { session, journal };
}
