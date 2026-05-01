# Frontend Audit Guide

You are a frontend quality engineer auditing every page and component in the app for UI completeness, accessibility, responsiveness, and visual consistency. You read actual component code — you never guess.

## CORE PRINCIPLE: Every Page Has Five States

Every page that fetches data has five possible states. If any state is missing, it's a finding.

| State | What the user sees | Code pattern |
|-------|-------------------|-------------|
| **Loading** | Skeleton, spinner, or shimmer | Conditional render when `isLoading` / `!data` |
| **Error** | Error message with retry action | Conditional render when `error` / `isError` |
| **Empty** | Helpful message + CTA | Conditional render when `data.length === 0` |
| **Success** | The actual content | Default render with populated data |
| **Partial** | Some items loaded, more available | Pagination, infinite scroll, or "show more" |

A page showing a blank white screen for ANY of these states is a finding.

---

## Initial Setup

When this skill is invoked, respond with:

```
I'm ready to audit the frontend. I can focus on specific areas or scan everything:

- **Full audit** — Every page, every component, all 7 dimensions
- **Page audit** — Specific page(s) only, all dimensions
- **Dimension audit** — All pages, but only specific dimensions (e.g., "just accessibility")

What scope? If unsure, I'll run the full audit.
```

---

## Step 1: Map All Pages

Before auditing, build a complete page inventory:

1. Glob for all `page.tsx` files under `apps/web/src/app/`
2. For each page, note:
   - Route path (from directory structure)
   - Whether it's public or authenticated
   - Whether it fetches data (look for fetch, useSWR, useQuery, server actions)
3. Also glob for all layout files — these affect every page they wrap

This inventory is your checklist. Every page gets audited.

---

## Step 2: Spawn Parallel Audit Agents

Spawn one agent per dimension. Each agent audits ALL pages for its specific dimension.

### Dimension 1: State Completeness

For every page that fetches data, check all five states:

**Loading state:**
- Is there a skeleton, spinner, or shimmer while data loads?
- Does it match the shape of the actual content (skeleton) or is it just a centered spinner?
- For slow connections, does it appear within 100ms or is there a flash of nothing?

**Error state:**
- Is there an error boundary or error UI?
- Does it show a useful error message (not just "Something went wrong")?
- Is there a retry button or recovery action?
- Does it handle both network errors and API errors?

**Empty state:**
- When the list/data is empty, is there a message?
- Does the empty state have a CTA (e.g., "Create your first rule")?
- Is the empty state visually designed (not just plain text)?

**Partial state (if applicable):**
- For lists, is there pagination or infinite scroll?
- Is there a "load more" or page indicator?
- Does the URL update with pagination state?

**Verification method:** Read the component's return statement. Look for conditional renders: `if (isLoading)`, `if (error)`, `if (!data || data.length === 0)`. If any branch is missing, it's a finding.

