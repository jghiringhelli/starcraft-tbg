/**
 * Real-browser host-migration E2E over the PeerJS relay: host (Jim Raynor) + remote client
 * (Tassadar). In one game per mode:
 *   1. Play until the Execution phase is paused on the CLIENT's decision.
 *   2. The host's tab reloads (the host is gone): the client takes the game over as the new host,
 *      rebuilding the paused session from the journal — the same decision is still pending.
 *   3. The reloaded former host rejoins as a client under its old id and gets its seat back.
 *   4. The game goes on with the roles swapped (a full round).
 *
 * Usage: npm run dev (port 5175), then `npm run test:migration`.
 * Env: MODES=base,base+bw  HEADED=1  BASE_URL=…
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { Driver } from './test-usability.mjs';
import { Checks, snapshot, signature, waitForChange } from './usability/helpers.mjs';
import { openPlayer, startOnlineGame } from './test-multiplayer.mjs';

const HEADLESS = !process.env.HEADED;
const MODES = (process.env.MODES ?? 'base,base+bw').split(',').map((s) => s.trim()).filter(Boolean);
const SHOT_DIR = process.env.SHOT_DIR ?? path.resolve('test-results', 'migration');
fs.mkdirSync(SHOT_DIR, { recursive: true });
const log = (...a) => console.log('   ', ...a);

async function safe(fn) {
  try { await fn(); } catch (e) { if (!/Timeout|detached|not attached|Target closed|closed/i.test(e.message)) throw e; }
}

/** One UI action: the authoritative side `A` always, the other side `B` per `bMay`. */
async function step(A, a, B, b, bMay, alt = false) {
  const as = await snapshot(A.page);
  const bs = await snapshot(B.page);
  let bActed = false;
  await safe(async () => {
    if (bs.pill && !bs.cw && bMay !== 'planning') await B.page.locator('.cw-minipill').click();
    else if (bs.cwDecision && bMay === 'all') { await b.answerCombat(alt); bActed = true; }
    else if (bs.cw && bs.cwClose) await B.page.locator('.cw-window .cw-header button', { hasText: 'Close' }).click();
    else if (bs.exec && bMay === 'all') { await b.answerDecision(alt); bActed = true; }
    else if (bs.toolbar) { await b.planningTurn(alt); bActed = true; }
  });
  await safe(async () => {
    if (as.pill && !as.cw) await A.page.locator('.cw-minipill').click();
    else if (as.cwDecision) await a.answerCombat(alt);
    else if (as.cw && as.cwClose) await A.page.locator('.cw-window .cw-header button', { hasText: 'Close' }).click();
    else if (as.exec) await a.answerDecision(alt);
    else if (as.toolbar) await a.planningTurn(alt);
    else if (as.runExec) await A.page.getByRole('button', { name: /Run Execution/ }).click();
    else if (as.runRegroup) await A.page.getByRole('button', { name: /Run Regroup/ }).click();
  });
  await waitForChange(A.page, await signature(A.page), 1200);
  return { as, bActed };
}

async function playUntil(A, a, B, b, bMay, done, budgetMs) {
  const deadline = Date.now() + budgetMs; let same = 0; let last = '';
  while (Date.now() < deadline) {
    if (await done()) return true;
    const sig = await signature(A.page);
    same = sig === last ? same + 1 : 0; last = sig;
    const r = await step(A, a, B, b, bMay, same >= 3);
    if (r.as.gameOver) return 'game-over';
  }
  return await done();
}

const role = (page) => page.evaluate(() => window.__sctbg?.role ?? null).catch(() => null);
const phase = (page) => page.evaluate(() => window.__sctbg?.game?.phase ?? null).catch(() => null);
/** The pending decision this page shows (dialog prompt or combat window title), if any. */
const pendingText = (page) => page.evaluate(() => {
  const d = document.querySelector('.dlg-window .execution-decision, .cw-window .cw-decision');
  return d ? (d.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) : '';
}).catch(() => '');

