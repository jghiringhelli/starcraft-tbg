# Team Play Variant (root §2 victory paths, spec/orders.md, spec/ai.md)

Source: `StarCraft_rules.pdf.txt`, "Team Play Variant" section (and its four "Team Play --
{Special/End-game/Elimination/Normal} Victory" sub-sections).

## Rules implemented

- **Player count**: "games with either four or six players" only — `newGame(mode, seats, seed,
  teams)` throws if `teams` is supplied with any other seat count, or if any team isn't exactly
  2 players, or if `teams` isn't an exact partition of `seats` (`src/engine/setup.ts::validateTeams`).
- **Seating**: "Players should seat themselves around the table so that teammates sit as far as
  possible from each other" — `newGame` interleaves turn order by team (4p: `T,T',T,T'`; 6p:
  `T,T',T'',T,T',T''`), while still using the seeded RNG to randomize team order and each team's
  internal member order (`src/engine/setup.ts::newGame`, the `if (teams)` block).
- **No attacking/moving into teammate areas**: "Players may not attack their teammates, nor move
  into areas controlled by their teammates" — `resolveMobilize`'s destination-candidate scan
  excludes any area a teammate controls (base or occupants) entirely, via
  `board.ts::teammateControlsArea` (`src/engine/game.ts`, the Mobilize order handler). Since
  Mobilize orders resolve strictly sequentially within the Execution phase and this check is
  always evaluated live at resolution time, two teammates' units can never end up co-occupying
  the same area (verified structurally, and defense-in-depth checked every round by
  `src/engine/invariants.ts::checkInvariants`'s team-aware invariant).
- **Teammate's areas don't count toward your own special victory**: no code change was needed —
  `board.ts::controlsArea(a, seat)` already only returns true for areas `seat` itself owns; a
  teammate-owned area already fails this (an "enemy" area from `seat`'s perspective), matching
  "A player's teammate's areas are considered enemy areas for all game purposes" exactly.
- **Team Play -- Normal Victory**: "a collective total of 30 or more conquest points... increased
  to 40 [if Aldaris is playing], except the Aldaris team, which must only accumulate 30" —
  `victory.ts::normalThreshold` + `checkVictory` (team conquest = sum of both members' `conquest`).
- **Team Play -- Elimination Victory**: "when all but one team has been eliminated" —
  `checkVictory`'s `teamGroups`/`aliveGroups` logic (a team is alive while ≥1 member survives).
- **Team Play -- Special Victory**: "If either member of a team achieves its special victory
  objective, the players win as a team," ties broken by "each tying team's total conquest points"
  — `checkSpecialVictory`.
- **Team Play -- End-game Victory**: "The team with the most total conquest points... is the
  winner. Exception: If the Aldaris faction is playing, then Aldaris' team automatically wins" —
  `checkEndgameVictory`.
- In every case, standard (non-team) play is preserved bit-for-bit by treating each seat as its
  own singleton "team" (`victory.ts::teamGroups`) — the same code path serves both, so there is
  no behavioral duplication/divergence risk between the two modes.

## AI on any seat (allies or enemies)

No architecture change was required for this: `agentFactory(seat)` is called once per seat,
completely independently of team assignment (`sim/headless.ts::playGame`). Any seat — ally or
enemy — may be bound to any `Agent` implementation (a full AI like `makeLeaderAgent`, the
baseline `makeRandomAgent`/`makeGreedyAgent`, or a future human-input-backed agent for the UI/
multiplayer layers). Team Play imposes no additional constraint here since the engine's
`ExecutionDecisions` hooks and `Agent` interface are already per-seat, not per-team.

## Verified (scripts/run-all-tests.ts, "6. Team Play")

- 15 seeded 4-player Team Play games (`raynor+tassadar` vs `mengsk+aldaris`) run to completion
  within the round cap with `checkInvariants` (including the team-aware co-occupancy check)
  holding every round.
- 10 seeded 6-player Team Play games (3 teams of 2) via `sim/headless.ts::playGame` likewise
  terminate within the round cap.
- Winners are always exactly the 2-member team (or a single survivor once elimination has
  reduced a team to one player — `Outcome.winner` naturally supports both shapes since it was
  already `FactionId | FactionId[]`).
- Seating interleave verified directly (`turnOrder` alternates team indices `T,T',T,T'`).

## Known scope boundaries (disclosed, not invented workarounds)

- The rulebook's full tiebreaker chain (resources/territories/bases/workers, p.17) for teams
  tied on conquest points is inherited as an M2 TODO from the pre-existing solo-play note in
  `victory.ts::checkEndgameVictory` — ties currently share the win (already documented there).
- AI heuristics (`makeLeaderAgent`) do not yet explicitly coordinate with a teammate (e.g.
  deliberately feeding a teammate's special-victory push, or avoiding overlapping build targets)
  — each seat's AI still optimizes its own profile's scoring independently. Since team CP is a
  simple sum, this is not incorrect, just not yet a fully "coordinated" team strategy; flagged as
  a possible future refinement, not a fidelity gap (the rulebook doesn't mandate any particular
  cooperative algorithm, only that teammates share victory conditions).
