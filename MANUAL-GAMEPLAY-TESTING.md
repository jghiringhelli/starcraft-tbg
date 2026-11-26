# Manual Gameplay Testing Guide
## Complete Testing of All Features, Races, Units & Combat

**Duration:** ~30-45 minutes per game  
**Objective:** Verify all game mechanics work correctly through real gameplay

---

## Pre-Test Checklist

- [ ] Server running at http://localhost:5175
- [ ] Browser ready (Chrome/Edge recommended)
- [ ] DevTools ready (F12 for error checking)
- [ ] Time available (30-45 min per game)

---

## Test Plan Overview

### Game 1: Terran Focus (Raynor)
**Goal:** Test Terran units, technology, and combat system

### Game 2: Protoss Focus (Tassadar)
**Goal:** Test Protoss units and mechanics

### Game 3: Zerg Focus (Overmind)
**Goal:** Test Zerg units and mechanics

---

## Game 1: Terran (Raynor) - Detailed Walkthrough

### Phase 1: Setup & Initialization

1. **Open Game**
   - Navigate to: http://localhost:5175
   - Screenshot: Take "01-home-page.png"
   - ✓ Verify: Page loads without errors

2. **Start Solo Game**
   - Click: "🎮 Solo (hotseat + AI)"
   - Screenshot: "02-solo-started.png"
   - Wait: 2-3 seconds for screen change

3. **Select Game Variant**
   - Click: "Base game only" (StarCraft: The Board Game)
   - Screenshot: "03-base-game-selected.png"
   - Note: Skip expansion for this test

4. **Start Game**
   - Click: "Start Game" button
   - Screenshot: "04-game-initialized.png"
   - ✓ Verify: Game board appears

### Phase 2: Galaxy Setup (5-10 minutes)

**Goal:** Place planets and establish starting position

**What to Do:**
1. **First Player (Raynor - You)**
   - Drag a planet from "Pridewater" or "Braken" to the board
   - Screenshot: "05-first-planet-placed.png"
   - ✓ Check: Planet appears on map

2. **Connect Planet**
   - Click already-placed planet(s) to connect
   - Screenshot: "06-connection-made.png"
   - ✓ Verify: Connection shown with line/edge

3. **Place Base**
   - Look for "Place my base here" button
   - Click it on your starting planet
   - Screenshot: "07-base-placed.png"
   - ✓ Verify: Base token (🚩 or image) appears

4. **Continue Setup**
   - Watch as other factions (Tassadar, Mengsk, Overmind) place planets
   - Click through their turns automatically
   - Screenshot: "08-full-galaxy-formed.png" (when all placed)
   - ✓ Verify: 4-5 planets per player visible

5. **Setup Complete**
   - Look at page header - should show: "Round 1 · phase planning"
   - Screenshot: "09-planning-phase-entered.png"
   - ✅ **Galaxy setup complete!**

### Phase 3: Planning Phase - Test UI Components (5 minutes)

**Location of New Features:**

#### 3A: Colorblind Mode
- **Location:** Top right corner of header
- **Action:** 
  1. Find the accessibility icon (♿ or similar)
  2. Click the toggle button
  3. Screenshot: "10-colorblind-on.png"
  4. Observe: Planet colors change to accessible palette
  5. Click again to toggle off
  6. ✓ Verify: Colors change both ways

#### 3B: Strength Comparison
- **Location:** Left sidebar, "⚔️ Strength" panel
- **Action:**
  1. Look at left sidebar
  2. Find or click "⚔️ Strength" header
  3. Expand the panel (if collapsed)
  4. Screenshot: "11-strength-comparison.png"
  5. ✓ Verify: Shows units/tech/conquest points for each faction

#### 3C: Turn Tracker
- **Location:** Top center, above the galaxy map
- **Action:**
  1. Look for sticky chips showing player names
  2. Find your name with "▶" indicator
  3. Screenshot: "12-turn-tracker.png"
  4. ✓ Verify: Your turn is highlighted with glow effect

