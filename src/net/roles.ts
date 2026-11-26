// Seat / controller model for multiplayer, specialized from the shared
// boardgame-kit roles module (see boardgame-kit/README.md) to this game's
// seat type (a FactionId — there is no separate hero/Sauron split like
// games/meq, every seat plays the same kind of turn) and action shape.
import type { FactionId, GameState, Mode, HouseRuleId } from '../engine/types';
import type { GalaxySetupState, GalaxyAction } from '../engine/galaxySetup';
import type { PlanningAction } from '../engine/game';
import {
  emptyRoster as emptyRosterShared, mayDispatch as mayDispatchShared,
  seatsOf as seatsOfShared, aiSeats as aiSeatsShared, assignSeat as assignSeatShared,
  releasePlayer as releasePlayerShared, markDisconnected as markDisconnectedShared,
  markReconnected as markReconnectedShared,
  type Roster as RosterShared, type Controller, type ActionRole,
} from 'boardgame-kit/roles';

export type SeatId = FactionId;
export type { Controller };
export type Roster = RosterShared<SeatId>;

/** Every seat currently in play. */
export function allSeats(state: { turnOrder: FactionId[] }): SeatId[] {
  return state.turnOrder;
}

/** A fresh roster with every seat open (→ AI until claimed). */
export function emptyRoster(state: { turnOrder: FactionId[] }): Roster {
  return emptyRosterShared(allSeats(state));
}

/**
 * Online pre-game lobby (host-side, after "Start Game"): the seats are fixed but the galaxy
 * setup has not begun, so remote players can claim their seat and choose their own Stage I
 * Leadership card (BW setup step 6) before any setup decision is made.
 */
export interface NetLobby {
  mode: Mode; seats: FactionId[]; seed: number; teams?: FactionId[][]; houseRules?: HouseRuleId[];
  stage1: Partial<Record<FactionId, string>>;
}

/** What the host broadcasts: the lobby, the galaxy setup in progress, or the game itself. */
export type NetState = (GameState | { netLobby: NetLobby } | { netGalaxy: GalaxySetupState }) & {
  /** Host's state version. Client decisions echo it back (`seq`); the host rejects any decision
   *  taken on an older view, so a stale or double click can never answer a different decision. */
  netSeq?: number;
};

/**
 * The network action envelope. `placeOrder` is a per-seat decision (only that
 * seat's controller may submit it); `runExecution`/`runRegroup` are shared
 * game-flow (host-only). Execution/Regroup decisions for a remote human's seat are
 * answered with `answerChoice` while the host's interactive session waits on it,
 * so advancing past Planning is host-only, exactly like games/meq
 * reserves phase `advance` to the host.
 */
export type NetAction =
  | { t: 'placeOrder'; seat: FactionId; action: PlanningAction; seq?: number }
  | { t: 'runExecution' }
  | { t: 'runRegroup' }
  // Answer to the host's live Execution/Regroup PendingChoice for one of this player's seats.
  // The host only accepts it if that seat's choice (same `kind`) is the one currently pending.
  | { t: 'answerChoice'; seat: FactionId; kind: string; answer: unknown; seq?: number }
  // Lobby: this seat's Stage I Leadership card pick (base+bw).
  | { t: 'stage1Pick'; seat: FactionId; cardId: string }
  // Galaxy setup: this seat's own placement decision (host applies it if it's that seat's turn).
  | { t: 'galaxy'; seat: FactionId; act: GalaxyAction; seq?: number };

export function actionRole(action: NetAction): ActionRole<SeatId> {
  switch (action.t) {
    case 'placeOrder': return action.seat;
    case 'answerChoice':
    case 'stage1Pick':
    case 'galaxy': return action.seat;
    case 'runExecution':
    case 'runRegroup': return 'flow';
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

/** May this player perform this action? The host may do anything (it is the
 *  referee); otherwise the player must own the seat the action belongs to. */
export function mayDispatch(
  roster: Roster, playerId: string, isHost: boolean, action: NetAction,
): boolean {
  return mayDispatchShared(roster, playerId, isHost, actionRole(action));
}

/** Seats a given player controls right now. */
export function seatsOf(roster: Roster, playerId: string): SeatId[] {
  return seatsOfShared(roster, playerId);
}

/** Seats that no human holds → the AI must run them. */
export function aiSeats(roster: Roster): SeatId[] {
  return aiSeatsShared(roster);
}

/** Assign a seat to a controller, returning a new roster (immutable). */
export function assignSeat(roster: Roster, seat: SeatId, controller: Controller): Roster {
  return assignSeatShared(roster, seat, controller);
}

/** Release every seat a departing/kicked player held (they revert to open →
 *  AI). Use markDisconnected for a network drop that should still give the
 *  same player (by persistent id) a chance to seamlessly resume. */
export function releasePlayer(roster: Roster, playerId: string): Roster {
  return releasePlayerShared(roster, playerId);
}

/** A player's connection dropped: keep their seat(s) reserved (nobody else can
 *  claim them, no immediate AI takeover) but flag them as offline so the UI
 *  can show it. Pair with a host-side grace-period timer that calls
 *  releasePlayer if they never come back. */
export function markDisconnected(roster: Roster, playerId: string): Roster {
  return markDisconnectedShared(roster, playerId);
}

/** The same persistent playerId reconnected before the grace period elapsed —
 *  seamlessly restore their seat(s) to connected, no re-claim needed. */
export function markReconnected(roster: Roster, playerId: string): Roster {
  return markReconnectedShared(roster, playerId);
}
