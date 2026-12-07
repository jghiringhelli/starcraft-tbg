#!/usr/bin/env node
/**
 * End-to-end usability test: drives the web UI exactly like a human player would (clicks only —
 * no engine calls, no localStorage tricks) for each game mode:
 *   1. landing → Solo → setup screen (mode, factions, own seat, BW Stage I Leadership card)
 *   2. interactive galaxy setup (pick hand planet, place it on a grid cell + orientation, base + base area,
 *      z-axis route by clicking two planets)
 *   3. ROUNDS full rounds: Planning via the action toolbar ("pick an action, then click a
 *      planet"), the order matrix and the per-planet order menu; Execution answering every
 *      ExecutionDecisionPanel / CombatWindow decision; Regroup and its choices.
 * Along the way it asserts the QoL expectations a human player has (see the check names).
 *
 * Run:  npm run test:usability        (BASE_URL defaults to http://localhost:5175)
 * Env:  HEADED=1, MODES=base,base+bw, ROUNDS=2, SEED=12345, SHOT_DIR=<screenshot folder>
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {
  Checks, INIT_SCRIPT, BW_UNIT_TYPES, snapshot, signature, waitForChange, clickPlanetCard, planetNameOf, chipOrderCount,
} from './usability/helpers.mjs';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:5175';
const HEADLESS = !process.env.HEADED;
const MODES = (process.env.MODES ?? 'base,base+bw').split(',').map((s) => s.trim()).filter(Boolean);
const ROUNDS = Number(process.env.ROUNDS ?? 2);
const SEED = process.env.SEED ? Number(process.env.SEED) : undefined;
const HUMAN = 'raynor';
const SHOT_DIR = process.env.SHOT_DIR
  ?? 'C:\\Users\\JC\\.copilot\\session-state\\47ddfb59-5454-428a-b99c-4048128e743a\\files\\usability';
const MODE_BUDGET_MS = Number(process.env.MODE_BUDGET_MS ?? 150_000);

fs.mkdirSync(SHOT_DIR, { recursive: true });

const log = (...a) => console.log('   ', ...a);

export class Driver {
  constructor(page, mode, human = HUMAN) {
    this.page = page;
    this.human = human;
    this.mode = mode;
    this.tag = mode === 'base' ? 'base' : 'bw';
    this.c = new Checks(mode);
    this.shots = [];
    this.errors = [];
    this.stats = {
      galaxyPlacements: 0, toolbar: 0, matrix: 0, menu: 0, decisions: {}, combat: {}, executions: 0, regroups: 0,
      battlesSeen: 0, buildOptionsSeen: new Set(), stuckBreaks: 0,
    };
    this.firstPlanningChecked = false;
    this.minimizeChecked = false;
    this.orderMenuBtnChecked = false;
    this.disarmChecked = false;
    this.placementIdx = 0;
    this.shotKinds = new Set();
  }

  async shot(name) {
    const file = path.join(SHOT_DIR, `${this.tag}-${String(this.shots.length).padStart(2, '0')}-${name}.png`);
    try { await this.page.screenshot({ path: file }); this.shots.push(file); } catch { /* page closing */ }
    return file;
  }
  async shotOnce(kind, name = kind) { if (!this.shotKinds.has(kind)) { this.shotKinds.add(kind); await this.shot(name); } }

  // Vite error overlay (another engineer mid-edit): wait for HMR to clear it, else reload and
  // resume the autosaved game from the launcher, like a player would.
  async guardOverlay() {
    const page = this.page;
    if (!(await page.$('vite-error-overlay'))) return;
    log('⚠️  Vite error overlay detected — waiting for the app to recover…');
    await this.shot('vite-overlay');
    try {
      await page.waitForFunction(() => !document.querySelector('vite-error-overlay'), null, { timeout: 45_000 });
      return;
    } catch { /* still broken */ }
    for (let i = 0; i < 6; i++) {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(3000);
      if (!(await page.$('vite-error-overlay'))) break;
      await page.waitForTimeout(10_000);
    }
    const resume = page.locator('button', { hasText: 'Resume saved game' });
    if (await resume.count()) await resume.first().click();
  }

  // ---------------------------------------------------------------- setup screen
  async setup() {
    const { page, c } = this;
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.setup-screen, vite-error-overlay', { timeout: 30_000 });
    await this.guardOverlay();
    const solo = page.getByRole('button', { name: /Solo \(hotseat/ });
    const host = page.getByRole('button', { name: /Host online game/ });
    const join = page.getByRole('button', { name: /Join online game/ });
    c.record('Landing: Solo / Host / Join buttons', (await solo.count()) === 1 && (await host.count()) === 1 && (await join.count()) === 1);
    await solo.click();
    await page.waitForSelector('.mode-card');

    c.record('Setup: 2 mode cards (Base vs Base+BW)', (await page.locator('.mode-card').count()) === 2);
    c.record('Setup: 6 faction toggles', (await page.locator('.faction-toggle').count()) === 6);
    c.record('Setup: 4 factions pre-selected by default', (await page.locator('.faction-toggle.is-on').count()) === 4);

    const modeTitle = this.mode === 'base' ? 'Base game only' : 'Base + Brood War expansion';
    await page.locator('.mode-card', { hasText: modeTitle }).click();
    c.record('Setup: clicked mode card shows selected state',
      (await page.locator('.mode-card--selected', { hasText: modeTitle }).count()) === 1);

    // Factions: make sure Jim Raynor is in, and exercise a toggle (add Kerrigan, remove her again).
    const raynorToggle = page.locator('.faction-toggle', { hasText: 'Jim Raynor' });
    if (!(await raynorToggle.getAttribute('class')).includes('is-on')) await raynorToggle.locator('input').check();
    const offName = (await page.locator('.faction-toggle:not(.is-on) .faction-toggle__name').first().textContent())?.trim();
    const extra = page.locator('.faction-toggle', { hasText: offName ?? '' });
    if (offName) {
      await extra.locator('input').click();
      const n5 = await page.locator('.faction-toggle.is-on').count();
      await extra.locator('input').click();
      const n4 = await page.locator('.faction-toggle.is-on').count();
      c.record('Setup: faction toggles add/remove seats', n5 === 5 && n4 === 4, `5→${n5}, 4→${n4}`);
    }

    // Own seat.
    const seatRadio = page.locator('.radio-group .radio-row', { hasText: 'Jim Raynor' }).locator('input[type=radio]');
    await seatRadio.check();
    c.record('Setup: own-seat radio selectable (Raynor)', await seatRadio.isChecked());

    // BW: Stage I Leadership card (only offered in base+bw).
    const lead = page.locator('section.panel', { hasText: 'Leadership Card — Stage I' });
    if (this.mode === 'base') {
      c.record('Setup: no Stage I Leadership choice in base mode', (await lead.count()) === 0);
    } else {
      const radios = lead.locator('input[type=radio]');
      const n = await radios.count();
      c.record('Setup: Stage I Leadership choices offered in BW', n >= 2, `${n} cards`);
      if (n >= 2) {
        await radios.nth(1).check();
        this.leadershipPick = (await lead.locator('.radio-row').nth(1).locator('strong').textContent())?.trim();
        log(`Stage I Leadership pick: ${this.leadershipPick}`);
      }
    }

    if (SEED !== undefined) await page.locator('.seed-input').fill(String(SEED));
    this.seed = await page.locator('.seed-input').inputValue();
    log(`seed ${this.seed}`);
    await this.shot('setup');
    const start = page.getByRole('button', { name: 'Start Game' });
    c.record('Setup: Start Game button enabled', await start.isEnabled());
    await start.click();
    await page.waitForSelector('.board-panel', { timeout: 15_000 });
  }

  // ---------------------------------------------------------------- galaxy setup
  async galaxySetup() {
    const { page, c } = this;
    const onGalaxy = (await page.locator('.app-header .subtitle', { hasText: 'Setting Up the Galaxy' }).count()) > 0;
    c.record('Galaxy setup screen shown after Start', onGalaxy);
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      await this.guardOverlay();
      const sig = await signature(page);
      const r = await this.galaxyStep();
      if (r === 'done' || r === 'fail') break;
      if (r === 'idle') { await waitForChange(page, sig, 2000); continue; }
      if (!(await waitForChange(page, sig, 5000))) {
        await this.shot('galaxy-stuck');
        c.record('Galaxy setup progresses after each click', false, `stuck at "${this.g.h3}"`);
        break;
      }
    }
    await this.galaxyChecks();
  }

  galaxyState() {
    if (!this.g) this.g = { basePlaced: false, zaxisPlaced: false, connectClicks: 0, h3: '' };
    return this.g;
  }

  // One galaxy-setup decision for this browser's seat, if it's its turn:
  // 'done' (main screen reached) | 'acted' | 'idle' (not our turn) | 'fail'.
  async galaxyStep() {
    const { page, c } = this;
    const g = this.galaxyState();
    if (await page.$('.play-screen')) return 'done';
    const ctrl = page.locator('.galaxy-setup-controls');
    if ((await ctrl.count()) === 0) return 'idle';
    const h3 = ((await ctrl.locator('h3').first().textContent()) ?? '').trim();
    g.h3 = h3;

    if (h3.startsWith('Emperor Arcturus')) {
      await ctrl.getByRole('button', { name: /Draw randomly|Take these/ }).click();
    } else if (h3.startsWith('Choose a planet')) {
      if ((await ctrl.locator('.galaxy-hand .planet-card--selected').count()) === 0) {
        await ctrl.locator('.galaxy-hand .planet-card').first().locator('div').first().click();
        await page.waitForSelector('.galaxy-setup-controls button.primary');
        await this.shotOnce('galaxy-hand-selected');
      }
      const place = ctrl.locator('button.primary', { hasText: /^Place / });
      if (!(await place.isEnabled())) {
        // Place the tile on the table grid: click a legal empty cell (adjacent to the galaxy
        // with a slot facing a placed tile), then pick an orientation. The routes it forces
        // are shown on each orientation button.
        const cell = page.locator('.galaxy-grid__cell--candidate');
        c.record('Galaxy: the table grid offers legal cells for the tile', (await cell.count()) > 0, `${await cell.count()} cells`);
        await cell.first().dispatchEvent('click');
        g.connectClicks++;
        const rots = ctrl.locator('.galaxy-rot-option');
        await rots.first().waitFor({ timeout: 3000 }).catch(() => {});
        c.record('Galaxy: a chosen cell lists its legal orientations and the routes each forces',
          (await rots.count()) > 0 && /connects to/.test((await rots.first().textContent()) ?? ''));
        await this.shotOnce('galaxy-grid-cell');
        if ((await rots.count()) > 1) { await rots.last().click(); g.connectClicks++; }
        c.record('Galaxy: choosing cell + orientation enables Place', await place.isEnabled());
        if (!(await place.isEnabled())) { await this.shot('galaxy-place-failed'); return 'fail'; }
      }
      const baseBox = ctrl.locator('.galaxy-base-toggle input');
      if (!g.basePlaced && (await baseBox.count()) && !(await baseBox.isDisabled()) && !(await baseBox.isChecked())) await baseBox.check();
      const areaOpts = ctrl.locator('.galaxy-base-area-option input');
      if ((await areaOpts.count()) > 0) {
        c.record('Galaxy: base-area picker lists the planet\'s areas', (await areaOpts.count()) >= 2, `${await areaOpts.count()} areas`);
        await areaOpts.last().check();
        await this.shotOnce('galaxy-base-area');
        g.basePlaced = true;
      }
      await place.click();
      this.stats.galaxyPlacements++;
    } else if (h3.startsWith('Place your z-axis')) {
      // Only planets with a free navigation-route slot are clickable; the first end then drops
      // out of the clickable set, so the second end is re-queried after the first click.
      const cards = () => page.locator('.board-panel .planet-card--positioned.planet-card--clickable');
      await this.shotOnce('galaxy-zaxis');
      await clickPlanetCard(cards().first());
      await page.locator('.galaxy-setup-controls', { hasText: 'First end:' }).waitFor({ timeout: 3000 }).catch(() => {});
      c.record('Galaxy: z-axis first end registers on click', (await page.locator('.galaxy-setup-controls', { hasText: 'First end:' }).count()) > 0);
      await clickPlanetCard(cards().last());
      g.zaxisPlaced = true;
    } else return 'idle';
    return 'acted';
  }

  async galaxyChecks() {
    const { page, c } = this;
    const g = this.galaxyState();
    log(`galaxy: ${this.stats.galaxyPlacements} planet placements, ${g.connectClicks} cell/orientation clicks`);
    c.record('Galaxy: human placed planets by clicking (2 rounds)', this.stats.galaxyPlacements >= 2, `${this.stats.galaxyPlacements} placed`);
    c.record('Galaxy: human placed own base (checkbox + area)', g.basePlaced);
    await page.waitForSelector('.play-screen', { timeout: 15_000 }).catch(() => {});
    // p.9 step 5: with no two planets holding a free navigation-route slot the route returns to
    // the box (nothing to click); Kerrigan's Glimpse the Future may also place it for this seat.
    const zaxisBy = await page.evaluate((seat) => {
      const msgs = (window.__sctbg?.game?.log ?? []).map((e) => e.msg);
      if (msgs.some((m) => m.includes(`for ${seat} places a z-axis route`))) return 'glimpse';
      if (msgs.some((m) => m.includes(`${seat}'s z-axis route returns to the box`))) return 'returned';
      return null;
    }, this.human).catch(() => null);
    c.record('Galaxy: human placed a z-axis route by clicking two planets (or it legally returned to the box)',
      g.zaxisPlaced || !!zaxisBy, `${g.zaxisPlaced ? 'clicked' : zaxisBy}`);
    c.record('Galaxy setup completes into the main game screen', !!(await page.$('.play-screen')));
    await this.shot('main-start');
  }

  // ---------------------------------------------------------------- main game loop
  async play() {
    const { page, c } = this;
    if (!(await page.$('.play-screen'))) return;
    const startRound = (await snapshot(page)).round || 1;
    const targetRound = startRound + ROUNDS;
    const deadline = Date.now() + MODE_BUDGET_MS;
    let lastSig = ''; let same = 0;
    while (Date.now() < deadline) {
      await this.guardOverlay();
      const s = await snapshot(page);
      if (!s.play) {
        if (s.resume) { log('app reloaded — resuming saved game'); await page.getByRole('button', { name: /Resume saved game/ }).click(); continue; }
        c.record('Game screen stays up during play', false, 'left play screen unexpectedly');
        await this.shot('lost-play-screen');
        break;
      }
      if (s.gameOver) { log('game over banner'); break; }
      const decisionOpen = s.cwDecision || s.exec || s.pill;
      if (s.round >= targetRound && s.phase === 'planning' && !decisionOpen) break;

      const sig = await signature(page);
      if (sig === lastSig) same++; else { same = 0; lastSig = sig; }
      if (same >= 8) {
        await this.shot('stuck');
        c.record('UI never gets stuck (every click advances the game)', false, `no progress after repeated clicks (round ${s.round}, ${s.phase})`);
        this.stats.stuckBreaks++;
        break;
      }
      const alt = same >= 3; // the same click did nothing — try an alternative option

      if (s.pill && !s.cw) {
        await page.locator('.cw-minipill').click();
      } else if (s.cwDecision) {
        await this.answerCombat(alt);
      } else if (s.cw && s.cwClose) {
        this.stats.battlesSeen++;
        await this.shotOnce('battle-review', 'battle-review');
        await page.locator('.cw-window .cw-header button', { hasText: 'Close' }).click();
      } else if (s.exec) {
        await this.answerDecision(alt);
      } else if (s.toolbar) {
        await this.planningTurn(alt);
      } else if (s.runExec) {
        await this.shotOnce(`planning-done-r${s.round}`);
        await page.getByRole('button', { name: /Run Execution/ }).click();
        this.stats.executions++;
      } else if (s.runRegroup) {
        await this.shotOnce(`execution-done-r${s.round}`);
        await page.getByRole('button', { name: /Run Regroup/ }).click();
        this.stats.regroups++;
      }
      await waitForChange(page, sig, 4000);
    }
    const end = await snapshot(page);
    await this.shot('end');
    const rounds = end.round - startRound;
    log(`rounds played: ${rounds} (round ${startRound} → ${end.round}); executions ${this.stats.executions}, regroups ${this.stats.regroups}`);
    c.record(`Played ${ROUNDS} full rounds via the UI (Planning → Execution → Regroup)`,
      rounds >= ROUNDS || end.gameOver, `reached round ${end.round}, phase ${end.phase}`);
    const kinds = Object.entries(this.stats.decisions).map(([k, n]) => `${k}×${n}`).join(', ');
    log(`decisions answered: ${kinds || 'none'}`);
    log(`combat decisions: ${Object.entries(this.stats.combat).map(([k, n]) => `${k}×${n}`).join(', ') || 'none'}`);
    c.record('Decision panels appear during Execution/Regroup and are answerable', Object.keys(this.stats.decisions).length > 0, kinds);
    if (!this.minimizeChecked) {
      c.skip('Combat window can be minimized to look at the board and restored',
        'no battle involving the human seat occurred in this game (seed-dependent)');
    }
    if (!this.handChecked) c.skip('Hand of Combat cards visible to its owner (count + card list)', 'human hand stayed empty during Planning');
    if (this.mode === 'base') {
      const bwSeen = [...this.stats.buildOptionsSeen].filter((t) => BW_UNIT_TYPES.some((u) => t.toLowerCase().includes(u.replace('-', ' ')) || t.toLowerCase().includes(u)));
      if (this.stats.buildOptionsSeen.size > 0) {
        c.record('Base mode: Build decision offers no Brood War units (e.g. no Medic for Raynor)', bwSeen.length === 0, bwSeen.join('; '));
      } else c.skip('Base mode: Build decision offers no Brood War units (e.g. no Medic for Raynor)', 'no Build decision reached');
    }
  }

  // First human planning turn of the game: the static usability expectations.
  async firstPlanningChecks() {
    const { page, c } = this;
    this.firstPlanningChecked = true;
    await this.shot('planning-first-turn');

    const chips = page.locator('.turn-tracker .turn-chip');
    const nFactions = await page.locator('.faction-panel').count();
    this.nFactions = nFactions;
    c.record('Turn tracker visible during Planning, one chip per faction', nFactions >= 2 && (await chips.count()) === nFactions,
      `${await chips.count()} chips / ${nFactions} factions`);
    const active = page.locator('.turn-tracker .turn-chip--active');
    const activeTxt = (await active.count()) ? (await active.first().textContent()) : '';
    c.record('Turn tracker: active (human) seat marked ▶', (await active.count()) === 1 && activeTxt.includes('▶') && activeTxt.includes(this.human), activeTxt);
    const styleDiff = await page.evaluate(() => {
      const a = document.querySelector('.turn-chip--active');
      const o = document.querySelector('.turn-chip:not(.turn-chip--active)');
      if (!a || !o) return 'missing';
      const props = ['backgroundColor', 'color', 'fontWeight', 'boxShadow', 'outlineStyle', 'borderWidth', 'transform', 'opacity'];
      const sa = getComputedStyle(a); const so = getComputedStyle(o);
      return props.filter((p) => sa[p] !== so[p]).join(',');
    });
    c.record('Turn tracker: active player has distinct styling', !!styleDiff && styleDiff !== 'missing', styleDiff || 'no computed-style difference vs other chips');
    c.record('Planning hint says it is your turn', (await page.locator('.phase-controls .hint', { hasText: `Your turn (${this.human})` }).count()) === 1);

    c.record('Action toolbar visible ("Pick an action, then click a planet")',
      (await page.locator('.action-toolbar', { hasText: 'Pick an action, then click a planet' }).count()) === 1);
    c.record('Order matrix visible with per-planet order buttons', (await page.locator('.planning-controls .planning-controls__row button').count()) > 0);

    const cards = page.locator('.board-panel .planet-card--positioned');
    const n = await cards.count();
    c.record('Planet cards rendered on the galaxy map', n >= 8, `${n} planets`);
    c.record('Planet sprites carry yield/unit/base labels', (await page.locator('.board-panel .planet-sprite__label').count()) >= n);
    const baseTokens = await page.locator('.board-panel .planet-sprite__label-base').count();
    c.record('Base tokens shown on planets (one per faction at least)', baseTokens >= nFactions, `${baseTokens} base tokens`);
    const units = await page.locator('.board-panel .unit-count-badge').count();
    c.record('Starting units shown on planets', units >= nFactions, `${units} occupied areas`);

    // Hover tooltip on a planet area: yield, unit limit, base owner / occupants, available actions.
    const humanBaseCard = cards.filter({ has: page.locator(`.planet-sprite__label-base[title="base: ${this.human}"]`) }).first();
    const card = (await humanBaseCard.count()) ? humanBaseCard : cards.first();
    await card.locator('.planet-sprite').hover();
    const areaTips = await card.locator('.planet-sprite__overlay path title').allTextContents();
    // A large planet's satellite area (often the base) carries its tooltip on its own button.
    for (const s of await card.locator('.planet-sprite__satellite').all()) areaTips.push((await s.getAttribute('title')) ?? '');
    const tip = areaTips.join('\n');
    c.record('Planet hover tooltip: yield + unit limit per area', /max \d+ unit/.test(tip) && /(minerals|gas|conquest|none)/.test(tip), tip.split('\n')[0]);
    c.record('Planet hover tooltip: shows base owner and units', tip.includes(`base: ${this.human}`) && new RegExp(`${this.human}: `).test(tip));
    c.record('Planet hover tooltip: lists orders available here (your turn)', tip.includes('Available actions here'));

    // Faction panels.
    const mine = page.locator('.faction-panel.is-human');
    c.record('Own faction panel visible and marked "you"', (await mine.count()) === 1 && (await mine.textContent()).includes('· you'));
    c.record('Faction panel: unit roster (on the map / figures, buildable vs locked)', (await mine.locator('.faction-panel__availability-title', { hasText: 'Units (on the map / figures)' }).count()) === 1);
    c.record('Faction panel: spendable resources this round', (await mine.locator('.dash-spend', { hasText: 'Can spend this round' }).count()) === 1);
    c.record('Faction panel: Technology offering', (await mine.locator('.faction-panel__technology li').count()) > 0);
    // Hands start empty (cards are drawn at battle start); the list itself is checked in checkHand().
    c.record('Faction panel: Combat-cards-in-hand section with count', (await mine.locator('.faction-panel__hand .faction-panel__availability-title', { hasText: /Combat cards in hand \(\d+\)/ }).count()) === 1);
    const hiddenOthers = await page.locator('.faction-panel:not(.is-human) .faction-panel__hand', { hasText: 'hidden from other players' }).count();
    c.record('Other factions\' hands are hidden (count only)', hiddenOthers === nFactions - 1, `${hiddenOthers}/${nFactions - 1}`);

    const rb = page.locator('.research-browser');
    c.record('Research browser visible on your Planning turn', (await rb.count()) === 1 && (await rb.locator('.research-card').count()) > 0);

    const unitList = (await mine.locator('.faction-panel__availability').first().locator('li').allTextContents()).map((t) => t.replace('🔒', '').trim().toLowerCase().replace(/ /g, '-'));
    log(`Raynor units available: ${unitList.join(', ')}`);
    if (this.mode === 'base') {
      const bwUnits = unitList.filter((t) => BW_UNIT_TYPES.some((u) => t.startsWith(`${u}-`)));
      c.record('Base mode: no expansion-only units offered (no Medic for Raynor)', bwUnits.length === 0, bwUnits.join(', '));
      const bwTech = await page.locator('.research-browser .research-card__expansion').count();
      c.record('Base mode: research browser offers no BW technology', bwTech === 0, `${bwTech} BW cards`);
      const bwPlanets = await page.locator('.board-panel .planet-sprite__name').allTextContents();
      log(`planets: ${bwPlanets.join(', ')}`);
    } else {
      c.record('BW mode: Brood War technology offered in research browser', (await page.locator('.research-browser .research-card__expansion').count()) > 0);
      if (this.leadershipPick) {
        const logTxt = (await page.locator('.log-column').textContent()) ?? '';
        c.record('BW mode: chosen Stage I Leadership card is applied (shown in log)',
          logTxt.includes(`Leadership (Stage I): ${this.leadershipPick}`), this.leadershipPick);
      }
    }

    // Responsive: the play screen must still fit a 1024×768 window.
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.waitForTimeout(250);
    const fit = await page.evaluate(() => ({
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      board: document.querySelector('.galaxy-map-viewport')?.getBoundingClientRect().width ?? 0,
    }));
    await this.shot('viewport-1024');
    c.record('Responsive: 1024×768 keeps the board visible without horizontal scroll', fit.board > 200 && fit.overflowX <= 1,
      `board ${Math.round(fit.board)}px, horizontal overflow ${fit.overflowX}px`);
    await page.setViewportSize({ width: 720, height: 900 });
    await page.waitForTimeout(250);
    const narrow = await page.evaluate(() => ({
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      board: document.querySelector('.galaxy-map-viewport')?.getBoundingClientRect().width ?? 0,
    }));
    await this.shot('viewport-720');
    c.record('Responsive: 720px-wide window stacks the panels with a full-width board', narrow.board > 600 && narrow.overflowX <= 1,
      `board ${Math.round(narrow.board)}px, horizontal overflow ${narrow.overflowX}px`);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.waitForTimeout(250);
  }

  // One human order placement, rotating through the three ways the UI offers.
  async planningTurn(alt) {
    const { page, c } = this;
    if (!this.firstPlanningChecked) await this.firstPlanningChecks();
    if (!this.handChecked) {
      const mine = page.locator('.faction-panel.is-human');
      const handTitle = (await mine.locator('.faction-panel__hand .faction-panel__availability-title').textContent()) ?? '';
      const handN = Number(handTitle.match(/\((\d+)\)/)?.[1] ?? -1);
      if (handN > 0) {
        this.handChecked = true;
        const lis = await mine.locator('.faction-panel__hand li').allTextContents();
        await this.shot('hand-visible');
        c.record('Hand of Combat cards visible to its owner (count + card list)', lis.length === handN, `${handTitle}: ${lis.slice(0, 3).join('; ')}`);
      }
    }
    const before = await chipOrderCount(page, this.human);
    const method = alt ? 'matrix' : ['toolbar', 'matrix', 'menu'][this.placementIdx % 3];
    this.placementIdx++;
    let placedOn = '';

    if (method === 'toolbar') {
      const buttons = page.locator('.action-toolbar button:not(:has-text("Skip"))');
      const texts = await buttons.allTextContents();
      const idx = Math.max(0, texts.findIndex((t) => /mobilize/.test(t)), texts.findIndex((t) => !/defend/.test(t)));
      const btn = buttons.nth(idx);
      const label = texts[idx]?.trim();
      if (!this.disarmChecked) {
        this.disarmChecked = true;
        await btn.click();
        await page.waitForTimeout(50);
        await this.shot('toolbar-armed');
        c.record(`Toolbar: action button shows armed state when clicked ("${label}")`, ((await btn.getAttribute('class')) ?? '').includes('primary'));
        const targets = await page.locator('.board-panel .planet-card--targetable').count();
        c.record('Toolbar: armed action highlights every targetable planet', targets > 0, `${targets} planets highlighted`);
        await btn.click();
        await page.waitForTimeout(50);
        c.record('Toolbar: clicking the armed action again disarms it',
          !((await btn.getAttribute('class')) ?? '').includes('primary') && (await page.locator('.planet-card--targetable').count()) === 0);
      }
      await btn.click();
      const target = page.locator('.board-panel .planet-card--targetable').first();
      if (!(await target.count())) { c.record('Toolbar: armed action highlights every targetable planet', false, `none for ${label}`); return; }
      placedOn = await planetNameOf(target);
      await clickPlanetCard(target);
      await this.waitOrderPlaced(before);
      const after = await chipOrderCount(page, this.human);
      c.record('Toolbar flow: clicking a highlighted planet places the order', after > before, `${label} on ${placedOn}: ${before}→${after}`);
      if (after > before) this.stats.toolbar++;
    } else if (method === 'matrix') {
      if (!this.defendChecked && (await page.locator('.planning-controls button', { hasText: /defend/ }).count()) > 0) {
        await this.defendCheck();
        return;
      }
      const row = page.locator('.planning-controls .planning-controls__row')
        .filter({ has: page.locator('button', { hasText: /^(?!.*defend)/ }) }).first();
      const b = row.locator('button', { hasText: /^(?!.*defend)/ }).first();
      placedOn = ((await row.locator('.planning-controls__planet').textContent()) ?? '').trim();
      const label = (await b.textContent())?.trim();
      await b.click();
      await this.waitOrderPlaced(before);
      const after = await chipOrderCount(page, this.human);
      c.record('Order matrix: clicking an order button places it', after > before, `${label} on ${placedOn}: ${before}→${after}`);
      if (after > before) this.stats.matrix++; else await this.shot('placement-failed-matrix');
    } else {
      const card = page.locator('.board-panel .planet-card--positioned.planet-card--clickable').first();
      placedOn = await planetNameOf(card);
      if (!this.orderMenuBtnChecked) {
        this.orderMenuBtnChecked = true;
        await card.locator('.planet-sprite__order-btn').click();
        await page.waitForTimeout(150);
        const opened = (await card.locator('.planet-card__orders').count()) > 0;
        if (!opened) await this.shot('BUG-order-btn-no-menu');
        c.record('Planet "☰ orders" button opens that planet\'s order menu', opened,
          opened ? '' : 'clicking the banner button does nothing (BoardPanel: button onClick=cardClick also bubbles to the card div onClick=cardClick → setOpenPlanet toggles twice)');
      }
      if ((await card.locator('.planet-card__orders').count()) === 0) {
        await clickPlanetCard(card);
        await card.locator('.planet-card__orders').waitFor({ timeout: 2000 }).catch(() => {});
      }
      const menu = card.locator('.planet-card__orders');
      if (!(await menu.count())) {
        // Online the turn may have passed between the snapshot and the click: the UI then
        // rightly refuses to open an order menu. Only a failure while it is still our turn.
        if (!(await page.locator('.action-toolbar').count())) return;
        const how = await page.evaluate(() => [...document.querySelectorAll('.board-panel .planet-card--selected')].length);
        await this.shot('BUG-planet-menu-closed');
        c.record('Clicking a planet opens its per-planet order menu', false, `on ${placedOn}; ${how} selected card(s)`);
        return;
      }
      c.record('Clicking a planet opens its per-planet order menu', true);
      await this.shotOnce('planet-order-menu');
      const b = menu.locator('button').filter({ hasNotText: /defend/ }).first();
      const label = (await b.textContent())?.trim();
      await b.click();
      await this.waitOrderPlaced(before);
      const after = await chipOrderCount(page, this.human);
      c.record('Planet order menu: choosing an order places it', after > before, `${label} on ${placedOn}: ${before}→${after}`);
      if (after > before) this.stats.menu++;
    }

    // Hover the planet just ordered: its order-stack tooltip lists the stacked orders.
    if (placedOn) {
      // The matrix labels planets by id (e.g. "antiga-prime"), the map by name ("Antiga Prime").
      const nameRe = new RegExp(`^\\s*${placedOn.replace(/[-\s]+/g, '[-\\s]+')}`, 'i');
      const card = page.locator('.board-panel .planet-card--positioned').filter({ has: page.locator('.planet-sprite__name', { hasText: nameRe }) }).first();
      const hint = card.locator('.order-stack-hint');
      if (await hint.count()) {
        await hint.hover({ timeout: 1500 }).catch(() => {});
        const title = (await hint.getAttribute('title')) ?? '';
        c.record('Planet hover: order-stack tooltip lists stacked orders (1. faction kind …)',
          /^1\. \w+/.test(title) && title.includes(this.human), title.replace(/\n/g, ' / '));
        c.record('Order token appears on the planet after placement', (await hint.locator('.order-token').count()) > 0);
        const leaks = title.split('\n').filter((l) => !l.includes(` ${this.human} `) && !/\(face down\)$/.test(l));
        c.record('Opponents\' orders are face down (owner only, never the kind)', leaks.length === 0, leaks.join(' / ') || title.replace(/\n/g, ' / '));
      } else {
        c.record('Order token appears on the planet after placement', false, `no .order-stack-hint on ${placedOn}`);
      }
    }
  }

  // BW Defend order: placed from the matrix like any order; the player must then be able to see
  // where the guard token went (map) and that the order was used (turn tracker / log).
  async defendCheck() {
    const { page, c } = this;
    this.defendChecked = true;
    const row = page.locator('.planning-controls .planning-controls__row').filter({ has: page.locator('button', { hasText: /defend/ }) }).first();
    const b = row.locator('button', { hasText: /defend/ }).first();
    const planet = ((await row.locator('.planning-controls__planet').textContent()) ?? '').trim();
    const logBefore = await page.locator('.log-list li', { hasText: 'Defend order' }).count();
    const sig = await signature(page);
    await b.click();
    await waitForChange(page, sig, 3000);
    // The engine may chain several Defend prompts (area, optional move, guard token).
    const prompt = page.locator('.execution-decision', { hasText: /Defend order|Guard token|guard/i });
    for (let i = 0; i < 6 && (await prompt.count()); i++) {
      if (i === 0) await this.shot('defend-area-choice');
      this.stats.decisions.defendArea = (this.stats.decisions.defendArea ?? 0) + 1;
      const opts = prompt.first().locator('button');
      const preferred = opts.filter({ hasText: /base|^\s*no\b|skip|done/i });
      const sig2 = await signature(page);
      await ((await preferred.count()) ? preferred.first() : opts.first()).click();
      await waitForChange(page, sig2, 3000);
    }
    const logged = await page.waitForFunction((n) =>
      [...document.querySelectorAll('.log-list li')].filter((li) => /Defend order/.test(li.textContent ?? '')).length > n,
    logBefore, { timeout: 3000 }).then(() => true, () => false);
    if (!logged) this.defendLogTail = (await page.locator('.log-list li').allTextContents()).slice(-5).join(' | ');
    const onMap = await page.evaluate(() => {
      const board = document.querySelector('.board-panel');
      if (!board) return false;
      const hasGuardText = [...board.querySelectorAll('[title], title')].some((e) => /guard/i.test(e.getAttribute?.('title') ?? e.textContent ?? ''));
      return hasGuardText || (board.textContent ?? '').includes('🛡');
    });
    const inTracker = ((await page.locator('.turn-tracker .turn-chip', { hasText: this.human }).textContent()) ?? '').includes('🛡');
    await this.shot('defend-placed');
    c.record('BW Defend order: placing it from the order matrix is accepted (log entry)', logged, `defend on ${planet}${logged ? '' : ` — log tail: ${this.defendLogTail}`}`);
    c.record('BW Defend order: guard token / defend order visible on the map or turn tracker', onMap || inTracker,
      onMap || inTracker ? '' : 'after placing it, only the log mentions it — no 🛡️/guard marker on the map (area.guard is not rendered by BoardPanel) nor in the turn chip');
  }

  async waitOrderPlaced(before) {
    await this.page.waitForFunction(([fid, n]) => {
      const chip = [...document.querySelectorAll('.turn-tracker .turn-chip')].find((c) => (c.textContent ?? '').replace('▶', '').trim().startsWith(fid));
      return !chip || chip.querySelectorAll(':scope > span:not(.turn-chip__none)').length > n;
    }, [this.human, before], { timeout: 3000 }).catch(() => {});
  }

  // ExecutionDecisionPanel: pick sensible, progress-making answers like a player would.
  async answerDecision(alt) {
    const { page, c } = this;
    const panel = page.locator('.execution-decision').first();
    const h3 = ((await panel.locator('h3').first().textContent()) ?? '').trim();
    const buttons = panel.locator('button');
    const texts = (await buttons.allTextContents()).map((t) => t.trim());
    const kind = h3.includes('Mobilize destination') ? 'mobilize'
      : h3.includes(': Mobilize on') ? 'mobilizeMove'
      : h3.includes(': Build on') ? 'buildUnit'
      : h3.includes('purchase a') ? 'buildUpgrade'
      : h3.includes('build a new base') ? 'buildBase'
      : h3.includes('Technology to research') ? 'research'
      : h3.includes('retreat destination') ? 'retreat'
      : /^Pay \d/.test(h3) ? 'payment'
      : 'option';
    this.stats.decisions[kind] = (this.stats.decisions[kind] ?? 0) + 1;
    if (this.stats.decisions[kind] === 1) {
      await this.shot(`decision-${kind}`);
      c.record(`Decision panel "${kind}" has a title and clickable options`, h3.length > 0 && texts.length > 0, h3.slice(0, 80));
    }
    const byText = (re) => texts.findIndex((t) => re.test(t));
    // A sensible player never destroys its own units/bases voluntarily (p.22 sidebar) by accident.
    const destroyish = (i) => /destroy/i.test(texts[i] ?? '');
    const firstNonSecondary = async () => {
      for (let i = 0; i < texts.length; i++) if (!destroyish(i) && !((await buttons.nth(i).getAttribute('class')) ?? '').includes('secondary')) return i;
      for (let i = 0; i < texts.length; i++) if (!destroyish(i)) return i;
      return 0;
    };
    let pick = 0;
    if (kind === 'payment') {
      c.record('Payment dialog is pre-filled with a valid plan', !(await panel.getByRole('button', { name: 'Confirm payment' }).isDisabled()));
      await panel.getByRole('button', { name: 'Confirm payment' }).click();
      return;
    }
    if (/Voluntarily destroy/i.test(h3)) {
      const cancel = byText(/^Cancel$/); pick = cancel >= 0 ? cancel : texts.length - 1;
    } else if (alt) {
      // Same answer didn't advance: prefer a "done/no/skip" style escape hatch.
      const esc = byText(/^(Done|No |Skip|No Reinforcement)|done/i);
      pick = esc >= 0 ? esc : texts.length - 1;
    } else if (kind === 'mobilize') {
      const b = byText(/battle vs/); pick = b >= 0 ? b : 0;
    } else if (kind === 'mobilizeMove') {
      const moved = Number(h3.match(/(\d+) unit\(s\) moved/)?.[1] ?? 0);
      const battle = await panel.locator('button.danger').count();
      const done = byText(/done/i);
      if (moved >= 2 || h3.includes('battle in')) pick = done >= 0 ? done : 0;
      else if (battle) pick = texts.indexOf((await panel.locator('button.danger').first().textContent()).trim());
      else pick = await firstNonSecondary();
    } else if (kind === 'buildUnit') {
      texts.forEach((t) => this.stats.buildOptionsSeen.add(t));
      const built = Number(h3.match(/units (\d+)\//)?.[1] ?? 0);
      const done = byText(/done/i);
      pick = built >= 1 && done >= 0 ? done : await firstNonSecondary();
    } else if (kind === 'buildUpgrade' || kind === 'buildBase') {
      const no = byText(/^No /); pick = no >= 0 ? no : texts.length - 1;
    } else if (kind === 'research') {
      pick = await firstNonSecondary();
    } else {
      pick = await firstNonSecondary();
    }
    if (destroyish(pick) && !/Voluntarily destroy/i.test(h3)) pick = await firstNonSecondary();
    await buttons.nth(Math.max(0, pick)).click();
  }

  // CombatWindow decisions (pairing, support, card play, reinforcement, order, losses…).
  async answerCombat(alt) {
    const { page, c } = this;
    const win = page.locator('.cw-window');
    const dec = win.locator('.cw-decision');
    const h3 = ((await dec.locator('h3').first().textContent()) ?? '').trim();
    const kind = /pair each/.test(h3) ? 'pairing' : /support\?/.test(h3) ? 'support' : /Combat card face-down/.test(h3) ? 'card'
      : /Reinforcement/.test(h3) ? 'reinforcement' : /next skirmish/.test(h3) ? 'skirmishOrder'
      : /splash/.test(h3) ? 'splash' : /destroyed/.test(h3) ? 'loss' : 'ability';
    this.stats.combat[kind] = (this.stats.combat[kind] ?? 0) + 1;
    this.stats.decisions[`combat:${kind}`] = (this.stats.decisions[`combat:${kind}`] ?? 0) + 1;
    if (this.stats.combat[kind] === 1) await this.shot(`combat-${kind}`);

    const title = ((await win.locator('.cw-title').textContent()) ?? '').trim();
    const identified = /attacks .* — /.test(title) && (await win.locator('.cw-legend').count()) === 1;
    if (!identified) await this.shotOnce(`BUG-combat-anon-${kind}`);
    c.record('Combat window identifies the battle (attacker vs defender, planet, units) at every decision', identified,
      identified ? '' : `"${kind}" decision shows only "${title}" with no attacker/defender/planet legend`);
    if (kind === 'card') {
      c.record('Combat window lays out skirmish columns while playing cards', (await win.locator('.cw-skirmish').count()) > 0);
    }

    if (!this.minimizeChecked) {
      this.minimizeChecked = true;
      await win.getByRole('button', { name: /Minimize/ }).click();
      const pill = page.locator('.cw-minipill');
      await pill.waitFor({ timeout: 2000 }).catch(() => {});
      const minimized = (await pill.count()) === 1 && (await page.locator('.cw-window').count()) === 0;
      const boardVisible = await page.locator('.board-panel').isVisible();
      await this.shot('combat-minimized');
      if (minimized) await pill.click();
      await page.locator('.cw-window').waitFor({ timeout: 2000 }).catch(() => {});
      const restored = (await page.locator('.cw-window .cw-decision').count()) === 1;
      c.record('Combat window can be minimized to look at the board and restored', minimized && boardVisible && restored,
        `minimized=${minimized} board=${boardVisible} restored=${restored}`);
    }

    if (kind === 'pairing') {
      const confirm = dec.getByRole('button', { name: 'Confirm pairing' });
      if (await confirm.isDisabled()) {
        const sels = dec.locator('select');
        for (let i = 0; i < (await sels.count()); i++) await sels.nth(i).selectOption(String(i));
      }
      await confirm.click();
    } else if (kind === 'card') {
      const major = dec.locator('.cw-hand__card--major');
      const any = dec.locator('.cw-hand__card');
      await ((await major.count()) && !alt ? major.first() : any.last()).click();
    } else if (kind === 'reinforcement') {
      await dec.getByRole('button', { name: 'No Reinforcement' }).click();
    } else {
      const opts = dec.locator('.cw-options button');
      await (alt ? opts.last() : opts.first()).click();
    }
  }
}

async function runMode(browser, mode) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await context.addInitScript(INIT_SCRIPT);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const d = new Driver(page, mode);
  const isNoise = (t) => /\[vite\]|\[hmr\]|hot update|Download the React DevTools|net::ERR_ABORTED.*@vite/i.test(t);
  page.on('pageerror', (e) => { d.errors.push(`pageerror: ${e.message}`); console.log(`    💥 pageerror: ${e.message}`); });
  page.on('console', (m) => {
    if (m.type() !== 'error' || isNoise(m.text())) return;
    d.errors.push(`console.error: ${m.text()}`);
    console.log(`    💥 console.error: ${m.text().slice(0, 200)}`);
  });

  console.log(`\n🎮 Mode: ${mode}`);
  const t0 = Date.now();
  try {
    await d.setup();
    await d.galaxySetup();
    await d.play();
  } catch (err) {
    d.c.record('Script ran to completion without a crash', false, err.message.split('\n')[0]);
    await d.shot('crash');
  }
  d.c.record('No page errors / console errors', d.errors.length === 0, d.errors.slice(0, 3).join(' || '));
  d.elapsed = Date.now() - t0;
  await context.close();
  return d;
}

