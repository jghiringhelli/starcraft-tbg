import { chromium } from '@playwright/test';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.setViewportSize({ width: 1400, height: 900 });

  try {
    console.log('📖 Starting combat test...');
    await page.goto('http://localhost:5173', { waitUntil: 'domcontentloaded' });
    
    // Click 2 Players
    const btn2p = await page.$('button:has-text("2 Players")');
    if (btn2p) {
      console.log('✅ Found 2 Players button');
      await btn2p.click();
      await page.waitForTimeout(1000);
    }

    // Start Game
    const startBtn = await page.$('button:has-text("Start Game")');
    if (startBtn) {
      console.log('✅ Clicking Start Game');
      await startBtn.click();
      await page.waitForTimeout(2000);
    }

    // Handle leadership selection if visible
    const leaderBtn = await page.$('button:has-text("Jim Raynor")');
    if (leaderBtn) {
      console.log('✅ Selecting Jim Raynor');
      await leaderBtn.click();
      await page.waitForTimeout(1000);
    }

    const leader2Btn = await page.$('button:has-text("Tassadar")');
    if (leader2Btn) {
      console.log('✅ Selecting Tassadar');
      await leader2Btn.click();
      await page.waitForTimeout(2000);
    }

    // Check for galaxy setup
    let screenCount = 0;
    while (screenCount < 10) {
      const decisionPanel = await page.$('.execution-decision');
      if (decisionPanel) {
        const txt = await decisionPanel.textContent();
        console.log(`\n🎯 Found decision panel:`);
        console.log(txt.substring(0, 200));
        await page.screenshot({ path: `combat-step-${screenCount}.png` });

        if (txt.includes('combatPairing') || txt.includes('pairing')) {
          console.log('\n✅ COMBAT PAIRING FOUND - no auto-pick!');
          const buttons = await page.$$('.execution-decision button');
          if (buttons.length > 0) {
            console.log(`Found ${buttons.length} choice buttons`);
            await buttons[0].click();
          }
        } else if (txt.includes('combat card') || txt.includes('Combat card')) {
          console.log('\n✅ COMBAT CARD CHOICE FOUND - no auto-pick!');
          const buttons = await page.$$('.execution-decision button');
          if (buttons.length > 0) {
            await buttons[0].click();
          }
        } else if (txt.includes('support')) {
          console.log('\n✅ COMBAT SUPPORT FOUND - no auto-pick!');
          const buttons = await page.$$('.execution-decision button');
          if (buttons.length > 0) {
            await buttons[0].click();
          }
        } else {
          // Generic decision - just click first button
          const buttons = await page.$$('.execution-decision button');
          if (buttons.length > 0) {
            await buttons[0].click();
          }
        }

        screenCount++;
        await page.waitForTimeout(500);
      } else {
        // No decision panel, try to find and click buttons to advance
        const advanceBtn = await page.$('button:has-text("Continue")') 
          || await page.$('button:has-text("Next")') 
          || await page.$('button:has-text("Done")');
        if (advanceBtn) {
          console.log('📋 Advancing...');
          await advanceBtn.click();
          await page.waitForTimeout(1000);
        } else {
          await page.waitForTimeout(1000);
        }
      }
    }

    console.log('\n✅ Test complete - captured all decision panels!');
    await page.screenshot({ path: 'combat-final.png' });

  } catch (err) {
    console.error('❌ Error:', err.message);
    await page.screenshot({ path: 'combat-error.png' });
  }

  await browser.close();
})();

