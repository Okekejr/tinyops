## AI Context Summary

- **Purpose**: Standardize API error responses with shared types/codes and fix all 53 silent `.catch()` handlers across the frontend
- **Use When**: Implementing issues #161 (error envelope) and #163 (silent catch audit)
- **Key Components**: `@tinyops/shared` error types, `GlobalExceptionFilter`, `AppException`, `ApiError`, `formatErrorForUser`, `handleSessionExpired`, `handleRateLimit`, 7 new UI components (InlineError, FullPageError, StaleBanner, StaleDot, PlanLimitError, ConnectionBanner, useFailureTracker), 35 frontend files with catch handlers
- **Critical Dependencies**: `@tinyops/shared` package, `apps/api/src/common/exception-filter.ts`, `apps/web/src/lib/api-client.ts`, `apps/web/src/lib/format-error.ts`
- **Common Patterns**: Tiered error handling (A/B/C), error code-to-UX mapping, stale data indicators, inline retry
- **Related Files**: `.context/reviews/161-163-business-review.md`, `.context/reviews/161-163-ux-review.md`, `.context/reviews/161-163-consumer-review.md`

# API Error Envelope and Silent Catch Fix — Implementation Plan

**Issues:** #161 (Standardized API error response envelope), #163 (Fix ~53 silent `.catch()` handlers)
**Branch:** `feature/api-error-envelope-and-silent-catch-fix`
**Target:** `origin/main`

## Skills To Be Used

- **manage-tests**: Phases 1, 2, and 5 for unit/integration test specs

## Overview

Two related issues that form a single coherent body of work:

1. **Backend (#161):** Create a shared `ApiErrorResponse` type in `@tinyops/shared` with machine-readable error codes, extend `GlobalExceptionFilter` to support codes and generate `requestId` on all errors, and backfill codes on all ~160 NestJS exception throws across ~32 backend source files.

2. **Frontend (#163):** Build 7 reusable error-state UI components, extend `ApiError`/`formatErrorForUser` to consume error codes, and fix all 53 `.catch()` handlers (plus 1 `try/catch`) across 35 frontend files using a tiered approach.

## Current State Analysis

### Backend (80% there)
- `GlobalExceptionFilter` (`apps/api/src/common/exception-filter.ts:12-48`) already returns `{statusCode, message, details?, timestamp, path}` — the envelope shape exists, just needs `code`, `requestId`, and `recoverable` fields
- `requestId` is only generated for unhandled errors (line 34) — needs to be on ALL responses
- ~160 NestJS exception throws across ~32 backend source files use built-in exceptions with string messages only — no machine-readable codes
- `validate()` helper (`apps/api/src/common/validate.ts:4-23`) throws `BadRequestException` with field-level Zod errors — maps naturally to `VALIDATION_FAILED` code

### Frontend (60% there)
- `ApiError` class (`apps/web/src/lib/api-client.ts:6-15`) parses `message`, `status`, `details` — needs `code` and `recoverable`
- `formatErrorForUser()` (`apps/web/src/lib/format-error.ts:1-27`) branches on HTTP status codes — needs code-based branching
- `usePoll` hook (`apps/web/src/hooks/use-poll.ts:5-39`) already tracks `consecutiveErrors` and returns `isStale` flag — ready for stale indicators
- `StaleIndicator` component (`apps/web/src/components/ui/stale-indicator.tsx`) exists — needs companion `StaleDot`
- Sonner toaster configured in dashboard layout — ready for error toasts
- Single error boundary at `apps/web/src/app/(dashboard)/error.tsx` — handles render crashes only, not data-fetch failures
- 53 `.catch()` instances across 35 files — 18 fully silent, 14 with error state, 12 with fallback data, ~9 acceptable fire-and-forget

### Key Discoveries
- `PLAN_LIMITS` constants already exist in `packages/shared/src/constants/limits.ts:1-6` — `PlanLimitError` component can reference these directly
- Deploy Safety/Cost Guard pages show the **"not activated" marketing CTA** on fetch failure — `.finally(() => setLoading(false))` resolves loading, but `packStatus` stays `null`, so the `if (!packStatus?.activated)` branch renders the activation page. This is actively misleading: the pack IS activated, the fetch just failed.
- Integrations page shows all providers as **disconnected** on fetch failure — user may attempt OAuth reconnection, risking token destruction
- `recent-activity.tsx` shows "No activity yet" on **both** empty data and API error — actively misleading on the main dashboard

## What We're NOT Doing

- Public API versioning or backward-compat shims (single consumer: our own frontend)
- Sentry/DataDog integration (separate initiative)
- Changing the HTTP status code semantics or response envelope structure for success responses
- Redesigning the error boundary (`error.tsx`) — it handles render crashes correctly
- Adding error handling to backend `.catch()` blocks (fire-and-forget patterns like `storage.deleteObject`, `queue.close` are intentional)

## Implementation Approach

**5 phases, strictly sequenced:**

1. **Shared types + error codes** in `@tinyops/shared` (foundation for everything)
2. **Backend: GlobalExceptionFilter + code backfill** (produces the new envelope)
3. **Frontend: ApiError + formatErrorForUser upgrade** (consumes the new envelope)
4. **Frontend: 7 new UI components** (visual building blocks for error states)
5. **Frontend: Fix all 53 `.catch()` handlers** (apply components using tiered strategy)

---

## Phase 1: Shared Error Contract in `@tinyops/shared`

### Overview
Define the `ApiErrorResponse` interface, error code enum, and helper types that both backend and frontend reference. This is the contract that everything else builds on.

### Implementation

#### 1. Error Code Enum
**File**: `packages/shared/src/constants/error-codes.ts` (new)

```typescript
export const ErrorCode = {
  // Validation
  VALIDATION_FAILED: 'VALIDATION_FAILED',

  // Auth
  SESSION_EXPIRED: 'SESSION_EXPIRED',
  FORBIDDEN: 'FORBIDDEN',

  // Billing / Plan
  PLAN_LIMIT_EXCEEDED: 'PLAN_LIMIT_EXCEEDED',
  PAYMENT_REQUIRED: 'PAYMENT_REQUIRED',

  // Resource
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  GONE: 'GONE',

  // Rate limiting
  RATE_LIMITED: 'RATE_LIMITED',

  // Server
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];
```

Start with 12 codes that map to the existing exception types. This covers 100% of current backend throws.

#### 2. ApiErrorResponse Interface
**File**: `packages/shared/src/types/api-error.ts` (new)

```typescript
import type { ErrorCode } from '../constants/error-codes';

export interface ApiErrorResponse {
  statusCode: number;
  message: string;
  code: ErrorCode;
  recoverable: boolean;
  details?: Record<string, unknown>;
  requestId: string;
  timestamp: string;
  path: string;
}
```

Key decisions:
- `code` is **required** (not optional) — every error gets a code, no exceptions
- `recoverable` is **required** — frontend uses this to decide retry vs "contact support"
- `requestId` is **required** on ALL errors (not just 500s) — support correlation for every failure
- `details` remains `Record<string, unknown>` for flexibility (field errors, limit info, retry timing)

#### 3. Error Code-to-UX Action Mapping
**File**: `packages/shared/src/constants/error-actions.ts` (new)

```typescript
import { ErrorCode } from './error-codes';

export type ErrorAction =
  | 'retry'
  | 'redirect_login'
  | 'show_upgrade'
  | 'show_inline'
  | 'show_field_errors'
  | 'show_message'
  | 'auto_retry';

export const ERROR_ACTION_MAP: Record<ErrorCode, ErrorAction> = {
  VALIDATION_FAILED: 'show_field_errors',
  SESSION_EXPIRED: 'redirect_login',
  FORBIDDEN: 'show_message',
  PLAN_LIMIT_EXCEEDED: 'show_upgrade',
  PAYMENT_REQUIRED: 'show_upgrade',
  NOT_FOUND: 'show_message',
  CONFLICT: 'show_message',
  GONE: 'show_message',
  RATE_LIMITED: 'auto_retry',
  INTERNAL_ERROR: 'retry',
  SERVICE_UNAVAILABLE: 'retry',
};
```

This is the contract the consumer review identified as the **most important gap**. Frontend uses this to decide what UI to render per error code.

#### 4. Export from Package Index
**File**: `packages/shared/src/index.ts`
**Changes**: Add 3 new export lines

```typescript
export * from './types/api-error';
export * from './constants/error-codes';
export * from './constants/error-actions';
```

### Tests (TDD)

#### Unit Tests
- `packages/shared/src/constants/error-codes.test.ts`: Verify all codes are unique strings, no duplicates
- `packages/shared/src/constants/error-actions.test.ts`: Verify every `ErrorCode` has a mapping in `ERROR_ACTION_MAP` (exhaustiveness check)

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/shared build` passes
- [ ] `pnpm --filter @tinyops/shared test` passes
- [ ] TypeScript compilation passes across monorepo (`pnpm typecheck`)
- [ ] No import errors in api or web packages

#### Manual Verification
- [ ] Types are importable from `@tinyops/shared` in both `apps/api` and `apps/web`

---

## Phase 2: Backend — GlobalExceptionFilter + Error Code Backfill

### Overview
Update `GlobalExceptionFilter` to produce the new `ApiErrorResponse` shape with `code`, `requestId`, and `recoverable` on every error. Then backfill error codes on all existing exception throws across the backend.

### Implementation

#### 1. Custom Exception Base
**File**: `apps/api/src/common/app-exception.ts` (new)

A thin wrapper that carries the error `code` through NestJS's exception system:

```typescript
import { HttpException, HttpStatus } from '@nestjs/common';
import type { ErrorCode } from '@tinyops/shared';

interface AppExceptionOptions {
  code: ErrorCode;
  message: string;
  status: HttpStatus;
  details?: Record<string, unknown>;
  recoverable?: boolean;
}

export class AppException extends HttpException {
  readonly code: ErrorCode;
  readonly recoverable: boolean;
  readonly errorDetails?: Record<string, unknown>;

  constructor(opts: AppExceptionOptions) {
    super(
      { message: opts.message, code: opts.code, details: opts.details, recoverable: opts.recoverable ?? true },
      opts.status,
    );
    this.code = opts.code;
    this.recoverable = opts.recoverable ?? true;
    this.errorDetails = opts.details;
  }
}
```

This lets backend code throw `new AppException({ code: 'PLAN_LIMIT_EXCEEDED', ... })` while remaining compatible with NestJS's exception filter pipeline. Existing `BadRequestException` etc. continue to work (they get a default code based on status).

#### 2. Update GlobalExceptionFilter
**File**: `apps/api/src/common/exception-filter.ts`
**Changes**: Generate `requestId` for ALL errors, extract `code` from `AppException`, default code from status for legacy exceptions, add `recoverable` field

The updated filter:

```typescript
import { ExceptionFilter, Catch, ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';
import type { Response, Request } from 'express';
import { randomUUID } from 'crypto';
import { logger } from './logger';
import type { ErrorCode, ApiErrorResponse } from '@tinyops/shared';
import { AppException } from './app-exception';

// Maps legacy NestJS exceptions (without explicit code) to error codes based on HTTP status.
// 401 → SESSION_EXPIRED assumes all 401s are session/token issues (single consumer: frontend session auth).
const STATUS_TO_CODE: Record<number, ErrorCode> = {
  400: 'VALIDATION_FAILED',
  401: 'SESSION_EXPIRED',
  402: 'PAYMENT_REQUIRED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  410: 'GONE',
  429: 'RATE_LIMITED',
};

const NON_RECOVERABLE_CODES: Set<ErrorCode> = new Set([
  'SESSION_EXPIRED',
  'FORBIDDEN',
  'NOT_FOUND',
  'GONE',
]);

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const requestId = randomUUID().replace(/-/g, '').slice(0, 8);

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'An unexpected error occurred';
    let code: ErrorCode = 'INTERNAL_ERROR';
    let details: Record<string, unknown> | undefined;
    let recoverable = true;

    if (exception instanceof AppException) {
      status = exception.getStatus();
      message = exception.message;
      code = exception.code;
      recoverable = exception.recoverable;
      details = exception.errorDetails;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (typeof body === 'object' && body !== null) {
        const obj = body as Record<string, unknown>;
        message = (obj.message as string) ?? message;
        details = (obj.errors ?? obj.details) as Record<string, unknown> | undefined;
      }
      code = STATUS_TO_CODE[status] ?? 'INTERNAL_ERROR';
      recoverable = !NON_RECOVERABLE_CODES.has(code);
    } else if (exception instanceof Error) {
      logger.error({ err: exception, path: request.url, requestId }, 'Unhandled exception');
    }

    const body: ApiErrorResponse = {
      statusCode: status,
      message,
      code,
      recoverable,
      ...(details ? { details } : {}),
      requestId,
      timestamp: new Date().toISOString(),
      path: request.url,
    };

    response.status(status).json(body);
  }
}
```

Key changes:
- `requestId` generated for ALL errors (line: top of catch method)
- `AppException` gets first-class treatment with explicit code/recoverable
- Legacy `HttpException` gets code derived from `STATUS_TO_CODE` map
- `recoverable` defaults based on `NON_RECOVERABLE_CODES` set
- Response body typed as `ApiErrorResponse`

#### 3. Update validate() Helper
**File**: `apps/api/src/common/validate.ts`
**Changes**: Use `AppException` instead of `BadRequestException`

```typescript
import { HttpStatus } from '@nestjs/common';
import type { ZodType, ZodTypeDef } from 'zod';
import { AppException } from './app-exception';

export function validate<Output, Def extends ZodTypeDef, Input>(
  schema: ZodType<Output, Def, Input>,
  data: unknown,
): Output {
  const result = schema.safeParse(data);
  if (result.success) return result.data;

  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const path = issue.path.length > 0 ? issue.path.join('.') : '_root';
    if (!fields[path]) {
      fields[path] = issue.message;
    }
  }

  throw new AppException({
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    status: HttpStatus.BAD_REQUEST,
    details: { fields },
  });
}
```

#### 4. Backfill Error Codes Across Backend Modules

Migrate all exception throws from NestJS built-ins to `AppException` with explicit codes. This is the bulk of Phase 2 work. Organize by module:

**File**: `apps/api/src/modules/team/team.service.ts` (~22 throws — highest count)

Mapping strategy:
| Current Exception | Error Code | Example Message |
|---|---|---|
| `ForbiddenException('Plan limit...')` | `PLAN_LIMIT_EXCEEDED` | "Team member limit reached" |
| `ForbiddenException('Cannot remove owner')` | `FORBIDDEN` | "Cannot remove the organization owner" |
| `ForbiddenException('Only owner can...')` | `FORBIDDEN` | "Only the owner can assign admin role" |
| `BadRequestException('Invalid role')` | `VALIDATION_FAILED` | "Invalid role" |
| `NotFoundException('Member not found')` | `NOT_FOUND` | "Team member not found" |
| `ConflictException('Already invited')` | `CONFLICT` | "Invitation already sent" |
| `GoneException('Invitation expired')` | `GONE` | "This invitation has expired" |

**File**: `apps/api/src/modules/rules/rules.service.ts` (~11 throws)

| Current | Code | Recoverable |
|---|---|---|
| `ForbiddenException('Rule limit')` | `PLAN_LIMIT_EXCEEDED` | true (upgrade path) |
| `BadRequestException('Invalid trigger')` | `VALIDATION_FAILED` | true |
| `NotFoundException('Rule not found')` | `NOT_FOUND` | false |
| `HttpException('Rate limited', 429)` | `RATE_LIMITED` | true |

**File**: `apps/api/src/modules/approvals/approvals.service.ts` (~11 throws)

| Current | Code |
|---|---|
| `NotFoundException('Approval not found')` | `NOT_FOUND` |
| `BadRequestException('Already decided')` | `CONFLICT` |
| `ForbiddenException('Cannot approve own')` | `FORBIDDEN` |

**File**: `apps/api/src/modules/auth/guards/jwt.guard.ts` (~6 throws)

| Current | Code |
|---|---|
| `UnauthorizedException('Missing header')` | `SESSION_EXPIRED` |
| `UnauthorizedException('Token expired')` | `SESSION_EXPIRED` |
| `UnauthorizedException('Invalid token')` | `SESSION_EXPIRED` |

**Remaining modules** (each with 1-8 throws):
- `policies/policies.service.ts` — `NOT_FOUND`, `CONFLICT`
- `policies/overrides.service.ts` — `NOT_FOUND`, `CONFLICT`, `FORBIDDEN`, `VALIDATION_FAILED`
- `billing/billing.service.ts` — `PAYMENT_REQUIRED`, `NOT_FOUND`
- `integrations/integrations.service.ts` — `NOT_FOUND`, `FORBIDDEN`, `VALIDATION_FAILED`
- `schedules/freeze-window.service.ts` — `NOT_FOUND`, `CONFLICT`, `VALIDATION_FAILED`
- `schedules/schedules.controller.ts` — `VALIDATION_FAILED`, `NOT_FOUND`
- `packs/packs.service.ts` — `NOT_FOUND`, `PLAN_LIMIT_EXCEEDED`
- `organizations/organizations.controller.ts` — `VALIDATION_FAILED`, `SERVICE_UNAVAILABLE`
- `pr-health/pr-health.controller.ts` — `NOT_FOUND`, `VALIDATION_FAILED`, `RATE_LIMITED`
- `analytics/analytics.controller.ts` — `VALIDATION_FAILED`
- `executions/executions.controller.ts` — `NOT_FOUND`
- `rules/rules.controller.ts` — `NOT_FOUND`, `VALIDATION_FAILED`
- `auth/auth.controller.ts` — `SESSION_EXPIRED`, `VALIDATION_FAILED`

For `PLAN_LIMIT_EXCEEDED` specifically, include limit details:
```typescript
throw new AppException({
  code: 'PLAN_LIMIT_EXCEEDED',
  message: 'Rule limit reached',
  status: HttpStatus.FORBIDDEN,
  details: { resource: 'rules', used: currentCount, limit: planLimit },
  recoverable: true,
});
```

### Tests (TDD)

#### Unit Tests
- `apps/api/src/common/exception-filter.test.ts` (update existing 5 tests + add new):
  - `AppException` with explicit code → response includes `code`, `requestId`, `recoverable`
  - Legacy `HttpException` → response has status-derived code and `requestId`
  - Unhandled `Error` → response has `INTERNAL_ERROR` code and `requestId`
  - `recoverable: false` for `NOT_FOUND`, `SESSION_EXPIRED`, `FORBIDDEN`, `GONE`
  - `recoverable: true` for `RATE_LIMITED`, `PLAN_LIMIT_EXCEEDED`, `INTERNAL_ERROR`
  - `requestId` matches `/^[0-9a-f]{8}$/` on ALL responses (8-char lowercase hex)
  - `PLAN_LIMIT_EXCEEDED` includes `details.resource`, `details.used`, `details.limit`
- `apps/api/src/common/app-exception.test.ts` (new):
  - Constructor sets code, status, message, details, recoverable
  - `recoverable` defaults to `true`
  - Extends `HttpException` (instanceof check)
- `apps/api/src/common/validate.test.ts` (new — no existing test file):
  - Validation failure throws `AppException` with `code: 'VALIDATION_FAILED'`
  - Field-level errors in `details.fields`
  - Successful validation returns parsed data unchanged

### Success Criteria

#### Automated Verification
- [ ] All existing backend tests pass (`pnpm --filter @tinyops/api test`)
- [ ] New exception filter tests pass
- [ ] TypeScript compilation passes
- [ ] Linting passes

#### Manual Verification
- [ ] Hit any API endpoint with invalid data → response includes `code`, `requestId`, `recoverable`
- [ ] Hit rate limit → response includes `code: "RATE_LIMITED"`
- [ ] Trigger 500 error → response includes `code: "INTERNAL_ERROR"`, `requestId` for support

---

## Phase 3: Frontend — ApiError + formatErrorForUser Upgrade

### Overview
Update the frontend error parsing layer to consume the new error envelope fields (`code`, `requestId`, `recoverable`). Extend `formatErrorForUser` to branch on error codes when available, producing more specific messages.

### Implementation

#### 1. Update ApiError Class
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `code`, `requestId`, `recoverable` fields; parse them from response

```typescript
import type { ErrorCode } from '@tinyops/shared';

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public details?: Record<string, unknown>,
    public code?: ErrorCode,
    public requestId?: string,
    public recoverable?: boolean,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