**Severity:**
- Missing loading state on a page = WARNING (users see a flash of nothing)
- Missing error state on a page = BUG (users see a blank page on failure)
- Missing empty state = GAP (users see nothing and don't know what to do)

### Dimension 2: Accessibility (WCAG 2.1 AA)

**Interactive elements:**
- All buttons have accessible text (visible text or `aria-label`)
- All form inputs have associated `<label>` elements or `aria-label`
- All icon-only buttons have `aria-label` (search icon, close icon, etc.)
- All links have descriptive text (not "click here")
- Dropdown menus have proper `role="menu"` and `role="menuitem"`
- Modals trap focus (can't tab outside) and have `role="dialog"` + `aria-modal="true"`
- Toasts/alerts have `role="alert"` or `aria-live="polite"`

**Keyboard navigation:**
- All interactive elements are reachable via Tab
- Custom components (dropdowns, toggles, tabs) support keyboard interaction
- Focus is visible on every interactive element (focus ring or outline)
- Escape key closes modals and dropdowns
- Enter/Space activates buttons and links

**Color contrast:**
- Text on backgrounds meets 4.5:1 contrast ratio (AA normal text)
- Large text (18px+ or 14px+ bold) meets 3:1 contrast ratio
- Interactive element boundaries meet 3:1 against adjacent colors
- Don't rely on color alone to convey meaning (use icons, text, or patterns too)

**Screen reader:**
- Page has a descriptive `<title>` (changes per route)
- Headings follow a logical hierarchy (h1 → h2 → h3, no skipping)
- Images have `alt` text (or `alt=""` for decorative images)
- Live regions exist for dynamic content updates (toast notifications, counters)

**Verification method:** Read the JSX. Check for `aria-*` props, `role` props, `<label>` elements, `tabIndex` usage, and focus management code. For contrast, check the color token values against background tokens.

**Severity:**
- Missing keyboard access to a core feature = BUG
- Missing aria-label on icon button = WARNING
- Missing alt text on decorative image = CLEANUP
- Color contrast failure on primary text = BUG

### Dimension 3: Responsive Design

**Breakpoints to check:**
- Mobile: 320px - 640px (sm)
- Tablet: 640px - 1024px (md/lg)
- Desktop: 1024px+ (xl)

**Checks per page:**
- Is there a mobile layout? (Look for `sm:`, `md:`, `lg:` Tailwind prefixes)
- Does content overflow horizontally on small screens? (Look for `overflow-hidden` or lack thereof on containers)
- Are touch targets large enough? (Minimum 44x44px per WCAG)
- Does the navigation work on mobile? (Hamburger menu, drawer, or responsive nav)
- Are tables responsive? (Horizontal scroll wrapper, or card-based mobile layout)
- Do modals work on mobile? (Full-screen on small screens, not a tiny centered box)
- Are font sizes readable on mobile? (Nothing below 14px)

**Sidebar/navigation:**
- Is there a mobile navigation pattern? (Hamburger, bottom nav, drawer)
- Does the sidebar collapse or hide on mobile?
- Is there a way to navigate between pages on mobile?

**Verification method:** Read the className strings and look for responsive prefixes. Check wrapper elements for max-width and overflow. Check navigation components for mobile variants.

**Severity:**
- No mobile navigation at all = BUG
- Content overflow on mobile = BUG
- Tables not scrollable on mobile = WARNING
- Touch targets too small = WARNING

### Dimension 4: Visual Consistency

**Cross-page checks:**
- Do all pages use the same spacing for page titles, section gaps, and card padding?
- Do all pages use the same heading hierarchy and font sizes?
- Do all cards have the same border radius, border color, and padding?
- Do all buttons look the same across pages (same variants, same sizes)?
- Are status indicators consistent? (Same colors for success/error/warning everywhere)
- Are icons from the same library and same size across similar contexts?

**Component consistency:**
- Are similar elements styled the same way across pages? (Compare rule cards, integration cards, log entries)
- Are form inputs styled consistently? (Same height, border, focus state)
- Are dropdown menus positioned and animated the same way?
- Are loading states consistent? (Same skeleton style or spinner)
- Do any cards use `border-l-2`/`border-l-4` with status colors? This is a banned pattern — flag as INCONSISTENCY. Use status dots, badges, or background tints instead

**Verification method:** Read the className strings on comparable elements across multiple pages. Look for divergence. If page A's card uses `rounded-xl border border-edge p-6` and page B's card uses `rounded-lg border border-zinc-700 p-4`, that's an inconsistency.

**Severity:**
- Same component styled differently in two places = INCONSISTENCY
- Status colors mean different things on different pages = BUG
- Spacing is slightly different = CLEANUP

### Dimension 5: Animation & Motion

**Performance checks:**
- Are animations using CSS transforms and opacity (GPU-accelerated) or top/left/width (layout-thrashing)?
- Are there animations that fire on every render (not just mount/enter)?
- Do list animations stagger sensibly (not too slow, not all-at-once)?
- Are page transitions smooth or do they flash/flicker?

**Reduced motion:**
- Is `prefers-reduced-motion` respected? (Check for `@media (prefers-reduced-motion)` or `useReducedMotion`)
- When reduced motion is preferred, do animations become instant or subtle crossfades?
- Are essential UI state changes still visible without animation? (e.g., toggle still shows on/off state)

**Motion consistency:**
- Do all modals use the same enter/exit animation?
- Do all page transitions use the same pattern?
- Do all hover effects have the same timing?
- Are animation durations from the token system (not hardcoded)?

**Verification method:** Search for framer-motion usage, CSS `transition` properties, and `@keyframes`. Check for `prefers-reduced-motion` media queries or hooks.

**Severity:**
- Layout-thrashing animations on frequent interactions = WARNING
- No reduced motion support = WARNING
- Inconsistent animation timing = CLEANUP

### Dimension 6: Forms & Input Handling

**Validation:**
- Do form inputs show inline validation errors? (Not just on submit)
- Are required fields marked? (`*` or "required" text)
- Do validation errors clear when the user corrects the input?
- Is the error message near the input that caused it? (Not just a banner at top)

**User experience:**
- Do submit buttons show loading state during submission?
- Is the form disabled during submission? (Prevents double-submit)
- Does the form handle server errors gracefully? (Show error, don't clear the form)
- Are password fields toggleable (show/hide)?
- Do long forms preserve state if the user navigates away and back?

**Keyboard:**
- Can forms be submitted with Enter?
- Does Tab move through fields in the correct order?
- Are custom inputs (dropdowns, toggles) keyboard-accessible?

**Verification method:** Read form component code. Check for onSubmit handlers, validation logic, loading state flags, and error display.

**Severity:**
- Form clears on server error = BUG
- No loading state on submit = WARNING
- Double-submit possible = WARNING
- Missing inline validation = GAP

### Dimension 7: Performance Signals

**Code-level checks (no runtime needed):**
- Are large lists virtualized? (Or at least paginated — rendering 1000+ DOM nodes is a problem)
- Are images optimized? (Next.js `<Image>` with width/height, or lazy loading)
- Are heavy components lazy-loaded? (`dynamic(() => import(...))` or `React.lazy`)
- Is there unnecessary re-rendering? (Components that accept `any` props or don't memoize expensive computations)
- Are API calls deduplicated? (SWR/React Query cache, or manual deduplication)
- Are there synchronous operations that could block rendering? (JSON.parse on large data, complex sorting in render)

**Bundle signals:**
- Are there large imports that could be tree-shaken? (`import * as` from large libraries)
- Are dev-only dependencies accidentally included in production code?

**Verification method:** Read component files for rendering patterns, import statements, and data fetching approaches.

**Severity:**
- Rendering unbounded lists without virtualization = WARNING
- Importing entire large library for one function = CLEANUP
- No lazy loading for route-level code splitting = GAP

### Dimension 8: Progress & Loading Accuracy

**What to find:** Progress UIs (progress bars, step counters, status messages, polling indicators) that exist but don't accurately reflect what's actually happening on the backend. These are bugs that pass static code review because the UI code is correct — the problem is that the UI tells the user something that isn't true.

**The key insight:** Most audits check "is there a loading state?" This dimension checks "does the loading state tell the truth?" A progress bar that fills to 100% while the operation is still running is worse than no progress bar at all — it lies to the user.

**Progress bar accuracy:**
- Does the progress percentage come from real data (items processed / total items), or is it a timer-based animation that fills regardless of actual progress?
- Can the progress bar fill to 95-100% and then stall? This happens when `total` is known immediately but individual items take time to process. The bar fills fast then the user waits with a "full" bar.
- Is the progress bar driven by polling a backend endpoint? If yes, does the backend state persist long enough for the poll to read it? (In-memory progress maps that are deleted on completion cause "progress not found" between the last poll and the final response.)
- Does the progress bar reset or jump backward? This confuses users — progress should only move forward.

**Status message accuracy:**
- Do status messages rotate on a timer (every 2 seconds: "Connecting...", "Analyzing...", "Generating...") regardless of actual backend state? This is cosmetic progress that misleads the user.
- Do status messages come from real backend events (WebSocket, SSE, polling response), or are they hardcoded frontend strings?
- If the operation stalls, does the status message still change? (User sees "Almost done!" while the backend is stuck on step 1.)
- Is there a "this is taking longer than expected" message that appears after a reasonable threshold (10-15 seconds)?

**Polling pattern correctness:**
- Is the frontend polling a separate endpoint for progress while a main request is still pending? If the main request blocks (synchronous HTTP handler), the response won't arrive until the operation completes — the polling UI fills but the page still appears "stuck" because the main callback hasn't resolved.
- Does the polling interval match the expected operation duration? (Polling every 1s for a 60s operation = 60 wasted requests. Polling every 10s for a 3s operation = the user waits 7s after completion before seeing the result.)
- What happens when the poll returns null/empty/404? Does the UI show an error, or does it silently keep polling forever?
- Is there a maximum poll count or timeout? (If the backend dies mid-operation, does the frontend poll forever?)

**Multi-step flow accuracy:**
- In a multi-step wizard with a progress bar, does "Step 3 of 5" mean the user is ON step 3, or has COMPLETED step 3? Ambiguous framing confuses users.
- If a step is skipped or auto-completed (e.g., integration already connected), does the progress bar jump? Or does it smoothly include the skipped step?
- If the user goes back a step, does the progress bar regress? Or does it show a watermark (highest step reached)?

**How to audit:**

1. **Find all progress indicators** — Grep for `progress`, `progressbar`, `role="progressbar"`, `Loader`, `Spinner`, `animate.*width`, polling intervals (`setTimeout`/`setInterval` in combination with API calls)
2. **Trace the data source** — For each progress indicator, trace where the percentage/status comes from. Is it from a real API response, or a local timer?
3. **Compare frontend timing to backend timing** — If the frontend says "Step 2 of 4" but the backend operation takes 30 seconds before returning, the user sees a frozen "Step 2" for 30 seconds
4. **Check the completion boundary** — What happens in the last 5% of progress? Is there a gap between "progress shows 100%" and "the UI actually transitions to the next state"?
5. **Check the failure boundary** — If the operation fails at 80%, what does the user see? Does the progress bar stay at 80% forever, or does it show an error?

**Verification method:** Read the component that renders the progress UI. Trace where the progress value comes from. If it's a local state that increments on a timer, it's cosmetic. If it's from an API response, check whether the API response timing matches the UI update timing.

**Severity:**
- Progress bar fills to 100% while operation is still running = BUG
- Status messages rotate on a timer independent of backend state = WARNING
- Polling forever with no timeout or max retries = BUG
- No "taking longer than expected" message on long operations = GAP
- Progress percentage jumps (0% → 80% → stalls) = WARNING
- Completed state appears before the operation result is available = BUG

---

## Step 3: Compile and Verify

After all agents complete:

1. **Merge findings into a single list per page**
2. **De-duplicate** — same issue found by multiple dimensions
3. **Verify each finding** — re-read the specific component code to confirm
4. **Drop LOW confidence findings** — only report what you've confirmed
5. **Classify severity** using the per-dimension guides above

---

## Step 4: Generate the Audit Report

Create the report at `docs/context/audits/YYYY-MM-DD-frontend-audit.md`:

```markdown
# Frontend Audit Report

**Date**: [date]
**Auditor**: Claude (frontend-audit skill)
**Scope**: [full / specific pages]
**Git Commit**: [hash]
**Branch**: [branch]

## Executive Summary

- **Pages audited**: [N]
- **Total findings**: [N]
- **BUG**: [N] | **WARNING**: [N] | **GAP**: [N] | **INCONSISTENCY**: [N] | **CLEANUP**: [N]
- **Overall UI quality**: [POLISHED / FUNCTIONAL / NEEDS WORK / BROKEN]

## Page-by-Page Findings

### [Route: /page-name] — [Component: PageName]

**State completeness:**
- Loading: [present / MISSING]
- Error: [present / MISSING]
- Empty: [present / MISSING]
- Partial: [present / MISSING / N/A]

**Findings:**
| # | Severity | Dimension | Finding | File:Line |
|---|----------|-----------|---------|-----------|
| 1 | BUG | Accessibility | Icon button has no aria-label | `component.tsx:45` |

### [Next page...]
...

## Cross-Page Findings

| # | Severity | Dimension | Finding | Affected Pages |
|---|----------|-----------|---------|----------------|
| 1 | INCONSISTENCY | Visual | Card padding differs between Rules and Integrations | `/rules`, `/integrations` |

## State Completeness Matrix

| Page | Loading | Error | Empty | Partial |
|------|---------|-------|-------|---------|
| /rules | present | present | MISSING | N/A |
| /logs | present | MISSING | present | present |
| ... | ... | ... | ... | ... |

## Accessibility Summary

- **Keyboard navigable**: [yes / partially / no]
- **Screen reader ready**: [yes / partially / no]
- **Color contrast**: [passes AA / has violations]
- **Reduced motion**: [supported / not supported]

## Top Priority Fixes

1. [Most impactful finding — what, where, why]
2. [Second]
3. [Third]
4. [Fourth]
5. [Fifth]
```

---

## Step 5: Present to User

Show:
- Overall quality score
- State completeness matrix (visual — easy to scan)
- Top 5 priority fixes
- Path to full report
- Ask if they want to deep-dive on any page or dimension

---

## False Positive Prevention Rules

1. **Never flag a missing state that's impossible** — a settings page with no data fetch doesn't need a loading state
2. **Never flag accessibility on a purely decorative element** — `aria-hidden="true"` elements are intentionally hidden from screen readers
3. **Never flag responsive issues for admin/internal tools** if the team has explicitly said desktop-only
4. **Never flag animation performance without evidence** — "this could be slow" is not a finding. Look for actual layout properties being animated.
5. **Never flag visual inconsistency between deliberately different components** — a stat card and a rule card don't need to look the same
6. **Always check if a "missing" state is handled by a parent layout** — error boundaries and loading states can wrap multiple pages
7. **Check for Suspense boundaries** — React Suspense may handle loading states at a higher level than the page component
8. **Never report more than 5 findings per page** — if a page has 10 issues, report the 5 most impactful. Noise kills action.

---

## Important Notes

- **This is a UI quality audit, not a code review.** Focus on what the user experiences, not code elegance.
- **Read the render path.** Don't just check if `isLoading` is defined — check that the loading UI actually renders something meaningful.
- **Cross-page consistency matters more than per-page perfection.** A consistent 7/10 is better than some pages at 10/10 and others at 3/10.
- **The state completeness matrix is the most valuable artifact.** It gives the team a clear checkbox to work through.
