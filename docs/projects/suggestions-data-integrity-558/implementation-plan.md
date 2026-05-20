## AI Context Summary

- **Purpose**: Fix 4 data integrity bugs in the suggestions module (broken dedup, discarded customization, budget TOCTOU, quota race) plus required UX additions for trust and visibility
- **Use When**: Implementing issue #558 — suggestions module data integrity and UX hardening
- **Key Components**: `collaborative.analyzer.ts`, `ai-budget.service.ts`, `suggestions.service.ts`, `suggestions.controller.ts`, `customize-rule-sheet.tsx`, suggestions page
- **Critical Dependencies**: Redis (ioredis), Drizzle ORM (PostgreSQL), `@tinyops/shared` types, billing status context
- **Common Patterns**: Lua atomic scripts (`throttle-incr-script.ts`), advisory locks, Zod body validation, pessimistic accept flow
- **Related Files**: `docs/context/quality-rules.md`, `docs/projects/align-suggestion-accept-types-509/`

# Suggestions Data Integrity & UX Hardening (Issue #558)

## Skills To Be Used

- **manage-tests**: Use in Phases 1-5 for unit tests on service methods, Lua scripts, and API endpoints

## Overview

The suggestions module has 4 data integrity bugs that silently erode user trust: broken deduplication causes zombie suggestions, customized names are discarded, budget counters can get permanently stuck, and quota checks allow concurrent over-allocation. This plan fixes all 4 bugs AND adds the UX additions identified by business/UX/consumer reviews — budget visibility, success confirmation patterns, and race prevention guards.

## Current State Analysis

### Key Discoveries:

- **Dedup bug** (`collaborative.analyzer.ts:57-69`): `getExistingRuleTemplates()` normalizes rule *names* (e.g., "Alert on stale PRs" → `alert-on-stale-prs`) and checks against `rule.ruleTemplate` from bootstrap data (e.g., `stale-pr-alert`). These never match. The `deduplicationKey` stored on suggestions (e.g., `collaborative:stale-pr-alert`) is correct but never consulted.
- **Customization bug** (`customize-rule-sheet.tsx:45`): `handleSubmit` calls `apiClient.acceptSuggestion(suggestion.id)` — no body. The `name` state (line 21) is collected but never sent. Backend `accept()` always uses `ruleConfig.name` (line 182).
- **Budget TOCTOU** (`ai-budget.service.ts:40-46`): Non-atomic `exists` → `incr` → conditional `expire`. If two concurrent requests both see `exists=0`, both INCR, but the second may skip EXPIRE setting, leaving the key with no TTL permanently.
- **Quota race** (`suggestions.service.ts:166-174`): `SELECT count(*)` inside transaction has no row lock. Two concurrent accepts both read same count, both pass check, both create rules — exceeding plan limit.
- **No budget endpoint exists** — `getRemaining()` (line 52-66) is internal-only, never exposed via HTTP.
- **`SuggestionAcceptResponse`** is already typed as `{ ruleId: string }` in `@tinyops/shared` (issue #509 aligned this).
- **Existing Lua pattern** (`common/redis/throttle-incr-script.ts`): `INCR` + conditional `EXPIRE` on `count == 1`. Same pattern needed here but must handle key pre-existing with no TTL.
- **Rules table** has no `sourceTemplateId` column — dedup currently relies only on in-memory name normalization.
- **`tx.execute()` return type** (`executor.service.ts:360-368`): Returns `QueryResult` object — rows accessed via `(result as unknown as { rows: T[] }).rows`, not direct destructuring.
- **NestJS route ordering**: Static routes (`@Get('count')`, `@Get('dismissed')`) must appear before parameterized `@Get(':id')` in the controller class. New routes follow this pattern.
- **`FOR UPDATE` cannot be used with aggregate functions** in PostgreSQL. The codebase pattern (`executor.service.ts`) selects actual rows with FOR UPDATE, then counts in app code.

## What We're NOT Doing

- Adding "undo accept" (rule deletion) — out of scope, would require full rule lifecycle changes
- Changing the collaborative analyzer's overall scoring/ranking logic
- Redesigning the suggestion card layout or animations (existing patterns are well-crafted)
- Adding a "Recently accepted" history section (polish item for future)
- Fixing the `daysUntilMonthEnd()` TTL imprecision (pre-existing, separate issue)

## Implementation Approach

**Priority order** (all shipped in one PR):
1. Bug #2 (discarded customization) — highest trust damage, simplest fix
2. Bug #1 (broken dedup) — most visible, requires schema change
3. Bug #3 (budget TOCTOU) — time bomb, paired with budget visibility
4. Bug #4 (quota race) — lowest probability, requires locking + UI guard

Phases are ordered for minimal dependencies: schema first, then backend fixes, then API surface changes, then frontend.

---

## Phase 1: Schema Migration — Add `sourceTemplateId` to Rules

### Overview
Add a nullable `source_template_id` column to the `rules` table so accepted collaborative suggestions can track which template they originated from. This enables proper dedup by template identity rather than name normalization.

### Implementation:

#### 1. Add column to Drizzle schema
**File**: `packages/db/src/schema/rules.ts`
**Changes**: Add `sourceTemplateId` column after `source` (line 49)

```typescript
sourceTemplateId: varchar('source_template_id', { length: 255 }),
```

Add index for dedup lookups:
```typescript
index('idx_rules_org_source_template').on(table.orgId, table.sourceTemplateId).where(sql`source_template_id IS NOT NULL`),
```

#### 2. Generate and apply migration
```bash
pnpm --filter @tinyops/db drizzle-kit generate
# Then apply:
DATABASE_URL=<from apps/api/.env.local> pnpm --filter @tinyops/db db:migrate
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Schema compiles without error after adding column
- Index is defined correctly

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/db build` passes
- [ ] Migration SQL file generated cleanly
- [ ] Migration applies without error

#### Manual Verification:
- [ ] Column exists in DB: `SELECT source_template_id FROM rules LIMIT 1`

---

## Phase 2: Fix Bug #2 — Wire Customized Name Through Accept

### Overview
Pass the user-edited name from `CustomizeRuleSheet` through the API to the backend, so accepted rules use the customized name instead of the template default.

### Implementation:

#### 1. Add accept body schema to controller
**File**: `apps/api/src/modules/suggestions/suggestions.controller.ts`
**Changes**: Add Zod schema and accept body parameter

```typescript
const acceptBodySchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
});
```

Update `accept` method signature (at line 118-135):
```typescript
@Post(':id/accept')
@HttpCode(HttpStatus.OK)
async accept(
  @Req() req: AuthenticatedRequest,
  @Param('id') id: string,
  @Body() body: Record<string, unknown>,
) {
  const parsed = parseOrThrow(acceptBodySchema, body);
  const result = await this.suggestionsService.accept(
    req.user.orgId,
    id,
    req.user.userId,
    { name: parsed.name },
  );

  if ('error' in result) {
    throw new AppException({
      code: result.code === 402 ? 'PLAN_LIMIT_EXCEEDED' : 'ACCEPT_FAILED',
      message: result.error,
      status: result.code,
    });
  }

  return result;
}
```

Note: NestJS parses empty POST bodies as `{}`. The Zod schema with `.optional()` handles `{}` correctly — `name` resolves to `undefined`.

#### 2. Accept override parameter in service
**File**: `apps/api/src/modules/suggestions/suggestions.service.ts`
**Changes**: Add `overrides` parameter to `accept()` method

```typescript
async accept(
  orgId: string,
  id: string,
  userId: string,
  overrides?: { name?: string },
): Promise<SuggestionAcceptResponse | { error: string; code: number }> {
  // ... existing logic ...
  // Line 182: Use override name if provided
  name: overrides?.name || ruleConfig.name,
```

Update return at line 207:
```typescript
return { ruleId: createdRule.id, ruleName: overrides?.name || ruleConfig.name };
```

#### 3. Update `SuggestionAcceptResponse` shared type
**File**: `packages/shared/src/types/suggestions.ts`
**Changes**: Add `ruleName` as optional to avoid breaking existing test mocks

```typescript
export interface SuggestionAcceptResponse {
  ruleId: string;
  ruleName?: string;
}
```

The backend always returns `ruleName`, but making it optional in the type prevents compile errors in existing test code constructing this interface. Frontend accesses it with fallback: `result.ruleName ?? 'Rule'`.

#### 4. Update API client to pass body
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Accept optional body in `acceptSuggestion`

```typescript
acceptSuggestion: (id: string, body?: { name?: string }) =>
  request<SuggestionAcceptResponse>(`/api/suggestions/${id}/accept`, {
    method: 'POST',
    ...(body && { body: JSON.stringify(body) }),
  }),
```

Note: No explicit `headers` needed — `request()` already sets `Content-Type: application/json` by default (line 76 of api-client.ts).

#### 5. Pass name from CustomizeRuleSheet and update callback
**File**: `apps/web/src/components/suggestions/customize-rule-sheet.tsx`
**Changes**:

Update Props interface (line 16):
```typescript
interface Props {
  suggestion: AISuggestion;
  open: boolean;
  onClose: () => void;
  onAccepted: (result: { ruleId: string; ruleName: string; alreadyAccepted?: boolean }) => void;
}
```

Update `handleSubmit` (line 44-49):
```typescript
const trimmedName = name.trim();
const result = await apiClient.acceptSuggestion(suggestion.id, {
  name: trimmedName !== config.name ? trimmedName : undefined,
});
if ('ruleId' in result) {
  onAccepted({
    ruleId: result.ruleId,
    ruleName: result.ruleName ?? trimmedName,
    alreadyAccepted: result.alreadyAccepted,
  });
  onClose();
}
```

#### 6. Update handleCustomizeAccepted in page
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Update callback signature and toast to show rule name

```typescript
const handleCustomizeAccepted = useCallback((result: { ruleId: string; ruleName: string; alreadyAccepted?: boolean }) => {
  if (customizeSuggestion) {
    const removedId = customizeSuggestion.id;
    exitActionsRef.current.set(removedId, 'accepted');
    setData(prev => prev ? {
      ...prev,
      data: prev.data.filter((s: AISuggestion) => s.id !== removedId),
      activeCount: prev.activeCount - 1,
      total: prev.total - 1,
    } : null);
    recentlyRemovedRef.current.set(removedId, Date.now());

    if (result.alreadyAccepted) {
      toast('This suggestion was already accepted', {
        action: { label: 'View rule', onClick: () => router.push(`/rules/${result.ruleId}`) },
      });
    } else {
      sessionStatsRef.current.created++;
      toast.success(`Rule "${result.ruleName}" created in observe mode`, {
        description: 'Watches for matching events without blocking anything.',
        action: { label: 'View', onClick: () => router.push(`/rules/${result.ruleId}`) },
      });
    }
  }
  setCustomizeSuggestion(null);
}, [customizeSuggestion, setData, router]);
```

Also update `handleAccept` success toast (line 206-208):
```typescript
toast.success(`Rule "${result.ruleName ?? 'Rule'}" created in observe mode`, {
  description: 'Watches for matching events without blocking anything.',
  action: { label: 'View', onClick: () => router.push(`/rules/${result.ruleId}`) },
});
```

The `description` field provides first-timer context about what "observe mode" means without cluttering the title.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `suggestions.service.accept()` uses override name when provided
- `suggestions.service.accept()` falls back to ruleConfig.name when no override
- Accept body validation: rejects empty string, accepts valid name, trims whitespace
- Response includes `ruleName` field
- Empty body `{}` is parsed successfully (name = undefined)

#### Integration Tests:
- POST `/api/suggestions/:id/accept` with `{ name: "Custom" }` creates rule with that name
- POST `/api/suggestions/:id/accept` with empty body uses template name

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api build` passes
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] Unit tests pass for accept with/without name override

#### Manual Verification:
- [ ] Open CustomizeRuleSheet, edit name, submit → rule created with custom name
- [ ] Toast shows the custom name + observe mode explanation
- [ ] Open CustomizeRuleSheet, don't edit name, submit → rule uses template default

---

## Phase 3: Fix Bug #1 — Deduplication by Template ID

### Overview
Fix the collaborative analyzer's dedup logic to compare against template IDs (via `sourceTemplateId` on rules and `deduplicationKey` on accepted suggestions) instead of normalized names.

### Implementation:

#### 1. Store sourceTemplateId when accepting collaborative suggestions ONLY
**File**: `apps/api/src/modules/suggestions/suggestions.service.ts`
**Changes**: Extract template ID from `deduplicationKey` only for collaborative-prefixed keys

In `accept()`, after fetching the suggestion (line 144-148), extract the template:
```typescript
// Only store sourceTemplateId for collaborative suggestions — other analyzers
// use repo-specific dedup keys that don't benefit from cross-rule template matching
const sourceTemplateId = suggestion.deduplicationKey.startsWith('collaborative:')
  ? suggestion.deduplicationKey.slice('collaborative:'.length)
  : null;
```

In the `insert(rules).values()` block (line 178-193), add:
```typescript
sourceTemplateId,
```

#### 2. Rewrite dedup check in collaborative analyzer
**File**: `apps/api/src/modules/suggestions/collaborative/collaborative.analyzer.ts`
**Changes**: Replace `getExistingRuleTemplates()` to check both rules.sourceTemplateId AND accepted suggestions

```typescript
private async getExistingRuleTemplates(orgId: string): Promise<Set<string>> {
  const db = getDb();

  const [orgRuleTemplates, acceptedSuggestions] = await Promise.all([
    db
      .select({ sourceTemplateId: rules.sourceTemplateId })
      .from(rules)
      .where(and(eq(rules.orgId, orgId), sql`${rules.sourceTemplateId} IS NOT NULL`))
      .limit(200),
    db
      .select({ deduplicationKey: suggestions.deduplicationKey })
      .from(suggestions)
      .where(
        and(
          eq(suggestions.orgId, orgId),
          eq(suggestions.status, 'accepted'),
          sql`${suggestions.deduplicationKey} LIKE 'collaborative:%'`,
        ),
      )
      .limit(200),
  ]);

  const templates = new Set<string>();
  for (const r of orgRuleTemplates) {
    if (r.sourceTemplateId) templates.add(r.sourceTemplateId);
  }
  for (const s of acceptedSuggestions) {
    templates.add(s.deduplicationKey.slice('collaborative:'.length));
  }
  return templates;
}
```

#### 3. Import suggestions schema
**File**: `apps/api/src/modules/suggestions/collaborative/collaborative.analyzer.ts`
**Changes**: Update imports

```typescript
import { getDb, rules, suggestions } from '@tinyops/db';
import { eq, and, sql } from 'drizzle-orm';
```

Remove the now-unused `count` import if it was present.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `getExistingRuleTemplates()` returns template IDs from `rules.sourceTemplateId`
- `getExistingRuleTemplates()` returns template IDs from accepted suggestions' `deduplicationKey`
- Collaborative analyzer skips suggestions where template already exists in rules
- Collaborative analyzer allows suggestions for templates not yet in rules
- Non-collaborative suggestions accepted: `sourceTemplateId` is set to null (not to their dedup key)

#### Integration Tests:
- Accept a collaborative suggestion → subsequent scan does NOT re-suggest it
- Delete the rule created from a suggestion → next scan still does not re-suggest (accepted suggestion record prevents it)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api build` passes
- [ ] Dedup unit tests pass
- [ ] No lint errors (queries have `.limit()` per QR-002)

#### Manual Verification:
- [ ] Accept "Stale PR alert" → next scan does not re-suggest it
- [ ] Rules without `sourceTemplateId` (legacy) don't break the dedup query

---

## Phase 4: Fix Bug #3 — Atomic Budget Counter with Lua Script

### Overview
Replace the non-atomic `exists` → `incr` → `expire` pattern with a Lua script that atomically increments and conditionally sets TTL. Also expose budget info via a new endpoint.

Note on scope: The Lua script fixes the TTL-loss TOCTOU race within `increment()`. The higher-level race between `hasRemaining()` and `increment()` (called from different points in the scan flow) is accepted as a soft cap — off-by-one overcount is not billing-critical for AI enhancements. The budget is a usage guard, not a billing meter.

### Implementation:

#### 1. Create Lua script constant
**File**: `apps/api/src/modules/suggestions/ai/ai-budget.service.ts`
**Changes**: Add Lua script at top of file (follows `throttle-incr-script.ts` pattern)

```typescript
const BUDGET_INCR_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('TTL', KEYS[1])
if ttl == -1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count
`;
```

This handles all edge cases:
- New key: INCR creates it (count=1), TTL returns -1 (no expiry on new key from INCR), EXPIRE is set
- Existing key with TTL: INCR increments, TTL > 0, no EXPIRE call
- Key with no TTL (the stuck state): INCR increments, TTL returns -1, EXPIRE repairs it
- Note: TTL=-2 (key doesn't exist) is impossible AFTER INCR — INCR creates the key if absent

#### 2. Replace increment method
**File**: `apps/api/src/modules/suggestions/ai/ai-budget.service.ts`
**Changes**: Replace lines 36-49

```typescript
async increment(orgId: string): Promise<void> {
  if (!this.redis) return;

  try {
    const key = this.getKey(orgId);
    const ttlSeconds = this.daysUntilMonthEnd() * 86400;
    await this.redis.eval(BUDGET_INCR_SCRIPT, 1, key, String(ttlSeconds));
  } catch (err) {
    this.logger.error({ err }, 'Budget increment failed');
  }
}
```

#### 3. Add budget endpoint to controller
**File**: `apps/api/src/modules/suggestions/suggestions.controller.ts`
**Changes**: Add GET endpoint for budget info. **CRITICAL: Insert between `@Get('dismissed')` (line 74) and `@Get(':id')` (line 81)** to avoid route collision with the `:id` param route.

```typescript
@Get('budget')
async getBudget(@Req() req: AuthenticatedRequest) {
  const budget = await this.suggestionsService.getBudget(req.user.orgId);
  return budget ?? {};
}
```

Returns `{}` instead of `null` to avoid NestJS empty-body issue (QR from planning notes — NestJS returns empty HTTP body for `null`, client's `res.json()` throws).

#### 4. Add getBudget to service
**File**: `apps/api/src/modules/suggestions/suggestions.service.ts`
**Changes**: Add method that delegates to budget service. Inject `AIBudgetService` via constructor.

```typescript
constructor(private readonly budgetService: AIBudgetService) {}

async getBudget(orgId: string): Promise<{ used: number; limit: number; remaining: number; resetAt: string } | null> {
  const db = getDb();
  const [org] = await db
    .select({ plan: organizations.plan })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  const plan = (org?.plan ?? 'free') as string;
  if (plan === 'free') return null;

  const budgetInfo = await this.budgetService.getRemaining(orgId, plan);
  const cap = { pro: 100, team: 500, business: 2000 }[plan] ?? 0;

  return {
    used: cap - budgetInfo.remaining,
    limit: cap,
    remaining: budgetInfo.remaining,
    resetAt: budgetInfo.resetAt,
  };
}
```

#### 5. Expose budget service from module
**File**: `apps/api/src/modules/suggestions/suggestions.module.ts`
**Changes**: Ensure AIBudgetService is injectable into SuggestionsService (add to providers if not already, inject via constructor)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Lua script: new key gets TTL set
- Lua script: existing key with TTL does NOT get TTL overwritten
- Lua script: key with TTL=-1 (stuck state) gets TTL repaired
- `increment()` calls eval with correct key and TTL args
- `getBudget()` returns correct remaining count for pro/team/business plans
- `getBudget()` returns null for free plan
- Budget endpoint returns `{}` (not null body) for free plan

#### Integration Tests:
- Budget endpoint returns 200 with `{ used, limit, remaining, resetAt }` for paid plans
- Budget endpoint returns 200 with `{}` for free plan orgs

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api build` passes
- [ ] Lua script unit tests verify atomicity properties
- [ ] No ESLint violations (`no-await-in-loop` not triggered since eval is single call)
- [ ] Route test: `GET /api/suggestions/budget` resolves to budget handler, not `:id` handler

#### Manual Verification:
- [ ] `GET /api/suggestions/budget` returns correct values
- [ ] After multiple rapid AI enhancements, budget correctly increments (no stuck counter)

---

## Phase 5: Fix Bug #4 — Serializable Quota Check with Row Locking

### Overview
Add row-level locking to prevent concurrent accepts from exceeding plan limits. Lock both the suggestion row (preventing duplicate rule creation from same suggestion) and org rule rows (preventing quota bypass). Also make accept idempotent with accurate state.

### Implementation:

#### 1. Lock suggestion row with FOR UPDATE
**File**: `apps/api/src/modules/suggestions/suggestions.service.ts`
**Changes**: Replace the suggestion select (lines 144-148) with a locking query

```typescript
const suggestionResult = await tx.execute(
  sql`SELECT * FROM suggestions WHERE org_id = ${orgId} AND id = ${id} LIMIT 1 FOR UPDATE`
);
const suggestion = (suggestionResult as unknown as { rows: Array<typeof suggestions.$inferSelect> }).rows[0];
```

This serializes concurrent accepts of the SAME suggestion. The second transaction blocks until the first commits, then reads the updated 'accepted' status.

#### 2. Replace aggregate count with row-locking pattern for quota check
**File**: `apps/api/src/modules/suggestions/suggestions.service.ts`
**Changes**: Replace the count query (lines 166-174) with a row-selection + app-side count

PostgreSQL does NOT allow `FOR UPDATE` with aggregate functions. Follow the codebase's established pattern from `executor.service.ts:360-368`:

```typescript
if (planLimits.maxRules !== -1) {
  const ruleResult = await tx.execute(
    sql`SELECT id FROM rules WHERE org_id = ${orgId} AND enabled = true LIMIT ${planLimits.maxRules + 1} FOR UPDATE`
  );
  const ruleCount = (ruleResult as unknown as { rows: Array<{ id: string }> }).rows.length;

  if (ruleCount >= planLimits.maxRules) {
    return { error: 'Rule quota exceeded. Upgrade your plan to create more rules.', code: 402 };
  }
}
```

The `AND enabled = true` filter ensures disabled rules don't count toward quota (matching the existing `idx_rules_org_enabled` partial index). The `LIMIT(maxRules + 1)` bounds the query for orgs with many rules (team/business plans have unlimited, so this branch is skipped via `maxRules !== -1` check). Locking these rows prevents concurrent inserts from both passing the check.

#### 3. Make accept idempotent with accurate rule name
**File**: `apps/api/src/modules/suggestions/suggestions.service.ts`
**Changes**: Return existing rule with correct name for already-accepted state. Also return `alreadyAccepted: true` flag for frontend differentiation.

Replace line 154-155:
```typescript
if (suggestion.status === 'accepted' && suggestion.acceptedRuleId) {
  // Fetch actual rule name (may have been customized during original accept)
  const existingRuleResult = await tx.execute(
    sql`SELECT name FROM rules WHERE id = ${suggestion.acceptedRuleId} LIMIT 1`
  );
  const existingRule = (existingRuleResult as unknown as { rows: Array<{ name: string }> }).rows[0];
  return {
    ruleId: suggestion.acceptedRuleId,
    ruleName: existingRule?.name ?? 'Rule',
    alreadyAccepted: true,
  };
}
```

#### 4. Update shared type for alreadyAccepted flag
**File**: `packages/shared/src/types/suggestions.ts`
**Changes**: Add optional `alreadyAccepted` field

```typescript
export interface SuggestionAcceptResponse {
  ruleId: string;
  ruleName?: string;
  alreadyAccepted?: boolean;
}
```

#### 5. Handle alreadyAccepted on frontend and clean up dead 409 handler
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: In `handleAccept`, differentiate the toast for already-accepted on the SUCCESS path. The existing 409 catch block (lines 229-244) becomes dead code since FOR UPDATE serializes the transaction — retain it as a defensive fallback but update its toast message for consistency:

```typescript
if (result.alreadyAccepted) {
  toast('A teammate already accepted this suggestion', {
    action: { label: 'View rule', onClick: () => router.push(`/rules/${result.ruleId}`) },
  });
} else {
  toast.success(`Rule "${result.ruleName ?? 'Rule'}" created in observe mode`, {
    description: 'Watches for matching events without blocking anything.',
    action: { label: 'View', onClick: () => router.push(`/rules/${result.ruleId}`) },
  });
}
```

Similarly in `handleCustomizeAccepted`:
```typescript
if (result.alreadyAccepted) {
  toast('This suggestion was already accepted', {
    action: { label: 'View rule', onClick: () => router.push(`/rules/${result.ruleId}`) },
  });
} else {
  toast.success(`Rule "${result.ruleName}" created in observe mode`, { ... });
}
```

#### 6. Add explicit 402 handling in handleAccept
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: In the catch block (around line 245-247), add explicit 402 handling with upgrade path:

```typescript
} else if (error instanceof ApiError && error.status === 402) {
  toast.error('Rule limit reached', {
    description: 'Upgrade your plan to create more rules.',
    action: {
      label: 'Upgrade',
      onClick: () => router.push('/settings/billing?action=upgrade&returnPath=/suggestions'),
    },
  });
} else {
  showErrorToast(error, { onRetry: () => handleAccept(id) });
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Accept of already-accepted suggestion returns existing `ruleId` with correct (possibly custom) name
- Accept of already-accepted suggestion returns `alreadyAccepted: true`
- Quota check blocks when at limit (using row-lock pattern)
- Quota check passes when under limit
- Suggestion row lock prevents concurrent double-accept creating duplicate rules

#### Integration Tests:
- Two concurrent accepts of DIFFERENT suggestions with org at (limit-1) rules: only one succeeds, second gets 402
- Two concurrent accepts of the SAME suggestion: first creates rule, second returns same `ruleId` with `alreadyAccepted: true`

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api build` passes
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] Concurrent accept tests pass
- [ ] No ESLint violations

