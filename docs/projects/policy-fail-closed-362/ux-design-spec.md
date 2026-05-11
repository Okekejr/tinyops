# UX Design Spec: Data Unavailability Behavior (#362)

## Research and Inspiration

### LaunchDarkly — Default/Fallback Values
LaunchDarkly uses a two-tier fallback system with "Default On" and "Default Off" variations. Their UI has a dedicated "Default variations for new environments" section with an edit affordance. They show in-use warnings when editing values that are actively serving contexts. The key pattern: **fallback behavior is configured alongside the rules, not buried in settings**.

Adapt: Our `dataUnavailableBehavior` should live directly in the condition group section of the policy builder, not in a separate "Advanced Settings" tab. This is a safety-critical decision that belongs in the primary editing flow.

### Linear — Status Indicators and Progressive Disclosure  
Linear uses minimal, high-contrast status dots (green/amber/red) with contextual labels. Their settings use inline configuration with immediate save, and workflow state transitions are shown as timestamped activity feeds. Keyboard shortcuts are discoverable via tooltips.

Adapt: Our evaluation history should show data-unavailability as a distinct amber state (neither pass nor fail), with hover tooltips explaining what happened.

### Spacelift — Policy as Code
Spacelift presents governance through icon-based messaging and progressive disclosure. They use sequential step diagrams and comparative feature cards. Their key pattern: **policies show their enforcement behavior visually before you even configure them**.

Adapt: Our behavior picker should show a visual preview of what happens in each mode, not just a text description.

### OpsLevel — Scorecards and Incomplete Data
OpsLevel gracefully handles missing data through AI-powered catalog enrichment and visual distinctions between enriched vs. manually-entered data. Their key insight: **incomplete data is a normal state, not an error state** for most check categories.

Adapt: The "skip" behavior option should feel neutral and pragmatic, while "fail_open" should feel explicitly dangerous.

### Vercel — Deployment State and Settings
Vercel uses clear deployment state indicators (building, ready, failed) with colored dots and labels. Their settings panels use clean sections with descriptions and toggle/select controls inline.

Adapt: Our condition result rows should use the same kind of clear, mutually exclusive state indicators.

---

## Design Decisions

### 1. Where the Setting Lives

**Decision**: Inside the ClauseBuilder, immediately below the conditions list, as a visually distinct section with a subtle border separator.

**Rationale**: This is a safety-critical setting that determines what happens when providers are unreachable. Hiding it in a "Settings" tab or "Advanced" accordion would mean most users never configure it, leaving the dangerous default. By placing it in the direct creation flow (Step 2: Conditions), every policy creator must scroll past it.

**Trade-off**: Slightly longer step 2, but the safety benefit outweighs the extra scroll. The section is collapsed to a single-line summary if the default (fail_closed) is already selected on the edit page.

---

## Component Designs

### A. Data Unavailability Behavior Picker (ClauseBuilder Section)

**Location**: `apps/web/src/components/policy-builder/clause-builder.tsx`, rendered after the conditions list.

**Layout**:
```
+---------------------------------------------------------------+
|  CONDITIONS                                                    |
|  [github] [pr.review_status] [is] [approved]           [x]   |
|  ─────────────── AND ───────────────                          |
|  [github] [pr.lines_changed] [<]  [500]                [x]   |
|  + Add condition                                              |
+---------------------------------------------------------------+
|                                                                |
|  ┌─────────────────────────────────────────────────────────┐  |
|  │  IF PROVIDER DATA IS UNAVAILABLE                        │  |
|  │                                                         │  |
|  │  ┌──────────────────────────────────────────────────┐   │  |
|  │  │ (o) Block deploy                  [recommended]  │   │  |
|  │  │     Treat as not passing. PRs wait until         │   │  |
|  │  │     provider data can be verified.               │   │  |
|  │  └──────────────────────────────────────────────────┘   │  |
|  │  ┌──────────────────────────────────────────────────┐   │  |
|  │  │ ( ) Skip condition                               │   │  |
|  │  │     Ignore this check, evaluate remaining        │   │  |
|  │  │     conditions normally.                         │   │  |
|  │  └──────────────────────────────────────────────────┘   │  |
|  │  ┌──────────────────────────────────────────────────┐   │  |
|  │  │ ( ) Allow deploy                    [less safe]  │   │  |
|  │  │     Conditions pass even without verification.   │   │  |
|  │  │     You will receive a notification.             │   │  |
|  │  └──────────────────────────────────────────────────┘   │  |
|  │                                                         │  |
|  │  [!] Deploys will proceed even when safety checks       │  |
|  │      cannot be verified                                 │  |
|  │      (only visible when fail_open selected)             │  |
|  └─────────────────────────────────────────────────────────┘  |
+---------------------------------------------------------------+
```

