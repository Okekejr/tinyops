## AI Context Summary

- **Purpose**: Fix NaN propagation from raw parseInt in all controllers, add frontend pagination component, improve error display and business hours UX
- **Use When**: Implementing issue #302 — integer parsing without NaN validation
- **Key Components**: Rules controller, policies controller, team controller, analytics controller, auth controller, shared pagination schema, frontend Pagination component, format-error utility, business hours editor
- **Critical Dependencies**: `@tinyops/shared` paginationSchema/limitOffsetSchema (already built), `validate()` helper, framer-motion (already installed)
- **Common Patterns**: Zod coercion with `.catch()` for silent defaults, `validate()` helper for structured errors
- **Related Files**: `docs/projects/input-validation-standardization/implementation-plan.md` (parent plan, Phases 1-2 done), `docs/context/quality-rules.md` (QR-003)

# NaN Validation & Pagination UX Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 1 and Phase 3

## Overview

Issue #302 reports that multiple controllers use raw `parseInt()` without NaN validation. Research reveals 7 unprotected occurrences across 3 controllers (rules, policies, auth), while 14 others have `|| fallback` patterns that work but are inconsistent. This plan standardizes ALL 21 occurrences to use the shared `paginationSchema`/`limitOffsetSchema` via `validate()`, then adds frontend enhancements: a shared Pagination component, multi-field error display in `formatError`, and a duration display on the business hours editor.

This work completes Phase 3 (partial) of the broader input-validation-standardization project.

## Current State Analysis

### What exists:
- **Shared schemas** (`packages/shared/src/validation/pagination-schema.ts`): `paginationSchema` and `limitOffsetSchema` with Zod coercion + `.catch()` fallbacks — fully tested (95 lines of tests). **NOTE**: The current `.max(100).catch(20)` pattern means values >100 fall back to 20 instead of clamping to 100. This plan includes a schema fix (Phase 0) to use `.transform()` for proper clamping behavior.
- **`validate()` helper** (`apps/api/src/common/validate.ts`): Returns parsed data or throws `VALIDATION_FAILED` with field-level details. **NOTE**: With `.catch()` schemas, `validate()` never throws — it always returns safe defaults. This is intentional for pagination (silent fallback, not error). Future schemas added to these objects without `.catch()` could cause unexpected throws — the schema design prevents this by catching per-field.
- **Reference implementation** (`executions.controller.ts:14-32`): Uses `validate(paginationSchema, { page, pageSize })` correctly
- **Frontend motion system** (`apps/web/src/components/ui/motion.tsx`): Provides timing presets (`micro`, `standard`, `enter`, `exit`), stagger configs, and `PageTransition` component
- **No shared `<Pagination>` component** — each page implements its own load-more or button-based nav

### Key Discoveries:
- `rules.controller.ts:82-83, 121-122, 194-195` — 6 raw `parseInt` with NO fallback (the reported bug)
- `policies.controller.ts:172` — 1 raw `parseInt` with no fallback (`getEvaluations` page param)
- `auth.controller.ts:242` — 1 raw `parseInt` on Redis value (password rate limit counter)
- 14 other occurrences use `|| fallback` which works (`NaN || 1 === 1`) but is inconsistent
- `business-hours.service.ts:139` — `time.split(':').map(Number)` — already validated upstream by `simulateBusinessHoursSchema` Zod regex, but lacks defense-in-depth
- `format-error.ts:9` — only shows first field from `VALIDATION_FAILED` errors
- Business hours editor already calculates duration at line 229-238 but only uses it to show "Very short window" warning, not a duration display

## What We're NOT Doing

- **Cursor-based pagination** — architectural change out of scope for a bug fix
- **`<TimeSelect>` dropdown component** — native `<input type="time">` is already sufficient
- **URL-synced pagination state** — would require refactoring all list pages; better as a separate initiative
- **Returning 400 errors for invalid pagination** — consensus from all reviews: use silent defaults via `.catch()`

## Implementation Approach

**Strategy: Silent defaults everywhere, consistent schemas, minimal frontend enhancement.**

The `paginationSchema` uses `.catch()` which means `validate()` will never throw for pagination — it always returns safe values. This means we can adopt it universally without changing any response behavior. Controllers that currently use `|| fallback` will get the same behavior but with consistent, auditable code.

For the 7 unprotected controllers, this eliminates the NaN bug silently — users get page 1 with 20 results instead of garbage.

**Why `validate()` instead of `schema.parse()` directly**: We use `validate()` for consistency — every controller uses the same pattern. Although `validate()` never throws for `.catch()` schemas (since `safeParse` always succeeds), using `validate()` means: (1) if someone later adds a field without `.catch()`, the error handling is already wired up; (2) code review can grep for `validate(` to find all validation sites; (3) the pattern is visually consistent with non-pagination validation in the same files.