async function main() {
  const t0 = Date.now();
  console.log(`🧪 Usability E2E (headless=${HEADLESS}, base=${BASE_URL}, rounds=${ROUNDS}, modes=${MODES.join(' & ')})`);
  console.log(`   screenshots → ${SHOT_DIR}`);
  for (const f of fs.readdirSync(SHOT_DIR)) if (f.endsWith('.png')) fs.rmSync(path.join(SHOT_DIR, f));
  const browser = await chromium.launch({ headless: HEADLESS });
  const drivers = [];
  try {
    for (const mode of MODES) drivers.push(await runMode(browser, mode));
  } finally {
    await browser.close();
  }

  console.log('\n📋 SUMMARY');
  let failed = 0;
  for (const d of drivers) {
    const n = d.c.counts();
    failed += n.fail;
    console.log(`\n  ${d.mode} (seed ${d.seed}, ${(d.elapsed / 1000).toFixed(1)}s): ${n.pass} passed, ${n.fail} failed, ${n.skip} skipped`);
    for (const [name, r] of d.c.results) if (r.status !== 'pass') console.log(`    ${r.status === 'fail' ? '❌' : '⏭️ '} ${name}${r.detail ? ` — ${r.detail}` : ''}`);
  }
  console.log(`\n  total runtime ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log(failed === 0 ? '\n🎉 All usability checks passed!' : `\n⚠️  ${failed} usability check(s) failed`);
  process.exit(failed === 0 ? 0 : 1);
}

import { pathToFileURL } from 'node:url';
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch((e) => { console.error(e); process.exit(1); });
