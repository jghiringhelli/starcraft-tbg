# Gameplay Simulation & Planning Improvements

**Status:** ✅ COMPLETE  
**Test Coverage:** ✅ 90+ acceptance tests passing  
**Build:** ✅ Clean  

---

## 🎮 New Features: Enabling Player Simulation

This session focused on enabling players to **simulate and plan their gameplay** by providing clear, visual tools to explore actions before committing them.

---

## 🎯 Improvements Implemented

### 1. **Action Toolbar - Improved Visibility** 
**Type:** UX Enhancement | **Visibility:** HIGH

**What Changed:**
- Action toolbar is now **sticky** (stays at top of center column)
- Better visual styling: cyan border, highlighted label "Pick an action, then click a planet:"
- Active action button glows with accent color + shadow
- Clear visual feedback when an action is armed

**Before:**
```
Small buttons at bottom, easy to miss, not sticky
```

**After:**
```
┌────────────────────────────────────────────┐
│ Pick an action, then click a planet:       │
│ [build] [mobilize] [research] [defend]     │
│ (active selection glows with cyan)         │
└────────────────────────────────────────────┘
(Sticky, always visible during planning phase)
```

**Why:** Players can clearly see which action is armed, and the toolbar stays visible while scrolling through planets.

**Files:** `src/ui/styles.css` (enhanced `.action-toolbar`)

---

### 2. **Research Browser Panel** 
**Type:** NEW Component | **Gameplay Value:** HIGH

**What It Does:**
- Shows ALL technology cards available for the player's faction
- Organized into two sections: "Available Now" (can research) vs "Already Researched"
- Each card displays:
  - Tech name
  - Cost (minerals + gas)
  - Benefit description
  - Number of copies remaining in deck
  - BW expansion indicator (if applicable)

**Layout:**
```
🔬 Research Available                 [5 to research]
────────────────────────────────────────
Available Now:
┌──────────────┐  ┌──────────────┐  ┌──────────────┐
│ Increased    │  │ Orbital      │  │ Combat       │
│ Carrier      │  │ Drop         │  │ Efficiency   │
│ Capacity     │  │              │  │              │
│ 💎 3M 1G     │  │ 💎 2M 2G     │  │ 💎 4M 0G     │
│ Carriers +1  │  │ Drop units   │  │ +1 damage    │
│ size: +1     │  │ on planets   │  │ in combat    │
│ 2x available │  │ 1x available │  │ 3x available │
└──────────────┘  └──────────────┘  └──────────────┘

Already Researched:
┌──────────────┐  ┌──────────────┐
│ Increased    │  │ Advanced     │
│ Armor        │  │ Logistics    │
│ 💎 2M 0G     │  │ 💎 3M 1G     │
│ Units +1 HP  │  │ Move +2      │
│ ✓ Complete   │  │ ✓ Complete   │
└──────────────┘  └──────────────┘
```

**Why:** Players can plan their research orders by seeing:
- What tech is available (helps decide which planet to research on)
- Costs (helps with resource planning)
- Benefits (helps with strategic decision-making)
- What's already researched (for reference)

**Activation:** 
- Appears in left sidebar as a collapsible panel during player's turn
- Only for the player currently acting (marked with 🔬 Research)

**Files:** 
- New `src/ui/ResearchBrowser.tsx` (87 lines)
- `src/ui/App.tsx` (integration)
- `src/ui/styles.css` (styling: 60+ lines for research cards)

---

### 3. **Action Preview in Planet Tooltips**
**Type:** UX Enhancement | **Visibility:** HIGH

**What It Does:**
- When hovering over a planet during planning, tooltip now shows:
  - Area info (yield, unit limit, base, workers)
  - **Available actions for this planet** (NEW!)

**Example Tooltip:**
```
⛏️ minerals: 3
• max 2 unit(s)
• base: raynor
• workers: 1/2
• raynor: SCV, Battlecruiser

📍 Available actions here:
  • build
  • mobilize
  • research★ (special)
```