#### Manual Verification:
- [ ] Rapid double-click on "Create rule" doesn't create duplicate rules
- [ ] Second click shows "already accepted" toast (not success toast)
- [ ] Accepting at plan limit shows upgrade toast with billing link
- [ ] Team scenario: user A accepts, user B tries same suggestion → "teammate already accepted" message

---

## Phase 6: Frontend UX — Budget Visibility & Customization Feedback

### Overview
Add budget indicator to the suggestions page, customization feedback in the sheet, differentiated empty states, and proper scan-budget awareness.

### Implementation:

#### 1. Add budget fetch hook
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Fetch budget info on page load with loading state

```typescript
const [budget, setBudget] = useState<{ used: number; limit: number; remaining: number; resetAt: string } | null | undefined>(undefined);

useEffect(() => {
  apiClient.getSuggestionsBudget()
    .then((data) => setBudget(data && 'used' in data ? data : null))
    .catch(() => setBudget(null));
}, []);
```

`undefined` = loading, `null` = free plan (no budget), object = budget data.

#### 2. Add budget API client method
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add method

```typescript
getSuggestionsBudget: () =>
  request<{ used: number; limit: number; remaining: number; resetAt: string } | Record<string, never>>('/api/suggestions/budget'),
```

#### 3. Budget indicator in page header (only when list has items AND budget is low)
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Add below the subtitle (after line 479). Only shows when suggestions exist AND budget is exhausted — avoids duplication with the empty state. Reserve space during loading to prevent layout shift.

