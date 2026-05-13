## AI Context Summary

- **Purpose**: Fix 5 input validation gaps — NaN comparisons, unresolved templates, invalid dates, negative limits, and misleading parseInt results
- **Use When**: Implementing issue #430 fixes for condition engine, template resolution, and query parameter validation
- **Key Components**: ConditionService, worker-main.ts, ActionService, AccountController, NotificationsController, NotificationsService, evaluation-history.tsx, condition-result-row.tsx, digest-status-card.tsx
- **Critical Dependencies**: ConditionResult type (packages/shared), ConditionEvalResult type (packages/shared), AppException, limitOffsetSchema
- **Common Patterns**: NaN guard before numeric comparison, template fallback replacement, Zod schema validation, structured error responses
- **Related Files**: packages/shared/src/types/execution.ts, packages/shared/src/types/policy.ts, apps/api/src/common/app-exception.ts

# Issue #430: Input Validation Gaps — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for each phase

## Overview

Fix 5 input validation gaps where malformed user input is silently accepted, producing incorrect behavior or exposed internals. These bugs undermine TinyOps's core governance value proposition — a policy engine that silently fails to evaluate is worse than no policy engine at all.

Priority order (consensus from Business, UX, and Consumer reviews):
1. NaN comparison in rule engine (BLOCKER — core product integrity)
2. Unresolved template placeholders (HIGH FRICTION — public embarrassment)
3. Invalid Date to DB queries (HIGH FRICTION — compliance risk)
4. Negative pagination limits (MODERATE FRICTION)
5. parseInt regex conflating 0 with unknown (MODERATE FRICTION)

## Current State Analysis

### Key Discoveries:

- **`condition.service.ts:135-168`** — `compare()` uses `Number(actual) > Number(expected)` with no NaN guard. NaN comparisons always return `false` in JS, making conditions silently evaluate as "not met"
- **`worker-main.ts:129-142`** — Duplicate `compare()` with identical NaN vulnerability
- **`worker-main.ts:144-167` + `action.service.ts:33-38`** — Two copies of template resolution. Both return the raw `{{match}}` string when paths don't resolve (line 158 / line 36)
- **`account.controller.ts:69`** — `new Date(beforeParam)` with no validation. Invalid Date passed directly to Drizzle `lt()` operator
- **`notifications.controller.ts:326`** — `Math.min(Number(query.limit) || 20, 50)` — `Number("-5")` is truthy (-5), so `Math.min(-5, 50)` = -5
- **`notifications.service.ts:908`** — `parseInt(...) || 0` conflates "regex didn't match" with "genuinely zero items"
- **`ConditionResult`** (packages/shared) has only `{ passed: boolean; actualValue: unknown }` — no `typeError` field
- **`ConditionEvalResult`** (packages/shared) has `message`, `dataUnavailable`, `skipped` — we add `typeMismatch` following this pattern
- **`conditionData`** column is JSONB — can store structured metadata including type error info
- **`limitOffsetSchema`** exists in packages/shared with proper `.positive().catch()` validation — not used by delivery-log endpoint
- **`evaluation-history.tsx:109`** — Shows "Condition not met" for all `conditionResult === false` executions — does not distinguish type errors
- **`condition-result-row.tsx`** — Located at `apps/web/src/components/policies/condition-result-row.tsx` (NOT in `rules/`). Uses green Check/red X/amber AlertTriangle icons with aria-labels for `ConditionEvalResult`. Type mismatch needs its own branch.
- **`logs/page.tsx`** — Located at `apps/web/src/app/(dashboard)/logs/page.tsx`. Renders execution `conditionData` as raw JSON (line 121-136) and checks for `timeSkipReason` (line 410). Also needs typeMismatch rendering.
- **`digest-status-card.tsx:18`** — `DigestStatusData` interface types `itemCount` as `number` — must become `number | null`
- **Frontend pagination** — `delivery-log.tsx` uses `PAGE_SIZE = 20` constant and increments offset — never sends negative values. The backend fix is purely defensive against direct API manipulation.

## What We're NOT Doing

- Refactoring `worker-main.ts` to import from `ConditionService`/`ActionService` (separate tech debt issue)
- Adding full "diagnostics panel" or "template preview" UI features (separate feature work — will create issues)
- Adding a "Test Rule" dry-run feature (already partially exists, separate scope)
- Changing `ConditionResult.passed` return type from boolean (would break too many call sites)
- Smart currency coercion (stripping `$`, `,` from strings) — this is a feature expansion with locale-sensitivity risks (European `1.234,56` vs US `1,234.56`), deferred to a separate issue
- Validating the `period` query parameter in account controller (out of scope, separate fix)

## Implementation Approach

Fix all 5 bugs with minimal blast radius. For the NaN comparison (Bug 3), we keep `compare()` returning `boolean` and add a separate `detectTypeMismatch()` method that enriches the result metadata after the comparison. For templates (Bug 4), we replace unresolved variables with `[unavailable]` and track which variables failed using local scope (not instance state). All fixes are independently deployable.

Error messages follow a consistent pattern: **"[What happened] — [What to do about it]"** using plain language (e.g., "greater than" not "gt").

---

## Phase 1: NaN Comparison Guard (BLOCKER)

### Overview
Add NaN detection to all numeric comparison operators in both `condition.service.ts` and `worker-main.ts`. When a numeric comparison produces NaN, return `false` and provide a `typeMismatch` diagnostic so the execution record surfaces the problem to users.

### Implementation:

#### 1. Add `typeMismatch` to ConditionResult type
**File**: `packages/shared/src/types/execution.ts`
**Changes**: Add optional `typeMismatch` field to `ConditionResult`

```typescript
export interface ConditionResult {
  passed: boolean;
  actualValue: unknown;
  typeMismatch?: {
    actual: string;
    expected: string;
    operator: string;
    message: string;
  };
}
```

