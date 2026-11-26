// Shared helpers for scripts/test-usability.mjs: a tiny check registry, UI state snapshots,
// "wait until something changed" polling, and robust planet-card clicking on the pan/zoom map.

export const BW_UNIT_TYPES = [
  'medic', 'valkyrie', 'lurker', 'devourer', 'infested-terran', 'dark-templar', 'dark-archon', 'corsair',
];

export class Checks {
  constructor(label) {
    this.label = label;
    this.results = new Map(); // name -> { status, detail }
  }
  record(name, ok, detail = '') {
    const prev = this.results.get(name);
    if (prev && prev.status === 'fail') return; // a failure sticks
    if (prev && prev.status === 'pass' && ok) return;
    this.results.set(name, { status: ok ? 'pass' : 'fail', detail });
    console.log(`  ${ok ? '✅' : '❌'} [${this.label}] ${name}${detail ? ` — ${detail}` : ''}`);
  }
  skip(name, detail) {
    if (this.results.has(name)) return;
    this.results.set(name, { status: 'skip', detail });
    console.log(`  ⏭️  [${this.label}] ${name} — ${detail}`);
  }
  counts() {
    const c = { pass: 0, fail: 0, skip: 0 };
    for (const r of this.results.values()) c[r.status]++;
    return c;
  }
}

// Installed in every page (survives reloads): a cheap fingerprint of everything a click could
// change, used to wait for the UI to react instead of sleeping.
export const INIT_SCRIPT = () => {
  window.__uxSig = () => {
    const t = (s) => [...document.querySelectorAll(s)].map((e) => e.innerText).join('|');
    return [
      t('.app-header .subtitle'), t('.phase-controls'), t('.execution-decision'), t('.cw-window'), t('.cw-minipill'),
      t('.turn-tracker'), t('.action-toolbar'), t('.galaxy-setup-controls'), t('.galaxy-setup-log'),
      document.querySelectorAll('.order-token').length, document.querySelectorAll('.planet-card').length,
      document.querySelectorAll('.planet-card--selected').length, document.querySelectorAll('.planet-card__orders').length,
    ].join('#');
  };
};

export async function signature(page) {
  return page.evaluate(() => window.__uxSig?.() ?? '');
}

export async function waitForChange(page, prev, timeout = 6000) {
  try {
    // Online client: a sent decision locks the UI ('.net-awaiting') until the host's next state arrives.
    await page.waitForFunction((p) => (window.__uxSig?.() ?? '') !== p && !document.querySelector('.net-awaiting'), prev, { timeout, polling: 50 });
    return true;
  } catch { return false; }
}

// Everything the driver loop needs to decide its next click, read in one round-trip.
export async function snapshot(page) {
  return page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const btn = (re) => [...document.querySelectorAll('button')].find((b) => re.test(b.textContent ?? '') && !b.disabled);
    const sub = q('.play-screen .app-header .subtitle')?.textContent ?? '';
    const m = sub.match(/round (\d+) · phase (\w+)/);
    return {
      play: !!q('.play-screen'),
      round: m ? Number(m[1]) : 0,
      phase: m ? m[2] : '',
      cw: !!q('.cw-window'),
      cwDecision: !!q('.cw-window .cw-decision'),
      cwClose: [...document.querySelectorAll('.cw-window .cw-header button')].some((b) => /Close/.test(b.textContent ?? '')),
      pill: !!q('.cw-minipill'),
      exec: !!q('.execution-decision'),
      toolbar: !!q('.action-toolbar'),
      runExec: !!btn(/Run Execution/),
      runRegroup: !!btn(/Run Regroup/),
      gameOver: !!q('.game-over-banner'),
      overlay: !!q('vite-error-overlay'),
      menu: !!btn(/Solo \(hotseat/),
      resume: !!btn(/Resume saved game/),
    };
  });
}

// Click a planet card on the pan/zoom galaxy map the way a player would: on its name label.
// Cards can overlap on a crowded map; if another card covers this one, fall back to a DOM click
// on the same element (still the card's own React onClick, just without the hit-test).
export async function clickPlanetCard(card) {
  const target = card.locator('.planet-sprite__name').first();
  try {
    await target.click({ timeout: 1500 });
    return 'pointer';
  } catch {
    await target.dispatchEvent('click');
    return 'dispatch';
  }
}

export async function planetNameOf(card) {
  return ((await card.locator('.planet-sprite__name').first().textContent()) ?? '').replace(/large$/, '').trim();
}

// Number of orders the given faction has placed this round (its turn-tracker chip icons).
export async function chipOrderCount(page, faction) {
  return page.evaluate((fid) => {
    const chip = [...document.querySelectorAll('.turn-tracker .turn-chip')]
      .find((c) => (c.textContent ?? '').replace('▶', '').trim().startsWith(fid));
    if (!chip) return -1;
    return chip.querySelectorAll(':scope > span:not(.turn-chip__none)').length;
  }, faction);
}
