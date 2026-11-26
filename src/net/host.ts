// Pure host-authoritative reducer helpers, specialized from the shared
// boardgame-kit host module (see boardgame-kit/README.md) to this game's
// state/action/seat types and reducer.
import type { GameState } from '../engine/types';
import { placeOrder, runExecution, runRegroup } from '../engine/game';
import {
  applyRemoteAction as applyRemoteActionShared,
  claimSeat as claimSeatShared,
  dropPlayer as dropPlayerShared,
} from 'boardgame-kit/host';
import { actionRole, allSeats, type Roster, type SeatId, type NetAction } from './roles';

/**
 * Apply a NetAction a client submitted. Returns the unchanged state if the
 * player does not own the seat the action belongs to (or, for shared flow
 * actions, if they are not the host — caller passes `isHost` accordingly).
 */
export function applyRemoteAction(
  game: GameState, roster: Roster | null, playerId: string, isHost: boolean, action: NetAction,
): GameState {
  return applyRemoteActionShared(game, roster, playerId, isHost, action, actionRole, (state, a) => {
    switch (a.t) {
      case 'placeOrder': return placeOrder(state, a.seat, a.action);
      case 'runExecution': return runExecution(state);
      case 'runRegroup': return runRegroup(state);
      // Answers drive the host's live ExecutionSession (App.tsx), never this pure reducer.
      case 'answerChoice':
      case 'stage1Pick':
      case 'galaxy': return state;
      default: {
        const _exhaustive: never = a;
        return _exhaustive;
      }
    }
  });
}

/** Claim or release a seat, returning the next roster (immutable). */
export function claimSeat(
  roster: Roster | null, game: { turnOrder: SeatId[] }, playerId: string, name: string, seat: SeatId, release: boolean,
): Roster {
  return claimSeatShared(roster, allSeats(game), playerId, name, seat, release);
}

/** Free every seat a departing/kicked player held (they revert to open → AI). */
export function dropPlayer(roster: Roster | null, playerId: string): Roster | null {
  return dropPlayerShared(roster, playerId);
}
