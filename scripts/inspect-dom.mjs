#!/usr/bin/env node
/**
 * Inspect actual DOM structure during gameplay
 * Show what elements and classes are actually rendered
 */

import { chromium } from "playwright";

const BASE_URL = "http://localhost:5175";

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function inspect() {
  console.log("🔍 DOM INSPECTION - Checking Rendered Elements\n");

  const browser = await chromium.launch();
  const page = await browser.newPage();

  try {
    await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
    await sleep(2000);

    const buttons = await page.locator("button").all();
    await buttons[0].click();
    await sleep(2500);

    const buttons2 = await page.locator("button").all();
    await buttons2[0].click();
    await sleep(1500);

    const buttons3 = await page.locator("button").all();
    for (const btn of buttons3) {
      const text = await btn.textContent();
      if (text?.includes("Start")) {
        await btn.click();
        break;
      }
    }
    await sleep(3000);

    // Now inspect the DOM
    console.log("📋 CURRENT PAGE STRUCTURE");
    console.log("═".repeat(60));

    // Get all classes used
    const allClasses = await page.evaluate(() => {
      const elements = document.querySelectorAll("*");
      const classes = new Set();
      elements.forEach((el) => {
        if (el.className && typeof el.className === "string") {
          el.className.split(/\s+/).forEach((c) => classes.add(c));
        }
      });
      return Array.from(classes).sort();
    });

    console.log("\n🏷️  All CSS Classes Found:");
    console.log("─".repeat(60));
    allClasses.forEach((cls) => {
      if (cls) console.log(`  • ${cls}`);
    });

    // Check for specific component classes
    console.log("\n🎯 Target Component Classes:");
    console.log("─".repeat(60));

    const targets = [
      ".accessibility-toggle",
      ".unit-count-badge",
      ".turn-tracker",
      ".action-toolbar",
      ".research-browser",
      ".strength-comparison",
      ".faction-panel",
      ".strength-bar",
      ".turn-chip",
      ".hero-card",
      ".order-stack",
    ];

    for (const selector of targets) {
      const count = await page.locator(selector).count();
      const emoji = count > 0 ? "✅" : "❌";
      console.log(`${emoji} ${selector}: ${count}`);
    }

    // Get page text content to see what's rendered
    console.log("\n📝 Page Text Content (first 500 chars):");
    console.log("─".repeat(60));
    const text = await page.textContent("body");
    console.log(text?.substring(0, 500));

    // Check header structure
    console.log("\n🔝 Header Elements:");
    console.log("─".repeat(60));
    const headerHTML = await page.locator("header").first().innerHTML();
    console.log(headerHTML?.substring(0, 300));

    // Check main section
    console.log("\n📦 Main Section Structure:");
    console.log("─".repeat(60));
    const mainHTML = await page.locator("main").first().innerHTML();
    console.log(`  Main element exists: ${mainHTML ? "✅" : "❌"}`);
    
    const mainClasses = await page.locator("main").first().getAttribute("class");
    console.log(`  Main classes: ${mainClasses}`);

    // Count all elements
    console.log("\n📊 Element Counts:");
    console.log("─".repeat(60));
    const counts = await page.evaluate(() => {
      return {
        headers: document.querySelectorAll("header").length,
        mains: document.querySelectorAll("main").length,
        asides: document.querySelectorAll("aside").length,
        sections: document.querySelectorAll("section").length,
        divs: document.querySelectorAll("div").length,
        buttons: document.querySelectorAll("button").length,
        spans: document.querySelectorAll("span").length,
        collapsibles: document.querySelectorAll("[class*='collapsible']").length,
      };
    });

    Object.entries(counts).forEach(([tag, count]) => {
      console.log(`  ${tag}: ${count}`);
    });

    // Check if we're in planning phase
    console.log("\n🎮 Game Phase Detection:");
    console.log("─".repeat(60));
    const phase = await page.textContent("[class*='phase']");
    const planning = await page.textContent("body").then((t) =>
      t?.includes("planning") || t?.includes("Your turn")
    );
    console.log(`  Planning phase text found: ${planning ? "✅" : "❌"}`);
    console.log(`  Phase indicator: ${phase}`);

    // Look for specific text that indicates game state
    const bodyText = await page.textContent("body");
    const hasRound = bodyText?.includes("round");
    const hasPhase = bodyText?.includes("phase");
    const hasOrders = bodyText?.includes("order");
    const hasFaction = bodyText?.includes("faction");

    console.log(`  Has 'round': ${hasRound ? "✅" : "❌"}`);
    console.log(`  Has 'phase': ${hasPhase ? "✅" : "❌"}`);
    console.log(`  Has 'order': ${hasOrders ? "✅" : "❌"}`);
    console.log(`  Has 'faction': ${hasFaction ? "✅" : "❌"}`);

  } catch (error) {
    console.error("❌ Error:", error.message);
  } finally {
    await browser.close();
  }
}

inspect();