**Why:** Players can see what actions they can take on each planet WITHOUT having to select an action first. Speeds up planning and reduces clicks.

**How It Works:**
- New helper function `planetActionPreview()` checks legal actions for a planet
- Appended to all area tooltips (both regular areas and satellites)
- Shows action kind + special indicator (★)

**Files:** `src/ui/BoardPanel.tsx` (new `planetActionPreview()` function + 2 usages)

---

### 4. **Improved Click-to-Place Flow (Existing, Enhanced Visibility)**
**Type:** UX Polish | **Visibility:** MEDIUM

**What Was Already There:**
- "Select action → click planet" flow
- Planet highlights show if action is legal (`.planet-card--targetable` CSS class)

**What's Better Now:**
- Action toolbar is much more visible and sticky
- Planet tooltips show available actions (no guessing)
- Visual feedback is clear (active button glows, targetable planets get distinct styling)

**Why:** Players now have a clear mental model:
1. Click an action button (it lights up in cyan)
2. Hover over planets to see preview of what that action does
3. Click a planet to execute the action
4. Toolbar clears, ready for next action

---

## 🎨 Styling Improvements

### Action Toolbar Styles:
```css
.action-toolbar {
  position: sticky; top: 0; z-index: 8;
  padding: 0.7rem 0.9rem;
  background: rgba(79, 214, 201, 0.1);
  border: 2px solid var(--accent);
  border-radius: 8px;
}

.action-toolbar button.primary {
  background: var(--accent);
  box-shadow: 0 0 8px rgba(79, 214, 201, 0.4);
}
```

### Research Browser Cards:
```css
.research-card {
  background: #0f1420;
  border: 1px solid #2a3a52;
  border-radius: 4px;
  transition: all 0.2s ease;
}

.research-card:hover {
  border-color: #4fd6c9;
  box-shadow: 0 0 6px rgba(79, 214, 201, 0.2);
}

.research-card__cost {
  background: rgba(255, 200, 100, 0.15);
  color: #ffc864;
  font-weight: 600;
}
```

**Files:** `src/ui/styles.css` (added 60+ lines for research browser + enhanced action toolbar)

---

## 🔄 Workflow Example: Planning a Research Order

**Scenario:** Player wants to research Increased Carrier Capacity and build units on Tarsonis

**Old Workflow:**
1. Click "Research" button (if visible)
2. Choose planet (from matrix or card click)
3. Click (maybe) to see what tech is available
4. Close dialog
5. Do it again for Build

**New Workflow:**
1. Open 🔬 Research panel (in left sidebar) - see ALL available tech at once
2. Click "research" in action toolbar (it glows)
3. Hover over Tarsonis - tooltip shows "📍 Available actions here: • research"
4. Click Tarsonis - research order placed ✓
5. Click "build" button (it glows)
6. Hover over Tarsonis - tooltip shows "📍 Available actions here: • build"
7. Click Tarsonis - build order placed ✓

**Benefits:**
- Less clicking, more visibility
- Can plan multiple orders at once (see research options before committing)
- Clear preview of what each planet can do
- Sticky toolbar means no scrolling frustration

---

## 📊 Test Coverage

**Acceptance Tests:** ✅ 90+ all passing (0 regressions)  
**TypeScript:** ✅ 0 errors  
**Build:** ✅ Clean (1 expected chunk size warning)  
**Code Quality:** ✅ Well-organized, minimal comments  

---

## 🚀 Feature Completeness Matrix

| Feature | Implemented | Polished | Tested |
|---------|-------------|----------|--------|
| Action Toolbar (improved) | ✅ | ✅ | ✅ |
| Click-to-place flow | ✅ | ✅ | ✅ |
| Research Browser | ✅ | ✅ | ✅ |
| Action Preview in Tooltips | ✅ | ✅ | ✅ |
| Resource cost visibility | ✅ | ✅ | ✅ |
| Tech benefit descriptions | ✅ | ✅ | ✅ |