```tsx
{/* Budget indicator area — reserves height during loading to prevent layout shift */}
{budget === undefined && data && data.data.length > 0 && (
  <div className="mt-3 h-[42px]" aria-hidden="true" />
)}
{budget && budget.remaining === 0 && data && data.data.length > 0 && (
  <div
    role="status"
    className="mt-3 flex items-center gap-2 rounded-lg border border-warning/20 bg-warning/5 px-4 py-2.5 text-sm text-content-secondary"
  >
    <Clock className="h-3.5 w-3.5 text-warning shrink-0" />
    <span>
      Monthly scan limit reached. New AI scans available {new Date(budget.resetAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}.
    </span>
    <button
      onClick={() => router.push('/settings/billing?action=upgrade')}
      className="ml-auto text-xs font-medium text-accent hover:underline whitespace-nowrap"
    >
      Need more?
    </button>
  </div>
)}
```

Uses `Clock` icon (not `Lightbulb`) to differentiate from the suggestion header icon. Includes upgrade CTA. The placeholder `div` during loading reserves space to prevent content from shifting when the banner appears.

**Dependency note**: The upgrade path routes to `/settings/billing?action=upgrade`. The billing page must handle the `action` query param to surface the upgrade flow. If it doesn't yet, that is a prerequisite to implement before this PR ships.

