## AI Context Summary

- **Purpose**: Redesign rule creation and editing from a paginated wizard to a single-page vertical flow with WHEN/IF/THEN cards, two-way Visual↔Code tabs, natural language preview, and rule templates
- **Use When**: Implementing issue #35 — visual-first rule builder with YAML as secondary
- **Key Components**: `rules/new/page.tsx`, `rules/[id]/page.tsx`, `rule-builder/*`, new `rule-flow-builder.tsx`, new `rule-sentence.tsx`, new `code-editor.tsx`, new `rule-templates.ts`
- **Critical Dependencies**: framer-motion (installed), js-yaml (installed), @uiw/react-codemirror (to install), @codemirror/lang-yaml (to install), cronstrue (to install), cron-parser (to install)
- **Common Patterns**: useState for form state, framer-motion AnimatePresence for transitions, Tabs component with children + conditional rendering (supports per-tab ARIA tabpanel semantics), existing card selection pattern from TriggerPicker
- **Related Files**: `.context/ux-review-issue-35.md`, `.context/consumer-review-issue-35.md`, `packages/shared/src/types/rule.ts`, `packages/shared/src/validation/rule-schema.ts`

# Visual-First Rule Builder — Implementation Plan

**Issue**: #35 — YAML as secondary, visual-first rule builder
**Branch**: `feature/visual-first-rule-builder`

## Skills To Be Used

- **manage-tests**: Use in Phase 5 for unit tests on rule sentence generation, YAML↔visual sync, and template pre-filling

## Overview

Replace the current 3-page wizard with a single-page vertical flow builder where all three steps (WHEN → IF → THEN) are visible simultaneously as expandable cards. Add a Visual↔Code tabbed interface with two-way sync, a live natural-language sentence preview, rule templates, and visual editing for existing rules.

## Current State Analysis

### What exists:
- **3-step paginated wizard** (`rules/new/page.tsx:74-292`) — steps are hidden behind Next/Back navigation. User sees only one step at a time.
- **TriggerPicker** (`rule-builder/trigger-picker.tsx`) — already has the card selection pattern (3 trigger types as selectable cards with framer-motion `layoutId`), cron presets, webhook source picker, poll intervals. Well-built — keep and enhance.
- **ConditionEditor** (`rule-builder/condition-editor.tsx`) — dynamic provider checks from API, skip button, operator list. Functional but uses raw `<select>` elements with developer-facing labels.
- **ActionPicker** (`rule-builder/action-picker.tsx`) — provider/method selection, dynamic param fields, template variable pills (copy-to-clipboard). Functional but pills don't insert at cursor.
- **YamlEditor** (`rule-builder/yaml-editor.tsx`) — plain `<textarea>`, 27 lines. No syntax highlighting, no validation feedback.
- **TimeConstraintsEditor** (`rule-builder/time-constraints-editor.tsx`) — expandable schedule guard config. Good progressive disclosure — keep as-is.
- **Rule detail/edit page** (`rules/[id]/page.tsx`) — edit is YAML-only via textarea. Has `describeRule()` (line 120) that generates natural language summaries. Has `RuleStateControl` for mode switching.
- **`buildYaml()`** (`rules/new/page.tsx:30-72`) — generates YAML string from form state. Needs extraction to shared utility.
- **`describeRule()`** (`rules/[id]/page.tsx:120-163`) — generates plain-English rule description. Basis for the live sentence builder.
- **Template variables** (`lib/template-variables.ts`) — 5 variables with descriptions. Already well-structured.
- **Tabs component** (`components/ui/tabs.tsx`) — framer-motion animated indicator, keyboard nav, ARIA-compliant with tabpanel children rendering. Hardcodes `layoutId="tab-indicator"` (line 67) — needs a `layoutId` prop added to support multiple Tabs instances on the same page without framer-motion animation collisions.

### Key discoveries:
- Form state is managed entirely with `useState` — no form library. This pattern is consistent across the codebase (onboarding flows use the same approach). Keep it.
- Animation patterns use framer-motion throughout: `AnimatePresence mode="wait"`, spring animations (bounce 0.15, duration 0.4), staggered reveals. Follow these.
- Dark theme with CSS custom properties (`--bg-primary`, `--accent`, etc.) and Tailwind via `tailwind.config.ts`.
- No CodeMirror or Monaco installed — will need to add `@uiw/react-codemirror`.
- `apiClient` has full CRUD for rules plus `getProviderChecks()` and `getProviderActions()`.
- The rule detail page already has `describeRule()` which is the foundation for the live sentence builder.

## What We're NOT Doing

- **GitOps sync** (`.tinyops/` directory) — separate feature per issue #35 task breakdown
- **Rule duplication** — useful but can be added independently later
- **Bulk rule management** — out of scope for the builder redesign
- **Concurrent editing detection** — nice-to-have, not in MVP
- **Action param validation against live services** (e.g., verifying Slack channel exists) — requires API changes, defer

## Implementation Approach

**Strategy**: Build the new flow builder as new components, then swap the page-level wiring. Keep existing components (`TriggerPicker`, `ConditionEditor`, `ActionPicker`, `TimeConstraintsEditor`) mostly intact — they're well-built. The major changes are:

1. **Layout**: Wizard → single-page vertical flow with expandable cards
2. **New components**: Flow card wrapper, live sentence builder, Code tab with CodeMirror
3. **Shared utilities**: Extract `buildYaml()` and `describeRule()` to reusable modules
4. **Edit page**: Add visual builder mode (parse YAML back to form state)
5. **Templates**: Pre-defined rule configs that populate the builder

Phases are ordered so each is independently shippable and testable.

---

## Phase 1: Shared Utilities & Rule Sentence Engine

### Overview
Extract and enhance the core logic that both the visual builder and code tab depend on: YAML generation, YAML parsing to form state, and natural language sentence generation. These are pure functions with no UI — easy to test.

### Implementation:

#### 1. Extract `buildYaml` to shared utility
**File**: `apps/web/src/lib/rule-yaml.ts` (new)
**Changes**: Move `buildYaml()` from `rules/new/page.tsx:30-72` into a dedicated module. Add a `parseYamlToState()` function for Code→Visual sync and for the edit page.

```ts
// rule-yaml.ts
import { load } from 'js-yaml';

export interface RuleFormState {
  name: string;
  description?: string;
  triggerType: string;
  triggerConfig: Record<string, string>;
  condition: {
    provider: string;
    check: string;
    operator: string;
    value: string | number | boolean;
    repo?: string;
    channel?: string;
  };
  skipCondition: boolean;
  action: {
    provider: string;
    method: string;
    params: Record<string, string>;
    repo?: string;
  };
  scheduleGuard: {
    duringBusinessHours: boolean;
    excludeFreezeWindows: boolean;
    daysOfWeek: number[];
  };
}

export function buildYaml(state: RuleFormState): string {
  // Keep the existing string-concatenation approach from page.tsx:30-72
  // (NOT js-yaml dump) to guarantee identical output format.
  // Add description field: if state.description is non-empty, emit
  // `description: "..."` after the name line.
  // `load` from js-yaml is only used in parseYamlToState, not here.
}

export function parseYamlToState(yamlStr: string): {
  state: Partial<RuleFormState>;
  unsupportedFields: Record<string, unknown>;
  errors: string[];
} { /* new: parse YAML back to form state, track fields visual builder can't represent */ }

export function validateYamlSchema(yamlStr: string): {
  valid: boolean;
  errors: { line: number; message: string }[];
} { /* new: validate against rule schema, return line-level errors */ }
```

#### 2. Rule sentence generator
**File**: `apps/web/src/lib/rule-sentence.ts` (new)
**Changes**: Build a `generateSentence()` function that produces natural language from form state. Adapt logic from `describeRule()` at `rules/[id]/page.tsx:120-163` but operate on `RuleFormState` instead of API response, and produce richer output with placeholder segments for incomplete steps.

```ts
// rule-sentence.ts
export interface SentenceSegment {
  text: string;
  type: 'trigger' | 'condition' | 'action' | 'placeholder';
}

export function generateSentence(state: RuleFormState): SentenceSegment[] {
  // Returns array of segments so the UI can style placeholders differently
  // E.g., [{ text: "Every day at 9am", type: "trigger" }, { text: ", ", type: "trigger" },
  //        { text: "add a condition", type: "placeholder" }, ...]
}

export function describeCron(cron: string): string {
  // Use cronstrue library for human-readable cron descriptions
  // "0 9 * * *" → "Every day at 9:00 AM"
}

export function nextRunTime(cron: string): Date | null {
  // Use cron-parser to calculate the next execution time
  // Returns null if cron is invalid
  // Used in the post-creation success screen: "Next run: Tomorrow at 9:00 AM UTC"
}
```

#### 3. Install cron utilities
**File**: `apps/web/package.json`
**Changes**: Add `cronstrue` (human-readable descriptions) and `cron-parser` (next run time calculation).

### Tests (TDD):

#### Unit Tests:
- `rule-yaml.test.ts`:
  - `buildYaml` produces correct YAML for each trigger type (schedule, webhook, poll)
  - `buildYaml` includes condition only when not skipped
  - `buildYaml` includes schedule_guard only when constraints are set
  - `parseYamlToState` round-trips correctly: `parseYamlToState(buildYaml(state))` matches original state
  - `parseYamlToState` handles unsupported fields without losing them
  - `parseYamlToState` returns errors for malformed YAML
  - `validateYamlSchema` catches missing required fields
  - `validateYamlSchema` accepts valid rule YAML

- `rule-sentence.test.ts`:
  - `generateSentence` produces correct output for schedule+condition+action
  - `generateSentence` handles skipped condition ("always")
  - `generateSentence` produces placeholder segments for incomplete steps
  - `describeCron` handles common presets correctly

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] All unit tests pass
- [ ] `buildYaml` produces identical output to the current inline function

#### Manual Verification:
- [ ] N/A — this phase is pure logic, no UI changes

---

## Phase 2: Flow Card Layout & Single-Page Builder

### Overview
Replace the paginated wizard with the single-page vertical flow. Three cards (WHEN → IF → THEN) are always visible. Only the active card is expanded; completed cards show a collapsed summary. Vertical connector lines between cards.

### Implementation:

#### 1. Flow card wrapper component
**File**: `apps/web/src/components/rule-builder/flow-card.tsx` (new)
**Changes**: Reusable card component for each step in the flow. Handles expand/collapse, validation indicator, connector line.

```tsx
interface FlowCardProps {
  step: 'when' | 'if' | 'then';
  label: string;
  icon: LucideIcon;
  summary: string | null;     // null = not configured yet
  isExpanded: boolean;
  isEnabled: boolean;         // false = dimmed, waiting for previous step
  isOptional?: boolean;       // true for the IF card
  isSkipped?: boolean;
  validationState: 'incomplete' | 'valid' | 'error';
  onToggle: () => void;
  showConnector?: boolean;    // vertical line below card
  children: React.ReactNode;  // expanded content
}
```

Key styling decisions:
- Left border accent: green-tinted for valid, red for error, default for incomplete (following UX review)
- Collapsed: 56px height, single line summary + "Edit" button
- Expanded: use framer-motion's `layout` prop with `AnimatePresence` for expand/collapse. Do NOT animate `height` directly (CPU-expensive, causes layout thrashing). Instead, conditionally render the expanded content inside a `motion.div` with `layout` + `initial={{ opacity: 0 }}` + `animate={{ opacity: 1 }}` — framer-motion handles the FLIP-based height transition automatically at 60fps. Duration: 200ms ease-in-out.
- "Done" button: shown at the bottom-right of expanded content. Label is "Continue" on WHEN and IF cards (implies next step), "Done" on the THEN card (final step). Clicking collapses the current card and auto-expands the next one. After collapse, focus moves to the next card's header for keyboard accessibility. Users can also click another card's "Edit" to switch.
- Connector: 24px vertical line (`border-l`) centered below each card
- Dimmed state: `opacity-50 pointer-events-none` with "Configure trigger first" text

Accessibility requirements:
- Card header: `role="button"`, `aria-expanded={isExpanded}`, keyboard-operable (Enter/Space to toggle)
- Expanded content: wrapped in a `div` with `role="region"` and `aria-labelledby` pointing to the card header
- Validation state: pair left-border color with an icon + `aria-label` for color-blind users (checkmark for valid, warning icon for error)
- Connector lines: `aria-hidden="true"` (decorative)
- Dimmed cards: `aria-disabled="true"` with `tabIndex={-1}` to skip in tab order
- Respect `prefers-reduced-motion`: when active, disable expand/collapse animation and stagger entrance — use instant visibility changes instead

#### 2. Rule sentence display component
**File**: `apps/web/src/components/rule-builder/rule-sentence.tsx` (new)
**Changes**: Renders the live natural language sentence below the rule name. Uses `generateSentence()` from Phase 1.

```tsx
// Renders segments with different styles:
// - configured segments: text-content-primary
// - placeholder segments: text-content-tertiary italic
// E.g.: "Every day at 9am, [add a condition], [choose an action]."
// Container has aria-live="polite" so screen readers announce changes
// without requiring focus on the sentence element.
```

#### 3. Rewrite the create rule page
**File**: `apps/web/src/app/(dashboard)/rules/new/page.tsx`
**Changes**: Replace the entire wizard with the vertical flow layout. Keep all existing state variables — just change the layout.

```
Page Layout:
├── Header (← Rules | Create Rule | [Visual][Code] tabs)
├── Rule name input
├── Rule sentence (live preview)
├── FlowCard: WHEN (TriggerPicker inside)
│   └── connector line
├── FlowCard: IF (ConditionEditor + TimeConstraintsEditor inside)
│   └── connector line
├── FlowCard: THEN (ActionPicker inside)
├── Divider
├── Mode selector (Live / Shadow / Disabled radio)
├── Summary sentence
└── Footer (Cancel | Create Rule)
```

State changes:
- Remove `step` state variable — all cards visible, use `expandedCard` instead
- Add `expandedCard: 'when' | 'if' | 'then' | null` — which card is currently expanded
- Add `mode: RuleMode` state (default: `'shadow'` for safer first-time creation)
- Add `description` state (optional field below name)
- Keep all existing state (`name`, `triggerType`, `triggerConfig`, `condition`, `skipCondition`, `action`, `scheduleGuard`, `yaml`, `creating`, `error`)

Card expand behavior:
- WHEN starts expanded on page load
- When WHEN is configured and user clicks "Done", card collapses and IF auto-expands
- When IF is configured/skipped and user clicks "Done", card collapses and THEN auto-expands
- Clicking a collapsed card's "Edit" expands it and collapses the current one
- IF and THEN are dimmed until their prerequisite is met

Unsaved changes guard:
- Add a `beforeunload` event listener that warns the user if they have unsaved form state (any field non-empty) and try to close the tab or refresh the browser
- For in-app navigation: since the project uses Next.js App Router (`next/navigation`), which does not expose `router.events`, replace the back `<Link>` (← Rules) with a `<button>` that checks dirty state before calling `router.push('/rules')`. Show a confirmation modal if dirty: "You have unsaved changes. Leave without saving?" Same pattern for any other in-app links on the page.
- Clear the guard after successful rule creation