#### 2. Add `typeMismatch` to ConditionEvalResult type
**File**: `packages/shared/src/types/policy.ts`
**Changes**: Add optional `typeMismatch` field to `ConditionEvalResult`

```typescript
export interface ConditionEvalResult {
  condition: ConditionConfig;
  passed: boolean;
  actualValue: unknown;
  message: string;
  dataUnavailable?: boolean;
  skipped?: boolean;
  retryAttempts?: number;
  dataNotConfigured?: boolean;
  typeMismatch?: {
    actual: string;
    expected: string;
    operator: string;
    message: string;
  };
}
```

#### 3. Add NaN guard to ConditionService.compare() + separate detectTypeMismatch()
**File**: `apps/api/src/modules/engine/condition.service.ts`
**Changes**: Keep `compare()` returning `boolean`. Add `detectTypeMismatch()` as a separate diagnostic method. No smart coercion — just NaN detection.

```typescript
private compare(actual: unknown, operator: Operator, expected: unknown): boolean {
  const numericOps: Operator[] = ['gt', 'lt', 'gte', 'lte'];
  if (numericOps.includes(operator)) {
    const a = Number(actual);
    const b = Number(expected);
    if (isNaN(a) || isNaN(b)) return false;
    if (operator === 'gt') return a > b;
    if (operator === 'lt') return a < b;
    if (operator === 'gte') return a >= b;
    if (operator === 'lte') return a <= b;
  }
  switch (operator) {
    case 'eq':
      return this.looseEqual(actual, expected);
    case 'contains':
      return String(actual).includes(String(expected));
    case 'not_contains':
      return !String(actual).includes(String(expected));
    case 'matches':
      return globMatch(String(actual), String(expected));
    case 'none_match': {
      const noMatcher = createGlobMatcher(String(expected));
      return this.asArray(actual).every((item) => !noMatcher(String(item)));
    }
    case 'any_match': {
      const anyMatcher = createGlobMatcher(String(expected));
      return this.asArray(actual).some((item) => anyMatcher(String(item)));
    }
    case 'is_empty':
      return this.isEmpty(actual);
    case 'is_not_empty':
      return !this.isEmpty(actual);
    default:
      return false;
  }
}

private detectTypeMismatch(
  actual: unknown,
  operator: Operator,
  expected: unknown,
): ConditionResult['typeMismatch'] | undefined {
  const numericOps: Operator[] = ['gt', 'lt', 'gte', 'lte'];
  if (!numericOps.includes(operator)) return undefined;
  const a = Number(actual);
  const b = Number(expected);
  if (!isNaN(a) && !isNaN(b)) return undefined;

  const opLabels: Record<string, string> = { gt: 'greater than', lt: 'less than', gte: 'at least', lte: 'at most' };
  const opLabel = opLabels[operator] ?? operator;

  return {
    actual: `${String(actual)} (${isNaN(a) ? 'not a number' : 'number'})`,
    expected: `${String(expected)} (${isNaN(b) ? 'not a number' : 'number'})`,
    operator,
    message: `Rule cannot evaluate: the value "${String(actual)}" from your data source is not a number. Expected a numeric value to check if it is ${opLabel} ${String(expected)}.`,
  };
}
```

**Design rationale**: Keeping `compare()` returning `boolean` avoids a union return type that would confuse TypeScript narrowing and future maintainers. `detectTypeMismatch()` only runs when the comparison failed, keeping the hot path unchanged.

#### 4. Update `evaluate()` to call detectTypeMismatch
**File**: `apps/api/src/modules/engine/condition.service.ts`
**Changes**: After `compare()`, run diagnostic when result is false

```typescript
evaluate(condition: ConditionConfig, data: unknown): ConditionResult {
  let value: unknown;
  if (data != null && typeof data === 'object' && !Array.isArray(data)) {
    const nested = getNestedValue(data, condition.check);
    value = nested !== undefined ? nested : data;
  } else {
    value = data;
  }
  const passed = this.compare(value, condition.operator, condition.value);
  const typeMismatch = !passed
    ? this.detectTypeMismatch(value, condition.operator, condition.value)
    : undefined;
  return { passed, actualValue: value, ...(typeMismatch && { typeMismatch }) };
}
```

#### 5. Update `evaluateGroup()` to surface typeMismatch in messages
**File**: `apps/api/src/modules/engine/condition.service.ts`
**Changes**: When `evalResult.typeMismatch` is present, use it in the message and propagate to `ConditionEvalResult`. Use conditional spread to avoid polluting JSON serialization with undefined values.

```typescript
// After line 94: const evalResult = this.evaluate(condition, data);
const message = evalResult.typeMismatch
  ? `Type mismatch: ${evalResult.typeMismatch.message}`
  : evalResult.passed
    ? `Check passed: ${condition.check} ${condition.operator} ${condition.value ?? ''}`
    : `Check failed: ${condition.check} is ${JSON.stringify(evalResult.actualValue)}, expected ${condition.operator} ${condition.value ?? ''}`;

const result: ConditionEvalResult = {
  condition,
  passed: evalResult.passed,
  actualValue: evalResult.actualValue,
  message,
  ...(evalResult.typeMismatch && { typeMismatch: evalResult.typeMismatch }),
};
```

#### 6. Fix duplicate compare() in worker-main.ts
**File**: `apps/api/src/worker-main.ts`
**Changes**: Add NaN guard using the same `if-return` pattern. Keep returning `boolean`.

```typescript
function compare(actual: unknown, operator: string, expected: unknown): boolean {
  const numericOps = ['gt', 'lt', 'gte', 'lte'];
  if (numericOps.includes(operator)) {
    const a = Number(actual);
    const b = Number(expected);
    if (isNaN(a) || isNaN(b)) return false;
    if (operator === 'gt') return a > b;
    if (operator === 'lt') return a < b;
    if (operator === 'gte') return a >= b;
    if (operator === 'lte') return a <= b;
  }
  switch (operator) {
    case 'eq': return String(actual) === String(expected);
    case 'contains': return String(actual).includes(String(expected));
    case 'not_contains': return !String(actual).includes(String(expected));
    case 'is_empty': return actual == null || String(actual).length === 0;
    case 'is_not_empty': return actual != null && String(actual).length > 0;
    default: return false;
  }
}
```

