#!/usr/bin/env node
/**
 * Deep Inspection - Find Out Why Components Aren't Rendering
 */

import { chromium } from "playwright";

const BASE_URL = "http://localhost:5175";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  console.log("🔍 DEEP INSPECTION - Why components missing?\n");

  const browser = await chromium.launch();
  const page = await browser.newPage();

  try {
    // Setup
    await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
    await sleep(2000);

    const btns1 = await page.locator("button").all();
    await btns1[0].click();
    await sleep(2500);

    const btns2 = await page.locator("button").all();
    await btns2[0].click();
    await sleep(1500);

    const btns3 = await page.locator("button").all();
    for (const btn of btns3) {
      const text = await btn.textContent();
      if (text?.includes("Start")) {
        await btn.click();
        break;
      }
    }
    await sleep(2500);

    // Auto-place planets
    for (let i = 0; i < 30; i++) {
      const planetButtons = await page.locator(".planet-card--clickable").all();
      if (planetButtons.length === 0) break;
      await planetButtons[0].click();
      await sleep(800);
    }

    await sleep(2000);

    // Now inspect
    console.log("📋 FULL STATE INSPECTION\n");

    const fullState = await page.evaluate(() => {
      const result = {
        url: window.location.href,
        title: document.title,
        bodyText: document.body.innerText.substring(0, 800),
        html: {
          hasPlayScreen: document.querySelector(".play-screen") !== null,
          hasSetupScreen: document.querySelector(".setup-screen") !== null,
          hasGalaxySetup: document.querySelector("[class*='galaxy']") !== null,
          hasHeader: document.querySelector("header") !== null,
          hasMain: document.querySelector("main") !== null,
          hasSidebar: document.querySelector(".sidebar") !== null,
          hasBoardPanel: document.querySelector(".board-panel") !== null,
        },
        elements: {
          headers: document.querySelectorAll("header").length,
          mains: document.querySelectorAll("main").length,
          asides: document.querySelectorAll("aside").length,
          svgs: document.querySelectorAll("svg").length,
          buttons: document.querySelectorAll("button").length,
          circles: document.querySelectorAll("circle").length,
          collapsibles: document.querySelectorAll("[id^='collapsible']").length,
        },
        components: {
          accessibility: document.querySelectorAll(".accessibility-toggle").length,
          strengthComparison: document.querySelectorAll(".strength-comparison").length,
          unitBadges: document.querySelectorAll(".unit-count-badge").length,
          turnTracker: document.querySelectorAll(".turn-tracker").length,
          actionToolbar: document.querySelectorAll(".action-toolbar").length,
          researchBrowser: document.querySelectorAll(".research-browser").length,
          factionPanels: document.querySelectorAll(".faction-panel").length,
        },
        headerContent: document.querySelector("header")?.innerHTML.substring(0, 300),
        mainClass: document.querySelector("main")?.className,
      };
      return result;
    });

    console.log("📄 DOCUMENT STATE:");
    console.log("─".repeat(60));
    console.log(`URL: ${fullState.url}`);
    console.log(`Title: ${fullState.title}`);
    console.log();

    console.log("🏗️  STRUCTURE:");
    console.log("─".repeat(60));
    Object.entries(fullState.html).forEach(([key, val]) => {
      const emoji = val ? "✅" : "❌";
      console.log(`${emoji} ${key}`);
    });
    console.log();

    console.log("📊 ELEMENT COUNTS:");
    console.log("─".repeat(60));
    Object.entries(fullState.elements).forEach(([key, count]) => {
      console.log(`  ${key}: ${count}`);
    });
    console.log();

    console.log("🎯 COMPONENT STATUS:");
    console.log("─".repeat(60));
    let found = 0;
    Object.entries(fullState.components).forEach(([key, count]) => {
      const emoji = count > 0 ? "✅" : "❌";
      console.log(`${emoji} ${key}: ${count}`);
      if (count > 0) found++;
    });
    console.log(`\nTotal found: ${found}/7`);
    console.log();

    console.log("📝 PAGE CONTENT (first 500 chars):");
    console.log("─".repeat(60));
    console.log(fullState.bodyText);
    console.log();

    console.log("🔝 HEADER:");
    console.log("─".repeat(60));
    console.log(fullState.headerContent);
    console.log();

    console.log("📦 MAIN CLASS:");
    console.log("─".repeat(60));
    console.log(fullState.mainClass);
    console.log();

    // Try to find what's wrong
    console.log("🔧 DIAGNOSIS:");
    console.log("─".repeat(60));

    if (fullState.html.hasSetupScreen) {
      console.log("❌ Still in setup screen!");
    }
    if (fullState.html.hasGalaxySetup) {
      console.log("⚠️  Galaxy setup still visible");
    }
    if (!fullState.html.hasPlayScreen) {
      console.log("❌ Play screen not found");
    }
    if (!fullState.html.hasBoardPanel) {
      console.log("❌ Board panel not found");
    }

    if (fullState.elements.svgs === 0) {
      console.log("❌ No SVG elements (board missing)");
    }
    if (fullState.elements.circles === 0) {
      console.log("❌ No planets/circles on board");
    }

    if (found === 0) {
      console.log("❌ No UI components found - likely still in setup phase");
    }

    // Check if there's a loading state or modal
    const modal = await page.locator("[role='dialog'], .modal, [class*='dialog']").count();
    console.log(`\nModals/dialogs: ${modal}`);

    // Check what buttons are visible
    const buttons = await page.locator("button").all();
    console.log(`\nVisible buttons: ${buttons.length}`);
    if (buttons.length > 0 && buttons.length < 10) {
      for (let i = 0; i < Math.min(5, buttons.length); i++) {
        const text = await buttons[i].textContent();
        console.log(`  ${i + 1}. ${text?.trim()}`);
      }
    }

  } catch (error) {
    console.error("\n❌ Error:", error.message);
  } finally {
    await browser.close();
  }
}

run();