#### 4. Differentiated empty state with consistent framing
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: In the empty state block (lines 593-618), add budget-exhausted variant with distinct AnimatePresence key

**CRITICAL: Nesting within the existing AnimatePresence ternary.** The current structure is:

```tsx
<AnimatePresence mode="wait">
  {showSessionSummary ? (
    <motion.div key="session-summary"> ... </motion.div>
  ) : (
    <motion.div key="healthy-state"> ... </motion.div>
  )}
</AnimatePresence>
```

Replace the `else` branch with a three-way ternary. The session summary takes priority (it auto-dismisses after 8s), then budget-exhausted, then healthy:

```tsx
<AnimatePresence mode="wait">
  {showSessionSummary ? (
    <motion.div key="session-summary"> ... (unchanged) ... </motion.div>
  ) : budget && budget.remaining === 0 ? (
    <motion.div
      key="budget-exhausted"
      initial={prefersReducedMotion ? false : { opacity: 0, y: 8, filter: 'blur(8px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4, filter: 'blur(4px)' }}
      transition={{ duration: prefersReducedMotion ? 0 : 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
      className="rounded-xl border border-edge bg-surface-secondary/50 p-8 text-center"
    >
      <Clock className="h-8 w-8 text-content-tertiary mx-auto mb-3" />
      <p className="text-sm font-medium text-content-primary mb-1">All suggestions reviewed</p>
      <p className="text-xs text-content-secondary mb-4">
        New AI scans available {new Date(budget.resetAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}.
        Your existing rules continue working.
      </p>
      <button
        onClick={() => router.push('/settings/billing?action=upgrade')}
        className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-1.5 text-xs font-medium text-content-primary hover:bg-surface-secondary transition-colors"
      >
        Upgrade for more scans
      </button>
    </motion.div>
  ) : (
    <motion.div key="healthy-state"> ... (existing healthy state unchanged) ... </motion.div>
  )}
</AnimatePresence>
```

