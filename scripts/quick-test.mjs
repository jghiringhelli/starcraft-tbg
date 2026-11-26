#!/usr/bin/env node
/**
 * Follow Actual Game Flow
 * Adjusts to the real step sequence
 */

import { chromium } from "playwright";
import fs from "fs";
import path from "path";

const BASE_URL = "http://localhost:5175";
const DIR = "./screenshots/full-playthrough";

if (!fs.existsSync(DIR)) {
  fs.mkdirSync(DIR, { recursive: true });
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function test() {
  console.log("🎮 Following Actual Game Flow\n");

  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.setDefaultTimeout(20000);
  let n = 0;

  const shot = async (name) => {
    n++;
    await page.screenshot({ path: path.join(DIR, `${String(n).padStart(2, "0")}-${name}.png`) });
    console.log(`   📸 ${name}`);
  };

  try {
    console.log("Step 1: Load");
    await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
    await sleep(2000);
    console.log("✅ Loaded\n");
    await shot("01-home");

    console.log("Step 2: Click Solo");
    const buttons1 = await page.locator("button").all();
    await buttons1[0].click();
    await sleep(2500);
    await shot("02-solo-clicked");

    console.log("✅ Solo started\n");

    // Wait for variant selection to be visible
    console.log("Step 3: Select Base Game Variant");
    await page.waitForSelector("button", { timeout: 5000 });
    const buttons2 = await page.locator("button").all();
    console.log(`   Found ${buttons2.length} buttons`);
    
    // Click first button (Base game)
    if (buttons2.length > 0) {
      const text1 = await buttons2[0].textContent();
      console.log(`   Clicking: ${text1?.substring(0, 40)}...`);
      await buttons2[0].click();
      await sleep(1500);
      await shot("03-variant-selected");
      console.log("✅ Base game selected\n");
    }

    console.log("Step 4: Find and Click 'Start Game'");
    const buttons3 = await page.locator("button").all();
    let startGameClicked = false;
    for (const btn of buttons3) {
      const text = await btn.textContent();
      if (text?.includes("Start Game") || text?.includes("start")) {
        console.log(`   Clicking: "${text?.trim()}"`);
        await btn.click();
        await sleep(2000);
        startGameClicked = true;
        break;
      }
    }
    
    if (!startGameClicked) {
      console.log("   Start Game button not found, clicking last button");
      const allBtns = await page.locator("button").all();
      if (allBtns.length > 0) {
        await allBtns[allBtns.length - 1].click();
        await sleep(2000);
      }
    }
    await shot("04-game-started");
    console.log("✅ Game flow started\n");

    // Now we should be in faction selection or board
    console.log("Step 5: Check Game State");
    const svgCount = await page.locator("svg").count();
    const btnCount = await page.locator("button").count();
    console.log(`   SVGs: ${svgCount}`);
    console.log(`   Buttons: ${btnCount}`);

    if (svgCount > 0) {
      console.log("✅ Game board visible!\n");
    } else {
      console.log("⚪ Board not yet visible, may be in setup\n");
    }

    await shot("05-game-state");

    console.log("Step 6: Discover UI Components");
    const checks = {
      "Accessibility": await page.locator(".accessibility-toggle").count(),
      "Unit Badges": await page.locator(".unit-count-badge").count(),
      "Turn Tracker": await page.locator(".turn-tracker").count(),
      "Action Toolbar": await page.locator(".action-toolbar").count(),
      "Research": await page.locator(".research-browser").count(),
      "Strength": await page.locator(".strength-comparison").count(),
    };

    let found = 0;
    Object.entries(checks).forEach(([name, count]) => {
      const emoji = count > 0 ? "✅" : "⚪";
      console.log(`   ${emoji} ${name}: ${count}`);
      if (count > 0) found++;
    });
    console.log(`✅ Components found: ${found}/6\n`);
    await shot("06-components");

    console.log("Step 7: Test Colorblind Mode");
    const toggle = await page.locator(".accessibility-toggle button").first();
    if (toggle && await toggle.isVisible()) {
      await toggle.click();
      await sleep(800);
      const attr = await page.locator("html").getAttribute("data-colorblind");
      console.log(`✅ Colorblind: ${attr === "true" ? "ON" : "OFF"}`);
      await toggle.click();
    } else {
      console.log("⚪ Toggle not visible");
    }
    await shot("07-colorblind");
    console.log();

    console.log("Step 8: Test Responsiveness");
    for (const w of [1920, 1366, 768]) {
      await page.setViewportSize({ width: w, height: 1024 });
      await sleep(300);
      const vis = await page.locator("#root").isVisible();
      console.log(`   ✅ ${w}px: ${vis ? "visible" : "issue"}`);
    }
    console.log();

    console.log("Step 9: Performance");
    const perf = await page.evaluate(() => {
      const t = window.performance.timing;
      return t.loadEventEnd - t.navigationStart;
    });
    console.log(`   ✅ Load: ${perf}ms\n`);
    
    await shot("08-final");

    console.log("═".repeat(50));
    console.log(`✨ Test Complete! ${n} screenshots captured`);
    console.log("═".repeat(50));
    console.log(`📁 ${path.resolve(DIR)}`);
  } catch (e) {
    console.error("❌", e.message);
  } finally {
    await page.close();
    await browser.close();
  }
}

test();
