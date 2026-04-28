# QA Checklist: Onboarding Persistence & Plain Language

**Issues**: #133, #134
**Branch**: `feature/onboarding-persistence-and-plain-language`

---

## Pre-Test Setup

- [ ] Start the app locally (`pnpm dev`)
- [ ] Open browser DevTools → Application → Local Storage (to monitor keys)
- [ ] Have a GitHub PAT ready for integration testing
- [ ] Clear localStorage before starting (`localStorage.clear()` in console)

---

## A. Onboarding Persistence — Happy Paths

### A1. Pack Flow Resume
- [ ] Navigate to `/onboarding`
- [ ] Select "PR Health" pack
- [ ] Connect GitHub (step 1) → advance to step 2 (configure)
- [ ] Select a repository
- [ ] **Close the browser tab**
- [ ] Reopen `/onboarding`
- [ ] Verify: resume banner appears with "You left off on PR Health (Step 2 of 4)"
- [ ] Verify: banner shows "Connecting integrations" or "Configure" step label
- [ ] Verify: banner shows completed summary (e.g., "GitHub connected. Repository: acme/api.")
- [ ] Click "Continue PR Health"
- [ ] Verify: lands on step 2 with repo pre-filled
- [ ] Verify: progress bar does a 600ms "catch-up" animation from 0% to saved position

### A2. Scan Flow Resume
- [ ] Navigate to `/onboarding`
- [ ] Select "Scan my GitHub"
- [ ] Complete the scan, reach suggestions step
- [ ] **Close the browser tab**
- [ ] Reopen `/onboarding`
- [ ] Verify: resume banner appears for scan flow
- [ ] Click "Continue" → scan results restored from cache

### A3. Custom Rule Resume
- [ ] Navigate to `/onboarding`
- [ ] Select "Build custom rule"
- [ ] Connect a provider, select a template (reach step 2)
- [ ] **Close the browser tab**
- [ ] Reopen `/onboarding`
- [ ] Verify: resume banner appears for custom rule flow
- [ ] Click "Continue" → lands on step 2 with provider/template pre-selected

### A4. Completion Clears State
- [ ] Complete any onboarding flow end-to-end
- [ ] Check localStorage: `tinyops_onboarding_progress` key should be gone
- [ ] Navigate back to `/onboarding` → no resume banner

---

## B. Onboarding Persistence — Edge Cases

### B1. Quick Start Excluded
- [ ] Start Quick Start flow, close browser mid-flow
- [ ] Reopen `/onboarding` → **no resume banner** (Quick Start is excluded)

### B2. "Start Fresh"
- [ ] Save some progress, return to `/onboarding`
- [ ] Verify: "Start fresh" button text visible with subtitle "Resets your setup choices. Connections and policies stay."
- [ ] Click "Start fresh"
- [ ] Verify: banner disappears, localStorage key removed
- [ ] Verify: ProblemPicker is visible, no errors

### B3. "Skip Setup" Clears Progress
- [ ] Save some progress on pack flow, go back to picker
- [ ] Click "Skip setup" in the header
- [ ] Verify: redirects to `/dashboard`
- [ ] Check localStorage: progress key gone

### B4. Custom Rule "Skip Setup"
- [ ] Start custom rule flow, advance past step 1
- [ ] Click "Skip setup" in the custom rule header
- [ ] Verify: redirects to `/dashboard`, localStorage cleared

### B5. URL Param Override
- [ ] Save progress on PR Health
- [ ] Navigate to `/onboarding?pack=cost-guard`
- [ ] Verify: **no resume banner** (URL param takes precedence)
- [ ] Verify: Cost Guard flow starts directly

### B6. TTL Expiry (72 hours)
- [ ] Save progress
- [ ] In console: modify `tinyops_onboarding_progress` → set `savedAt` to 73 hours ago
- [ ] Refresh `/onboarding`
- [ ] Verify: no resume banner, localStorage key cleaned up

### B7. Stale Integration (Regression Alert)
- [ ] Connect GitHub in pack flow, advance to step 2
- [ ] Close tab, revoke the GitHub token
- [ ] Reopen `/onboarding`, click "Continue"
- [ ] Verify: flow regresses to step 1
- [ ] Verify: yellow alert appears: "Your GitHub connection expired while you were away. Reconnect to continue where you left off."

### B8. Already-Activated Pack
- [ ] Save progress on PR Health
- [ ] Separately activate PR Health via `/policies` (create policies manually)
- [ ] Return to `/onboarding`
- [ ] Verify: **no resume banner** (pack already activated)

### B9. Multi-Tab Sync
- [ ] Open `/onboarding` in Tab A (shows resume banner)
- [ ] Open `/onboarding` in Tab B
- [ ] In Tab B, click "Start fresh"
- [ ] Verify: Tab A's banner disappears (via StorageEvent)