Each branch has a distinct `key` so AnimatePresence crossfades correctly between all three states.

Framing: "All suggestions reviewed" (accomplishment) + "New AI scans available [date]" (neutral). No `used/limit` ratio in the empty state — avoids punitive framing.

#### 5. Scan button budget awareness
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Disable when budget loading or exhausted. Show remaining count inline.

The "Scan now" button only exists inside the healthy empty state block. When budget is exhausted, the budget-exhausted variant replaces it entirely (no disabled button needed — the whole block changes). For the healthy state with remaining scans:

```tsx
<button
  onClick={handleScan}
  disabled={scanning || budget === undefined}
  aria-describedby={budget && budget.remaining <= 2 ? 'scan-remaining' : undefined}
  className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-1.5 text-xs font-medium text-content-primary hover:bg-surface-secondary transition-colors disabled:opacity-50"
>
  {scanning ? (
    <RotateCw className="h-3.5 w-3.5 animate-spin" />
  ) : (
    <Search className="h-3.5 w-3.5" />
  )}
  {scanning ? 'Scanning...' : 'Scan now'}
</button>
{budget && budget.remaining <= 2 && budget.remaining > 0 && (
  <p id="scan-remaining" className="mt-2 text-2xs text-content-tertiary">
    {budget.remaining} scan{budget.remaining > 1 ? 's' : ''} remaining this month
  </p>
)}
```

After a scan completes with no results, refresh budget first then show toast with accurate remaining:
```typescript
if (result.count > 0) {
  toast.success(`Found ${result.count} suggestion${result.count > 1 ? 's' : ''}`);
  await refresh();
  // Refresh budget to reflect consumption
  apiClient.getSuggestionsBudget().then(d => setBudget(d && 'used' in d ? d : null)).catch(() => {});
} else {
  // Refresh budget BEFORE showing toast so count is accurate
  const freshBudget = await apiClient.getSuggestionsBudget().catch(() => null);
  if (freshBudget && 'used' in freshBudget) {
    setBudget(freshBudget);
    toast(`No new issues detected. ${freshBudget.remaining} scan${freshBudget.remaining !== 1 ? 's' : ''} remaining this month.`);
  } else {
    toast('No new issues detected.');
  }
}
```

#### 6. Customization feedback in sheet — placeholder pattern (not explicit text)
**File**: `apps/web/src/components/suggestions/customize-rule-sheet.tsx`
**Changes**: Use placeholder to show template default, add "Reset" button only. Remove the "Custom name will be saved" text — premium tools treat field persistence as implicit.

```tsx
<input
  type="text"
  value={name}
  onChange={(e) => setName(e.target.value)}
  placeholder={config.name}
  className="mt-1 w-full rounded-lg border border-edge bg-surface-primary px-3 py-2 text-sm text-content-primary placeholder:text-content-tertiary focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
/>
{name.trim() !== config.name && name.trim().length > 0 && (
  <button
    type="button"
    onClick={() => setName(config.name)}
    className="mt-1 text-2xs text-content-tertiary hover:text-content-secondary"
  >
    Reset to default
  </button>
)}
```

The original name is always visible as placeholder text — user can see what they are deviating from. No explicit "will be saved" messaging needed.

#### 7. Pre-flight billing refresh when sheet opens
**File**: `apps/web/src/components/suggestions/customize-rule-sheet.tsx`
**Changes**: Refresh billing when sheet opens if stale. The `isStale` flag and `refresh` function come from the existing `useBillingStatus()` context hook (already imported at line 8). `isStale` is true when 3+ consecutive billing polls have failed (defined in `billing-status-context.tsx`).

```typescript
useEffect(() => {
  if (open && isStale) refresh();
}, [open, isStale, refresh]);
```

#### 8. Accessibility: aria-live announcement for budget state changes
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Add sr-only live region for budget state