Provider empty-state handling:
- When `ConditionEditor` or `ActionPicker` fetches provider checks/actions and the API returns an empty list (provider not connected), show an inline empty state: "[Provider icon] Connect [Provider] to use it in rules" with a direct link to `/integrations`
- Don't disable the provider in the dropdown — let users select it and see the guidance in context
- This replaces the previous "defer to follow-up" decision on connected provider awareness

#### 4. Enhance TriggerPicker with cron preview
**File**: `apps/web/src/components/rule-builder/trigger-picker.tsx`
**Changes**:
- Add `describeCron()` output below the cron input field (from Phase 1)
- Collapse custom cron input under "Custom schedule" toggle — presets are primary
- Add human-readable preview for poll intervals ("Checks every 30 minutes")
- Keep all existing functionality (trigger type cards, presets, webhook source picker)

Changes to existing code:
- After line 117 (cron input), add: `{triggerConfig.cron && <p className="text-xs text-content-secondary mt-1">→ {describeCron(triggerConfig.cron)}</p>}`
- Wrap the cron input (lines 111-117) in a collapsible section, default hidden
- Add "Custom schedule" toggle button above the cron input

#### 5. Enhance ConditionEditor with natural language preview
**File**: `apps/web/src/components/rule-builder/condition-editor.tsx`
**Changes**:
- Add a preview sentence below the operator/value row: "If any PR in octo-org/api is older than 24 hours..."
- Use human-readable labels for operators in the preview (already have `operatorLabels` in `rules/[id]/page.tsx:103-116` — extract to shared)

#### 6. Enhance template variables with descriptions and insert-at-cursor
**File**: `apps/web/src/lib/template-variables.ts`
**Changes**:
- Add an `example` field to each template variable so tooltips can show a sample resolved value:
  - `{{condition.result}}` → example: `"72"` (description: "The value returned by your condition check")
  - `{{org.owner.email}}` → example: `"admin@acme.com"`
  - `{{rule.name}}` → example: `"cost-alert"`
  - `{{now}}` → example: `"2026-04-28T09:00:00Z"`
  - `{{trigger.data}}` → example: `"{event: 'push', repo: '...'}"`

**File**: `apps/web/src/components/rule-builder/template-var-pill.tsx`
**Changes**:
- Add tooltip showing description + example on hover (e.g., "The value returned by your condition check — e.g. 72")
- Accept an `onInsert` callback prop. If provided, call it instead of copying to clipboard. If no `onInsert` is provided OR no input is currently focused, fall back to copy-to-clipboard behavior (existing behavior preserved).
- Show a brief visual indicator for both actions: "Inserted" or "Copied"

**File**: `apps/web/src/components/rule-builder/action-picker.tsx`
**Changes**:
- Track which param input is focused using a ref (`lastFocusedInputRef`)
- Pass `onInsert` to `TemplateVarPill` that inserts text at cursor position in the last-focused input
- If no input has been focused yet, the pill falls back to copy-to-clipboard

### Tests (TDD):

#### Unit Tests:
- `flow-card.test.tsx`: Renders collapsed/expanded states, shows connector, handles dimmed state
- `rule-sentence.test.tsx` (component): Renders segments with correct styles

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] `pnpm --filter @tinyops/web build` succeeds (no build errors)

#### Manual Verification:
- [ ] New rule page shows all three cards vertically with connector lines
- [ ] Cards auto-expand progressively as previous steps complete
- [ ] Clicking "Edit" on a collapsed card expands it
- [ ] IF card can be skipped, shows "Skipped — rule always runs"
- [ ] Live sentence updates as user configures each step
- [ ] Cron presets show human-readable description
- [ ] Custom cron is collapsed by default behind "Custom schedule" toggle
- [ ] Template variable pills show description tooltip on hover
- [ ] Create Rule button disabled until all required fields valid
- [ ] Mode defaults to Shadow
- [ ] Rule creation still works end-to-end (API call succeeds, redirects correctly)

---

## Phase 3: Visual ↔ Code Tab with Two-Way Sync

### Overview
Add a segmented Visual/Code tab control in the page header. The Code tab shows a proper CodeMirror editor with YAML syntax highlighting and inline validation. Two-way sync: visual changes update YAML, YAML edits update visual state.

### Implementation:

#### 1. Install CodeMirror
**Changes**: Add dependencies to `apps/web/package.json`:
```
@uiw/react-codemirror
@codemirror/lang-yaml
```

#### 2. Code editor component
**File**: `apps/web/src/components/rule-builder/code-editor.tsx` (new)
**Changes**: Replace the plain textarea `YamlEditor` with a CodeMirror-based editor.

```tsx
interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  validationErrors: { line: number; message: string }[];
  className?: string;
}

// Features:
// - YAML syntax highlighting via @codemirror/lang-yaml
// - Line numbers
// - Dark theme matching TinyOps surface colors
// - Inline validation error decorations (red underline on error lines)
// - Validation status bar below editor: "✓ Valid YAML  ✓ Schema valid" or errors
```

