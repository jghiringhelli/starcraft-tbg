/**
 * Real-browser online multiplayer E2E: two isolated browser contexts (own localStorage / player
 * id each) play one game over the real PeerJS WebRTC relay. The host takes Jim Raynor, the
 * remote client joins with the game code and claims Tassadar; the other seats stay AI.
 *
 * Both players are driven exclusively through the UI (the same click logic as test-usability).
 * Asserts: join + seat claim are visible on both sides, the client's planning orders reach the
 * host, the host's Execution pauses on the client's decisions ("Waiting for tassadar…") and the
 * client answers them from its own panel, rounds advance, both screens stay in sync, no errors.
 *
 * Usage: npm run dev (port 5175), then `npm run test:multiplayer`.
 * Env: MODES=base,base+bw  ROUNDS=2  SEED=n  HEADED=1  BASE_URL=…
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Driver } from './test-usability.mjs';
import { Checks, INIT_SCRIPT, snapshot, signature, waitForChange, chipOrderCount } from './usability/helpers.mjs';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:5175';
const HEADLESS = !process.env.HEADED;
const MODES = (process.env.MODES ?? 'base,base+bw').split(',').map((s) => s.trim()).filter(Boolean);
const ROUNDS = Number(process.env.ROUNDS ?? 2);
const SEED = process.env.SEED ? Number(process.env.SEED) : undefined;
const BUDGET_MS = Number(process.env.MP_BUDGET_MS ?? 240_000);
const SHOT_DIR = process.env.SHOT_DIR ?? path.resolve('test-results', 'multiplayer');
fs.mkdirSync(SHOT_DIR, { recursive: true });
const HOST_SEAT = 'raynor';
const CLIENT_SEAT = 'tassadar';
const log = (...a) => console.log('   ', ...a);
let raceSkips = 0;
async function safe(who, fn) {
  try { await fn(); } catch (e) {
    if (!/Timeout|detached|not attached|Target closed/i.test(e.message)) throw e;
    raceSkips++;
    log(`↺ ${who}: element changed under the click (${e.message.split('\n')[0].slice(0, 90)})`);
  }
}
const isNoise = (t) => /\[vite\]|\[hmr\]|hot update|Download the React DevTools|net::ERR_ABORTED.*@vite/i.test(t);

export async function openPlayer(browser, label, errors) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.addInitScript(INIT_SCRIPT);
  const page = await ctx.newPage();
  page.setDefaultTimeout(5_000);
  page.on('pageerror', (e) => { errors.push(`${label} pageerror: ${e.message}`); console.log(`    💥 ${label} pageerror: ${e.message}`); });
  page.on('console', (m) => {
    if (m.type() !== 'error' || isNoise(m.text())) return;
    errors.push(`${label} console.error: ${m.text()}`);
    console.log(`    💥 ${label} console.error: ${m.text().slice(0, 200)}`);
  });
  return { ctx, page };
}

export async function hostSetup(d, mode) {
  const { page, c } = d;
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /Host online game/ }).click();
  await page.waitForSelector('.mode-card');
  await page.locator('.mode-card', { hasText: mode === 'base' ? 'Base game only' : 'Base + Brood War expansion' }).click();
  for (const name of ['Jim Raynor', 'Tassadar']) {
    const t = page.locator('.faction-toggle', { hasText: name });
    if (!((await t.getAttribute('class')) ?? '').includes('is-on')) await t.locator('input').check();
  }
  await page.locator('.radio-group .radio-row', { hasText: 'Jim Raynor' }).locator('input[type=radio]').check();
  if (SEED !== undefined) await page.locator('.seed-input').fill(String(SEED));
  d.seed = await page.locator('.seed-input').inputValue();
  const code = await page.waitForFunction(() => document.querySelector('.net-code')?.textContent?.trim() || null, null, { timeout: 30_000 })
    .then((h) => h.jsonValue(), () => null);
  c.record('Host: game code issued by the relay', !!code && /^[A-Z0-9]{4,8}$/.test(code), code ?? 'no code');
  return code;
}

export async function clientJoin(d, code) {
  const { page, c } = d;
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /Join online game/ }).click();
  await page.getByPlaceholder('e.g. Jim').fill('Remote');
  await page.getByPlaceholder('ABCDE').fill(code);
  await page.getByRole('button', { name: 'Connect' }).click();
  const ok = await page.getByText('Connected to host').waitFor({ timeout: 30_000 }).then(() => true, () => false);
  c.record('Client: connects to the host with the code', ok);
  await d.shot('client-joined');
  return ok;
}

async function main() {
  const t0 = Date.now();
  console.log(`🌐 Multiplayer E2E (headless=${HEADLESS}, base=${BASE_URL}, rounds=${ROUNDS}, modes=${MODES.join(' & ')})`);
  for (const f of fs.readdirSync(SHOT_DIR)) if (f.endsWith('.png')) fs.rmSync(path.join(SHOT_DIR, f));
  const browser = await chromium.launch({ headless: HEADLESS });
  const results = [];
  try {
    for (const mode of MODES) results.push(await runMode(browser, mode));
  } finally {
    await browser.close();
  }
  console.log('\n📋 SUMMARY');
  let failed = 0;
  for (const { mode, c, seed, ms } of results) {
    const n = c.counts();
    failed += n.fail;
    console.log(`\n  ${mode} (seed ${seed}, ${(ms / 1000).toFixed(1)}s): ${n.pass} passed, ${n.fail} failed, ${n.skip} skipped`);
    for (const [name, r] of c.results) if (r.status !== 'pass') console.log(`    ${r.status === 'fail' ? '❌' : '⏭️ '} ${name}${r.detail ? ` — ${r.detail}` : ''}`);
  }
  console.log(`\n  total runtime ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log(failed === 0 ? '\n🎉 All multiplayer checks passed!' : `\n⚠️  ${failed} multiplayer check(s) failed`);
  process.exit(failed === 0 ? 0 : 1);
}

/** Host + client from the main menu to the play screen: host setup, join, lobby claim (and the
 * BW Stage I pick), Galaxy setup with both humans placing. Throws if the client cannot connect. */
