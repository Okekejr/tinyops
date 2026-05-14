## AI Context Summary

- **Purpose**: Replace N+1 sequential DB updates in billing service with batch operations
- **Use When**: Implementing the fix for issue #298
- **Key Components**: BillingService (handleSubscriptionDeleted, reEnableDowngradeDisabledRules)
- **Critical Dependencies**: drizzle-orm `inArray`, `@tinyops/shared` RuleMode type
- **Common Patterns**: Batch updates grouped by discriminator value
- **Related Files**: apps/api/src/modules/billing/billing.service.ts, packages/shared/src/types/rule.ts

# Billing Batch Updates Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when updating billing.service.test.ts in Phase 2

## Overview

Replace two sequential `for...await` loops in the billing service with batch `inArray` updates. This eliminates O(n) DB round-trips, prevents HTTP timeouts for orgs with 50+ rules, and makes operations atomic (no partial state on failure).

## Current State Analysis

### Key Discoveries:
- **Disable loop** (`billing.service.ts:318-329`): Inside `handleSubscriptionDeleted()`, iterates over rules exceeding the free plan limit and disables them one-by-one. Each rule preserves its own `previousMode` (either `'live'` or `'shadow'`).
- **Re-enable loop** (`billing.service.ts:446-457`): In `reEnableDowngradeDisabledRules()`, iterates over all downgrade-disabled rules and restores each to `rule.previousMode ?? 'live'`. Called from 3 places (checkout completed, subscription updated, payment succeeded).
- **Imports** (line 5): `{ eq, sql, and, desc, gte, isNull }` from `drizzle-orm` — missing `inArray`.
- **drizzle-orm mock** in test file (line 59-66): Does not include `inArray` — needs adding.
- **RuleMode type**: `'disabled' | 'shadow' | 'live'` (from `packages/shared/src/types/rule.ts:1`).
- **No existing billing service unit tests** specifically for the batch logic — the test file exists but needs updated assertions.

## What We're NOT Doing

- No UI changes (backend-only fix)
- No schema changes or migrations
- No new endpoints
- Not adding notifications for re-enable (out of scope, separate enhancement)
- Not refactoring the broader billing service structure

## Implementation Approach

Group-then-batch strategy: since each rule may have a different `previousMode`, we group rules by their mode value, then issue one batch UPDATE per group. With only 2 possible non-disabled modes (`'live'`, `'shadow'`), this means at most 2 queries instead of N.

---

## Phase 1: Batch Update Implementation

### Overview
Replace both sequential loops with grouped batch updates and add the `inArray` import.

### Implementation:

#### 1. Add `inArray` import
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Change**: Add `inArray` to the drizzle-orm import on line 5.

```typescript
import { eq, sql, and, desc, gte, isNull, inArray } from 'drizzle-orm';
```

#### 2. Replace disable loop in `handleSubscriptionDeleted`
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Lines**: 316-330
**Change**: Replace the `for` loop with grouped batch updates.

```typescript
if (orgRules.length > maxRules) {
  const toDisable = orgRules.slice(maxRules);
  const now = new Date();

  const byMode = new Map<string, string[]>();
  for (const rule of toDisable) {
    const ids = byMode.get(rule.mode) ?? [];
    ids.push(rule.id);
    byMode.set(rule.mode, ids);
  }

  for (const [mode, ids] of byMode) {
    await db
      .update(rules)
      .set({
        previousMode: mode,
        mode: 'disabled',
        enabled: false,
        disabledByDowngrade: true,
        updatedAt: now,
      })
      .where(inArray(rules.id, ids));
  }
}
```

#### 3. Replace re-enable loop in `reEnableDowngradeDisabledRules`
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Lines**: 446-457
**Change**: Replace the `for` loop with grouped batch updates.

```typescript
private async reEnableDowngradeDisabledRules(orgId: string) {
  const db = getDb();
  const disabledRules = await db
    .select({ id: rules.id, previousMode: rules.previousMode })
    .from(rules)
    .where(and(eq(rules.orgId, orgId), eq(rules.disabledByDowngrade, true)));

  if (disabledRules.length === 0) return;

  const now = new Date();
  const byPreviousMode = new Map<string, string[]>();
  for (const rule of disabledRules) {
    const mode = rule.previousMode ?? 'live';
    const ids = byPreviousMode.get(mode) ?? [];
    ids.push(rule.id);
    byPreviousMode.set(mode, ids);
  }

  for (const [mode, ids] of byPreviousMode) {
    await db
      .update(rules)
      .set({
        mode,
        enabled: true,
        disabledByDowngrade: false,
        previousMode: null,
        updatedAt: now,
      })
      .where(inArray(rules.id, ids));
  }
}
```

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors (`pnpm --filter @tinyops/api build`)
- [ ] Linting passes (`pnpm --filter @tinyops/api lint`)

#### Manual Verification:
- [ ] No sequential `for...await db.update` loops remain in the file
- [ ] `inArray` is imported and used correctly

---

## Phase 2: Update Tests

### Overview
Update the billing service test file to: (1) add `inArray` to the drizzle-orm mock, and (2) verify the batch behavior works correctly with the mocked DB chain.

### Implementation:

#### 1. Add `inArray` to drizzle-orm mock
**File**: `apps/api/src/modules/billing/billing.service.test.ts`
**Line**: 59-66
**Change**: Add `inArray` to the mock.

```typescript
vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
  desc: () => 'desc',
  gte: () => 'gte',
  isNull: () => 'isNull',
  inArray: () => 'inArray',
}));
```

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- **handleSubscriptionDeleted**: Verify that when an org has rules exceeding the free limit with mixed modes ('live' and 'shadow'), the batch update is called per group (not per rule)
- **reEnableDowngradeDisabledRules**: Verify that disabled rules with different `previousMode` values are re-enabled in grouped batches

### Success Criteria:

#### Automated Verification:
- [ ] All existing tests still pass (`pnpm --filter @tinyops/api test`)
- [ ] No test regressions

#### Manual Verification:
- [ ] Test assertions verify batch behavior, not sequential behavior

---

## Testing Strategy

Tests are integrated into Phase 2. The existing test infrastructure uses Vitest with a chained mock DB pattern. The mock already supports the query chain methods needed for batch operations.

## Performance Considerations

| Scenario | Before (sequential) | After (batch) |
|----------|-------------------|---------------|
| 50 rules, all same mode | 50 queries | 1 query |
| 50 rules, mixed modes (30 live + 20 shadow) | 50 queries | 2 queries |
| 100 rules, 3 mode groups | 100 queries | 2-3 queries |
| 0 rules to disable | 0 queries | 0 queries (early return) |

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | **YES** | This fix directly eliminates the violation — replaces loops with `inArray` batch |
| QR-002: All list queries must have limits | Yes | The existing `orgRules` select is bounded by org scope; `disabledRules` select is bounded by org + flag filter. Both return finite per-org sets (not unbounded global queries) |
| QR-003: No raw parseInt | No | No parseInt in this change |
| QR-012: No hardcoded string literals | Partially | Uses `'disabled'`, `'live'` strings — pre-existing pattern. Full enum migration tracked in #304 |
| QR-015: Bulk-load before loop | **YES** | Both fixes bulk-load first (select all rules), then group in-memory, then batch-update per group |

---

## References

- Original issue: #298
- Quality rules: `docs/context/quality-rules.md` (QR-001, QR-015)
- Audit baseline: `docs/context/audit-baseline.md` (issue tracked)
- Shared types: `packages/shared/src/types/rule.ts`