```tsx
<span role="status" className="sr-only" aria-live="polite" aria-atomic="true">
  {budget && budget.remaining === 0
    ? `Monthly scan limit reached. New scans available ${new Date(budget.resetAt).toLocaleDateString()}.`
    : ''}
</span>
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Budget indicator renders when `remaining === 0` AND list has items
- Budget indicator hidden when budget is healthy or list is empty
- Budget-exhausted empty state shows when list empty and budget === 0
- Healthy empty state shows when list empty and budget > 0
- "Reset to default" button appears when name differs from config.name
- Scan button disabled while budget is loading (`undefined`)
- Remaining count shows when budget.remaining <= 2

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] No type errors
- [ ] `aria-live` region present in rendered output

#### Manual Verification:
- [ ] Budget exhausted + list empty: shows "All suggestions reviewed" + upgrade CTA
- [ ] Budget exhausted + list has items: shows header banner with "Need more?" link
- [ ] Budget healthy: no warnings, scan button works
- [ ] Budget loading (first render): scan button disabled momentarily
- [ ] Scan with 1 remaining: toast shows "No new issues detected. 0 scans remaining this month."
- [ ] Edit name in sheet → placeholder shows original, "Reset" button appears
- [ ] Screen reader announces budget state change

---

## Phase 7: Frontend UX — Accept Guards & Dedup Persistence

### Overview
Add sequential accept queuing (not hard disable), localStorage dedup with TTL-based expiry, and proper guard feedback.

### Implementation:

#### 1. Sequential accept guard with visual feedback
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Instead of globally disabling buttons (which is aggressive and unexplained), queue accepts sequentially. Pass `acceptDisabled` with tooltip explanation.

```typescript
const globalAcceptInProgress = [...actionsInProgress.values()].some(a => a === 'accepting');
```

Pass to FullSuggestionCard:
```tsx
<FullSuggestionCard
  ...
  acceptDisabled={globalAcceptInProgress && !actionsInProgress.has(suggestion.id)}
/>
```

#### 2. Update FullSuggestionCard with explained disabled state
**File**: `apps/web/src/components/suggestions/full-suggestion-card.tsx`
**Changes**: Add prop with accessible disabled state (aria-describedby, not native title — mobile/touch-friendly)

```typescript
interface Props {
  // ... existing props
  acceptDisabled?: boolean;
}
```

Apply to BOTH "Create rule" AND "Customize and create" buttons with accessible pattern:
```tsx
<>
  <button
    onClick={() => onAccept(suggestion.id)}
    disabled={actionInProgress !== null || acceptDisabled}
    aria-disabled={acceptDisabled || undefined}
    aria-describedby={acceptDisabled ? `accept-guard-${suggestion.id}` : undefined}
    className="..."
  >
    {actionInProgress === 'accepting' ? 'Creating...' : 'Create rule'}
  </button>
  <button
    onClick={() => onCustomize(suggestion)}
    disabled={actionInProgress !== null || acceptDisabled}
    aria-disabled={acceptDisabled || undefined}
    aria-describedby={acceptDisabled ? `accept-guard-${suggestion.id}` : undefined}
    className="..."
  >
    Customize and create
  </button>
  {acceptDisabled && (
    <span id={`accept-guard-${suggestion.id}`} className="sr-only">
      Another rule is being created. Please wait.
    </span>
  )}
</>
```

Both buttons are disabled to prevent opening the customize sheet while another accept is in flight. Uses `aria-describedby` with a visually-hidden hint instead of native `title` attribute — native `title` is inaccessible on mobile/touch devices and has inconsistent rendering. The disability is brief (< 2 seconds typically) so most users won't encounter it. Screen readers announce the hint when focused. IDs are scoped per-suggestion to avoid DOM conflicts.

#### 3. localStorage dedup with TTL-based expiry
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Store accepted IDs with timestamps, expire after 7 days

```typescript
const ACCEPTED_IDS_KEY = 'suggestions_accepted_ids';
const ACCEPTED_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

interface StoredAcceptedId {
  id: string;
  at: number;
}

function getStoredAcceptedIds(): Set<string> {
  try {
    const raw = safeLocalStorage.getItem(ACCEPTED_IDS_KEY);
    if (!raw) return new Set();
    const entries = JSON.parse(raw) as StoredAcceptedId[];
    const now = Date.now();
    const valid = entries.filter(e => now - e.at < ACCEPTED_TTL_MS);
    // Prune expired entries on read
    if (valid.length !== entries.length) {
      safeLocalStorage.setItem(ACCEPTED_IDS_KEY, JSON.stringify(valid));
    }
    return new Set(valid.map(e => e.id));
  } catch {
    return new Set();
  }
}