---

## Phase 0: Fix Schema Clamping Behavior

### Overview
The current `paginationSchema` and `limitOffsetSchema` use `.max(100).catch(20)` which causes values exceeding 100 to fall back to 20 instead of clamping to 100. This is a behavioral regression for controllers that currently use `Math.min(value, 100)`. Fix the schemas to properly clamp before applying `.catch()`.

### Implementation

#### 1. Update Pagination Schema
**File**: `packages/shared/src/validation/pagination-schema.ts`
**Changes**: Replace `.max(100).catch(20)` with `.catch(NaN)` + `.transform()` + outer `.catch()` to separate "unparseable" from "out of range":

```typescript
import { z } from 'zod';

export const paginationSchema = z.object({
  page: z.coerce.number().int().positive().catch(1),
  pageSize: z.coerce
    .number()
    .int()
    .positive()
    .transform((v) => Math.min(v, 100))
    .catch(20),
});

export const limitOffsetSchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .positive()
    .transform((v) => Math.min(v, 100))
    .catch(50),
  offset: z.coerce.number().int().min(0).catch(0),
});

export type PaginationInput = z.infer<typeof paginationSchema>;
export type LimitOffsetInput = z.infer<typeof limitOffsetSchema>;
```

**Behavior change**:
- `pageSize=150` → now clamps to 100 (was: fell back to 20). Matches existing `Math.min(..., 100)` behavior in controllers.
- `pageSize=abc` → still falls back to 20 (`.catch()` handles unparseable input)
- `limit` default `.catch(50)` — matches the most common intended default for limit-based endpoints

#### 2. Update Tests
**File**: `packages/shared/src/validation/pagination-schema.test.ts`
**Changes**: Update the "exceeding max" test case:

```typescript
it('clamps pageSize to max 100 for values exceeding max', () => {
  const result = paginationSchema.safeParse({ page: 1, pageSize: 200 });
  expect(result.success).toBe(true);
  if (result.success) {
    expect(result.data.page).toBe(1);
    expect(result.data.pageSize).toBe(100);  // was 20, now properly clamps
  }
});

it('falls back pageSize to default for non-numeric input', () => {
  const result = paginationSchema.safeParse({ page: 1, pageSize: 'abc' });
  expect(result.success).toBe(true);
  if (result.success) {
    expect(result.data.pageSize).toBe(20);  // still falls back for garbage
  }
});
```

