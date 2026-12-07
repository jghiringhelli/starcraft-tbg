import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FactionId, GameState, Mode, HouseRuleId } from '../engine/types';
import { LEADERSHIP_CARDS_BY_FACTION_STAGE, newGame, legalPlanningActions, placeOrder, beginPlaceOrder, nextPlanningSeat, beginRegroup, beginExecution, resumeExecution, beginLeadershipSetup, AI_TAKEOVER } from '../engine/index';
import type { PlanningAction, ExecutionSession, PendingChoice } from '../engine/index';

/** Broadcast view while the host's session waits on a decision (see the broadcast effect). */
type NetGameState = GameState & { netPending?: PendingChoice; netJournal?: SessionJournal };
import { makeLeaderAgent } from '../ai/leader';
import { agentDecisions } from '../ai/decisions';
import type { Agent } from '../ai/types';
import SetupScreen from './SetupScreen';
import GalaxySetupScreen from './GalaxySetupScreen';
import type { GalaxySetupState, GalaxyAction } from '../engine/galaxySetup';
import { beginGalaxySetup, currentGalaxyActor, autoResolveGalaxyStep, finalizeGalaxySetup, applyGalaxyAction } from '../engine/galaxySetup';
import BoardPanel, { FACTION_COLOR, ORDER_ICON } from './BoardPanel';
import BugReportButton from './BugReport';
import { PlayerDashboard, PublicFactionPanel } from './PlayerDashboard';
import ResearchBrowser from './ResearchBrowser';
import LogPanel from './LogPanel';
import PlanningControls from './PlanningControls';
import DecisionDialog, { decisionKey } from './DecisionDialog';
import { makeFmt } from './labels';
import CombatWindow, { isCombatChoice } from './CombatWindow';
import Collapsible from './Collapsible';
import StandingBar from './StandingBar';
import GameOverPanel, { EliminationNotices } from './GameOverPanel';
import StrengthComparison from './StrengthComparison';
import ColorBlindToggle, { useColorBlindMode } from './ColorBlindToggle';
import ReferenceLinks from './ReferenceLinks';
import { normalThreshold, CATALOG } from '../engine/index';
import { useGameSession } from '../net/session';
import {
  emptyRoster, seatsOf, markDisconnected, markReconnected, type NetAction, type NetLobby, type NetState, type Roster, type SeatId,
} from '../net/roles';
import { applyRemoteAction, claimSeat as hostClaimSeat, dropPlayer } from '../net/host';
import { newJournal, sessionFromJournal, replayJournal, type JournalOp, type SessionDeps, type SessionJournal } from '../net/journal';
import { JoinScreen, NetPanel, HostCodeBanner, OnlineLobby } from './NetPanel';
import GameMenu from './GameMenu';
import GalaxyBackgroundPicker from './GalaxyBackgroundPicker';
import { loadSavedGame, saveGame, clearSavedGame, type SavedGame } from './persistence';
import { restorePersistedArt } from '../assets/artRestore';
import { checkInvariants } from '../engine/invariants';