```

**Breaking type change:** `details` widens from `Record<string, string>` to `Record<string, unknown>` because the backend now sends mixed types (e.g., `{ resource: 'rules', used: 5, limit: 5 }`). All consumers of `details` must be updated — verify `format-error.ts:6` (`error.details?.requestId`) and any other direct `details` access. The existing `format-error.ts` consumer reads string values which still works with `unknown`, but TypeScript indexing may require type narrowing at call sites.

Update the `request()` function to parse new fields:

```typescript
if (!res.ok) {
  const data = await res.json().catch(() => ({ message: res.statusText }));
  throw new ApiError(
    data.message ?? `Request failed: ${res.status}`,
    res.status,
    data.details,
    data.code,
    data.requestId,
    data.recoverable,
  );
}
```

#### 2. Upgrade formatErrorForUser
**File**: `apps/web/src/lib/format-error.ts`
**Changes**: Add code-based branching that takes priority over status-based; include `requestId` reference; use details for rich messages

```typescript
import { ApiError } from './api-client';
import type { ErrorCode } from '@tinyops/shared';

const CODE_MESSAGES: Partial<Record<ErrorCode, (error: ApiError) => string>> = {
  VALIDATION_FAILED: (e) => e.message,
  SESSION_EXPIRED: () => 'Session expired. Sign in again.',
  FORBIDDEN: (e) => e.message || 'Insufficient permissions for this action.',
  PLAN_LIMIT_EXCEEDED: (e) => {
    const d = e.details;
    if (d?.resource && d?.limit) {
      return `${capitalize(String(d.resource))} limit reached (${d.used}/${d.limit}).`;
    }
    return 'Plan limit reached. Upgrade for more.';
  },
  PAYMENT_REQUIRED: () => 'Payment required. Check your billing settings.',
  NOT_FOUND: () => 'Resource not found.',
  CONFLICT: (e) => e.message,
  GONE: (e) => e.message || 'This resource is no longer available.',
  RATE_LIMITED: (e) => {
    const retryMs = e.details?.retryAfterMs;
    if (typeof retryMs === 'number') {
      return `Rate limit reached. Try again in ${Math.ceil(retryMs / 1000)}s.`;
    }
    return 'Rate limit reached. Try again in a moment.';
  },
  INTERNAL_ERROR: (e) => {
    const ref = e.requestId;
    return ref ? `Server error. Try again. (ref: ${ref})` : 'Server error. Try again.';
  },
  SERVICE_UNAVAILABLE: () => 'Service temporarily unavailable. Try again.',
};

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function formatErrorForUser(error: unknown): string {
  if (error instanceof ApiError) {
    // Code-based branching (priority)
    if (error.code) {
      const handler = CODE_MESSAGES[error.code];
      if (handler) return handler(error);
    }

    // Fallback: status-based (for any backend that hasn't adopted codes yet)
    if (error.status >= 500) {
      const ref = error.requestId ?? error.details?.requestId;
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

#### 3. Error Action Helper
**File**: `apps/web/src/lib/error-actions.ts` (new)

```typescript
import { ApiError } from './api-client';
import { ERROR_ACTION_MAP, type ErrorAction } from '@tinyops/shared';

export function getErrorAction(error: unknown): ErrorAction {
  if (error instanceof ApiError && error.code) {
    return ERROR_ACTION_MAP[error.code] ?? 'retry';
  }
  if (error instanceof ApiError) {
    if (error.status === 401) return 'redirect_login';
    if (error.status === 402 || error.status === 403) return 'show_message';
    if (error.status === 429) return 'auto_retry';
  }
  return 'retry';
}

export function isRecoverable(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.recoverable ?? true;
  }
  return true;
}
```

#### 4. SESSION_EXPIRED Auto-Redirect Handler
**File**: `apps/web/src/lib/handle-session-expired.ts` (new)

The `ERROR_ACTION_MAP` maps `SESSION_EXPIRED` to `redirect_login`. This handler implements that redirect:

```typescript
import { signOut } from 'next-auth/react';
import { ApiError } from './api-client';

let redirecting = false;

export function handleSessionExpired(error: unknown): boolean {
  if (redirecting) return true;
  if (error instanceof ApiError && (error.code === 'SESSION_EXPIRED' || error.status === 401)) {
    redirecting = true;
    signOut({ callbackUrl: '/auth/signin?reason=expired' });
    return true;
  }
  return false;
}
```

Call this FIRST in every `.catch()` handler. If it returns `true`, skip all other error handling (redirect is in progress).

**Sign-in page update required:** The sign-in page (find in `apps/web/src/app/auth/signin/` or equivalent) must check `searchParams.reason === 'expired'` and render a notice: "Your session expired. Sign in to continue." Display as a subtle info bar above the sign-in form (not a toast or modal — the page is a fresh load). If the sign-in page does not currently parse query params, add a `useSearchParams()` check.

#### 5. RATE_LIMITED Auto-Retry Handler
**File**: `apps/web/src/lib/handle-rate-limit.ts` (new)

The `ERROR_ACTION_MAP` maps `RATE_LIMITED` to `auto_retry`. This handler implements the countdown:

```typescript
import { toast } from 'sonner';
import { ApiError } from './api-client';

const MAX_RATE_LIMIT_RETRIES = 3;
const retryCounters = new Map<string, number>();

export function handleRateLimit(error: unknown, retryFn: () => void, key = 'default'): boolean {
  if (error instanceof ApiError && (error.code === 'RATE_LIMITED' || error.status === 429)) {
    const count = (retryCounters.get(key) ?? 0) + 1;
    retryCounters.set(key, count);
    if (count > MAX_RATE_LIMIT_RETRIES) {
      retryCounters.delete(key);
      toast.error('Rate limit reached. Try again later.');
      return true;
    }
    const retryMs = typeof error.details?.retryAfterMs === 'number' ? error.details.retryAfterMs : 5000;
    const retrySec = Math.ceil(retryMs / 1000);
    toast(`Rate limit reached. Retrying in ${retrySec}s.`, { duration: retryMs });
    setTimeout(() => { retryFn(); }, retryMs);
    return true;
  }
  retryCounters.delete(key);
  return false;
}

export function resetRateLimitRetry(key = 'default') {
  retryCounters.delete(key);
}
```

The `key` parameter scopes the retry counter per-caller, so two different components hitting rate limits simultaneously maintain independent counters. Pass a stable identifier (e.g., `'rules-save'`, `'approval-submit'`) from each call site.

Call this SECOND (after session check) in `.catch()` handlers for user-initiated actions. The backend must include `retryAfterMs` in `details` when throwing rate-limit exceptions — update the throttle guard/rate-limit throw sites in Phase 2 to include `details: { retryAfterMs: <milliseconds> }`. The frontend default of 5000ms is a safe fallback during rolling deploys where the backend hasn't been updated yet; it will be overridden by the backend's actual `retryAfterMs` once deployed. Circuit breaker: after 3 consecutive rate-limit retries, stops auto-retrying and shows a static error message.

### Tests (TDD)

#### Unit Tests
- `apps/web/src/lib/api-error.test.ts` (update existing):
  - `ApiError` constructor populates `code`, `requestId`, `recoverable`
  - `code` and `requestId` default to `undefined` (backward compat)
- `apps/web/src/lib/format-error.test.ts` (update existing):
  - Code-based: `PLAN_LIMIT_EXCEEDED` with details → "Rules limit reached (5/5)."
  - Code-based: `RATE_LIMITED` with `retryAfterMs: 30000` → "Rate limit reached. Try again in 30s."
  - Code-based: `INTERNAL_ERROR` with `requestId` → includes ref
  - Fallback: ApiError without code → status-based message (backward compat)
  - Network error → "Connection failed. Check your network."
- `apps/web/src/lib/error-actions.test.ts` (new):
  - `getErrorAction` returns correct action for each code
  - `isRecoverable` reads from ApiError field

### Success Criteria

#### Automated Verification
- [ ] All frontend tests pass (`pnpm --filter @tinyops/web test`)
- [ ] TypeScript compilation passes
- [ ] Linting passes

#### Manual Verification
- [ ] Trigger a 500 error → `formatErrorForUser` returns message with `ref:` prefix
- [ ] Trigger plan limit → message includes resource name and count

---

## Phase 4: Frontend — 7 New UI Components

### Overview
Build the reusable error-state components that Phase 5 will apply across all 35 files. Each component follows the brand identity: restrained, neutral icons (not danger red), no illustrations, developer-tool aesthetic.

### Implementation

#### 1. InlineError — Section-Level Error with Retry
**File**: `apps/web/src/components/ui/inline-error.tsx` (new)

```tsx
'use client';

import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface InlineErrorProps {
  message: string;
  detail?: string;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}

export function InlineError({ message, detail, onRetry, retrying, className }: InlineErrorProps) {
  return (
    <div role="alert" className={cn('flex flex-col items-center justify-center py-12 text-center gap-3', className)}>
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-tertiary">
        <AlertTriangle className="h-4.5 w-4.5 text-content-tertiary" />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium text-content-primary">{message}</p>
        {detail && <p className="text-xs text-content-tertiary">{detail}</p>}
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry} disabled={retrying}>
          <RefreshCw className={cn('h-3.5 w-3.5', retrying && 'animate-spin')} />
          Retry
        </Button>
      )}
    </div>
  );
}
```

Visual: `AlertTriangle` in `text-content-tertiary` (neutral, not alarming). Same card boundary as normal content for layout stability. `role="alert"` ensures screen readers announce the error when it appears dynamically.

**Design rule:** Render crashes (`error.tsx`) → primary action is "navigate away" (Go to Dashboard). Data-fetch failures (`InlineError`/`FullPageError`) → primary action is "retry in place." This is the semantic distinction between the two error presentations.

#### 2. FullPageError — Entire Page Unavailable
**File**: `apps/web/src/components/ui/full-page-error.tsx` (new)

```tsx
'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw, Copy, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface FullPageErrorProps {
  title?: string;
  detail?: string;
  onRetry?: () => void;
  retrying?: boolean;
  requestId?: string;
  isRecoverableError?: boolean;
}

export function FullPageError({
  title = 'Unable to load this page',
  detail = 'Try again, or check back shortly.',
  onRetry,
  retrying,
  requestId,
  isRecoverableError = true,
}: FullPageErrorProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => { headingRef.current?.focus(); }, [requestId]);

  const copyRef = () => {
    if (!requestId) return;
    navigator.clipboard.writeText(requestId);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div role="alert" className="flex flex-col items-center justify-center min-h-[50vh] sm:min-h-[400px] gap-4">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-surface-tertiary">
        <AlertTriangle className="h-5 w-5 text-content-tertiary" />
      </div>
      <div className="text-center space-y-1">
        <h2 ref={headingRef} tabIndex={-1} className="text-sm font-medium text-content-primary outline-none">{title}</h2>
        <p className="text-xs text-content-tertiary max-w-sm">{detail}</p>
      </div>
      <div className="flex items-center gap-3">
        {onRetry && (
          <Button variant="secondary" size="sm" onClick={onRetry} disabled={retrying}>
            <RefreshCw className={cn('h-3.5 w-3.5', retrying && 'animate-spin')} />
            Retry
          </Button>
        )}
      </div>
      {requestId && (
        <button onClick={copyRef} className="flex items-center gap-1.5 text-2xs text-content-tertiary font-mono hover:text-content-secondary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded px-1 -mx-1">
          ref: {requestId}
          {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
        </button>
      )}
      {!isRecoverableError && (
        <p className="text-2xs text-content-tertiary">If this persists, contact support with this reference.</p>
      )}
    </div>
  );
}
```

Key differences from `error.tsx`:
- Uses `bg-surface-tertiary` not `bg-danger/10` — errors are neutral, not the user's fault
- Focus management: `headingRef.current?.focus()` on mount (matches existing `error.tsx` pattern)
- `role="alert"` for screen reader announcement
- `requestId` is click-to-copy with visual feedback
- `min-h-[50vh]` on mobile, `min-h-[400px]` on sm+ for proportional sizing
- Default detail is "Try again, or check back shortly." — confident, no speculation

#### 3. StaleBanner — Cached Data with Failed Refresh
**File**: `apps/web/src/components/ui/stale-banner.tsx` (new)

```tsx
'use client';

import { Button } from '@/components/ui/button';

interface StaleBannerProps {
  onRetry: () => void;
  retrying?: boolean;
}

export function StaleBanner({ onRetry, retrying }: StaleBannerProps) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col sm:flex-row items-start sm:items-center justify-between px-4 py-2 rounded-lg bg-warning/5 border border-warning/15 mb-4 gap-2 sm:gap-0">
      <div className="flex items-center gap-2">
        <div className="h-1.5 w-1.5 rounded-full bg-warning animate-pulse" />
        <span className="text-2xs text-content-tertiary">
          Showing cached data — connection interrupted
        </span>
      </div>
      <Button variant="ghost" size="sm" onClick={onRetry} disabled={retrying} className="text-2xs h-auto py-0.5 px-2">
        {retrying ? 'Retrying...' : 'Retry now'}
      </Button>
    </div>
  );
}
```

Uses the design system's `Button` component for consistent focus states and interaction feedback. `role="status"` + `aria-live="polite"` ensures screen readers announce when the banner appears. Responsive: stacks vertically on small screens.

#### 4. StaleDot — Tiny Amber Indicator for Sidebar/Headers
**File**: `apps/web/src/components/ui/stale-dot.tsx` (new)

```tsx
export function StaleDot({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <div
      className="h-1.5 w-1.5 rounded-full bg-warning animate-pulse"
      role="status"
      aria-label="Data may be outdated"
    />
  );
}
```

`title` removed — it creates tooltip expectations on touch devices where it's inaccessible. `role="status"` ensures screen reader announcement. The dot is a visual-only indicator; screen reader users get the label.

#### 5. PlanLimitError — Upgrade CTA for Plan Ceilings
**File**: `apps/web/src/components/ui/plan-limit-error.tsx` (new)

```tsx
'use client';

import { TrendingUp } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';

interface PlanLimitErrorProps {
  resource: string;
  current: number;
  limit: number;
  upgradeHref?: string;
  manageHref?: string;
  manageLabel?: string;
  isMaxPlan?: boolean;
  compact?: boolean;
}

export function PlanLimitError({
  resource,
  current,
  limit,
  upgradeHref = '/settings?tab=billing&reason=limit',
  manageHref,
  manageLabel,
  isMaxPlan = false,
  compact = false,
}: PlanLimitErrorProps) {
  const pct = Math.min((current / limit) * 100, 100);
  const label = resource.charAt(0).toUpperCase() + resource.slice(1);

  if (compact) {
    return (
      <div role="alert" className="flex items-center gap-2 text-xs text-warning">
        <TrendingUp className="h-3.5 w-3.5" />
        <span>{label} limit reached ({current}/{limit}).</span>
      </div>
    );
  }

  return (
    <div role="alert" className="rounded-xl border border-warning/20 bg-warning/5 p-5">
      <div className="flex items-start gap-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-warning/10">
          <TrendingUp className="h-4 w-4 text-warning" />
        </div>
        <div className="flex-1 space-y-3">
          <div>
            <p className="text-sm font-medium text-content-primary">
              {label} limit reached
            </p>
            <p className="text-xs text-content-tertiary mt-0.5">
              Your plan allows {limit} {resource}. You&apos;re using {current}/{limit}.
            </p>
          </div>
          <div
            role="progressbar"
            aria-valuenow={current}
            aria-valuemin={0}
            aria-valuemax={limit}
            aria-label={`${current} of ${limit} ${resource} used`}
            className="h-1.5 w-full rounded-full bg-surface-tertiary overflow-hidden"
          >
            <div className="h-full rounded-full bg-warning" style={{ width: `${pct}%` }} />
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            {isMaxPlan ? (
              <Link href="/settings?tab=billing">
                <Button size="sm">Contact us</Button>
              </Link>
            ) : (
              <Link href={upgradeHref}>
                <Button size="sm">Upgrade plan</Button>
              </Link>
            )}
            {manageHref && (
              <Link href={manageHref}>
                <Button variant="ghost" size="sm">{manageLabel ?? `Manage ${resource}`}</Button>
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
```

Additions over initial spec:
- `role="alert"` for screen reader announcement
- `role="progressbar"` with `aria-valuenow/min/max` on the usage bar
- `isMaxPlan` prop: when true, shows "Contact us" instead of "Upgrade plan" (avoids misleading CTA for top-tier users)
- `compact` prop: single-line variant for toast/form contexts
- `upgradeHref` includes `?reason=limit` so the billing tab can auto-scroll to upgrade section
- Responsive: CTA buttons stack vertically on small screens via `flex-col sm:flex-row`

#### 6. ConnectionBanner — Global Offline Indicator
**File**: `apps/web/src/components/dashboard/connection-banner.tsx` (new)

```tsx
'use client';

import { useState, useEffect } from 'react';
import { X } from 'lucide-react';

export function ConnectionBanner() {
  const [offline, setOffline] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    setOffline(!navigator.onLine);
    const goOffline = () => { setOffline(true); setDismissed(false); };
    const goOnline = () => setOffline(false);
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, []);

  if (!offline || dismissed) return null;

  return (
    <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 px-4 py-2 bg-warning/10 border-b border-warning/20">
      <div className="h-1.5 w-1.5 rounded-full bg-warning" />
      <span className="text-2xs text-content-secondary">
        No internet connection — changes won&apos;t save until reconnected
      </span>
      <button onClick={() => setDismissed(true)} className="ml-2 text-content-tertiary hover:text-content-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded p-0.5" aria-label="Dismiss">
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}
```

Place in `apps/web/src/app/(dashboard)/layout.tsx` above the main content area.

**Limitations & scope boundary:** `navigator.onLine` only detects browser-level network interface changes. It does NOT detect when the user has WiFi but the API server is unreachable (corporate proxy, DNS failure, server outage). API-level unreachability detection (e.g., via a shared context that tracks consecutive API failures) is out of scope for this issue — it would require a global error tracking layer. The banner re-shows on the next offline/online transition after being dismissed.

#### 7. useFailureTracker Hook — Consecutive Failure Counter with Threshold Surfacing
**File**: `apps/web/src/hooks/use-failure-tracker.ts` (new)

This hook counts consecutive failures and surfaces `isPersistentFailure` when a threshold is crossed. It does NOT schedule retries — retry scheduling is the caller's responsibility (e.g., `usePoll`'s built-in interval, `setInterval`, or manual retry buttons). The existing `usePoll` hook already handles retry scheduling via its interval timer; this hook complements it for non-polling fetches.

```tsx
'use client';

import { useRef, useCallback, useState } from 'react';

interface UseFailureTrackerOptions {
  threshold?: number;
  onPersistentFailure?: (error: unknown) => void;
}

export function useFailureTracker(
  fetchFn: () => Promise<void>,
  opts: UseFailureTrackerOptions = {},
) {
  const { threshold = 3, onPersistentFailure } = opts;
  const failCountRef = useRef(0);
  const [isPersistentFailure, setIsPersistentFailure] = useState(false);

  const execute = useCallback(async () => {
    try {
      await fetchFn();
      failCountRef.current = 0;
      setIsPersistentFailure(false);
    } catch (error) {
      failCountRef.current++;
      if (failCountRef.current >= threshold) {
        setIsPersistentFailure(true);
        onPersistentFailure?.(error);
      }
    }
  }, [fetchFn, threshold, onPersistentFailure]);

  const reset = useCallback(() => {
    failCountRef.current = 0;
    setIsPersistentFailure(false);
  }, []);

  return { execute, isPersistentFailure, consecutiveFailures: failCountRef, reset };
}
```

**Relationship to `usePoll`:** The existing `usePoll` hook already tracks `consecutiveErrors` and returns `isStale`. For polling-based fetches, use `usePoll` directly. Use `useFailureTracker` for one-shot fetches with manual retry where you want to track when to escalate from "retry" to "contact support" messaging.

**Multi-tier staleness:** The UX review recommended a graduated ladder (2 misses = dot, 5 misses = banner, 10 misses = banner + action). This graduation is implemented at the call site using `usePoll`'s `consecutiveErrors` counter:
```tsx
const { data, refresh, isStale } = usePoll(fetchFn, 60000);
// isStale = consecutiveErrors >= 3 (built into usePoll)
// For finer tiers, read the error count directly if needed
```

### Tests (TDD)

#### Unit Tests
- Component render tests for each of the 6 components:
  - `InlineError`: renders message, detail, retry button; button disabled when retrying; no retry button when onRetry omitted; has `role="alert"`
  - `FullPageError`: renders title, detail, requestId ref; defaults when props omitted; has `role="alert"`; focus moves to heading on mount; click-to-copy on requestId; responsive min-height
  - `StaleBanner`: renders retry button using design-system `Button`; shows "Retrying..." when retrying; has `role="status"` and `aria-live="polite"`
  - `StaleDot`: renders when visible=true, returns null when false; has `role="status"` and `aria-label`; no `title` attribute
  - `PlanLimitError`: renders resource name, progress bar with `role="progressbar"` and aria attributes, upgrade link, optional manage link; `isMaxPlan=true` shows "Contact us"; `compact=true` renders single-line variant; responsive CTA layout
  - `ConnectionBanner`: renders nothing when online (mock navigator.onLine); dismiss button hides banner; re-shows on next offline event; has `role="status"` and `aria-live="polite"`
- Hook test for `useFailureTracker`:
  - Resets fail count on success
  - Calls `onPersistentFailure` after threshold consecutive failures
  - `isPersistentFailure` is true after threshold
  - `reset()` clears failure state

### Success Criteria

#### Automated Verification
- [ ] All component tests pass
- [ ] TypeScript compilation passes
- [ ] Linting passes
- [ ] `pnpm --filter @tinyops/web build` passes

#### Manual Verification
- [ ] Each component renders correctly in the dev server
- [ ] `InlineError` retry button shows spinner while retrying
- [ ] `PlanLimitError` progress bar fills correctly
- [ ] `ConnectionBanner` appears when toggling WiFi off/on
- [ ] `StaleDot` pulses with amber color

---

## Phase 5: Frontend — Fix All 53 `.catch()` Handlers (Plus 1 `try/catch`)

### Overview
Apply the tiered error handling strategy across all 35 frontend files with `.catch()` patterns. Every silent catch gets replaced with appropriate error UI based on its tier classification.

### Tier Definitions

| Tier | Criteria | UI Pattern | Component |
|---|---|---|---|
| **A (Page-Critical)** | Primary page content unavailable | `FullPageError` or `InlineError` + retry | Full error state replaces content |
| **B (Section-Critical)** | Section within page fails | `InlineError` compact + retry | Error replaces section, page still works |
| **C (Enhancement-Only)** | Supplementary data fails | `StaleDot` or `console.error` | Graceful degradation, ambient indicator |
| **F (Fire-and-Forget)** | Intentional best-effort | Keep silent (acceptable) | No change needed |

### Implementation

#### Tier A — Page-Critical Catches (8 files)

**1. `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx` (line ~29)**
- **Current:** `.catch(() => {})` on `getPackStatus` → `.finally(() => setLoading(false))` resolves loading, but `packStatus` stays `null`, so `if (!packStatus?.activated)` renders the "Set up Deploy Safety" marketing CTA. User thinks the pack isn't activated when it actually is.
- **Fix:** Add `error` state. **Critical render order:** `if (loading)` → skeleton → `if (error)` → `FullPageError` → `if (!packStatus?.activated)` → activation CTA → activated view. The error branch MUST short-circuit BEFORE the "not activated" check.
- **Pattern:**
```tsx
const [error, setError] = useState<string | null>(null);
const [retrying, setRetrying] = useState(false);

// In fetch:
.catch((e) => { setError(formatErrorForUser(e)); })
.finally(() => setLoading(false));

// In render — ORDER MATTERS:
if (loading) return <Skeleton />;
if (error) return <FullPageError title="Unable to check setup status" detail={error} onRetry={loadData} retrying={retrying} />;
if (!packStatus?.activated) return <ActivationCTA />;
return <ActivatedView />;
```
- **First-timer copy:** "Unable to check setup status" (not "Unable to load Deploy Safety") because a first-time user doesn't know what Deploy Safety is yet.

**2. `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx` (line ~29)**
- **Current:** Same misleading "not activated" CTA on fetch failure (identical pattern to deploy-safety)
- **Fix:** Same render-order fix as deploy-safety. Title: "Unable to check setup status"

**3. `apps/web/src/app/(dashboard)/dashboard/cost-guard/settings/page.tsx` (line ~63)**
- **Current:** Uses `try/catch` (NOT `.catch()`) with empty catch block → loading ends but empty settings
- **Fix:** Add error state in the catch block, show `FullPageError` with "Unable to load Cost Guard settings"
- **Note:** This file uses `try/catch`, not `.catch()` method chaining. The fix approach is the same.

**4. `apps/web/src/app/(dashboard)/integrations/page.tsx` (line ~255)**
- **Current:** `.catch(() => {})` → `connectedState` defaults remain → all providers appear disconnected
- **Fix:** Add error state. When error is set AND `connectedState` is at its initial default, disable all "Connect"/"Disconnect" action buttons on provider cards to prevent destructive OAuth reconnection. Show cards in a neutral state with "Status unknown" badge.
- **Hardcoded message (not generic `formatErrorForUser`):** "Unable to load integrations — your existing connections are unaffected." This context-specific reassurance cannot come from the generic error formatter.
- **Pattern:**
```tsx
const [fetchError, setFetchError] = useState<string | null>(null);

.catch((e) => { setFetchError('Unable to load integrations — your existing connections are unaffected.'); })

// In render: show InlineError at top, disable Connect/Disconnect buttons while fetchError is set
// Provider cards render with neutral "Status unknown" badge when connectedState is at default
```

**5. `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` (line ~280)**
- **Current:** `.catch(() => {})` on bundled Promise.all → loading resolves but `rule` stays null → page shows "Rule not found"
- **Fix:** Isolate the three API calls. Rule fetch failure → `FullPageError` (NOT "Rule not found"). Executions/approvals → independent error states. **Critical:** Distinguish network/5xx errors from 404: only show "Rule not found" when the API explicitly returns 404/`NOT_FOUND` code. Network errors show `FullPageError` with "Unable to load this rule" + retry.
- **Loading state:** `loading` tracks only the rule fetch (page-critical). Executions and approvals have independent `execLoading`/`execError` states. Page skeleton clears when rule fetch resolves (success or error), not when slowest call finishes.
```tsx
const [ruleError, setRuleError] = useState<string | null>(null);
const [execError, setExecError] = useState<string | null>(null);
const [ruleNotFound, setRuleNotFound] = useState(false);

// Split fetches:
apiClient.getRule(id)
  .then(setRule)
  .catch((e) => {
    if (e instanceof ApiError && e.code === 'NOT_FOUND') setRuleNotFound(true);
    else setRuleError(formatErrorForUser(e));
  })
  .finally(() => setLoading(false));

apiClient.getExecutions({ ruleId: id }).then(setExecutions).catch((e) => setExecError(formatErrorForUser(e)));
apiClient.getPendingApprovalForRule(id).then(setApproval).catch(() => null); // approval is optional
```

**6. `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` (line ~157)**
- **Current:** Has error handling but bundles two calls in Promise.all
- **Fix:** Already handled but verify `setLoadError` provides actionable message via `formatErrorForUser`

**7. `apps/web/src/app/(dashboard)/dashboard/page.tsx` (line ~60)**
- **Current:** `.catch(() => { setError('Failed to load dashboard'); })`
- **Fix:** Already handled — update to use `formatErrorForUser(e)` for code-aware messages

**8. `apps/web/src/app/(dashboard)/audit-log/page.tsx` (line ~195)**
- **Current:** `.catch(() => setError('Unable to load audit log'))`
- **Fix:** Already handled — update to use `formatErrorForUser(e)`

#### Tier B — Section-Critical Catches (12 files)

**9. `apps/web/src/components/dashboard/recent-activity.tsx` (line ~38)**
- **Current:** `.catch(() => {})` → shows "No activity yet" on error (misleading)
- **Fix:** Add error state, distinguish empty vs error:
```tsx
const [fetchError, setFetchError] = useState<string | null>(null);

.catch((e) => { setFetchError(formatErrorForUser(e)); })

// Render: error ? <InlineError message="Unable to load recent activity" onRetry={...} /> : empty state
```

**10. `apps/web/src/components/dashboard/sidebar.tsx` (line ~118)**
- **Current:** `.catch(() => {})` on `getOrgProfile` → shows "TinyOps" default
- **Fix:** Keep fallback behavior but add `aria-label="Organization profile unavailable"` to fallback icon

**11. `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` (line ~300)**
- **Current:** `.catch(() => { setDeliveryCount(0); })` → shows "no deliveries" on error
- **Fix:** Add `deliveryError` state, show `InlineError` compact in deliveries section

**12. `apps/web/src/app/(dashboard)/audit-log/page.tsx` (line ~64)**
- **Current:** `.catch(() => setError('Unable to load failed events'))` → already handled
- **Fix:** Update to use `formatErrorForUser(e)`

**13. `apps/web/src/app/(dashboard)/integrations/page.tsx` (line ~266)**
- **Current:** `.catch(() => setHealthStatus(false))` → shows "Token Issue" on network error
- **Fix:** Distinguish between health check failure (network) and actual token issue:
```tsx
.catch((e) => {
  if (e instanceof ApiError && e.code === 'SESSION_EXPIRED') {
    setHealthStatus(prev => ({ ...prev, [id]: false }));
  }
  // Network error: don't change health status, it's unknown
})
```

**14. `apps/web/src/components/pr-health/repo-switcher.tsx` (line ~44)**
- **Current:** `.catch(() => {})` on `getPrSwitchStatus` → lost switch state
- **Fix:** Add error state, show subtle inline message if switch status unavailable

**15. `apps/web/src/components/pr-health/repo-switcher.tsx` (line ~63)**
- **Current:** `.catch(() => { setCooldownChecked(true); })` → assumes no cooldown on error
- **Fix:** Log error, keep `setCooldownChecked(true)` but add `console.error` for debugging

**16. `apps/web/src/app/(dashboard)/settings/page.tsx` (lines ~113, ~514)**
- **Current:** `.catch(() => { setFetchError(true); })` → already shows error card
- **Fix:** Already handled — no changes needed

**17. `apps/web/src/components/rule-builder/condition-editor.tsx` (line ~99)**
- **Current:** `.catch(() => { setAvailableChecks([]); setChecksError(true); })` → has error state
- **Fix:** Already handled — no changes needed

**18. `apps/web/src/components/audit/audit-health-card.tsx` (line ~25)**
- **Current:** `.catch(() => {})` → audit health shows nothing
- **Fix:** Add error state, show `InlineError` compact: "Unable to load audit health"

**19. `apps/web/src/app/(dashboard)/schedules/page.tsx` (line ~varies)**
- **Current:** `.catch(() => setHasConfig(true))` → assumes config exists on error
- **Fix:** Add `configError` state, show inline error if config check fails

**20. `apps/web/src/app/(dashboard)/approvals/page.tsx` (line ~varies)**
- **Current:** `.catch(() => {})` → approval list silently empty
- **Fix:** Add error state, show `InlineError`: "Unable to load approvals"

#### Tier C — Enhancement-Only Catches (8 files)

**21. `apps/web/src/components/dashboard/sidebar.tsx` (lines ~91, ~100)**
- **Current:** `.catch(() => {})` on badge counts → shows 0
- **Fix:** Keep last known value + show `StaleDot` next to badge when stale. Persist last known count to `sessionStorage` so page refresh doesn't reset to 0:
```tsx
const [approvalStale, setApprovalStale] = useState(false);
const lastApprovalCount = useRef(
  () => { try { return Number(sessionStorage.getItem('tinyops:approvalCount')) || 0; } catch { return 0; } }
);

.then((r) => {
  setPendingCount(r.count);
  lastApprovalCount.current = r.count;
  try { sessionStorage.setItem('tinyops:approvalCount', String(r.count)); } catch {}
  setApprovalStale(false);
})
.catch(() => { setApprovalStale(true); setPendingCount(lastApprovalCount.current); })
```
Same pattern for `policyAttentionCount`. The `StaleDot` communicates "this might be outdated" rather than "you have 0 items."

**22. `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` (line ~306)**
- **Current:** `.catch(() => {})` on `getRuleConfidence` → confidence UI disappears
- **Fix:** Add `console.error`, keep section hidden (acceptable — enhancement data)

**23. `apps/web/src/app/(dashboard)/audit-log/page.tsx` (line ~163)**
- **Current:** `.catch(() => {})` on `getTeamMembers` → filter has no options
- **Fix:** Show filter disabled with tooltip "Team members unavailable" when fetch fails:
```tsx
const [membersError, setMembersError] = useState(false);
.catch(() => { setMembersError(true); })
// Render filter with disabled={membersError} and title="Team members unavailable"
```

**24. `apps/web/src/app/(dashboard)/policies/new/page.tsx` (lines ~79, ~93)**
- **Current:** `.catch(() => {})` on templates and condition validation
- **Fix:** Templates: show "Templates unavailable" fallback text. Validation: keep silent (advisory)

**25. `apps/web/src/app/(dashboard)/settings/page.tsx` (line ~1218)**
- **Current:** `.catch(() => setLoaded(true))` → approval settings section disappears
- **Fix:** Add `console.error`, keep current behavior (section is optional)

**26. `apps/web/src/components/settings/avatar-upload-modal.tsx`**
- **Current:** `.catch(() => {})` on presigned URL upload
- **Fix:** Show `toast.error(formatErrorForUser(e))` — this is a user action

**27. `apps/web/src/components/rule-builder/time-constraints-editor.tsx`**
- **Current:** `.catch(() => {})` on timezone fetch
- **Fix:** Add `console.error`, use browser default timezone as fallback

**28. `apps/web/src/app/(dashboard)/rules/page.tsx` (lines ~varies)**
- **Current:** `.catch(() => ({ id: r.id, lastReceivedAt: null }))` on delivery lookup
- **Fix:** Already has fallback — no change needed

**29. `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx` (line ~42)**
- **Current:** `.catch(() => { setError('Failed to load analytics') })` → has error state but uses static string
- **Fix:** Update to use `formatErrorForUser(e)` for code-aware messages

**30. `apps/web/src/components/schedules/quick-freeze-popover.tsx` (line ~60)**
- **Current:** `.catch(() => { setTomorrow9amMinutes(...); setAffectedCount(0) })` → reasonable UTC fallback
- **Fix:** Add `console.error(e)` for debugging. Keep fallback behavior (acceptable for cosmetic data)

#### Tier F — Fire-and-Forget (Acceptable, Minimal Changes)

**31-42. Files with intentional fire-and-forget catches:**
- `settings/page.tsx` (lines ~178, ~185) — `updateSession` best-effort sync
- `hooks/use-pr-scan-polling.ts` (line ~75) — visibility handler; (line ~171 already has error handling)
- `components/pr-health/repo-switch-confirm.tsx` — post-switch cleanup
- `components/onboarding/onboarding-scan-flow.tsx` (2 catches) — scan tracking
- `components/onboarding/quick-start-flow.tsx` — quick-start tracking
- `components/onboarding/custom-rule-onboarding.tsx` — onboarding tracking
- `components/onboarding/org-scan-reveal.tsx` — scan reveal tracking
- `components/onboarding/problem-picker.tsx` — problem selection tracking
- `app/(dashboard)/onboarding/page.tsx` — onboarding page tracking
- `app/(dashboard)/pr-health/onboarding/page.tsx` — PR health onboarding
- `app/violations/[id]/page.tsx` — violation tracking
- `app/invite/[token]/page.tsx` — invite acceptance tracking

**Already correctly handled (no changes needed):**
- `app/(dashboard)/logs/page.tsx` — already uses `formatErrorForUser`
- `app/(dashboard)/policies/page.tsx` — already uses `formatErrorForUser`

**Fix for all Tier F:** Add `console.error(e)` to each empty catch body for debugging visibility. No user-facing changes.

#### Layout Integration — ConnectionBanner + Toaster Config

**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**:
1. Add `ConnectionBanner` above main content
2. Update `Toaster` config to enforce toast hierarchy durations

```tsx
import { ConnectionBanner } from '@/components/dashboard/connection-banner';

// In render, above {children}:
<ConnectionBanner />

// Update Toaster configuration:
<Toaster
  theme="dark"
  position="bottom-right"
  duration={3000}
  toastOptions={{
    style: {
      background: 'rgb(24 24 27)',
      border: '1px solid rgb(39 39 42)',
      color: 'rgb(250 250 250)',
    },
  }}
/>
```

**Toast duration hierarchy (enforced at framework level):**
- Success: 3000ms (default `duration`)
- Info: varies (rate limit countdown, etc.)
- Warning: 5000ms (pass `{ duration: 5000 }`)
- Error: persistent until dismissed (pass `{ duration: Infinity }`)

**Standard toast pattern for mutation errors:**
```tsx
toast.error(formatErrorForUser(e), {
  duration: Infinity,
  action: { label: 'Retry', onClick: () => retryFn() },
});
```

### Tests (TDD)

#### Unit Tests
For each Tier A file:
- Verify error state renders `FullPageError`/`InlineError` when fetch fails
- Verify retry button calls fetch function
- Verify loading state resolves on both success and error

For Tier B key files:
- `recent-activity.tsx`: verify error state distinct from empty state
- `sidebar.tsx`: verify stale badges show `StaleDot` and keep last known value

#### Integration Tests
- Dashboard page: mock API failure → shows `FullPageError` with retry
- Deploy Safety: mock API failure → shows `FullPageError` (not infinite skeleton)
- Integrations: mock API failure → shows error (not "disconnected" state)

### Success Criteria

#### Automated Verification
- [ ] All frontend tests pass
- [ ] TypeScript compilation passes
- [ ] Linting passes
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] Zero remaining `.catch(() => {})` with completely empty bodies (grep verification)

#### Manual Verification
- [ ] Deploy Safety page: disconnect network → shows "Unable to load Deploy Safety" + retry button
- [ ] Cost Guard page: same behavior
- [ ] Integrations page: disconnect network → shows error message, NOT "disconnected" providers
- [ ] Recent Activity: disconnect network → shows "Unable to load recent activity", NOT "No activity yet"
- [ ] Sidebar badges: after 60s poll failure → amber dot appears, last known count preserved
- [ ] Rule detail: API failure → shows error for rule section, doesn't block entire page
- [ ] Global: toggle WiFi off → `ConnectionBanner` appears at top; toggle on → disappears
- [ ] Plan limit: trigger rule creation at limit → shows `PlanLimitError` with upgrade CTA and usage bar

---

## Performance Considerations

- `ConnectionBanner` uses `navigator.onLine` events (passive, no polling)
- `StaleDot` uses CSS `animate-pulse` (GPU-accelerated, no JS)
- `useFailureTracker` tracks fail count in ref (no re-renders on increment)
- Error state additions to existing components add minimal memory overhead (one boolean + one string per error)
- No new API calls introduced — this work only improves handling of existing calls
- `sessionStorage` for sidebar badge persistence is synchronous but <1ms for 2 integer writes
- Sonner toasts with `duration: Infinity` are still swipe-dismissible by default (Sonner >=1.0 renders a close button on persistent toasts). Verify during implementation: run `toast.error('test', { duration: Infinity })` and confirm (a) the toast persists, (b) it has a visible close/X button or is swipe-dismissible, (c) it does not block interaction with the page beneath it. If Sonner's version in `package.json` is <1.0, add `closeButton: true` to `toastOptions` in the Toaster config.
- `StaleBanner`, `StaleDot`, and `ConnectionBanner` unmount immediately when their visibility condition becomes false. For smoother UX, wrap with CSS `transition-opacity duration-200` or Framer Motion `AnimatePresence` (already available in the project via the sidebar) for fade-out exit transitions. This is a polish item — implement after core functionality works.
- The `text-2xs` Tailwind utility is a custom extension in this project's Tailwind config (`fontSize: { '2xs': ['0.625rem', { lineHeight: '0.875rem' }] }`). Verify it exists before using; if not, add to `tailwind.config.ts`.

## Shared Utilities Note

The `capitalize` helper is defined inline in `format-error.ts` (Phase 3) and also used in `PlanLimitError` (Phase 4). Extract to `apps/web/src/lib/utils.ts` (where `cn` already lives) to avoid duplication:
```typescript
export function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
```
Import from `@/lib/utils` in both `format-error.ts` and `plan-limit-error.tsx`.

## Migration Notes

- **Backend change is additive**: new fields (`code`, `requestId`, `recoverable`) are added to all error responses. No existing fields removed.
- **Frontend is backward-compatible**: `formatErrorForUser` checks for `code` first, falls back to status-based branching. Works during rolling deploy where backend may not have all codes yet.
- **No database migration required.**
- **Deploy order**: Backend first (Phase 2), then frontend (Phases 3-5). But simultaneous deploy is safe due to backward-compat.

## References

- Business review: `.context/reviews/161-163-business-review.md`
- UX strategy review: `.context/reviews/161-163-ux-review.md`
- Consumer advocate review: `.context/reviews/161-163-consumer-review.md`
- Brand identity: `.context/brand-identity.md`
- Issue #161: Standardized API error response envelope
- Issue #163: Audit and fix silent `.catch(() => {})` handlers
- Stripe error handling: `{ error: { type, code, message, param } }`
- Vercel error patterns: stable codes linked to docs