#### 7. Add detectTypeMismatch in worker-main + enrich conditionData
**File**: `apps/api/src/worker-main.ts`
**Changes**: Add standalone `detectTypeMismatch()` function. Update `evaluateCondition()` to return it. Store in conditionData on the skipped execution path only.

```typescript
function detectTypeMismatch(
  actual: unknown,
  operator: string,
  expected: unknown,
): { actual: string; expected: string; operator: string; message: string } | undefined {
  const numericOps = ['gt', 'lt', 'gte', 'lte'];
  if (!numericOps.includes(operator)) return undefined;
  const a = Number(actual);
  const b = Number(expected);
  if (!isNaN(a) && !isNaN(b)) return undefined;
  const opLabels: Record<string, string> = { gt: 'greater than', lt: 'less than', gte: 'at least', lte: 'at most' };
  const opLabel = opLabels[operator] ?? operator;
  return {
    actual: `${String(actual)} (${isNaN(a) ? 'not a number' : 'number'})`,
    expected: `${String(expected)} (${isNaN(b) ? 'not a number' : 'number'})`,
    operator,
    message: `Rule cannot evaluate: the value "${String(actual)}" from your data source is not a number. Expected a numeric value to check if it is ${opLabel} ${String(expected)}.`,
  };
}

function evaluateCondition(
  condition: { check: string; operator: string; value: unknown },
  data: unknown,
): { passed: boolean; actualValue: unknown; typeMismatch?: { actual: string; expected: string; operator: string; message: string } } {
  let value: unknown;
  if (data != null && typeof data === 'object' && !Array.isArray(data)) {
    const nested = getNestedValue(data, condition.check);
    value = nested !== undefined ? nested : data;
  } else {
    value = data;
  }
  const passed = compare(value, condition.operator, condition.value);
  const typeMismatch = !passed
    ? detectTypeMismatch(value, condition.operator, condition.value)
    : undefined;
  return { passed, actualValue: value, typeMismatch };
}
```

Where the skipped execution is recorded (line 347-353), include typeMismatch in conditionData:
```typescript
conditionData: result.typeMismatch
  ? { value: conditionData, typeMismatch: result.typeMismatch }
  : conditionData,
```

Note: This creates a polymorphic `conditionData` shape (raw value vs `{ value, typeMismatch }`) only for the "skipped" execution path. The success/failure paths store raw conditionData unchanged. Frontend code that reads `conditionData` must handle both shapes — addressed in Phase 1.9 below.

#### 8. Add logger.warn for type mismatches in worker-main
**File**: `apps/api/src/worker-main.ts`
**Changes**: After evaluateCondition returns, log if there's a type mismatch

```typescript
if (result.typeMismatch) {
  logger.warn({ ruleId, typeMismatch: result.typeMismatch }, 'Condition type mismatch — rule cannot evaluate correctly');
}
```

#### 9. Frontend: Type guard utility for polymorphic conditionData
**File**: `apps/web/src/lib/type-guards.ts` (create if needed, or add to existing utils)
**Changes**: Add typed guard functions for the polymorphic `conditionData` and `actionResult` shapes. These are needed because both fields are typed as `unknown` in the `EvaluationRow` interface.

```typescript
interface TypeMismatchData {
  value: unknown;
  typeMismatch: { actual: string; expected: string; operator: string; message: string };
}

export function hasTypeMismatch(data: unknown): data is TypeMismatchData {
  return (
    data != null &&
    typeof data === 'object' &&
    'typeMismatch' in data &&
    typeof (data as Record<string, unknown>).typeMismatch === 'object'
  );
}

export function hasUnresolvedVars(data: unknown): data is { _unresolvedVars: string[] } {
  return (
    data != null &&
    typeof data === 'object' &&
    '_unresolvedVars' in data &&
    Array.isArray((data as Record<string, unknown>)._unresolvedVars)
  );
}
```

These guards provide both runtime safety and TypeScript narrowing — no `as unknown as` casts needed in JSX.

#### 10. Frontend: Distinguish "Type mismatch" from "Condition not met" in evaluation history
**File**: `apps/web/src/components/rules/evaluation-history.tsx`
**Changes**: Update the row summary logic (around line 109) to detect typeMismatch in conditionData and show a distinct label. Import the `hasTypeMismatch` guard.

```typescript
import { hasTypeMismatch } from '@/lib/type-guards';

// Row summary — when conditionResult === false:
const statusText = hasTypeMismatch(ev.conditionData) ? 'Type error' : 'Condition not met';
```

**Expanded detail section** (around line 148-149): When conditionData contains `typeMismatch`, render a styled warning INSTEAD OF raw JSON (suppress the JSON dump to avoid showing both).

```typescript
{hasTypeMismatch(ev.conditionData) ? (
  <div className="rounded-md bg-warning/5 border border-warning/20 p-3 text-2xs">
    <p className="font-medium text-warning">{ev.conditionData.typeMismatch.message}</p>
    <p className="mt-1 text-content-tertiary">
      Check that your condition uses a numeric field, or change the operator to "contains" for text comparisons.
    </p>
  </div>
) : ev.conditionData != null ? (
  <p className="text-2xs text-content-tertiary">
    Condition data: {JSON.stringify(ev.conditionData)}
  </p>
) : null}
```

This ensures the JSON dump is suppressed when the amber callout is shown — users see one or the other, never both.

#### 11. Frontend: Add typeMismatch branch to condition-result-row (policies view)
**File**: `apps/web/src/components/policies/condition-result-row.tsx`
**Changes**: Add a new branch for typeMismatch rendering, following the existing `dataUnavailable` pattern. Import `AlertCircle` from lucide-react.