Add limitOffsetSchema clamping test:
```typescript
it('clamps limit to 100 for values exceeding max', () => {
  const result = limitOffsetSchema.safeParse({ limit: 500 });
  expect(result.success).toBe(true);
  if (result.success) {
    expect(result.data.limit).toBe(100);  // was 20, now properly clamps
  }
});

it('falls back limit to 50 for non-numeric input', () => {
  const result = limitOffsetSchema.safeParse({ limit: 'abc' });
  expect(result.success).toBe(true);
  if (result.success) {
    expect(result.data.limit).toBe(50);  // default for garbage input
  }
});
```

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/shared test` passes with updated assertions
- [ ] `pnpm --filter @tinyops/api build` succeeds (no type changes)
- [ ] Existing `executions.controller.ts` behavior unchanged (it passes valid numbers)

#### Manual Verification
- [ ] `paginationSchema.parse({ pageSize: 150 })` → `{ page: 1, pageSize: 100 }`
- [ ] `paginationSchema.parse({ pageSize: 'abc' })` → `{ page: 1, pageSize: 20 }`
- [ ] `limitOffsetSchema.parse({ limit: 200 })` → `{ limit: 100, offset: 0 }`
- [ ] `limitOffsetSchema.parse({ limit: 'abc' })` → `{ limit: 50, offset: 0 }`

---

## Phase 1: Backend — Eliminate All Raw parseInt in Controllers

### Overview
Replace all 21 raw `parseInt` occurrences with `validate(paginationSchema, ...)` or `validate(limitOffsetSchema, ...)`. This is the core bug fix.

### Implementation

#### Implementation Note: Import Handling

**IMPORTANT (from audit)**: 6 of 7 controllers already import `validate` from `../../common/validate`. Do NOT add a duplicate import. Only add the schema imports (`paginationSchema`, `limitOffsetSchema`) to the existing `@tinyops/shared` import line. For `analytics.controller.ts` which does not import from `@tinyops/shared`, add a new import line.

#### 1. Rules Controller (6 occurrences — the primary bug)
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**:

Add schema imports to existing `@tinyops/shared` import (this file already imports `validate`):
```typescript
import { paginationSchema, limitOffsetSchema } from '@tinyops/shared';
// validate is already imported — do NOT duplicate
```

**`list()` (lines 82-83)** — replace:
```typescript
page ? parseInt(page, 10) : undefined,
pageSize ? parseInt(pageSize, 10) : undefined,
```
with:
```typescript
const { page: p, pageSize: ps } = validate(paginationSchema, { page: page ?? 1, pageSize: pageSize ?? 20 });
```
Then pass `p, ps` to `findByOrg()`.

**`getShadowLog()` (lines 121-122)** — replace:
```typescript
page: page ? parseInt(page, 10) : 1,
pageSize: pageSize ? parseInt(pageSize, 10) : 20,
```
with:
```typescript
...validate(paginationSchema, { page: page ?? 1, pageSize: pageSize ?? 20 }),
```

**`getDeliveries()` (lines 194-195)** — replace:
```typescript
limit: limit ? parseInt(limit, 10) : 50,
offset: offset ? parseInt(offset, 10) : 0,
```
with:
```typescript
...validate(limitOffsetSchema, { limit: limit ?? 50, offset: offset ?? 0 }),
```

**Note**: `findByOrg()` currently accepts `page?: number | undefined`. After this change it always receives a number (minimum 1). Verify the service handles `page: 1` the same as `page: undefined` — both should return the first page. If the service has special `undefined` logic, normalize it to treat `1` as the first page.

#### 2. Policies Controller (1 unprotected + 3 inconsistent)
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**:

Add `paginationSchema` to existing `@tinyops/shared` import (`validate` already imported):
```typescript
import { paginationSchema, /* ...existing imports */ } from '@tinyops/shared';
```

**`findAll()` (lines 96-97)** — replace:
```typescript
page: page ? (parseInt(page, 10) || 1) : undefined,
pageSize: pageSize ? Math.min(parseInt(pageSize, 10) || 20, 100) : undefined,
```
with:
```typescript
...validate(paginationSchema, { page: page ?? 1, pageSize: pageSize ?? 20 }),
```

**`getEvaluations()` (lines 168-172)** — replace:
```typescript
const clampedPageSize = Math.min(parseInt(pageSize ?? '20', 10) || 20, 100);
// ... and later:
page ? parseInt(page, 10) : 1,
```
with:
```typescript
const pagination = validate(paginationSchema, { page: page ?? 1, pageSize: pageSize ?? 20 });
```
Use `pagination.page` and `pagination.pageSize` in the service call.

#### 3. Team Controller (3 occurrences)
**File**: `apps/api/src/modules/team/team.controller.ts`
**Changes**:

Add `paginationSchema` to existing `@tinyops/shared` import (`validate` already imported):
```typescript
import { paginationSchema, /* ...existing imports */ } from '@tinyops/shared';
```

**`getActivity()` (line 212)** — replace:
```typescript
const ps = pageSize ? Math.min(parseInt(pageSize, 10) || 20, 100) : 20;
```
with:
```typescript
const { pageSize: ps } = validate(paginationSchema, { page: 1, pageSize: pageSize ?? 20 });
```

**`search()` (lines 254-255)** — replace:
```typescript
page: Math.max(1, parseInt(page ?? '1', 10) || 1),
pageSize: Math.min(parseInt(pageSize ?? '20', 10) || 20, 100),
```
with:
```typescript
...validate(paginationSchema, { page: page ?? 1, pageSize: pageSize ?? 20 }),
```

#### 4. Approvals Controller (2 occurrences)
**File**: `apps/api/src/modules/approvals/approvals.controller.ts`
**Changes**:

Add `paginationSchema` to existing `@tinyops/shared` import (`validate` already imported):
```typescript
import { paginationSchema, /* ...existing imports */ } from '@tinyops/shared';
```

**`list()` (lines 47-48)** — replace:
```typescript
const p = Math.max(1, parseInt(page ?? '1', 10) || 1);
const ps = Math.min(parseInt(pageSize ?? '20', 10) || 20, 100);
```
with:
```typescript
const { page: p, pageSize: ps } = validate(paginationSchema, { page: page ?? 1, pageSize: pageSize ?? 20 });
```

#### 5. Notifications Controller (2 occurrences)
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**:

Add `limitOffsetSchema` to existing `@tinyops/shared` import (`validate` already imported):
```typescript
import { limitOffsetSchema, /* ...existing imports */ } from '@tinyops/shared';
```

**`getNotifications()` (lines 149-150)** — replace:
```typescript
const parsedLimit = Math.min(Math.max(parseInt(limit ?? '20', 10) || 20, 1), 100);
const parsedOffset = Math.max(parseInt(offset ?? '0', 10) || 0, 0);
```
with:
```typescript
const { limit: parsedLimit, offset: parsedOffset } = validate(limitOffsetSchema, { limit: limit ?? 20, offset: offset ?? 0 });
```

#### 6. Analytics Controller (1 occurrence)
**File**: `apps/api/src/modules/analytics/analytics.controller.ts`
**Changes**:

**`getHeartbeat()` (line 65)** — replace:
```typescript
const limit = limitStr ? Math.min(parseInt(limitStr, 10) || 50, 100) : 50;
```
with:
```typescript
const { limit } = validate(limitOffsetSchema, { limit: limitStr ?? 50, offset: 0 });
```

#### 7. Policy Webhook Settings Controller (2 occurrences)
**File**: `apps/api/src/modules/policies/policy-webhook-settings.controller.ts`
**Changes**:

Add `limitOffsetSchema` to existing `@tinyops/shared` import (`validate` already imported):
```typescript
import { limitOffsetSchema, /* ...existing imports */ } from '@tinyops/shared';
```

**`getDeliveries()` (lines 87-88)** — replace:
```typescript
const limit = Math.min(parseInt(limitStr ?? '20', 10) || 20, 100);
const offset = parseInt(offsetStr ?? '0', 10) || 0;
```
with:
```typescript
const { limit, offset } = validate(limitOffsetSchema, { limit: limitStr ?? 20, offset: offsetStr ?? 0 });
```

#### 8. Auth Controller — Defense-in-Depth (1 occurrence)
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**:

**`checkPasswordRateLimit()` (line 242)** — replace:
```typescript
const count = countStr ? parseInt(countStr, 10) : 0;
```
with:
```typescript
const count = countStr ? (parseInt(countStr, 10) || 0) : 0;
```

This is a Redis-stored value (not user input) so a full Zod schema is overkill. The `|| 0` fallback ensures NaN from corrupted Redis data doesn't break rate limiting.

#### 9. Business Hours Service — Defense-in-Depth
**File**: `apps/api/src/modules/schedules/business-hours.service.ts`
**Changes**:

**`simulateAt()` (line 139)** — replace:
```typescript
const [h, m] = time.split(':').map(Number);
```
with:
```typescript
const [h, m] = time.split(':').map(Number);
if (Number.isNaN(h) || Number.isNaN(m)) return true;
```

This is defense-in-depth only — the Zod schema (`simulateBusinessHoursSchema`) validates HH:MM format upstream. The early return of `true` means "within business hours" which is the safe default (won't block deploys).

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests

**File**: `apps/api/src/modules/rules/rules.controller.spec.ts` (extend or create)
- `list()` with `page=abc` returns page 1 data (silent fallback)
- `list()` with `pageSize=-1` returns default 20 items
- `list()` with `page=0` returns page 1 data
- `getShadowLog()` with `page=NaN` returns first page
- `getDeliveries()` with `limit=abc` returns default 50 items
- `getDeliveries()` with `offset=-10` returns offset 0

**File**: `apps/api/src/modules/policies/policies.controller.spec.ts` (extend)
- `getEvaluations()` with `page=abc` returns page 1
- `findAll()` with `pageSize=99999` returns max 100 items (capped by schema)

**File**: `apps/api/src/modules/team/team.controller.spec.ts` (extend)
- `search()` with invalid page/pageSize returns defaults
- `getActivity()` with `pageSize=abc` returns default 20

#### Integration Tests
- Hit `GET /api/rules?page=abc&pageSize=xyz` → verify 200 response with first page of data
- Hit `GET /api/rules/:id/deliveries?limit=abc&offset=-1` → verify 200 with defaults

### Success Criteria

#### Automated Verification
- [ ] `grep -r "parseInt" apps/api/src/modules/ --include="*.ts" | grep -v "|| " | grep -v "validate" | grep -v ".spec." | grep -v ".test."` returns ONLY `auth.controller.ts` (which now has `|| 0`)
- [ ] `pnpm --filter @tinyops/api build` succeeds
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] All new tests pass with NaN/invalid inputs returning safe defaults

#### Manual Verification
- [ ] `curl /api/rules?page=abc` returns 200 with page 1 data
- [ ] `curl /api/rules?pageSize=99999` returns max 100 items
- [ ] `curl /api/rules/ID/deliveries?limit=-1&offset=abc` returns 200 with defaults

---

## Phase 2: Frontend — Shared Pagination Component

### Overview
Create a reusable `<Pagination>` component with motion feedback, accessibility, and direction-aware animations. Replace ad-hoc pagination UI in notifications and approvals.

### Implementation

#### 1. Create Pagination Component
**File**: `apps/web/src/components/ui/pagination.tsx`
**Changes**: New file

```typescript
'use client';