#### 3. Tabbed interface in the create page
**File**: `apps/web/src/app/(dashboard)/rules/new/page.tsx`
**Changes**:
- Replace the current `showYaml` boolean toggle (line 76) with a proper tab state: `activeTab: 'visual' | 'code'`
- Add segmented control in the header using the existing `Tabs` component. First, add an optional `layoutId` prop to the Tabs component (defaulting to `"tab-indicator"` for backwards compatibility). Pass `layoutId="builder-tab-indicator"` to the builder's Tabs instance. Render Visual/Code content as children inside `<Tabs>` using conditional rendering — the Tabs component wraps children in ARIA `role="tabpanel"` divs automatically (see `tabs.tsx:77-88`, same pattern used by `policies/[id]/page.tsx`).
- Visual tab shows the flow cards (Phase 2)
- Code tab shows the CodeMirror editor wrapped in a React error boundary (CodeMirror can crash on malformed extensions or memory issues — catch and show a fallback "Editor failed to load. Use the Visual tab or refresh the page." message). Mode selector + create button in a sticky footer (`position: sticky; bottom: 0`) so the submit action is always visible even with long YAML.
- Add YAML file upload button in Code tab footer. Accept `.yaml` and `.yml` files only, max 50KB. After loading the file content, immediately run `validateYamlSchema()` and show any errors inline. Show an error toast if file exceeds limit or has wrong extension.

#### 4. Two-way sync logic
**File**: `apps/web/src/app/(dashboard)/rules/new/page.tsx`
**Changes**:

Sync strategy:
- **Visual → Code**: `generatedYaml` (from `buildYaml()`) is computed on every render. When switching to Code tab, the editor shows this.
- **Code → Visual**: When switching from Code to Visual tab, run `parseYamlToState()` on the editor content. If valid, update all form state variables. If parse fails, show error toast and stay on Code tab.
- **Unsupported fields**: `parseYamlToState()` returns `unsupportedFields`. Store these in state. When generating YAML from visual, merge unsupported fields back in so they're not lost.
- **Dirty tracking**: Track whether the user has manually edited YAML in the Code tab (`yamlDirty: boolean`). When switching to Visual, only parse if dirty.
- **Validation debounce**: Run `validateYamlSchema()` on a 300ms debounce after each keystroke in the Code editor (not on every character). This prevents lag while typing but gives near-instant feedback once the user pauses. Use a `useRef` for the timeout ID to avoid stale closures.

Edge cases:
- Invalid YAML: Show inline errors in CodeMirror + validation bar. Block switch to Visual with toast: "Fix YAML errors before switching to visual mode."
- Valid YAML but unsupported fields: Allow switch to Visual but show info banner listing the specific field names: "The following fields aren't editable in the visual builder: `retry_count`, `timeout`. They'll be preserved when you save." Use the keys from the `unsupportedFields` record returned by `parseYamlToState()`.

### Tests (TDD):

#### Unit Tests:
- Two-way sync: `buildYaml(state)` → `parseYamlToState(yaml)` → `buildYaml(parsed)` produces equivalent YAML
- Unsupported fields are preserved through round-trip

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] `pnpm --filter @tinyops/web build` succeeds

#### Manual Verification:
- [ ] Visual↔Code tabs switch smoothly with crossfade animation
- [ ] Changes in visual builder appear in Code tab
- [ ] Changes in Code tab appear in visual builder after switching
- [ ] Invalid YAML shows red underlines and error messages in Code tab
- [ ] Cannot switch to Visual with invalid YAML (toast explains)
- [ ] Unsupported YAML fields are preserved through tab switches
- [ ] YAML file upload populates the editor
- [ ] Create Rule works from both tabs

---

## Phase 4: Visual Edit Flow

### Overview
The single biggest gap identified by the consumer review: rule editing is currently YAML-only. Add the visual builder to the rule edit page so users who created rules visually can also edit them visually.

### Implementation:

#### 1. Add visual builder to the rule detail page
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**:

The existing edit flow (around lines 307-344) uses a YAML textarea with a Save button. Replace this with:

1. Add a `Visual | Code` tab selector in the edit section (same pattern as Phase 3)
2. When Visual is selected, parse the rule's `yamlSource` into `RuleFormState` using `parseYamlToState()`
3. Render the same flow card layout as the create page (extract to a shared component)
4. When saving, generate YAML from visual state and call `apiClient.updateRule()`
5. If YAML parsing fails (e.g., hand-edited YAML with unsupported syntax), fall back to Code-only with a message: "This rule uses advanced YAML that can't be edited visually. Use the code editor."

#### 2. Extract flow builder to a shared component
**File**: `apps/web/src/components/rule-builder/rule-flow-builder.tsx` (new)
**Changes**: Extract the vertical flow layout (cards + sentence + mode selector) into a reusable component that both the create page and edit page use.

```tsx
interface RuleFlowBuilderProps {
  initialState?: RuleFormState;  // null for create, populated for edit
  mode: 'create' | 'edit';
  onSubmit: (yaml: string, mode: RuleMode) => Promise<void>;
  isSubmitting: boolean;
  error: string | null;
}

// Contains:
// - Rule name + description inputs
// - Live sentence preview
// - WHEN/IF/THEN flow cards
// - Mode selector
// - Submit button (label changes based on mode)
```

