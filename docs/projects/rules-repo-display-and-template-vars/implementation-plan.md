## AI Context Summary

- **Purpose**: Add repository context to rules list (badge + filter) and make template variable pills interactive (click-to-copy)
- **Use When**: Implementing Issues #86 and #87
- **Key Components**: rules/page.tsx, action-picker.tsx, new TemplateVarPill component, new RepoBadge component, lib/template-variables.ts constants
- **Critical Dependencies**: Existing conditionConfig/actionConfig JSONB fields (already contain `repo`), existing CopyButton pattern, framer-motion AnimatePresence
- **Common Patterns**: Badge component styling, CopyButton icon-swap animation, StaggerList/StaggerItem motion, client-side filtering
- **Related Files**: packages/shared/src/types/rule.ts, apps/web/src/components/ui/copy-button.tsx, apps/web/src/components/ui/badge.tsx

# Rules Repo Display & Template Variable Copy — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for TemplateVarPill and RepoBadge components

## Overview

Two related UX improvements to the rules experience:

1. **Issue #87** — Template variable pills in the action picker (`action-picker.tsx:139-148`) have `cursor-pointer` and `hover:bg-accent/10` but no click handler. This is a broken affordance that erodes user trust. Fix: make them copy-to-clipboard with animated feedback.

2. **Issue #86** — The rules list page shows no indication of which repository each rule targets. Users with multiple repos must click into each rule. Fix: add inline repo badges on rule rows + a repo filter chip bar.

## Current State Analysis

### Rules List (`apps/web/src/app/(dashboard)/rules/page.tsx`)
- `RuleRow` interface (line 49-60) maps API data but does NOT extract `repo` from condition/action configs
- `fetchRules()` (line 168-204) maps `res.data` but ignores `conditionConfig`/`actionConfig` entirely
- Client-side search (line 226-228) filters by `name` only
- Grid layout: `grid-cols-[1fr_100px_80px_80px_50px_40px]` — 6 columns, no repo column
- Existing badges inline with name: Shadow badge (line 294-296), PR Health badge (line 297-302)

### Action Picker (`apps/web/src/components/rule-builder/action-picker.tsx`)
- Template vars defined as array (lines 15-21): `{{condition.result}}`, `{{org.owner.email}}`, `{{rule.name}}`, `{{now}}`, `{{trigger.data}}`
- Rendered as `<code>` elements (lines 139-148) with click affordance styling but **no onClick handler**
- No descriptions/tooltips for what each variable resolves to

### Data Availability
- `conditionConfig` (JSONB, nullable) contains `repo?: string` — set when condition targets a GitHub repo
- `actionConfig` (JSONB, required) contains `repo?: string` — set when action targets a GitHub repo
- API `findByOrg()` (service line 166-182) returns full DB rows via `db.select().from(rules)`, which include `conditionConfig` and `actionConfig` as raw JSONB columns
- **Important type mismatch**: `apiClient.getRules()` is typed as `{ data: Rule[] }` where the shared `Rule` type uses fields `condition` and `action`. However, the actual API response returns raw DB column names `conditionConfig` and `actionConfig`. The existing `fetchRules()` mapping already works around this with `(r as unknown as ...)` casts. Our new field extractors follow the same pattern.
- **No migration needed** — repo data already exists in JSONB columns

### Existing Patterns
- `CopyButton` (`copy-button.tsx`) — AnimatePresence icon swap (Copy→Check), 2s timeout, sr-only aria-live. Note: lacks error handling for clipboard API failures.
- `Badge` (`badge.tsx`) — 6 variants, rounded-full pill, `text-2xs font-medium tracking-wide uppercase`
- Motion presets (`motion.tsx`) — fadeIn, staggerContainer/staggerItem with easing `[0.25, 0.46, 0.45, 0.94]`

### Key Discoveries
- `rules/page.tsx:171-181` — The `fetchRules` mapping uses `(r as unknown as ...)` casts because the API returns raw DB rows, not the shared `Rule` interface. We extract `conditionConfig`/`actionConfig` the same way.
- `action-picker.tsx:143` — The broken affordance: `cursor-pointer hover:bg-accent/10` on inert `<code>` elements.
- `copy-button.tsx:26-29` — Copy pattern we adapt (with error handling added): `navigator.clipboard.writeText()` + 2s timeout.
- No toast system exists — inline visual feedback is the established pattern.
- `tailwind.config.ts:62` — `plugins: []` is empty. No `scrollbar-hide` utility exists. Must add custom CSS.
- `GitBranch` icon from lucide-react is not currently used anywhere in the project (the package is installed, the icon is available to import).