import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { timing } from './motion';

interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void; // Should be wrapped in useCallback at call site for performance
  className?: string;
}

export function Pagination({ page, pageSize, total, onPageChange, className }: PaginationProps) {
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  const totalPages = Math.ceil(total / pageSize);
  const hasPrev = page > 1;
  const hasNext = page < totalPages;
  const [announcement, setAnnouncement] = useState('');
  const prefersReducedMotion = useReducedMotion();

  // Reset to last valid page if total shrinks (e.g., items deleted while on page 3 of 3)
  useEffect(() => {
    if (totalPages > 0 && page > totalPages) {
      onPageChange(totalPages);
    }
  }, [total, totalPages, page, onPageChange]);

  useEffect(() => {
    setAnnouncement(`Showing ${start} to ${end} of ${total} items, page ${page} of ${totalPages}`);
  }, [page, start, end, total, totalPages]);

  if (total <= 0 || pageSize <= 0 || total <= pageSize) return null;

  const buttonClass = cn(
    'relative flex h-7 w-7 items-center justify-center rounded-lg',
    'text-content-secondary transition-colors',
    'hover:bg-surface-tertiary',
    'disabled:opacity-40 disabled:pointer-events-none',
    'focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:outline-none',
    // Invisible 44px touch target for mobile (Apple HIG minimum)
    'before:absolute before:inset-[-8px] before:content-[""]',
  );

  return (
    <div className={cn('flex items-center justify-between', className)}>
      <span className="text-2xs text-content-tertiary font-mono tabular-nums">
        {start}&ndash;{end} of {total}
      </span>
      <div className="flex items-center gap-1">
        <motion.button
          whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
          transition={timing.micro}
          disabled={!hasPrev}
          onClick={() => onPageChange(page - 1)}
          className={buttonClass}
          aria-label="Previous page"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </motion.button>
        <motion.button
          whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
          transition={timing.micro}
          disabled={!hasNext}
          onClick={() => onPageChange(page + 1)}
          className={buttonClass}
          aria-label="Next page"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </motion.button>
      </div>
      <span className="sr-only" aria-live="polite" aria-atomic="true">{announcement}</span>
    </div>
  );
}
```

**Keyboard shortcuts** — Add `[`/`]` for page navigation (Linear pattern for dev tools):
```typescript
// Inside the Pagination component, after the useEffect hooks:
useEffect(() => {
  const handler = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === '[' && hasPrev) onPageChange(page - 1);
    if (e.key === ']' && hasNext) onPageChange(page + 1);
  };
  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}, [page, hasPrev, hasNext, onPageChange]);