#### 3D: Research Browser
- **Location:** Left sidebar, "🔬 Research" panel (only during your turn)
- **Action:**
  1. Find "🔬 Research" in left sidebar
  2. Click to expand
  3. Screenshot: "13-research-browser.png"
  4. ✓ Verify: See technology card list
  5. Note tech names seen:
     - [ ] Sensor Array
     - [ ] Missile Turret
     - [ ] Engineering Bay
     - [ ] (others: list them)

#### 3E: Unit Badges on Planets
- **Location:** Each planet on the map
- **Action:**
  1. Look at planets on galaxy map
  2. Find red badges like "5U", "3U", "2U"
  3. Screenshot: "14-unit-badges.png"
  4. ✓ Verify: Badges show unit counts

#### 3F: Enhanced Tooltips
- **Location:** Hover over planets
- **Action:**
  1. Move cursor over a planet circle
  2. Wait 500ms for tooltip
  3. Screenshot: "15-planet-tooltip.png"
  4. ✓ Verify: Multi-line tooltip shows:
     - ⛏️ Yield
     - 💨 Workers
     - Occupants
     - Base faction
     - 📍 Available actions

#### 3G: Action Toolbar
- **Location:** Above map, sticky button bar
- **Action:**
  1. Locate "Pick an action..." toolbar
  2. Click an action button (Build, Mobilize, Research)
  3. Screenshot: "16-action-selected.png"
  4. ✓ Verify: Button glows when selected
  5. ✓ Check: Message says "Pick an action, then click a planet"

### Phase 4: Place Orders (3-5 minutes)

**Test Action Placement**

1. **Select Action**
   - Click "Build" in action toolbar
   - Screenshot: "17-build-action-selected.png"

2. **Click Planet**
   - Click a planet you own
   - Screenshot: "18-order-placed.png"
   - ✓ Verify: Order icon appears on planet

3. **Place More Orders**
   - Select "Mobilize" action
   - Click another planet
   - Screenshot: "19-mobilize-order.png"

4. **Verify Turn Tracker**
   - Look at your turn chip (top center)
   - Should show order icons (🏗️ for build, etc.)
   - Screenshot: "20-turn-tracker-with-orders.png"

### Phase 5: Execution Phase - Watch Combat (5-10 minutes)

**Goal:** See combat mechanics and card system**

1. **Advance to Execution**
   - Look for "Run Execution ▶" or similar button
   - Click it
   - Screenshot: "21-execution-starting.png"

2. **Watch Combat (If Occurs)**
   - If units enter same location, combat might occur
   - Screenshot: "22-combat-dialog.png"
   - ✓ Verify: Combat window shows:
     - Unit cards (images from VASSAL or text fallback)
     - Attacker/Defender
     - Strength values
     - Available actions (Attack, Retreat, Support)

3. **Combat Cards**
   - Look for card images or names
   - If VASSAL art missing, should see text fallback:
     - Unit name
     - Base strength (no bonuses if no card art)
     - Type
   - Screenshot: "23-combat-cards.png"

4. **Combat Mechanics**
   - If combat happening, you'll see decisions:
     - [ ] Strength selection
     - [ ] Support options
     - [ ] Retreat choice
   - Screenshot: "24-combat-mechanics.png"

5. **Damage Application**
   - Units should take damage
   - Casualties should be removed
   - Screenshot: "25-after-combat.png"

### Phase 6: Regroup & Verify Tech

1. **Tech Research**
   - Look for researched technologies
   - Screenshot: "26-researched-tech.png"
   - List technologies developed:
     - [ ] (name 1)
     - [ ] (name 2)

2. **Unit Production**
   - Check units produced this round
   - Screenshot: "27-unit-production.png"

3. **End Round**
   - Look for "Next Round" or similar button
   - Screenshot: "28-round-complete.png"

---

## Races & Units to Verify

### Terran (Raynor)
**Units to look for:**
- [ ] SCV (Worker)
- [ ] Marine
- [ ] Medic
- [ ] Goliath
- [ ] Battlecruiser
- [ ] Command Center

**Tech to research:**
- [ ] Engineering Bay
- [ ] Barracks
- [ ] Sensor Array

### Protoss (Tassadar)
**Units to look for:**
- [ ] Probe (Worker)
- [ ] Zealot
- [ ] Dragoon
- [ ] Arbiter
- [ ] Carrier
- [ ] Nexus

