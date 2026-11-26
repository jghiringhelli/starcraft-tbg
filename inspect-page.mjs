#!/usr/bin/env node
import { chromium } from '@playwright/test';

const browser = await chromium.launch();
const page = await browser.newPage();

try {
  await page.goto('http://localhost:5173', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);

  // Get the actual HTML to inspect selectors
  const html = await page.content();
  
  // Extract relevant parts
  const modeCardMatch = html.match(/class="[^"]*mode-card[^"]*"/g);
  const buttonMatch = html.match(/<button[^>]*>/g);
  
  console.log('Mode cards found:', modeCardMatch?.length || 0);
  console.log('Buttons found:', buttonMatch?.length || 0);
  
  if (modeCardMatch) console.log('Sample mode-card:', modeCardMatch[0]);
  if (buttonMatch) console.log('Sample buttons:', buttonMatch.slice(0, 3).join('\n  '));

  // Try finding elements
  const modeCards = await page.$$('.mode-card');
  console.log('\n.mode-card elements found:', modeCards.length);

  const allButtons = await page.$$('button');
  console.log('All buttons found:', allButtons.length);

  // List all button texts
  console.log('\nButton texts:');
  for (const btn of allButtons.slice(0, 10)) {
    const text = await btn.textContent();
    console.log(`  - "${text.trim()}"`);
  }

  // Check sections
  const setupSection = await page.$('main.setup-main');
  console.log('\nSetup main section exists:', !!setupSection);

  const panels = await page.$$('.panel');
  console.log('Panel sections found:', panels.length);

  // Check for specific content
  const hasStartGame = await page.$eval('body', (el) => el.textContent.includes('Start Game'));
  console.log('Page contains "Start Game":', hasStartGame);

} catch (err) {
  console.error('Error:', err.message);
} finally {
  await browser.close();
}