export async function startOnlineGame({ H, C, host, client, c, mode, shot }) {
  const code = await hostSetup(host, mode);
  if (!code || !(await clientJoin(client, code))) throw new Error('could not connect');
  const hostSees = await H.page.locator('.net-panel--waiting', { hasText: '1 connected' }).waitFor({ timeout: 10_000 }).then(() => true, () => false);
  c.record('Host: lobby banner counts the remote player ("1 connected")', hostSees);

  await H.page.getByRole('button', { name: 'Start Game' }).click();

  // Online lobby: both browsers see it; the client claims Tassadar (and, in BW, picks its own
  // Stage I Leadership card) before any setup decision is made.
  const lobbyBoth = await Promise.all([H.page, C.page].map((p) => p.locator('.online-lobby').waitFor({ timeout: 15_000 }).then(() => true, () => false)));
  c.record('Lobby: shown to host and client after Start Game', lobbyBoth.every(Boolean), `host=${lobbyBoth[0]} client=${lobbyBoth[1]}`);
  const row = C.page.locator('.net-seat-row', { hasText: 'Tassadar' });
  await row.getByRole('button', { name: 'claim' }).click();
  const claimed = await row.getByRole('button', { name: 'release' }).waitFor({ timeout: 10_000 }).then(() => true, () => false);
  c.record('Client: claims the Tassadar seat in the lobby', claimed);
  const hostRow = await H.page.locator('.net-seat-row', { hasText: 'Tassadar' }).locator('.net-seat-who').textContent().catch(() => '');
  c.record('Host: lobby roster shows Tassadar owned by the remote player', /Remote/.test(hostRow ?? ''), hostRow ?? '');
  let stage1Pick = '';
  if (mode === 'base+bw') {
    const picker = C.page.locator('.stage1-picker', { hasText: 'Tassadar' });
    const n = await picker.locator('input[type=radio]').count();
    c.record('Client: lobby offers its own Stage I Leadership choice (BW)', n >= 2, `${n} cards`);
    if (n >= 2) {
      stage1Pick = ((await picker.locator('.radio-row').nth(n - 1).locator('strong').textContent()) ?? '').trim();
      // Controlled by the host's lobby state: the radio turns on once the pick round-trips.
      await picker.locator('input[type=radio]').nth(n - 1).click();
      const synced = await C.page.waitForFunction((i) => document.querySelectorAll('.stage1-picker input[type=radio]')[i]?.checked, n - 1, { timeout: 5000 }).then(() => true, () => false);
      c.record('Client: Stage I pick round-trips through the host', synced, stage1Pick);
    }
  } else {
    c.record('Base mode: no Stage I Leadership choice in the lobby', (await C.page.locator('.stage1-picker').count()) === 0);
  }
  await shot('lobby');
  await H.page.getByRole('button', { name: /Begin galaxy setup/ }).click();

  // Setting Up the Galaxy: each browser places its own planets / base / z-axis route.
  const galaxyBoth = await Promise.all([H.page, C.page].map((p) => p.locator('.app-header .subtitle', { hasText: 'Setting Up the Galaxy' }).waitFor({ timeout: 15_000 }).then(() => true, () => false)));
  c.record('Galaxy setup shown on both browsers', galaxyBoth.every(Boolean));
  {
    const deadline = Date.now() + 120_000; let idle = 0;
    while (Date.now() < deadline) {
      if ((await H.page.$('.play-screen')) && (await C.page.$('.play-screen'))) break;
      const sig = (await signature(H.page)) + '§' + (await signature(C.page));
      const rc = await client.galaxyStep();
      if (rc === 'acted' && client.stats.galaxyPlacements === 1) await shot('galaxy-client-placed');
      const rh = await host.galaxyStep();
      if (rc === 'fail' || rh === 'fail') break;
      if (rc !== 'acted' && rh !== 'acted') {
        idle++;
        if (idle > 40) { c.record('Galaxy setup progresses with two humans', false, `stuck: host "${host.g?.h3}" client "${client.g?.h3}"`); await shot('galaxy-stuck'); break; }
      } else idle = 0;
      await Promise.race([waitForChange(H.page, sig.split('§')[0], 1500), waitForChange(C.page, sig.split('§')[1], 1500)]);
    }
    const cg = client.galaxyState();
    c.record('Client: placed its own planets in the galaxy setup (2 rounds)', client.stats.galaxyPlacements >= 2, `${client.stats.galaxyPlacements}`);
    c.record('Client: placed its own base', cg.basePlaced);
    // p.9 step 5: with no two free slots the route legally returns to the box (or a Glimpse placed it).
    const zBy = cg.zaxisPlaced ? 'clicked' : await client.page.evaluate((seat) => {
      const msgs = (window.__sctbg?.game?.log ?? []).map((e) => e.msg);
      if (msgs.some((m) => m.includes(`for ${seat} places a z-axis route`))) return 'glimpse';
      if (msgs.some((m) => m.includes(`${seat}'s z-axis route returns to the box`))) return 'returned';
      return null;
    }, client.human).catch(() => null);
    c.record('Client: placed its own z-axis route (or it legally returned to the box)', !!zBy, `${zBy}`);
    c.record('Host: placed its own planets in the galaxy setup', host.stats.galaxyPlacements >= 2, `${host.stats.galaxyPlacements}`);
  }
  const clientPlay = await C.page.waitForSelector('.play-screen', { timeout: 20_000 }).then(() => true, () => false);
  c.record('Client: receives the started game (play screen)', clientPlay);
  const star = await C.page.locator('.faction-panel.is-human').count();
  c.record('Client: its own faction panel is marked as yours (hand visible)', star === 1);
  if (stage1Pick) {
    const logTxt = (await C.page.locator('.log-column').textContent()) ?? '';
    c.record('BW: the client\'s own Stage I Leadership pick is applied', logTxt.includes(stage1Pick), stage1Pick);
  }
  return { stage1Pick, code };
}

