#!/usr/bin/env node
// Screenshot script: captures key UI improvements for documentation
import { chromium } from 'playwright';
import { writeFileSync } from 'fs';
import { mkdirSync } from 'fs';

const BASE_URL = 'http://localhost:5175';
const OUTPUT_DIR = './screenshots';

mkdirSync(OUTPUT_DIR, { recursive: true });

async function takeScreenshots() {
  const browser = await chromium.launch();
  
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

    console.log('🎥 Capturing screenshots of UX improvements...\n');

    // Screenshot 1: Landing screen with colorblind toggle
    console.log('📸 1. Landing screen with Colorblind mode toggle...');
    await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await page.screenshot({ path: `${OUTPUT_DIR}/01-landing-colorblind-toggle.png` });
    console.log('   ✓ Screenshot saved: 01-landing-colorblind-toggle.png\n');

    // Screenshot 2: Start a solo game to get to gameplay
    console.log('📸 2. Starting solo game...');
    await page.click('button:has-text("Solo")');
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${OUTPUT_DIR}/02-setup-screen.png` });
    console.log('   ✓ Screenshot saved: 02-setup-screen.png\n');

    // Screenshot 3: Continue through setup to reach the board
    console.log('📸 3. Clicking through setup (Mode selection)...');
    const baseButton = await page.$('button:has-text("Base")');
    if (baseButton) await baseButton.click();
    await page.waitForTimeout(500);
    
    // Select factions
    console.log('📸 4. Selecting factions and starting game...');
    const startBtn = await page.$('button:has-text("Start Game")');
    if (startBtn) {
      await startBtn.click();
      await page.waitForTimeout(2000);
      
      // Galaxy setup - click through to main board
      const placeBtn = await page.$('button:has-text("Place")');
      if (placeBtn) {
        // Auto-resolve galaxy setup by clicking through
        for (let i = 0; i < 6; i++) {
          const btn = await page.$('button:has-text("Place")');
          if (btn) {
            await btn.click();
            await page.waitForTimeout(300);
          }
        }
        
        // Confirm z-axis
        const confirmBtn = await page.$('button:has-text("Confirm")');
        if (confirmBtn) await confirmBtn.click();
        await page.waitForTimeout(1000);
      }
    }

    // Screenshot 4: Main gameplay board
    console.log('📸 5. Main gameplay with improvements...');
    await page.screenshot({ path: `${OUTPUT_DIR}/03-main-board-unit-badges.png` });
    console.log('   ✓ Screenshot saved: 03-main-board-unit-badges.png\n');

    // Screenshot 5: Hover over a planet to show tooltip
    console.log('📸 6. Planet with enhanced tooltip...');
    const planet = await page.$('[class*="planet-sprite"]');
    if (planet) {
      const bbox = await planet.boundingBox();
      if (bbox) {
        await page.mouse.move(bbox.x + bbox.width / 2, bbox.y + bbox.height / 2);
        await page.waitForTimeout(800);
        await page.screenshot({ path: `${OUTPUT_DIR}/04-planet-tooltip.png` });
        console.log('   ✓ Screenshot saved: 04-planet-tooltip.png\n');
      }
    }

    // Screenshot 6: Toggle colorblind mode
    console.log('📸 7. Toggling colorblind mode...');
    const toggle = await page.$('[class*="accessibility-toggle"] input');
    if (toggle) {
      await toggle.click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${OUTPUT_DIR}/05-colorblind-mode-active.png` });
      console.log('   ✓ Screenshot saved: 05-colorblind-mode-active.png\n');
    }

    // Screenshot 7: Strength panel
    console.log('📸 8. Strength comparison panel...');
    const strengthBtn = await page.$('text=Strength');
    if (strengthBtn) {
      // Click the chip to open the panel
      const chip = await strengthBtn.closest('[class*="rail-chip"]');
      if (chip) {
        await chip.click();
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${OUTPUT_DIR}/06-strength-comparison.png` });
        console.log('   ✓ Screenshot saved: 06-strength-comparison.png\n');
      }
    }

    // Screenshot 8: Turn tracker during planning
    console.log('📸 9. Turn tracker visibility...');
    await page.screenshot({ path: `${OUTPUT_DIR}/07-turn-tracker.png` });
    console.log('   ✓ Screenshot saved: 07-turn-tracker.png\n');

    console.log('✅ All screenshots captured successfully!');
    console.log(`📁 Saved to: ${OUTPUT_DIR}/`);

    await page.close();
  } finally {
    await browser.close();
  }
}

takeScreenshots().catch(console.error);