**Visual Specifications**:

- **Container**: `rounded-lg border border-edge bg-surface-secondary/30 p-4 mt-6`. Separated from conditions by generous margin (24px).
- **Section Label**: `text-xs font-medium text-content-secondary uppercase tracking-wide` -- reads as "If provider data is unavailable"
- **Option Cards**: Each option is a selectable card-like button using the same pattern as `enforcement-picker.tsx`:
  - Unselected: `border-edge hover:border-edge-secondary` background transparent
  - Selected (fail_closed): `border-accent/40 bg-accent/5`
  - Selected (skip): `border-accent/40 bg-accent/5`
  - Selected (fail_open): `border-warning/40 bg-warning/5` -- visually distinct "danger zone" feel
- **Icons** (from Lucide):
  - `ShieldAlert` for Block deploy (fail_closed)
  - `SkipForward` for Skip condition
  - `ShieldOff` for Allow deploy (fail_open)
- **Badge Treatments**:
  - "recommended" badge: `text-2xs bg-success/10 text-success rounded-full px-1.5 py-0.5`
  - "less safe" badge: `text-2xs bg-warning/10 text-warning rounded-full px-1.5 py-0.5` (only on fail_open option)
- **Warning Inline Message** (visible only when fail_open selected):
  - `text-xs text-warning flex items-center gap-1.5 mt-2`
  - AlertTriangle icon at `h-3 w-3`
  - Copy: "Deploys will proceed even when safety checks cannot be verified"

**Micro-interactions**:
- Border color animates on selection change: `transition-all duration-150 ease-out`
- The entire container border animates to `border-warning/30` when fail_open is selected (animated via framer-motion, respects `prefers-reduced-motion`)
- Warning message enters with a subtle 150ms fade-in