async function runMode(browser, mode) {
  console.log(`\n🎮 Mode: ${mode}`);
  const t0 = Date.now();
  const errors = [];
  const c = new Checks(`mp-${mode}`);
  const H = await openPlayer(browser, 'host', errors);
  const C = await openPlayer(browser, 'client', errors);
  const host = new Driver(H.page, mode, HOST_SEAT);
  const client = new Driver(C.page, mode, CLIENT_SEAT);
  const tag = mode === 'base' ? 'base' : 'bw';
  host.tag = `${tag}-host`; client.tag = `${tag}-client`;
  // Single-player usability checks (layout, responsive…) are covered by test-usability.
  host.firstPlanningChecked = client.firstPlanningChecked = true;
  host.c = client.c = c;
  const shot = async (name) => { await host.shot(name); await client.shot(name); };
  try {
    const { stage1Pick } = await startOnlineGame({ H, C, host, client, c, mode, shot });
    await shot('game-start');

    // Interleaved loop: each browser does what its human would do with what's on screen.
    const st = { clientOrders: 0, clientDecisions: 0, clientCombat: 0, hostWaitSeen: false, hostSawClientOrder: false,
      hostExec: 0, hostRegroup: 0, clientWaitExec: false, clientSawAiCombatHidden: true };
    const startRound = (await snapshot(H.page)).round || 1;
    const deadline = Date.now() + BUDGET_MS;
    let lastSig = ''; let same = 0;
    while (Date.now() < deadline) {
      const hs = await snapshot(H.page);
      const cs = await snapshot(C.page);
      if (hs.gameOver) { log('game over'); break; }
      const hostDecisionOpen = hs.cwDecision || hs.exec || hs.pill;
      if (hs.round >= startRound + ROUNDS && hs.phase === 'planning' && !hostDecisionOpen && !cs.exec && !cs.cwDecision) break;
      const sig = (await signature(H.page)) + '§' + (await signature(C.page));
      if (sig === lastSig) same++; else { same = 0; lastSig = sig; }
      if (same >= 10) { await shot('stuck'); c.record('Online game never gets stuck', false, `host r${hs.round} ${hs.phase} / client r${cs.round} ${cs.phase}`); break; }
      const alt = same >= 3;

      const hostWaiting = await H.page.locator('.phase-controls ~ .hint, .center-column > .hint', { hasText: `Waiting for ${CLIENT_SEAT} to decide` }).count();
      if (hostWaiting && !st.hostWaitSeen) { st.hostWaitSeen = true; await shot('host-waits-for-client'); }

      // Client acts on its own decisions / turn. State arrives asynchronously over the network, so an
      // element can vanish between the snapshot and the click: that's a no-op, retried next loop.
      await safe('client', async () => {
      if (cs.pill && !cs.cw) { await C.page.locator('.cw-minipill').click(); }
      else if (cs.cwDecision) { st.clientCombat++; if (st.clientCombat === 1) await shot('client-combat'); await client.answerCombat(alt); }
      else if (cs.cw && cs.cwClose) { await C.page.locator('.cw-window .cw-header button', { hasText: 'Close' }).click(); }
      else if (cs.exec) { st.clientDecisions++; if (st.clientDecisions === 1) await shot('client-decision'); await client.answerDecision(alt); }
      else if (cs.toolbar) {
        const before = await chipOrderCount(H.page, CLIENT_SEAT);
        await client.planningTurn(alt);
        st.clientOrders++;
        const seen = await H.page.waitForFunction(([fid, n]) => {
          const chip = [...document.querySelectorAll('.turn-tracker .turn-chip')].find((x) => (x.textContent ?? '').replace('▶', '').trim().startsWith(fid));
          return !chip || chip.querySelectorAll(':scope > span:not(.turn-chip__none)').length > n;
        }, [CLIENT_SEAT, before], { timeout: 5000 }).then(() => true, () => false);
        if (seen) st.hostSawClientOrder = true;
      }
      });
      if (!cs.exec && !cs.cwDecision && (await C.page.getByText('Waiting for the host to run Execution').count())) st.clientWaitExec = true;

      // Host acts on its own decisions / turn and runs the flow.
      await safe('host', async () => {
      if (hs.pill && !hs.cw) { await H.page.locator('.cw-minipill').click(); }
      else if (hs.cwDecision) await host.answerCombat(alt);
      else if (hs.cw && hs.cwClose) await H.page.locator('.cw-window .cw-header button', { hasText: 'Close' }).click();
      else if (hs.exec) await host.answerDecision(alt);
      else if (hs.toolbar) await host.planningTurn(alt);
      else if (hs.runExec) { await H.page.getByRole('button', { name: /Run Execution/ }).click(); st.hostExec++; }
      else if (hs.runRegroup) { await H.page.getByRole('button', { name: /Run Regroup/ }).click(); st.hostRegroup++; }
      });

      await Promise.race([waitForChange(H.page, await signature(H.page), 1500), waitForChange(C.page, await signature(C.page), 1500)]);
    }
    await C.page.waitForTimeout(800);
    const hs = await snapshot(H.page); const cs = await snapshot(C.page);
    await shot('end');
    log(`rounds ${startRound}→${hs.round}; client orders ${st.clientOrders}, client decisions ${st.clientDecisions}, client combat ${st.clientCombat}; host exec ${st.hostExec}, regroup ${st.hostRegroup}`);
    c.record(`Played ${ROUNDS} online rounds (Planning → Execution → Regroup)`, hs.round - startRound >= ROUNDS || hs.gameOver, `round ${hs.round}`);
    c.record('Client: placed its own Planning orders via the UI', st.clientOrders > 0, `${st.clientOrders}`);
    c.record('Host: sees the client\'s orders on its turn tracker', st.hostSawClientOrder);
    c.record('Client: sees "waiting for the host to run Execution" when planning ends', st.clientWaitExec);
    c.record('Host: Execution pauses with "Waiting for tassadar to decide…"', st.hostWaitSeen);
    c.record('Client: answered its own Execution decisions remotely', st.clientDecisions > 0, `${st.clientDecisions}`);
    if (st.clientCombat > 0) c.record('Client: played its own combat decisions remotely', true, `${st.clientCombat}`);
    else c.skip('Client: played its own combat decisions remotely', 'no battle involved Tassadar (seed-dependent)');
    c.record('Both browsers show the same round and phase', hs.round === cs.round && hs.phase === cs.phase, `host r${hs.round} ${hs.phase} / client r${cs.round} ${cs.phase}`);
    const boardsMatch = await (async () => {
      const read = (p) => p.evaluate(() => [...document.querySelectorAll('.board-panel .unit-count-badge')].map((e) => e.textContent).join('|')
        + '#' + [...document.querySelectorAll('.board-panel .planet-sprite__label-base')].map((e) => e.getAttribute('title')).join('|'));
      return (await read(H.page)) === (await read(C.page));
    })();
    c.record('Both browsers show the same board (units + bases)', boardsMatch);

    // Leaving: the client clicks "Leave game"; it returns to the main menu and the host's seat goes back to AI.
    await C.page.locator('.net-panel').getByRole('button', { name: 'Leave game' }).click();
    const menu = await C.page.getByRole('button', { name: /Join online game/ }).waitFor({ timeout: 5000 }).then(() => true, () => false);
    c.record('Client: "Leave game" returns to the main menu', menu);
    if (!menu) await client.shot('leave-failed').catch(() => {});
    const back = await H.page.waitForFunction(() => {
      const r = [...document.querySelectorAll('.net-seat-row')].find((x) => /Tassadar/.test(x.textContent ?? ''));
      return r && !/Remote/.test(r.querySelector('.net-seat-who')?.textContent ?? '');
    }, null, { timeout: 30_000 }).then(() => true, () => false);
    c.record('Host: seat returns to AI after the client leaves', back);
    await host.shot('after-disconnect');
  } catch (err) {
    c.record('Script ran to completion without a crash', false, err.message.split('\n')[0]);
    await shot('crash').catch(() => {});
  }
  c.record('No page errors / console errors (both browsers)', errors.length === 0, errors.slice(0, 3).join(' || '));
  await H.ctx.close().catch(() => {});
  await C.ctx.close().catch(() => {});
  return { mode, c, seed: host.seed, ms: Date.now() - t0 };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch((e) => { console.error(e); process.exit(1); });