function addStoredAcceptedId(id: string): void {
  try {
    const raw = safeLocalStorage.getItem(ACCEPTED_IDS_KEY);
    const entries = raw ? (JSON.parse(raw) as StoredAcceptedId[]) : [];
    entries.push({ id, at: Date.now() });
    // Keep last 50 and within TTL
    const now = Date.now();
    const valid = entries.filter(e => now - e.at < ACCEPTED_TTL_MS).slice(-50);
    safeLocalStorage.setItem(ACCEPTED_IDS_KEY, JSON.stringify(valid));
  } catch {
    // localStorage unavailable — dedup relies on server-side status
  }
}
```

On successful accept — add to BOTH accept paths:

In `handleAccept` (after `recentlyRemovedRef.current.set(id, Date.now())` on line 204):
```typescript
addStoredAcceptedId(id);
```

In `handleCustomizeAccepted` (after `recentlyRemovedRef.current.set(removedId, Date.now())`):
```typescript
addStoredAcceptedId(removedId);
```

Both paths must persist to localStorage for consistent dedup behavior across page refreshes.

In `fetchSuggestions`, filter against stored IDs:
```typescript
const storedAccepted = getStoredAcceptedIds();
if (recentlyRemovedRef.current.size > 0 || storedAccepted.size > 0) {
  const filtered = result.data.filter(
    (s: AISuggestion) => !recentlyRemovedRef.current.has(s.id) && !storedAccepted.has(s.id)
  );
  return { ...result, data: filtered, activeCount: result.activeCount - (result.data.length - filtered.length) };
}
```

This is a UI-level safety net for the brief window between accept and the next poll. The real dedup is server-side (Phase 3). Entries expire after 7 days, allowing deleted-rule suggestions to resurface naturally.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Global accept guard: when one accept is in progress, other cards' buttons show `title` tooltip
- Global accept guard: the card being accepted shows its own loading state (not tooltip)
- `getStoredAcceptedIds()` returns empty set for missing/invalid localStorage
- `getStoredAcceptedIds()` prunes entries older than 7 days
- `addStoredAcceptedId()` caps at 50 entries
- `fetchSuggestions` filters stored IDs from results

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] No type errors from new props

#### Manual Verification:
- [ ] Click "Create rule" on card A → other cards' buttons disabled with tooltip on hover
- [ ] After card A's accept completes (~1-2s), other cards re-enable
- [ ] Accept a suggestion, refresh page → suggestion stays gone for 7 days
- [ ] After 7 days (simulate by modifying localStorage timestamps), suggestion could reappear if re-generated

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

### Key Test Files:
- `apps/api/src/modules/suggestions/suggestions.service.test.ts` — accept method tests (name override, quota locking, idempotency, alreadyAccepted flag)
- `apps/api/src/modules/suggestions/ai/ai-budget.service.test.ts` — Lua script correctness
- `apps/api/src/modules/suggestions/collaborative/collaborative.analyzer.test.ts` — dedup logic
- `apps/api/src/modules/suggestions/suggestions.controller.test.ts` — endpoint validation, route ordering

## Performance Considerations

- **Dedup query** (Phase 3): Two parallel queries with `.limit(200)` — bounded and indexed. No concern.
- **FOR UPDATE lock** (Phase 5): Locks rule rows for the duration of the transaction (~50ms). Bounded by `LIMIT(maxRules + 1)` — only free (5) and pro (50) plans hit this path; team/business are unlimited and skip the check entirely. Not a hot path.
- **Advisory lock alternative**: If `FOR UPDATE` on rule rows causes contention with rule executors, replace with `SELECT pg_advisory_xact_lock(hashtext(orgId || ':rule_quota'))` which serializes only quota checks without locking actual rows. Monitor after deploy.
- **Lua script** (Phase 4): Single eval call replacing 3 sequential Redis commands. Net improvement.
- **Budget endpoint** (Phase 4): Single Redis GET + computation. Sub-millisecond.
- **localStorage reads** (Phase 7): Synchronous, bounded (max 50 entries, < 2KB). TTL prune on read.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Phase 3 uses parallel queries, not loops. Phase 1 migration is single DDL. |
| QR-002: All queries must have limits | Yes | All new queries have `.limit()`. Phase 5 row-lock query uses `LIMIT ${maxRules + 1}`. |
| QR-003: No raw parseInt | No | No parseInt introduced. Budget service existing parseInt (line 29, 61) already has `?? '0'` fallback. |
| QR-004: JSONB typed access | Yes | `suggestedRule` already typed as `SuggestedRuleConfigDB`. New access uses existing typed cast. |
| QR-005: Rate limiting must fail closed | Yes | Budget service already fails closed (line 21-23). Lua script doesn't change this — Redis unavailable still returns false. |
| QR-006: Dedup/idempotency must respect TTL | Yes | Phase 5 makes accept idempotent. Budget TTL is fixed by Lua script. localStorage dedup uses 7-day TTL. |
| QR-009: Fire-and-forget must log errors | Yes | Budget increment already logs errors (line 48). No new fire-and-forget patterns. Budget refresh in page uses `.catch(() => {})` — non-critical UI-only fetch. |
| QR-011: DB commit must not precede fallible side-effects | No | Accept creates rule within transaction — no external side-effects after commit. |
| QR-013: Use centralized config | Yes | No new env vars introduced. Budget caps are constants. |
| QR-015: Bulk-load before loop | Yes | Phase 3 batch-loads all template IDs before the `for` loop in `analyze()`. |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | No new parseInt usage |
| `tinyops/no-unbounded-query` | QR-002 | All new queries have `.limit()`. Phase 5 uses `LIMIT ${maxRules + 1}`. |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | No await-in-loop introduced. Existing `upsertFromScan` loop is pre-existing and tracked. |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | No new Maps. localStorage array capped at 50 items with TTL expiry. |
| `no-restricted-syntax` (process.env) | QR-013 | No process.env access |
| `no-restricted-syntax` (empty catch) | QR-009 | Budget page fetch uses `.catch(() => setBudget(null))` — sets state, not empty. localStorage helper uses empty catch (non-critical, localStorage may be unavailable in incognito). |

## Changelog

**Include entry:** Yes
**Reason:** Fixes 4 user-facing bugs (repeated suggestions, discarded customization, permanent AI block, quota bypass) and adds budget visibility — users will notice the improvements
**Category:** fix
**Draft title:** "Fix suggestions data integrity and add AI budget visibility"
**Draft summary:** "Fixes broken deduplication, lost customization on accept, budget counter race condition, and quota bypass. Adds AI budget indicator showing remaining monthly scans."

## Migration Notes

- **Schema migration** (Phase 1): Adds nullable column — no data backfill required. Existing rules will have `source_template_id = NULL` which is handled gracefully in dedup logic.
- **Backward compatibility**: The accept endpoint body is optional — existing clients sending no body still work (name defaults to template name). `SuggestionAcceptResponse.ruleName` and `.alreadyAccepted` are optional fields — existing code that only reads `ruleId` is unaffected. No breaking changes.
- **Stuck budget keys**: The Lua script in Phase 4 self-heals keys with TTL=-1 on the next increment. No manual intervention needed for existing stuck counters.

## References

- Original issue: GitHub #558
- Related work: `docs/projects/align-suggestion-accept-types-509/` (type alignment)
- Lua script pattern: `apps/api/src/common/redis/throttle-incr-script.ts`
- Row-lock pattern: `apps/api/src/modules/engine/executor.service.ts:360-368`
- Quality rules: `docs/context/quality-rules.md`
- Rate limiter reference: `apps/api/src/modules/webhooks/webhook-rate-limiter.ts`
