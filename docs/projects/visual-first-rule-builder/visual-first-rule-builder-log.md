# Visual-First Rule Builder Implementation Log

## Session: 2026-04-28

### Work Completed
- Phase 1: Created shared utilities
  - Created: `apps/web/src/lib/rule-yaml.ts` — `buildYaml()`, `parseYamlToState()`, `validateYamlSchema()`, `mergeUnsupportedFields()`, `RuleFormState` interface
  - Created: `apps/web/src/lib/rule-sentence.ts` — `generateSentence()`, `describeCron()`, `nextRunTime()`, `SentenceSegment` interface, operator/check/action label maps
  - Installed: `cronstrue` and `cron-parser` dependencies

### Decisions Made
- Used `cron-parser` v5 API (`CronExpressionParser.parse()`) instead of v4 (`parseExpression()`) since v5 was installed
- Imported `ruleSchema` from `@tinyops/shared` (barrel export) instead of deep path `@tinyops/shared/validation/rule-schema`
- Kept `buildYaml` as string-concatenation to match existing output format exactly
- Typed Zod issue inline (`{ path: (string | number)[]; message: string }`) to avoid importing `zod` as direct dependency in web app

### Issues Encountered
- `cron-parser` v5 has different API than v4 (no `parseExpression`, uses `CronExpressionParser.parse`) → fixed import
- `@tinyops/shared/validation/rule-schema` deep import not supported by TS config → used barrel export
- `zod` not a direct dependency of web app → used inline type instead of `ZodIssue`

---

- Phase 2: Flow Card Layout & Single-Page Builder
  - Created: `apps/web/src/components/rule-builder/flow-card.tsx` — expand/collapse cards with WHEN/IF/THEN labels, left-border validation indicators, connector lines, Continue/Done buttons, full ARIA (aria-expanded, aria-labelledby, role=region), prefers-reduced-motion support
  - Created: `apps/web/src/components/rule-builder/rule-sentence.tsx` — live natural language preview with typed segments (configured vs placeholder), aria-live="polite"
  - Rewrote: `apps/web/src/app/(dashboard)/rules/new/page.tsx` — replaced 3-page wizard with single-page vertical flow, expandedCard state, mode selector (shadow default), description field, unsaved changes guard (beforeunload + confirmation modal for in-app nav), auto-advance on Continue
  - Modified: `apps/web/src/components/rule-builder/trigger-picker.tsx` — added describeCron() preview, collapsible custom cron, poll interval labels
  - Modified: `apps/web/src/components/rule-builder/condition-editor.tsx` — added natural language preview, provider labels, provider empty-state with "Connect [Provider]" link
  - Modified: `apps/web/src/components/rule-builder/action-picker.tsx` — added insert-at-cursor for template variables, human-readable action labels, lastFocusedInputRef tracking
  - Modified: `apps/web/src/components/rule-builder/template-var-pill.tsx` — added onInsert callback, example in tooltip, "Inserted"/"Copied" feedback
  - Modified: `apps/web/src/lib/template-variables.ts` — added example field to each variable

### Decisions Made (Phase 2)
- Used ConfirmationModal (existing component) for unsaved changes guard instead of browser confirm()
- Kept YAML toggle as a simple button (not full Tabs component) for Phase 2 — Tabs with layoutId prop comes in Phase 3
- Mode selector defaults to 'shadow' per plan; calls setRuleMode after createRule for the two-step API pathway fix
- Stagger animation on cards: 50ms delay per card, disabled when prefers-reduced-motion is active

### Verification
- `tsc --noEmit`: passes cleanly
- `pnpm --filter @tinyops/web build`: succeeds, /rules/new at 64KB first load

---

- Phase 3: Visual ↔ Code Tab with Two-Way Sync
  - Installed: `@uiw/react-codemirror` and `@codemirror/lang-yaml`
  - Modified: `apps/web/src/components/ui/tabs.tsx` — added optional `layoutId` prop (defaults to `"tab-indicator"` for backwards compat)
  - Created: `apps/web/src/components/rule-builder/code-editor.tsx` — CodeMirror YAML editor with dark theme, validation status bar, React error boundary
  - Rewrote: `apps/web/src/app/(dashboard)/rules/new/page.tsx` — replaced showYaml toggle with proper Tabs (Visual/Code), two-way sync with dirty tracking, 300ms debounced validation, YAML file upload (50KB max, .yaml/.yml only, immediate schema validation), unsupported fields banner with specific field names, sticky Code tab footer, CodeMirror lazy-loaded via next/dynamic

### Decisions Made (Phase 3)
- Imported `EditorView` from `@uiw/react-codemirror` (re-export) instead of `@codemirror/view` (transitive dep not directly resolvable)
- Tabs component children rendering: used conditional `{activeTab === 'visual' && ...}` pattern since content differs per tab. Passed `<span />` as children to satisfy the Tabs component's tabpanel wrapper (cosmetic only).
- CodeMirror lazy-loaded with `dynamic(() => ..., { ssr: false })` to keep visual builder fast-loading
- Two-way sync: Visual→Code populates on tab switch; Code→Visual parses and updates all state on switch; blocked by toast if YAML invalid

### Verification
- `tsc --noEmit`: passes cleanly
- `pnpm --filter @tinyops/web build`: succeeds, /rules/new at 66.6KB

---