```typescript
import { AlertCircle } from 'lucide-react';

// New branch alongside existing dataUnavailable check:
if (result.typeMismatch) {
  return (
    <div className="flex items-center gap-2 text-warning">
      <AlertCircle className="h-3.5 w-3.5" aria-label="Type mismatch error" />
      <span className="text-2xs">{result.typeMismatch.message}</span>
    </div>
  );
}
```

Visual treatment:
- Icon: `AlertCircle` (from lucide-react) in `text-warning` (semantic token), distinct from red X (fail) and `AlertTriangle` (data unavailable)
- `aria-label="Type mismatch error"` for screen readers — distinct announcement from "Failed" or "Data unavailable"
- Uses `text-warning` design token (not hardcoded `text-amber-500`) for theming consistency

#### 12. Frontend: Add typeMismatch rendering to global logs page
**File**: `apps/web/src/app/(dashboard)/logs/page.tsx`
**Changes**: In the `ExpandedDetail` component (around line 121-136), add detection and rendering of `typeMismatch` from `conditionData`. This follows the existing pattern for `timeSkipReason` at line 410.

```typescript
import { hasTypeMismatch } from '@/lib/type-guards';

// In ExpandedDetail, where conditionData is rendered:
{hasTypeMismatch(entry.conditionData) ? (
  <div className="rounded-md bg-warning/5 border border-warning/20 p-3 text-2xs">
    <p className="font-medium text-warning">{entry.conditionData.typeMismatch.message}</p>
    <p className="mt-1 text-content-tertiary">
      Check that your condition uses a numeric field, or change the operator to "contains" for text comparisons.
    </p>
  </div>
) : entry.conditionData != null ? (
  <p className="text-2xs text-content-tertiary">
    {JSON.stringify(entry.conditionData)}
  </p>
) : null}
```

Also add a badge in the row summary (alongside the existing status badges) when typeMismatch is detected:
```typescript
{hasTypeMismatch(entry.conditionData) && (
  <span className="text-2xs text-warning font-medium">Type error</span>
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `condition.service.spec.ts`:
  - `compare('hello', 'gt', 5)` returns `false` (NaN guard)
  - `detectTypeMismatch('hello', 'gt', 5)` returns typeMismatch object
  - `compare(42, 'gt', 10)` returns `true` (normal numeric)
  - `compare('42', 'gt', '10')` returns `true` (string numbers coerce fine)
  - `detectTypeMismatch(42, 'gt', 10)` returns `undefined` (no mismatch)
  - `compare(NaN, 'lte', 100)` returns `false`
  - `detectTypeMismatch(NaN, 'lte', 100)` returns typeMismatch object
  - `evaluate()` propagates `typeMismatch` to ConditionResult when NaN
  - `evaluate()` omits `typeMismatch` when comparison is valid
  - `evaluateGroup()` includes `typeMismatch` in ConditionEvalResult and message
  - `evaluateGroup()` does NOT include `typeMismatch: undefined` in serialized results (conditional spread)

#### Integration Tests:
- Worker-main `evaluateCondition()`:
  - Non-numeric string returns `{ passed: false, typeMismatch: {...} }`
  - Valid numeric string returns `{ passed: true/false, typeMismatch: undefined }`

### Success Criteria:

#### Automated Verification:
- [ ] All existing condition.service tests still pass
- [ ] New NaN guard tests pass
- [ ] TypeScript compiles without errors (ConditionResult type change is additive)
- [ ] ESLint passes
- [ ] Frontend compiles with new typeMismatch rendering branches (evaluation-history, condition-result-row, logs page)
- [ ] Type guard functions compile and narrow types correctly

#### Manual Verification:
- [ ] Rule with numeric condition + non-numeric data shows "Type error" in evaluation history (not "Condition not met")
- [ ] Same "Type error" badge appears on global `/logs` page for affected executions
- [ ] Expanded execution detail shows amber callout with human-readable message (not JSON dump)
- [ ] JSON dump is suppressed when callout is shown (not both displayed)
- [ ] Policy evaluations in `/policies` show typeMismatch via condition-result-row
- [ ] Screen reader announces "Type mismatch error" distinctly from "Failed"
- [ ] Existing rules with valid numeric data continue showing "Condition not met" as before
- [ ] Historical executions (before fix) still render correctly (no typeMismatch in data = old behavior)

---

## Phase 2: Unresolved Template Placeholders

### Overview
Replace unresolved `{{...}}` template variables with `[unavailable]` in both `action.service.ts` and `worker-main.ts`. Track which variables failed using local scope (not instance state — ActionService is a singleton), store them in execution metadata, and surface them in the execution detail view.

### Implementation:

#### 1. Fix ActionService — use functional approach (no instance state)
**File**: `apps/api/src/modules/engine/action.service.ts`
**Changes**: Return `[unavailable]` instead of raw match. Track unresolved vars via local variables passed through the call stack — NOT as instance-level mutable state (ActionService is `@Injectable()` singleton, concurrent calls would race).

```typescript
@Injectable()
export class ActionService {
  resolveTemplates(
    params: Record<string, unknown>,
    context: TemplateContext,
  ): { resolved: Record<string, unknown>; unresolvedVars: string[] } {
    const unresolvedVars: string[] = [];
    const resolved = this.resolveObject(params, context, unresolvedVars);
    return { resolved, unresolvedVars };
  }

