# StarCraft: TBG — UX ROADMAP (Updated)

## ✅ COMPLETED (This Session)

### Quick Wins (High Impact, Low Effort)
- [x] **Unit count badges on planets** - Shows "3U", "5U" in red badge format
- [x] **Enhanced area tooltips** - Multiline tooltips with yield, workers, occupants, base info
- [x] **Strength Comparison panel** - Military power comparison across all factions
- [x] **Colorblind-friendly palette toggle** - Switch to accessible color scheme with WCAG compliance
- [x] **Improved turn tracker** - Sticky position, better contrast, glow on active player

---

## 🎯 NEXT PRIORITIES (Ranked by Impact/Effort Ratio)

### TIER 1: HIGH IMPACT, LOW EFFORT
**Estimated effort: 1-3 hours each**

#### 1. **Full Planet Details Modal**
- Click info icon (🔍) or planet card to show detailed modal
- Display: owner, all areas, units, buildings, resources, strategic status, routes
- Helps players assess value before placing orders
- **Files:** Enhance `PlanetDetail.tsx`, improve styling, add ownership display
- **Impact:** HIGH | **Effort:** ▰▰○

#### 2. **Legal Action Target Highlighting**
- When player selects an action (Build, Mobilize, etc.), highlight planets where that action is legal
- Show glow/pulse effect on targetable planets
- Show which areas are valid if per-area actions exist
- **Files:** `BoardPanel.tsx`, `styles.css`, modify click handlers
- **Impact:** HIGH | **Effort:** ▰▰○

#### 3. **Keyboard Shortcuts Cheat Sheet**
- Add optional overlay showing available shortcuts
- Tab → cycle through panels
- Arrow keys → navigate order stack
- 1-6 → quick faction select
- Escape → cancel current action
- **Files:** New `KeyboardHelpPanel.tsx`, `App.tsx`
- **Impact:** MEDIUM | **Effort:** ▰▰○

---

### TIER 2: HIGH IMPACT, MEDIUM EFFORT
**Estimated effort: 3-6 hours each**

#### 4. **Combat Visual Preview**
- When placing a combat order, show predicted outcome
- Display attacker pairings, support options, likely winners
- Let player "what-if" before committing
- **Files:** New `CombatPreview.tsx`, `ExecutionDecisionPanel.tsx`, game.ts prediction helpers
- **Impact:** HIGH | **Effort:** ▰▰▰

#### 5. **Unit/Building/Tech Hover Details**
- Detailed rules text on hover for units, buildings, technology cards
- Show costs, bonuses, special abilities
- Pull from `CATALOG` and display formatted
- **Files:** `FactionPanel.tsx`, `ExecutionDecisionPanel.tsx`, new `TooltipContent.tsx`
- **Impact:** MEDIUM | **Effort:** ▰▰○

#### 6. **Full Game State Inspector** (Dev Tool)
- Collapsible debug panel showing full game JSON
- Toggle-able via URL param (`?debug=1`) or keyboard shortcut
- Helps identify state issues and verify game integrity
- **Files:** New `GameInspector.tsx`, `App.tsx`
- **Impact:** LOW | **Effort:** ▰▰○ (but useful for development)

#### 7. **Combat Resolution Columnar UI**
- When combat occurs, show formatted columns:
  - Left column: Attacker units + cards played
  - Middle: Combat outcome (winner, casualties)
  - Right column: Defender units + cards played
- More visual than current text output
- **Files:** `ExecutionDecisionPanel.tsx`, new `CombatDisplay.tsx`
- **Impact:** MEDIUM | **Effort:** ▰▰▰

---

### TIER 3: MEDIUM IMPACT, MEDIUM EFFORT
**Estimated effort: 4-8 hours each**

#### 8. **Undo/Confirm Order Placement**
- After placing order, show undo button for brief period
- Allows reviewing entire order stack before locking
- **Files:** `PlanningControls.tsx`, `App.tsx`, state management
- **Impact:** MEDIUM | **Effort:** ▰▰○

#### 9. **Faction Strength Comparison Chart**
- Advanced visualization (radar chart or bar chart)
- Compare units, tech, conquest, CP, resource workers
- Helps strategic decision-making
- **Files:** New `FactionComparison.tsx`, potential D3.js integration
- **Impact:** MEDIUM | **Effort:** ▰▰▰

#### 10. **Zoom/Pan Lock Toggle**
- Add lock icon to allow/prevent accidental panning
- Remember user's preference per session
- **Files:** `BoardPanel.tsx`, `styles.css`
- **Impact:** LOW | **Effort:** ▰○○

#### 11. **Dark Mode / Light Mode Toggle**
- Alternative theme with inverted colors
- Good for accessibility and user preference
- **Files:** `App.tsx`, new CSS theme variables
- **Impact:** MEDIUM | **Effort:** ▰▰○

---

### TIER 4: POLISH & ACCESSIBILITY
**Estimated effort: 2-4 hours each**

#### 12. **Animations & Transitions**
- Smooth fade-in for new units on planets
- Pulse animation on active player's turn
- Slide in/out for panels
- **Files:** `styles.css`, individual component styling
- **Impact:** LOW | **Effort:** ▰▰○

#### 13. **WCAG 2.1 AA Compliance Audit**
- Screen reader support
- Color contrast verification
- Keyboard navigation audit
- Focus indicators on all interactive elements
- **Files:** All components, `styles.css`
- **Impact:** HIGH | **Effort:** ▰▰▰