**Accessibility**:
- `role="radiogroup"` on the container, `aria-label="Data unavailability behavior"`
- Each option: `role="radio"`, `aria-checked={isSelected}`
- Warning message announced via adjacent text (no `aria-live` needed since it's tied to user action)
- Keyboard: Arrow keys navigate between options (standard radiogroup pattern)

---

### B. Legacy Policy Migration Banner (Edit Page)

**When shown**: On the policy detail edit view, when `policy.conditions.dataUnavailableBehavior` is undefined (legacy policy that was never configured).

**Layout**:
```
┌─────────────────────────────────────────────────────────────┐
│  /!\ This policy uses legacy defaults                       │
│                                                             │
│  Provider outages will silently pass all conditions.        │
│  We recommend switching to Block deploy for stronger        │
│  safety guarantees.                                         │
│                                                             │
│  [Switch to Block deploy]        [Keep current behavior]    │
└─────────────────────────────────────────────────────────────┘
```

**Visual Specifications**:
- Container: `rounded-xl border border-warning/20 bg-warning/[0.03] p-4`
- Icon: AlertTriangle at `h-4 w-4 text-warning` aligned top-left
- Title: `text-sm font-medium text-content-primary`
- Body: `text-xs text-content-secondary mt-1`
- Primary CTA: `Button variant="secondary" size="sm"` with accent styling
- Dismiss link: `text-xs text-content-tertiary hover:text-content-secondary`

**Behavior**:
- "Switch to Block deploy" immediately updates the behavior and saves
- "Keep current behavior" dismisses the banner for this session (cookie/localStorage)
- Banner reappears on next page load until the user explicitly sets a behavior

---

### C. Condition Result Row — Data Unavailable State

**File**: `apps/web/src/components/policies/condition-result-row.tsx` (already exists, spec confirms current design is appropriate)

The existing implementation is well-designed. Enhancement recommendations:

**Current state** (already implemented):
```
┌─────────────────────────────────────────────────────────────┐
│  /!\  github:pr.review_status    data unavailable           │
│       Data unavailable - blocked per policy settings        │
└─────────────────────────────────────────────────────────────┘
```

**Enhanced state** (add behavior context):

```
┌─────────────────────────────────────────────────────────────┐
│  /!\  github:pr.review_status    data unavailable           │
│       Data unavailable - blocked per policy settings        │
│       (github unreachable)                                  │
│                                                             │
│       [Retry now]   Last attempt: 12s ago (3 retries)       │
└─────────────────────────────────────────────────────────────┘
```

**Additional Visual States for the Result Row**:

| State | Icon | Color | Background | Message Pattern |
|-------|------|-------|------------|-----------------|
| Passed | Check | text-success | none | `{check}: {actualValue}` |
| Failed | X | text-danger | none | `{check}: {actualValue} -- {message}` |
| Data unavailable (blocked) | AlertTriangle | text-warning | bg-warning/5 | `{provider}:{check} data unavailable -- blocked per policy settings` |
| Data unavailable (passed) | AlertTriangle | text-amber-400 | bg-amber-400/5 | `{provider}:{check} data unavailable -- allowed per policy settings` |
| Data unavailable (skipped) | SkipForward | text-content-tertiary | bg-surface-secondary/50 | `{provider}:{check} skipped -- data unavailable` |

**New sub-component pattern** for the data-unavailable row:
- Show the behavior that was applied: "blocked", "allowed", or "skipped"
- Show retry metadata: "3 retries attempted, last at 12:34:05"
- Provide an inline retry button (small, ghost variant) that triggers a re-evaluation

---

### D. Evaluation History Row — Unavailability Indicator

**Location**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` in `EvaluationRow`

The existing implementation already includes a good pattern (line 109-118 of the page). Enhancement:

**Current** (already implemented):
```
[Check] repo-name  #42    /!\ 2 of 4 skipped     [success] 3m ago
```

**Enhanced visual** (keep existing pattern, add tooltip depth):

The amber pill badge `{unavailableCount} of {totalConditions} skipped` should expand on hover/click to show:
- Which conditions were affected
- What behavior was applied
- Time since the data was last successfully fetched

**Tooltip content** (rendered in a small popover, not a native title):
```
┌───────────────────────────────────────┐
│  Data unavailable for:                │
│                                       │
│  * github:pr.review_status            │
│    Last successful: 2h ago            │
│    Behavior: blocked                  │
│                                       │
│  * github:pr.labels                   │
│    Last successful: 2h ago            │
│    Behavior: blocked                  │
│                                       │
│  Policy behavior: Block deploy        │
│  ─────────────────────────────────    │
│  [View integration health]            │
└───────────────────────────────────────┘
```

**Specifications**:
- Popover container: `rounded-lg border border-edge bg-surface-elevated shadow-lg p-3 w-64`
- Section title: `text-2xs text-content-tertiary uppercase tracking-wide mb-2`
- Each condition: `text-xs text-content-primary` for check name, `text-2xs text-content-tertiary` for metadata
- Link: `text-2xs text-accent hover:text-accent-muted`
- Triggered by clicking the amber pill badge (not hover -- more reliable on mobile)
- Dismissed by clicking outside or pressing Escape

---

### E. Evaluation Timeline — Data Unavailability Tick Color

**Location**: `apps/web/src/components/policies/evaluation-timeline.tsx`

Add a fourth tick state for evaluations that had data-unavailability issues:

```typescript
const getTickColor = (eval_: PolicyEvaluation) => {
  if (eval_.status === 'validation_error') return 'bg-danger';
  if (eval_.status === 'error' || eval_.status === 'timeout') return 'bg-warning';
  if (eval_.status === 'circuit_breaker_skip') return 'bg-content-tertiary';
  // NEW: data-unavailability mixed state
  if (eval_.conditionResults?.some(r => r.dataUnavailable)) {
    return eval_.passed ? 'bg-amber-300' : 'bg-amber-500';
  }
  return eval_.passed ? 'bg-success' : 'bg-danger';
};
```

**Visual**: Data-unavailable evaluations render as amber ticks (lighter amber for passed-despite-unavailability, darker amber for blocked-due-to-unavailability). This creates a visual pattern on the timeline that immediately surfaces provider reliability trends.

---

### F. Warning Notification — Silently Passed Conditions

**Type**: Toast notification (Sonner) + persistent notification in the notifications panel.

#### Toast (ephemeral, 8-second duration):

```
┌─────────────────────────────────────────────────────────────┐
│  /!\  Policy passed with unavailable data                   │
│                                                             │
│  "require-review" passed on repo/name #42 but              │
│  github:pr.review_status could not be verified.             │
│                                                             │
│                                          [View details ->]  │
└─────────────────────────────────────────────────────────────┘
```

**Specifications**:
- Toast variant: `warning` (amber accent, AlertTriangle icon)
- Duration: 8000ms (longer than default 4000ms because this is safety-relevant)
- Action button: "View details" navigates to the evaluation detail
- Only shown when `behavior === 'fail_open'` and condition data was unavailable

#### Persistent Notification (notifications panel):

```
┌─────────────────────────────────────────────────────────────┐
│  /!\  Policy "require-review" passed with unavailable data  │
│                                                             │
│  github was unreachable during evaluation of                │
│  repo-name #42. The policy passed because                   │
│  dataUnavailableBehavior is set to "Allow deploy".          │
│  Consider switching to Block deploy for stronger safety.    │
│                                                             │
│  [View policy]    [Dismiss]                    2 min ago    │
└─────────────────────────────────────────────────────────────┘
```

**Severity levels by scenario**:
| Scenario | Severity | Color | Suppression |
|----------|----------|-------|-------------|
| Some conditions passed with unavailable data | warning | amber | 1 hour per policy |
| All conditions unavailable, policy passed | danger | red | 30 min per policy |
| Policy blocked due to unavailable data | info | blue | 1 hour per policy |

---

### G. Policy Run History — Data Issues Column

**Location**: Policy detail page, Evaluations tab.

Add a visual indicator column to the evaluation list that shows data confidence at a glance:

```
┌─────────────────────────────────────────────────────────────────┐
│  Status    Repo          PR    Data     SHA       Time          │
│  ─────────────────────────────────────────────────────────────  │
│  [Pass]    repo-name    #42   [====]   a1b2c3d   3m ago        │
│  [Pass]    repo-name    #41   [==--]   e4f5g6h   15m ago       │
│  [Fail]    other-repo   #19   [----]   h7i8j9k   22m ago       │
│  [Pass]    repo-name    #40   [====]   l0m1n2o   1h ago        │
└─────────────────────────────────────────────────────────────────┘
```

**The "Data" column**: A micro-bar showing what percentage of conditions had data available.

**Specifications**:
- 4 tiny segments (one per condition, up to 6 visible, then collapses to a ratio)
- Full segment: `bg-success/60 h-1.5 w-2 rounded-sm`
- Missing segment: `bg-warning/60 h-1.5 w-2 rounded-sm` with a subtle striped pattern (CSS repeating-linear-gradient at 45deg)
- Container: `flex gap-0.5 items-center`
- On hover: tooltip shows `"3/4 conditions had data available"`
- When ALL data available: segments are green, no special treatment
- When SOME unavailable: mixed green/amber segments
- When ALL unavailable: all amber segments with a pulsing glow (150ms pulse, very subtle)

**Alternative** (simpler, recommended for v1): Just show the fraction as monospace text:
- All available: nothing shown (clean)  
- Some unavailable: `text-2xs font-mono text-warning` showing `3/4`
- All unavailable: `text-2xs font-mono text-danger` showing `0/4`

---

### H. Policy Detail Header — Behavior Summary Badge

On the policy detail page header, adjacent to the enforcement badge, show the data unavailability behavior as a small secondary badge:

```
┌─────────────────────────────────────────────────────────────┐
│  <- Back                                                    │
│                                                             │
│  require-review           [Require] [Fail-closed]     ...   │
│  PR . 3 repos . Created 2d ago                              │
└─────────────────────────────────────────────────────────────┘
```

**Badge specifications**:
| Behavior | Badge Text | Style |
|----------|-----------|-------|
| fail_closed | "Fail-closed" | `text-2xs bg-emerald-500/10 text-emerald-600 rounded-full px-1.5 py-0.5 border border-emerald-500/20` |
| skip | "Skip unavailable" | `text-2xs bg-surface-secondary text-content-secondary rounded-full px-1.5 py-0.5 border border-edge` |
| fail_open | "Fail-open" | `text-2xs bg-warning/10 text-warning rounded-full px-1.5 py-0.5 border border-warning/20` |

The badge is only shown when the behavior is NOT the recommended default (fail_closed), to draw attention to policies with weaker safety guarantees.

Actually, reverse this: ALWAYS show it. In a policy list or detail view, knowing the data unavailability posture at a glance is critical for security teams. But use muted styling for the recommended (fail_closed) so it doesn't compete for attention.

---

## Interaction Patterns

### 1. First-Time Selection Flow (Policy Creation)

1. User arrives at Step 2 (Conditions) in the policy builder
2. The behavior picker section starts with `fail_closed` pre-selected (safe default)
3. If user changes to `fail_open`, the container border animates to amber, and the inline warning message fades in (150ms)
4. If user changes back to `fail_closed`, the warning fades out and border returns to neutral
5. The selection persists when navigating between steps (held in parent state)

### 2. Edit Flow (Existing Policy)

1. User enters edit mode on policy detail page
2. ClauseBuilder renders with current behavior pre-selected
3. If the policy has no `dataUnavailableBehavior` set (legacy), the migration banner appears above the picker
4. User can click "Switch to Block deploy" in the banner OR manually select in the picker
5. On save, the diff view (PolicyDiff) shows the behavior change clearly

### 3. Runtime Warning Flow

1. Evaluation runs, provider data is unavailable
2. Retry logic attempts 3 fetches (0ms, 1000ms, 2000ms delays)
3. All retries fail
4. Evaluation completes with `dataUnavailable: true` on affected conditions
5. Based on behavior setting:
   - **fail_closed**: PR is blocked, commit status posted as "failure", notification sent as info
   - **skip**: Condition ignored, remaining conditions evaluated, notification sent as warning
   - **fail_open**: Condition passes, notification sent as warning (with "consider switching" nudge)
6. Frontend receives evaluation result
7. Toast notification appears (8s duration) with "View details" action
8. Evaluation row in history shows amber pill badge
9. Notifications panel shows persistent notification

### 4. Retry from Evaluation Detail

1. User views a blocked evaluation with data-unavailable conditions
2. Banner shows affected providers and retry option
3. User clicks "Retry evaluation"
4. Button enters loading state (spinner replaces text)
5. Backend re-fetches data and re-evaluates
6. On success: page refreshes with new evaluation result, toast confirms "Re-evaluation complete"
7. On failure: inline error message "Provider still unreachable. Try again or request an override."

---

## State Handling

### Component State Map

```
ConditionResultRow:
  - state: 'passed' | 'failed' | 'data_unavailable_blocked' | 'data_unavailable_passed' | 'data_unavailable_skipped'
  - derives from: result.passed + result.dataUnavailable + policy.conditions.dataUnavailableBehavior

EvaluationRow:
  - hasUnavailableData: boolean (any condition with dataUnavailable)
  - unavailableCount: number
  - allUnavailable: boolean (all conditions affected)
  - expanded: boolean (for showing detail popover)

BehaviorPicker (in ClauseBuilder):
  - selected: 'fail_closed' | 'skip' | 'fail_open'
  - isLegacy: boolean (no behavior set on existing policy)
  - showWarning: boolean (derived from selected === 'fail_open')
```

### Loading States

- Behavior picker: instant render (client-side state, no async)
- Retry button: shows spinner for duration of API call, minimum 300ms display to prevent flash
- Evaluation refresh after retry: skeleton replaces the evaluation row (matches existing skeleton pattern)

### Error States

- Retry fails: Inline error below the retry button, red text, "Provider still unreachable"
- Save fails (behavior change): Standard form error pattern (red border, error message above the save button)
- Notification delivery fails: Silent failure with server-side logging (user never sees this)

---

## Responsive Behavior

### Mobile (< 768px)

- Behavior picker options stack vertically (already the case with the proposed card layout)
- Touch targets: minimum 44x44pt on all radio option cards (achieved with py-2.5 + full-width)
- Evaluation amber badge: full text shown (not truncated)
- Retry button: full-width at mobile breakpoint
- Tooltip/popover: becomes a bottom sheet on mobile (if we add the detail popover)

### Tablet/Desktop (>= 768px)

- Behavior picker: options in a vertical list (not a grid -- the descriptions are too long for grid)
- Evaluation list: "Data" column visible as inline indicator
- Popovers: standard floating UI positioning

---

## Dark Mode Considerations

All color references use semantic tokens (`text-warning`, `bg-warning/5`, etc.) which are already mapped for dark mode in the existing design system. No additional dark mode work needed beyond ensuring:

- The amber/warning backgrounds don't become too saturated in dark mode (keep at 5% opacity)
- The "recommended" badge green maintains 4.5:1 contrast ratio in dark mode
- The border animations use CSS custom properties that respond to theme changes

---

## Implementation Priority

| Component | Priority | Complexity | Dependency |
|-----------|----------|------------|------------|
| Behavior Picker (ClauseBuilder) | P0 | Low | Phase 1 (schema) must be done first |
| ConditionResultRow enhancement | P0 | Low | Phase 1 |
| Legacy migration banner | P1 | Low | Phase 1 |
| Evaluation row amber badge (existing, minor enhancement) | P1 | Low | None (already implemented) |
| Toast notifications | P1 | Low | Phase 2 (notifications) |
| Timeline tick color | P2 | Trivial | None |
| Detail page retry button | P2 | Medium | Phase 4 (retry endpoint) |
| Data confidence micro-bar | P3 | Medium | Nice-to-have |
| Behavior summary badge in header | P3 | Low | Nice-to-have |

---

## The Premium Touch

What separates this from a generic implementation:

1. **The border animation** on the behavior picker when selecting "fail_open" -- a subtle 150ms color transition that makes the warning feel visceral without being loud. Linear does this when you select a destructive action in their settings.

2. **The amber timeline pattern** -- over time, providers with reliability issues create visible amber streaks in the evaluation timeline. This creates an emergent "provider health" visualization without building a dedicated health dashboard. Security teams can glance at the timeline and immediately see if data unavailability is sporadic or systemic.

3. **The "last successful" metadata in the popover** -- showing when data was LAST available transforms a binary "unavailable" state into a temporal signal. "Last successful: 2 minutes ago" means a blip. "Last successful: 6 hours ago" means a sustained outage. This contextual information helps users make informed override decisions.

4. **Progressive safety nudging** -- legacy policies with fail_open show a migration banner, but it's not aggressive. The banner explains WHY the change matters and offers a one-click fix. Over time, the notifications panel accumulates warnings about silently-passed conditions, creating a natural pressure to upgrade without forcing the change.

5. **Retry-first, override-second** -- when a deploy is blocked due to data unavailability, the primary action is "Retry evaluation" (provider might be back). The override option is available but secondary. This encourages the safe path (wait for data) while acknowledging operational reality (sometimes you need to ship).