```

#### 2. Create Page Transition Wrapper for Direction-Aware Animations
**File**: `apps/web/src/components/ui/paginated-content.tsx`
**Changes**: New file

Uses asymmetric timing (enter: 250ms decelerate, exit: 200ms accelerate) matching the existing motion system conventions. X-offset of 16px provides perceptible directional cue without being distracting.

```typescript
'use client';

import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useEffect, useRef, type ReactNode } from 'react';
import { timing } from './motion';

interface PaginatedContentProps {
  page: number;
  children: ReactNode;
  className?: string;
}

export function PaginatedContent({ page, children, className }: PaginatedContentProps) {
  const prevPage = useRef(page);
  const direction = useRef(1);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    if (page !== prevPage.current) {
      direction.current = page > prevPage.current ? 1 : -1;
      prevPage.current = page;
    }
  }, [page]);

  if (prefersReducedMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={page}
        initial={{ opacity: 0, x: direction.current * 16 }}
        animate={{ opacity: 1, x: 0, transition: timing.standard }}
        exit={{ opacity: 0, x: direction.current * -16, transition: timing.exit }}
        className={className}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}
```

#### 3. Adopt in Notifications Page
**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Changes**: Replace inline Previous/Next buttons with `<Pagination>` component. Wrap list content with `<PaginatedContent>`.

**IMPORTANT**: The current notifications page uses 0-indexed page state (`useState(0)`, offset = `page * 20`). The `<Pagination>` component and backend schema use 1-indexed (`page >= 1`). Refactor the page state:

```typescript
// Before: 0-indexed
const [page, setPage] = useState(0);
// offset: page * 20

// After: 1-indexed (matches backend schema)
const [currentPage, setCurrentPage] = useState(1);
// offset: (currentPage - 1) * pageSize
```

Replace the existing pagination button block (~lines 449-472) with:
```typescript
import { Pagination } from '@/components/ui/pagination';
import { PaginatedContent } from '@/components/ui/paginated-content';