**Tech to research:**
- [ ] Citadel of Adun
- [ ] Templar Archives

### Zerg (Overmind)
**Units to look for:**
- [ ] Drone (Worker)
- [ ] Zergling
- [ ] Hydralisk
- [ ] Mutalisk
- [ ] Ultralisk
- [ ] Hatchery

**Tech to research:**
- [ ] Hive
- [ ] Spire

---

## Combat System Verification

### Combat Window Checklist
- [ ] Dialog appears when units meet
- [ ] Attacker/Defender clearly shown
- [ ] Unit cards visible (or fallback text)
- [ ] Strength values displayed
- [ ] Decision options available
- [ ] Combat resolves correctly

### Card System Verification
- [ ] VASSAL art loads (if available)
- [ ] Text fallback works (if no art)
- [ ] Unit stats shown correctly
- [ ] Special abilities noted
- [ ] Damage application correct

### "Lesser of Two" Rule Test
**What to look for:**
If a unit has NO card image (VASSAL art missing):
- Unit should show ONLY base strength
- No bonuses should apply
- Hover tooltip should indicate "base value"
- Screenshot: "29-base-unit-value.png"

**Example:**
```
WITH Card Image:    Strength: 3 + 2 (ability) = 5
WITHOUT Card Image: Strength: 3 (base only)
```

---

## Documentation Template

For each game, create a file with this format:

```
# Game 1: Terran (Raynor)

## Setup
- Galaxy setup completed: YES
- Planets placed: 5
- Base position: [location]

## UI Components Verified
- Colorblind toggle: YES ✓
- Strength comparison: YES ✓
- Turn tracker: YES ✓
- Research browser: YES ✓
- Unit badges: YES ✓
- Tooltips: YES ✓
- Action toolbar: YES ✓

## Units Seen
- SCV: YES
- Marine: YES
- Battlecruiser: NO

## Technologies Researched
- Engineering Bay: YES
- Sensor Array: YES

## Combat Observed
- Total combats: 2
- Combats with card images: 1
- Combats with fallback: 1

## Issues Found
- None

## Notes
- [Any observations]
```

---

## Common Issues & Solutions

### "I don't see the new components"
- **Check:** Are you in planning phase? (Should say "phase planning" in header)
- **Check:** Are you the active player? (Your turn chip should glow)
- **Solution:** Wait for your turn if it's another player's turn

### "Colorblind toggle not working"
- **Check:** Look in top-right header, not left sidebar
- **Solution:** If missing, reload page with F5

### "No combat occurs"
- **Normal:** Combat only happens if units in same location
- **Solution:** Place units in strategic locations to force combat

### "Card images not showing"
- **Expected:** If no VASSAL module loaded, text fallback shows
- **Verify:** Unit stats still visible (just as text, not image)
- **OK:** This is correct behavior

---

## Data Collection

Record this information as you play:

```
GAME 1 RESULTS
==============
Races Played: Terran, (others)
Units Encountered: [list]
Technologies Developed: [list]
Combats Observed: X
Combat Windows: Yes/No
Card Display: Images / Fallback
Issues Found: [none or list]
Screenshots: [count]
Duration: [minutes]
```

---

## Final Verification Checklist

- [ ] Played at least 2 complete games
- [ ] Saw all major UI components
- [ ] Tested multiple races
- [ ] Researched technology
- [ ] Built units
- [ ] Observed combat
- [ ] Verified card display
- [ ] Tested fallback (no VASSAL)
- [ ] No console errors
- [ ] Game runs smoothly
- [ ] All phases complete correctly
- [ ] 40+ screenshots captured

---

## When Done

1. **Collect Screenshots**
   - Move all images to `./screenshots/manual-testing/`
   - Total should be 40+ images

2. **Create Summary Report**
   - Document findings
   - List any issues
   - Note which features worked

3. **Save Results**
   - Results in `manual-testing-results.json`
   - Include game duration, races, units, tech

---

**Good luck! Have fun testing the game!** 🎮✨

Remember: You're not just testing - you're playing an actual game with all new features visible and interactive. Enjoy!