## What We're NOT Doing

- **Part 3 of Issue #86** — No top-level `repo` column on the rules DB table. This is a schema change deferred to a future PR.
- **Insert-at-cursor for template variables** — The Zapier-style "click to insert into focused input" is a stretch goal that adds state-management complexity. Ship copy-to-clipboard first.
- **API changes** — The API already returns `conditionConfig` and `actionConfig`. We extract repo client-side.
- **Pagination fix** — The rules list currently fetches only 20 rules (API default pageSize). This is a pre-existing limitation not addressed in this plan.

## Implementation Approach

**Phase 0** adds prerequisite CSS utilities needed by later phases.
**Phase 1** fixes the broken affordance (#87) — highest trust-impact, lowest effort.
**Phase 2** adds repo context to rule rows (#86 Part 1) — the primary UX gap.
**Phase 3** adds the repo filter bar (#86 Part 2) — enables scanning at scale.

All changes are frontend-only. No API or DB changes required.

---

## Phase 0: Prerequisites

### Overview
Add CSS utilities and constants files needed by subsequent phases.

### Implementation

#### 1. Add `scrollbar-hide` Utility
**File**: `apps/web/src/app/globals.css`

Add to the existing `@layer utilities` section (or create one):
```css
@layer utilities {
  .scrollbar-hide {
    -ms-overflow-style: none;
    scrollbar-width: none;
  }
  .scrollbar-hide::-webkit-scrollbar {
    display: none;
  }
}
```

#### 2. Create Template Variables Constants
**File**: `apps/web/src/lib/template-variables.ts` (new file — placed in `lib/` to follow existing project conventions)

Single source of truth for template variable names and descriptions, preventing drift between action-picker and template-var-pill:
```typescript
export const templateVariables = [
  { value: '{{condition.result}}', description: 'The value returned by your condition check' },
  { value: '{{org.owner.email}}', description: 'Email address of the organization owner' },
  { value: '{{rule.name}}', description: 'The name of this rule' },
  { value: '{{now}}', description: 'Current date and time (ISO format)' },
  { value: '{{trigger.data}}', description: 'Raw data from the triggering event' },
] as const;
```

### Success Criteria
#### Automated Verification:
- [ ] `npx tsc --noEmit` passes
- [ ] `scrollbar-hide` class is available in Tailwind output

---

## Phase 1: Clickable Template Variable Pills (Issue #87)

### Overview
Replace static `<code>` elements in `action-picker.tsx` with interactive `<button>` elements that copy to clipboard with animated feedback. Add variable descriptions and user guidance.

### Implementation

#### 1. Create TemplateVarPill Component
**File**: `apps/web/src/components/rule-builder/template-var-pill.tsx` (new file)

A self-contained pill component that:
- Renders as a `<button>` (keyboard accessible, focusable via Tab, activatable via Enter/Space)
- On click: copies value to clipboard via `navigator.clipboard.writeText()` **with try/catch error handling**
- **Keeps variable text visible at all times** — does NOT swap text to "Copied!". Instead: briefly flashes background to `bg-success/15` and shows a small Check icon (h-2.5 w-2.5) that fades in to the right of the text, then reverts after 2s. This preserves spatial context when copying multiple variables in sequence.
- Uses framer-motion for the check icon entrance: `initial={{ opacity: 0, scale: 0.6 }}` → `animate={{ opacity: 1, scale: 1 }}` with `duration: 0.15, ease: 'easeOut'`
- Includes `aria-label={`Copy ${value} to clipboard`}` and `aria-live="polite"` sr-only region
- Includes `focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-1` for keyboard focus indication
- Shows variable description via `aria-describedby` pointing to an adjacent sr-only span (accessible), plus a brief inline text label visible on hover using a CSS-only tooltip approach (no native `title` attribute — unreliable on mobile and unstyled)

**Clipboard error handling:**
```typescript
const handleCopy = useCallback(async () => {
  try {
    await navigator.clipboard.writeText(value);
    setCopied(true);
  } catch {
    // Fallback for insecure contexts / permission denied
    try {
      const textarea = document.createElement('textarea');
      textarea.value = value;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
    } catch {
      setCopyFailed(true);
    }
  }
  if (timeoutRef.current) clearTimeout(timeoutRef.current);
  timeoutRef.current = setTimeout(() => {
    setCopied(false);
    setCopyFailed(false);
  }, 2000);
}, [value]);
```

**Copy-failed state**: Brief red flash on the pill background (`bg-danger/10`) with text "Copy failed" in sr-only, no text swap on the visible pill.

**Sighted keyboard-only users**: When the pill retains focus after copying, hold the `bg-success/15` + check icon state for the full 2s rather than only showing it briefly. This ensures keyboard users who don't use a mouse still see clear feedback. Reset the success state on blur or after 2s, whichever comes first.

**Styling:**
- Default: `bg-surface-tertiary text-accent font-mono text-2xs rounded-md px-2 py-1 inline-flex items-center gap-1`
- Hover: `hover:bg-accent/10`
- Copied: `bg-success/15 text-success` (background transition, not text replacement)
- Failed: `bg-danger/10` for 2s
- Focus: `focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-1`
- Touch target: `min-h-[28px]` ensuring adequate tap area
- `whileTap={{ scale: 0.97 }}` for tactile feedback
- **Font size note**: `text-2xs` renders at 0.625rem (10px). This matches existing pill sizing in the codebase. For accessibility, ensure the parent container does not further scale down, and rely on the description tooltip (CSS-based, not native `title`) for legibility of longer descriptions.

#### 2. Update Action Picker
**File**: `apps/web/src/components/rule-builder/action-picker.tsx`

**Changes at lines 137-149:**
- Import `TemplateVarPill` from `./template-var-pill`
- Import `templateVariables` from `@/lib/template-variables`
- Remove the local `templateVars` array (lines 15-21)
- Replace the `{templateVars.map((v) => (<code ...>` block with `{templateVariables.map((v) => (<TemplateVarPill key={v.value} value={v.value} description={v.description} />))}`
- Update label text to: `"Available template variables (click to copy, paste into any field above):"`
- Add a hint line below the pills: `<p className="text-2xs text-content-tertiary mt-1.5">These are replaced with live values when the rule runs.</p>`

**No other changes to action-picker.tsx** — the component signature, props, and all other logic remain identical.

### Tests (write alongside implementation — TDD)

#### Unit Tests:
- **TemplateVarPill**: renders variable text, calls navigator.clipboard.writeText on click, shows check icon in copied state, reverts after 2s, has correct aria-label, is a button element (keyboard accessible), handles clipboard failure gracefully, shows description via aria-describedby

### Success Criteria

#### Automated Verification:
- [ ] `npx tsc --noEmit` passes with no errors
- [ ] `npm run lint` passes
- [ ] TemplateVarPill component renders without errors

#### Manual Verification:
- [ ] Click any template variable pill → text copies to clipboard
- [ ] Variable text stays visible; background flashes green with small check icon for 2s, then reverts
- [ ] Pill works in non-HTTPS context (fallback to execCommand)
- [ ] Hover shows variable description via CSS tooltip (not native browser tooltip)
- [ ] Tab navigation reaches pills; Enter/Space activates copy; focus ring visible
- [ ] Success state (green + check) persists while pill retains keyboard focus, resets on blur or after 2s
- [ ] Label reads "Available template variables (click to copy, paste into any field above):"
- [ ] Hint text below pills reads "These are replaced with live values when the rule runs."

---

## Phase 2: Repo Badge on Rule Rows (Issue #86, Part 1)

### Overview
Extract repo from each rule's condition/action config and display as an inline badge next to the rule name, matching the existing Shadow/PR Health badge pattern. Also add a "no search results" empty state (currently missing from the page).

### Implementation

#### 1. Extend RuleRow Interface and Mapping
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

**Add to RuleRow interface (line 49-60):**
```typescript
interface RuleRow {
  // ... existing fields
  conditionRepo: string | null;
  actionRepo: string | null;
}
```

**Update fetchRules mapping (lines 171-181):**
Extract repos from the raw API response alongside existing fields:
```typescript
const mapped = (res.data ?? []).map((r) => ({
  // ... existing fields
  conditionRepo: ((r as unknown as { conditionConfig: { repo?: string } | null }).conditionConfig?.repo) ?? null,
  actionRepo: ((r as unknown as { actionConfig: { repo?: string } }).actionConfig?.repo) ?? null,
}));
```

**Add a derived repo helper:**
```typescript
function getRuleRepo(rule: RuleRow): string | null {
  return rule.actionRepo ?? rule.conditionRepo ?? null;
}
```

Logic: prefer `actionConfig.repo` (the output target) over `conditionConfig.repo` (the input source). If both exist and differ, display the action repo as primary with a tooltip showing both.

#### 2. Add RepoBadge Inline with Rule Name
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

Add a `RepoBadge` component within the same file (it's specific to this page). **Render as a `<button>` from the start** — even in Phase 2 before the filter callback exists. This avoids a Phase 3 element-type refactor and ensures accessibility is correct from day one. In Phase 2, the button's onClick can be a no-op or simply prevent navigation; Phase 3 wires it to `updateRepoFilter`.

**Placement** — Insert after the rule name `<span>` and before the Shadow badge, in the existing `<div className="flex items-center gap-3">` at line 286. Add `min-w-0` to this flex container to ensure truncation works correctly on the name span.

```
[mode dot] [rule name] [RepoBadge] [Shadow badge] [PR Health badge]
```

**RepoBadge design:**
- Import `FolderGit2` from lucide-react (semantically correct for repositories — `GitBranch` is for branches)
- Rounded pill `<button>`: `hidden md:inline-flex items-center gap-1 rounded-full bg-surface-tertiary px-2 py-0.5 text-2xs font-mono text-content-secondary max-w-[120px] min-w-[60px] hover:bg-accent/10 transition-colors`
- FolderGit2 icon: `h-2.5 w-2.5 text-content-tertiary shrink-0`
- **No `shrink-0` on the badge itself** — allow it to flex down (to `min-w-[60px]`) when competing with a long rule name, rather than starving the name of space. The badge text itself uses `truncate` as a fallback.
- **Display logic for short name**: Show only repo name (after `/`) by default. When multiple repos share the same short name (e.g., `org1/api` and `org2/api`), show full `owner/repo` to disambiguate.
- **Tooltip**: Use CSS-only hover tooltip (consistent with TemplateVarPill approach) rather than native `title` attribute, which is unreliable on mobile and unstyled. Show full `owner/repo` in the tooltip. When condition repo and action repo differ, tooltip reads "Acts on owner/repo · Reads from owner/repo2".
- Rules with no repo: render nothing (clean absence)
- Hidden on mobile: `hidden md:inline-flex` (not `sm:` — insufficient room at 640px)
- Repo name text uses `truncate` class for overflow

#### 3. Update Search to Include Repo
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

Extend the existing filter (line 226-228) to also match against repo:
```typescript
const filtered = rules.filter((r) => {
  const q = search.toLowerCase();
  const repo = getRuleRepo(r) ?? '';
  return r.name.toLowerCase().includes(q) || repo.toLowerCase().includes(q);
});
```

#### 4. Add No-Results Empty State for Search
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

Currently when search returns 0 results, the list silently goes blank. Add inside the rules table `<div>`, after the StaggerList:

```tsx
{filtered.length === 0 && !loading && rules.length > 0 && (
  <div className="flex flex-col items-center py-12 text-content-tertiary">
    <p className="text-sm">No rules matching &ldquo;{search}&rdquo;</p>
    <button
      onClick={() => setSearch('')}
      className="text-xs text-accent hover:underline mt-2"
    >
      Clear search
    </button>
  </div>
)}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests:
- **getRuleRepo**: returns actionRepo when present, falls back to conditionRepo, returns null when neither exists
- **RepoBadge**: renders short repo name, shows full name in title, renders nothing when repo is null, disambiguates when short names collide

### Success Criteria

#### Automated Verification:
- [ ] `npx tsc --noEmit` passes
- [ ] `npm run lint` passes

#### Manual Verification:
- [ ] Rules targeting a GitHub repo show the repo badge after the name
- [ ] Badge shows short name (e.g., "tinyops") with full path in CSS hover tooltip
- [ ] When condition and action repos differ, tooltip shows "Acts on X · Reads from Y"
- [ ] Rules without repos (Slack-only, email-only) show no badge
- [ ] Searching for a repo name filters the rules list
- [ ] Badge is hidden on medium and smaller viewports (<768px)
- [ ] Search returning 0 results shows "No rules matching" with clear button
- [ ] Badge text truncates gracefully for long repo names
- [ ] Badge flexes down (doesn't starve rule name of space) on narrow viewports
- [ ] Badge renders as a `<button>` element (inspect in devtools)

---

## Phase 3: Repo Filter Chip Bar (Issue #86, Part 2)

### Overview
Add a horizontal scrollable chip bar between the search input and the rules table, allowing users to filter rules by target repository. Appears only when rules target 2+ distinct repos. Includes URL persistence, animated transitions, and keyboard accessibility.

### Implementation

#### 1. Add Repo Filter State with URL Persistence
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

**Add imports:**
```typescript
import { useSearchParams } from 'next/navigation';
// Also add X to the existing lucide-react import:
import { ..., X } from 'lucide-react';
```

**Note on Suspense**: `useSearchParams()` in Next.js App Router technically requires a `<Suspense>` boundary to avoid de-opting the page from static generation. However, this page is already fully `'use client'` with client-side data fetching, so static generation is not applicable. The existing `rules/[id]/page.tsx` already uses `useSearchParams()` without Suspense — we follow the same pattern. If Next.js issues a build warning, wrap the `useSearchParams` consumer in `<Suspense fallback={null}>`.

**Initialize from URL:**
```typescript
const searchParams = useSearchParams();
const [repoFilter, setRepoFilter] = useState<string | null>(searchParams.get('repo'));
```

**Sync to URL on change (wrapper function):**
```typescript
const updateRepoFilter = useCallback((repo: string | null) => {
  setRepoFilter(repo);
  const params = new URLSearchParams(window.location.search);
  if (repo) {
    params.set('repo', repo);
  } else {
    params.delete('repo');
  }
  const newUrl = params.toString() ? `?${params}` : window.location.pathname;
  window.history.replaceState({}, '', newUrl);
}, []);
```

**Derived repo groups (useMemo):**
```typescript
const repoGroups = useMemo(() => {
  const map = new Map<string, number>();
  rules.forEach((r) => {
    const repo = getRuleRepo(r);
    if (repo) map.set(repo, (map.get(repo) ?? 0) + 1);
  });
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([repo, count]) => ({ repo, count }));
}, [rules]);
```

**Detect ambiguous short names (for chip display):**
```typescript
const shortNameCollisions = useMemo(() => {
  const shorts = new Map<string, number>();
  repoGroups.forEach(({ repo }) => {
    const short = repo.includes('/') ? repo.split('/').pop()! : repo;
    shorts.set(short, (shorts.get(short) ?? 0) + 1);
  });
  return shorts;
}, [repoGroups]);

function getChipLabel(repo: string): string {
  const short = repo.includes('/') ? repo.split('/').pop()! : repo;
  return (shortNameCollisions.get(short) ?? 0) > 1 ? repo : short;
}
```

**Updated filter logic:**
```typescript
const filtered = rules.filter((r) => {
  const q = search.toLowerCase();
  const repo = getRuleRepo(r) ?? '';
  const matchesSearch = r.name.toLowerCase().includes(q) || repo.toLowerCase().includes(q);
  const matchesRepo = !repoFilter || repo === repoFilter;
  return matchesSearch && matchesRepo;
});
```

#### 2. Render Filter Chip Bar with Scroll Affordance
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

**Placement** — Between the search input `<div>` (line 252-261) and the rules table `<div>` (line 263).

**Visibility condition:** Only render when `repoGroups.length >= 2`.

**Chip bar structure with conditional gradient fade edges for scroll affordance:**

Use a `useRef` + scroll state to conditionally show gradients only when the chip bar actually overflows. Right gradient appears when content extends beyond the container; left gradient appears when scrolled right.

```tsx
const chipBarRef = useRef<HTMLDivElement>(null);
const [showRightFade, setShowRightFade] = useState(false);
const [showLeftFade, setShowLeftFade] = useState(false);

const updateScrollFades = useCallback(() => {
  const el = chipBarRef.current;
  if (!el) return;
  setShowLeftFade(el.scrollLeft > 0);
  setShowRightFade(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
}, []);

useEffect(() => {
  updateScrollFades();
  const el = chipBarRef.current;
  el?.addEventListener('scroll', updateScrollFades, { passive: true });
  window.addEventListener('resize', updateScrollFades);
  return () => {
    el?.removeEventListener('scroll', updateScrollFades);
    window.removeEventListener('resize', updateScrollFades);
  };
}, [updateScrollFades, repoGroups]);
```

```tsx
{repoGroups.length >= 2 && (
  <div className="relative mb-4">
    {showLeftFade && (
      <div className="pointer-events-none absolute left-0 top-0 bottom-0 w-8 bg-gradient-to-r from-surface-primary to-transparent z-10" />
    )}
    {showRightFade && (
      <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-surface-primary to-transparent z-10" />
    )}
    <div
      ref={chipBarRef}
      role="radiogroup"
      aria-label="Filter by repository"
      className="flex items-center gap-2 overflow-x-auto scrollbar-hide pb-1"
      onKeyDown={handleChipKeyDown}
    >
      {/* "All" chip — uses motion.button for tactile consistency with repo chips */}
      <motion.button
        role="radio"
        aria-checked={repoFilter === null}
        tabIndex={repoFilter === null ? 0 : -1}
        onClick={() => updateRepoFilter(null)}
        whileTap={{ scale: 0.97 }}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium border transition-all duration-150 shrink-0',
          !repoFilter
            ? 'bg-accent/10 text-accent border-accent/20'
            : 'bg-surface-secondary text-content-secondary border-edge hover:bg-surface-tertiary'
        )}
      >
        All
        <span className="text-2xs text-content-tertiary">{rules.length}</span>
      </motion.button>
      {repoGroups.map(({ repo, count }) => (
        <motion.button
          key={repo}
          role="radio"
          aria-checked={repoFilter === repo}
          tabIndex={repoFilter === repo ? 0 : -1}
          onClick={() => updateRepoFilter(repoFilter === repo ? null : repo)}
          whileTap={{ scale: 0.97 }}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium border transition-all duration-150 shrink-0',
            repoFilter === repo
              ? 'bg-accent/10 text-accent border-accent/20'
              : 'bg-surface-secondary text-content-secondary border-edge hover:bg-surface-tertiary'
          )}
        >
          <FolderGit2 className="h-3 w-3 shrink-0" />
          <span className="font-mono">{getChipLabel(repo)}</span>
          <span className="text-2xs text-content-tertiary">{count}</span>
          {repoFilter === repo && (
            <X className="h-2.5 w-2.5 shrink-0 opacity-60" />
          )}
        </motion.button>
      ))}
    </div>
  </div>
)}
```

**Chip bar entrance animation**: Apply stagger animation to the chip bar for consistency with the rest of the page. Wrap the chip bar `role="radiogroup"` div in a `motion.div` with `variants={staggerContainer}` (from `motion.tsx`) using `staggerChildren: 0.04` (faster than list items since chips are smaller). Each chip gets `variants={staggerItem}`.

**Active chip deselection affordance**: When a repo chip is selected (active state), show a small `X` icon (lucide `X`, h-2.5 w-2.5) at the trailing edge of the chip. This makes the "click again to deselect" toggle behavior discoverable — without it, users may only discover deselection by clicking the "All" chip. The "All" chip does not need an X since it represents the default/cleared state.

**Chip count styling**: Use `text-content-tertiary` (no opacity reduction) to ensure WCAG AA contrast compliance.

**Keyboard navigation handler:**
```typescript
const handleChipKeyDown = useCallback((e: React.KeyboardEvent) => {
  const chips = Array.from((e.currentTarget as HTMLElement).querySelectorAll('[role="radio"]')) as HTMLButtonElement[];
  const currentIndex = chips.findIndex((c) => c === document.activeElement);
  if (currentIndex === -1) return;

  let nextIndex: number | null = null;
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
    nextIndex = (currentIndex + 1) % chips.length;
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
    nextIndex = (currentIndex - 1 + chips.length) % chips.length;
  } else if (e.key === 'Home') {
    nextIndex = 0;
  } else if (e.key === 'End') {
    nextIndex = chips.length - 1;
  }

  if (nextIndex !== null) {
    e.preventDefault();
    chips[nextIndex].focus();
  }
}, []);
```

#### 3. Animated List Transitions on Filter Change
When the repo filter narrows/expands results, animate items out/in rather than abrupt appearance/disappearance.

Wrap the rules list rendering with `AnimatePresence` and add exit animations to each StaggerItem:

```tsx
<AnimatePresence mode="popLayout">
  {filtered.map((rule) => (
    <motion.div
      key={rule.id}
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0, overflow: 'hidden' }}
      transition={{ duration: 0.2, ease: [0.25, 0.46, 0.45, 0.94] }}
    >
      {/* existing rule row Link */}
    </motion.div>
  ))}
