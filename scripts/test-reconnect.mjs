/**
 * Real-browser reconnection E2E over the PeerJS relay: host (Jim Raynor) + remote client
 * (Tassadar). Scenarios, in one game per mode:
 *   1. Network cut: the client's JS is paused (CDP Debugger.pause) so it stops
 *      answering heartbeats. The host must mark the seat disconnected, let the AI play it, and
 *      keep the game moving (never "Waiting for tassadar…").
 *   2. The connection comes back (page unfrozen): the client notices the silent host, reconnects
 *      on its own and gets its seat back; it plays its own decisions again.
 *   3. Reload: the tab rejoins the same game automatically as the same player.
 *   4. Tab closed, new tab, join again with the code: same player id → seat restored.
 *
 * Usage: npm run dev (port 5175), then `npm run test:reconnect`.
 * Env: MODES=base,base+bw  SEED=n  HEADED=1  BASE_URL=…
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { Driver } from './test-usability.mjs';
import { Checks, snapshot, signature, waitForChange } from './usability/helpers.mjs';
import { openPlayer, startOnlineGame } from './test-multiplayer.mjs';

const HEADLESS = !process.env.HEADED;
const MODES = (process.env.MODES ?? 'base,base+bw').split(',').map((s) => s.trim()).filter(Boolean);
const SHOT_DIR = process.env.SHOT_DIR ?? path.resolve('test-results', 'reconnect');
fs.mkdirSync(SHOT_DIR, { recursive: true });
const CLIENT_SEAT = 'tassadar';
const log = (...a) => console.log('   ', ...a);

async function safe(fn) {
  try { await fn(); } catch (e) { if (!/Timeout|detached|not attached|Target closed|closed/i.test(e.message)) throw e; }
}

/** One UI action for the host (always) and the client (when `withClient`). */
async function step(H, host, C, client, withClient, alt = false) {
  const hs = await snapshot(H.page);
  const cs = withClient ? await snapshot(C.page) : null;
  let clientActed = false;
  if (cs) await safe(async () => {
    if (cs.pill && !cs.cw) await C.page.locator('.cw-minipill').click();
    else if (cs.cwDecision) { await client.answerCombat(alt); clientActed = true; }
    else if (cs.cw && cs.cwClose) await C.page.locator('.cw-window .cw-header button', { hasText: 'Close' }).click();
    else if (cs.exec) { await client.answerDecision(alt); clientActed = true; }
    else if (cs.toolbar) { await client.planningTurn(alt); clientActed = true; }
  });
  await safe(async () => {
    if (hs.pill && !hs.cw) await H.page.locator('.cw-minipill').click();
    else if (hs.cwDecision) await host.answerCombat(alt);
    else if (hs.cw && hs.cwClose) await H.page.locator('.cw-window .cw-header button', { hasText: 'Close' }).click();
    else if (hs.exec) await host.answerDecision(alt);
    else if (hs.toolbar) await host.planningTurn(alt);
    else if (hs.runExec) await H.page.getByRole('button', { name: /Run Execution/ }).click();
    else if (hs.runRegroup) await H.page.getByRole('button', { name: /Run Regroup/ }).click();
  });
  await waitForChange(H.page, await signature(H.page), 1200);
  return { hs, clientActed };
}

/** Plays until `done()` (checked each step) or the budget runs out; returns whether it finished. */
async function playUntil(H, host, C, client, withClient, done, budgetMs, onStep) {
  const deadline = Date.now() + budgetMs; let same = 0; let last = '';
  while (Date.now() < deadline) {
    if (await done()) return true;
    const sig = await signature(H.page);
    same = sig === last ? same + 1 : 0; last = sig;
    const r = await step(H, host, C, client, withClient, same >= 3);
    if (r.hs.gameOver) return 'game-over';
    await onStep?.(r);
  }
  return await done();
}

