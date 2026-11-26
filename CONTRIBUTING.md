# Contributing / reporting bugs

The goal is **100% fidelity to the printed rules** (base game and base + Brood War, each with its
own rulebook, plus the official FAQ). A rule difference is always a bug.

## Reporting a bug
1. In the game, click **🐞 Report a bug** (top bar). It downloads the exact game state as a `.json`
   and opens a prefilled GitHub issue.
2. Describe what happened and what should have happened — ideally with the rule and page
   (“Core rulebook p.13: …”, “BW rulebook p.20: …”, “FAQ: …”).
3. Drag the downloaded `.json` into the issue. With it we can reproduce the situation exactly.

Useful extra info: mode (base / base+bw), solo or online, number of players, which seat was human,
the seed (setup screen), and a screenshot.

### What is (and is not) a bug
- **Bug:** any rules deviation, the game deciding something a player should decide, the AI using
  information its player couldn't see or making an illegal choice, a stuck/locked UI, desyncs online.
- **Not a bug (yet):** AI strength, art you didn't load (bring your own `.vmod`), small-screen layout.

## Code contributions
Read [`SPEC.md`](SPEC.md) and the relevant `docs/spec/*.md` first. Keep the engine pure (no DOM,
no `Math.random`/`Date.now`), quote the rule source in a comment for every rule you implement, and
run `npm run typecheck && npm test` (plus the relevant `npm run test:*` E2E) before a PR.
