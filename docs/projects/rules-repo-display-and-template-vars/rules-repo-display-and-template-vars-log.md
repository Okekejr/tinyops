# Rules Repo Display & Template Variable Copy — Implementation Log

## Session: 2026-04-27

### Work Completed

- **Phase 0**: Prerequisites
  - Added `scrollbar-hide` CSS utility to `apps/web/src/app/globals.css`
  - Created `apps/web/src/lib/template-variables.ts` — single source of truth for template variable names + descriptions

- **Phase 1**: Clickable Template Variable Pills (Issue #87)
  - Created `apps/web/src/components/rule-builder/template-var-pill.tsx` — new TemplateVarPill component with:
    - Click-to-copy with clipboard API + execCommand fallback
    - Animated check icon (framer-motion) that appears beside text (text stays visible)
    - CSS-only hover tooltip for descriptions
    - Keyboard accessible (button, focus-visible ring, aria-label, aria-describedby, aria-live)
    - Copy-failed state with red flash
    - Success state persists while focused (for keyboard-only users)
  - Modified `apps/web/src/components/rule-builder/action-picker.tsx`:
    - Replaced static `<code>` elements with `TemplateVarPill` components
    - Replaced local `templateVars` array with import from `@/lib/template-variables`
    - Updated label to "(click to copy, paste into any field above):"
    - Added hint text below pills

- **Phase 2**: Repo Badge on Rule Rows (Issue #86, Part 1)
  - Modified `apps/web/src/app/(dashboard)/rules/page.tsx`:
    - Extended `RuleRow` interface with `conditionRepo` and `actionRepo` fields
    - Added `getRuleRepo()` helper (prefers actionRepo over conditionRepo)
    - Added `RepoBadge` component (button element from day one, CSS tooltip, FolderGit2 icon)
    - Updated `fetchRules()` mapping to extract repos from conditionConfig/actionConfig
    - Extended search filter to include repo names
    - Added "No results" empty state for search

- **Phase 3**: Repo Filter Chip Bar (Issue #86, Part 2)
  - Added to `apps/web/src/app/(dashboard)/rules/page.tsx`:
    - URL-persisted repo filter state via `useSearchParams` + `replaceState`
    - `repoGroups` (useMemo) with per-repo counts, sorted by frequency
    - `shortNameCollisions` detection for ambiguous repo short names
    - Filter chip bar with radiogroup ARIA, keyboard navigation (arrow keys, Home/End)
    - Conditional gradient fade edges for scroll affordance
    - Active chip X icon for discoverable deselection
    - Loading skeleton (3 pulsing rows) for active-filter page loads
    - AnimatePresence with layout animations replacing StaggerList/StaggerItem
    - Stagger delay (index * 0.03) on initial list load
    - Contextual empty state ("No rules targeting X" vs "No rules matching Y")
    - Ghost button for clearing filters
    - Updated header subtitle with filter-aware count + min-h to prevent shift
    - RepoBadge wired to updateRepoFilter as clickable filter shortcut
    - Rules list container with `role="list"` + `aria-label`

### Verification
- `tsc --noEmit` passes clean (0 errors)
- `next lint` passes (only pre-existing warning in unrelated file)

### Next Steps
- Manual verification in browser
- No commits until user says so