- Phase 4: Visual Edit Flow
  - Created: `apps/web/src/components/rule-builder/rule-flow-builder.tsx` — shared component with all flow card state, mode selector, name/description inputs, sentence preview, submit/cancel. Used by both create and edit pages.
  - Modified: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` — added visual edit mode with Visual/Code tabs in edit section, `parseYamlToState()` on edit open to populate visual builder, code-only fallback when YAML can't be parsed, `handleVisualSave()` generates YAML from visual state + calls `setRuleMode()` if mode changed
  - Modified: `apps/web/src/app/(dashboard)/rules/new/page.tsx` — updated to use `RuleFlowBuilder` as shared component (implicit via Phase 3 full rewrite)

### Decisions Made (Phase 4)
- Visual edit state is managed with separate useState hooks (editName, editTriggerType, etc.) rather than a single state object, consistent with the codebase pattern
- When `parseYamlToState` fails (e.g., hand-edited YAML with custom fields), the edit falls back to code-only mode with an explanation message — no data loss
- Mode changes during edit are applied via `setRuleMode` after `updateRule`, same two-step pattern as create
- The Tabs component in the edit section uses `layoutId="edit-tab-indicator"` to avoid collision with the rule detail page's existing inline tabs (which use `layoutId="rule-tab-indicator"`)

### Verification
- `tsc --noEmit`: passes cleanly
- `pnpm --filter @tinyops/web build`: succeeds
  - `/rules/new`: 7.51KB (down from 66.6KB — shared chunk extracted)
  - `/rules/[id]`: 18.2KB + shared RuleFlowBuilder chunk

---

- Phase 5: Rule Templates
  - Created: `apps/web/src/lib/rule-templates.ts` — 6 templates: stale PR alert, Vercel cost spike, large PR warning, weekly repo summary, deploy rollback, release notification. Each with `RuleFormState`, category, and icon.
  - Created: `apps/web/src/components/rule-builder/template-picker.tsx` — non-blocking picker shown above the flow builder, 3-column grid, category badges, dismiss button, AnimatePresence entrance/exit
  - Modified: `apps/web/src/app/(dashboard)/rules/new/page.tsx` — integrated template picker with sessionStorage persistence, "Browse templates" re-show link in header, template selection populates all form state and expands WHEN card

### Decisions Made (Phase 5)
- Used `sessionStorage` (not `localStorage`) for template dismissal — reappears on new session, consistent with the plan's "reappears next session" requirement
- Template values use numeric types for numeric comparisons (value: 3 not '3') for correct round-trip through YAML parsing
- Template picker dismissal shows "Templates" link in header so users can re-open
- All template channels use '#your-channel' placeholder

### Verification
- `tsc --noEmit`: passes cleanly
- `pnpm --filter @tinyops/web build`: succeeds, /rules/new at 9.64KB

---

- Phase 6: Post-Creation Feedback & Polish
  - Modified: `apps/web/src/app/(dashboard)/rules/new/page.tsx` — added success toast with next-run time via `nextRunTime()`, shadow mode indicator in toast, keyboard shortcuts (Cmd/Ctrl+Enter to create, Cmd/Ctrl+Shift+Y to toggle tabs, Escape to collapse card, ? for shortcuts help), floating ? button + shortcuts panel with AnimatePresence, platform-aware modifier key display
  - Modified: `apps/web/src/components/rule-builder/action-picker.tsx` — added message preview toggle that renders template variables with example values from `templateVariables[].example`

### Decisions Made (Phase 6)
- Success feedback is a toast + redirect (dev-tool pattern per UX review), no inline success screen or auto-redirect timer
- Keyboard shortcut handler checks `e.target` to avoid firing ? shortcut when typing in inputs
- `nextRunTime` uses cron-parser to calculate actual next execution; toast shows localized date/time
- Message preview only shows for fields named 'message' or 'body' — keeps UI clean for fields like 'channel' or 'to'

### Verification
- `tsc --noEmit`: passes cleanly
- `pnpm --filter @tinyops/web build`: succeeds, /rules/new at 10.2KB

### All Phases Complete
Phases 1-6 implemented. Summary of all files created/modified:

**Created (8 files):**
- `apps/web/src/lib/rule-yaml.ts`
- `apps/web/src/lib/rule-sentence.ts`
- `apps/web/src/lib/rule-templates.ts`
- `apps/web/src/components/rule-builder/flow-card.tsx`
- `apps/web/src/components/rule-builder/rule-sentence.tsx`
- `apps/web/src/components/rule-builder/code-editor.tsx`
- `apps/web/src/components/rule-builder/rule-flow-builder.tsx`
- `apps/web/src/components/rule-builder/template-picker.tsx`

**Modified (8 files):**
- `apps/web/src/app/(dashboard)/rules/new/page.tsx` (full rewrite)
- `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` (visual edit)
- `apps/web/src/components/rule-builder/trigger-picker.tsx`
- `apps/web/src/components/rule-builder/condition-editor.tsx`
- `apps/web/src/components/rule-builder/action-picker.tsx`
- `apps/web/src/components/rule-builder/template-var-pill.tsx`
- `apps/web/src/components/ui/tabs.tsx`
- `apps/web/src/lib/template-variables.ts`

**Dependencies added:** cronstrue, cron-parser, @uiw/react-codemirror, @codemirror/lang-yaml