  private resolveObject(
    params: Record<string, unknown>,
    context: TemplateContext,
    unresolvedVars: string[],
  ): Record<string, unknown> {
    const resolved: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(params)) {
      if (typeof value === 'string') {
        resolved[key] = this.resolveString(value, context, unresolvedVars);
      } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        resolved[key] = this.resolveObject(
          value as Record<string, unknown>,
          context,
          unresolvedVars,
        );
      } else {
        resolved[key] = value;
      }
    }
    return resolved;
  }

  private resolveString(
    template: string,
    context: TemplateContext,
    unresolvedVars: string[],
  ): string {
    return template.replace(/\{\{([^}]+)\}\}/g, (match, path: string) => {
      const value = this.getContextValue(path.trim(), context);
      if (value === undefined) {
        unresolvedVars.push(path.trim());
        return '[unavailable]';
      }
      return String(value);
    });
  }

  private getContextValue(path: string, context: TemplateContext): unknown {
    const keys = path.split('.');
    let current: unknown = context;
    for (const key of keys) {
      if (current == null || typeof current !== 'object') return undefined;
      current = (current as Record<string, unknown>)[key];
    }
    return current;
  }
}
```

**Design rationale**: Using a local `unresolvedVars` array passed through the call stack avoids race conditions on the singleton. The earlier plan used `this.unresolvedVars` instance state which would be clobbered by concurrent requests.

#### 2. Update ALL call sites of ActionService.resolveTemplates()

**File**: `apps/api/src/modules/engine/executor.service.ts` (~line 235)
**Changes**: Destructure new return type, log warning. Then after action execution completes, enrich the actionResult stored in the execution record.

```typescript
const { resolved: resolvedParams, unresolvedVars } = this.actionService.resolveTemplates(actionConfig.params, templateContext);
if (unresolvedVars.length > 0) {
  this.logger.warn({ ruleId, unresolvedVars }, 'Template variables could not be resolved');
}

// ... after executeAction returns actionResult:
// Pass enriched result to executionsService.complete():
const actionResultToStore = unresolvedVars.length > 0
  ? { ...(typeof actionResult === 'object' && actionResult != null ? actionResult : { result: actionResult }), _unresolvedVars: unresolvedVars }
  : actionResult;

// In the .complete() call, replace actionResult with actionResultToStore:
await this.executionsService.complete(execution.id, 'success', { actionResult: actionResultToStore });
```

**File**: `apps/api/src/modules/rules/rules.controller.ts` (line 540-563)
**Changes**: Update test-rule usage. The `test()` method returns `{ message, steps, success }`. Include `unresolvedVars` alongside these fields so the frontend can display which variables would fail.

```typescript
const { resolved: resolvedParams, unresolvedVars } = this.actionService.resolveTemplates(actionConfig.params, templateContext);
// ... existing test execution logic ...
// At the return statement (line 563):
return { message: '...', steps, success: resultData.success, unresolvedVars };
```

**File**: `apps/api/src/modules/rules/rules.controller.test.ts` (line ~240)
**Changes**: Update mock return value to match new shape

```typescript
mockActionService.resolveTemplates.mockReturnValue({ resolved: { channel: 'test', message: 'hi' }, unresolvedVars: [] });
```

**File**: `apps/api/src/modules/engine/action.service.test.ts` (all 9 test cases)
**Changes**: All tests must destructure `.resolved` from return value. The "preserves unresolved variables" test (line 46-49) must update its assertion from `'Value is {{unknown.path}}'` to `'Value is [unavailable]'` and also verify `unresolvedVars` contains `'unknown.path'`.

```typescript
// Before:
const resolved = service.resolveTemplates(params, context);
expect(resolved.msg).toBe('Value is {{unknown.path}}');

// After:
const { resolved, unresolvedVars } = service.resolveTemplates(params, context);
expect(resolved.msg).toBe('Value is [unavailable]');
expect(unresolvedVars).toEqual(['unknown.path']);
```

#### 3. Fix worker-main.ts resolveTemplates() — functional approach
**File**: `apps/api/src/worker-main.ts`
**Changes**: Return `[unavailable]` instead of `match`; use local array

```typescript
function resolveTemplates(
  params: Record<string, unknown>,
  context: Record<string, unknown>,
): { resolved: Record<string, unknown>; unresolvedVars: string[] } {
  const unresolvedVars: string[] = [];
  const resolved: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(params)) {
    if (typeof val === 'string') {
      resolved[key] = val.replace(/\{\{([^}]+)\}\}/g, (match, path: string) => {
        const keys = path.trim().split('.');
        let current: unknown = context;
        for (const k of keys) {
          if (current == null || typeof current !== 'object') {
            unresolvedVars.push(path.trim());
            return '[unavailable]';
          }
          current = (current as Record<string, unknown>)[k];
        }
        if (current === undefined) {
          unresolvedVars.push(path.trim());
          return '[unavailable]';
        }
        return String(current);
      });
    } else if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
      const nested = resolveTemplates(val as Record<string, unknown>, context);
      resolved[key] = nested.resolved;
      unresolvedVars.push(...nested.unresolvedVars);
    } else {
      resolved[key] = val;
    }
  }
  return { resolved, unresolvedVars };
}
```

#### 4. Update worker-main.ts call site + store in execution record
**File**: `apps/api/src/worker-main.ts` (around line 403)
**Changes**: Destructure, log, and include unresolvedVars in actionResult. Explicitly update the DB `.set()` call at line 417.

```typescript
// Line 403 — replace current resolveTemplates call:
const { resolved: resolvedParams, unresolvedVars } = resolveTemplates(actionConfig.params, templateContext);
if (unresolvedVars.length > 0) {
  logger.warn({ ruleId, unresolvedVars }, 'Template variables could not be resolved — replaced with [unavailable]');
}

// Line 410 — actionProvider.executeAction uses resolvedParams (unchanged, alias works)

// After line 411 (actionResult received), enrich before storing:
const actionResultToStore = unresolvedVars.length > 0
  ? { ...(typeof actionResult === 'object' && actionResult != null ? actionResult : { result: actionResult }), _unresolvedVars: unresolvedVars }
  : actionResult;