const DEV = !!(import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV;

type Landing = 'menu' | 'setup-solo' | 'setup-host' | 'join';

// The action toolbar sticks right below the (also sticky) planning-order tracker, whose height
// depends on how many seats wrap onto extra lines.
let turnTrackerObserver: ResizeObserver | undefined;
function trackTurnTrackerHeight(el: HTMLDivElement | null) {
  turnTrackerObserver?.disconnect();
  const root = document.documentElement;
  if (!el) { root.style.removeProperty('--turn-tracker-h'); return; }
  turnTrackerObserver = new ResizeObserver(() => root.style.setProperty('--turn-tracker-h', `${el.offsetHeight}px`));
  turnTrackerObserver.observe(el);
}

export default function App() {
  const [landing, setLanding] = useState<Landing>('menu');
  const [game, setGame] = useState<GameState | null>(null);
  const [reviewBattle, setReviewBattle] = useState(false);
  // Restore remembered VASSAL art on every app start (not only on the setup screen), then
  // re-render so resumed games show card/unit art immediately.
  const [, setArtVersion] = useState(0);
  useEffect(() => {
    restorePersistedArt().then((n) => { if (n > 0) setArtVersion((v) => v + 1); });
  }, []);
  const [humanSeat, setHumanSeat] = useState<FactionId | null>(null); // solo-play only
  const [resumable, setResumable] = useState<SavedGame | null>(null);
  // Interactive "Setting Up the Galaxy" (StarCraft_rules.pdf.txt p.8-9): SetupScreen hands off
  // here instead of straight to newGame(); once `galaxy.phase === 'done'`, an effect below calls
  // finalizeGalaxySetup and only THEN sets `game`. `pendingHuman` mirrors the `human` seat chosen
  // in SetupScreen for the duration of galaxy setup (before `humanSeat` state exists).
  const [galaxy, setGalaxy] = useState<GalaxySetupState | null>(null);
  const [pendingHuman, setPendingHuman] = useState<FactionId | null>(null);
  // Online only: the pre-game lobby (seat claims + Stage I picks) between Start Game and the galaxy setup.
  const [lobby, setLobby] = useState<NetLobby | null>(null);
  const lobbyRef = useRef<NetLobby | null>(null);
  lobbyRef.current = lobby;
  const galaxyRef = useRef<GalaxySetupState | null>(null);
  galaxyRef.current = galaxy;
  // Human's Stage I Leadership card pick from SetupScreen (base+bw only), threaded into
  // finalizeGalaxySetup below via a LeadershipDecisions hook; undefined means "use the default".
  const [pendingStage1Card, setPendingStage1Card] = useState<string | undefined>(undefined);
  // Interactive Execution phase (see src/engine/game.ts beginExecution/resumeExecution doc
  // comment): when set, an Execution generator is mid-flight and paused on `execSession.
  // pendingChoice`, awaiting the local human's answer via ExecutionDecisionPanel. `game` stays
  // whatever it was before "Run Execution" was clicked until the session finishes, matching the
  // same "don't touch `game` until the interactive step completes" pattern already used for
  // galaxy setup (`galaxy`/`finalizeGalaxySetup` above) — so autosave/broadcast are unaffected.
  const [execSession, setExecSession] = useState<ExecutionSession | null>(null);
  const execSessionRef = useRef<ExecutionSession | null>(null);
  const answerRef = useRef<(answer: unknown) => void>(() => {});
  // The live session's replay journal (host migration — see net/journal.ts).
  const journalRef = useRef<SessionJournal | null>(null);

  // Per-section open/closed override for the top HUD + side rail (Collapsible):
  // undefined falls back to `true` (expanded by default) so first-time players
  // see everything; each chip stays individually clickable to hide just one
  // thing without losing the rest.
  const [panelOpen, setPanelOpen] = useState<Record<string, boolean>>({});
  const isPanelOpen = (key: string) => panelOpen[key] ?? true;
  const togglePanel = (key: string) => setPanelOpen((m) => ({ ...m, [key]: !isPanelOpen(key) }));

  // Left rail width: hidden / normal (one column) / wide (the 2x2 player dashboard matrix).
  const [railSize, setRailSize] = useState<'min' | 'normal' | 'wide'>(() => {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem('sctbg-rail') : null;
    return v === 'min' || v === 'normal' || v === 'wide' ? v : 'wide';
  });
  useEffect(() => { try { localStorage.setItem('sctbg-rail', railSize); } catch { /* private mode */ } }, [railSize]);

  // Colorblind-friendly palette toggle
  const [colorblindMode, setColorblindMode] = useColorBlindMode();

  // "Select an action, then click a target planet" order-placement flow (alternative to the
  // planet-first matrix in PlanningControls): arming a toolbar button here highlights every
  // planet on the board with a matching legal action; clicking one places that order directly.
  const [pendingActionKind, setPendingActionKind] = useState<{ kind: PlanningAction['kind']; special: boolean; star?: boolean } | null>(null);


  // ---- Multiplayer session (host-authoritative, off by default). ----
  // Mirrors games/meq's src/net architecture: the host holds the one true
  // GameState and applies every action (its own + remote); clients only ever
  // send NetActions and render whatever state the host pushes back. A dropped
  // connection keeps the player's seat(s) reserved while the AI plays them; the same
  // player (stable id) reconnecting takes them back. Execution/Regroup run
  // as a live session on the host; whenever it pauses on a decision for a seat held
  // by a remote human, the host broadcasts it as `netPending` and that client answers
  // from its own panel (`answerChoice`). Known gap: starting placements resolve before
  // remote players can claim seats, so remote seats take the default placement.
  const [roster, setRoster] = useState<Roster | null>(null);
  const rosterRef = useRef<Roster | null>(null);
  rosterRef.current = roster;
  const gameRef = useRef<GameState | null>(null);
  gameRef.current = game;
  // One leader agent per AI seat for the whole game (spec/ai.md): the same agent the headless
  // simulations use, for Planning and for the Execution decisions it covers.
  const agentsRef = useRef(new Map<FactionId, Agent>());
  const agentFor = (seat: FactionId): Agent => {
    let a = agentsRef.current.get(seat);
    if (!a) { a = makeLeaderAgent(gameRef.current?.rngState ?? 1)(seat); agentsRef.current.set(seat, a); }
    return a;
  };
  // Client: the game it joined, to reconnect automatically after a drop or a reload.
  const rejoinRef = useRef<Rejoin | null>(readRejoin());
  // Client: the last state the host sent (host migration rebuilds the game from it), and a guard
  // so join and takeover attempts never overlap.
  const lastNetStateRef = useRef<NetState | null>(null);
  const netBusyRef = useRef(false);
  const [reconnecting, setReconnecting] = useState(false);
  // Client leaving on purpose: host messages still in flight must not re-open the game.
  const leavingRef = useRef(false);
  const [pendingHost, setPendingHost] = useState(false);
  // State versioning (see NetState.netSeq). Host: bumped on every state change it broadcasts and on
  // every remote decision it accepts or rejects. Client: the last version received, and the version
  // its last decision was sent against — while they match, its decision UI stays locked.
  const netSeqRef = useRef(0);
  const [seenSeq, setSeenSeq] = useState(0);
  const seenSeqRef = useRef(0);
  const [sentSeq, setSentSeq] = useState<number | null>(null);

  // Before the game exists, the host broadcasts the lobby or the galaxy setup in progress.
  const currentWire = (): NetState | null => {
    if (gameRef.current) return null;
    if (lobbyRef.current) return { netLobby: lobbyRef.current };
    if (galaxyRef.current) return { netGalaxy: galaxyRef.current };
    return null;
  };
  // Host: the current wire view (lobby / galaxy / game, or the paused session's working state plus
  // its pending decision), stamped with the current version.
  function broadcastNow() {
    if (net.role !== 'host') return;
    const netSeq = netSeqRef.current;
    const wire = currentWire();
    if (wire) { net.broadcastState({ ...wire, netSeq }); return; }
    const g = gameRef.current; const sess = execSessionRef.current;
    if (sess && !sess.done) net.broadcastState({ ...sess.working, netPending: sess.pendingChoice, netJournal: journalRef.current ?? undefined, netSeq } as NetGameState);
    else if (g) net.broadcastState({ ...g, netSeq });
  }
  // Host: a remote decision was refused — bump the version and resend the current state so the
  // sender's locked UI reopens on what is really pending now.
  function resync() { netSeqRef.current++; broadcastNow(); }
  const net = useGameSession({
    onState: (s) => {
      if (leavingRef.current) return;
      lastNetStateRef.current = s;
      seenSeqRef.current = s.netSeq ?? 0; setSeenSeq(s.netSeq ?? 0);
      if ('netLobby' in s) { setLobby(s.netLobby); setGalaxy(null); setGame(null); }
      else if ('netGalaxy' in s) { setGalaxy(s.netGalaxy); setLobby(null); setGame(null); }
      else { setGame(s); setLobby(null); setGalaxy(null); }
    },
    onRoster: (r) => { if (!leavingRef.current) setRoster(r); },
    onRemoteAction: (playerId, action) => {
      // A decision taken on a view older than the host's current state is refused; the client
      // gets the current state again and decides on what it actually sees.
      if ((action.t === 'answerChoice' || action.t === 'placeOrder' || action.t === 'galaxy') && action.seq !== netSeqRef.current) {
        resync(); return;
      }
      if (action.t === 'answerChoice') {
        // A remote human answering the host's live Execution/Regroup decision for their seat.
        const sess = execSessionRef.current; const r = rosterRef.current;
        const pend = sess?.pendingChoice;
        if (pend && pend.seat === action.seat && pend.kind === action.kind && r && seatsOf(r, playerId).includes(action.seat)) {
          netSeqRef.current++;
          answerRef.current(action.answer);
        } else resync();
        return;
      }
      if (action.t === 'stage1Pick') {
        const l = lobbyRef.current; const r = rosterRef.current;
        const valid = (LEADERSHIP_CARDS_BY_FACTION_STAGE.get(`${action.seat}:1`) ?? []).some((c) => c.id === action.cardId);
        if (l && r && valid && seatsOf(r, playerId).includes(action.seat)) setLobby({ ...l, stage1: { ...l.stage1, [action.seat]: action.cardId } });
        return;
      }
      if (action.t === 'galaxy') {
        const g = galaxyRef.current; const r = rosterRef.current;
        if (!g || !r || currentGalaxyActor(g) !== action.seat || !seatsOf(r, playerId).includes(action.seat)) { resync(); return; }
        try { netSeqRef.current++; setGalaxy(applyGalaxyAction(g, action.seat, action.act)); } catch { resync(); }
        return;
      }
      // A remote human's BW Defend order asks for its area / pre-moves: run it as a live session
      // on the host (answered through 'answerChoice' like any Execution decision).
      if (action.t === 'placeOrder' && action.action.kind === 'defend') {
        const g = gameRef.current; const r = rosterRef.current;
        if (g && r && !execSessionRef.current && seatsOf(r, playerId).includes(action.seat) && nextPlanningSeat(g) === action.seat) {
          netSeqRef.current++;
          const sess = openSession({ kind: 'placeOrder', seat: action.seat, action: action.action }, g);
          if (sess.done) setGame(sess.state!); else setExecSession(sess);
        } else resync();
        return;
      }
      // Orders can't be placed while a live session (setup placements, a Defend order…) is paused
      // on a decision: the session's working state would overwrite them when it finishes.
      if (action.t === 'placeOrder' && execSessionRef.current) { resync(); return; }
      const g = gameRef.current;
      const next = g ? applyRemoteAction(g, rosterRef.current, playerId, false, action) : g;
      if (!next || next === g) { resync(); return; }
      netSeqRef.current++;
      gameRef.current = next;
      setGame(next);
    },
    onJoin: (playerId) => {
      // A returning player (same stable id) takes their reserved seat(s) back from the AI.
      const r0 = rosterRef.current;
      const r = r0 ? markReconnected(r0, playerId) : r0;
      if (r && r !== r0) { rosterRef.current = r; setRoster(r); }
      // Bring the newcomer up to date immediately, with a new version so a decision UI it left
      // locked before the drop reopens on what is pending now.
      resync();
      if (r) net.broadcastRoster(r);
    },
    onClaim: (playerId, name, seat, release) => {
      setRoster((r) => {
        const g = gameRef.current ?? galaxyRef.current ?? (lobbyRef.current && { turnOrder: lobbyRef.current.seats });
        if (!g) return r;
        return hostClaimSeat(r, g, playerId, name, seat, release);
      });
      // A released lobby seat goes back to the AI's default Stage I card.
      if (release) setLobby((l) => (l ? { ...l, stage1: { ...l.stage1, [seat]: undefined } } : l));
    },
    // A dropped connection keeps the seat(s) reserved for the same player; meanwhile the AI plays
    // them (isAiSeat: a disconnected human counts as AI), including any decision already pending.
    onLeave: (playerId) => {
      setRoster((r) => (r ? markDisconnected(r, playerId) : r));
    },
    onKicked: () => { rejoinRef.current = null; writeRejoin(null); window.alert('The host removed you from the game.'); setGame(null); },
  });

  // Host: push authoritative state / roster to clients whenever they change. While an
  // interactive Execution/Regroup session is paused, clients get the live working state plus the
  // pending decision (`netPending`), so the seat's remote owner can answer it (answerChoice).
  // Layout effect: the version bump happens synchronously with the commit, before any further
  // network message is handled.
  useLayoutEffect(() => {
    if (net.role !== 'host') return;
    netSeqRef.current++;
    broadcastNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, execSession, lobby, galaxy]);
  useEffect(() => {
    if (net.role === 'host' && roster) net.broadcastRoster(roster);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roster]);

  // Client: send one decision stamped with the version it was taken on, and lock the decision UI
  // until the host's next state arrives (no double answers, no answering a decision not yet seen).
  const sendDecision = (a: Extract<NetAction, { t: 'answerChoice' | 'placeOrder' | 'galaxy' }>) => {
    if (sentSeq === seenSeqRef.current) return;
    setSentSeq(seenSeqRef.current);
    net.sendAction({ ...a, seq: seenSeqRef.current });
  };
  const awaitingHost = net.role === 'client' && (sentSeq === seenSeq || !net.connected);
  const reconnectBanner = reconnecting
    ? <p className="net-reconnecting" role="status">Connection to the host lost — reconnecting… The AI plays your seat until you are back.</p>
    : null;

  // Look for an autosaved in-progress solo game on first load.
  useEffect(() => { setResumable(loadSavedGame()); }, []);

  const start = useCallback((
    mode: Mode, seats: FactionId[], human: FactionId, seed: number, teams?: FactionId[][],
    houseRules?: HouseRuleId[], stage1LeadershipCardId?: string,
  ) => {
    clearSavedGame();
    agentsRef.current.clear();
    setPendingHuman(human);
    setPendingStage1Card(stage1LeadershipCardId);
    if (pendingHost) {
      // Online: open the lobby so remote players claim seats and make their own Stage I pick
      // before any setup decision is taken.
      setPendingHost(false);
      setRoster(hostClaimSeat(emptyRoster({ turnOrder: seats }), { turnOrder: seats }, 'host', 'Host', human, false));
      setLobby({ mode, seats, seed, teams, houseRules, stage1: stage1LeadershipCardId ? { [human]: stage1LeadershipCardId } : {} });
      return;
    }
    // BW setup step 6: the human's Stage I Leadership card is chosen before the galaxy setup.
    setGalaxy(beginGalaxySetup(mode, seats, seed, teams, houseRules, stage1LeadershipCardId ? { [human]: stage1LeadershipCardId } : undefined));
  }, [pendingHost]);

  // Host: leave the lobby and begin Setting Up the Galaxy with the seats' Stage I picks.
  const beginOnlineGalaxy = useCallback(() => {
    if (!lobby) return;
    const picks = Object.fromEntries(Object.entries(lobby.stage1).filter(([, v]) => !!v)) as Partial<Record<FactionId, string>>;
    setGalaxy(beginGalaxySetup(lobby.mode, lobby.seats, lobby.seed, lobby.teams, lobby.houseRules, picks));
    setLobby(null);
  }, [lobby]);

  // Is this seat driven by a connected human right now (solo: the local seat; online: the roster)?
  const isHumanSeatNow = (seat: FactionId): boolean => {
    if (net.role === 'off') return seat === pendingHuman;
    const c = roster?.[seat];
    return !!c && c.kind === 'human' && c.connected !== false;
  };
  const isHumanSeatNowRef = useRef(isHumanSeatNow);
  isHumanSeatNowRef.current = isHumanSeatNow;

  // Drive interactive galaxy setup (host / solo only): every seat no human holds auto-resolves
  // instantly, exactly like the Planning-phase AI effect below.
  useEffect(() => {
    if (net.role === 'client') return;
    if (!galaxy || galaxy.phase === 'done') return;
    const actor = currentGalaxyActor(galaxy);
    if (!actor || isHumanSeatNow(actor)) return;
    setGalaxy(autoResolveGalaxyStep(galaxy));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [galaxy, pendingHuman, roster, net.role]);

  // A galaxy-setup decision from this browser: applied directly (host / solo) or sent to the host.
  const galaxyAct = (a: GalaxyAction) => {
    if (!galaxy) return;
    const actor = currentGalaxyActor(galaxy);
    if (!actor) return;
    if (net.role === 'client') { sendDecision({ t: 'galaxy', seat: actor, act: a }); return; }
    setGalaxy(applyGalaxyAction(galaxy, actor, a));
  };

  // Once galaxy setup is complete, finalize it into a real GameState (identical steps 6/7 logic
  // to newGame — see engine/galaxySetup.ts) and start the game exactly as before. The PeerJS
  // session itself (net.createHost()) is created much earlier now, the moment "Host online game"
  // is clicked — see `hostOnline` below — so this only needs to seed the roster once the host's
  // own seat is finally known. `pendingStage1Card` (if set) answers the human seat's Stage I
  // Leadership-card hook; every other seat keeps the deterministic default.
  useEffect(() => {
    if (net.role === 'client') return;
    if (!galaxy || galaxy.phase !== 'done') return;
    const s = finalizeGalaxySetup(galaxy, pendingHuman && pendingStage1Card
      ? { leadershipCard: { [pendingHuman]: () => pendingStage1Card } }
      : undefined, { deferSetupPlacement: true });
    // Starting transports / Overmind & Warp Gate tokens / Storage Facilities tokens: every human
    // seat (local, or remote — answered over the network) decides; AI seats take their default.
    const setupSession = openSession({ kind: 'setup' }, s);
    if (setupSession.done) setGame(setupSession.state!);
    else { setGame(s); setExecSession(setupSession); }
    setHumanSeat(pendingHuman);
    setGalaxy(null);
    if (pendingHost) {
      setPendingHost(false);
      setRoster(hostClaimSeat(emptyRoster(s), s, 'host', 'Host', pendingHuman!, false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [galaxy]);

  // Create the PeerJS host session immediately when the user clicks "Host online game" — BEFORE
  // any faction/seat choices or the galaxy draft even start — so the game code is shareable right
  // away (games/meq parity), not only once the host has finished soloing the whole galaxy draft.
  const hostOnline = useCallback(() => {
    leavingRef.current = false;
    setPendingHost(true);
    setLanding('setup-host');
    // A reload of this tab comes back as a client under the host's id, should a player have
    // taken the game over meanwhile (host migration) — its seat is then handed back.
    net.createHost().then((code) => { rejoinRef.current = { code, name: 'Host', asId: 'host' }; writeRejoin(rejoinRef.current); }).catch(() => {});
  }, [net]);

  const joinGame = useCallback(async (code: string, name: string, asId?: string): Promise<boolean> => {
    try {
      leavingRef.current = false;
      await net.join(code, name, asId); setLanding('menu');
      rejoinRef.current = { code, name, ...(asId ? { asId } : {}) }; writeRejoin(rejoinRef.current);
      return true;
    } catch { return false; /* error surfaced via net.error */ }
  }, [net]);

  // Client: the link to the host dropped (network cut, host unreachable) — retry every few
  // seconds with the same identity; the host gives the seat(s) back as soon as we are in again.
  useEffect(() => {
    if (net.role !== 'client' || net.connected || !rejoinRef.current) { setReconnecting(false); return; }
    setReconnecting(true);
    const lostAt = Date.now();
    // Host migration: if the host does not come back, a player takes the game over. Players try in
    // a fixed order (by player id), a few seconds apart; the broker's game-code id is the lock, so
    // exactly one wins (an attempt fails while the old host still holds it) and everyone else's
    // reconnect attempts then simply reach the new host.
    const r = rosterRef.current;
    const ids = [...new Set(Object.values(r ?? {}).flatMap((c) => (c && c.kind === 'human' && c.connected !== false ? [c.playerId] : [])))].sort();
    const rank = ids.indexOf(net.playerId) < 0 ? ids.length : ids.indexOf(net.playerId);
    let nextTakeover = lostAt + TAKEOVER_AFTER_MS + rank * TAKEOVER_STAGGER_MS;
    const tick = () => {
      if (netBusyRef.current || !rejoinRef.current) return;
      netBusyRef.current = true;
      const now = Date.now();
      const attempt = now >= nextTakeover && lastNetStateRef.current
        ? (nextTakeover = now + TAKEOVER_STAGGER_MS, takeOverRef.current())
        : net.join(rejoinRef.current.code, rejoinRef.current.name, rejoinRef.current.asId);
      attempt.catch(() => {}).finally(() => { netBusyRef.current = false; });
    };
    const id = setInterval(tick, 3000);
    return () => clearInterval(id);
  }, [net.role, net.connected, net.join]);

  // Client → host: take the game over from the last state the host sent. Everyone else is marked
  // disconnected (the AI covers them) until they reconnect to us; a paused session is rebuilt by
  // replaying its journal, so it waits on the very same decision.
  const takeOver = async () => {
    const code = rejoinRef.current?.code;
    const st = lastNetStateRef.current;
    if (!code || !st) throw new Error('nothing to take over');
    await net.createHost({ code, playerId: net.playerId });
    let r = rosterRef.current;
    if (r) for (const c of Object.values(r)) if (c?.kind === 'human' && c.playerId !== net.playerId) r = markDisconnected(r, c.playerId);
    rosterRef.current = r; setRoster(r);
    netSeqRef.current = seenSeqRef.current + 1;
    setSentSeq(null);
    if ('netLobby' in st) { setLobby(st.netLobby); setGalaxy(null); setGame(null); return; }
    if ('netGalaxy' in st) { setGalaxy(st.netGalaxy); setLobby(null); setGame(null); return; }
    const { netPending: _p, netJournal, netSeq: _s, ...g } = st as NetGameState & { netSeq?: number };
    setLobby(null); setGalaxy(null);
    if (netJournal) {
      const sess = replaySession(netJournal);
      if (sess.done) { setGame(sess.state!); setExecSession(null); } else { setGame(netJournal.start); setExecSession(sess); }
    } else { journalRef.current = null; setGame(g as GameState); setExecSession(null); }
  };
  const takeOverRef = useRef(takeOver);
  takeOverRef.current = takeOver;

  // Client: a reload (or a tab restored) rejoins the game it was in, as the same player.
  // Retried for a while: after a host's own reload the game is back only once a player took it over.
  useEffect(() => {
    if (!rejoinRef.current || net.role !== 'off') return;
    let stop = false;
    const t0 = Date.now();
    (async () => {
      while (!stop && rejoinRef.current && Date.now() - t0 < REJOIN_WINDOW_MS) {
        const r = rejoinRef.current;
        if (await joinGame(r.code, r.name, r.asId)) return;
        await new Promise((res) => setTimeout(res, 3000));
      }
    })();
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const leaveNet = useCallback(() => {
    const wasClient = net.role === 'client';
    rejoinRef.current = null; writeRejoin(null);
    if (wasClient) leavingRef.current = true;
    if (wasClient && roster) {
      // Leaving on purpose gives the seat(s) up (the AI keeps them) — unlike a drop, which keeps
      // them reserved for our return. Give the release messages a moment to go out.
      for (const seat of seatsOf(roster, net.playerId)) net.claimSeat(seat, true);
      setTimeout(() => net.leave(), 300);
    } else net.leave();
    setRoster(null);
    setSentSeq(null);
    setLobby(null);
    if (wasClient) { setGame(null); setGalaxy(null); }
    setLanding('menu');
  }, [net, roster]);

  // Closing / reloading the tab closes the connection cleanly, so the host sees the drop at once
  // (an abrupt drop is caught by the heartbeat within seconds). The seat stays reserved: the AI
  // plays it until this player rejoins (a reload rejoins automatically).
  useEffect(() => {
    if (net.role === 'off') return;
    const bye = () => net.leave();
    window.addEventListener('pagehide', bye);
    return () => window.removeEventListener('pagehide', bye);
  }, [net.role, net.leave]);

  // "☰ Menu" → "Main menu": solo games are already autosaved continuously (effect below), so
  // this just hides the play screen and re-checks localStorage for the launcher's "Resume saved
  // game" button — nothing is discarded. Online games have no client-side save (see
  // persistence.ts), so there's nothing to "resume" — this instead fully leaves the session,
  // same as the existing Cancel button on the join-wait screen.
  const backToMenu = useCallback(() => {
    if (net.role !== 'off') { leaveNet(); return; }
    setGame(null);
    setHumanSeat(null);
    setExecSession(null);
    setGalaxy(null);
    setPendingHuman(null);
    setResumable(loadSavedGame());
    setLanding('menu');
  }, [net.role, leaveNet]);

  // "☰ Menu" → "Delete game": explicit, confirmed destruction of the saved game (or, online,
  // just leaves — there's no server-side game to delete from a client's perspective).
  const deleteGame = useCallback(() => {
    clearSavedGame();
    if (net.role !== 'off') { leaveNet(); }
    setGame(null);
    setHumanSeat(null);
    setExecSession(null);
    setGalaxy(null);
    setPendingHuman(null);
    setResumable(null);
    setLanding('menu');
  }, [net.role, leaveNet]);

  // Host: removing a player frees their seat(s) for good (the AI keeps them; anyone may claim them).
  const kickPlayer = useCallback((playerId: string) => {
    net.kick(playerId);
    setRoster((r) => (r ? dropPlayer(r, playerId) : r));
  }, [net]);

  const handleClaimSeat = useCallback((seat: SeatId, release: boolean) => {
    if (net.role === 'client') { net.claimSeat(seat, release); return; }
    setRoster((r) => {
      const g = gameRef.current ?? galaxyRef.current ?? (lobbyRef.current && { turnOrder: lobbyRef.current.seats }); if (!g) return r;
      return hostClaimSeat(r ?? emptyRoster(g), g, 'host', 'Host', seat, release);
    });
  }, [net]);

  // Which seat(s) THIS browser drives human input for. Solo play (net off)
  // has just the one seat picked at setup; online it's whatever this exact
  // peer has claimed in the roster (a client only ever sees its own seats —
  // never anyone else's, there's no hidden per-seat info in this port's M0
  // scope to protect anyway, since SeatView === GameState today).
  const mySeats: FactionId[] = net.role === 'off'
    ? (humanSeat ? [humanSeat] : [])
    : (roster ? seatsOf(roster, net.playerId) : []);

  // A seat is AI-driven if nobody online currently holds it as a connected human.
  const isAiSeat = useCallback((seat: FactionId): boolean => {
    if (net.role === 'off') return seat !== humanSeat;
    if (!roster) return true; // freshly hosted/joined, nobody has claimed anything yet
    const c = roster[seat];
    return !c || c.kind !== 'human' || c.connected === false;
  }, [net.role, roster, humanSeat]);
  const isAiSeatRef = useRef(isAiSeat);
  isAiSeatRef.current = isAiSeat;
  // Live predicates for interactive sessions: consulted at every decision, so a seat whose player
  // drops out is played by the AI from then on and becomes interactive again when they return.
  const humanLive = useCallback((seat: FactionId) => !isAiSeatRef.current(seat), []);
  // Every interactive session starts here, journaled so a client can take over as host mid-session
  // (net/journal.ts). Setup placements ask whoever holds the seat now (incl. solo before humanSeat).
  const sessionDeps = (op: JournalOp): SessionDeps => ({
    agentFor,
    isAi: (seat) => isAiSeatRef.current(seat),
    isHuman: op.kind === 'setup' ? (seat) => isHumanSeatNowRef.current(seat) : humanLive,
  });
  function openSession(op: JournalOp, start: GameState): ExecutionSession {
    const j = newJournal(op, start);
    journalRef.current = j;
    return sessionFromJournal(j, sessionDeps(op));
  }
  function replaySession(j: SessionJournal): ExecutionSession {
    const r = replayJournal(j, sessionDeps(j.op));
    journalRef.current = r.journal;
    return r.session;
  }

  // Drive the planning phase: AI-controlled seats auto-resolve one order at a
  // time (in strict turn order via nextPlanningSeat — no separate queue
  // pointer to keep in sync between host/clients, see engine/game.ts doc
  // comment); a human-controlled seat pauses for local input. Only the host
  // (or solo/off play) drives this — a client only ever renders what the host
  // broadcasts and submits its own actions via net.sendAction.
  useEffect(() => {
    if (net.role === 'client') return;
    if (!game || game.winner) return;
    if (game.phase !== 'planning') return;
    if (execSession) return; // setup placements (beginLeadershipSetup) still pending
    const seat = nextPlanningSeat(game);
    if (!seat) return;
    if (!isAiSeat(seat)) return; // wait for that seat's human to act
    const legal = legalPlanningActions(game, seat);
    if (legal.length === 0) return;
    const action = agentFor(seat).planOrder(game, seat, legal);
    setGame(placeOrder(game, seat, action));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, net.role, isAiSeat, execSession]);

  // Dev builds only: a read-only window hook so E2E/QA scripts can assert on the real state (they
  // still act exclusively through the UI), and the engine invariants checked on every state change
  // — a violation is reported as a console error, which every E2E run fails on.
  useEffect(() => {
    if (!DEV) return;
    // The state on screen: a paused session's working state (what the host also broadcasts).
    const shown = execSession && !execSession.done ? execSession.working : game;
    (window as unknown as { __sctbg?: unknown }).__sctbg = { game: shown, role: net.role, mySeats };
    // Invariants hold between steps, not inside one: mid-combat, attackers and defenders legally
    // share an area. A paused session's working state is checked once the session settles.
    if (!game || (execSession && !execSession.done)) return;
    try { checkInvariants(game); } catch (e) {
      console.error(`[invariant] round ${game.round} ${game.phase}: ${(e as Error).message}`);
    }
  }, [game, execSession, net.role, mySeats.join(',')]);

  // Autosave the in-progress solo game; multiplayer games aren't persisted
  // client-side yet (each client re-syncs from the host on reload instead).
  useEffect(() => {
    if (net.role !== 'off' || !game) return;
    if (game.winner) clearSavedGame();
    else saveGame(game, humanSeat);
  }, [game, humanSeat, net.role]);

  const humanAct = useCallback((seat: FactionId, action: PlanningAction) => {
    if (!game) return;
    if (net.role === 'client') { sendDecision({ t: 'placeOrder', seat, action }); return; }
    // BW Defend order: its area and optional pre-moves are the player's choices (ExecutionDecisionPanel).
    if (action.kind === 'defend') {
      const sess = openSession({ kind: 'placeOrder', seat, action }, game);
      if (sess.done) setGame(sess.state!); else setExecSession(sess);
      return;
    }
    setGame(placeOrder(game, seat, action));
  }, [game, net]);

  // Battle-results pause: when a battle involving one of my seats has just ended (and no other
  // combat decision is already waiting), open the read-only review window so the player sees the
  // revealed cards and casualties before play continues.
  const battleEndedForMe = (prevId: number | undefined, session: ExecutionSession): boolean => {
    const b = session.working.lastBattle;
    if (!b || b.id === prevId) return false;
    if (session.pendingChoice && isCombatChoice(session.pendingChoice)) return false;
    return mySeats.includes(b.attacker) || mySeats.includes(b.defender);
  };


  const doExecution = useCallback(() => {
    if (!game) return;
    if (net.role === 'client') { net.sendAction({ t: 'runExecution' }); return; }
    // Seats a connected human drives pause the session for their decisions; AI seats decide with
    // their leader agent.
    const session = openSession({ kind: 'execution' }, game);
    if (battleEndedForMe(game.lastBattle?.id, session)) setReviewBattle(true);
    if (session.done) { setGame(session.state!); return; }
    setExecSession(session);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, net, mySeats, humanLive]);

  // Answers the currently-pending human decision (ExecutionDecisionPanel) and drives the
  // generator forward; once it completes, commits the final GameState exactly like the old
  // one-shot runExecution(game) call did.
  //
  // NOTE: this deliberately does NOT use the `setExecSession(session => ...)` updater form.
  // resumeExecution() has a side effect (it advances the live generator held inside the
  // session), so calling it from inside a state updater is unsafe: React (StrictMode, or any
  // future concurrent re-render) may invoke that updater function twice, which would drive the
  // generator twice for a single click and, once already `done`, produce a second `{done:true,
  // state:undefined}` result that clobbers `game` with undefined. Reading `execSession` directly
  // (this is a plain event-handler callback, not a render) and calling setGame/setExecSession
  // with plain values keeps resumeExecution's side effect to exactly one call per click.
  const answerExecution = useCallback((answer: unknown) => {
    const session = execSession;
    if (!session || session.done) return;
    const prevBattleId = session.working.lastBattle?.id;
    journalRef.current?.answers.push({ a: answer });
    const next = resumeExecution(session, answer);
    if (battleEndedForMe(prevBattleId, next)) setReviewBattle(true);
    if (next.done) { setGame(next.state!); setExecSession(null); return; }
    setExecSession(next);
  }, [execSession]);
  execSessionRef.current = execSession;
  answerRef.current = answerExecution;

  // A decision pending for a seat the AI now plays (its online player dropped out) is taken by
  // the AI, exactly as an AI seat would (host / solo only — clients just render).
  useEffect(() => {
    if (net.role === 'client') return;
    const pend = execSession && !execSession.done ? execSession.pendingChoice : undefined;
    if (!pend || !('seat' in pend) || !pend.seat || !isAiSeat(pend.seat as FactionId)) return;
    answerExecution(AI_TAKEOVER);
  }, [execSession, isAiSeat, net.role, answerExecution]);

  // Regrouping is interactive too (Event cards, Strategy cards, hand-limit discard): it runs as a
  // pausable session through the same ExecutionDecisionPanel / answerExecution path.
  const startRegroup = useCallback((decisions: Parameters<typeof beginRegroup>[1]) => {
    if (!game) return;
    const session = decisions ? beginRegroup(game, decisions, humanLive) : openSession({ kind: 'regroup' }, game);
    if (session.done) { setGame(session.state!); return; }
    setExecSession(session);
  }, [game, humanLive]);

  const doRegroup = useCallback(() => {
    if (!game) return;
    if (net.role === 'client') { net.sendAction({ t: 'runRegroup' }); return; }
    // Leadership-card selection is an in-session 'leadership-card' option choice (any human seat).
    startRegroup(undefined);
  }, [game, net, startRegroup]);

  const resume = useCallback(() => {
    if (resumable) { agentsRef.current.clear(); setGame(resumable.state); setHumanSeat(resumable.humanSeat); }
  }, [resumable]);

  // ---- Landing / setup / join screens (no game in hand yet) ----
  if (!game) {
    if (lobby) {
      return (
        <OnlineLobby
          net={net} lobby={lobby} roster={roster} onClaim={handleClaimSeat} onKick={kickPlayer} onLeave={leaveNet}
          onStage1={(seat, cardId) => {
            if (net.role === 'client') net.sendAction({ t: 'stage1Pick', seat, cardId });
            else setLobby({ ...lobby, stage1: { ...lobby.stage1, [seat]: cardId } });
          }}
          onBegin={beginOnlineGalaxy}
        />
      );
    }
    if (galaxy && (pendingHuman || net.role === 'client')) {
      const actor = currentGalaxyActor(galaxy);
      const me = net.role === 'off' ? pendingHuman : (actor && mySeats.includes(actor) ? actor : mySeats[0] ?? null);
      return (
        <>
          <HostCodeBanner net={net} />
          {reconnectBanner}
          {awaitingHost && <p className="hint net-awaiting">Sent — waiting for the host…</p>}
          <GalaxySetupScreen gs={galaxy} human={awaitingHost ? null : me} onAct={galaxyAct} />
        </>
      );
    }
    if (landing === 'join') {
      return <JoinScreen net={net} onJoin={joinGame} onCancel={() => setLanding('menu')} />;
    }
    if (landing === 'setup-solo' || landing === 'setup-host') {
      return (
        <>
          <HostCodeBanner net={net} />
          <SetupScreen onStart={start} />
        </>
      );
    }
    if (net.role === 'client') {
      return (
        <div className="setup-screen">
          <header className="app-header"><h1>StarCraft: The Board Game</h1></header>
          <main className="app-main setup-main">
            {reconnectBanner ?? <p className="hint">Connected to host — waiting for the game to start…</p>}
            <button className="ghost" onClick={leaveNet}>Cancel</button>
          </main>
        </div>
      );
    }
    return (
      <div className="setup-screen">
        <header className="app-header">
          <h1>StarCraft: The Board Game</h1>
          <span className="subtitle">unofficial fan port — base + Brood War</span>
          <ColorBlindToggle enabled={colorblindMode} onToggle={setColorblindMode} />
        </header>
        <main className="app-main setup-main">
          <section className="panel start-menu">
            {resumable && (
              <div className="resume-row">
                <button className="primary" onClick={resume}>▶ Resume saved game (round {resumable.state.round})</button>
                <button className="ghost tiny" onClick={() => { clearSavedGame(); setResumable(null); }}>discard</button>
              </div>
            )}
            <button className="primary" onClick={() => setLanding('setup-solo')}>🎮 Solo (hotseat + AI)</button>
            <button className="primary" onClick={hostOnline}>🌐 Host online game</button>
            <button className="primary" onClick={() => setLanding('join')}>🔗 Join online game</button>
          </section>
        </main>
      </div>
    );
  }

  // What the table shows: a paused Execution/Regroup session's working state (orders already
  // resolved, units moved, cards drawn) — the same state the host broadcasts to its clients.
  const live = execSession && !execSession.done ? execSession.working : game;
  const planningDone = live.phase === 'planning' && !nextPlanningSeat(live);
  const upSeat = live.phase === 'planning' ? nextPlanningSeat(live) : undefined;
  const humanTurn = !!upSeat && mySeats.includes(upSeat);
  // A decision is pending somewhere (host: its own live session; client: the one the host broadcast).
  const busy = !!execSession || (net.role === 'client' && (!!(live as NetGameState).netPending || awaitingHost));
  const humanLegal = humanTurn && upSeat ? legalPlanningActions(live, upSeat) : [];
  const fmt = makeFmt(live);
  const pend: PendingChoice | undefined = net.role === 'client' ? (live as NetGameState).netPending : execSession?.pendingChoice;
  const pendPlanet = pend ? ((pend as { planetId?: string }).planetId
    ?? (pend as { battle?: { planetId?: string } }).battle?.planetId
    ?? (pend as { ctx?: { planetId?: string } }).ctx?.planetId) : undefined;

  const alive = live.turnOrder.filter((fid) => !live.factions[fid]!.eliminated);
  const leader = alive.length
    ? alive.reduce((best, fid) => (live.factions[fid]!.conquest > live.factions[best]!.conquest ? fid : best), alive[0]!)
    : undefined;
  const standingSummary = leader
    ? `${leader} leads ${live.factions[leader]!.conquest}/${normalThreshold(live, leader)}`
    : 'no factions in play';

  return (
    <div className="play-screen">
      {reconnectBanner}
      <header className="app-header">
        <h1>StarCraft: The Board Game</h1>
        <span className="subtitle">
          {live.mode === 'base' ? 'Base game' : 'Base + Brood War'} · round {live.round} · phase {live.phase}
        </span>
        <ColorBlindToggle enabled={colorblindMode} onToggle={setColorblindMode} />
        <BugReportButton game={live} role={net.role} />
        <GameMenu onBackToMenu={backToMenu} onDeleteGame={deleteGame} isOnline={net.role !== 'off'} />
      </header>

      <GameOverPanel game={live} />
      <EliminationNotices game={live} />

      <div className="top-rail">
        <Collapsible id="standing" icon="🏆" label="Standing" summary={standingSummary} open={isPanelOpen('standing')} onToggle={togglePanel}>
          <StandingBar game={live} />
        </Collapsible>
        <Collapsible id="strength" icon="⚔️" label="Strength" summary="military power comparison" open={isPanelOpen('strength')} onToggle={togglePanel}>
          <StrengthComparison game={live} />
        </Collapsible>
        <Collapsible id="reference" icon="📖" label="Reference" summary="official rules & FAQ" open={isPanelOpen('reference')} onToggle={togglePanel}>
          <ReferenceLinks />
        </Collapsible>
        {net.role !== 'off' && (
          <Collapsible id="net" icon="🌐" label="Online" summary={net.gameId ?? undefined} open={isPanelOpen('net')} onToggle={togglePanel}>
            <NetPanel net={net} seats={live.turnOrder} roster={roster} onClaim={handleClaimSeat} onKick={kickPlayer} onLeave={leaveNet} />
          </Collapsible>
        )}
      </div>

      <main className={`app-main play-main play-main--rail-${railSize}`}>
        <aside className={`sidebar sidebar--${railSize}`}>
          <div className="rail-size" role="group" aria-label="Player panel size">
            {(['min', 'normal', 'wide'] as const).map((k) => (
              <button key={k} className={`ghost rail-size__btn ${railSize === k ? 'is-on' : ''}`} onClick={() => setRailSize(k)}
                title={k === 'min' ? 'Hide the player panel' : k === 'normal' ? 'Narrow player panel (one column)' : 'Wide player panel (two columns)'}>
                {k === 'min' ? '⇤' : k === 'normal' ? '▭' : '⬌'}
              </button>
            ))}
          </div>
          {railSize !== 'min' && (() => {
            const own = live.turnOrder.filter((fid) => mySeats.includes(fid));
            const others = live.turnOrder.filter((fid) => !mySeats.includes(fid));
            const myTeams = new Set(own.map((fid) => live.teams?.[fid]).filter((t) => t !== undefined));
            const groups = new Map<string, FactionId[]>();
            for (const fid of others) {
              const t = live.teams?.[fid];
              const label = t === undefined ? (own.length ? 'Opponents' : 'Factions')
                : `Team ${String.fromCharCode(65 + t)}${myTeams.has(t) ? ' · allies' : ''}`;
              groups.set(label, [...(groups.get(label) ?? []), fid]);
            }
            const summaryOf = (fid: FactionId) => {
              const f = live.factions[fid]!;
              return f.eliminated ? 'eliminated' : `conquest ${f.conquest} · workers ${f.workerPool}`;
            };
            return (
              <>
                {own.map((fid) => (
                  <Collapsible key={fid} id={`faction-${fid}`} icon="⭐" label={fid} summary={summaryOf(fid)}
                    open={isPanelOpen(`faction-${fid}`)} onToggle={togglePanel} dir="col">
                    <PlayerDashboard game={live} seat={fid} />
                  </Collapsible>
                ))}
                {[...groups.entries()].sort(([a], [b]) => Number(b.includes('allies')) - Number(a.includes('allies')) || a.localeCompare(b)).map(([label, fids]) => (
                  <div key={label} className="rail-group">
                    <div className="rail-group__title">{label}</div>
                    {fids.map((fid) => (
                      <Collapsible key={fid} id={`faction-${fid}`} icon="🛰️" label={fid} summary={summaryOf(fid)}
                        open={isPanelOpen(`faction-${fid}`)} onToggle={togglePanel} dir="col">
                        <PublicFactionPanel game={live} seat={fid} />
                      </Collapsible>
                    ))}
                  </div>
                ))}
              </>
            );
          })()}
          {railSize !== 'min' && humanTurn && upSeat && (
            <Collapsible
              id={`research-${upSeat}`} icon="🔬" label="Research" summary="available technology"
              open={isPanelOpen(`research-${upSeat}`)} onToggle={togglePanel} dir="col"
            >
              <ResearchBrowser game={live} seat={upSeat} />
            </Collapsible>
          )}
        </aside>

        <section className="center-column">
          {live.phase === 'planning' && (
            <div className="turn-tracker" ref={trackTurnTrackerHeight}>
              {live.turnOrder.filter((fid) => !live.factions[fid]!.eliminated).map((fid) => {
                const placed = Object.values(live.planets).flatMap((p) => p.orderStack).filter((o) => o.faction === fid);
                const isUp = fid === upSeat;
                return (
                  <span key={fid} className={`turn-chip ${isUp ? 'turn-chip--active' : ''}`} style={{ borderColor: FACTION_COLOR[fid] ?? '#888' }}>
                    {isUp ? '▶ ' : ''}{fid}{' '}
                    {placed.length > 0
                      ? placed.map((o, i) => mySeats.includes(fid)
                        ? <span key={i}>{o.star ? '✪' : `${o.special ? '★' : ''}${ORDER_ICON[o.kind]}`}</span>
                        : <span key={i} className="turn-chip__facedown" title="face-down order">▮</span>)
                      : <span className="turn-chip__none">—</span>}
                  </span>
                );
              })}
            </div>
          )}
          <div className="phase-controls">
            {awaitingHost && !(live as NetGameState).netPending && <p className="hint net-awaiting">Sent — waiting for the host…</p>}
            {live.phase === 'planning' && !planningDone && (
              <p className="hint">
                {humanTurn ? `Your turn (${upSeat})` : `${upSeat} (${isAiSeat(upSeat!) ? 'AI' : 'human'}) is acting…`}
              </p>
            )}
            {planningDone && !live.winner && net.role !== 'client' && !execSession && (
              <button className="primary" onClick={doExecution}>Run Execution ▶</button>
            )}
            {planningDone && !live.winner && net.role === 'client' && !(live as NetGameState).netPending && (
              <p className="hint">Waiting for the host to run Execution…</p>
            )}
            {live.phase === 'execution' && net.role !== 'client' && !execSession && (
              <button className="primary" onClick={doRegroup}>Run Regroup ▶</button>
            )}
            {live.phase === 'execution' && net.role === 'client' && !(live as NetGameState).netPending && (
              <p className="hint">Waiting for the host to run Regroup…</p>
            )}
          </div>
          {(() => {
            // The decision waiting right now: the host's own live session, or (client) the one
            // the host broadcast. Only the seat's own controller gets the (modal) window; the
            // others see who is deciding and can only observe until it is answered.
            if (!pend) return null;
            if (!mySeats.includes(pend.seat)) {
              const who = CATALOG.factions[pend.seat]?.leader ?? pend.seat;
              return (
                <p className="hint decision-status" role="status">
                  <span className="decision-status__spinner" aria-hidden="true" />
                  Waiting for {pend.seat} to decide… <small>({who}, {isAiSeat(pend.seat) ? 'AI' : 'player'})</small>
                </p>
              );
            }
            const onAnswer = net.role === 'client'
              ? (answer: unknown) => sendDecision({ t: 'answerChoice', seat: pend.seat, kind: pend.kind, answer })
              : answerExecution;
            return isCombatChoice(pend)
              ? <CombatWindow key={pend.kind === 'combatPairing' ? 'pairing' : 'battle'}
                  choice={pend} viewers={[pend.seat]} onAnswer={onAnswer} fmt={fmt} locked={awaitingHost} />
              : <DecisionDialog key={decisionKey(pend)} choice={pend} game={live} fmt={fmt} locked={awaitingHost} onAnswer={onAnswer} />;
          })()}
          {(() => {
            const latest = execSession?.working.lastBattle ?? live.lastBattle;
            const combatPending = !!execSession?.pendingChoice && isCombatChoice(execSession.pendingChoice);
            if (!latest || combatPending) return null;
            return (
              <>
                <button className="ghost" onClick={() => setReviewBattle((v) => !v)}>
                  ⚔ {reviewBattle ? 'Hide' : 'Review'} last battle ({latest.attacker} vs {latest.defender}, {fmt(latest.planetId)})
                </button>
                {reviewBattle && (
                  <CombatWindow battle={latest} viewers={mySeats} fmt={fmt} onClose={() => setReviewBattle(false)} />
                )}
              </>
            );
          })()}
          {!busy && humanTurn && upSeat && humanLegal.length > 0 && (
            <div className="action-toolbar">
              <span className="hint action-toolbar__label">Pick an action, then click a planet:</span>
              {[...new Map(humanLegal.filter((a) => a.type === 'placeOrder').map((a) => [`${a.star ? 'star' : a.kind}-${a.special}`, a])).values()].map((a) => {
                const armed = pendingActionKind?.kind === a.kind && pendingActionKind?.special === a.special && !!pendingActionKind?.star === !!a.star;
                return (
                  <button
                    key={`${a.star ? 'star' : a.kind}-${a.special}`}
                    className={armed ? 'primary' : 'ghost'}
                    onClick={() => setPendingActionKind(armed ? null : { kind: a.kind, special: a.special, star: a.star })}
                  >
                    {a.star ? '✪ Star order' : `${a.special ? '★ ' : ''}${a.kind}`}
                  </button>
                );
              })}
              {humanLegal.some((a) => a.type === 'skip') && (
                <button className="ghost" onClick={() => humanAct(upSeat, humanLegal.find((a) => a.type === 'skip')!)}>
                  Skip this optional order
                </button>
              )}
            </div>
          )}
          {!busy && humanTurn && upSeat && humanLegal.length > 0 && (
            <Collapsible id="order-matrix" icon="📋" label="Order matrix" summary="click a planet's own order buttons" open={isPanelOpen('order-matrix')} onToggle={togglePanel}>
              <PlanningControls legal={humanLegal} onAct={(a) => humanAct(upSeat, a)} />
            </Collapsible>
          )}
          <BoardPanel
            game={live}
            factions={live.factions}
            legal={!busy && humanTurn && upSeat ? humanLegal : undefined}
            onAct={!busy && humanTurn && upSeat ? (a) => { humanAct(upSeat, a); setPendingActionKind(null); } : undefined}
            pendingActionKind={pendingActionKind}
            onPendingActionConsumed={() => setPendingActionKind(null)}
            focusPlanet={pendPlanet}
            viewers={mySeats}
          />
        </section>

        <aside className="log-column">
          <Collapsible
            id="log" icon="📜" label="Log" summary={live.log.at(-1)?.msg ?? 'no events yet'}
            open={isPanelOpen('log')} onToggle={togglePanel} dir="col"
          >
            <LogPanel game={live} viewers={mySeats} />
          </Collapsible>
          <Collapsible
            id="background" icon="🌌" label="Background" summary="galaxy map image"
            open={isPanelOpen('background')} onToggle={togglePanel} dir="col"
          >
            <GalaxyBackgroundPicker />
          </Collapsible>
        </aside>
      </main>
    </div>
  );
}

// Client rejoin info (game code + name) for this tab: survives a reload, not a new tab.
const REJOIN_KEY = 'sctbg-rejoin';
/** Host migration timing: first takeover attempt after the host has been silent this long
 *  (on top of the heartbeat timeout), next candidate this much later. */
const TAKEOVER_AFTER_MS = 6000;
const TAKEOVER_STAGGER_MS = 6000;
const REJOIN_WINDOW_MS = 90_000;
/** Game this tab was in, for automatic rejoin; `asId` = the player id its seats are under. */
type Rejoin = { code: string; name: string; asId?: string };
function readRejoin(): Rejoin | null {
  try { const v = sessionStorage.getItem(REJOIN_KEY); return v ? JSON.parse(v) : null; } catch { return null; }
}
function writeRejoin(v: Rejoin | null) {
  try { if (v) sessionStorage.setItem(REJOIN_KEY, JSON.stringify(v)); else sessionStorage.removeItem(REJOIN_KEY); } catch { /* storage unavailable */ }
}