const seatRow = (page) => page.locator('.net-seat-row', { hasText: 'Tassadar' }).locator('.net-seat-who');
const seatText = async (page) => ((await seatRow(page).textContent().catch(() => '')) ?? '').trim();
const waitSeat = (page, re, timeout) => page.waitForFunction((src) => {
  const r = [...document.querySelectorAll('.net-seat-row')].find((x) => /Tassadar/.test(x.textContent ?? ''));
  return !!r && new RegExp(src).test(r.querySelector('.net-seat-who')?.textContent ?? '');
}, re.source, { timeout }).then(() => true, () => false);
const hostWaitsForClient = (H) => H.page.locator('.hint', { hasText: `Waiting for ${CLIENT_SEAT} to decide` }).count();

async function runMode(browser, mode) {
  console.log(`\n🔌 Reconnect E2E — ${mode}`);
  const t0 = Date.now();
  const errors = [];
  const c = new Checks(`reconnect-${mode}`);
  const H = await openPlayer(browser, 'host', errors);
  let C = await openPlayer(browser, 'client', errors);
  const host = new Driver(H.page, mode, 'raynor');
  let client = new Driver(C.page, mode, CLIENT_SEAT);
  const tag = mode === 'base' ? 'base' : 'bw';
  host.tag = `${tag}-host`; client.tag = `${tag}-client`;
  host.firstPlanningChecked = client.firstPlanningChecked = true;
  host.c = client.c = c;
  const shot = async (name) => { await host.shot(name).catch(() => {}); await client.shot(name).catch(() => {}); };
  try {
    const { code } = await startOnlineGame({ H, C, host, client, c, mode, shot });

    // Warm-up: the client places at least one order of its own.
    let clientMoves = 0;
    await playUntil(H, host, C, client, true, async () => clientMoves > 0, 90_000, (r) => { if (r.clientActed) clientMoves++; });
    c.record('Warm-up: the client plays its own seat', clientMoves > 0);

    // 1. Network cut.
    const cdp = await C.ctx.newCDPSession(C.page);
    await cdp.send('Debugger.enable');
    await cdp.send('Debugger.pause');
    log('client frozen (no heartbeats)');
    const dropped = await waitSeat(H.page, /disconnected/, 25_000);
    c.record('Cut: the host marks the seat "disconnected — AI playing"', dropped, await seatText(H.page));
    await H.page.screenshot({ path: path.join(SHOT_DIR, `${tag}-host-seat-dropped.png`) }).catch(() => {});
    const r0 = (await snapshot(H.page)).round;
    let waited = 0;
    const advanced = await playUntil(H, host, C, client, false, async () => (await snapshot(H.page)).round > r0, 150_000,
      async () => { if (await hostWaitsForClient(H)) waited++; });
    c.record('Cut: the game keeps going with the AI on the dropped seat (a full round)', advanced === true || advanced === 'game-over',
      `round ${r0}→${(await snapshot(H.page)).round}`);
    c.record('Cut: the host never waits for the disconnected player', waited <= 1, `${waited} waiting steps`);

    // 2. Connection back.
    await cdp.send('Debugger.resume');
    await cdp.send('Debugger.disable');
    log('client unfrozen');
    const sawBanner = await C.page.locator('.net-reconnecting').waitFor({ timeout: 15_000 }).then(() => true, () => false);
    c.record('Back: the client shows "reconnecting… the AI plays your seat"', sawBanner);
    if (sawBanner) await client.shot('reconnecting');
    const back = await waitSeat(H.page, /^Remote$/, 45_000);
    c.record('Back: the client reconnects by itself and the host returns the seat', back, await seatText(H.page));
    const bannerGone = await C.page.locator('.net-reconnecting').waitFor({ state: 'detached', timeout: 15_000 }).then(() => true, () => false);
    c.record('Back: the reconnect banner goes away', bannerGone);
    const sameRound = await C.page.waitForFunction((r) => {
      const s = window.__sctbg?.game; return !!s && s.round === r;
    }, (await snapshot(H.page)).round, { timeout: 15_000 }).then(() => true, () => false);
    c.record('Back: the client is resynced to the host\'s round', sameRound);
    clientMoves = 0;
    const played = await playUntil(H, host, C, client, true, async () => clientMoves > 0, 150_000, (r) => { if (r.clientActed) clientMoves++; });
    c.record('Back: the client plays its own decisions again', played === true, `${clientMoves}`);
    await shot('after-reconnect');

    // 3. Reload.
    await C.page.reload({ waitUntil: 'domcontentloaded' });
    const replay = await C.page.waitForSelector('.play-screen', { timeout: 30_000 }).then(() => true, () => false);
    c.record('Reload: the tab rejoins the game automatically', replay);
    c.record('Reload: its own faction panel is still marked as yours', (await C.page.locator('.faction-panel.is-human').count()) === 1);
    c.record('Reload: the host shows the seat connected', await waitSeat(H.page, /^Remote$/, 20_000), await seatText(H.page));

    // 4. Tab closed, new tab, join again with the code.
    await C.page.close();
    c.record('Closed tab: the host marks the seat disconnected', await waitSeat(H.page, /disconnected/, 25_000), await seatText(H.page));
    const page2 = await C.ctx.newPage();
    page2.setDefaultTimeout(5_000);
    page2.on('pageerror', (e) => errors.push(`client2 pageerror: ${e.message}`));
    C = { ctx: C.ctx, page: page2 };
    client = new Driver(page2, mode, CLIENT_SEAT);
    client.tag = `${tag}-client2`; client.firstPlanningChecked = true; client.c = c;
    await page2.goto(process.env.BASE_URL ?? 'http://localhost:5175', { waitUntil: 'domcontentloaded' });
    await page2.getByRole('button', { name: /Join online game/ }).click();
    await page2.getByPlaceholder('e.g. Jim').fill('Remote');
    await page2.getByPlaceholder('ABCDE').fill(code);
    await page2.getByRole('button', { name: 'Connect' }).click();
    const rejoin = await page2.waitForSelector('.play-screen', { timeout: 30_000 }).then(() => true, () => false);
    c.record('New tab: joining with the same code returns to the game', rejoin);
    c.record('New tab: same player → the seat is restored', await waitSeat(H.page, /^Remote$/, 20_000)
      && (await page2.locator('.faction-panel.is-human').count()) === 1, await seatText(H.page));
    clientMoves = 0;
    const played2 = await playUntil(H, host, C, client, true, async () => clientMoves > 0, 150_000, (r) => { if (r.clientActed) clientMoves++; });
    c.record('New tab: the client keeps playing', played2 === true || played2 === 'game-over');
    await shot('end');
  } catch (err) {
    c.record('Script ran to completion without a crash', false, err.message.split('\n')[0]);
    await shot('crash');
  }
  const real = errors.filter((e) => !/WebRTC|peer|Lost connection|Could not connect|ERR_INTERNET_DISCONNECTED|negotiation/i.test(e));
  c.record('No page errors / unexpected console errors', real.length === 0, real.slice(0, 3).join(' || '));
  await H.ctx.close().catch(() => {});
  await C.ctx.close().catch(() => {});
  return { mode, c, ms: Date.now() - t0 };
}

async function main() {
  const browser = await chromium.launch({ headless: HEADLESS });
  const results = [];
  try { for (const mode of MODES) results.push(await runMode(browser, mode)); } finally { await browser.close(); }
  console.log('\n📋 SUMMARY');
  let failed = 0;
  for (const { mode, c, ms } of results) {
    const n = c.counts(); failed += n.fail;
    console.log(`\n  ${mode} (${(ms / 1000).toFixed(1)}s): ${n.pass} passed, ${n.fail} failed, ${n.skip} skipped`);
    for (const [name, r] of c.results) console.log(`    ${r.status === 'pass' ? '✅' : r.status === 'fail' ? '❌' : '⏭️ '} ${name}${r.detail ? ` — ${r.detail}` : ''}`);
  }
  console.log(failed === 0 ? '\n🎉 All reconnect checks passed!' : `\n⚠️  ${failed} reconnect check(s) failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