// Line 417 — in the db.update(executions).set() call, replace:
//   actionResult,
// with:
//   actionResult: actionResultToStore,
```

#### 5. Frontend: surface unresolvedVars in execution detail
**File**: `apps/web/src/components/rules/evaluation-history.tsx` (ExpandedDetail section)
**Changes**: When actionResult contains `_unresolvedVars`, render a warning. Use the `hasUnresolvedVars` type guard from Phase 1, step 9.

```typescript
import { hasUnresolvedVars } from '@/lib/type-guards';

// In ExpandedDetail, after actionResult rendering:
{hasUnresolvedVars(ev.actionResult) && (
  <div className="rounded-md bg-warning/5 border border-warning/20 p-3 text-2xs">
    <p className="font-medium text-warning">
      {ev.actionResult._unresolvedVars.length} template variable{ev.actionResult._unresolvedVars.length > 1 ? 's' : ''} could not be resolved
    </p>
    <p className="mt-1 text-content-tertiary">
      Variables: {ev.actionResult._unresolvedVars.join(', ')}. The notification was sent with placeholder text. Edit your rule's action template to fix this.
    </p>
  </div>
)}
```

**File**: `apps/web/src/app/(dashboard)/logs/page.tsx` (ExpandedDetail section)
**Changes**: Same pattern — surface unresolvedVars in the global logs view.

```typescript
import { hasUnresolvedVars } from '@/lib/type-guards';

