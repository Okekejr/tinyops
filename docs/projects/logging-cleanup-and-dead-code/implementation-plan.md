## AI Context Summary

- **Purpose**: Standardize error handling, logging, and validation across the monorepo; remove dead code; add frontend error boundaries and centralized error formatting
- **Use When**: Implementing issues #143 and #144
- **Key Components**: GlobalExceptionFilter, validate() helper, Pino logger, usePoll hook, ApiError class, Zod schemas, error.tsx/not-found.tsx boundaries
- **Critical Dependencies**: Pino (already installed), Zod (already installed), NestJS exception classes, Sonner toast library
- **Common Patterns**: Zod schema validation via `validate()` helper, Pino structured logging via `logger.child()`, NestJS HttpException subclasses
- **Related Files**: `.context/reviews-143-144.md`, `packages/shared/src/validation/`, `apps/api/src/common/`

# Error Handling, Logging & Validation Standardization

**Issues:** #143, #144
**Branch:** `feature/logging-cleanup-and-dead-code`
**Review round:** R3 — all findings addressed

## Skills To Be Used

- **manage-tests**: Use when implementing test files (Phase 1, Phase 2, Phase 4)

## Overview

Three cross-cutting concerns — logging, error handling, and validation — are implemented inconsistently across the codebase. The most urgent problem is a security vulnerability: the `GlobalExceptionFilter` leaks raw `Error.message` strings to clients, exposing internal details like `"STRIPE_SECRET_KEY is required"` and `"Integration bridge not configured"`. Additionally, dead code and type mismatches from issue #144 need cleanup.

This plan covers four phases: security fixes, frontend error UX, hygiene cleanup, and validation standardization. Nothing is deferred.

## Current State Analysis

### Key Discoveries:

**Error handling (3 patterns):**
- `HttpException` subclasses (BadRequestException, NotFoundException, etc.) — dominant pattern, ~60 instances
- Plain `new Error()` — 23 instances across providers, worker-main, billing, credential-encryption. These bypass `GlobalExceptionFilter` and leak `exception.message` directly to client responses (`exception-filter.ts:33`)
- The frontend displays these verbatim via `toast.error((e as Error).message)` — ~25 occurrences across 13+ files

**Logging (3 approaches):**
- Pino logger (`common/logger.ts`) — used in `main.ts`, `worker-main.ts`, `exception-filter.ts`. Structured, has serializers. This is the correct choice.
- NestJS `Logger` — used in only 3 files: `enforcement.service.ts:26`, `overrides.service.ts:10`, `policy-webhook.controller.ts:12`
- `console.warn/error/log` — used in `billing.service.ts:380`, `rule-executor.worker.ts:25`, `stale-execution-cleanup.worker.ts:20,27`, `reconcile-payment-status.ts` (script)

**Validation (3 approaches):**
- Zod via `validate()` helper — used only in `policies.controller.ts` (lines 64, 82). Schemas exist in `packages/shared/src/validation/`
- Manual `BadRequestException` throws — `overrides.controller.ts:21-43` (inline regex + type guards, one error at a time)
- Unsafe `as string` casting — `rules.controller.ts:238-240` (no runtime validation)

