# Multiplayer (host/join) & local save/load

## 1. Multiplayer — host-authoritative, peer-to-peer (`src/net/`)

Architecture is a direct port of `games/meq`'s `src/net/*` pattern (same protocol shape,
same PeerJS transport), adapted from meq's hero/Sauron roles to this game's `FactionId` seats:

- **`identity.ts`** — a stable per-browser player id in `localStorage`, so a reconnecting client
  is recognized as the same person even though PeerJS gives every connection attempt a fresh
  random network peer-id.
- **`roles.ts`** — pure seat/`Roster` model. A seat (`FactionId`) is `human` (owned by a
  `playerId`), `ai`, or `open` (→ AI at runtime). `mayDispatch` gates every `NetAction`: the host
  may always act; a non-host may only submit a `placeOrder` for a seat they own, and never a
  shared flow action (`runExecution`/`runRegroup` are host-only — see below for why).
- **`host.ts`** — the pure, transport-free host reducer: `applyRemoteAction` (validate + apply),
  `claimSeat`/`dropPlayer` (roster mutation). Unit-tested directly in `scripts/run-all-tests.ts`
  §7 without any live network connection.
- **`session.ts`** — the PeerJS WebRTC transport (`useGameSession` hook): host holds the one true
  `GameState` and broadcasts it (+ the roster) to every client on every change; clients only ever
  send `NetAction`s and render whatever the host pushes back. Only WebRTC signalling metadata
  touches the public PeerJS broker — game state travels peer-to-peer only.

### Game flow online — every human makes their own decisions

1. **Host** clicks "Host online game": the PeerJS session (and the shareable code) exists at once.
   Friends join and wait while the host fills in the setup form (mode, factions, own seat, seed).
2. **Lobby** (`OnlineLobby`, after Start Game): the host broadcasts `{ netLobby }`. Every player
   claims a seat (`NetPanel`) and, in base+bw, picks their own Stage I Leadership card
   (`stage1Pick`, BW setup step 6). Unclaimed seats are AI. Host clicks "Begin galaxy setup".
3. **Setting Up the Galaxy**: the host broadcasts `{ netGalaxy }`; each browser renders
   `GalaxySetupScreen` for its own seat and sends `galaxy` actions (`GalaxyAction`: Emperor
   Arcturus I, place planet + base/area, z-axis route) that the host applies with
   `applyGalaxyAction` only if it is that seat's turn and the sender owns it. AI seats
   auto-resolve on the host.