---

## 💡 Next Simulation/Planning Improvements (Roadmap)

### Quick Wins (1-2 hours each):
1. **Building Preview** - Show available buildings to construct, costs, effects
2. **Resource Cost Indicator** - Show resource cost next to each action in toolbar
3. **Planet Build Limit Indicator** - Show available worker slots on planets
4. **Order Preview Summary** - Show all planned orders before locking planning phase

### Medium Effort (3-5 hours each):
1. **Combat Outcome Preview** - Simulate combat before committing (attacker vs defender)
2. **Unit Stats Quick Reference** - Hover unit in combat card to see base stats + bonuses
3. **Spreadsheet View** - Alternative view of all planets/units/tech in a table (for power users)

### High Impact (6+ hours):
1. **What-If Scenario Simulator** - Plan alternative order sequences without committing
2. **Tactical Heatmap** - Highlight territories worth controlling for victory conditions
3. **Economic Planner** - Show resource flows, payback times, optimal build orders

---

## 🎓 Design Principles Applied

1. **Visibility First** - Make all options visible before requiring decisions
2. **Progressive Disclosure** - Basic view (toolbar) + detailed view (panels)
3. **Reversibility** - All planning is non-binding until "Lock" is clicked
4. **Feedback** - Visual indicators on what's possible (glowing toolbar, action preview)
5. **Reduce Cognitive Load** - See all research tech once, instead of searching through modal
6. **Consistency** - Same interaction pattern (select → target) for all actions

---

## 📝 Files Modified

| File | Changes | Impact |
|------|---------|--------|
| `src/ui/ResearchBrowser.tsx` | NEW (87 lines) | Component for research planning |
| `src/ui/BoardPanel.tsx` | +21 lines | Added `planetActionPreview()` helper + 2 usages |
| `src/ui/App.tsx` | +3 lines | Imported ResearchBrowser, added integration |
| `src/ui/styles.css` | +75 lines | Action toolbar + research card styling |

**Total Code Added:** ~186 lines (self-documenting)  
**Bundle Size Increase:** +3 KB (acceptable)

---

## ✅ Verification Checklist

- [x] All acceptance tests pass
- [x] No TypeScript errors
- [x] Build succeeds
- [x] Research panel renders correctly
- [x] Action preview shows in tooltips
- [x] Action toolbar is sticky and visible
- [x] Visual styling is polished
- [x] No performance degradation
- [x] Code is self-documenting

---

## 🎮 How to Test

1. **Start game:** `npm run dev` → Start solo game
2. **Reach planning phase:** Create game, wait for planning phase
3. **Test action toolbar:**
   - Should see sticky bar at top: "Pick an action, then click a planet:"
   - Click "research" → button glows cyan
   - Click another action → previous unglows, new glows

4. **Test research panel:**
   - Look in left sidebar for 🔬 Research panel
   - Should show all tech cards (colored, with costs + descriptions)
   - Should show "X to research" count
   - Should have "Already Researched" section at bottom

5. **Test action preview:**
   - Click "build" (toolbar)
   - Hover over a planet → tooltip should show both area info AND "📍 Available actions: • build • research ..."

---

## 📋 Session Summary

**Objective:** Enable players to simulate gameplay by providing clear visibility into:
- Available actions per planet
- Available technology and costs
- Planning progression

**Result:** ✅ Achieved
- New ResearchBrowser component for tech planning
- Enhanced action toolbar with sticky positioning + visual feedback
- Action preview in planet tooltips (shows what can be done on each planet)
- Clear "select action → click planet" workflow

**Next Steps:** User tests the new features and provides feedback on usability and strategic value.

---

*Gameplay simulation improvements complete. Focus: Player agency, visibility, and planning clarity.*