</AnimatePresence>
```

This replaces the `StaggerList`/`StaggerItem` wrapper for the filtered list since we need `AnimatePresence` with `exit` animations. To preserve the stagger-on-initial-load feel, add `transition={{ delay: index * 0.03, duration: 0.2, ... }}` to each item.

**ARIA for the rules list**: Add `role="list"` and `aria-label={`Rules list, ${filtered.length} rules`}` to the container wrapping the AnimatePresence. Add `role="listitem"` to each `motion.div` child. This provides screen readers with the tabular-list semantics that the CSS grid layout obscures (since the list uses `<div>` + `<Link>`, not `<table>`).

#### 4. Loading State with Active Filter

When data is still loading and a repo filter is active (from URL params), show a skeleton placeholder so users don't think the filter returned empty:

```tsx
{loading && (
  <div className="space-y-1">
    {Array.from({ length: 3 }).map((_, i) => (
      <div key={i} className="grid grid-cols-[1fr_100px_80px_80px_50px_40px] gap-x-4 items-center px-5 py-3.5 border-b border-edge">
        <div className="h-4 w-48 bg-surface-tertiary rounded animate-pulse" />
        <div className="h-4 w-16 bg-surface-tertiary rounded animate-pulse mx-auto" />
        <div className="h-4 w-12 bg-surface-tertiary rounded animate-pulse mx-auto" />
        <div className="h-4 w-14 bg-surface-tertiary rounded animate-pulse mx-auto" />
        <div className="h-4 w-8 bg-surface-tertiary rounded animate-pulse mx-auto" />
        <div className="h-4 w-6 bg-surface-tertiary rounded animate-pulse mx-auto" />
      </div>
    ))}
  </div>
)}
```

**Placement**: Inside the rules table `<div>`, before the `AnimatePresence` block. Only visible when `loading === true`. When loading completes, the skeleton disappears and the filtered list animates in.

#### 5. Empty Filter State
When the filter + search combination returns 0 results, show inline message:

```tsx
{filtered.length === 0 && !loading && rules.length > 0 && (
  <div className="flex flex-col items-center py-12 text-content-tertiary">
    <p className="text-sm">
      {repoFilter
        ? `No rules targeting ${getChipLabel(repoFilter)}`
        : `No rules matching "${search}"`}
    </p>
    <Button
      variant="ghost"
      size="sm"
      onClick={() => {
        if (repoFilter) updateRepoFilter(null);
        if (search) setSearch('');
      }}
      className="mt-2"
    >
      Clear {repoFilter && search ? 'filters' : repoFilter ? 'repo filter' : 'search'}
    </Button>
  </div>
)}
```

**Clear button behavior**: Only resets the active filter(s), not both. If user has both search and repo filter, clears both. If only one is active, clears just that one. Uses `Button variant="ghost"` for consistent affordance weight.

#### 6. Update Header Subtitle
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

Update the subtitle (line 238) to reflect active filters with `min-h-[20px]` to prevent layout shift:
```typescript
<p className="text-sm text-content-tertiary mt-1 min-h-[20px]">
  {repoFilter
    ? `${filtered.length} rule${filtered.length !== 1 ? 's' : ''} in ${getChipLabel(repoFilter)}`
    : `${rules.length} rule${rules.length !== 1 ? 's' : ''} configured`}
  {rules.some((r) => r.packId) && (
    <span className="text-content-tertiary"> · {rules.filter((r) => r.packId).length} from PR Health</span>
  )}