Both pages import `RuleFlowBuilder`:
- Create page: `<RuleFlowBuilder mode="create" onSubmit={handleCreate} />`
- Edit page: `<RuleFlowBuilder mode="edit" initialState={parsedState} onSubmit={handleSave} />`

#### 3. Fix mode selector API pathway
**File**: `apps/web/src/app/(dashboard)/rules/new/page.tsx`
**Changes**:
The current `apiClient.createRule(yaml)` only accepts a YAML string, and the backend defaults mode to `'live'`. The user's selected mode (shadow/live/disabled) from the UI would be silently ignored. Fix this by:
1. After `createRule(yaml)` returns the new rule ID, immediately call `apiClient.setRuleMode(ruleId, selectedMode)` to set the user's chosen mode.
2. This is a two-step operation: create → set mode. Handle the case where create succeeds but setMode fails (show a warning: "Rule created but couldn't set mode to shadow. You can change it from the rule detail page.").
3. The same pattern applies in the edit flow — if the user changes mode while editing, call `setRuleMode` on save.

### Tests (TDD):

#### Unit Tests:
- `parseYamlToState` correctly parses rule YAML from the API (test against real rule YAML samples)
- Fallback detection: `parseYamlToState` returns errors for unparseable YAML, triggering code-only mode

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] `pnpm --filter @tinyops/web build` succeeds

#### Manual Verification:
- [ ] Clicking "Edit" on a rule shows Visual↔Code tabs
- [ ] Visual tab correctly populates from the rule's existing YAML
- [ ] Editing fields in visual builder and saving produces correct updated YAML
- [ ] Saving from Code tab works (existing behavior preserved)
- [ ] Rules with unsupported YAML fields show Code-only fallback with explanation
- [ ] Edit → Save → Reload shows the changes persisted

---

## Phase 5: Rule Templates

### Overview
Address the #1 adoption gap from the consumer review: users with no specific rule in mind have no inspiration. Add 5-8 starter templates that pre-fill the visual builder.

### Implementation:

#### 1. Template definitions
**File**: `apps/web/src/lib/rule-templates.ts` (new)
**Changes**: Define template objects that map to `RuleFormState`.

```ts
export interface RuleTemplate {
  id: string;
  name: string;
  description: string;
  category: 'cost-alerts' | 'pr-hygiene' | 'deployment-safety' | 'notifications';
  icon: string;        // lucide icon name
  state: RuleFormState; // pre-filled form state
}

export const ruleTemplates: RuleTemplate[] = [
  {
    id: 'stale-pr-alert',
    name: 'Alert on stale PRs',
    description: 'Notify Slack when any PR has been open for more than 3 days',
    category: 'pr-hygiene',
    icon: 'GitPullRequest',
    state: {
      name: 'stale-pr-alert',
      triggerType: 'schedule',
      triggerConfig: { cron: '0 9 * * 1-5' },
      condition: { provider: 'github', check: 'pr.age', operator: 'gt', value: '3' },
      skipCondition: false,
      action: { provider: 'slack', method: 'send_message', params: { channel: '#your-channel', message: 'Stale PR alert: {{condition.result}}' } },
      scheduleGuard: { duringBusinessHours: false, excludeFreezeWindows: false, daysOfWeek: [] },
    },
  },
  // + 5-7 more templates covering:
  // - Vercel cost spike alert (schedule + vercel billing.mtd > threshold + slack)
  // - PR missing tests (webhook push + github file pattern + pr_comment)
  // - Weekly repo summary (schedule weekly + github repo stats + email)
  // - Deployment rollback on error (webhook deploy + vercel status + rollback)
  // - Large PR warning (webhook PR opened + github lines_changed > 500 + pr_comment)
  // - Team notification on release (webhook release + slack send_message)
];
```

#### 2. Template picker screen
**File**: `apps/web/src/components/rule-builder/template-picker.tsx` (new)
**Changes**: A component shown at the top of the create rule page that lets users choose between "Start from scratch" or a template.

```tsx
// Layout: Non-blocking — shown ABOVE the empty flow builder, not instead of it.
// The flow builder is always visible below. Templates are an accelerator, not a gate.
//
// ┌────────────────────────────────────────────────────────┐
// │  Start from a template                      [Dismiss ×]│
// │                                                        │
// │  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐  │
// │  │ Stale PR     │ │ Cost spike   │ │ Large PR     │  │
// │  │ alert        │ │ alert        │ │ warning      │  │
// │  └──────────────┘ └──────────────┘ └──────────────┘  │
// │  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐  │
// │  │ Weekly repo  │ │ Deploy       │ │ Release      │  │
// │  │ summary      │ │ rollback     │ │ notification │  │
// │  └──────────────┘ └──────────────┘ └──────────────┘  │
// └────────────────────────────────────────────────────────┘
// ↓ Flow builder always visible below (empty by default)
```