async function runMode(browser, mode) {
  console.log(`\n👑 Host-migration E2E — ${mode}`);
  const t0 = Date.now();
  const errors = [];
  const c = new Checks(`migration-${mode}`);
  const H = await openPlayer(browser, 'host', errors);
  const C = await openPlayer(browser, 'client', errors);
  const host = new Driver(H.page, mode, 'raynor');
  const client = new Driver(C.page, mode, 'tassadar');
  const tag = mode === 'base' ? 'base' : 'bw';
  host.tag = `${tag}-host`; client.tag = `${tag}-client`;
  host.firstPlanningChecked = client.firstPlanningChecked = true;
  host.c = client.c = c;
  const shot = async (name) => { await host.shot(name).catch(() => {}); await client.shot(name).catch(() => {}); };
  try {
    await startOnlineGame({ H, C, host, client, c, mode, shot });

    // 1. Execution paused on the client's decision (the client only places its orders meanwhile).
    const reached = await playUntil(H, host, C, client, 'planning', async () => {
      if ((await phase(H.page)) !== 'execution' && !(await H.page.locator('.hint', { hasText: 'Waiting for tassadar to decide' }).count())) return false;
      return !!(await pendingText(C.page));
    }, 240_000);
    c.record('Execution paused on the client\'s decision', reached === true);
    const before = await pendingText(C.page);
    log(`pending on the client: ${before.slice(0, 90)}…`);
    await shot('before-host-loss');

    // 2. The host's tab reloads → it is gone; the client takes over.
    await H.page.reload({ waitUntil: 'domcontentloaded' });
    log('host reloaded');
    const tookOver = await C.page.waitForFunction(() => window.__sctbg?.role === 'host', null, { timeout: 60_000 }).then(() => true, () => false);
    c.record('The client takes the game over as the new host', tookOver);
    const after = tookOver ? await C.page.waitForFunction(() => !!document.querySelector('.dlg-window .execution-decision, .cw-window .cw-decision'), null, { timeout: 10_000 })
      .then(() => pendingText(C.page), () => '') : '';
    c.record('The paused session is rebuilt: the same decision is still pending', !!before && after === before, after.slice(0, 90));
    await client.shot('took-over');

    // 3. The former host rejoins as a client and gets its seat back.
    const rejoined = await H.page.waitForFunction(() => window.__sctbg?.role === 'client' && !!window.__sctbg?.game, null, { timeout: 90_000 }).then(() => true, () => false);
    c.record('The reloaded former host rejoins as a client', rejoined);
    const seatBack = await H.page.waitForFunction(() => document.querySelectorAll('.faction-panel.is-human').length === 1, null, { timeout: 20_000 }).then(() => true, () => false);
    c.record('…and its seat is handed back to it', seatBack);
    await host.shot('rejoined');

    // 4. Roles swapped: the new host drives, the former host plays its own seat — a full round.
    const r0 = (await snapshot(C.page)).round;
    let hostActed = 0;
    const deadline = Date.now() + 180_000; let same = 0; let last = ''; let over = false;
    while (Date.now() < deadline) {
      if ((await snapshot(C.page)).round > r0 && hostActed > 0) break;
      const sig = await signature(C.page); same = sig === last ? same + 1 : 0; last = sig;
      const r = await step(C, client, H, host, 'all', same >= 3);
      if (r.bActed) hostActed++;
      if (r.as.gameOver) { over = true; break; }
    }
    const r1 = (await snapshot(C.page)).round;
    c.record('The game goes on under the new host (a full round)', over || r1 > r0, `round ${r0}→${r1}`);
    c.record('The former host plays its own decisions as a client', over || hostActed > 0, `${hostActed}`);
    const same2 = await H.page.waitForFunction((r) => window.__sctbg?.game?.round === r, (await snapshot(C.page)).round, { timeout: 15_000 }).then(() => true, () => false);
    c.record('Both browsers agree on the round', same2);
    await shot('end');
  } catch (err) {
    c.record('Script ran to completion without a crash', false, err.message.split('\n')[0]);
    await shot('crash');
  }
  const real = errors.filter((e) => !/WebRTC|peer|Lost connection|Could not connect|ERR_INTERNET_DISCONNECTED|negotiation|Could not reach|unavailable-id|is taken/i.test(e));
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
  console.log(failed === 0 ? '\n🎉 All migration checks passed!' : `\n⚠️  ${failed} migration check(s) failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