</p>
```

#### 7. Make RepoBadge Clickable as Filter Shortcut
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

Update the RepoBadge component (from Phase 2) to accept an optional `onFilter` callback. When clicked, it sets the repo filter instead of navigating to the rule detail:

```tsx
function RepoBadge({ rule, onFilter }: { rule: RuleRow; onFilter?: (repo: string) => void }) {
  const repo = getRuleRepo(rule);
  if (!repo) return null;

  const fullName = repo;
  const shortName = repo.includes('/') ? repo.split('/').pop()! : repo;
  // Disambiguation handled by parent-level shortNameCollisions check
  const displayName = shortName;

  const tooltipText = onFilter ? `Filter by ${fullName}` : fullName;
  // Build dual-repo tooltip when condition and action repos differ
  const dualTooltip = rule.conditionRepo && rule.actionRepo && rule.conditionRepo !== rule.actionRepo
    ? `Acts on ${rule.actionRepo} · Reads from ${rule.conditionRepo}`
    : tooltipText;

  return (
    <button
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); onFilter?.(repo); }}
      className="group/badge relative hidden md:inline-flex items-center gap-1 rounded-full bg-surface-tertiary px-2 py-0.5 text-2xs font-mono text-content-secondary max-w-[120px] min-w-[60px] hover:bg-accent/10 transition-colors"
      aria-label={dualTooltip}
    >
      <FolderGit2 className="h-2.5 w-2.5 text-content-tertiary shrink-0" />
      <span className="truncate">{displayName}</span>
      {/* CSS-only tooltip — consistent with TemplateVarPill, no native title */}
      <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 px-2 py-1 rounded bg-surface-secondary border border-edge text-2xs text-content-secondary whitespace-nowrap opacity-0 group-hover/badge:opacity-100 transition-opacity pointer-events-none z-20">
        {dualTooltip}
      </span>
    </button>
  );
}
```

In the rule row: `<RepoBadge rule={rule} onFilter={updateRepoFilter} />`

### Tests (write alongside implementation — TDD)

#### Unit Tests:
- **repoGroups derivation**: correctly counts repos, sorts by count descending, ignores rules with no repo
- **Filter logic**: filters by repo when selected, shows all when null, combines with search
- **getChipLabel**: returns short name normally, returns full name when collision detected
- **handleChipKeyDown**: ArrowRight/Left cycles through chips, Home/End jump to edges

### Success Criteria

#### Automated Verification:
- [ ] `npx tsc --noEmit` passes
- [ ] `npm run lint` passes

#### Manual Verification:
- [ ] Filter bar appears only when rules target 2+ distinct repos
- [ ] Filter bar hidden when all rules target same repo (or no repo)
- [ ] Chip bar has staggered entrance animation (consistent with rest of page)
- [ ] Clicking a repo chip filters the list; clicking again deselects
- [ ] Active repo chip shows a small X icon at trailing edge signaling deselection
- [ ] "All" chip shows total count and clears filter
- [ ] "All" chip has `whileTap` scale feedback (same as repo chips)
- [ ] Search and repo filter work together (AND logic)
- [ ] Empty state shows contextual message ("No rules targeting X" vs "No rules matching Y")
- [ ] Clear button (ghost variant) only resets the relevant filter(s)
- [ ] Header subtitle updates to reflect active repo filter (no layout shift — `min-h-[20px]`)
- [ ] Loading skeleton (3 pulsing rows) visible when page loads with `?repo=` param, disappears when data arrives
- [ ] Gradient fades appear only when chip bar actually overflows; left fade appears when scrolled right; no fade artifact when chips don't overflow
- [ ] Chips scroll horizontally without visible scrollbar
- [ ] Arrow keys navigate between chips; Tab enters/exits the chip group as one stop (roving tabindex)
- [ ] Filter persists on browser Back after navigating to rule detail
- [ ] URL updates to `?repo=owner/repo` when filter is active
- [ ] Rule rows animate out smoothly when filtered, animate in when filter is cleared (with stagger delay)
- [ ] Rules list container has `role="list"` and `aria-label` with count
- [ ] Clicking a RepoBadge on a rule row activates the repo filter
- [ ] Ambiguous repo short names (e.g., two repos named "api") show full `owner/repo` in chips and badges

---

## Performance Considerations

- **Repo extraction** is done once during `fetchRules()` mapping, stored flat on `RuleRow` — no per-render computation
- **repoGroups** and **shortNameCollisions** use `useMemo` keyed on `rules`/`repoGroups` to avoid recounting
- **Template pill animations** use `transform` and `opacity` only (GPU-accelerated)
- **Clipboard API** is async and wrapped in try/catch with legacy fallback
- **No additional API calls** — all data already returned by the existing `GET /api/rules` endpoint (limited to 20 results by API default — pre-existing limitation)
- **List exit animations** use `height: 0` with `overflow: hidden` for smooth collapse without layout thrashing
- **URL updates** use `window.history.replaceState` (no full navigation) for zero-cost persistence
- **`AnimatePresence mode="popLayout"`** — requires all animated children to have `layout` prop. Since the entire list is inside a single AnimatePresence and each child has `layout`, no sibling artifacts. If visual glitches occur during implementation, fall back to `mode="sync"` which is simpler but produces overlapping exit/enter.

## Technical Debt Notes

- **`document.execCommand('copy')` fallback** is deprecated in the web platform spec. It still works in all current browsers (2026) but may eventually be removed. When the project drops support for insecure HTTP contexts, the fallback can be removed and the try/catch simplified to just `navigator.clipboard.writeText()`. TypeScript strict mode may warn depending on `lib` configuration — suppress with a targeted `// eslint-disable-next-line` if needed.
- **Pagination limitation** — `GET /api/rules` defaults to 20 results. Users on Pro (50 rules) or Team/Business (unlimited) will see only the first 20 in the list and filter. This is pre-existing and should be addressed in a separate pagination feature.

## References

- Issue #86: https://github.com/Okekejr/tinyops/issues/86
- Issue #87: https://github.com/Okekejr/tinyops/issues/87
- Rules list: `apps/web/src/app/(dashboard)/rules/page.tsx`
- Action picker: `apps/web/src/components/rule-builder/action-picker.tsx`
- CopyButton pattern: `apps/web/src/components/ui/copy-button.tsx`
- Badge component: `apps/web/src/components/ui/badge.tsx`
- Rule types: `packages/shared/src/types/rule.ts`
- DB schema: `packages/db/src/schema/rules.ts`
- Motion presets: `apps/web/src/components/ui/motion.tsx`
- Tailwind config: `apps/web/tailwind.config.ts`