#### 3. Integrate into create page
**File**: `apps/web/src/app/(dashboard)/rules/new/page.tsx`
**Changes**:
- Add `showTemplates: boolean` state (default: `true` on first visit). Persist dismissal in `sessionStorage` (key: `tinyops_templates_dismissed`) so the picker stays hidden for the rest of the browser session but reappears next session.
- Template picker is shown above the flow builder — the builder is always visible and interactive below it. The picker does NOT gate the builder.
- When a template is selected, populate `RuleFormState` from the template, auto-collapse the template picker, and expand only the WHEN card (not all cards simultaneously — expanding all three creates visual overload). The user progresses through the pre-filled cards using the normal "Continue" flow, reviewing each step.
- "Dismiss" (×) button collapses the template picker — user continues with empty builder. A small "Browse templates" link appears in the page header so users can re-open the picker if they change their mind.
- User can always modify any pre-filled value
- Template data uses placeholder values for user-specific fields: `channel: '#your-channel'` (not hardcoded team names like `#engineering`). Pre-filled placeholder values are styled with a subtle dashed underline to indicate "replace me" — standard `<input>` with `select()` on focus so the user can immediately type over the value.

### Tests (TDD):

#### Unit Tests:
- `rule-templates.ts`: Each template produces valid YAML via `buildYaml(template.state)`
- Each template's state passes `validateYamlSchema(buildYaml(template.state))`

### Success Criteria:

#### Automated Verification:
- [ ] All templates produce valid YAML
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] `pnpm --filter @tinyops/web build` succeeds

#### Manual Verification:
- [ ] Create rule page shows template picker on first visit
- [ ] Clicking a template pre-fills the flow builder with correct values
- [ ] Pre-filled values can be modified
- [ ] "Start from scratch" shows empty builder
- [ ] Creating a rule from a template works end-to-end

---

## Phase 6: Post-Creation Feedback & Polish

### Overview
Address the consumer review's feedback gaps: success confirmation, next-run info, keyboard shortcuts, and final polish.

### Implementation:

#### 1. Success confirmation after rule creation
**File**: `apps/web/src/app/(dashboard)/rules/new/page.tsx`
**Changes**:
- After successful `apiClient.createRule()`, redirect to the rule detail page and show a success toast via Sonner:
  - Toast message: "Rule created — next run [time]" (for schedule triggers, use `cron-parser` to calculate next execution time via `nextRunTime()`)
  - If mode is shadow: append "Running in shadow mode" to the toast
- No inline success screen — a toast + redirect is the developer-tool-appropriate pattern (Linear, Vercel both do this). Users are in control; no auto-redirect timers.
- "Create another" is available from the rules list page (existing "New Rule" button)

#### 2. Keyboard shortcuts
**File**: `apps/web/src/app/(dashboard)/rules/new/page.tsx`
**Changes**: Add keyboard event listeners (in a `useEffect`):
- `Cmd+Enter` (Mac) / `Ctrl+Enter` (Windows/Linux) — Submit/create rule
- `Cmd+Shift+Y` / `Ctrl+Shift+Y` — Toggle Visual↔Code tab
- `Escape` — Collapse current expanded card
- Detect platform via `navigator.platform` or `navigator.userAgentData` to show correct modifier key in the help tooltip
- Show shortcuts in a `?` tooltip (small floating help button, bottom-right)

#### 3. Mode selector with descriptions
**File**: `apps/web/src/components/rule-builder/rule-flow-builder.tsx`
**Changes**: The mode radio group should include inline descriptions:
- **Live**: "Rule will execute actions when triggered"
- **Shadow**: "Rule will run but actions won't execute — useful for testing"
- **Disabled**: "Rule won't run at all"

#### 4. Message preview for template variables
**File**: `apps/web/src/components/rule-builder/action-picker.tsx`
**Changes**:
- Add a "Preview" toggle below message/body textarea fields
- When toggled on, render the message with template variables replaced by their example values (from `templateVariables[].example`)
- E.g., `"Cost alert: {{condition.result}}"` → `"Cost alert: 72"`
- Preview is read-only, styled with `bg-surface-secondary/30` and italic text to distinguish from editable content

#### 5. Polish existing components
**Files**: Various
**Changes**:
- `ConditionEditor`: Use human-readable labels in `<option>` text for providers (capitalize, replace underscores). Add inline natural-language preview sentence.
- `TriggerPicker`: Add human-readable description for poll intervals ("Checks every 30 minutes")
- `FlowCard`: Add entry stagger animation (50ms delay per card, 200ms ease-out per UX review). Use framer-motion's `useReducedMotion()` hook — when `prefers-reduced-motion` is active, skip stagger and use instant opacity changes instead.
- `CodeEditor`: Match TinyOps dark theme colors to CodeMirror theme
- `RuleSentence`: Add subtle transition animation when segments change (crossfade per segment). Respect `prefers-reduced-motion`.
- All animated components: use framer-motion's `useReducedMotion()` to disable or simplify animations when the user has requested reduced motion in OS settings

### Tests (TDD):

#### Unit Tests:
- Keyboard shortcut handler tests (mock events, verify correct action triggered)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] All existing tests still pass