#### 14. **Responsive Design Polish**
- Test at 768px, 1024px, 1920px+ viewports
- Adjust sidebar/center layout for narrow screens
- Improve mobile touch targets
- **Files:** `styles.css`, media queries
- **Impact:** MEDIUM | **Effort:** ▰▰○

#### 15. **Game Log with Search/Filter**
- Searchable action log (by faction, action type, round)
- Filter by player to track their decisions
- Export to text for post-game review
- **Files:** Enhance `LogPanel.tsx`, add filter UI
- **Impact:** LOW | **Effort:** ▰▰○

---

### TIER 5: ADVANCED FEATURES
**Estimated effort: 8+ hours each**

#### 16. **Save/Load Game Snapshots**
- Save mid-game to resume later
- Multiple save slots
- Auto-save on phase transitions
- **Files:** Enhance `persistence.ts`, add save-slot UI
- **Impact:** MEDIUM | **Effort:** ▰▰▰

#### 17. **Replay / Spectator Mode**
- Record all actions during game
- Play back at any speed
- Watch from different player perspectives
- **Files:** New `ReplayPlayer.tsx`, `game.ts` action logging
- **Impact:** LOW | **Effort:** ▰▰▰

#### 18. **AI Difficulty Levels**
- Easy / Normal / Hard modes for AI opponents
- Adjust AI decision-making, risk tolerance
- **Files:** `ai/baseline.ts`, `ai/leader.ts`, difficulty parameter
- **Impact:** MEDIUM | **Effort:** ▰▰○

#### 19. **Statistics Tracking Dashboard**
- Win rates by faction
- Average game length
- Most-played factions
- Victory paths taken (Normal, Special, Tech, etc)
- **Files:** New `StatsPanel.tsx`, enhance `persistence.ts`
- **Impact:** LOW | **Effort:** ▰▰○

#### 20. **Multiplayer Chat & Notes**
- In-game text chat between players
- Shared notes board for coordinating
- **Files:** New `ChatPanel.tsx`, enhance `net/session.ts`
- **Impact:** LOW | **Effort:** ▰▰▰

---

## 📊 IMPACT/EFFORT MATRIX

```
HIGH IMPACT
    ↑
    │  ★ Legal targets      ★ Planet details    ★ Combat preview
    │  ★ Colorblind mode   ★ Turn tracker       ★ Keyboard help
    │  ★ Unit badges       ★ Tooltips           ★ Combat display
    │  
    │                        ★ Undo/confirm     ★ WCAG audit
    │                        ★ Faction strength  ★ Dark mode
    │                        ★ Responsive       ★ Animations
    │
    └────────────────────────────────────────────────→ LOW EFFORT
```

---

## 🗓️ RECOMMENDED SPRINT SEQUENCE

### Sprint 1 (This session / Next 2-3 hours)
1. Full Planet Details Modal
2. Legal Action Target Highlighting
3. Keyboard Shortcuts Cheat Sheet

### Sprint 2 (Following session / 4-6 hours)
1. Combat Visual Preview
2. Hover Detail Tooltips (units, tech, buildings)
3. Turn Tracker Improvements (if not done)

### Sprint 3 (Polish phase / 3-4 hours)
1. WCAG Compliance Audit
2. Responsive Design Fixes
3. Animations & Transitions

### Future (Lower priority / As time allows)
- Save/Load snapshots
- Replay mode
- AI difficulty levels
- Stats dashboard
- Multiplayer chat

---

## 🎮 TESTING CHECKLIST (After Each Improvement)

- [ ] Build succeeds (`npm run build`)
- [ ] All tests pass (`npm test`)
- [ ] No TypeScript errors
- [ ] Visual inspection in browser (multiple viewports)
- [ ] Keyboard navigation works
- [ ] Tooltips & hover effects responsive
- [ ] Dark mode (colorblind mode) visually correct
- [ ] Performance acceptable (no lag on large games)

---

## 📝 IMPLEMENTATION NOTES

### CSS Variables Strategy
All major colors now use CSS custom properties:
- `--color-terran`, `--color-protoss`, `--color-zerg` (race-based)
- `--color-raynor`, `--color-mengsk`, etc. (faction-specific)
- Theme switching via `[data-colorblind="true"]` selector

This enables easy theme additions (e.g., dark mode) without refactoring component code.

### Component Patterns to Follow
- Use `useCallback` and `useMemo` to prevent unnecessary re-renders
- Keep state as close to usage as possible
- Use React hooks for localStorage persistence
- Leverage CSS `var()` for theming instead of inline styles

### Files Most Likely to Need Modification
- `src/ui/BoardPanel.tsx` - Main board display
- `src/ui/ExecutionDecisionPanel.tsx` - Combat & order placement UI
- `src/ui/styles.css` - All styling
- `src/ui/App.tsx` - Main app layout
- `src/engine/game.ts` - Combat logic (for preview feature)

---

## 🚀 Success Metrics

After completing Tier 1 + Tier 2 priorities:
- [ ] Usability test suite shows 18+ of 20 tests passing
- [ ] No player confusion about legal actions
- [ ] Combat outcomes clear before placement
- [ ] Accessibility tools available (colorblind mode, keyboard shortcuts)
- [ ] Turn order always visible and clear
- [ ] Performance remains smooth (60 FPS target)

---

## 📋 NOTES

- **Fidelity First:** No shortcuts on game rules—UI polish should not compromise rule accuracy
- **Mobile-First Design Consideration:** Consider touch-friendly targets (32px minimum)
- **Accessibility:** Every improvement should include keyboard navigation and screen reader testing
- **Performance:** Monitor bundle size—keep features modular and lazy-load when possible