**Dead code (issue #144):**
- `WebhookDeliveryFilters` interface (`webhook-delivery.ts:23-28`) — defined, never imported in application code (referenced only in `docs/projects/generic-webhook-triggers/implementation-plan.md`)
- `'test'` in `ExecutionMode` (`execution.ts:3`) — backend only produces `'live' | 'shadow'`
- `requestBodySize: number` in TS type vs nullable DB column (`webhook-deliveries.ts:23`)
- Redundant catch/re-throw in `org-scan.service.ts:133-139`
- `executions.controller.ts:31` returns `null` instead of throwing `NotFoundException`

**Design system tokens** (verified from `tailwind.config.ts` and `globals.css`):
- Text: `text-content-primary`, `text-content-secondary`, `text-content-tertiary` (NOT `text-foreground`, `text-muted-foreground`)
- Error: `bg-danger/10`, `text-danger` (NOT `bg-red-500/10`, `text-red-500`)
- Surface: `bg-surface-tertiary` (NOT `bg-muted`)
- Existing error state pattern: `min-h-[400px] gap-4`, icon `h-6 w-6` inside `h-12 w-12 rounded-xl` container, `RefreshCw` icon, `variant="secondary"` button (see `dashboard/page.tsx:79-93`)

**Brand voice** (from `.context/brand-identity.md`):
- "Direct, technical, no fluff. Explain what happened, not how to feel about it."
- No first-person plural ("we", "our"). No hedging. Example: "3 policies active" not "Awesome! You're protected!"

## What We're NOT Doing

- Migrating the Pino logger to a DI-injectable service (would require touching every module's providers array)
- Adding Sentry or external error tracking (separate initiative)
- Changing the API response envelope structure for HttpException responses (already works correctly)
- Adding error.tsx boundaries for non-dashboard routes (login, signup, invite — these are simpler flows)
- Migrating `setConnectError/setTestError((e as Error).message)` in onboarding components (`onboarding-scan-flow.tsx`, `pack-onboarding.tsx`, `quick-start-flow.tsx`, `custom-rule-onboarding.tsx`, `pack-scan-reveal.tsx`, `pr-health/onboarding/page.tsx`). These are one-time setup flows where the raw provider error messages (e.g., "GitHub token does not have required permissions") are genuinely useful context for the user. Phase 1's backend sanitization ensures no truly dangerous messages reach the client. Onboarding error formatting can be addressed in a future onboarding UX pass.
- Migrating YAML parse error display in `rules/[id]/page.tsx:403` (`setSaveError((parseErr as Error).message)`) — these are developer-facing syntax errors where showing the raw parse output (line numbers, syntax issues) is the correct UX

## Implementation Approach

Four sequential phases, each independently testable and deployable. Phase 1 is the security-critical fix. Phases build on each other: Phase 1 fixes backend errors, Phase 2 improves how the frontend presents them, Phase 3 cleans up logging and dead code, Phase 4 expands validation coverage.

---

## Phase 1: Security + Quick Fixes

### Overview
Fix the security vulnerability in the exception filter, fix the execution endpoint returning null, fix the nullable type mismatch, remove redundant dead code, and sanitize execution error storage.

### Implementation:

#### 1. Sanitize GlobalExceptionFilter
**File:** `apps/api/src/common/exception-filter.ts`
**Changes:** Never expose raw `Error.message` to clients. Generate a short request ID for support correlation. Log the full error server-side.

```typescript
// Add at top:
import { randomUUID } from 'crypto';

// Replace lines 32-35:
} else if (exception instanceof Error) {
  message = exception.message;
  logger.error({ err: exception, path: request.url }, 'Unhandled exception');
}

// With:
} else if (exception instanceof Error) {
  const requestId = randomUUID().slice(0, 8);
  message = 'An unexpected error occurred';
  details = { requestId };
  logger.error({ err: exception, path: request.url, requestId }, 'Unhandled exception');
}
```

Use `import { randomUUID } from 'crypto'` to match existing codebase convention (see `apps/api/src/modules/webhooks/webhook.service.ts:2`).

#### 1b. Update existing exception filter test
**File:** `apps/api/src/common/exception-filter.test.ts`
**Changes:** The existing test at lines 47-55 asserts `message: 'Something broke'` for plain Error throws. This must be updated to match the new sanitized behavior.

```typescript
// Replace lines 47-55:
it('handles generic Error as 500', () => {
  const { host, response } = createMockHost();
  filter.catch(new Error('Something broke'), host);
  expect(response.status).toHaveBeenCalledWith(500);
  expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
    statusCode: 500,
    message: 'An unexpected error occurred',
  }));
  const body = response.json.mock.calls[0][0];
  expect(body.details).toBeDefined();
  expect(body.details.requestId).toMatch(/^[0-9a-f]{8}$/);
});
```

Also update the timestamp test (lines 63-69) which uses `new Error('test')` — the message assertion there is fine since it only checks `timestamp`.

#### 2. Fix execution endpoint: return 404 instead of null
**File:** `apps/api/src/modules/executions/executions.controller.ts`
**Changes:** Replace `return null` (line 31) with `throw new NotFoundException('Execution not found')`

```typescript
// Replace lines 27-34:
@Get(':id')
async findOne(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
  const execution = await this.executionsService.findById(id);
  if (!execution || execution.orgId !== req.user.orgId) {
    throw new NotFoundException('Execution not found');
  }
  return execution;
}
```

Add `NotFoundException` to the `@nestjs/common` import.

#### 3. Fix requestBodySize nullable mismatch
**File:** `packages/shared/src/types/webhook-delivery.ts`
**Changes:** Change `requestBodySize: number` to `requestBodySize: number | null` (line 15)

The DB schema (`packages/db/src/schema/webhook-deliveries.ts:23`) defines `integer('request_body_size')` without `.notNull()`, so it's nullable. The TS type must match.

#### 4. Remove unused WebhookDeliveryFilters interface
**File:** `packages/shared/src/types/webhook-delivery.ts`
**Changes:** Delete lines 23-28 (the `WebhookDeliveryFilters` interface). Verified: no imports of this interface exist in application code. It is referenced in `docs/projects/generic-webhook-triggers/implementation-plan.md` (a planned feature doc), but that doc can re-define it when the feature is built. The generic-webhook-triggers feature has no active branch.

#### 5. Remove dead 'test' from ExecutionMode
**File:** `packages/shared/src/types/execution.ts`
**Changes:** Change line 3 from `'live' | 'shadow' | 'test'` to `'live' | 'shadow'`. Verified: no code sets `mode: 'test'` anywhere.

#### 6. Remove redundant catch/re-throw in org-scan.service.ts
**File:** `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes:** Remove the try/catch block at lines 133-139. Both branches throw the same error, making the entire block a no-op.

```typescript
// Replace lines 133-139:
let creds: Record<string, unknown>;
try {
  creds = await this.integrationsService.getCredentials(orgId, 'github');
} catch (e) {
  if (e instanceof NotFoundException) throw e;
  throw e;
}

// With:
const creds = await this.integrationsService.getCredentials(orgId, 'github');
```

#### 7. Sanitize execution error storage in worker-main.ts
**File:** `apps/api/src/worker-main.ts`
**Changes:** At line 317, `String(error)` stores raw error messages in the execution record (visible in frontend execution logs). Map known internal errors to user-friendly messages. Preserve raw error in logs AND in a structured field for admin debugging.

```typescript
// Replace lines 315-317:
error: String(error),

// With:
error: sanitizeExecutionError(error),
```

Add a helper function at the top of worker-main.ts:

```typescript
function sanitizeExecutionError(error: unknown): string {
  const raw = String(error);
  // Log the raw error so ops can correlate — the sanitized version is stored in the execution record
  logger.error({ rawError: raw }, 'Sanitizing execution error for storage');

  // Match specific patterns — order matters, check most specific first
  if (raw.includes('Integration') && raw.includes('not connected')) return 'Integration is not connected. Check your integrations in Settings.';
  if (raw.includes('Unknown provider')) return 'Rule references a provider that is not available. Edit the rule to fix the condition or action.';
  if (raw.includes('Token requires')) return 'Authentication token lacks required permissions. Reconnect the integration with the correct scopes.';
  if (raw.includes('ENCRYPTION_KEY') || raw.includes('STRIPE_SECRET_KEY')) return 'Server configuration error. Contact support.';
  if (raw.includes('Rate limit') || raw.includes('429')) return 'External API rate limit reached. The rule will retry on the next schedule.';
  if (raw.includes('timed out') || raw.includes('timeout')) return 'Operation timed out. The rule will retry on the next schedule.';

  // Generic fallback — log that we hit it so team knows about unmapped error patterns
  logger.warn({ rawError: raw }, 'Unmapped execution error pattern — consider adding a specific mapping');
  return 'Unexpected error during execution. Contact support if this persists.';
}
```

Pattern specificity: use compound checks (e.g., `'Integration' AND 'not connected'`) instead of single substring to avoid false positives (e.g., "Redis not connected" would NOT match).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **GlobalExceptionFilter**: Update existing test at `exception-filter.test.ts:47-55` to expect `"An unexpected error occurred"` with `requestId` in details. Add test that `HttpException` subclasses still pass their message through unchanged (already exists at line 22-31 — verify it still passes).
- **sanitizeExecutionError**: Test each known error pattern maps to the correct user-friendly message. Test compound matching (e.g., "Redis not connected" does NOT trigger integration message). Test unknown errors return the generic fallback and log a warning.
- **ExecutionsController.findOne**: Test that missing execution returns 404 status, not 200 with null.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api build` compiles without errors
- [ ] `pnpm --filter @tinyops/shared build` compiles without errors
- [ ] All existing tests pass (including updated `exception-filter.test.ts`)
- [ ] New unit tests for sanitizeExecutionError pass

#### Manual Verification:
- [ ] Trigger a plain Error throw (e.g., disconnect an integration, then trigger a rule) — response body shows "An unexpected error occurred" with requestId, not internal message
- [ ] Hit `GET /api/executions/:nonexistent` — returns 404, not 200 with null body
- [ ] Execution logs show sanitized error messages for known error patterns

---

## Phase 2: Frontend Error UX

### Overview
Create centralized error formatting, add error boundaries using the correct design tokens, fix unhandled error states across all UI components (not just policies), add stale-data awareness with visible UI treatment, and handle initial load failures.

### Implementation:

#### 1. Create centralized error formatting utility
**File (new):** `apps/web/src/lib/format-error.ts`
**Changes:** Extract and generalize the `normalizeError` pattern from `settings/page.tsx:137-146`. Map `ApiError` status codes (including 401, 402, 422) and common error patterns to direct, technical messages following brand voice. Surface requestId when available.

```typescript
import { ApiError } from './api-client';

export function formatErrorForUser(error: unknown): string {
  if (error instanceof ApiError) {
    // Surface requestId for 500s as a micro-trust signal
    if (error.status >= 500) {
      const ref = error.details?.requestId;
      return ref ? `Server error. Try again. (ref: ${ref})` : 'Server error. Try again.';
    }
    if (error.status === 401) return 'Session expired. Sign in again.';
    if (error.status === 402) return 'Upgrade required for this action.';
    if (error.status === 403) return 'Insufficient permissions for this action.';
    if (error.status === 404) return 'Resource not found.';
    if (error.status === 409) return error.message;
    if (error.status === 422) return error.message;
    if (error.status === 429) return 'Rate limit reached. Try again in a moment.';
    return error.message;
  }
  if (error instanceof TypeError && error.message.includes('fetch')) {
    return 'Connection failed. Check your network.';
  }
  if (error instanceof Error) {
    if (error.message.includes('network') || error.message.includes('Failed to fetch')) {
      return 'Connection failed. Check your network.';
    }
  }
  return 'Unexpected error. Try again.';
}
```

Note: Brand voice is direct and technical — no "we", no "our end", no "please".

#### 2. Replace raw error message toasts across the frontend
**Files to update** — each needs `import { formatErrorForUser } from '@/lib/format-error';` and toast calls updated.

**Pattern A — bare `.message` cast** (replace `toast.error((e as Error).message)` with `toast.error(formatErrorForUser(e))`):

| File | Lines |
|------|-------|
| `settings/page.tsx` | 480, 494, 508, 518, 604, 661 |
| `components/policies/override-list.tsx` | 112 |
| `components/approvals/approval-banner.tsx` | 61, 74 |
| `components/approvals/approval-modal.tsx` | 30 |
| `components/dashboard/team-activity-feed.tsx` | 246, 260 |

**Pattern B — template literal with prefix** (replace entire template with `toast.error(formatErrorForUser(e))`):

| File | Line | Current Pattern |
|------|------|----------------|
| `policies/page.tsx` | 112 | `` toast.error(`Failed to delete: ${(e as Error).message}`) `` |
| `policies/[id]/page.tsx` | 189 | `` toast.error(`Failed to reset: ${(e as Error).message}`) `` |
| `schedules/quick-freeze-popover.tsx` | 94 | `` toast.error(`Failed: ${(e as Error).message}`) `` |
| `schedules/freeze-window-list.tsx` | 78, 92 | `` toast.error(`Failed: ${(e as Error).message}`) `` |
| `schedules/business-hours-editor.tsx` | 112 | `` toast.error(`Failed to save: ${(e as Error).message}`) `` |
| `schedules/active-freeze-banner.tsx` | 46 | `` toast.error(`Failed to end freeze: ${(e as Error).message}`) `` |
| `schedules/freeze-window-form.tsx` | 92 | `` toast.error(`Failed: ${(e as Error).message}`) `` |

**Pattern C — inline error state** (replace `setError((e as Error).message)` with `setError(formatErrorForUser(e))`):

| File | Line | Context |
|------|------|---------|
| `integrations/page.tsx` | 69 | Integration connection — critical first-time user flow |
| `components/team/invite-modal.tsx` | 60 | Team invitation — core onboarding flow |
| `rules/new/page.tsx` | 272 | Rule creation — core workflow |
| `rules/[id]/page.tsx` | 383, 422 | Rule save — displays `setSaveError((e as Error).message)` |

**Pattern D — violations page** (replace `(err as Error).message` fallback):

| File | Line | Context |
|------|------|---------|
| `violations/[id]/page.tsx` | 125-127 | Public-facing PR status page — wrap non-409 path in `formatErrorForUser` |

Also remove the local `normalizeError` function from `settings/page.tsx` (lines 137-146) and replace its usage at line 184. Current: `toast.error(normalizeError((e as Error).message))` → New: `toast.error(formatErrorForUser(e))`. Note: `formatErrorForUser` takes the full error object (`unknown`), not `.message` — drop the `(e as Error).message` extraction.

#### 3. Add dashboard error boundary
**File (new):** `apps/web/src/app/(dashboard)/error.tsx`
**Design tokens:** Uses `text-content-primary`, `text-content-secondary`, `text-content-tertiary`, `bg-danger/10`, `text-danger`, matching existing error states in `dashboard/page.tsx:79-93`.

```tsx
'use client';

import { useEffect, useRef } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    console.error(error);
    headingRef.current?.focus();
  }, [error]);

  return (
    <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-danger/10">
        <AlertTriangle className="h-6 w-6 text-danger" />
      </div>
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="text-base font-semibold text-content-primary outline-none"
      >
        Unexpected error loading this page
      </h2>
      <p className="text-sm text-content-secondary text-center max-w-sm">
        Try again or return to the dashboard.
      </p>
      <div className="flex gap-3">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => (window.location.href = '/dashboard')}
        >
          Go to Dashboard
        </Button>
        <Button size="sm" onClick={reset}>
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </Button>
      </div>
      {error.digest && (
        <p className="text-2xs text-content-tertiary font-mono">
          ref: {error.digest}
        </p>
      )}
    </div>
  );
}
```

Note: `window.location.href` is intentional — the React tree is in a broken state, so a full reload is safer than client-side navigation. Focus management: heading receives focus via `useRef` + `useEffect` so screen readers announce the error state.

#### 4. Add dashboard not-found page
**File (new):** `apps/web/src/app/(dashboard)/not-found.tsx`

```tsx
import { AlertCircle } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-surface-tertiary">
        <AlertCircle className="h-6 w-6 text-content-tertiary" />
      </div>
      <h2 className="text-base font-semibold text-content-primary">
        Page not found
      </h2>
      <p className="text-sm text-content-secondary">
        This page does not exist or you do not have access.
      </p>
      <Link href="/dashboard">
        <Button variant="secondary" size="sm">Back to Dashboard</Button>
      </Link>
    </div>
  );
}
```

#### 5. Add error handling to handleToggle in policies list page
**File:** `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes:** Wrap `handleToggle` (lines 118-123) in try/catch with optimistic update and rollback.

```typescript
const handleToggle = async (policy: Policy) => {
  setPolicies((prev) =>
    prev.map((p) => (p.id === policy.id ? { ...p, isActive: !p.isActive } : p)),
  );
  try {
    const updated = policy.isActive
      ? await apiClient.deactivatePolicy(policy.id)
      : await apiClient.activatePolicy(policy.id);
    setPolicies((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  } catch (e) {
    setPolicies((prev) =>
      prev.map((p) => (p.id === policy.id ? { ...p, isActive: policy.isActive } : p)),
    );
    toast.error(formatErrorForUser(e));
  }
};
```

#### 5b. Add error handling to handleToggle in policy detail page
**File:** `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes:** Wrap `handleToggle` (lines 174-180) in try/catch with optimistic update and rollback — same pattern as policies list page.

```typescript
const handleToggle = async () => {
  if (!policy) return;
  const wasActive = policy.isActive;
  setPolicy((prev) => prev ? { ...prev, isActive: !prev.isActive } as PolicyDetail : prev);
  try {
    const updated = wasActive
      ? await apiClient.deactivatePolicy(id)
      : await apiClient.activatePolicy(id);
    setPolicy({ ...updated, readyToPromote: policy.readyToPromote } as PolicyDetail);
  } catch (e) {
    setPolicy((prev) => prev ? { ...prev, isActive: wasActive } as PolicyDetail : prev);
    toast.error(formatErrorForUser(e));
  }
};
```

#### 5c. Add error toast to rule mode change (applyModeChange)
**File:** `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes:** At lines 315-323, `applyModeChange` silently rolls back on failure. Add a toast so users know why their action didn't stick. **Note:** This file does not currently import `toast` or `formatErrorForUser` — add both imports:

```typescript
import { toast } from 'sonner';
import { formatErrorForUser } from '@/lib/format-error';

const applyModeChange = async (newMode: string) => {
  const prevMode = rule?.mode;
  setRule((prev) => prev ? { ...prev, mode: newMode } : prev);
  try {
    await apiClient.setRuleMode(ruleId, newMode);
  } catch (e) {
    setRule((prev) => prev ? { ...prev, mode: prevMode ?? 'live' } : prev);
    toast.error(formatErrorForUser(e));
  }
};
```

#### 5d. Add error toast to rule deletion
**File:** `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes:** At line 326, `handleDelete` catch block is empty (`catch { /* keep rule in list */ }`). Add error feedback. **Note:** This file does not currently import `toast` or `formatErrorForUser` — add both imports:

```typescript
import { toast } from 'sonner';
import { formatErrorForUser } from '@/lib/format-error';

const handleDelete = async () => {
  if (!deleteTarget) return;
  try {
    await apiClient.deleteRule(deleteTarget.id);
    setRules((prev) => prev.filter((r) => r.id !== deleteTarget.id));
  } catch (e) {
    toast.error(formatErrorForUser(e));
  }
  setDeleteTarget(null);
};
```

#### 6. Add stale-data awareness to usePoll with error exposure
**File:** `apps/web/src/hooks/use-poll.ts`
**Changes:** Track consecutive errors, expose `isStale` flag AND `error` object so consumers can display contextual information. Set `loading` to false on first error so consumers can distinguish "still loading" from "failed".

```typescript
'use client';

import { useEffect, useRef, useState, useCallback } from 'react';

export function usePoll<T>(
  fn: () => Promise<T>,
  intervalMs: number,
  enabled = true,
) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [consecutiveErrors, setConsecutiveErrors] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const refresh = useCallback(async () => {
    try {
      const result = await fnRef.current();
      setData(result);
      setError(null);
      setConsecutiveErrors(0);
    } catch (e) {
      setError(e);
      setConsecutiveErrors((c) => c + 1);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    refresh();
    const id = setInterval(refresh, intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, enabled, refresh]);

  return { data, loading, refresh, setData, error, isStale: consecutiveErrors >= 3 };
}
```

#### 6b. Add stale-data indicator component
**File (new):** `apps/web/src/components/ui/stale-indicator.tsx`
**Changes:** A minimal, reusable component that consumers of `usePoll` can render when `isStale` is true.

```tsx
export function StaleIndicator({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-warning/5 border border-warning/20">
      <div className="h-1.5 w-1.5 rounded-full bg-warning animate-pulse" />
      <span className="text-2xs text-content-tertiary">
        Connection interrupted — retrying
      </span>
    </div>
  );
}
```

Uses `warning` design token (NOT raw `yellow-500`) — matches existing warning patterns in `payment-failure-banner.tsx`, `freeze-window-list.tsx`, etc.

Add `<StaleIndicator visible={isStale} />` to pages that consume `usePoll` directly: the `BillingStatusContext` provider and any component using `usePoll`. Note: the dashboard page and logs page use custom `fetchData` + `setInterval` patterns (not `usePoll`), so the StaleIndicator only applies to actual `usePoll` consumers (e.g., `time-awareness-indicator`, `active-freeze-banner`). Refactoring dashboard/logs to use `usePoll` is out of scope.

#### 7. Handle initial load failures with error state (not empty state)
**File:** `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes:** At line 78, `.catch(() => setLoading(false))` shows the "No policies yet" empty state on API failure, misleading users. Add an error state.

```typescript
const [error, setError] = useState<string | null>(null);

useEffect(() => {
  apiClient.getPolicies().then((data) => {
    setPolicies(data);
    setLoading(false);
  }).catch((e) => {
    setError(formatErrorForUser(e));
    setLoading(false);
  });
}, []);
```

Then render an error state (matching existing `dashboard/page.tsx:79-93` pattern) when `error && !policies.length`:

```tsx
if (error && policies.length === 0) {
  return (
    <PageTransition>
      <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-danger/10">
          <AlertTriangle className="h-6 w-6 text-danger" />
        </div>
        <p className="text-sm text-content-secondary">{error}</p>
        <Button variant="secondary" size="sm" onClick={() => window.location.reload()}>
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </Button>
      </div>
    </PageTransition>
  );
}
```

Apply the same pattern to:
- `rules/page.tsx` (line 308: `.catch(() => setRules([]))`). **Note:** Add imports for `AlertTriangle`, `RefreshCw` from lucide-react, `formatErrorForUser` from `@/lib/format-error`, and `toast` from `sonner` — these are not currently imported in this file. The fetch chain uses nested `.then().catch().finally()` — add `setError(formatErrorForUser(e))` in the `.catch()` and keep `.finally(() => setLoading(false))`.
- `policies/[id]/page.tsx` (line 155: `.catch(() => setLoading(false))`) — currently shows "Policy not found" on API failure. Add error state to distinguish network errors from actual 404s.
- `logs/page.tsx` (line 164: `.catch(() => setLogs([]))`) — currently shows "0 executions" on API failure. Add error state since this is the primary debugging tool.

**Note for policies/page.tsx:** Add `RefreshCw` to the existing lucide-react import (already has `AlertTriangle`).

#### 8. Frontend-side sanitization for historical execution errors
**File:** `apps/web/src/app/(dashboard)/logs/page.tsx`
**Changes:** Existing execution records have raw error strings in the `error` column. Apply the same sanitization logic client-side when rendering `execution.error` in the expanded detail view. Create a small utility:

**File (new):** `apps/web/src/lib/sanitize-execution-error.ts`

```typescript
export function sanitizeExecutionError(raw: string): string {
  if (raw.includes('Integration') && raw.includes('not connected')) return 'Integration is not connected. Check your integrations in Settings.';
  if (raw.includes('Unknown provider')) return 'Rule references a provider that is not available. Edit the rule to fix the condition or action.';
  if (raw.includes('Token requires')) return 'Authentication token lacks required permissions. Reconnect the integration with the correct scopes.';
  if (raw.includes('ENCRYPTION_KEY') || raw.includes('STRIPE_SECRET_KEY')) return 'Server configuration error. Contact support.';
  if (raw.includes('Rate limit') || raw.includes('429')) return 'External API rate limit reached. The rule will retry on the next schedule.';
  if (raw.includes('timed out') || raw.includes('timeout')) return 'Operation timed out. The rule will retry on the next schedule.';
  return raw;
}
```

Note: the frontend version returns the raw string as fallback (not a generic message) since these are displayed in a detail view where developers expect more context. The backend version uses a generic fallback for storage since those messages are more permanent.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **formatErrorForUser**: Test each status code mapping (401, 402, 403, 404, 409, 422, 429, 500). Test requestId surfacing for 500s. Test TypeError for fetch failures. Test unknown error fallback. Verify brand voice compliance (no "we", no "please").
- **sanitizeExecutionError** (frontend): Test each pattern and fallback-to-raw behavior.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` compiles without errors
- [ ] No TypeScript errors from changed files
- [ ] formatErrorForUser and sanitizeExecutionError unit tests pass
- [ ] `grep -rn "(e as Error).message" apps/web/src/ --include="*.tsx" --include="*.ts" | grep -v node_modules | grep -v ".test." | grep -v onboarding` returns zero results in toast/setError contexts (onboarding components are explicitly out of scope — see "What We're NOT Doing")

#### Manual Verification:
- [ ] Trigger a 500 error — toast shows "Server error. Try again. (ref: a3f8c2)" not raw backend message
- [ ] Navigate to `/dashboard/nonexistent` — shows branded 404 page with correct design tokens
- [ ] Toggle a policy with the API down — toggle rolls back and shows error toast
- [ ] Delete a rule with the API down — shows error toast, rule remains in list
- [ ] Change rule mode with API down — mode reverts and shows error toast
- [ ] Disconnect internet on policies page with no cached data — shows error state with retry, not "No policies yet"
- [ ] View old execution with raw error — logs page shows sanitized message
- [ ] Disconnect internet during a polled page — stale indicator appears after ~3 poll failures

---

## Phase 3: Hygiene Cleanup — Logging Standardization

### Overview
Standardize all logging on Pino. Replace `console.*` calls in production code and NestJS `Logger` instances with Pino child loggers (preserving service context).

### Implementation:

#### 1. Replace console.warn in billing.service.ts
**File:** `apps/api/src/modules/billing/billing.service.ts`
**Changes:** Import Pino logger as a child logger with service context, replace `console.warn` at line 380.

```typescript
// Add import at top:
import { logger as rootLogger } from '../../common/logger';
const log = rootLogger.child({ service: 'BillingService' });

// Replace line 380:
console.warn(`Billing email failed: ${result.error}`);
// With:
log.warn({ error: result.error }, 'Billing email failed');
```

#### 2. Replace console.error in rule-executor.worker.ts
**File:** `apps/api/src/workers/rule-executor.worker.ts`
**Changes:** Import Pino logger with worker context, replace `console.error` at line 25.

```typescript
// Add import:
import { logger as rootLogger } from '../common/logger';
const log = rootLogger.child({ service: 'RuleExecutorWorker' });

// Replace line 25:
console.error(`Rule execution job ${job?.id} failed:`, err.message);
// With:
log.error({ jobId: job?.id, err }, 'Rule execution job failed');
```

#### 3. Replace console.log/error in stale-execution-cleanup.worker.ts
**File:** `apps/api/src/workers/stale-execution-cleanup.worker.ts`
**Changes:** Import Pino logger with worker context, replace lines 20 and 27.

```typescript
// Add import:
import { logger as rootLogger } from '../common/logger';
const log = rootLogger.child({ service: 'StaleCleanupWorker' });

// Replace line 20:
console.log(`Marked ${count} stale executions as timeout`);
// With:
log.info({ count }, 'Marked stale executions as timeout');

// Replace line 27:
console.error(`Stale cleanup job ${job?.id} failed:`, err.message);
// With:
log.error({ jobId: job?.id, err }, 'Stale cleanup job failed');
```

#### 4. Replace NestJS Logger in enforcement.service.ts
**File:** `apps/api/src/modules/policies/enforcement.service.ts`
**Changes:** Replace `new Logger(EnforcementService.name)` with Pino child logger to preserve service context in structured logs.

```typescript
// Remove from imports: Logger (from @nestjs/common)
// Remove from class: private readonly logger = new Logger(EnforcementService.name);
// Add at top of file:
import { logger as rootLogger } from '../../common/logger';
const log = rootLogger.child({ service: 'EnforcementService' });

// Then update all logger calls in the class:
// this.logger.warn(...) → log.warn(...)
// this.logger.error(...) → log.error(...)
// this.logger.log(...) → log.info(...)  (NestJS Logger's .log() = Pino's .info())
```

This file has ~12 logger calls. Convert string interpolation to structured logging — e.g., `this.logger.warn(\`Failed to fetch ${key} for org ${orgId}: ${err}\`)` becomes `log.warn({ key, orgId, err }, 'Failed to fetch data')`. Do not pass variables via template strings — use Pino's first-argument object for structured fields.

#### 5. Replace NestJS Logger in overrides.service.ts
**File:** `apps/api/src/modules/policies/overrides.service.ts`
**Changes:** Same child-logger pattern. Replace `new Logger(OverridesService.name)` at line 10.

```typescript
import { logger as rootLogger } from '../../common/logger';
const log = rootLogger.child({ service: 'OverridesService' });
```

#### 6. Replace NestJS Logger in policy-webhook.controller.ts
**File:** `apps/api/src/modules/policies/policy-webhook.controller.ts`
**Changes:** Same pattern. Replace `new Logger(PolicyWebhookController.name)` at line 12.

```typescript
import { logger as rootLogger } from '../../common/logger';
const log = rootLogger.child({ service: 'PolicyWebhookController' });
```

#### 7. Note on reconcile-payment-status.ts (script)
**File:** `apps/api/src/scripts/reconcile-payment-status.ts`
**Decision:** Leave `console.log/warn/error` in this file. It's a standalone CLI script run manually, not a long-running service. Console output is appropriate for CLI tools.

### Tests (write alongside implementation — TDD):

No new tests needed for logging changes — this is a mechanical replacement. Verify through existing test suite that nothing breaks.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api build` compiles without errors
- [ ] `grep -r "console\." apps/api/src/ --include="*.ts" | grep -v node_modules | grep -v scripts/ | grep -v ".test." | grep -v ".spec."` returns zero results
- [ ] `grep -r "new Logger(" apps/api/src/ --include="*.ts" | grep -v node_modules | grep -v ".test."` returns zero results

#### Manual Verification:
- [ ] Trigger a billing email failure — check log output shows structured JSON with `"service":"BillingService"` and `"msg":"Billing email failed"`
- [ ] Trigger a stale execution cleanup — check logs show `"service":"StaleCleanupWorker"` context

---

## Phase 4: Validation Standardization

### Overview
Expand Zod validation from policies (where it's already used via `validate()`) to overrides, rules, and team invitations. Create new Zod schemas, replace manual validation, eliminate unsafe `as string` casts, and add accessibility attributes.

### Implementation:

#### 1. Create override validation schema
**File (new):** `packages/shared/src/validation/override-schema.ts`

```typescript
import { z } from 'zod';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA_REGEX = /^[0-9a-f]{40}$/i;

export const overrideRequestSchema = z.object({
  evaluationId: z
    .string()
    .regex(UUID_REGEX, 'evaluationId must be a valid UUID'),
  repo: z
    .string()
    .min(1, 'repo is required')
    .max(255, 'repo must be 255 characters or fewer'),
  prNumber: z
    .number()
    .int('prNumber must be an integer')
    .min(1, 'prNumber must be a positive integer'),
  sha: z
    .string()
    .regex(SHA_REGEX, 'sha must be a 40-character hex string'),
  reason: z
    .string()
    .min(10, 'reason must be at least 10 characters')
    .max(500, 'reason must be 500 characters or fewer'),
});

export type OverrideRequestInput = z.infer<typeof overrideRequestSchema>;
```

#### 2. Create team invitation validation schema
**File (new):** `packages/shared/src/validation/team-schema.ts`

```typescript
import { z } from 'zod';

export const sendInvitationSchema = z.object({
  email: z.string().email('Must be a valid email address'),
  role: z.enum(['admin', 'member'], {
    errorMap: () => ({ message: 'Role must be admin or member' }),
  }),
});

export const changeMemberRoleSchema = z.object({
  role: z.enum(['admin', 'member', 'owner'], {
    errorMap: () => ({ message: 'Role must be admin, member, or owner' }),
  }),
});

export type SendInvitationInput = z.infer<typeof sendInvitationSchema>;
export type ChangeMemberRoleInput = z.infer<typeof changeMemberRoleSchema>;
```

#### 3. Export new schemas from packages/shared
**File:** `packages/shared/src/index.ts`
**Changes:** Add exports for new validation schemas.

```typescript
export * from './validation/override-schema';
export * from './validation/team-schema';
```

#### 4. Refactor overrides.controller.ts to use Zod
**File:** `apps/api/src/modules/policies/overrides.controller.ts`
**Changes:** Remove the manual `validateOverrideBody` function (lines 21-43) and the inline regex constants (lines 18-19). Import and use the Zod schema via `validate()`.

```typescript
import { validate } from '../../common/validate';
import { overrideRequestSchema } from '@tinyops/shared';

// Remove: const UUID_REGEX = ...
// Remove: const SHA_REGEX = ...
// Remove: function validateOverrideBody(...) { ... }

// In requestOverride method, replace:
//   const validated = validateOverrideBody(body);
// With:
//   const validated = validate(overrideRequestSchema, body);
```

This gives users all validation errors at once (Zod aggregates) instead of the current one-at-a-time pattern.

#### 5. Add validation to rules controller test endpoint
**File:** `apps/api/src/modules/rules/rules.controller.ts`
**Changes:** Replace unsafe `as string` casts at lines 238-240 with runtime validation. The `conditionConfig` is already parsed from DB (trusted), but the test endpoint should validate before using.

```typescript
// In the test() method, replace lines 237-240:
if (conditionConfig) {
  const provider = conditionConfig.provider as string;
  const check = conditionConfig.check as string;
  const repo = conditionConfig.repo as string | undefined;

// With validation:
if (conditionConfig) {
  const cc = conditionConfig as Record<string, unknown>;
  if (typeof cc.provider !== 'string' || !cc.provider) {
    return { message: 'Rule has invalid condition: missing provider', steps: [], success: false };
  }
  if (typeof cc.check !== 'string' || !cc.check) {
    return { message: 'Rule has invalid condition: missing check', steps: [], success: false };
  }
  const provider = cc.provider;
  const check = cc.check;
  const repo = typeof cc.repo === 'string' ? cc.repo : undefined;
```

Also fix the remaining `as string` casts at lines 252-253 in the same method:

```typescript
// Replace:
check: conditionConfig.check as string,
operator: conditionConfig.operator as string,

// With (using the already-validated variables from above):
check: check,
operator: typeof cc.operator === 'string' ? cc.operator : 'eq',
```

#### 6. Add validation to rules controller setState endpoint
**File:** `apps/api/src/modules/rules/rules.controller.ts`
**Changes:** The `setState` method (lines 140-156) already validates manually at lines 151-154. Replace with Zod for consistency:

```typescript
import { z } from 'zod';
import { validate } from '../../common/validate';

const setModeSchema = z.object({
  mode: z.enum(['disabled', 'shadow', 'live'], {
    errorMap: () => ({ message: 'mode must be one of: disabled, shadow, live' }),
  }),
});

// In setState method, replace lines 151-155:
async setState(...) {
  const { mode } = validate(setModeSchema, body);
  return this.rulesService.setMode(id, req.user.orgId, mode);
}
```

#### 7. Add team validation to team controller
**File:** `apps/api/src/modules/team/team.controller.ts`
**Changes:** First verify whether `TeamService.sendInvitation` and `TeamService.changeRole` already perform their own validation internally. If the service layer validates, the controller Zod validation is still valuable as the first defense (fail fast, structured errors) but should not duplicate business logic.

Apply `sendInvitationSchema` and `changeMemberRoleSchema` via `validate()` to the invitation and role-change endpoints:

```typescript
import { validate } from '../../common/validate';
import { sendInvitationSchema, changeMemberRoleSchema } from '@tinyops/shared';

// In sendInvitation endpoint:
const { email, role } = validate(sendInvitationSchema, body);

// In changeRole endpoint:
const { role } = validate(changeMemberRoleSchema, body);
```

#### 8. Add accessibility attributes to frontend form validation
**Files:** Components with inline error messages.

**invite-modal.tsx** — add both `aria-describedby` AND `role="alert"` with matching `id`:
```tsx
<Input
  id="email"
  aria-describedby={error ? 'email-error' : undefined}
  aria-invalid={!!error}
  ...
/>
{error && (
  <p id="email-error" role="alert" className="text-xs text-danger">
    {error}
  </p>
)}
```

**policies/new/page.tsx** — add `role="alert"` to error banners:
```tsx
<div role="alert" className="...">
  {error}
</div>
```

**rules/new/page.tsx** — add `role="alert"` to error banners (same pattern).

Note: use `text-danger` for error text (not `text-red-500`) to match the design token system.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **overrideRequestSchema**: Test valid input passes. Test each field validation (invalid UUID, short reason, negative prNumber, invalid SHA). Test that all errors are returned at once.
- **sendInvitationSchema**: Test valid email+role. Test invalid email. Test invalid role. Test that 'owner' is not a valid invitation role.
- **changeMemberRoleSchema**: Test valid roles including 'owner'. Test invalid role.
- **setModeSchema**: Test valid modes ('disabled', 'shadow', 'live'). Test invalid mode.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/shared build` compiles without errors
- [ ] `pnpm --filter @tinyops/api build` compiles without errors
- [ ] New schema validation tests pass
- [ ] Existing tests pass (especially rules and policies)
- [ ] `grep -rn "as string" apps/api/src/modules/rules/rules.controller.ts` returns zero results in the test() and setState() methods

#### Manual Verification:
- [ ] Submit an override with invalid data — get all validation errors at once (not one at a time)
- [ ] Submit a team invitation with invalid email — get structured error response
- [ ] Test a rule with corrupted conditionConfig — get clear error message instead of "Unknown provider: undefined"
- [ ] Screen reader test: error messages announced via `role="alert"` on form submission
- [ ] Verify `aria-invalid` is set on invite modal input when error is present

---

## Testing Strategy

Tests are integrated into each phase above. Summary:

| Phase | Test Type | What |
|-------|-----------|------|
| 1 | Unit | GlobalExceptionFilter sanitization (update existing + new), sanitizeExecutionError mapping, ExecutionsController 404 |
| 2 | Unit | formatErrorForUser status code mapping + requestId surfacing, sanitizeExecutionError (frontend) |
| 4 | Unit | Zod schema validation (override, team, setMode) |

Use the `manage-tests` skill when implementing to ensure tests follow project standards.

## Performance Considerations

- No performance impact expected. All changes are in error/validation paths, not hot paths.
- The `randomUUID()` call in the exception filter is O(1) and negligible.
- Zod schema validation is marginally slower than manual type checks but negligible for HTTP request volumes.
- The `usePoll` changes add a counter increment and error state per poll — no measurable impact.
- Pino child loggers (`logger.child()`) create a lightweight wrapper — no meaningful overhead.

## Migration Notes

- **No database migrations required.** All changes are to application code and TypeScript types.
- **API response changes (Phase 1):** Clients currently receiving raw error messages from 500 responses will now see "An unexpected error occurred" with a `requestId`. This is a breaking change for any client parsing error messages, but since these were internal implementation details, no client should depend on them.
- **Execution error column:** Existing execution records with raw error strings in the `error` column are not retroactively updated. However, the frontend logs page will apply client-side sanitization (Phase 2, item 8) so historical errors also display user-friendly messages.
- **usePoll return type:** Adding `error` and `isStale` to the return object is additive and non-breaking — existing consumers destructure only what they need.
- **Existing tests:** The exception-filter test at `exception-filter.test.ts:47-55` must be updated in Phase 1 (item 1b) before the filter change, or it will fail.

## References

- Reviews: `.context/reviews-143-144.md`
- Brand identity: `.context/brand-identity.md`
- Existing Zod schemas: `packages/shared/src/validation/rule-schema.ts`, `packages/shared/src/validation/policy-schema.ts`
- Validate helper: `apps/api/src/common/validate.ts`
- Pino logger: `apps/api/src/common/logger.ts`
- Exception filter: `apps/api/src/common/exception-filter.ts`
- Existing error state pattern: `apps/web/src/app/(dashboard)/dashboard/page.tsx:79-93`
- Existing test: `apps/api/src/common/exception-filter.test.ts`