#### Manual Verification:
- [ ] After rule creation, redirects to rule detail page with success toast showing next-run time
- [ ] Shadow mode indicator appears in toast when applicable
- [ ] `Cmd+Enter` (Mac) / `Ctrl+Enter` (other) creates the rule
- [ ] `Cmd+Shift+Y` / `Ctrl+Shift+Y` toggles Visual↔Code
- [ ] `Escape` collapses expanded card
- [ ] `?` shows keyboard shortcuts help with correct platform modifier
- [ ] Mode descriptions appear below radio options
- [ ] Cards have staggered entrance animation on page load
- [ ] With `prefers-reduced-motion` enabled in OS, animations are disabled/simplified
- [ ] Template variable "Preview" toggle renders example values correctly
- [ ] Provider empty state shows "Connect [Provider]" with link to integrations
- [ ] Unsaved changes guard fires when navigating away with form data
- [ ] Overall flow feels smooth and premium (no jank, no layout shifts)

---

## Testing Strategy

Tests are written alongside each phase (TDD approach). Summary:

| Phase | Test Type | What's Tested |
|-------|-----------|--------------|
| 1 | Unit | `buildYaml`, `parseYamlToState`, `validateYamlSchema`, `generateSentence`, `describeCron` |
| 2 | Unit | `FlowCard` render states, `RuleSentence` component |
| 3 | Unit | Two-way sync round-trip, unsupported field preservation |
| 4 | Unit | YAML→state parsing for real rule samples, fallback detection |
| 5 | Unit | Template validity (all produce valid YAML) |
| 6 | Unit | Keyboard shortcut handlers |

Integration testing is manual for all phases (UI interactions, navigation, API calls).

### Test Environment Setup (prerequisite for Phase 2+ component tests):
- Add `@testing-library/react` and `@testing-library/jest-dom` as dev dependencies in `apps/web/package.json`
- Configure `apps/web/vitest.config.ts` with `environment: 'happy-dom'` (or `jsdom`) so component tests can render React components
- Phase 1 tests are pure function tests and don't require DOM environment
- Phase 2+ component tests (`flow-card.test.tsx`, `rule-sentence.test.tsx`) require the DOM environment

## Performance Considerations

- **CodeMirror bundle size**: `@uiw/react-codemirror` + `@codemirror/lang-yaml` adds ~80KB gzipped. Lazy-load the Code tab so the visual builder loads instantly: `const CodeEditor = dynamic(() => import('./code-editor'), { ssr: false })`.
- **Animation performance**: Card expand/collapse uses framer-motion's `layout` prop which internally uses FLIP (First-Last-Invert-Play) — the height change is measured and then animated using `transform` only, keeping compositing on the GPU. No direct `height` animation (which triggers layout on every frame). Keep to 200ms duration.
- **YAML parsing**: `js-yaml` parse is synchronous but fast for small documents. No concern for rule-sized YAML.

## Migration Notes

- **Existing rules**: No database migration needed. The API contract (`createRule(yamlString)`, `updateRule(id, yamlString)`) is unchanged. Visual builder generates the same YAML format.
- **Edit page backwards compatibility**: Rules created before this change (with hand-written YAML) will attempt visual parsing. If it fails, they gracefully fall back to Code-only editing. No data loss.
- **Old YamlEditor component**: Keep `yaml-editor.tsx` file for now (other pages may reference it). Can be removed in a follow-up cleanup once all references use the new `CodeEditor`.

## File Summary

| File | Action | Phase |
|------|--------|-------|
| `apps/web/src/lib/rule-yaml.ts` | Create | 1 |
| `apps/web/src/lib/rule-sentence.ts` | Create | 1 |
| `apps/web/src/components/rule-builder/flow-card.tsx` | Create | 2 |
| `apps/web/src/components/rule-builder/rule-sentence.tsx` | Create | 2 |
| `apps/web/src/app/(dashboard)/rules/new/page.tsx` | Rewrite | 2, 3, 5, 6 |
| `apps/web/src/components/rule-builder/trigger-picker.tsx` | Modify | 2 |
| `apps/web/src/components/rule-builder/condition-editor.tsx` | Modify | 2 |
| `apps/web/src/components/rule-builder/action-picker.tsx` | Modify | 2 |
| `apps/web/src/components/rule-builder/template-var-pill.tsx` | Modify | 2 |
| `apps/web/src/components/ui/tabs.tsx` | Modify | 3 (add layoutId prop) |
| `apps/web/src/components/rule-builder/code-editor.tsx` | Create | 3 |
| `apps/web/src/components/rule-builder/rule-flow-builder.tsx` | Create | 4 |
| `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` | Modify | 4 |
| `apps/web/src/lib/rule-templates.ts` | Create | 5 |
| `apps/web/src/components/rule-builder/template-picker.tsx` | Create | 5 |
| `apps/web/src/lib/template-variables.ts` | Modify | 2 |
| `apps/web/package.json` | Modify | 1, 3 |
| `apps/web/vitest.config.ts` | Modify | 2 (test env setup) |

## References

- Issue: #35 — YAML as secondary, visual-first rule builder
- UX Review: `.context/ux-review-issue-35.md`
- Consumer Review: `.context/consumer-review-issue-35.md`
- Brand Identity: `.context/brand-identity.md`
- Current rule types: `packages/shared/src/types/rule.ts`
- Current rule schema: `packages/shared/src/validation/rule-schema.ts`
- Current create page: `apps/web/src/app/(dashboard)/rules/new/page.tsx`
- Current edit page: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
- Existing describe rule function: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx:120-163`
- Existing template variables: `apps/web/src/lib/template-variables.ts`
