/**
 * Full-game QA, UI only: plays COMPLETE games (setup → galaxy → rounds → game-over banner) in real
 * Chromium browsers, every human decision made by clicking the UI like a player would. Covers
 * local (solo + AI) and online (host + remote clients over the real PeerJS relay) games in
 * 1 vs 1, 6-player free-for-all and Team Play (2v2, 3 teams of 2), in both modes.
 *
 * The scripts only ACT through the UI. To assert, they also read the dev-only `window.__sctbg`
 * hook (App.tsx) — the engine invariants run on every state change in dev builds and any
 * violation surfaces as a console error, which fails the scenario.
 *
 * Per scenario it asserts: the game reaches a winner; the winner is legal for the format (one of
 * the seats / exactly one team); every browser shows the same winner and identical engine state
 * (online); every browser stays in sync each round; each player sees exactly its own faction as
 * "yours"; no decision UI is left once the game is over; no page/console errors; never stuck.
 *
 * Usage: npm run dev (port 5175), then `npm run test:fullgame`.
 * Env: SCENARIOS=id,id (substring filter)  CONCURRENCY=2  HEADED=1  SEED=n  BASE_URL=…
 *      LOCAL_BUDGET_MS=900000  ONLINE_BUDGET_MS=2400000  SHOT_DIR=…  TRACE=1  ART_DIR=<art folder>
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

process.env.SHOT_DIR ??= path.resolve('test-results', 'fullgame');
const SHOT_DIR = process.env.SHOT_DIR;
const { Driver } = await import('./test-usability.mjs');
const { Checks, INIT_SCRIPT, snapshot, signature, waitForChange } = await import('./usability/helpers.mjs');

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:5175';
const HEADLESS = !process.env.HEADED;
const SEED = process.env.SEED ? Number(process.env.SEED) : undefined;
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 2);
const LOCAL_BUDGET_MS = Number(process.env.LOCAL_BUDGET_MS ?? 15 * 60_000);
const ONLINE_BUDGET_MS = Number(process.env.ONLINE_BUDGET_MS ?? 40 * 60_000);
const TRACE = !!process.env.TRACE;
const FILTER = (process.env.SCENARIOS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
fs.mkdirSync(SHOT_DIR, { recursive: true });

const ALL = ['raynor', 'mengsk', 'tassadar', 'aldaris', 'kerrigan', 'overmind'];
const LEADER = {
  raynor: 'Jim Raynor', mengsk: 'Arcturus Mengsk', tassadar: 'Tassadar',
  aldaris: 'Aldaris', kerrigan: 'The Queen of Blades', overmind: 'The Overmind',
};

// `humans[0]` is the local player / the host; the rest join online as remote clients.
const SCENARIOS = [
  { id: 'local-1v1-base', online: false, mode: 'base', seats: ['raynor', 'overmind'], humans: ['raynor'] },
  { id: 'local-1v1-bw', online: false, mode: 'base+bw', seats: ['kerrigan', 'aldaris'], humans: ['kerrigan'] },
  { id: 'local-ffa6-base', online: false, mode: 'base', seats: ALL, humans: ['tassadar'] },
  { id: 'local-ffa6-bw', online: false, mode: 'base+bw', seats: ALL, humans: ['overmind'] },
  { id: 'local-teams2v2-base', online: false, mode: 'base', seats: ['raynor', 'mengsk', 'tassadar', 'overmind'],
    teams: [['mengsk', 'raynor'], ['tassadar', 'overmind']], humans: ['mengsk'] },
  { id: 'local-teams3x2-bw', online: false, mode: 'base+bw', seats: ALL,
    teams: [['aldaris', 'kerrigan'], ['raynor', 'overmind'], ['mengsk', 'tassadar']], humans: ['aldaris'] },
  { id: 'online-1v1-base', online: true, mode: 'base', seats: ['tassadar', 'mengsk'], humans: ['tassadar', 'mengsk'] },
  { id: 'online-1v1-bw', online: true, mode: 'base+bw', seats: ['raynor', 'overmind'], humans: ['raynor', 'overmind'] },
  { id: 'online-ffa6-bw', online: true, mode: 'base+bw', seats: ALL, humans: ['kerrigan', 'aldaris', 'raynor'] },
  { id: 'online-teams2v2-base', online: true, mode: 'base', seats: ['raynor', 'mengsk', 'tassadar', 'overmind'],
    teams: [['raynor', 'tassadar'], ['mengsk', 'overmind']], humans: ['raynor', 'tassadar', 'overmind'] },
  { id: 'online-teams3x2-bw', online: true, mode: 'base+bw', seats: ALL,
    teams: [['mengsk', 'kerrigan'], ['tassadar', 'raynor'], ['aldaris', 'overmind']], humans: ['mengsk', 'kerrigan', 'tassadar'] },
];

const isNoise = (t) => /\[vite\]|\[hmr\]|hot update|Download the React DevTools|net::ERR_ABORTED.*@vite/i.test(t);
const tryOr = (p, v) => p.then((x) => x, () => v);

async function openPlayer(browser, sc, seat, role, errors) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.addInitScript(INIT_SCRIPT);
  const page = await ctx.newPage();
  page.setDefaultTimeout(5_000);
  page.setDefaultNavigationTimeout(60_000);
  const label = `${sc.id}/${role}:${seat}`;
  page.on('pageerror', (e) => { errors.push(`${label} pageerror: ${e.message}`); console.log(`    💥 ${label} pageerror: ${e.message}`); });
  page.on('console', (m) => {
    if (m.type() !== 'error' || isNoise(m.text())) return;
    errors.push(`${label} console.error: ${m.text()}`);
    console.log(`    💥 ${label} console.error: ${m.text().slice(0, 240)}`);
  });
  const driver = new Driver(page, sc.mode, seat);
  driver.tag = `${sc.id}-${role}-${seat}`;
  driver.firstPlanningChecked = true; // static usability checks live in test-usability
  return { ctx, page, driver, seat, role, label };
}

// ------------------------------------------------------------------ setup screen (solo / host)
async function configureSetup(page, sc) {
  await page.waitForSelector('.mode-card');
  // ART_DIR=<extracted VASSAL images folder>: load the art like a player would (setup screen).
  if (process.env.ART_DIR) await page.locator('input[type=file][multiple]').first().setInputFiles(process.env.ART_DIR);
  await page.locator('.mode-card', { hasText: sc.mode === 'base' ? 'Base game only' : 'Base + Brood War expansion' }).click();
  // Add the wanted factions first, then remove the others (the screen keeps at least 2).
  for (const pass of ['add', 'remove']) {
    for (const fid of ALL) {
      const t = page.locator('.faction-toggle', { hasText: LEADER[fid] });
      const on = ((await t.getAttribute('class')) ?? '').includes('is-on');
      const want = sc.seats.includes(fid);
      if (pass === 'add' && want && !on) await t.locator('input').click();
      if (pass === 'remove' && !want && on) await t.locator('input').click();
    }
  }
  const n = await page.locator('.faction-toggle.is-on').count();
  if (n !== sc.seats.length) throw new Error(`setup: ${n} factions selected, wanted ${sc.seats.length}`);
  await page.locator('.radio-group .radio-row', { hasText: LEADER[sc.humans[0]] }).locator('input[type=radio]').check();
  if (sc.teams) {
    await page.locator('label.radio-row', { hasText: /^\s*Play in \d+ teams/ }).locator('input[type=checkbox]').check();
    for (let t = 0; t < sc.teams.length; t++) {
      for (const fid of sc.teams[t]) {
        await page.locator('.team-grid__row', { hasText: LEADER[fid] }).locator('select').selectOption(String(t));
      }
    }
  }
  if (sc.mode === 'base+bw') {
    // Vary the Stage I Leadership card: take the last option offered.
    const radios = page.locator('.stage1-picker input[type=radio]');
    if ((await radios.count()) > 1) await radios.last().check();
  }
  if (SEED !== undefined) await page.locator('.seed-input').fill(String(SEED));
  const seed = await page.locator('.seed-input').inputValue();
  const start = page.getByRole('button', { name: 'Start Game' });
  if (!(await start.isEnabled())) throw new Error('setup: Start Game disabled (team assignment incomplete?)');
  return seed;
}

async function join(p, code) {
  const { page } = p;
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /Join online game/ }).click();
  await page.getByPlaceholder('e.g. Jim').fill(`P-${p.seat}`);
  await page.getByPlaceholder('ABCDE').fill(code);
  await page.getByRole('button', { name: 'Connect' }).click();
  return tryOr(page.getByText('Connected to host').waitFor({ timeout: 30_000 }).then(() => true), false);
}

// ------------------------------------------------------------------ assertions helpers
const readState = (page) => page.evaluate(() => {
  const g = window.__sctbg?.game;
  if (!g) return null;
  const areas = Object.values(g.planets).flatMap((p) => Object.values(p.areas)
    .map((a) => `${a.id}:${a.base ?? ''}:${a.guard ?? ''}:${a.occupants.map((o) => `${o.faction}/${o.unitType}`).sort().join(',')}`));
  const factions = Object.values(g.factions).map((f) => `${f.id}:${f.conquest}:${f.workerPool}:${f.eliminated}:${f.hand.length}`);
  return {
    round: g.round, phase: g.phase, winner: g.winner ?? null, teams: g.teams ?? null,
    digest: `${g.round}|${g.phase}|${factions.join(';')}|${areas.sort().join(';')}|${(g.log ?? []).length}`,
    logTail: (g.log ?? []).slice(-6).map((e) => e.msg),
    conquest: Object.fromEntries(Object.values(g.factions).map((f) => [f.id, f.conquest])),
    mySeats: window.__sctbg.mySeats,
  };
});

async function act(p, s, alt) {
  const { page, driver } = p;
  if (s.pill && !s.cw) await page.locator('.cw-minipill').click();
  else if (s.cwDecision) { p.stats.combat++; await driver.answerCombat(alt); }
  else if (s.cw && s.cwClose) { p.stats.battles++; await page.locator('.cw-window .cw-header button', { hasText: 'Close' }).click(); }
  else if (s.exec) { p.stats.decisions++; await driver.answerDecision(alt); }
  else if (s.toolbar) { p.stats.orders++; await driver.planningTurn(alt); }
  else if (s.runExec) { p.stats.flow++; await page.getByRole('button', { name: /Run Execution/ }).click(); }
  else if (s.runRegroup) { p.stats.flow++; await page.getByRole('button', { name: /Run Regroup/ }).click(); }
  else return false;
  return true;
}

async function safe(p, fn) {
  try { return await fn(); } catch (e) {
    if (!/Timeout|detached|not attached|Target closed|not visible|intercepts pointer/i.test(e.message)) throw e;
    p.stats.races++;
    return false;
  }
}

// ------------------------------------------------------------------ one scenario
async function runScenario(browser, sc) {
  const t0 = Date.now();
  const c = new Checks(sc.id);
  const errors = [];
  const players = [];
  const log = (...a) => console.log(`    [${sc.id}]`, ...a);
  let seed = '';
  try {
    const roles = sc.humans.map((seat, i) => (!sc.online ? 'local' : i === 0 ? 'host' : 'client'));
    for (let i = 0; i < sc.humans.length; i++) {
      const p = await openPlayer(browser, sc, sc.humans[i], roles[i], errors);
      p.stats = { orders: 0, decisions: 0, combat: 0, battles: 0, flow: 0, races: 0 };
      p.driver.c = c;
      players.push(p);
    }
    const lead = players[0];
    await lead.page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await lead.page.getByRole('button', { name: sc.online ? /Host online game/ : /Solo \(hotseat/ }).click();
    seed = await configureSetup(lead.page, sc);
    log(`seed ${seed}`);

    if (sc.online) {
      const code = await lead.page.waitForFunction(() => document.querySelector('.net-code')?.textContent?.trim() || null, null, { timeout: 30_000 })
        .then((h) => h.jsonValue(), () => null);
      c.record('Host: game code issued', !!code, code ?? 'none');
      if (!code) throw new Error('no game code');
      for (const p of players.slice(1)) c.record(`Client ${p.seat}: connects with the code`, await join(p, code));
      await lead.page.getByRole('button', { name: 'Start Game' }).click();
      for (const p of players) await p.page.locator('.online-lobby').waitFor({ timeout: 15_000 });
      for (const p of players.slice(1)) {
        const row = p.page.locator('.net-seat-row', { hasText: LEADER[p.seat] });
        await row.getByRole('button', { name: 'claim' }).click();
        const ok = await tryOr(row.getByRole('button', { name: 'release' }).waitFor({ timeout: 10_000 }).then(() => true), false);
        c.record(`Client ${p.seat}: claims its seat in the lobby`, ok);
        if (sc.mode === 'base+bw') {
          const radios = p.page.locator('.stage1-picker', { hasText: LEADER[p.seat] }).locator('input[type=radio]');
          const n = await radios.count();
          if (n > 1) {
            await radios.nth(n - 1).click();
            await tryOr(p.page.waitForFunction(([who, i]) => {
              const pk = [...document.querySelectorAll('.stage1-picker')].find((e) => e.textContent?.includes(who));
              return pk?.querySelectorAll('input[type=radio]')[i]?.checked;
            }, [LEADER[p.seat], n - 1], { timeout: 5000 }), null);
          }
        }
      }
      await lead.page.getByRole('button', { name: /Begin galaxy setup/ }).click();
    } else {
      await lead.page.getByRole('button', { name: 'Start Game' }).click();
    }

    // ---------------- Setting Up the Galaxy: every human places its own planets/base/z-axis.
    {
      const deadline = Date.now() + 180_000; let idle = 0;
      while (Date.now() < deadline) {
        let allPlay = true;
        for (const p of players) if (!(await p.page.$('.play-screen'))) allPlay = false;
        if (allPlay) break;
        const sigs = await Promise.all(players.map((p) => signature(p.page)));
        let acted = false;
        for (const p of players) {
          const r = await safe(p, () => p.driver.galaxyStep());
          if (r === 'fail') throw new Error(`galaxy setup failed for ${p.seat} at "${p.driver.g?.h3}"`);
          if (r === 'acted') acted = true;
        }
        idle = acted ? 0 : idle + 1;
        if (idle > 60) throw new Error(`galaxy setup stuck (${players.map((p) => `${p.seat}:"${p.driver.g?.h3 ?? ''}"`).join(' ')})`);
        await Promise.race(players.map((p, i) => waitForChange(p.page, sigs[i], 1500)));
      }
    }
    for (const p of players) await p.page.waitForSelector('.play-screen', { timeout: 30_000 });
    // Z-axis (p.9 step 5): placed by the seat itself, by Kerrigan's "Glimpse the Future" for it, or
    // returned to the box when no two planets had a free navigation-route slot.
    for (const p of players) {
      const g = p.driver.galaxyState();
      const zaxisBy = await p.page.evaluate((seat) => {
        const log = (window.__sctbg?.game?.log ?? []).map((e) => e.msg);
        if (log.some((m) => m.startsWith(`${seat} places a z-axis route`))) return 'self';
        if (log.some((m) => m.includes(`for ${seat} places a z-axis route`))) return 'glimpse';
        if (log.some((m) => m.includes(`${seat}'s z-axis route returns to the box`))) return 'returned';
        return null;
      }, p.seat);
      c.record(`${p.seat}: placed its own planets, base and z-axis route`,
        p.driver.stats.galaxyPlacements >= 2 && g.basePlaced && (g.zaxisPlaced || !!zaxisBy),
        `${p.driver.stats.galaxyPlacements} planets, base=${g.basePlaced}, z-axis=${g.zaxisPlaced || zaxisBy}`);
    }
    for (const p of players) {
      const st = await readState(p.page);
      const mine = await p.page.locator('.faction-panel.is-human').count();
      c.record(`${p.seat}: sees exactly its own faction as "yours"`, mine === 1 && st?.mySeats?.length === 1 && st.mySeats[0] === p.seat,
        `${mine} panels, seats=${st?.mySeats}`);
    }
    if (sc.teams) {
      const badges = await lead.page.locator('.team-badge').count();
      c.record('Team Play: team badges shown on every faction', badges === sc.seats.length, `${badges}/${sc.seats.length}`);
      const st = await readState(lead.page);
      const ok = sc.teams.every((team) => team.every((f) => st.teams?.[f] === st.teams?.[team[0]]))
        && new Set(sc.teams.map((t) => st.teams?.[t[0]])).size === sc.teams.length;
      c.record('Team Play: engine teams match the setup screen', ok, JSON.stringify(st.teams));
    }
    await lead.driver.shot('start');

    // ---------------- Play until the game-over banner: each human acts on what its screen shows.
    const budget = sc.online ? ONLINE_BUDGET_MS : LOCAL_BUDGET_MS;
    const deadline = Date.now() + budget;
    let lastSig = ''; let same = 0; let lastRound = 0; let syncFails = 0; const roundsSeen = [];
    // TRACE=1: dump the full engine state + a screenshot of every player at each round/phase change,
    // for an offline turn-by-turn rules audit (docs/qa).
    const traceDir = path.join(SHOT_DIR, `${sc.id}-trace`); let lastPhaseKey = '';
    if (TRACE) fs.mkdirSync(traceDir, { recursive: true });
    const trace = async (tag) => {
      const g = await tryOr(lead.page.evaluate(() => window.__sctbg?.game ?? null), null);
      if (!g) return;
      const key = `r${String(g.round).padStart(2, '0')}-${g.phase}${tag ? `-${tag}` : ''}`;
      fs.writeFileSync(path.join(traceDir, `${key}.json`), JSON.stringify(g));
      for (const p of players) await tryOr(p.page.screenshot({ path: path.join(traceDir, `${key}-${p.seat}.png`) }), null);
    };
    while (Date.now() < deadline) {
      const snaps = await Promise.all(players.map((p) => snapshot(p.page)));
      if (TRACE) {
        const k = `${snaps[0].round}-${await tryOr(lead.page.evaluate(() => window.__sctbg?.game?.phase), '')}`;
        if (k !== lastPhaseKey) { lastPhaseKey = k; await trace(''); }
      }
      if (snaps[0].gameOver) { if (TRACE) await trace('final'); break; }
      if (!snaps[0].play) throw new Error('host/local left the play screen');
      // New round on the host: every client must converge on the identical engine state.
      if (snaps[0].round !== lastRound) {
        lastRound = snaps[0].round; roundsSeen.push(lastRound);
        const st = await readState(lead.page);
        log(`round ${lastRound} · conquest ${Object.entries(st?.conquest ?? {}).map(([f, n]) => `${f}=${n}`).join(' ')}`);
        if (sc.online && st) {
          for (const p of players.slice(1)) {
            // Compare against the host's CURRENT state (it may legitimately move on meanwhile).
            let synced = false; let hd = null; let cd = null;
            for (const t0s = Date.now(); Date.now() - t0s < 10_000;) {
              [hd, cd] = await Promise.all([readState(lead.page), readState(p.page)]);
              if (hd && cd && hd.digest === cd.digest) { synced = true; break; }
              await new Promise((r) => setTimeout(r, 150));
            }
            let detail = '';
            if (!synced) {
              syncFails++;
              const hp = (hd?.digest ?? '').split('|'); const cp = (cd?.digest ?? '').split('|');
              const names = ['round', 'phase', 'factions', 'areas', 'log length'];
              const i = names.findIndex((_, k) => hp[k] !== cp[k]);
              const hs = (hp[i] ?? '').split(';'); const cs = (cp[i] ?? '').split(';');
              const diff = hs.map((x, k) => (x !== cs[k] ? `host ${x} / client ${cs[k]}` : null)).filter(Boolean).slice(0, 3);
              detail = `round ${lastRound}: ${names[i]} differs — ${diff.join(' · ')}`;
            }
            c.record(`Online: ${p.seat} stays in sync with the host every round`, synced, detail);
          }
        }
      }
      const sigs = await Promise.all(players.map((p) => signature(p.page)));
      const sig = sigs.join('§');
      if (sig === lastSig) same++; else { same = 0; lastSig = sig; }
      if (same >= 12) {
        await lead.driver.shot('stuck');
        for (const p of players.slice(1)) await p.driver.shot('stuck');
        throw new Error(`stuck: ${snaps.map((s, i) => `${players[i].seat} r${s.round} ${s.phase} exec=${s.exec} cw=${s.cwDecision} tb=${s.toolbar}`).join(' / ')}`);
      }
      const alt = same >= 3;
      for (let i = 0; i < players.length; i++) await safe(players[i], () => act(players[i], snaps[i], alt));
      await Promise.race(players.map((p, i) => waitForChange(p.page, sigs[i], 1500)));
    }

    // ---------------- End of game.
    const fullLog = await lead.page.evaluate(() => (window.__sctbg?.game?.log ?? []).map((e) => `r${e.round} ${e.phase}${e.seat ? ` ${e.seat}` : ''}: ${e.msg}`).join('\n'));
    fs.writeFileSync(path.join(SHOT_DIR, `${sc.id}-log.txt`), fullLog);
    const over = await tryOr(lead.page.locator('.game-over-banner').waitFor({ timeout: 2000 }).then(() => true), false);
    const st = await readState(lead.page);
    c.record('Game played to completion (game-over banner with a winner)', over && !!st?.winner,
      over ? `round ${st?.round}` : `budget exhausted at round ${st?.round} ${st?.phase}`);
    if (over && st?.winner) {
      const w = Array.isArray(st.winner) ? st.winner : [st.winner];
      log(`🏆 winner ${w.join(' + ')} in round ${st.round} — ${st.logTail.slice(-2).join(' | ')}`);
      if (sc.teams) {
        const team = sc.teams.find((t) => t.includes(w[0]));
        const ok = !!team && w.length === 2 && team.every((f) => w.includes(f));
        c.record('Team Play: the winner is exactly one whole team', ok, w.join(' + '));
      } else {
        c.record('Free-for-all: the winner is one of the seats', w.length >= 1 && w.every((f) => sc.seats.includes(f)), w.join(' + '));
      }
      const banner = ((await lead.page.locator('.game-over-banner').textContent()) ?? '').trim();
      const title = ((await lead.page.locator('.game-over-banner__title').textContent()) ?? '').trim();
      c.record('Game-over banner names the engine winner', w.every((f) => title.includes(LEADER[f] ?? f)), title);
      c.record('Game-over banner lists the final standing of every faction', sc.seats.every((f) => banner.includes(LEADER[f] ?? f)), banner);
      for (const p of players.slice(1)) {
        const b = await tryOr(p.page.locator('.game-over-banner').waitFor({ timeout: 10_000 }).then(() => p.page.locator('.game-over-banner').textContent()), '');
        c.record(`Online: ${p.seat} sees the same game-over banner`, (b ?? '').trim() === banner, (b ?? '').trim());
        const ps = await readState(p.page);
        c.record(`Online: ${p.seat} ends with the identical final state`, ps?.digest === st.digest);
      }
      // Nothing left to decide once the game is over.
      for (const p of players) {
        const s = await snapshot(p.page);
        c.record(`${p.seat}: no actions or decisions offered after the game ends`, !s.toolbar && !s.exec && !s.cwDecision && !s.runExec && !s.runRegroup);
      }
      await lead.driver.shot('game-over');
    }
    const rounds = roundsSeen.length;
    c.record('Every round advances (no round skipped)', roundsSeen.every((r, i) => i === 0 || r === roundsSeen[i - 1] + 1), roundsSeen.join(','));
    for (const p of players) {
      log(`${p.seat} (${p.role}): orders ${p.stats.orders}, decisions ${p.stats.decisions}, combat ${p.stats.combat}, battles reviewed ${p.stats.battles}, flow ${p.stats.flow}, race-skips ${p.stats.races}`);
      c.record(`${p.seat}: placed its own Planning orders through the UI`, p.stats.orders > 0, `${p.stats.orders}`);
      c.record(`${p.seat}: answered its own Execution/Regroup decisions through the UI`, p.stats.decisions > 0, `${p.stats.decisions}`);
    }
    log(`${rounds} rounds, sync failures ${syncFails}`);
  } catch (err) {
    c.record('Scenario ran to completion without a crash', false, err.message.split('\n')[0]);
    for (const p of players) await p.driver.shot('crash').catch(() => {});
  }
  c.record('No page errors / console errors / engine invariant violations', errors.length === 0, errors.slice(0, 3).join(' || '));
  for (const p of players) await p.ctx.close().catch(() => {});
  return { sc, c, seed, ms: Date.now() - t0 };
}

async function main() {
  const t0 = Date.now();
  const list = SCENARIOS.filter((s) => !FILTER.length || FILTER.some((f) => s.id.includes(f)));
  console.log(`🏁 Full-game QA (headless=${HEADLESS}, ${list.length} scenarios, concurrency ${CONCURRENCY}, base=${BASE_URL})`);
  console.log(`   screenshots → ${SHOT_DIR}`);
  for (const f of fs.readdirSync(SHOT_DIR)) if (f.endsWith('.png')) fs.rmSync(path.join(SHOT_DIR, f));
  const browser = await chromium.launch({ headless: HEADLESS });
  const results = [];
  try {
    const queue = [...list];
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length) }, async () => {
      while (queue.length) {
        const sc = queue.shift();
        console.log(`\n🎮 ${sc.id} — ${sc.mode}, ${sc.seats.length} seats${sc.teams ? `, teams ${sc.teams.map((t) => t.join('+')).join(' vs ')}` : ''}, humans ${sc.humans.join(', ')}`);
        results.push(await runScenario(browser, sc));
      }
    }));
  } finally {
    await browser.close();
  }
  console.log('\n📋 SUMMARY');
  let failed = 0;
  for (const { sc, c, seed, ms } of results.sort((a, b) => SCENARIOS.indexOf(a.sc) - SCENARIOS.indexOf(b.sc))) {
    const n = c.counts();
    failed += n.fail;
    console.log(`\n  ${n.fail ? '❌' : '✅'} ${sc.id} (seed ${seed}, ${(ms / 1000).toFixed(0)}s): ${n.pass} passed, ${n.fail} failed, ${n.skip} skipped`);
    for (const [name, r] of c.results) if (r.status !== 'pass') console.log(`    ${r.status === 'fail' ? '❌' : '⏭️ '} ${name}${r.detail ? ` — ${r.detail}` : ''}`);
  }
  console.log(`\n  total runtime ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  console.log(failed === 0 ? '\n🎉 All full games completed correctly!' : `\n⚠️  ${failed} check(s) failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