4. **Setup placements, Planning, Execution, Regroup**: the host runs every interactive session
   for all connected-human seats. While paused, it broadcasts `{ ...working, netPending }`; the
   owning client shows the decision panel / combat window and answers with `answerChoice`
   (accepted only if seat + kind match the pending choice). Planning orders are `placeOrder`
   (rejected while a session is paused, so a session finishing can't overwrite them); a remote
   Defend order runs as a live session on the host. `runExecution`/`runRegroup` are host-only flow.
**One decision at a time, never on a stale view.** Every state the host broadcasts carries a
version (`netSeq`); every client decision (`placeOrder`, `answerChoice`, `galaxy`) echoes the
version it was taken on (`seq`). The host refuses any decision whose version isn't current (or that
is illegal / not that seat's turn), bumps the version and re-sends the current state. The client
locks its decision UI ("Sent — waiting for the host…") from the moment it sends until the next
state arrives. So a double click, or a click on a panel the host already moved past, can never
answer a different decision. Locally, the host/solo UI hides Planning controls, Run Execution/Run
Regroup while any session is paused (`busy`), and the Planning AI waits for it too.
5. **Leaving**: "Leave game" (or closing the tab — `pagehide` leaves cleanly) frees the seat; the
   AI takes it over from the next decision.

### `nextPlanningSeat` — turn-order derived purely from state

A key simplification made for multiplayer correctness: `src/engine/game.ts::nextPlanningSeat(s)`
computes "whose turn is it to place a planning order" **purely from `GameState`** (turn order,
first player, each seat's already-placed order count, elimination status) — there is no separate
turn-pointer/queue-index to keep synchronized between the host and every client. Every peer
computes the identical answer from the same broadcast state. Verified bit-for-bit equivalent to
the prior local-queue-walk implementation across 60 seeded games before replacing it (see session
history); this also simplified solo play's own code (no more `queue`/`queueIndex` React state).

### Known scope boundaries (disclosed, not hidden)

- **Split brain after migration**: if the old host only lost its network (tab still open) while a
  client took over, the old host keeps a stale copy of the game alone until it reloads. Its
  reloaded tab rejoins the new host as a client; nothing merges the stale copy.
- **Broker id hold**: after an abrupt host loss (no clean close) the PeerJS broker may keep the
  game code reserved for up to ~60 s; takeover attempts simply keep retrying until it frees.
- `SeatView === GameState` today (M0 scope, `src/ai/types.ts`) — there is no hidden per-seat
  information in this port yet, so there is no "redact what a given peer can see" concern the
  net layer needs to enforce beyond seat ownership.
- Team Play works over the network with zero extra plumbing: seats are seats regardless of team
  assignment, and each can independently be human or AI — see `docs/spec/team-play.md`.

### Drops, reconnection and AI takeover

- **Heartbeat** (`boardgame-kit/src/session.ts`): host and clients ping every 2 s; a peer silent
  for 9 s is dropped (host: its connection closes → `onLeave`; client: the host link is marked
  lost). A join attempt that does not reach the host within 12 s fails so it can be retried.
- **A drop keeps the seat reserved**: the roster entry stays with the player (shown as
  "disconnected — AI playing until they return"). Meanwhile the seat is played by its leader AI:
  `humanLive`/`isAiSeat` are live predicates consulted at every decision, and a decision already
  pending for that seat is answered with `AI_TAKEOVER` (the engine re-asks the AI hook within the
  same legal option set).
- **Client auto-reconnect**: the client shows a sticky "reconnecting… the AI plays your seat"
  banner, locks its decision UI and re-joins every 3 s with the same stable player id; the host
  gives the seat(s) back and resends the live state plus any pending decision.
- **Reload** rejoins automatically (game code + name kept in `sessionStorage` for the tab). A **new
  tab** joining with the same code is the same player (stable id in `localStorage`) and gets the
  seat back. **Leave game** / **kick** release the seat for good (the AI keeps it).
- **Host migration** (`src/net/journal.ts`, `boardgame-kit` `createHost({ code, playerId })`):
  when the host link is lost, each connected human client keeps retrying the join for
  `6 s + rank × 6 s` (rank = order of its id among the connected human ids, so exactly one tries
  first), then tries to **become the host under the same game code** — the broker id is the lock,
  only one peer can hold it. The new host restores the last state it received (lobby, galaxy setup
  or game), marks every other human disconnected (they rejoin it like any reconnect) and bumps the
  version. A paused session is not lost: the host broadcasts a **session journal** with every
  paused state (the op that started it, its start state, every live predicate result and AI hook
  result, every answer so far), so the new host replays it deterministically to the exact same
  pending decision. The old host's tab, on reload, rejoins as a client under its old id (`host`)
  and gets its seat back.

## 2. Local save/load (`src/ui/persistence.ts`)

Solo games only (an online game's source of truth is always the host's live state, re-synced to
reconnecting clients rather than persisted per-browser). `saveGame`/`loadSavedGame`/`clearSavedGame`
persist/restore `{ humanSeat, state }` to `localStorage` under a schema-versioned envelope,
mirroring `games/meq`'s `src/play/persistence.ts`. The landing screen offers "Resume saved game"
whenever an unfinished save is found on load; starting a new game (solo or hosted) clears it.

## 3. Verification

- `scripts/run-all-tests.ts` §7: roster claim/ownership, `mayDispatch` permission gating (owner vs.
  non-owner, host vs. non-host flow actions), `applyRemoteAction` (legal action applies, illegal
  action is a no-op), disconnect/drop roster transitions, and a full save→load→clear round-trip —
  all pure-function, no live PeerJS session required.
- `npx tsc --noEmit`, `npm test` (24/24), and `npm run build` all pass with the net layer wired in.
- `npm run test:multiplayer` (`scripts/test-multiplayer.mjs`, dev server on :5175): two isolated
  real Chromium contexts play over the real PeerJS relay, in both modes. Host = Raynor, client
  claims Tassadar in the lobby, picks its Stage I card (BW), places its own planets/base/z-axis,
  answers its own setup placements, places Planning orders, answers Execution decisions and combat
  from its own browser for 2 full rounds; asserts both screens show the same round/phase/board, no
  console errors, and that "Leave game" returns the seat to the AI.
- `npm run test:reconnect` (`scripts/test-reconnect.mjs`, dev server on :5175): host + client in
  real Chromium over the relay, both modes. Network cut simulated by pausing the client's JS
  (CDP `Debugger.pause`, so no heartbeats): the host marks the seat disconnected, the AI plays it
  for a full round and the host never waits on it; on resume the client shows the reconnect banner,
  reconnects on its own, is resynced and plays its own decisions again; a reload rejoins; a closed
  tab + new tab joining with the code gets the seat back.
- `npm run test:migration` (`scripts/test-migration.mjs`, dev server on :5175): host + client,
  both modes. Execution is paused on the client's decision; the host's tab reloads; the client
  takes over as host with the same decision still pending (journal replay), the old host rejoins
  as a client and gets its seat back, and a full round is played with the roles swapped.
  `npm test` also replays a journal (JSON round-trip, differently-seeded agent) to the same pause.
- `npm run test:fullgame` (`scripts/test-fullgame.mjs`, dev server on :5175): exhaustive QA that
  plays COMPLETE games (to a winner) using only UI clicks — every seat human-driven, no AI seats.
  Scenarios: local and online × {1v1 base, 1v1 base+bw, FFA 6 base, FFA 6 base+bw, teams 2v2 base,
  teams 3×2 base+bw} (online = one real browser context per seat over the PeerJS relay). Asserts
  each seat drafts its own planets/base/z-axis route (or Kerrigan's Glimpse the Future placed it,
  or it returned to the box for lack of slots), every client stays in sync with the host each
  round (round/phase/board digest), engine invariants hold on every state (dev hook
  `window.__sctbg`, read-only), no console errors, and the game ends with a legal winner.
  Filters: `SCENARIOS=online-1v1,local-ffa6`, `CONCURRENCY`, `HEADED=1`, `LOCAL_BUDGET_MS`,
  `ONLINE_BUDGET_MS`, `SHOT_DIR` (screenshots + per-scenario logs).