// In the JSX, replace the manual prev/next buttons:
<Pagination
  page={currentPage}
  pageSize={pageSize}
  total={total}
  onPageChange={setCurrentPage}
  className="mt-4"
/>
```

Wrap the notification list items with:
```typescript
<PaginatedContent page={currentPage}>
  {/* existing notification items */}
</PaginatedContent>
```

**Data-fetching note**: If notifications pagination uses server-side fetching (API call per page), the `PaginatedContent` animation should only trigger AFTER new data arrives. Wrap with a loading check:
```typescript
<PaginatedContent page={isLoading ? prevPage : currentPage}>
  {isLoading ? <SkeletonList /> : /* notification items */}
</PaginatedContent>
```
This prevents the jarring pattern of exit-animation → empty gap → enter-animation when waiting for data.

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
**File**: `apps/web/src/components/ui/pagination.test.tsx`
- Renders range label "1-20 of 100"
- Disables Previous on page 1
- Disables Next on last page
- Calls `onPageChange(2)` when Next clicked on page 1
- Returns null when `total <= pageSize`
- Returns null when `total <= 0` or `pageSize <= 0`
- Resets to last valid page when `total` shrinks below current page
- Updates aria-live announcement on page change
- Respects `prefers-reduced-motion`
- Keyboard `]` triggers next page, `[` triggers previous
- Keyboard shortcuts ignored when focus is in input/textarea/select

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] Component tests pass
- [ ] TypeScript compilation clean

#### Manual Verification
- [ ] Notifications page shows "1-20 of N" with chevron buttons
- [ ] Previous disabled on first page, Next disabled on last page
- [ ] Clicking Next shows direction-aware slide animation (250ms enter, 200ms exit, 16px offset)
- [ ] Screen reader announces "Showing X to Y of Z items, page N of M" on page change
- [ ] `prefers-reduced-motion` disables animations gracefully (instant swap)
- [ ] `[` and `]` keys navigate pages (ignored when typing in inputs)
- [ ] Touch targets are at least 44px effective area on mobile (invisible padding)
- [ ] Range label text is selectable/copyable (no `select-none`)
- [ ] If items are deleted reducing total pages, component auto-resets to last valid page
- [ ] Load more pattern in approvals/audit-log remains unchanged (not all pages need traditional pagination)
- [ ] When server pagination is loading, content stays visible until new data arrives (no empty flash)

---

## Phase 3: Frontend — Multi-Field Error Display & Duration Display

### Overview
Fix `formatError` to show all validation fields (not just the first), and add an inline duration display to the business hours editor.

### Implementation

#### 1. Fix formatError Multi-Field Display
**File**: `apps/web/src/lib/format-error.ts`
**Changes**:

Replace the `VALIDATION_FAILED` handler (lines 6-14):
```typescript
VALIDATION_FAILED: (e) => {
  const fields = e.details?.fields;
  if (fields && typeof fields === 'object') {
    const firstField = Object.values(fields)[0];
    if (typeof firstField === 'string') {
      return { message: firstField };
    }
  }
  return { message: e.message };
},
```

With:
```typescript
VALIDATION_FAILED: (e) => {
  const fields = e.details?.fields;
  if (fields && typeof fields === 'object') {
    const entries = Object.entries(fields).filter(([, v]) => typeof v === 'string');
    if (entries.length > 0) {
      const humanize = (key: string) => key.replace(/([A-Z])/g, ' $1').toLowerCase().trim();
      const format = ([key, msg]: [string, unknown]) =>
        key === '_root' ? String(msg) : `${humanize(key)}: ${msg}`;

      const primary = format(entries[0]);
      if (entries.length === 1) return { message: primary };
      const overflow = entries.length - 1;
      return {
        message: primary,
        description: overflow === 1
          ? format(entries[1])
          : `${format(entries[1])} (+${overflow - 1} more)`,
      };
    }
  }
  return { message: e.message };
},
```

**Design decisions**:
- **Humanizes field names**: `pageSize` → `page size`, `currentPassword` → `current password`
- **Uses `description` field for overflow**: Primary error in bold message, rest in muted description. The `FormattedError` interface already supports this and toasts render it as secondary text.
- **Caps visible errors at 2**: Shows first error as primary, second in description, then `+N more` for the rest. Prevents unreadable walls of text.
- **`_root` errors (schema-level)**: Displayed without field prefix since they are general messages like "At least one credential required."

#### 2. Business Hours Duration Display
**File**: `apps/web/src/components/schedules/business-hours-editor.tsx`
**Changes**:

Replace the existing "Very short window" logic (lines 229-238):
```typescript
{d.start !== d.end && (() => {
  const [sh, sm] = d.start.split(':').map(Number);
  const [eh, em] = d.end.split(':').map(Number);
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  const duration = d.start < d.end ? endMin - startMin : (1440 - startMin) + endMin;
  return duration > 0 && duration < 30;
})() && (
  <span className="text-2xs text-warning">Very short window</span>
)}
```

With an expanded version that shows duration only when it adds non-obvious information:
```typescript
{d.start !== d.end && (() => {
  const [sh, sm] = d.start.split(':').map(Number);
  const [eh, em] = d.end.split(':').map(Number);
  if (Number.isNaN(sh) || Number.isNaN(sm) || Number.isNaN(eh) || Number.isNaN(em)) return null;
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  const isOvernight = startMin >= endMin;
  const duration = isOvernight ? (1440 - startMin) + endMin : endMin - startMin;
  if (duration <= 0) return null;
  const hours = Math.floor(duration / 60);
  const mins = duration % 60;
  const label = hours > 0
    ? `${hours}h${mins > 0 ? ` ${mins}m` : ''}`
    : `${mins}m`;
  // Only show duration when mental math is non-trivial:
  // - Short windows (<2h): user should know their window is small
  // - Overnight windows: crossing midnight makes mental math hard
  // - Hide for standard 8+ hour daytime windows (e.g., 09:00-17:00 is obviously 8h)
  if (duration < 120 || isOvernight) {
    const isWarning = duration < 30;
    return (
      <span
        id={`duration-${day}`}
        className={cn('text-2xs font-mono', isWarning ? 'text-warning' : 'text-content-tertiary')}
        role="status"
      >
        {label} window
      </span>
    );
  }
  return null;
})()}
```

**Design decisions**:
- Shows duration only for **overnight** schedules (where mental math is hard) and **short windows** (<2h, where the user should be aware of the constraint)
- Hides for standard 8+ hour daytime windows where duration is trivially obvious
- Uses "window" suffix consistently (removes ambiguity about what the number means)
- Warning color only for <30 min (truly problematic windows)
- Includes `id={duration-${day}}` and `role="status"` for accessibility (see time input `aria-describedby` below)

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
**File**: `apps/web/src/lib/format-error.test.ts` (extend or create)
- VALIDATION_FAILED with 1 field → `{ message: "field message" }`
- VALIDATION_FAILED with 2 fields → `{ message: "first message", description: "second field: second message" }`
- VALIDATION_FAILED with 5 fields → `{ message: "first message", description: "second field: second message (+3 more)" }`
- VALIDATION_FAILED with `_root` field → `_root` message shown as primary without field prefix
- VALIDATION_FAILED with empty fields object → falls back to `e.message`
- Field names are humanized: `pageSize` → `page size`, `currentPassword` → `current password`

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] format-error tests pass
- [ ] TypeScript compilation clean

#### Manual Verification
- [ ] Trigger a single-field validation error → see that field's humanized message
- [ ] Trigger a multi-field validation error → see primary message + description with overflow count
- [ ] Field names display as "page size" not "pageSize" in error messages
- [ ] Business hours editor does NOT show duration for standard 09:00-17:00 (obvious)
- [ ] Business hours editor shows "8h window" next to 22:00-06:00 (overnight — non-trivial math)
- [ ] Business hours editor shows "15m window" in warning color for very short windows
- [ ] No duration shown when start === end (handled by existing "Start and end are the same" warning)
- [ ] No duration shown for standard 8+ hour daytime windows (e.g., 09:00-17:00)
- [ ] Duration IS shown for overnight (e.g., 22:00-06:00 shows "8h window")
- [ ] Duration IS shown for short windows (<2h, e.g., 14:00-15:30 shows "1h 30m window")
- [ ] Screen reader announces duration when end-time input changes (via `aria-describedby`)

**Additionally**, update the end-time `<input type="time">` to link to the duration display for accessibility:
```typescript
<input
  type="time"
  value={d.end}
  onChange={(e) => updateDay(day, 'end', e.target.value)}
  className={cn(inputClass, 'w-28')}
  aria-label={`${DAY_LABELS[day]} end time`}
  aria-describedby={`duration-${day}`}
/>
```

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Test Type | Coverage |
|-------|-----------|----------|
| Phase 0 | Unit | Schema clamping behavior (>100 → 100, garbage → default) |
| Phase 1 | Unit + Integration | All 9 controllers with NaN/invalid pagination inputs |
| Phase 2 | Component | Pagination component render, interaction, accessibility |
| Phase 3 | Unit | formatError multi-field aggregation, duration calculation |

## Performance Considerations

- **No performance impact** — `validate()` with Zod `.catch()` is negligible overhead vs raw `parseInt`
- **Pagination component uses `key={page}` in AnimatePresence** — ensures clean unmount/mount rather than re-render, which is more predictable for lists
- **`useReducedMotion` check** prevents animation calculations for users who prefer reduced motion
- **Duration calculation** in business hours is O(1) arithmetic, no concern

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loop updates in this plan |
| QR-002: All queries must have limits | Yes | `paginationSchema` enforces max 100 via `.max(100)` on pageSize/limit |
| QR-003: No raw parseInt | **Yes — PRIMARY** | All 21 occurrences migrated to Zod validation or given `\|\| fallback` |
| QR-004: JSONB typed access | No | No JSONB changes |
| QR-005: Rate limiting fail closed | No | Auth controller rate limit counter gets `\|\| 0` fallback (safe) |
| QR-006: Dedup respects TTL | No | No dedup changes |
| QR-007: Token format validation | No | No token changes |
| QR-008: Public endpoint rate limits | No | No public endpoint changes |
| QR-009: Fire-and-forget error logging | No | No async fire-and-forget |
| QR-010: Loops must have timeouts | No | No polling loops |
| QR-011: DB commit before side-effects | No | No DB+side-effect flows |
| QR-012: No hardcoded enum strings | No | No enum comparisons |
| QR-013: Centralized config | No | No env var access |
| QR-014: Distinct states | No | No status fields changed |
| QR-015: Bulk-load before loop | No | No loop-based lookups |

## Audit Results

**Audited**: 2026-05-05 | **Verdict**: PASS — plan safely fixes #302 without introducing new bugs.

| Category | Result | Notes |
|----------|--------|-------|
| Fixes issue #302 | PASS | All 7 unprotected `parseInt` correctly identified. Replacements prevent NaN propagation. |
| No new bugs | PASS | All service signatures compatible (verified: `findByOrg(page=1)`, `findAll({page?})`, etc.). `pageSize=150` → 100 is intentional alignment with existing `Math.min` behavior. |
| Quality rules | PASS | QR-003 fully satisfied. QR-002 maintained (max 100). No other violations. |
| Audit baseline | PASS | No conflicts with tracked issues. Partial overlap with #293 (pagination bounds resolved). |
| Schema safety | PASS | `.transform()` only runs on validated values. `.catch()` wraps entire chain correctly. |
| Frontend safety | PASS | No XSS (only numeric values rendered). No memory leaks (cleanup present). |

**Service signature verification** (all confirmed safe):
- `RulesService.findByOrg(orgId, page=1, pageSize=20)` — default params, passing `1` ≡ passing `undefined`
- `PoliciesService.findAll({ page?, pageSize? })` — uses `?? 1` / `?? 20` internally
- `PoliciesService.getEvaluations(policyId, orgId, page=1, pageSize=20)` — default params
- `TeamService.searchAuditLog({ page: number, pageSize: number })` — already requires numbers
- `ApprovalsService.listByOrg(orgId, status?, page=1, pageSize=20)` — default params
- `NotificationsService.getNotifications(userId, orgId, { limit?, offset? })` — uses `?? 20` / `?? 0`
- `WebhookDeliveriesService.findByRuleId(ruleId, { limit?, offset? })` — uses `?? 50` / `?? 0` (plan correctly passes `limit ?? 50`)

## Migration Notes

- **No database migration needed** — this is purely application-layer validation
- **No breaking API changes** — silent defaults mean the same responses for valid inputs, better responses for invalid inputs
- **Backward compatibility** — controllers that previously returned `undefined` for page (triggering service defaults) now always pass a number. All services verified: passing `1` produces identical behavior to passing `undefined` (default params or `??` coalescing).

## Post-Merge Actions

- **Update #293**: After merging, update issue #293 ("Rules controller missing role guards and pagination bounds") to note that pagination bounds are now resolved. Only role guards remain.
- **Update audit baseline**: Move #302 from "Tracked Issues" to "Resolved" in `docs/context/audit-baseline.md` with the merge commit hash.

## References

- Original ticket: GitHub Issue #302
- Parent plan: `docs/projects/input-validation-standardization/implementation-plan.md`
- Quality rules: `docs/context/quality-rules.md` (QR-003)
- Review findings: `.context/reviews/issue-302-business-review.md`, `.context/reviews/issue-302-ux-review.md`, `.context/reviews/issue-302-consumer-review.md`
- Audit report: `.context/reviews/issue-302-plan-audit.md`, `.context/reviews/issue-302-service-signatures-audit.md`
- Reference implementation: `apps/api/src/modules/executions/executions.controller.ts:14-32`
- Shared schemas: `packages/shared/src/validation/pagination-schema.ts`
- Existing tests: `packages/shared/src/validation/pagination-schema.test.ts`