### B10. Incognito / Private Mode
- [ ] Open `/onboarding` in incognito/private window
- [ ] Complete some steps → no errors
- [ ] Close and reopen → no resume banner (expected, localStorage doesn't persist)

### B11. Progress Saved Indicator
- [ ] Start pack onboarding, advance a step
- [ ] Verify: brief "Progress saved" text appears near the progress bar for ~1.5 seconds

### B12. Back Button Watermark
- [ ] Start pack flow, advance to step 3
- [ ] Click Back to go to step 2
- [ ] Close browser
- [ ] Reopen `/onboarding` → banner should show step 3 (highest watermark), not step 2

### B13. beforeunload on Activation
- [ ] Reach step 4 (Activate) in pack flow
- [ ] Click "Activate"
- [ ] While activating, try to close the browser tab
- [ ] Verify: browser warns about leaving the page

---

## C. Plain Language — Terminology Changes

### C1. Enforcement Picker
- [ ] Navigate to `/policies/new`
- [ ] Reach step 3 (Enforcement)
- [ ] Verify: step description says "What happens when a PR fails?"
- [ ] Verify: picker heading says "When a PR fails"
- [ ] Verify: transition hint "(previously: Enforcement Level)" visible below heading

### C2. Policy Detail Page
- [ ] View any existing policy at `/policies/[id]`
- [ ] Verify: stat card says "Checks run" (not "Evaluations")
- [ ] Click the "Check history" tab (not "Evaluations")
- [ ] Verify: transition hint "(previously: Evaluations)" appears when tab is active
- [ ] If no check history: verify empty state says "No checks yet — this policy will run the next time a PR is pushed"

### C3. Rule State Control
- [ ] View any rule at `/rules/[id]`
- [ ] Verify: mode toggle shows "Off / Watch / Live" (not "Shadow")
- [ ] Verify: transition hint "(previously: Shadow)" visible below toggle

### C4. Rule Detail — Watch Mode
- [ ] Set a rule to Watch mode (formerly Shadow)
- [ ] Verify: header badge says "Watch"
- [ ] Verify: tip banner says "Use Watch mode to verify..."
- [ ] Verify: execution list shows "watch" badge (not "shadow")
- [ ] Verify: "Would have executed" section heading is lowercase

### C5. Enable Watch Mode Dialog
- [ ] Trigger the mode change confirmation dialog
- [ ] Verify: title says "Enable Watch Mode?" (not "Shadow Mode")
- [ ] Verify: body says "Watch runs count toward..." (not "Shadow runs")
- [ ] Verify: button says "Enable Watch" (not "Enable Shadow")

### C6. Watch Empty State
- [ ] View a rule in Watch mode with no executions yet
- [ ] Verify: heading says "Watch mode is active"
- [ ] Verify: body says "Watch results will appear here"
- [ ] Verify: footer says "Watch-mode checks count toward your daily execution limit"

### C7. Simulation Summary
- [ ] View a rule with Watch mode data
- [ ] Verify: section heading says "Watch Mode" (not "Shadow Mode")
- [ ] Verify: stat card says "Watch Runs" (not "Shadow Runs")
- [ ] Verify: stat card says "Checks" (not "Evaluations")

### C8. Confidence Meter
- [ ] View a rule with confidence meter visible
- [ ] Verify: status text says "Waiting for first check..." (not "evaluation")
- [ ] Inspect with screen reader / DevTools: aria-label says "Watch confidence: X of Y..."

### C9. Time Constraints
- [ ] Open a rule's edit/detail view with time constraints
- [ ] Verify: section heading says "Timing rules" (not "Schedule Constraints")
- [ ] Verify: transition hint "(previously: Schedule Constraints)" visible

### C10. Rules List Page
- [ ] Navigate to `/rules`
- [ ] View a rule in Watch mode
- [ ] Verify: badge shows "Watch" (not "Shadow")

### C11. Enforcement Badge (aria)
- [ ] Inspect an enforcement badge with browser DevTools
- [ ] Verify: `aria-label` says "Policy response: Observe" (not "Enforcement level: Observe")

---

## D. Accessibility

- [ ] Tab through the resume banner: Continue button is first focus target, then Start fresh
- [ ] Resume banner has `role="status"`
- [ ] Enforcement picker radiogroup has `aria-label="PR failure response"`
- [ ] Confidence meter has `aria-label="Watch confidence: X of Y successful runs"`
- [ ] "Progress saved" indicator has `aria-live="polite"`
- [ ] All transition hints are readable by screen reader (plain text, no interaction needed)

---

## E. Regression Checks

- [ ] Quick Start flow works end-to-end (unchanged)
- [ ] Pack onboarding works end-to-end without resuming (fresh start)
- [ ] Scan flow works end-to-end without resuming (fresh start)
- [ ] Custom rule flow works end-to-end without resuming (fresh start)
- [ ] Policy creation flow works (enforcement step updated but functional)
- [ ] Rule mode toggle works (Watch/Off/Live all functional)
- [ ] All existing pages load without errors (check browser console)

---

## F. No-Op Verifications

- [ ] No new API endpoints were created
- [ ] No database migration files needed
- [ ] No changes to URL routes
- [ ] API responses still use `enforcementLevel`, `evaluationCount` etc. (unchanged)
- [ ] Badge CSS variant `"shadow"` still works (internal class, not renamed)