{hasUnresolvedVars(entry.actionResult) && (
  <div className="rounded-md bg-warning/5 border border-warning/20 p-3 text-2xs">
    <p className="font-medium text-warning">
      {entry.actionResult._unresolvedVars.length} template variable{entry.actionResult._unresolvedVars.length > 1 ? 's' : ''} could not be resolved
    </p>
    <p className="mt-1 text-content-tertiary">
      Variables: {entry.actionResult._unresolvedVars.join(', ')}
    </p>
  </div>
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `action.service.spec.ts` (all 9 existing tests updated + new ones):
  - Template with valid path resolves correctly; `unresolvedVars` is empty
  - Template with invalid path returns `[unavailable]` in output
  - `unresolvedVars` array contains the failed path
  - Nested object templates resolve recursively
  - Multiple unresolved vars all tracked
  - Concurrent calls don't interfere (test two resolveTemplates calls with different contexts produce independent unresolvedVars)

#### Integration Tests:
- Worker resolveTemplates with missing context keys returns `[unavailable]`
- Logger.warn called when unresolved vars exist

### Success Criteria:

#### Automated Verification:
- [ ] All 9 existing action.service tests pass (with updated destructuring + assertion changes)
- [ ] Mock in `rules.controller.test.ts` updated and test passes
- [ ] New tests for `[unavailable]` fallback and unresolvedVars tracking pass
- [ ] Concurrent-call test passes (no shared state)
- [ ] TypeScript compiles (all call sites updated)
- [ ] ESLint passes

#### Manual Verification:
- [ ] Rule execution with missing template context shows `[unavailable]` in action result, not raw `{{...}}`
- [ ] Execution detail view shows amber warning with specific unresolved variable names
- [ ] Warning log entry appears with the specific unresolved variable paths
- [ ] Test-rule response includes `unresolvedVars` array

---

## Phase 3: Invalid Date to DB

### Overview
Validate date parameters in `account.controller.ts` before passing to DB queries. Return a structured 400 error with clear message and recovery hint.

### Implementation:

#### 1. Add date validation in getSecurityEvents
**File**: `apps/api/src/modules/account/account.controller.ts`
**Changes**: Validate `beforeParam` before creating Date object. Include `recoveryHint` per AppException convention.

```typescript
@Get('security-events')
@UseGuards(JwtGuard)
async getSecurityEvents(
  @Req() req: AuthenticatedRequest,
  @Query('limit') limitParam?: string,
  @Query('before') beforeParam?: string,
  @Query('period') period?: string,
) {
  const limit = Math.min(Math.max(Number(limitParam) || 20, 1), 50);
  let before: Date | undefined;
  if (beforeParam) {
    const parsed = new Date(beforeParam);
    if (isNaN(parsed.getTime())) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'The date provided could not be understood. Use a format like 2026-01-15 or 2026-01-15T00:00:00Z.',
        status: HttpStatus.BAD_REQUEST,
        details: { field: 'before', value: beforeParam },
        recoveryHint: 'Try refreshing the page. If the problem persists, clear your browser URL and reload.',
      });
    }
    before = parsed;
  }
  return this.accountService.getSecurityEvents(
    req.user.userId,
    req.user.orgId,
    { limit, before, period },
  );
}
```

Note: The `code` field uses the string literal `'VALIDATION_FAILED'` which satisfies the `ErrorCode` TypeScript type via literal type checking. This is consistent with existing codebase convention (all 37+ files using AppException use string literals, not the `ErrorCode` constant import).

#### 2. Ensure AppException and HttpStatus are imported
**File**: `apps/api/src/modules/account/account.controller.ts`
**Changes**: Add import if not already present

```typescript
import { AppException } from '../../common/app-exception';
import { HttpStatus } from '@nestjs/common';
```

#### 3. Frontend: show error state instead of silently swallowing
**File**: `apps/web/src/components/settings/security-activity.tsx`
**Changes**: The existing error handler (`catch { }`) should surface the error to the user, not silently show empty state. Note: the `before` param is set programmatically from `lastEvent.createdAt`, so this error only fires if there's a frontend bug or corrupted data — but silent empty state is worse than showing an error.

Add error state and render it:
```typescript
// Add state:
const [error, setError] = useState<string | null>(null);

// In the fetch catch block:
catch (err) {
  setError('Failed to load security events. Try refreshing the page.');
}

// In the JSX, above the events list:
{error && (
  <p className="text-2xs text-destructive">{error}</p>
)}
```

Note: This is a low-probability path (the `before` param is set programmatically, so a 400 only occurs with corrupted data or direct API manipulation), but displaying an error is always better than a misleading empty state.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `account.controller.spec.ts`:
  - Valid ISO date string passes validation
  - `"foobar"` throws AppException with VALIDATION_FAILED code and recoveryHint
  - `undefined` beforeParam skips validation (no error)
  - `"2026-13-45"` throws if `getTime()` returns NaN

### Success Criteria:

#### Automated Verification:
- [ ] Unit test confirms 400 response for invalid dates
- [ ] Response includes `recoveryHint` field
- [ ] TypeScript compiles
- [ ] ESLint passes

#### Manual Verification:
- [ ] `GET /account/security-events?before=foobar` returns 400 with clear message
- [ ] `GET /account/security-events?before=2026-01-15` works normally
- [ ] Frontend shows error message (not empty state) when API returns 400

---

## Phase 4: Negative Pagination Limits

### Overview
Fix `notifications.controller.ts` delivery-log endpoint to use proper clamping that rejects negative limits AND preserves the existing offset upper bound.

### Implementation:

#### 1. Fix delivery-log pagination
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: Replace hand-parsed pagination with properly clamped values at line 326-327. Preserve the existing max-200 offset cap.

```typescript
@Get('delivery-log')
async getDeliveryLog(
  @Req() req: AuthenticatedRequest,
  @Query() query: { limit?: string; offset?: string; triggerType?: string },
) {
  const { orgId } = req.user;
  const limit = Math.min(Math.max(Number(query.limit) || 20, 1), 50);
  const offset = Math.min(Math.max(Number(query.offset) || 0, 0), 200);
  // ... rest unchanged
}
```

The key fixes:
- **Limit**: `Math.max(..., 1)` ensures minimum of 1. `Number("-5")` is truthy so `|| 20` doesn't trigger, but `Math.max(-5, 1)` = 1. Then `Math.min(..., 50)` caps at 50.
- **Offset**: `Math.max(..., 0)` clamps negatives to 0. `Math.min(..., 200)` preserves the existing upper bound (preventing unbounded pagination skip).

Note: The frontend `delivery-log.tsx` uses a `PAGE_SIZE = 20` constant and increments offset by that value — it never sends negative values. This fix is purely defensive against direct API manipulation or corrupted URLs.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `notifications.controller.spec.ts`:
  - `limit="-5"` results in limit of 1 (clamped to min)
  - `limit="0"` results in limit of 20 (falsy, uses default via `|| 20`)
  - `limit="100"` results in limit of 50 (capped to max)
  - `offset="-10"` results in offset of 0 (clamped to min)
  - `offset="500"` results in offset of 200 (capped to max)
  - `limit="25"` results in limit of 25 (valid passthrough)

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for all edge cases including offset upper bound
- [ ] TypeScript compiles
- [ ] ESLint passes

#### Manual Verification:
- [ ] `GET /notifications/delivery-log?limit=-5` returns valid results (uses limit 1)
- [ ] `GET /notifications/delivery-log?offset=500` returns results at offset 200 (capped)
- [ ] Normal pagination continues to work

---

## Phase 5: parseInt Regex — Null for Unknown

### Overview
Change the digest item count parsing to return `null` when the regex doesn't match, instead of `0`. Update the return type, the `DigestStatusData` interface, and verify frontend handles null gracefully.

### Implementation:

#### 1. Fix regex parsing logic
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: At line 908, return `null` instead of `0` when regex fails

```typescript
const history = historyRows.map((row) => {
  const match = row.body.match(/(\d+)\s+(?:item|notification|update)/i)?.[1]
    ?? row.body.match(/^(\d+)/)?.[1];
  return {
    sentAt: row.createdAt.toISOString(),
    itemCount: match ? parseInt(match, 10) : null,
  };
});
```

#### 2. Update return type
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Update the `getDigestStatus` return type signature

```typescript
async getDigestStatus(
  userId: string,
  orgId: string,
): Promise<{
  lastSentAt: string | null;
  nextScheduledHour: number;
  hasDigestPreference: boolean;
  pendingItemCount: number;
  orgTimezone: string;
  history: Array<{ sentAt: string; itemCount: number | null }>;
}> {
```

#### 3. Update DigestStatusData interface
**File**: `apps/web/src/components/settings/digest-status-card.tsx`
**Changes**: At line 18, update the interface type

```typescript
// In the DigestStatusData interface:
history: Array<{ sentAt: string; itemCount: number | null }>;
```

#### 4. Update notifications-tab.tsx interface
**File**: `apps/web/src/components/settings/notifications-tab.tsx` (line ~100)
**Changes**: Update the type declaration that also references this shape

```typescript
history: Array<{ sentAt: string; itemCount: number | null }>;
```

#### 5. Update frontend rendering to handle null distinctly
**File**: `apps/web/src/components/settings/digest-status-card.tsx`
**Changes**: At line 268, differentiate null (unknown) from 0 (genuinely empty)

```typescript
<span>
  {entry.itemCount != null
    ? entry.itemCount > 0
      ? `${entry.itemCount} ${entry.itemCount === 1 ? 'item' : 'items'}`
      : 'Empty'
    : 'Sent'}
</span>
```

This renders three states:
- `itemCount > 0` → "5 items" (known count)
- `itemCount === 0` → "Empty" (genuinely zero — defensive only; empty digests are not sent in practice, but handles edge cases like manual DB edits)
- `itemCount === null` → "Sent" (delivered but count unknown)

Label rationale: "Sent" was chosen over alternatives like "--" or "count unavailable" because it communicates the key fact (digest was delivered) without introducing technical jargon. The null/0 distinction is preserved in the data layer for future analytics; the UI communicates the user-relevant signal.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `notifications.service.spec.ts`:
  - Body "5 items in your digest" → `itemCount: 5`
  - Body "Your daily digest is ready" (no number) → `itemCount: null`
  - Body "0 notifications bundled" → `itemCount: 0` (genuinely zero)
  - Body "12 updates for today" → `itemCount: 12`

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [ ] TypeScript compiles (frontend `DigestStatusData` interface + notifications-tab type both updated)
- [ ] ESLint passes (parseInt is within a NaN-safe flow — match is verified non-null before parseInt)

#### Manual Verification:
- [ ] Digest status card renders "Sent" for entries where regex doesn't match
- [ ] Entries with actual counts still display correctly
- [ ] "Empty" renders for genuinely 0-count entries (edge case)

---

## Testing Strategy

Tests are written alongside each phase (TDD approach):

| Phase | Test File | What's Verified |
|-------|-----------|-----------------|
| 1 | `condition.service.spec.ts` | NaN detection, detectTypeMismatch, propagation |
| 2 | `action.service.test.ts` | `[unavailable]` fallback, unresolvedVars tracking, no race |
| 2 | `rules.controller.test.ts` | Mock return value updated |
| 3 | `account.controller.spec.ts` | Date validation 400 response with recoveryHint |
| 4 | `notifications.controller.spec.ts` | Negative limit clamping + offset upper bound |
| 5 | `notifications.service.spec.ts` | Null vs 0 item count distinction |

## Performance Considerations

- **detectTypeMismatch()**: Only runs when `compare()` returns `false` — cold path. Adds one `Number()` + `isNaN()` check. Negligible.
- **Template resolution**: The `[unavailable]` path is the failure case; the happy path is unchanged.
- **No new DB queries**: All fixes operate on data already in memory.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | N/A — no batch DB operations added |
| QR-002: All queries must have limits | No | N/A — no new queries added |
| QR-003: No raw parseInt without validation | Yes | Phase 5 wraps parseInt in a null-check (`match ? parseInt(match, 10) : null`). Phase 4 uses `Number() + Math.max/min` pattern. |
| QR-004: JSONB typed access | No | N/A — conditionData is already typed as jsonb |
| QR-005: Rate limiting fail closed | No | N/A |
| QR-006: Dedup TTL | No | N/A |
| QR-007: Token format validation | No | N/A |
| QR-008: Public endpoint rate limiting | No | N/A |
| QR-009: Fire-and-forget error logging | No | N/A — no new fire-and-forget added |
| QR-010: Loops must have timeouts | No | N/A |
| QR-011: DB commit before fallible side-effects | No | N/A |
| QR-012: No hardcoded enum strings | No | N/A — Phase 3 uses string literal `'VALIDATION_FAILED'` which satisfies the `ErrorCode` TypeScript type via literal checking. This follows existing codebase convention (all 37+ AppException usages use string literals). |
| QR-013: Use centralized config | No | N/A — no new env vars |
| QR-014: Never conflate distinct states | Yes | Phase 5 distinguishes "0 items" from "unknown" using null. Phase 1 distinguishes "condition not met" from "type mismatch" using typeMismatch field + distinct frontend rendering. |
| QR-015: Bulk-load before loop | No | N/A |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | Phase 5: parseInt is guarded by null-check on regex match. Phase 4: uses Number() not parseInt. |
| `tinyops/no-unbounded-query` | QR-002 | No new queries added. |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | No await in loops added. |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | No new Maps added. |
| `no-restricted-syntax` (process.env) | QR-013 | No process.env usage. |
| `no-restricted-syntax` (empty catch) | QR-009 | No empty catch blocks. |

## Changelog

**Include entry:** Yes
**Reason:** These are significant bug fixes that affect core user-facing functionality (rule evaluation, notifications, audit logs). Users would have noticed rules silently not triggering and raw template syntax in messages.
**Category:** fix
**Draft title:** "Fix silent validation failures in rule engine, notifications, and audit logs"
**Draft summary:** "Rules with type mismatches now report diagnostic errors instead of silently passing. Notification templates show [unavailable] instead of raw {{variable}} syntax. Invalid date parameters return clear 400 errors."

## Known Limitations / Follow-up Issues

These are acknowledged gaps that are intentionally out of scope for this fix. Each will get its own GitHub issue:

1. **No proactive notification for recurring type mismatches**: When a rule has N consecutive type-mismatch evaluations, the user is not proactively notified. They must check the evaluation history manually. Follow-up: trigger a "rule health degraded" notification after 3+ consecutive type mismatches, using the existing `notificationTriggersQueue` pattern.

2. **`[unavailable]` appears as raw text in external notifications**: Recipients in Slack/email/GitHub see the literal text `[unavailable]` with no context. This is better than raw `{{variable}}` but still looks unpolished to external viewers. Follow-up: make the fallback text configurable per action template, or suppress delivery entirely when >50% of variables are unresolved.

3. **Smart currency coercion**: Values like `"$1,234"` still fail numeric comparisons (detected as NaN). A follow-up issue should add opt-in locale-aware coercion with explicit documentation of supported formats.

4. **Historical execution records**: Executions that occurred before this fix have no `typeMismatch` in their conditionData. The frontend handles this gracefully (falls through to existing behavior), but users reviewing old evaluations won't get the diagnostic info. No backfill needed.

## Migration Notes

No database migration required. All changes are:
- Type additions (additive, backward-compatible)
- Logic fixes within existing code paths
- New fields in JSONB columns (schema-less, no migration needed)
- Frontend renders handle both old data (no typeMismatch) and new data gracefully

## References

- Original ticket: GitHub issue #430
- Related issues: #302 (parseInt validation), #411 (NaN in stripe/approvals), #367 (input validation gaps)
- Existing patterns: `limitOffsetSchema` (packages/shared/src/validation/pagination-schema.ts), `AppException` (apps/api/src/common/app-exception.ts)
- Frontend components: `apps/web/src/components/settings/digest-status-card.tsx`, `apps/web/src/components/rules/evaluation-history.tsx`, `apps/web/src/components/policies/condition-result-row.tsx`, `apps/web/src/app/(dashboard)/logs/page.tsx`
